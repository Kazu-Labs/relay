import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { budget, chatConfig, meter, mode, pilotAllowed, reserve } from "./auth.js";
import { checkClaude } from "./claude.js";
import { checkCodex } from "./codex.js";
import { dashboard, revoke } from "./control.js";
import { forget, prune, search } from "./history.js";
import { nativeSessions } from "./imports.js";
import { syncMac } from "./link.js";
import { handle } from "./router.js";
import { halt, permissions, unlock } from "./safety.js";
import { showcase } from "./showcase.js";
import { Store, uid } from "./store.js";

let db: Store;
beforeEach(() => {
  db = new Store(mkdtempSync(join(tmpdir(), "relay-controls-")));
  vi.stubEnv("RELAY_RATES", '{"test":[1,2]}');
  vi.stubEnv("RELAY_DAILY_USD", "0.005");
  vi.stubEnv("RELAY_CHAT_DAILY_CALLS", "20");
  vi.stubEnv("RELAY_DAILY_CALLS", "50");
  vi.stubEnv("RELAY_MODE", "local");
});
afterEach(() => {
  db.db.close();
  vi.unstubAllEnvs();
});
const message = (text: string) => ({ id: uid(), text, received: Date.now() });
const send = (text: string) => handle(db, message(text), true);
const last = () => db.all("notice").at(-1)?.text ?? "";
it("reserves before dispatch, settles receipts once and shares the ceiling across providers", () => {
  const hold = reserve(db, "chatgpt", "test", "test", 100);
  expect(budget(db).reserved).toBeGreaterThan(0.004);
  const second = new Store(db.root);
  try {
    expect(() => reserve(second, "chief", "test", "ok", 100)).toThrow(/budget/);
    meter(db, "test", 100, 50, "chatgpt", hold.date, hold.receipt);
    expect(budget(second)).toMatchObject({ spent: 0.0002, reserved: 0, unknown: false });
    expect(() => reserve(second, "chief", "missing", "?", 100)).toThrow(/prices/);
    reserve(second, "claude", "test", "ok", 100);
    expect(() => reserve(db, "chatgpt", "test", "ok", 100)).toThrow(/budget/);
  } finally {
    second.db.close();
  }
});
it("requires a current one-time preview before sharing a bounded answer", async () => {
  showcase(db);
  const id = search(db, "pricing")[0].id;
  await send("what did I discuss with ChatGPT today about pricing?");
  expect(last()).toContain(id);
  const request = async () => {
    await send(`handoff ${id} to Claude Code | Critique this`);
    expect(last()).toContain("subscription");
    return last().match(/confirm handoff [a-f0-9]{12}/)?.[0] ?? "";
  };
  const stale = await request();
  const c = db.get("conversation", id)!;
  db.put("conversation", id, { ...c, updated: c.updated + 1 });
  await send(stale);
  expect(last()).toContain("expired");
  const ok = await request();
  expect(db.all("turn")).toHaveLength(4);
  await send(ok);
  expect(db.all("turn").at(-1)?.text).toContain("Start with one clear monthly plan");
  expect(db.all("conversation").at(-1)?.provider).toBe("claude-code");
  await send(ok);
  expect(db.all("turn")).toHaveLength(5);
  await send(`forget ${id}`);
  const code = last().match(/confirm forget [a-f0-9]{12}/)?.[0] ?? "";
  await send(code);
  expect(db.get("conversation", id)).toBeUndefined();
  expect(db.all("turn").some((t) => t.conversation === id)).toBe(false);
});
it("continues only an unambiguous match and retains unfinished work", async () => {
  showcase(db);
  await send("continue the Codex session about checkout | Expand");
  const t = db.all("turn").at(-1)!;
  expect(t.text).toBe("Expand");
  expect(forget(db, t.conversation)).toBe(false);
  vi.stubEnv("RELAY_RETENTION_DAYS", "2");
  prune(db, Date.now() + 3 * 86400000);
  expect(db.all("conversation").map((x) => x.id)).toEqual([t.conversation]);
});
it("stops immediately on paired receipt, survives reopening and keeps revoked profiles locked", async () => {
  showcase(db);
  const owner = { team: "T1", user: "U1", channel: "D1" };
  db.put("meta", "owner", owner);
  await send("new Codex Test | Read");
  expect(() => db.tx(() => permissions(db, "atlas", false))).toThrow(/Pause/);
  expect(db.receive({ ...owner, user: "U2" }, message("stop all"))).toBe(false);
  expect(db.receive(owner, message("stop all"))).toBe(true);
  const root = db.root;
  db.db.close();
  db = new Store(root);
  expect(db.meta("halt")).toBeTruthy();
  expect(db.all("turn").at(-1)?.state).toBe("blocked");
  expect(db.all("task").filter((t) => t.state === "paused")).toHaveLength(2);
  expect(unlock(db)).toBe(false);
  expect(() => reserve(db, "chief", "test", "?", 10)).toThrow(/stop/);
  db.tx(() => permissions(db, "atlas", false));
  expect(db.get("project", "atlas")?.writes).toBe(false);
  db.tx(() => revoke(db));
  expect(db.receive(owner, message("usage"))).toBe(false);
  expect(() => db.pair()).toThrow(/revoked/);
});
it("acknowledges locked Mac offers without replay on unlock", async () => {
  const owner = "T1:U1:D1";
  vi.stubEnv("RELAY_LINK_OWNER", owner);
  for (const k of ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN", "RELAY_MAC_LINK"]) vi.stubEnv(k, "");
  const m = message("new Codex Hold | hello");
  const transport = async () => ({ owner, commands: [m], haltEpoch: "event" });
  await syncMac(db, transport);
  expect(db.meta("halt")).toBeTruthy();
  expect(db.meta("link-ack")).toEqual([m.id]);
  expect(db.tx(() => unlock(db))).toBe(true);
  await syncMac(db, transport);
  expect(db.nextMessage()).toBeFalsy();
  db.tx(() => halt(db));
  db.tx(() => revoke(db));
  expect(unlock(db)).toBe(false);
});
it("protects private setup by origin and bearer and omits credentials from responses", async () => {
  const { server, url } = await dashboard(db);
  const { origin, hash } = new URL(url);
  const secret = "xapp-synthetic-fixture";
  vi.stubEnv("SLACK_APP_TOKEN", "");
  const post = (action: string, input: unknown = null, source = origin, auth = hash.slice(1)) =>
    fetch(`${origin}/control`, {
      method: "POST",
      headers: {
        origin: source,
        "content-type": "application/json",
        authorization: `Bearer ${auth}`,
      },
      body: JSON.stringify({ action, input }),
    });
  try {
    expect((await post("status", null, "https://example.com")).status).toBe(403);
    expect((await post("status", null, origin, "bad")).status).toBe(403);
    const result = await post("settings", {
      selected: "local",
      values: { SLACK_APP_TOKEN: secret, RELAY_RATES: '{"test":[1,2]}' },
    });
    expect(result.status).toBe(200);
    const file = join(db.root, ".env");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, "utf8")).toContain(secret);
    expect(await (await post("status")).text()).not.toContain(secret);
    expect(JSON.stringify(db.logs())).not.toContain(secret);
    vi.stubEnv("RELAY_PILOT", "1");
    vi.stubEnv("RELAY_OPENAI_API_KEY", "synthetic");
    vi.stubEnv("RELAY_CLAUDE_MODE", "api");
    expect(() => chatConfig("chief")).toThrow(/off/);
    expect(mode("claude")).toBe("subscription");
    await expect(checkCodex(db)).rejects.toThrow(/Review this provider/);
    expect(() => checkClaude(db)).toThrow(/Review this provider/);
    await expect(nativeSessions(db, "claude-code", false)).rejects.toThrow(/imports are off/);
    expect((await post("login", "claude")).ok).toBe(false);
    expect((await post("pilotProvider", { agent: "codex", approved: true })).ok).toBe(true);
    expect(pilotAllowed(db, "codex")).toBe(true);
    expect(pilotAllowed(db, "claude")).toBe(false);
    expect((await post("pilotProvider", { agent: "codex", approved: false })).ok).toBe(true);
    expect(pilotAllowed(db, "codex")).toBe(false);
    const before = readFileSync(file, "utf8");
    for (const values of [
      { RELAY_OPENAI_API_KEY: "test" },
      { RELAY_CHAT_APIS: "anthropic" },
      { RELAY_DAILY_USD: "7" },
    ]) {
      const attempt = await post("settings", { selected: "awake", values });
      expect(attempt.ok).toBe(false);
      expect(await attempt.text()).toContain("subscription-only");
    }
    expect(readFileSync(file, "utf8")).toBe(before);
  } finally {
    server.close();
  }
});
