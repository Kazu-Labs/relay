import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { pilotEnvironment } from "./pilot.mjs";

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 24 || (major === 24 && minor < 14)) throw Error("Install Node 24.14 or later first.");
const mode = process.argv[2] ?? "demo";
if (mode === "pilot" && process.platform !== "darwin")
  throw Error("Personal pilot mode requires macOS.");
if (!["pilot", "demo", "awake", "local", "cloud", "build"].includes(mode))
  throw Error("Choose pilot, demo, awake, local, cloud or build.");
process.chdir(fileURLToPath(new URL("../", import.meta.url)));
function run(name, ...args) {
  const p = spawnSync(name, args, {
    stdio: "inherit",
    env: mode === "pilot" ? pilotEnvironment(homedir(), process.env) : process.env,
  });
  if (p.error) throw p.error;
  if (p.status !== 0) process.exit(p.status ?? 1);
}
const pnpm = spawnSync("pnpm", ["--version"], {
  encoding: "utf8",
  env: mode === "pilot" ? pilotEnvironment(homedir(), process.env) : process.env,
});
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
if (mode === "pilot")
  run(process.execPath, "dist/cli.js", "dashboard", "--wizard", "--mode", "awake", "--open");
else if (mode !== "build")
  run(
    process.execPath,
    "dist/cli.js",
    "dashboard",
    ...(mode === "demo" ? ["--demo"] : ["--mode", mode]),
    ...(process.platform === "darwin" ? ["--open"] : []),
  );
