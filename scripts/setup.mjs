import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 24 || (major === 24 && minor < 14)) throw Error("Install Node 24.14 or later first.");
const mode = process.argv[2] ?? "demo";
if (!["demo", "awake", "local", "cloud", "build"].includes(mode))
  throw Error("Choose demo, awake, local, cloud or build.");
process.chdir(fileURLToPath(new URL("../", import.meta.url)));
function run(name, ...args) {
  const p = spawnSync(name, args, { stdio: "inherit" });
  if (p.error) throw p.error;
  if (p.status !== 0) process.exit(p.status ?? 1);
}
const pnpm = spawnSync("pnpm", ["--version"], { encoding: "utf8" });
if (pnpm.stdout?.trim() === "11.25.0") run("pnpm", "install", "--frozen-lockfile");
else
  run(
    "npm",
    "exec",
    "--yes",
    "--package=pnpm@11.25.0",
    "--",
    "pnpm",
    "install",
    "--frozen-lockfile",
  );
run(process.execPath, "node_modules/typescript/bin/tsc");
if (mode !== "build")
  run(
    process.execPath,
    "dist/cli.js",
    "dashboard",
    ...(mode === "demo" ? ["--demo"] : ["--mode", mode]),
    ...(process.platform === "darwin" ? ["--open"] : []),
  );
