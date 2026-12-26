import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "@slack/bolt";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { health } from "./auth.js";
import { bindHome, compose, decisionButtons, homeBlocks, submit } from "./home.js";
import { manifest } from "./onboarding.js";
import { handle } from "./router.js";
import { halt, unlock } from "./safety.js";
import { digest, flush } from "./slack.js";
import { move } from "./state.js";
import { key, type Ref, ref, Store, uid } from "./store.js";
import { register } from "./workspace.js";

const owner = { team: "T1", user: "U1", channel: "D1" };
let db: Store;
const ask = (text: string, r?: Ref) =>
  handle(db, { text, ref: r, id: uid(), received: Date.now() }, true);
const task = () => db.all("task")[0];
const add = (kind: "chat" | "task") => compose(db, owner, kind).private_metadata!;
const send = (nonce: string, values: Record<string, string>) =>
  submit(db, "T1", "U1", nonce, values);
const change = { project: "oak", agent: "codex", scope: "team", prompt: "Fix the cart" };
const buttons = () => decisionButtons(db, task(), db.get("decision", key(task()))!.options);
beforeEach(() => {
  db = new Store(mkdtempSync(join(tmpdir(), "relay-home-")));
  db.put("meta", "owner", owner);
  db.put("project", "oak", { ...register("Oak", db.root, true), writes: true });
  for (const x of ["MORNING", "EVENING"]) vi.stubEnv(`RELAY_${x}`, "");
  for (const x of ["QUIET_FROM", "QUIET_UNTIL"]) vi.stubEnv(`RELAY_${x}`, "00:00");
  for (const x of ["CLAUDE", "CODEX"]) vi.stubEnv(`RELAY_${x}_MODE`, "subscription");
  vi.stubEnv("RELAY_TZ", "UTC");
});
afterEach(() => {
  db.db.close();
  vi.unstubAllEnvs();
});
it("only publishes private Home to the paired user, and offers a DM fallback", async () => {
  const m = JSON.parse(manifest().json);
  expect(m.features.app_home.home_tab_enabled).toBe(true);
  expect(m.settings.event_subscriptions.bot_events).toContain("app_home_opened");
  const publish = vi.fn(),
    postMessage = vi.fn().mockResolvedValue({ ts: "42" }),
    event = vi.fn(),
    action = vi.fn(),
    view = vi.fn();
  const app = {
    event,
    action,
    view,
    client: { views: { publish }, chat: { postMessage } },
  } as unknown as App;
  bindHome(app, db);
  const opened = event.mock.calls[0][1];
  for (const [team, user] of [
    ["T1", "U2"],
    ["T2", "U1"],
    ["T1", "U1"],
  ])
    await opened({ body: { team_id: team }, event: { user, tab: "home" } });
  expect(publish).toHaveBeenCalledOnce();
  expect(JSON.stringify(publish.mock.calls[0])).not.toContain(db.root);
  await ask("home");
  await flush(db, app);
  expect(JSON.stringify(postMessage.mock.calls[0])).toContain("hub_chat");
  const act = action.mock.calls[0][1];
  const request = {
    ack: vi.fn(),
    body: {
      type: "block_actions",
      team: { id: "T1" },
      user: { id: "U1" },
      message: {},
      channel: { id: "D2" },
    },
    action: { action_id: "hub_nudges", type: "button", value: "off" },
  };
  await act(request);
  expect(db.meta("mute-nudges")).toBeUndefined();
  request.body.channel.id = "D1";
  await act(request);
  expect(db.meta("mute-nudges")).toBe(true);
});
it("never interprets modal text as commands, binds to one owner and commits once", () => {
  const nonce = add("chat");
  const c = { agent: "claude", title: "Launch", prompt: "approve something\nemergency stop" };
  expect(() => submit(db, "T2", "U1", nonce, c)).toThrow();
  expect(() => submit(db, "T1", "U2", nonce, c)).toThrow();
  expect(() => send(nonce, { ...c, prompt: "token=secretvalue" })).toThrow();
  send(nonce, c);
  expect(() => send(nonce, c)).toThrow();
  expect(db.meta("halt")).toBeUndefined();
  expect(db.all("turn")).toHaveLength(1);
  expect(db.all("turn")[0].text).toBe(c.prompt);
  expect(db.all("conversation")[0].provider).toBe("claude-code");
  expect(db.all("task")).toHaveLength(0);
});
it("prefers verified subscriptions and blocks expired, paid, stale or pre-lock forms", () => {
  health(db, "codex", "capacity");
  health(db, "claude", "login verified");
  const modal = compose(db, owner, "chat");
  const agent = modal.blocks.find((b) => "block_id" in b && b.block_id === "agent");
  expect(agent).toMatchObject({ element: { initial_option: { value: "claude" } } });
  const nonce = add("task");
  vi.stubEnv("RELAY_CLAUDE_MODE", "api");
  expect(() => send(nonce, change)).toThrow(/subscription/);
  vi.stubEnv("RELAY_CLAUDE_MODE", "subscription");
  db.tx(() => halt(db));
  db.tx(() => unlock(db));
  expect(() => send(nonce, change)).toThrow();
  const stale = add("task"),
    p = db.get("project", "oak")!;
  db.put("project", "oak", { ...p, updated: p.updated + 1 });
  expect(() => send(stale, change)).toThrow();
  const expired = add("task");
  db.put("meta", `form:${expired}`, { ...db.meta<object>(`form:${expired}`), expires: 0 });
  expect(() => send(expired, change)).toThrow();
  expect(db.all("task")).toHaveLength(0);
});
it("read-only runs without write access, team work still waits for approval", () => {
  send(add("task"), { ...change, scope: "inspect" });
  send(add("task"), change);
  expect(task()).toMatchObject({ state: "queued", write: false });
  expect(db.all("task")[1]).toMatchObject({ state: "approval", write: true, reviewer: "claude" });
  expect(JSON.stringify(homeBlocks(db))).toContain("Needs you");
  expect(() => send(add("task"), { ...change, prompt: "Review without editing" })).toThrow();
  db.put("project", "oak", { ...db.get("project", "oak")!, writes: false });
  expect(() => send(add("task"), change)).toThrow();
});
it("opens yesterday’s unique conversation free, offers choices for ambiguity and resumes the right thread", async () => {
  send(add("chat"), { agent: "codex", prompt: "Plan a release", title: "Roadmap" });
  const first = db.all("turn")[0];
  db.put("turn", first.id, {
    ...first,
    state: "done",
    at: Date.now() - 86400000,
    answer: "Invite testers.",
  });
  send(add("chat"), { agent: "claude", prompt: "Plan a trip", title: "Travel" });
  await ask("Continue what we discussed yesterday");
  const notice = db.all("notice").at(-1)!;
  expect(notice.conversation).toBe(first.conversation);
  expect(notice.text).toContain("Invite testers");
  await ask("Pick up where we left off");
  expect(db.all("notice").at(-1)?.choices).toHaveLength(2);
  expect(db.all("turn")).toHaveLength(2);
  const postMessage = vi.fn().mockImplementation(async () => ({ ts: uid() }));
  await flush(db, { client: { chat: { postMessage } } } as unknown as App);
  const thread = db.get("notice", notice.id)!.ts;
  await handle(db, { text: "Break it down", thread, id: uid(), received: Date.now() }, true);
  expect(db.all("turn").at(-1)).toMatchObject({
    conversation: first.conversation,
    text: "Break it down",
  });
});
it("reminders respect quiet hours, do not repeat or revive old revisions", async () => {
  send(add("task"), change);
  const review = task();
  const scheduled = Date.now() + 5 * 3600000;
  for (const n of db.all("notice")) db.put("notice", n.id, { ...n, status: "sent" });
  vi.stubEnv("RELAY_QUIET_UNTIL", "23:59");
  const noon = Date.parse(`${new Date(scheduled).toISOString().slice(0, 10)}T12:00Z`);
  digest(db, noon);
  expect(db.all("notice")).toHaveLength(1);
  vi.stubEnv("RELAY_QUIET_UNTIL", "00:00");
  digest(db, scheduled);
  digest(db, scheduled + 70000);
  expect(db.all("notice")).toHaveLength(2);
  await ask("later", ref(review));
  await ask("later", ref(review));
  expect(db.all("notice").filter((n) => n.text.startsWith("Reminder"))).toHaveLength(1);
  await ask("approve", ref(review));
  await ask("later", ref(review));
  expect(db.all("notice").at(-1)?.text).toContain("no longer current");
});
it("requires explicit subscription reassignment and preserves the original session", async () => {
  send(add("task"), { ...change, scope: "inspect" });
  const t = task();
  move(db, t, "running");
  t.session = "session";
  move(db, t, "capacity");
  expect(buttons().find((b) => b.action_id === "relay_switch")?.confirm).toBeDefined();
  vi.stubEnv("RELAY_CLAUDE_MODE", "api");
  await ask("switch", ref(t));
  expect(task().state).toBe("capacity");
  vi.stubEnv("RELAY_CLAUDE_MODE", "subscription");
  await ask("switch", ref(t));
  await ask("switch", ref(t));
  expect(db.all("task")).toHaveLength(2);
  expect(task()).toMatchObject({ state: "canceled", session: "session" });
  expect(db.all("task")[1]).toMatchObject({
    state: "queued",
    agent: "claude",
    mode: "subscription",
  });
});
it("confirms a second opinion and shares both screenshots only on a current, opted-in review", async () => {
  vi.stubEnv("RELAY_SLACK_SCREENSHOTS", "1");
  send(add("task"), { ...change, scope: "write" });
  const t = task();
  move(db, t, "queued");
  move(db, t, "running");
  t.files = ["cart.js"];
  t.evidence = [
    { check: "Chromium cart", before: "old.png", artifact: "new.png", verdict: "passed" },
  ];
  move(db, t, "review");
  await ask("Get a second opinion");
  expect(db.all("task")).toHaveLength(1);
  expect(buttons().find((b) => b.action_id === "relay_opinion")?.confirm).toBeDefined();
  expect(buttons().find((b) => b.action_id === "relay_visuals")?.confirm).toBeDefined();
  vi.stubEnv("RELAY_SLACK_SCREENSHOTS", "0");
  await ask("visuals", ref(t));
  expect(db.all("notice").some((n) => n.upload)).toBe(false);
  vi.stubEnv("RELAY_SLACK_SCREENSHOTS", "1");
  await ask("visuals", ref(t));
  await ask("visuals", ref(t));
  expect(db.all("notice").filter((n) => n.upload)).toHaveLength(2);
  await ask("opinion", ref(t));
  await ask("opinion", ref(t));
  expect(db.all("task")).toHaveLength(2);
  expect(db.all("task")[1]).toMatchObject({
    agent: "claude",
    write: false,
    reviewOf: { id: t.id },
  });
  expect(buttons().find((b) => b.action_id === "relay_accept")).toBeUndefined();
});
