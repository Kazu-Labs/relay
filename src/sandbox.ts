import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { type Evidence, redact, type Task, uid } from "./store.js";

const exec = promisify(execFile);
const env = () => ({ PATH: process.env.PATH, HOME: process.env.HOME });
export const runnerImage = "relay-runner:local";
export const execution = z.strictObject({
  visual: z.boolean().optional(),
  image: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._:/@-]*$/)
    .default(runnerImage),
  tests: z.array(z.string().trim().min(1).max(2048)).max(8).default([]),
  browser: z
    .strictObject({
      server: z.string().trim().min(1).max(2048),
      port: z.coerce.number().int().min(1024).max(65535),
      path: z
        .string()
        .regex(/^\/(?![/\\])/)
        .default("/"),
      click: z.string().min(1).optional(),
      expect: z.string().trim().min(1).max(240),
      width: z.coerce.number().int().min(320).max(1920).default(1280),
      height: z.coerce.number().int().min(320).max(1200).default(800),
    })
    .optional(),
});
export type Execution = z.infer<typeof execution>;
export const shellSchema = z.strictObject({ command: z.string().min(1).max(32000) });
export type Outcome = { code: number; output: string };

export async function imageId(name: string) {
  const context = await exec(
    "docker",
    ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
    { env: env(), timeout: 10000 },
  );
  if (!context.stdout.trim().startsWith("unix:///"))
    throw Error("Only local Docker sockets are supported");
  const { stdout } = await exec("docker", ["image", "inspect", "--format", "{{.Id}}", name], {
    env: env(),
    timeout: 10000,
  });
  return z
    .string()
    .regex(/^sha256:[a-f0-9]{64}$/)
    .parse(stdout.trim());
}
function options(name: string, dir?: string, write = false, network = "none") {
  if (dir?.includes(",")) throw Error("Docker mount paths cannot contain commas");
  const user = process.getuid?.() || 1000;
  return [
    "run",
    "--pull=never",
    "--rm",
    "--name",
    name,
    "--network",
    network,
    "--init",
    "--no-healthcheck",
    "--read-only",
    "--user",
    `${user}:${process.getgid?.() || 1000}`,
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--memory=1536m",
    "--cpus=2",
    "--pids-limit=192",
    "--ulimit",
    "nofile=2048:2048",
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,size=384m,mode=1777",
    "--env",
    "HOME=/tmp",
    "--env",
    "CI=1",
    "--workdir",
    "/work",
    ...(dir ? ["--mount", `type=bind,src=${dir},dst=/work${write ? "" : ",readonly"}`] : []),
  ];
}
async function dispose(name: string) {
  await exec("docker", ["rm", "--force", name], { env: env(), timeout: 10000 }).catch((e) => {
    if (!/No such container/i.test(e.stderr ?? ""))
      throw Error(`Unable to confirm sandbox cleanup: ${name}`);
  });
}
function commandArgs(image: string, command: string, seconds: number) {
  return [
    "--entrypoint",
    "/usr/bin/timeout",
    image,
    "-k",
    "2",
    String(seconds),
    "/bin/sh",
    "-c",
    command,
  ];
}
export async function shell(
  image: string,
  dir: string,
  write: boolean,
  command: string,
  signal: AbortSignal,
): Promise<Outcome> {
  signal.throwIfAborted();
  const name = `relay-${uid()}`;
  const args = [...options(name, dir, write), ...commandArgs(image, command, 90)];
  try {
    const { stdout, stderr } = await exec("docker", args, {
      env: env(),
      signal,
      timeout: 100000,
      maxBuffer: 2 * 1024 * 1024,
    });
    return { code: 0, output: redact(stdout + stderr).slice(-24000) };
  } catch (e) {
    signal.throwIfAborted();
    const err = e as { code?: number; stderr?: string; stdout?: string };
    if (typeof err.code !== "number" || err.code === 125)
      throw Error("Sandbox failed to run, timed out or exceeded its output limit.");
    return {
      code: err.code,
      output: redact((err.stdout || "") + (err.stderr || "")).slice(-24000),
    };
  } finally {
    await dispose(name);
  }
}
export async function browserCheck(
  image: string,
  browserImage: string,
  dir: string,
  config: NonNullable<Execution["browser"]>,
  signal: AbortSignal,
  dest: string,
  record = process.env.RELAY_VISUAL_REVIEW === "1",
): Promise<Evidence> {
  const app = `relay-web-${uid()}`,
    browser = `relay-browser-${uid()}`;
  const { server, ...probe } = config;
  const check = `Chromium ${probe.width}×${probe.height} ${probe.path} · ${probe.expect}`;
  signal.throwIfAborted();
  try {
    await exec(
      "docker",
      [
        ...options(app, dir, true),
        "--detach",
        "--log-driver=none",
        ...commandArgs(image, server, 70),
      ],
      { env: env(), signal, timeout: 35000 },
    );
    const { stdout } = await exec(
      "docker",
      [
        ...options(browser, undefined, false, `container:${app}`),
        "--entrypoint",
        "/usr/bin/timeout",
        browserImage,
        "-k",
        "2",
        "50",
        "node",
        "/opt/relay/browser.mjs",
        JSON.stringify({ ...probe, record }),
      ],
      { env: env(), signal, timeout: 60000, maxBuffer: 12 * 1024 * 1024 },
    );
    const { failure, png, frames } = z
      .strictObject({
        failure: z.string(),
        png: z.base64(),
        frames: z.array(z.base64()).max(60).optional(),
      })
      .parse(JSON.parse(stdout));
    const bytes = Buffer.from(png, "base64");
    if (!bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
      throw Error("Missing PNG");
    mkdirSync(dest, { recursive: true, mode: 0o700 });
    const artifact = join(dest, `${uid()}.png`);
    writeFileSync(artifact, bytes, { flag: "wx", mode: 0o600 });
    let video: string | undefined;
    if (frames?.length && record) {
      const out = join(dest, `${uid()}.mp4`);
      const result = spawnSync(
        "ffmpeg",
        [
          "-nostdin",
          "-loglevel",
          "error",
          "-f",
          "image2pipe",
          "-framerate",
          "4",
          "-vcodec",
          "mjpeg",
          "-i",
          "pipe:0",
          "-vf",
          "pad=ceil(iw/2)*2:ceil(ih/2)*2,tpad=stop_mode=clone:stop_duration=1",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-threads",
          "2",
          "-movflags",
          "+faststart",
          "-n",
          out,
        ],
        {
          env: env(),
          timeout: 12000,
          input: Buffer.concat(frames.map((f) => Buffer.from(f, "base64"))),
          stdio: ["pipe", "ignore", "ignore"],
        },
      );
      if (result.status === 0) video = out;
    }
    return {
      check,
      artifact,
      video,
      verdict: failure ? "failed" : "passed",
      detail: redact(failure).slice(0, 500),
    };
  } catch {
    signal.throwIfAborted();
    return {
      check,
      verdict: "failed",
      detail:
        "Browser or local app failed to start or timed out. Check the runner image and server command.",
    };
  } finally {
    await Promise.all([dispose(browser), dispose(app)]);
  }
}

export function viewports(policy: Execution) {
  if (!policy.browser) return [];
  const base = policy.browser;
  if (!policy.visual) return [base];
  return [
    base,
    {
      ...base,
      ...(base.width >= 720 ? { width: 390, height: 844 } : { width: 1280, height: 800 }),
    },
  ];
}

export async function independentChecks(
  t: Task | { scratch: string },
  policy: Execution,
  image: string,
  browserImage: string,
  copy: () => string,
  signal: AbortSignal,
) {
  const results: Evidence[] = [];
  for (const command of policy.tests) {
    const { code, output } = await shell(image, copy(), true, command, signal);
    const empty = /^# tests 0\s*$|^no tests found/im.test(output);
    results.push({
      check: `Command · ${redact(command)}`,
      verdict: code !== 0 ? "failed" : empty ? "unverified" : "passed",
      detail: `exit ${code}\n${output.slice(-1500)}`,
    });
  }
  for (const viewport of viewports(policy))
    results.push(
      await browserCheck(
        image,
        browserImage,
        copy(),
        viewport,
        signal,
        "scratch" in t ? t.scratch : join(t.dir, "..", "..", "evidence", t.id, `r${t.revision}`),
        !("scratch" in t) && (policy.visual || process.env.RELAY_VISUAL_REVIEW === "1"),
      ),
    );
  return results;
}
