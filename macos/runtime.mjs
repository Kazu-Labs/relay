// Always stage from a fresh directory. Never ship development credentials or a CLI login.
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import assets from "../ui/demo/assets.json" with { type: "json" };
import { inventory } from "./inventory.mjs";

export function runtime(dir, npm = join(dirname(process.execPath), "../lib/node_modules/npm")) {
  mkdirSync(dir, { recursive: true });
  for (const file of [
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "LICENSE",
    "README.md",
    ".env.example",
    "slack-manifest.yaml",
    "slack-cloud-manifest.yaml",
  ])
    copyFileSync(file, join(dir, file));
  mkdirSync(join(dir, "dist"));
  for (const file of readdirSync("src"))
    if (/^[a-z-]+\.ts$/.test(file)) {
      const js = file.replace(/\.ts$/, ".js");
      copyFileSync(join("dist", js), join(dir, "dist", js));
    }
  for (const [folder, files] of Object.entries({
    ui: ["index.html", "app.js", "style.css", "mark.svg", "wizard.js", "wizard.css", "return.js"],
    "ui/demo": ["assets.json", ...Object.keys(assets)],
    "macos/metadata": ["package.json", "package-lock.json"],
    "macos/clients": ["package.json", "package-lock.json"],
    docs: [
      "notices.md",
      "pilot.md",
      "field-guide.md",
      "modes.md",
      "mac-wizard.md",
      "setup.md",
      "conversations.md",
      "execution.md",
      "architecture.md",
      "controls.md",
      "workflows.md",
      "integrations.md",
    ],
    runner: [
      ".dockerignore",
      "bridge.mjs",
      "browser.mjs",
      "Dockerfile",
      "package.json",
      "package-lock.json",
    ],
  })) {
    mkdirSync(join(dir, folder), { recursive: true });
    for (const file of files) copyFileSync(join(folder, file), join(dir, folder, file));
  }
  cpSync(npm, join(dir, "macos/npm"), { recursive: true, verbatimSymlinks: true });
  execFileSync(process.execPath, [join(dir, "macos/npm/bin/npm-cli.js"), "--version"]);
  execFileSync(
    "pnpm",
    ["install", "--prod", "--ignore-scripts", "--no-optional", "--frozen-lockfile"],
    { cwd: dir, stdio: "inherit" },
  );
  // Remove package manager metadata containing build paths and unnecessary executable shims.
  for (const file of [".bin", ".modules.yaml", ".pnpm-workspace-state-v1.json", ".pnpm/lock.yaml"])
    rmSync(join(dir, "node_modules", file), { force: true, recursive: true });
  const smoke = mkdtempSync(join(tmpdir(), "relay-smoke-"));
  try {
    const opts = {
      cwd: dir,
      env: { PATH: process.env.PATH, HOME: smoke, RELAY_HOME: smoke },
      encoding: "utf8",
    };
    const output = execFileSync(process.execPath, ["dist/cli.js", "demo"], {
      ...opts,
      input: "new Codex Smoke | Hello\n/exit\n",
    });
    if (!output.includes("OFFLINE DEMO") || !output.includes("Queued."))
      throw Error("Packaged CLI smoke test failed");
    execFileSync(process.execPath, ["dist/cli.js", "init"], opts);
    inventory(dir);
    const report = JSON.parse(execFileSync(process.execPath, ["dist/cli.js", "support"], opts));
    if (report.format !== "relay-support-v1" || report.paired)
      throw Error("Unexpected packaged profile.");
  } finally {
    rmSync(smoke, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const temp = mkdtempSync(join(tmpdir(), "relay-stage-"));
  try {
    runtime(temp);
    console.log("Packaged dependency tree passed offline smoke tests.");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
