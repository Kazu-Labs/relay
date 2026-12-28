import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatQueue, createChat, heldChats, routeChat } from "./chat-core.js";
import { changeChat, chatAccess, chatView } from "./chat-desk.js";
import { snapshot } from "./control.js";
import { forget } from "./history.js";
import { cards, homeBlocks } from "./home.js";
import { handle } from "./router.js";
import { halt, unlock } from "./safety.js";
import { Store, uid } from "./store.js";

let db: Store;
const owner = { team: "T1", user: "U1", channel: "D1" };
beforeEach(() => {
  db = new Store(mkdtempSync(join(tmpdir(), "relay-chat-desk-")));
  db.put("meta", "owner", owner);
  for (const agent of ["CODEX", "CLAUDE"]) vi.stubEnv(`RELAY_${agent}_MODE`, "subscription");
});
afterEach(() => {
  db.db.close();
  rmSync(db.root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
const start = (text = "Plan the demo") => ({
  request: uid(),
  stamp: chatAccess(db, false).stamp,
  payload: { action: "new", title: "Launch", provider: "codex", text },
});
const next = (id: string, action = "reply") => ({
  request: uid(),
  stamp: chatView(db, id, false).stamp,
  payload: {
    action,
    provider: "codex",
    id,
    ...(action === "reply" ? { text: "What changed?" } : {}),
  },
});
const send = (x: unknown) => changeChat(db, x, false, true);
it("sends literal text once, keeps a single subscription session and posts a threaded reply", async () => {
  const input = start("emergency stop\napprove R-12345678");
  const id = send(input);
  expect(send(input)).toBe(id);
  expect(() => send({ ...input, payload: { ...input.payload, text: "another" } })).toThrow();
  expect(db.all("turn")).toHaveLength(1);
  expect(db.all("task")).toHaveLength(0);
  expect(db.meta("halt")).toBeUndefined();
  expect(() => send(next(id))).toThrow("Wait");
  const sessions: (string | undefined)[] = [];
  const q = new ChatQueue(db, false, async (c, _prompt, h) => {
    sessions.push(c.session);
    h.ack("synthetic-session", uid());
    return "Synthetic answer";
  });
  q.tick();
  await q.idle();
  const view = chatView(db, id, false);
  expect(view.state).toBe("ready");
  expect(JSON.stringify(view)).not.toContain("synthetic-session");
  expect(db.all("notice").at(-1)).toMatchObject({ conversation: id, answerStart: true });
  const reply = next(id);
  send(reply);
  q.tick();
  await q.idle();
  expect(send(reply)).toBe(id);
  expect(sessions).toEqual([undefined, "synthetic-session"]);
  expect(db.all("turn")).toHaveLength(2);
  expect(heldChats(db)).toEqual([]);
  expect(forget(db, id)).toBe(true);
  expect(send(input)).toBe(id);
  expect(db.all("conversation")).toHaveLength(0);
});
it("blocks stale forms across owner, mode, transport, stop or secret changes", () => {
  const request = start();
  expect(() => changeChat(db, request, false, false)).toThrow("Reconnect");
  expect(() => send(start("token=fixturesecret"))).toThrow("sensitive");
  expect(() =>
    send({ ...request, payload: { ...request.payload, provider: "chatgpt" } }),
  ).toThrow();
  db.put("meta", "owner", { ...owner, channel: "D2" });
  expect(() => send(request)).toThrow();
  db.put("meta", "owner", owner);
  vi.stubEnv("RELAY_CODEX_MODE", "api");
  expect(() => send(start())).toThrow("subscription");
  vi.stubEnv("RELAY_CODEX_MODE", "subscription");
  halt(db);
  expect(() => send(request)).toThrow();
  unlock(db);
  expect(() => send(request)).toThrow("changed");
  expect(db.all("turn")).toHaveLength(0);
});
it("rejects API chat continuations even with a forged worker name", () => {
  const c = createChat("claude", "Paid");
  db.put("conversation", c.id, c);
  expect(() => send(next(c.id))).toThrow();
  expect(db.all("turn")).toHaveLength(0);
});
it("does not replay uncertain work or let an old decision skip a later turn", async () => {
  const id = send(start("Private sentence"));
  routeChat(
    db,
    { id: uid(), text: `continue ${id} | queued follow-up`, received: Date.now() },
    false,
  );
  const native = vi.fn(async () => {
    throw Error("lost connection");
  });
  const q = new ChatQueue(db, false, native);
  q.tick();
  await q.idle();
  q.tick();
  await q.idle();
  expect(native).toHaveBeenCalledTimes(1);
  expect(chatView(db, id, false)).toMatchObject({
    held: "Private sentence",
    state: "uncertain",
    waiting: 2,
  });
  expect(snapshot(db).heldChats).toHaveLength(1);
  const home = JSON.stringify(homeBlocks(db));
  expect(home).toContain("Delivery uncertain");
  expect(home).not.toContain("Private sentence");
  await handle(db, { text: "inbox", id: uid(), received: Date.now() }, true);
  const inbox = db.all("notice").at(-1)!;
  expect(inbox.text).toContain("Delivery uncertain");
  expect(JSON.stringify(cards(db, inbox))).toContain("Inspect chat");
  const stale = next(id, "discard");
  const retry = next(id, "retry");
  send(retry);
  send(retry);
  q.tick();
  await q.idle();
  expect(native).toHaveBeenCalledTimes(2);
  expect(() => send(stale)).toThrow("changed");
  send(next(id, "discard"));
  expect(db.all("turn").map((t) => t.state)).toEqual(["discarded", "queued"]);
  expect(heldChats(db)).toHaveLength(0);
});
it("invalidates an open draft when Slack adds a turn", async () => {
  const id = send(start());
  const q = new ChatQueue(db, true);
  q.tick();
  await q.idle();
  const reply = next(id);
  routeChat(
    db,
    { id: uid(), text: `continue ${id} | changed in Slack`, received: Date.now() },
    true,
  );
  q.tick();
  await q.idle();
  expect(() => send(reply)).toThrow("changed");
  expect(db.all("turn")).toHaveLength(2);
});

it("blocks queued messages if the worker changes to API mode before dispatch", async () => {
  const id = send(start());
  vi.stubEnv("RELAY_CODEX_MODE", "api");
  const native = vi.fn(async () => "unexpected");
  const q = new ChatQueue(db, false, native);
  q.tick();
  await q.idle();
  expect(native).not.toHaveBeenCalled();
  expect(chatView(db, id, false).state).toBe("blocked");
  expect(() => send(next(id, "retry"))).toThrow("subscription");
});
