import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { type Evidence, type Project, redact, type Task, uid } from "./store.js";

export function git(cwd: string, ...args: string[]) {
  return execFileSync(
    "git",
    ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args],
    {
      cwd,
      encoding: "utf8",
      timeout: 30000,
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH, HOME: process.env.HOME, GIT_TERMINAL_PROMPT: "0" },
    },
  ).trimEnd();
}
export function projectCommit(p: Project) {
  return git(p.path, "rev-parse", "--verify", `refs/heads/${p.branch}`);
}
export function register(name: string, path: string, demo = false): Project {
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!id || id.length > 60) throw Error("Use a short name with letters or digits");
  const repo = demo ? resolve(path) : realpathSync(path);
  if (!demo && git(repo, "rev-parse", "--show-toplevel") !== repo)
    throw Error("Register the Git root");
  const branch = demo ? "main" : git(repo, "symbolic-ref", "--short", "HEAD");
  if (!demo) git(repo, "rev-parse", "--verify", "HEAD");
  return {
    id,
    name,
    path: repo,
    branch,
    aliases: [],
    agent: "codex",
    goal: "",
    priority: 0,
    paused: false,
    writes: false,
    execution: { image: "relay-runner:local", tests: [] },
    manager: false,
    seconds: 600,
    usd: 2,
    rules: [],
    created: Date.now(),
    updated: Date.now(),
  };
}
export function isolate(p: Project, t: Task, base?: string) {
  const branch = `relay/${t.id}`;
  if (!t.base) {
    if (existsSync(t.dir)) throw Error("Existing workspace. Inspect before recovery.");
    t.base = base ?? git(p.path, "rev-parse", "--verify", `refs/heads/${p.branch}`);
    mkdirSync(dirname(t.dir), { recursive: true });
    git(p.path, "worktree", "add", "-b", branch, t.dir, t.base);
  }
  if (
    realpathSync(t.dir) !== t.dir ||
    git(t.dir, "branch", "--show-current") !== branch ||
    git(t.dir, "rev-parse", "HEAD") !== t.base ||
    realpathSync(git(t.dir, "rev-parse", "--path-format=absolute", "--git-common-dir")) !==
      realpathSync(git(p.path, "rev-parse", "--path-format=absolute", "--git-common-dir"))
  )
    throw Error("Worktree ownership or base changed");
}
const safe = /^(?:[a-zA-Z0-9_@+[\]-][\w.@+ [\]()-]*\/)*[a-zA-Z0-9_@+[\]-][\w.@+ [\]()-]*$/;
function file(root: string, path: string) {
  if (
    !safe.test(path) ||
    /secret|password|credential|token|private.key|node_modules|\.(?:env|pem|p12|key|sqlite|db)$|^id_rsa/i.test(
      path,
    )
  )
    throw Error("Unsupported or sensitive file");
  let cur = root;
  for (const part of path.split("/")) {
    cur = join(cur, part);
    try {
      const stat = lstatSync(cur);
      if (
        stat.isSymbolicLink() ||
        (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1 || stat.size > 4 * 1024 * 1024))
      )
        throw Error("Unsafe file");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
  return cur;
}
function content(root: string, path: string) {
  const f = file(root, path);
  if (!existsSync(f)) return "";
  const s = readFileSync(f, "utf8");
  if (s.includes("\0") || s.includes("\uFFFD") || redact(s) !== s)
    throw Error("Skipped binary or sensitive content");
  return s;
}
export function snapshot(t: Pick<Task, "dir">) {
  const paths = git(t.dir, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
    .split("\0")
    .filter(Boolean);
  const files: Record<string, string> = Object.create(null);
  let total = 0;
  for (const path of paths) {
    try {
      files[path] = content(t.dir, path);
    } catch {
      continue;
    }
    total += files[path].length;
    if (total > 64000000) throw Error("Project exceeds 64M text staging limit");
  }
  return files;
}
export const resultSchema = z.strictObject({ summary: z.string(), question: z.string() });
export type Result = z.infer<typeof resultSchema>;
type Replacement = { path: string; before: string; after: string };
export function apply(
  t: Pick<Task, "dir" | "write" | "files">,
  files: Record<string, string>,
  edits: Replacement[],
) {
  if (edits.length && (!t.write || edits.length > 30)) throw Error("Write policy rejected edits");
  const changed = new Map<string, string>();
  for (const { path, before, after } of edits) {
    const original = content(t.dir, path);
    if (
      original !== (files[path] ?? "") ||
      (!before && existsSync(file(t.dir, path)) && !Object.hasOwn(files, path))
    )
      throw Error("File changed or outside supplied context");
    const s = changed.get(path) ?? original;
    if (before ? s.split(before).length !== 2 : s !== "")
      throw Error("Edit did not match exactly once");
    const next = before ? s.replace(before, () => after) : after;
    if (next.length > 4 * 1024 * 1024 || next.includes("\0") || redact(next) !== next)
      throw Error("Invalid edit");
    changed.set(path, next);
  }
  for (const [path, s] of changed) {
    const f = file(t.dir, path);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, s);
  }
  t.files = [...new Set([...t.files, ...changed.keys()])];
}
export function verify(t: Task): Evidence[] {
  const evidence: Evidence[] = t.criteria.map((check) => ({ check, verdict: "unverified" }));
  if (t.files.length) {
    try {
      git(t.dir, "diff", "--check", "HEAD");
      evidence.push({ check: "Git whitespace (tracked files)", verdict: "passed" });
    } catch {
      evidence.push({ check: "Git whitespace (tracked files)", verdict: "failed" });
    }
    for (const path of t.files.filter((f) => /\.(?:[mc]?js|json)$/.test(f))) {
      let ok = false;
      try {
        const s = content(t.dir, path);
        if (path.endsWith(".json")) {
          JSON.parse(s);
          ok = true;
        } else
          ok =
            spawnSync(process.execPath, ["--check", "-"], { input: s, env: {}, timeout: 3000 })
              .status === 0;
      } catch {}
      evidence.push({ check: `Syntax ${path}`, verdict: ok ? "passed" : "failed" });
    }
  }
  return evidence;
}

// A scratch index includes new files without staging anything in the owner's index.
export function patch(t: Task) {
  if (!t.files.length) return "";
  if (!t.base || git(t.dir, "rev-parse", "HEAD") !== t.base)
    throw Error("Unexpected worktree base");
  for (const path of t.files) content(t.dir, path);
  const index = join(dirname(t.dir), uid());
  function run(...args: string[]) {
    return execFileSync(
      "git",
      ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args],
      {
        cwd: t.dir,
        encoding: "utf8",
        timeout: 12000,
        maxBuffer: 8 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          GIT_INDEX_FILE: index,
          GIT_TERMINAL_PROMPT: "0",
        },
      },
    );
  }
  try {
    run("read-tree", t.base);
    run("--literal-pathspecs", "add", "--", ...t.files);
    return run(
      "--literal-pathspecs",
      "diff",
      "--no-color",
      "--cached",
      "--no-ext-diff",
      "--no-textconv",
      t.base,
      "--",
      ...t.files,
    );
  } finally {
    if (existsSync(index)) unlinkSync(index);
  }
}
export const fingerprint = (diff: string) => createHash("sha256").update(diff).digest("hex");
export function reviewedPatch(t: Task) {
  const diff = patch(t);
  if (!diff || fingerprint(diff) !== t.fingerprint)
    throw Error("No current patch or files changed since review.");
  return diff;
}

// Never bind a real checkout into a shell. Materialize only the permitted files.
export class Stage {
  readonly parent: string;
  readonly files: Record<string, string>;
  readonly dir: string;
  readonly assets = new Map<string, Buffer>();
  constructor(readonly task: Pick<Task, "dir" | "write" | "files">) {
    this.files = snapshot(task);
    let bytes = 0;
    for (const path of git(task.dir, "ls-files", "-z", "--cached").split("\0")) {
      if (!/\.(png|jpe?g|webp|gif|ico|woff2?|ttf|avif)$/i.test(path)) continue;
      let buffer: Buffer;
      try {
        buffer = readFileSync(file(task.dir, path));
      } catch {
        continue;
      }
      bytes += buffer.byteLength;
      if (bytes > 64000000) throw Error("Project exceeds asset staging limit");
      delete this.files[path];
      this.assets.set(path, buffer);
    }
    this.parent = mkdtempSync(join(dirname(task.dir), "stage-"));
    try {
      this.dir = this.copy();
    } catch (e) {
      this.close();
      throw e;
    }
  }
  copy() {
    const root = mkdtempSync(join(this.parent, "work-"));
    for (const [path, data] of [...Object.entries(this.files), ...this.assets]) {
      const out = join(root, path);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, data, {
        mode: lstatSync(join(this.task.dir, path)).mode & 0o111 ? 0o700 : 0o600,
        flag: "wx",
      });
    }
    return root;
  }
  collect() {
    const edits: Replacement[] = [];
    const seen = new Set<string>();
    let count = 0;
    const visit = (dir: string, prefix: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (++count > 50000 || prefix.length > 1024) throw Error("Too many generated files");
        const path = prefix + entry.name;
        if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory()))
          throw Error("Unsupported file in sandbox");
        if (entry.isDirectory()) {
          if (
            ![
              "node_modules",
              "dist",
              "coverage",
              ".cache",
              ".next",
              "__pycache__",
              "target",
            ].includes(entry.name) ||
            [...Object.keys(this.files), ...this.assets.keys()].some((f) =>
              f.startsWith(`${path}/`),
            )
          )
            visit(join(dir, entry.name), `${path}/`);
          continue;
        }
        const asset = this.assets.get(path);
        if (asset) {
          if (!asset.equals(readFileSync(file(this.dir, path))))
            throw Error("Binary assets are read-only");
          seen.add(path);
          continue;
        }
        const after = content(this.dir, path);
        seen.add(path);
        if (after !== this.files[path]) edits.push({ path, before: this.files[path] ?? "", after });
        if (edits.length > 30) throw Error("Limit exceeded: 30 changed files per turn.");
      }
    };
    visit(this.dir, "");
    if ([...Object.keys(this.files), ...this.assets.keys()].some((p) => !seen.has(p)))
      throw Error("Removing existing files is outside the write policy.");
    apply(this.task, this.files, edits);
    for (const e of edits) this.files[e.path] = e.after;
  }
  close() {
    rmSync(this.parent, { recursive: true, force: true });
  }
}
