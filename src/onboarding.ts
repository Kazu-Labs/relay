import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { parse } from "yaml";
import { z } from "zod";
import { environment, mode } from "./auth.js";
import { keychainItems } from "./config.js";
import { execution, imageId, runnerImage } from "./sandbox.js";
import type { Agent, Store } from "./store.js";
import { register } from "./workspace.js";

const base = fileURLToPath(new URL("../", import.meta.url));
const exec = promisify(execFile);
const clients = "clients-0.180.0-2.1.358";
const bins = (dir: string) => join(dir, "node_modules", ".bin");
export function macPath(root: string) {
  return [
    dirname(process.execPath),
    bins(join(root, clients)),
    join(process.env.HOME || root, ".local/share/relay-clients/node_modules/.bin"),
    "/Applications/Docker.app/Contents/Resources/bin",
    process.env.PATH,
  ]
    .filter(Boolean)
    .join(":");
}

export function firstRun(db: Store) {
  const file = join(db.root, ".env");
  if (existsSync(file)) return;
  writeFileSync(
    file,
    [
      "RELAY_MODE=awake",
      "RELAY_CODEX_MODE=subscription",
      "RELAY_CLAUDE_MODE=subscription",
      "RELAY_CHAT_APIS=off",
      "RELAY_DAILY_USD=0",
      `RELAY_TZ=${Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"}`,
      "RELAY_QUIET_FROM=00:00",
      "RELAY_QUIET_UNTIL=00:00",
      "RELAY_BATCH_SECONDS=0",
      "",
    ].join("\n"),
    { flag: "wx", mode: 0o600 },
  );
  db.put("meta", "onboarding", true);
}

export function personal() {
  return (
    mode("codex") === "subscription" &&
    mode("claude") === "subscription" &&
    process.env.RELAY_MODE !== "cloud" &&
    !keychainItems(process.env.RELAY_KEYCHAIN).length &&
    !process.env.RELAY_OPENAI_API_KEY &&
    !process.env.RELAY_GEMINI_API_KEY &&
    (!process.env.RELAY_CHAT_APIS || process.env.RELAY_CHAT_APIS === "off")
  );
}

// Use a private temporary working directory and a clean environment, including for npm.
function localEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const k of ["HOME", "PATH", "USER", "LOGNAME", "TMPDIR", "LANG"])
    if (process.env[k]) env[k] = process.env[k];
  return env;
}
async function version(name: string, env = localEnv()) {
  try {
    const { stdout } = await exec(name, ["--version"], { env, timeout: 12000, cwd: tmpdir() });
    return stdout.match(/\b\d+\.\d+\.\d+\b/)?.[0] || "";
  } catch {
    return "";
  }
}
export async function clientsReady(env = localEnv()) {
  const [codex, claude] = await Promise.all([version("codex", env), version("claude", env)]);
  return { codex, claude };
}
// npm is used only on a user-requested install, never embedded in the app.
export function verifyInstaller(data: Uint8Array) {
  const digest = createHash("sha512").update(data).digest("base64");
  if (
    digest !==
    "ztsxKxt/kkIaAs+2i0GU6I+DRmUdrNasxTZKJe9TCdSjKxlhah/4r/hl5ygMD6XAg1qZ9c2TNomR4qgOydp10g=="
  )
    throw Error("The installer does not match npm 11.19.1.");
}
async function install(dir: string, source: string, signal: AbortSignal) {
  for (const file of ["package.json", "package-lock.json"])
    copyFileSync(join(base, source, file), join(dir, file));

  const args = [
    "ci",
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
    source === "macos/metadata" ? "--omit=optional" : "--include=optional",
    "--registry=https://registry.npmjs.org",
  ];
  const opts = {
    cwd: dir,
    env: {
      ...localEnv(),
      HTTPS_PROXY: process.env.HTTPS_PROXY,
      NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS,
      npm_config_update_notifier: "false",
      npm_config_userconfig: "/dev/null",
      npm_config_globalconfig: join(dir, "no-global-config"),
      npm_config_cache: join(dir, ".cache"),
    },
    timeout: 600000,
    signal,
  };
  if (process.platform === "darwin" || existsSync(join(base, "runtime-inventory.json"))) {
    const stage = mkdtempSync(join(dir, ".npm-installer-"));
    const archive = join(stage, "npm.tgz");
    try {
      await exec(
        "/usr/bin/curl",
        [
          "-q",
          "--fail",
          "--silent",
          "--show-error",
          "--max-time",
          "120",
          "--max-filesize",
          "16777216",
          "--output",
          archive,
          "https://registry.npmjs.org/npm/-/npm-11.19.1.tgz",
        ],
        opts,
      );
      verifyInstaller(readFileSync(archive));
      await exec("/usr/bin/tar", ["-xzf", archive, "-C", stage], opts);
      await exec(process.execPath, [join(stage, "package/bin/npm-cli.js"), ...args], opts);
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  } else await exec("npm", args, opts);
  rmSync(join(dir, ".cache"), { recursive: true, force: true });
}

// Metadata imports are optional. The distributable contains only the locked manifest.
const metadataDir = "session-import-0.3.358";
export function metadataModule(root: string) {
  return join(root, metadataDir, "node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs");
}
export async function installMetadata(db: Store, signal: AbortSignal) {
  if (process.env.RELAY_PILOT === "1") throw Error("Claude SDK imports are off in the pilot.");
  if (existsSync(metadataModule(db.loginRoot)))
    return "Claude session imports are already installed.";
  const dir = mkdtempSync(join(db.loginRoot, ".import-"));
  try {
    await install(dir, "macos/metadata", signal);
    signal.throwIfAborted();
    renameSync(dir, join(db.loginRoot, metadataDir));
    return "Claude session imports installed for this profile.";
  } catch {
    throw Error(
      "Could not install session imports. Check network and disk space. Existing chats are unchanged.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function installClients(db: Store, signal: AbortSignal) {
  const target = join(db.root, clients);
  if (existsSync(target))
    throw Error(
      "Relay's private clients already exist. Check the installation before replacing them.",
    );
  const dir = mkdtempSync(join(db.root, ".install-"));
  try {
    await install(dir, "macos/clients", signal);
    // Only run the official Claude native binary installer from the locked package.
    const env: NodeJS.ProcessEnv = { ...localEnv(), FAIL_ON_MISSING_NATIVE: "1" };
    await exec(
      process.execPath,
      [join(dir, "node_modules/@anthropic-ai/claude-code/install.cjs")],
      { env, cwd: dir, signal, timeout: 60000 },
    );
    const tools = await clientsReady({ ...env, PATH: `${bins(dir)}:${env.PATH}` });
    if (tools.codex !== "0.180.0" || tools.claude !== "2.1.358") throw Error();
    signal.throwIfAborted();
    renameSync(dir, target);
    return tools;
  } catch {
    throw Error(
      "Could not install the official clients. Check your network, storage and Mac architecture, then retry.",
    );
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

export async function signIn(db: Store, agent: Agent, signal: AbortSignal) {
  if (mode(agent) !== "subscription") throw Error("Choose subscription mode first.");
  // The CLI owns the browser flow and callback. Discard all CLI output, including login URLs.
  const { spawn } = await import("node:child_process");
  const child = spawn(agent, agent === "codex" ? ["login"] : ["auth", "login", "--claudeai"], {
    env: environment(agent, db.root),
    cwd: db.root,
    stdio: "ignore",
    timeout: 300000,
    signal,
  });
  const ok = await new Promise<boolean>((resolve) => {
    child.once("error", () => resolve(false));
    child.once("close", (code) => resolve(code === 0));
  });
  if (!ok)
    throw Error(
      "Sign-in did not complete. Check that the client is installed and your browser can open, then retry.",
    );
}

export async function slackAccount(input: unknown, request = fetch) {
  const tokens = z
    .strictObject({
      SLACK_APP_TOKEN: z
        .string()
        .trim()
        .regex(/^xapp-[\w-]+$/)
        .max(500),
      SLACK_BOT_TOKEN: z
        .string()
        .trim()
        .regex(/^xoxb-[\w-]+$/)
        .max(500),
    })
    .parse(input);
  async function call(method: string, token: string, error: string) {
    try {
      const res = await request(`https://slack.com/api/${method}`, {
        method: "POST",
        redirect: "error",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        signal: AbortSignal.timeout(12000),
      });
      const result = await res.json();
      if (!res.ok || result.ok !== true) throw Error();
      return result;
    } catch {
      throw Error(error);
    }
  }
  const user = await call(
    "auth.test",
    tokens.SLACK_BOT_TOKEN,
    "Slack could not verify the bot token. Check the workspace installation and network.",
  );
  if (!user.bot_id || !user.team_id) throw Error("Install Relay as a bot in your workspace.");
  // Request a short-lived Socket Mode URL to validate connections:write. Never persist or expose it.
  await call(
    "apps.connections.open",
    tokens.SLACK_APP_TOKEN,
    "Check Socket Mode and the app token’s connections:write scope.",
  );
  return { tokens, team: String(user.team || user.team_id).slice(0, 100) };
}
export async function dockerReady() {
  const env = localEnv();
  let git = false;
  try {
    await exec("/usr/bin/xcode-select", ["-p"], { env, timeout: 5000 });
    git = !!(await version("git"));
  } catch {}
  const docker = existsSync("/Applications/Docker.app");
  let online = false,
    runner = false;
  try {
    const { stdout } = await exec(
      "docker",
      ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
      { env, timeout: 10000 },
    );
    if (!stdout.trim().startsWith("unix:///")) throw Error();
    await exec("docker", ["info", "--format", "{{.ServerVersion}}"], { env, timeout: 10000 });
    online = true;
    runner = !!(await imageId(runnerImage));
  } catch {}
  return { git, docker, online, runner };
}
export async function openUtility(name: unknown) {
  const git = name === "git";
  if (!git && name !== "docker") throw Error("Unknown installer");
  try {
    await exec(
      git ? "/usr/bin/xcode-select" : "/usr/bin/open",
      git ? ["--install"] : ["-a", "Docker"],
      { env: localEnv(), timeout: 15000 },
    );
  } catch {
    throw Error(
      "Could not open the installer. Check System Settings or open Docker Desktop, then check again.",
    );
  }
}
export async function buildRunner(signal: AbortSignal) {
  if (!(await dockerReady()).online) throw Error("Start Docker Desktop with a local socket first.");
  const dir = mkdtempSync(join(tmpdir(), "relay-runner-"));
  try {
    await install(dir, "runner", signal);
    for (const name of ["Dockerfile", "browser.mjs", ".dockerignore"])
      copyFileSync(join(base, "runner", name), join(dir, name));
    await exec("docker", ["build", "--quiet", "-t", runnerImage, "."], {
      cwd: dir,
      env: localEnv(),
      signal,
      timeout: 900000,
    });
    await imageId(runnerImage);
  } catch {
    throw Error(
      "Could not build the runner. Check Docker Desktop, internet and available disk space, then retry.",
    );
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

export function practice(db: Store) {
  const old = db.get("project", "playground");
  if (old) {
    if (db.meta("practice") === old.path && old.writes && !old.paused) return old.id;
    throw Error("Playground is already in use. Existing project permissions were preserved.");
  }
  const dir = mkdtempSync(join(db.root, "playground-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd: dir,
      env: { ...localEnv(), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
      timeout: 20000,
      stdio: "ignore",
    });
  try {
    git("init", "-b", "main");
    const file = (name: string, text: string) =>
      writeFileSync(join(dir, name), text, { flag: "wx", mode: 0o600 });
    file(
      "index.html",
      `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Relay Playground</title>
<style>
  body { display:grid; place-content:center; height:100vh; margin:0; background:#f6f6f1 }
  button { font:600 24px system-ui; background:#153D36; color:white; padding:18px 42px; border:0; border-radius:10px; cursor:pointer }
</style>
<button onclick="this.textContent='Broken'">Start</button>
</html>
`,
    );
    file(
      "app.test.cjs",
      `const { test } = require("node:test");
const assert = require("node:assert/strict");
const html = require("node:fs").readFileSync("index.html","utf8");
test("Start button has its initial label", () => assert.match(html, />Start<\\/button>/));
test("Ready label is present in the source", () => assert.match(html, /Ready/));
`,
    );
    file(
      "server.cjs",
      `const page = require("node:fs").readFileSync("index.html");
require("node:http").createServer((req,res) => {
  res.writeHead(200, {"Content-Type":"text/html; charset=utf-8"});
  res.end(page);
}).listen(3000,"127.0.0.1");
`,
    );
    git("add", "index.html", "app.test.cjs", "server.cjs");
    git(
      "-c",
      "user.name=Relay",
      "-c",
      "user.email=relay@example.invalid",
      "commit",
      "-m",
      "Start the playground with a failing button test",
    );
    const p = register("Playground", dir);
    p.execution = execution.parse({
      tests: ["node --test"],
      browser: { server: "node server.cjs", port: 3000, click: "button", expect: "Ready" },
    });
    p.writes = true;
    db.tx(() => {
      if (db.get("project", p.id)) throw Error();
      db.put("project", p.id, p);
      db.put("meta", "practice", p.path);
      db.log("practice-created", p.id);
    });
    return p.id;
  } catch {
    rmSync(dir, { force: true, recursive: true });
    throw Error("Could not prepare Playground. Check Git and the project list.");
  }
}
export function manifest() {
  const yaml = readFileSync(join(base, "slack-manifest.yaml"), "utf8");
  return { yaml, json: JSON.stringify(parse(yaml)) };
}

// Finder returns a path to review in the dashboard. Opening the picker grants no access.
export async function chooseFolder(signal: AbortSignal) {
  if (process.platform !== "darwin") throw Error("Enter a local Git folder path.");
  const script = `try
    return POSIX path of (choose folder with prompt "Choose the root of a trusted Git project")
  on error number -128
    return ""
  end try`;
  const { stdout } = await exec("/usr/bin/osascript", ["-e", script], {
    env: localEnv(),
    timeout: 120000,
    signal,
  });
  const path = stdout.replace(/\n$/, "").replace(/\/$/, "");
  if (!path) return "";
  if (!path.startsWith("/") || /[\r\n]/.test(path))
    throw Error("Choose a folder without newlines in its path.");
  return path;
}
