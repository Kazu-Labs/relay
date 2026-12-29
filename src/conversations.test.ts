import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "@slack/bolt";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usage } from "./auth.js";
import { Conversations, recoverChats } from "./conversations.js";
import { loadExport } from "./imports.js";
import { exchange, syncMac } from "./link.js";
import { handle } from "./router.js";
import { dm, flush } from "./slack.js";
import { Store, uid } from "./store.js";

let db: Store;
const fresh = () => new Store(mkdtempSync(join(tmpdir(), "chat-")));
const sent = () => db.all("notice").at(-1)?.text;
const send = (text: string, thread?: string) =>
  handle(db, { id: uid(), received: Date.now(), text, thread });
async function run(demo = false) {
  const q = new Conversations(db, demo);
  q.tick();
  await q.idle();
}
const owner = { team: "T1", user: "U1", channel: "D1" };
const calls = () =>
  vi.fn(async (url: string, _init: RequestInit) => {
    const anthropic = String(url).includes("anthropic");
    const usage = { input_tokens: 10, output_tokens: 20 };
    return Response.json(
      anthropic
        ? { usage, stop_reason: "end_turn", content: [{ type: "text", text: "Bonjour" }] }
        : {
            object: "response",
            usage,
            status: "completed",
            output: [
              {
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "Hello" }],
              },
            ],
          },
    );
  });
beforeEach(() => {
  db = fresh();
  db.put("meta", "owner", owner);
  vi.stubGlobal("fetch", calls());
  for (const [key, value] of Object.entries({
    SLACK_APP_TOKEN: "",
    SLACK_BOT_TOKEN: "",
    RELAY_MAC_LINK: "0",
    RELAY_CHAT_APIS: "openai,anthropic",
    RELAY_CHATGPT_API_KEY: "open",
    RELAY_CLAUDE_CHAT_API_KEY: "anth",
    RELAY_OPENAI_API_KEY: "chief",
    RELAY_CLAUDE_CHAT_MODEL: "test",
    RELAY_CHATGPT_MODEL: "test",
    RELAY_RATES: '{"test":[1,2]}',
    RELAY_CHAT_DAILY_CALLS: "20",
    RELAY_MORNING: "",
    RELAY_EVENING: "",
    RELAY_CODEX_MODE: "subscription",
    RELAY_CLAUDE_MODE: "subscription",
  }))
    vi.stubEnv(key, value);
});
afterEach(() => {
  db.db.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("routes direct messages through the two paid APIs only on explicit selection and retains thread history across restarts", async () => {
  const event = {
    channel: "D1",
    user: "U1",
    channel_type: "im",
    ts: "100.2",
    text: "new ChatGPT Trip | Hi",
  };
  expect(dm(db, "T1", "ev", event)).toBe(true);
  expect(dm(db, "T1", "ev", event)).toBe(false);
  await handle(db, db.nextMessage()!);
  await run();
  expect(sent()).toContain("Hello");
  let i = 0;
  await flush(db, {
    client: { chat: { postMessage: async () => ({ ts: String(++i) }) } },
  } as unknown as App);
  const c = db.all("conversation")[0];
  expect(db.meta("chat-ts:2")).toBe(c.id);
  db.db.close();
  db = new Store(db.root);
  await send("More", "2");
  await send("continue Trip | Again");
  await run();
  expect(db.all("turn").map((x) => x.state)).toEqual(["done", "done", "queued"]);
  await run();
  await send("new Claude French | Hello");
  await run();
  expect(sent()).toContain("Bonjour");
  const records = vi.mocked(fetch).mock.calls;
  expect(records).toHaveLength(4);
  expect(new Headers(records[0][1]?.headers).get("authorization")).toBe("Bearer open");
  expect(JSON.parse(String(records[2][1]?.body))).toMatchObject({
    store: false,
    input: [
      { content: "Hi" },
      { content: "Hello" },
      { content: "More" },
      { content: "Hello" },
      { content: "Again" },
    ],
  });
  const headers = new Headers(records[3][1]?.headers);
  expect(headers.get("authorization")).toBeNull();
  expect(headers.get("x-api-key")).toBe("anth");
  expect(headers.get("anthropic-version")).toBe("2023-06-01");
  expect(records[3][1]?.redirect).toBe("manual");
  expect(JSON.parse(String(records[3][1]?.body)).messages).toEqual([
    { role: "user", content: "Hello" },
  ]);
  expect(usage(db)).toContain(
    "ChatGPT (OpenAI) API · 3 calls · 30 input / 60 output tokens · ~$0.00015",
  );
  expect(usage(db)).toContain("Claude API · 1 calls");
  expect(usage(db)).toContain("Chief API · 0 calls");
  await send("continue French | No", "100.2");
  expect(sent()).toContain("another conversation");
  expect(db.all("turn")).toHaveLength(4);
});
it("keeps ambiguous names, unlinked threads, missing opt-ins and secret-bearing messages away from all models", async () => {
  for (const p of ["Codex", "Claude Code"]) await send(`new ${p} Repeat | hello`);
  await send("continue Repeat | no");
  expect(sent()).toContain("by ID");
  await send("don't forward", "unknown");
  vi.stubEnv("RELAY_CHAT_APIS", "");
  await send("new ChatGPT hi");
  expect(sent()).toContain("off");
  await send("new Claude hi");
  await send("new Codex password=secret");
  vi.stubEnv("RELAY_CODEX_MODE", "api");
  await send("new Codex Hi");
  expect(sent()).toContain("No API fallback");
  expect(db.all("turn")).toHaveLength(2);
  expect(fetch).not.toHaveBeenCalled();
});
it("holds interrupted or limited turns and never silently falls back", async () => {
  await send("new ChatGPT Q | First");
  const c = db.all("conversation")[0],
    t = db.all("turn")[0];
  await send("continue Q | Next");
  db.put("turn", t.id, { ...t, state: "running" });
  recoverChats(db);
  await run();
  expect(db.all("turn").map((x) => x.state)).toEqual(["uncertain", "queued"]);
  expect(fetch).not.toHaveBeenCalled();
  await send(`retry ${c.id}`);
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({ error: { message: "private detail" } }, { status: 429 }),
  );
  await run();
  expect(sent()).not.toContain("private detail");
  expect(db.all("turn")[0].state).toBe("capacity");
  vi.stubEnv("RELAY_CHAT_DAILY_CALLS", "1");
  await send(`discard ${c.id}`);
  await run();
  expect(sent()).toContain("cap reached");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(usage(db)).toContain("estimate unavailable");
});
it("imports selected text from the active ChatGPT branch and Claude exports with no upload until continuation", async () => {
  const file = join(db.root, "conversations.json");
  const node = (role: string, msg: string, parent?: string) => ({
    parent,
    message: { author: { role }, content: { parts: [msg] } },
  });
  writeFileSync(
    file,
    JSON.stringify([
      {
        id: "selected",
        title: "Chat",
        current_node: "b",
        mapping: {
          z: node("system", "hidden"),
          a: node("user", "Hi", "z"),
          b: node("assistant", "Yep", "a"),
          alt: node("assistant", "No", "a"),
        },
      },
    ]),
  );
  const id = loadExport(db, "chatgpt", file, "selected");
  expect(() => loadExport(db, "chatgpt", file, "selected")).toThrow("Already linked");
  expect(db.get("conversation", id)?.history?.map((m) => m.content)).toEqual(["Hi", "Yep"]);
  writeFileSync(
    file,
    JSON.stringify([
      {
        uuid: "two",
        name: "Claude",
        chat_messages: [
          { sender: "human", text: "Hi" },
          {
            sender: "assistant",
            content: [
              { type: "tool", text: "secret" },
              { type: "text", text: "Yes" },
            ],
          },
        ],
      },
    ]),
  );
  const second = loadExport(db, "claude", file, "two");
  expect(fetch).not.toHaveBeenCalled();
  await send(`continue ${second} | Thanks`);
  await run();
  const body = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
  expect(body.messages.map((m: { content: string }) => m.content)).toEqual(["Hi", "Yes", "Thanks"]);
});
it("spools Mac work while disconnected and deduplicates requests and responses when acknowledgments are lost", async () => {
  vi.stubEnv("RELAY_MAC_LINK", "1");
  await send("mac new Codex Trip | Hello");
  expect(db.all("mail")[0].state).toBe("pending");
  expect(db.all("turn")).toHaveLength(0);
  expect(() => exchange(db, { owner: "T1:U2:D1", ack: [], replies: [] })).toThrow("mismatch");
  const mac = fresh();
  vi.stubEnv("RELAY_LINK_OWNER", "T1:U1:D1");
  vi.stubEnv("RELAY_MAC_LINK", "0");
  const transport = async (req: unknown) => {
    vi.stubEnv("RELAY_MAC_LINK", "1");
    try {
      return exchange(db, req);
    } finally {
      vi.stubEnv("RELAY_MAC_LINK", "0");
    }
  };
  await syncMac(mac, transport);
  expect(mac.nextMessage()?.text).toBe("new Codex Trip | Hello");
  mac.put("meta", "link-ack", []);
  await syncMac(mac, transport);
  expect(mac.all("inbox")).toHaveLength(1);
  await handle(mac, mac.nextMessage()!, true);
  const q = new Conversations(mac, true);
  q.tick();
  await q.idle();
  await expect(
    syncMac(mac, async (req) => {
      await transport(req);
      throw Error("offline");
    }),
  ).rejects.toThrow();
  await syncMac(mac, transport);
  expect(db.all("notice").filter((n) => n.text.includes("Simulated reply"))).toHaveLength(1);
  expect(db.all("mail")[0].state).toBe("delivered");
  expect(fetch).not.toHaveBeenCalled();
  mac.db.close();
});
it("blocks reuse of the Chief key and rejects a later change to a paid coding mode", async () => {
  vi.stubEnv("RELAY_CHATGPT_API_KEY", "chief");
  await send("new ChatGPT Trip | Where to?");
  expect(sent()).toContain("separate keys");
  await send("new Codex Trip | Where to?");
  vi.stubEnv("RELAY_CODEX_MODE", "api");
  await run();
  expect(db.all("turn").map((t) => t.state)).toEqual(["blocked"]);
  expect(fetch).not.toHaveBeenCalled();
});
it("expires old Mac mail without dispatching and allows cancellation before the first pull", async () => {
  vi.stubEnv("RELAY_MAC_LINK", "1");
  await handle(db, {
    id: uid(),
    text: "mac new Codex Trip | old",
    received: Date.now() - 86401000,
  });
  await send("mac new Codex Trip | cancel");
  await send(`mac unqueue ${db.all("mail")[1].id}`);
  expect(exchange(db, { owner: "T1:U1:D1", ack: [], replies: [] }).commands).toEqual([]);
  expect(db.all("mail").map((m) => m.state)).toEqual(["expired", "canceled"]);
  expect(fetch).not.toHaveBeenCalled();
});

it("does not follow Claude API redirects, retry or change provider when delivery is uncertain", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(
    new Response("", { status: 307, headers: { location: "https://example.test" } }),
  );
  await send("new Claude Review | Check this");
  await run();
  await run();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(vi.mocked(fetch).mock.calls[0][1]?.redirect).toBe("manual");
  expect(db.all("turn")[0].state).toBe("uncertain");
});
