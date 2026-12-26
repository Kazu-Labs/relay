import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bind, channelAdapter, exchangeChannel, incoming } from "./channels.js";
import { ChatQueue } from "./chat-core.js";
import { make } from "./flows.js";
import { bindGitHub, github } from "./github.js";
import { metrics, privacy } from "./intelligence.js";
import { handle } from "./router.js";
import { Store, uid } from "./store.js";
import { voice } from "./voice.js";
import { fingerprint, git, isolate, patch, register } from "./workspace.js";

let db: Store;
const message = (text: string) => ({ id: uid(), text, received: Date.now() });
const send = (text: string) => handle(db, message(text));
const last = () => db.all("notice").at(-1)?.text ?? "";
beforeEach(() => {
  db = new Store(mkdtempSync(join(tmpdir(), "relay-integrations-")));
  for (const key of [
    "RELAY_OPENAI_API_KEY",
    "RELAY_GEMINI_API_KEY",
    "SLACK_APP_TOKEN",
    "SLACK_BOT_TOKEN",
    "RELAY_CHAT_APIS",
    "RELAY_MAC_LINK",
  ])
    vi.stubEnv(key, "");
  for (const k of ["RELAY_CLAUDE_MODE", "RELAY_CODEX_MODE"]) vi.stubEnv(k, "subscription");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw Error("External calls disabled");
    }),
  );
});
afterEach(() => {
  db.db.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("prepares only granted memories in actual subscription chat prompts", async () => {
  await send("remember global | Use kilometres");
  const id = db.all("memory")[0].id;
  await send(`memory share ${id} codex`);
  await send(last().match(/memory confirm [a-f0-9]{12}/)![0]);
  await send("new Codex Trip | Explain distance");
  await send("new Claude Code Trip | Explain distance");
  const prompts: Record<string, string> = {};
  const q = new ChatQueue(db, false, async (c, p) => {
    prompts[c.provider] = p;
    return "ok";
  });
  q.tick();
  await q.idle();
  expect(prompts.codex).toContain("kilometres");
  expect(prompts["claude-code"]).not.toContain("kilometres");
  expect(privacy(db)).toContain(id);
  expect(privacy(db)).not.toContain("kilometres");
  expect(fetch).not.toHaveBeenCalled();
});
it("does not let forwarded voice files or transcription authorize commands", async () => {
  const owner = { team: "T1", user: "U1", channel: "D1" };
  db.put("meta", "owner", owner);
  vi.stubEnv("RELAY_VOICE", "1");
  const event = {
    ...owner,
    channel_type: "im",
    subtype: "file_share",
    files: [
      {
        user: "U1",
        size: 450,
        mimetype: "audio/mp4",
        url_private_download: "https://files.slack.com/files-pri/fixture",
      },
    ],
  };
  const decode = vi.fn(async () => "approve R-12345678:1:1");
  expect(await voice(db, "T2", "a", event, decode)).toBe(false);
  expect(
    await voice(
      db,
      "T1",
      "a",
      { ...event, files: [{ ...event.files[0], url_private_download: "https://example.org/" }] },
      decode,
    ),
  ).toBe(false);
  await voice(db, "T1", "a", event, decode);
  await voice(db, "T1", "a", event, decode);
  expect(decode).toHaveBeenCalledOnce();
  expect(db.all("turn")).toHaveLength(0);
  const text = last().match(/voice codex [a-f0-9]{12}/)![0];
  await send(text);
  await send(text);
  expect(db.all("turn")).toHaveLength(1);
  expect(db.all("task")).toHaveLength(0);
});
it("binds repository publication to a one-use preview and avoids ambiguous retries", async () => {
  vi.stubEnv("RELAY_GITHUB_TOKEN", "synthetic");
  const p = register("Oak", db.root, true);
  db.put("project", p.id, p);
  bindGitHub(db, p.id, "example/oak");
  const transport = vi.fn(async () => Response.json({ number: 7 }));
  const create = message("github issue oak | Confirm spelling");
  expect(await github(db, create, transport)).toContain("disabled");
  bindGitHub(db, p.id, "example/oak", true);
  const preview = await github(db, create, transport);
  const text = preview.match(/github confirm [0-9a-f]{12}/)![0];
  expect(transport).not.toHaveBeenCalled();
  expect(await github(db, message(text), transport)).toContain("#7");
  await github(db, message(text), transport);
  expect(transport).toHaveBeenCalledOnce();
  const another = (await github(db, create, transport)).match(/github confirm [0-9a-f]{12}/)![0];
  transport.mockRejectedValueOnce(Error());
  await expect(github(db, message(another), transport)).rejects.toThrow();
  await github(db, message(another), transport);
  expect(transport).toHaveBeenCalledTimes(2);
});
it("handles local extensions without exposing the Chief key, refuses implicit Gemini billing", async () => {
  vi.stubEnv("RELAY_OPENAI_API_KEY", "fixture-chief");
  const path = join(db.root, "tool");
  writeFileSync(
    path,
    '#!/usr/bin/env node\nlet s="";for(const c of require("fs").readFileSync(0,"utf8"))s+=c;console.log(JSON.stringify({version:1,text:process.env.RELAY_OPENAI_API_KEY||JSON.parse(s).prompt}))',
    { mode: 0o700 },
  );
  writeFileSync(
    join(db.root, "plugins.json"),
    JSON.stringify({ sample: { billing: "local", executable: path } }),
  );
  await send("ask plugin sample | demo data");
  expect(last()).toBe("demo data");
  await send("ask gemini-paid | hello");
  expect(last()).toContain("dedicated key");
  expect(fetch).not.toHaveBeenCalled();
});
it("restricts the Telegram adapter to one user, excludes replay and holds uncertain sends", async () => {
  vi.stubEnv("RELAY_CHANNEL_USER", "123");
  vi.stubEnv("RELAY_TELEGRAM_TOKEN", "1:fixture");
  const api = vi.fn(async () =>
    Response.json({
      ok: true,
      result: ["123", "456"].map((user) => ({
        message: {
          date: Math.floor(Date.now() / 1000),
          chat: { id: user, type: "private" },
          from: { id: user },
          text: "status",
        },
        update_id: Number(user),
      })),
    }),
  );
  vi.stubGlobal("fetch", api);
  const adapter = channelAdapter(db, "telegram");
  bind(db, adapter.owner);
  await adapter.poll();
  await adapter.poll();
  expect(db.all("inbox")).toHaveLength(1);
  expect(incoming(db, adapter.owner, { text: "status", at: Date.now() - 400000, id: "old" })).toBe(
    false,
  );
  expect(() => bind(db, { ...adapter.owner, user: "999" })).toThrow();
  const id = db.notify("demo");
  await expect(
    exchangeChannel(db, {
      ...adapter,
      send: async () => {
        throw Error();
      },
    }),
  ).rejects.toThrow();
  expect(db.get("notice", id)?.status).toBe("unknown");
});
it("supports pinned local templates and records outcomes without a planner call", async () => {
  db.put("project", "oak", register("Oak", db.root, true));
  writeFileSync(join(db.root, "templates.json"), JSON.stringify({ audit: "Audit documentation." }));
  await send("template audit oak codex");
  expect(db.all("task")[0].write).toBe(false);
  expect(metrics(db)).toContain("codex · 1 tasks");
  expect(fetch).not.toHaveBeenCalled();
});
it("checks private Discord recipients and drops messages from unrelated senders", async () => {
  vi.stubEnv("RELAY_CHANNEL_USER", "101");
  vi.stubEnv("RELAY_DISCORD_DM", "102");
  vi.stubEnv("RELAY_DISCORD_TOKEN", "fixture-value");
  const api = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ type: 1, recipients: [{ id: "103" }] }))
    .mockResolvedValueOnce(Response.json({ type: 1, recipients: [{ id: "101" }] }))
    .mockResolvedValueOnce(
      Response.json(
        ["101", "103"].map((id) => ({
          id,
          author: { id },
          content: "hello",
          channel_id: "102",
          timestamp: new Date().toISOString(),
          type: 0,
        })),
      ),
    );
  vi.stubGlobal("fetch", api);
  const a = channelAdapter(db, "discord");
  bind(db, a.owner);
  await expect(a.start()).rejects.toThrow("private Discord DM");
  await a.start();
  await a.poll();
  expect(db.all("inbox")).toHaveLength(1);
  expect(() => channelAdapter(db, "teams")).toThrow("Incomplete");
});
it("sends only explicit single-turn input to a loopback Ollama model", async () => {
  vi.stubEnv("RELAY_OLLAMA_MODEL", "fixture");
  const api = vi.fn(async (_url: string, _req: RequestInit) =>
    Response.json({ response: "offline answer" }),
  );
  vi.stubGlobal("fetch", api);
  await send("ask local | Test");
  expect(last()).toBe("offline answer");
  expect(api.mock.calls[0][0]).toBe("http://127.0.0.1:11434/api/generate");
  expect(JSON.parse(String(api.mock.calls[0][1].body)).prompt).toBe("Test");
});
it("publishes only the accepted patch to the bound repository through the draft API fixture", async () => {
  vi.stubEnv("RELAY_GITHUB_TOKEN", "fixture");
  const repo = mkdtempSync(join(tmpdir(), "relay-pr-"));
  git(repo, "init", "-b", "main");
  writeFileSync(join(repo, "app.txt"), "before\n");
  git(repo, "add", ".");
  git(repo, "-c", "user.name=Fixture", "-c", "user.email=test@example.org", "commit", "-m", "base");
  const p = register("Oak", repo);
  p.writes = true;
  db.put("project", p.id, p);
  bindGitHub(db, p.id, "example/oak", true);
  const t = make(db, p, { text: "Improve", criteria: [] }, "codex", true);
  isolate(p, t);
  writeFileSync(join(t.dir, "app.txt"), "after\n");
  t.files = ["app.txt"];
  t.fingerprint = fingerprint(patch(t));
  t.state = "accepted";
  t.evidence = [{ check: "Command · test", verdict: "passed" }];
  db.put("task", t.id, t);
  const api = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).split("/repos/example/oak/")[1];
    expect(path).toBeTruthy();
    const body = JSON.parse(String(init?.body || "{}"));
    if (path === "commits/main")
      return Response.json({ sha: t.base, commit: { tree: { sha: "a".repeat(40) } } });
    if (path === "git/trees")
      expect(body.tree).toEqual([
        { path: "app.txt", type: "blob", mode: "100644", content: "after\n" },
      ]);
    if (path === "pulls") {
      expect(body.draft).toBe(true);
      return Response.json({ number: 8 });
    }
    return Response.json({ sha: "b".repeat(40) });
  });
  const data = message(`github draft ${t.id} | Improve`);
  const preview = await github(db, data, api);
  const confirm = preview.match(/github confirm [a-f0-9]{12}/)![0];
  expect(api).not.toHaveBeenCalled();
  expect(await github(db, message(confirm), api)).toContain("#8");
  expect(api).toHaveBeenCalledTimes(5);
  const next = (await github(db, data, api)).match(/github confirm [a-f0-9]{12}/)![0];
  writeFileSync(join(t.dir, "app.txt"), "unexpected content");
  await expect(github(db, message(next), api)).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(5);
});
