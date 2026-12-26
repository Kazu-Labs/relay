import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { bindGitHub } from "./github.js";
import { execution } from "./sandbox.js";
import { redact, type Store } from "./store.js";
import { git, register } from "./workspace.js";

const repoName = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/);
export async function clonePublic(db: Store, input: unknown, signal: AbortSignal) {
  const repo = repoName.parse(input);
  const root = join(db.root, "repositories");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const path = mkdtempSync(join(root, "checkout-"));
  try {
    await promisify(execFile)(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "http.followRedirects=false",
        "clone",
        "--single-branch",
        "--no-tags",
        "--",
        `https://github.com/${repo}.git`,
        path,
      ],
      {
        env: {
          PATH: process.env.PATH,
          HOME: path,
          GIT_TERMINAL_PROMPT: "0",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
        },
        timeout: 90000,
        signal,
      },
    );
  } catch {
    throw Error(
      "Could not clone this public GitHub repository. For private repositories, select an existing checkout.",
    );
  }
  return { name: repo.split("/")[1], path };
}
export function discover(input: unknown) {
  const { name, path } = z
    .object({ name: z.string().trim().min(1).max(60), path: z.string().startsWith("/") })
    .parse(input);
  const p = register(name, path);
  const head = git(p.path, "rev-parse", "HEAD");
  const paths = git(p.path, "ls-tree", "-r", "--name-only", head).split("\n");
  const has = (file: string) => paths.includes(file);
  const manifest = has("package.json")
    ? JSON.parse(git(p.path, "show", `${head}:package.json`))
    : {};
  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  const scripts = manifest.scripts ?? {};
  const framework =
    Object.entries({
      next: "Next.js",
      nuxt: "Nuxt",
      astro: "Astro",
      "@sveltejs/kit": "SvelteKit",
      vite: "Vite",
      react: "React",
      vue: "Vue",
      express: "Express",
    }).find(([id]) => id in deps)?.[1] ??
    (has("package.json")
      ? "Node.js"
      : has("index.html")
        ? "Static HTML"
        : has("manage.py")
          ? "Django"
          : has("pyproject.toml") || has("requirements.txt")
            ? "Python"
            : has("go.mod")
              ? "Go"
              : has("Cargo.toml")
                ? "Rust"
                : "Git");
  const manager = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : "npm";
  const tests =
    typeof scripts.test === "string" && !scripts.test.includes("no test specified")
      ? `${manager} test`
      : paths.some((x) => /\.test\.[mc]?js$/.test(x))
        ? "node --test"
        : has("manage.py")
          ? "python3 manage.py test"
          : paths.some((x) => /(?:^|\/)test_\w+\.py$/.test(x))
            ? "python3 -m unittest discover"
            : has("go.mod")
              ? "go test ./..."
              : has("Cargo.toml")
                ? "cargo test"
                : "";
  const script =
    typeof scripts.dev === "string" ? "dev" : typeof scripts.start === "string" ? "start" : "";
  const port = script
    ? Number(
        /(?:--port[ =]|-p |PORT=)(\d+)/.exec(scripts[script])?.[1] ??
          (framework === "Vite" ? 5173 : framework === "Astro" ? 4321 : 3000),
      )
    : 8000;
  const server = script
    ? `${manager} run ${script}`
    : has("manage.py")
      ? "python3 manage.py runserver 127.0.0.1:8000"
      : has("index.html")
        ? "python3 -m http.server 8000 --bind 127.0.0.1"
        : "";
  let repo = "";
  try {
    const origin = git(p.path, "remote", "get-url", "origin");
    const name = /^(?:https:\/\/github\.com\/|git@github\.com:)([^/]+\/[^/]+?)(?:\.git)?$/.exec(
      origin,
    )?.[1];
    if (repoName.safeParse(name).success) repo = name!;
  } catch {}
  const layout = [
    ...new Set(paths.filter((x) => x.includes("/")).map((x) => x.split("/")[0])),
  ].slice(0, 7);
  return {
    name: p.name,
    path: p.path,
    branch: p.branch,
    head,
    framework,
    tests,
    port,
    server,
    repo,
    layout: layout.map(redact),
    dependencies:
      !!Object.keys(deps).length ||
      !["Node.js", "Static HTML", "Git"].includes(framework) ||
      manager !== "npm",
  };
}
export function enroll(db: Store, input: unknown) {
  const spec = z
    .object({
      head: z.string(),
      branch: z.string(),
      tests: z.string().default(""),
      server: z.string().default(""),
      port: z.coerce.string().default(""),
      expect: z.string().default(""),
      click: z.string().default(""),
      github: z.string().optional(),
      visual: z.string().optional(),
    })
    .parse(input);
  const d = discover(input);
  if (spec.head !== d.head || spec.branch !== d.branch)
    throw Error("Branch changed. Scan this project again.");
  const p = register(d.name, d.path);
  if (redact(JSON.stringify(spec)) !== JSON.stringify(spec)) throw Error("Remove sensitive text.");
  if (spec.expect.trim() && !spec.server.trim())
    throw Error("Enter the server command or clear the browser check.");
  p.execution = execution.parse({
    tests: spec.tests
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean),
    browser: spec.expect.trim()
      ? {
          server: spec.server,
          port: spec.port,
          expect: spec.expect,
          click: spec.click.trim() || undefined,
        }
      : undefined,
    visual: spec.visual === "on",
  });
  return db.tx(() => {
    if (
      db.meta("revoked") ||
      db.meta("halt") ||
      db.all("project").some((x) => x.id === p.id || x.path === p.path)
    )
      throw Error("Profile locked or project already registered.");
    db.put("project", p.id, p);
    if (spec.github) {
      if (!d.repo || d.repo !== spec.github) throw Error("GitHub origin changed.");
      bindGitHub(db, p.id, d.repo);
    }
    db.log("project-add", p.id, { framework: d.framework, base: d.head });
    return `${p.name} added read-only. No commands have run.`;
  });
}
