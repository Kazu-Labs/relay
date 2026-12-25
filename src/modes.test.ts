import type { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import dotenv from "dotenv";
import { afterEach, expect, it, vi } from "vitest";
import { environment } from "./auth.js";
import { cloudTransport, initMode, keepAwake } from "./modes.js";

const fresh = () => mkdtempSync(join(tmpdir(), "relay-mode-"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("starts caffeinate only on macOS, scoped to the Relay process and never to the display", async () => {
  const child = Object.assign(new EventEmitter(), { kill: vi.fn() });
  const launch = vi.fn(() => {
    queueMicrotask(() => child.emit("spawn"));
    return child;
  });
  await expect(keepAwake("linux", launch as unknown as typeof spawn)).rejects.toThrow("macOS");
  expect(launch).not.toHaveBeenCalled();
  const stop = await keepAwake("darwin", launch as unknown as typeof spawn);
  expect(launch).toHaveBeenCalledWith("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], {
    stdio: "ignore",
    env: {},
  });
  stop();
  expect(child.kill).toHaveBeenCalledOnce();
});
it("keeps local configuration and creates separate cloud settings without displaying the link secret", () => {
  const local = fresh();
  initMode(local, "awake");
  expect(dotenv.parse(readFileSync(join(local, ".env"))).RELAY_MODE).toBe("awake");
  vi.stubEnv("RELAY_MODE", "awake");
  expect(() => initMode(local, "cloud")).toThrow("preserved");
  const home = fresh();
  const message = initMode(home, "cloud");
  const worker = JSON.parse(readFileSync(join(home, "worker.json"), "utf8"));
  const mac = dotenv.parse(readFileSync(join(home, ".env")));
  expect(mac.RELAY_MODE).toBe("cloud");
  expect(mac.RELAY_CLOUD_TOKEN).toMatch(/^[a-f0-9]{64}$/);
  expect(worker.RELAY_CLOUD_TOKEN).toBe(mac.RELAY_CLOUD_TOKEN);
  expect(message).not.toContain(mac.RELAY_CLOUD_TOKEN);
  expect(mac).not.toHaveProperty("SLACK_BOT_TOKEN");
  expect(statSync(join(home, "worker.json")).mode & 0o077).toBe(0);
});
it("refuses insecure origins, redirects and API billing in cloud worker mode", async () => {
  for (const k of [
    "RELAY_CHATGPT_API_KEY",
    "RELAY_OPENAI_API_KEY",
    "RELAY_ANTHROPIC_API_KEY",
    "RELAY_CLAUDE_CHAT_API_KEY",
    "RELAY_CHAT_APIS",
  ])
    vi.stubEnv(k, "");
  vi.stubEnv("RELAY_CLOUD_TOKEN", "a".repeat(64));
  vi.stubEnv("RELAY_CLAUDE_MODE", "subscription");
  vi.stubEnv("RELAY_CODEX_MODE", "subscription");
  for (const url of ["http://host", "https://user@host", "https://host/other"]) {
    vi.stubEnv("RELAY_CLOUD_URL", url);
    expect(cloudTransport).toThrow("HTTPS");
  }
  vi.stubEnv("RELAY_CLOUD_URL", "https://example.test");
  vi.stubEnv("RELAY_CLAUDE_MODE", "api");
  expect(cloudTransport).toThrow("subscription");
  vi.stubEnv("RELAY_CLAUDE_MODE", "subscription");
  for (const a of ["codex", "claude"] as const)
    expect(environment(a, fresh())).not.toHaveProperty("RELAY_CLOUD_TOKEN");
  const fetch = vi.fn(async () => Response.json({ commands: [] }));
  vi.stubGlobal("fetch", fetch);
  await cloudTransport()({ owner: "T:U:D", ack: [], replies: [] });
  expect(fetch).toHaveBeenCalledWith(
    new URL("https://example.test/exchange"),
    expect.objectContaining({ redirect: "error", method: "POST" }),
  );
});
