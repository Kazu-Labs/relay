import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { constants, copyFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { mode } from "./auth.js";
import type { syncMac } from "./link.js";

export const modes = z.enum(["local", "awake", "cloud"]);
export type RunMode = z.infer<typeof modes>;
export function initMode(home: string, selected: RunMode) {
  const file = join(home, ".env");
  if (existsSync(file)) {
    if ((process.env.RELAY_MODE || "local") !== selected)
      throw Error(
        "Existing settings preserved. Use a separate RELAY_HOME for cloud, or set RELAY_MODE in your existing file for local or awake.",
      );
    return `Relay settings already exist at ${file}`;
  }
  if (selected === "cloud") {
    const secret = randomBytes(32).toString("hex");
    const worker = join(home, "worker.json");
    writeFileSync(
      worker,
      `${JSON.stringify(
        {
          RELAY_SLACK_OWNER: "",
          SLACK_SIGNING_SECRET: "",
          SLACK_BOT_TOKEN: "",
          RELAY_CLOUD_TOKEN: secret,
          RELAY_CHAT_APIS: "off",
          RELAY_CHATGPT_MODEL: "gpt-4.1-mini",
          RELAY_CHAT_DAILY_CALLS: "20",
          RELAY_DAILY_CALLS: "50",
          RELAY_TZ: "UTC",
          RELAY_RATES: "{}",
        },
        null,
        2,
      )}\n`,
      { mode: 0o600, flag: "wx" },
    );
    writeFileSync(
      file,
      `RELAY_MODE=cloud
RELAY_CLOUD_URL=
RELAY_CLOUD_TOKEN=${secret}
RELAY_LINK_OWNER=
RELAY_CLAUDE_MODE=subscription
RELAY_CODEX_MODE=subscription
`,
      { mode: 0o600, flag: "wx" },
    );
    return `Private cloud settings created at ${worker}. Edit the Slack owner and secrets there. After deploying, set RELAY_CLOUD_URL and RELAY_LINK_OWNER in ${file}. See docs/modes.md. Keep the generated token private.`;
  }
  copyFileSync(new URL("../.env.example", import.meta.url), file, constants.COPYFILE_EXCL);
  if (selected === "awake") writeFileSync(file, "\nRELAY_MODE=awake\n", { flag: "a" });
  return `Relay · ${selected}\n1. Edit ${file} and create the Slack app from slack-manifest.yaml\n2. Run relay login codex and relay login claude\n3. Run relay doctor, add a project only for repository tasks\n4. Run relay start. In another terminal run relay pair. DM the code to Relay.\n5. DM new Codex Trip | Plan a weekend. See docs/modes.md for more options.`;
}

export async function keepAwake(platform = process.platform, launch = spawn) {
  if (platform !== "darwin") throw Error("Awake mode requires macOS. Use local or cloud here.");
  const guard = launch("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], {
    stdio: "ignore",
    env: {},
  });
  let stopped = false;
  await new Promise<void>((resolve, reject) => {
    guard.once("error", () => reject(Error("Could not start macOS caffeinate")));
    guard.once("spawn", resolve);
  });
  guard.once("exit", () => {
    if (!stopped)
      console.error(
        "macOS sleep prevention ended unexpectedly. Relay may disconnect during sleep.",
      );
  });
  console.log(
    "Relay · preventing idle sleep until stopped. Display sleep is allowed. Keep the lid open.",
  );
  return () => {
    stopped = true;
    guard.kill();
  };
}

export function cloudTransport(): Parameters<typeof syncMac>[1] {
  return cloudRequest("/exchange");
}
export function cloudRequest(path: "/exchange" | "/import") {
  if (
    mode("codex") !== "subscription" ||
    mode("claude") !== "subscription" ||
    [
      process.env.RELAY_GEMINI_API_KEY,
      process.env.RELAY_CHATGPT_API_KEY,
      process.env.RELAY_OPENAI_API_KEY,
      process.env.RELAY_ANTHROPIC_API_KEY,
      process.env.RELAY_CLAUDE_CHAT_API_KEY,
      process.env.RELAY_CHAT_APIS,
    ].some(Boolean)
  )
    throw Error(
      "Use subscription logins only on the Mac worker. Configure paid chats on Cloudflare.",
    );
  const token = process.env.RELAY_CLOUD_TOKEN;
  if (!token || !/^(?:[a-f0-9]{64})$/.test(token))
    throw Error("Set the generated RELAY_CLOUD_TOKEN");
  const url = new URL(process.env.RELAY_CLOUD_URL || "invalid:");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw Error("Set RELAY_CLOUD_URL to your trusted HTTPS Worker origin");
  return async (req: unknown) => {
    const body = JSON.stringify(req);
    if (Buffer.byteLength(body) > 500000)
      throw Error("The request exceeds the cloud transfer limit of 500 KB.");
    const res = await fetch(new URL(path, url), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body,
    });
    if (!res.ok) throw Error("Cloud request failed. Check owner, Worker URL and token.");
    return res.json();
  };
}
