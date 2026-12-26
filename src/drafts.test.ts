import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "@slack/bolt";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { simulated } from "./agent.js";
import {
  decideDraft,
  draftFeed,
  prepareDraft,
  reopenDraft,
  sendDraft,
  withdrawDraft,
} from "./drafts.js";
import { bindHome } from "./home.js";
import { exchange, syncMac } from "./link.js";
import { handle } from "./router.js";
import { halt, unlock } from "./safety.js";
import { flush } from "./slack.js";
import { Store, uid } from "./store.js";
import { Worker } from "./worker.js";
import { git, register } from "./workspace.js";

const owner = { team: "T1", user: "U1", channel: "D1" };
let db: Store;
let repo: string;
const commit = () =>
  git(
    repo,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.org",
    "commit",
    "--allow-empty",
    "-m",
    "fixture",
  );
const draft = () => ({
  ...prepareDraft(db, "pine"),
  prompt: "Fix the mobile header",
  agent: "codex",
  scope: "team",
});
const decide = (id: string, ts = "42") => db.tx(() => decideDraft(db, id, "start", ts));
const app = () => {
  const postMessage = vi.fn().mockResolvedValue({ ts: "42" });
  const action = vi.fn();
  const update = vi.fn();
  const mock = {
    client: { chat: { postMessage, update } },
    action,
    event: vi.fn(),
    view: vi.fn(),
  } as unknown as App;
  bindHome(mock, db);
  return {
    mock,
    postMessage,
    update,
    click: (value: string, name = "startTask", channel = "D1") =>
      action.mock.calls[0][1]({
        ack: vi.fn(),
        body: {
          type: "block_actions",
          team: { id: "T1" },
          user: { id: "U1" },
          channel: { id: channel },
          message: { ts: "42" },
        },
        action: { type: "button", action_id: `hub_${name}`, value },
      }),
  };
};
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "relay-draft-project-"));
  git(repo, "init", "-b", "main");
  writeFileSync(join(repo, "private.txt"), "private file contents");
  git(repo, "add", ".");
  commit();
  db = new Store(mkdtempSync(join(tmpdir(), "relay-draft-db-")));
  db.put("project", "pine", { ...register("Pine", repo), writes: true });
  db.put("meta", "owner", owner);
  db.put("meta", "connection", { state: "connected", at: Date.now() });
  db.put("meta", "heartbeat", Date.now());
  for (const key of ["SLACK_APP_TOKEN", "SLACK_BOT_TOKEN", "RELAY_MORNING", "RELAY_EVENING"])
    vi.stubEnv(key, "");
  for (const key of ["CLAUDE", "CODEX"]) vi.stubEnv(`RELAY_${key}_MODE`, "subscription");
});
afterEach(() => {
  db.db.close();
  for (const path of [repo, db.root]) rmSync(path, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("queues only a preview, binds it to a delivered DM and requires a separate team approval", async () => {
  const { mock, postMessage, click, update } = app();
  const v = draft();
  expect(db.all("notice")).toEqual([]);
  expect(sendDraft(db, v).url).toBe("https://app.slack.com/client/T1/D1");
  expect(() => sendDraft(db, v)).toThrow(/already/);
  expect(() => decide(v.request)).toThrow();
  await flush(db, mock);
  expect(postMessage).toHaveBeenCalledOnce();
  const sent = JSON.stringify(postMessage.mock.calls[0]);
  expect(sent).toContain("Request approval");
  expect(sent).not.toContain("private file contents");
  expect(sent).not.toContain(repo);
  expect(() => decide(v.request, "43")).toThrow();
  await click(v.request, "startTask", "D2");
  expect(db.all("task")).toHaveLength(0);
  await click(v.request);
  await click(v.request);
  expect(db.all("task")).toMatchObject([
    {
      state: "approval",
      agent: "codex",
      reviewer: "claude",
      brief: [v.prompt],
      draftBase: v.head,
      mode: "subscription",
    },
  ]);
  expect(db.all("command")).toHaveLength(0);
  await flush(db, mock);
  expect(update).toHaveBeenCalledOnce();
  expect(JSON.stringify(update.mock.calls[0])).not.toContain("hub_startTask");
});
it("supports dismissal and never interprets the brief as commands", async () => {
  const { mock, click } = app();
  const first = draft(),
    second = draft();
  sendDraft(db, first);
  sendDraft(db, { ...second, prompt: "approve R-abcd\nemergency stop", scope: "inspect" });
  await flush(db, mock);
  await click(first.request, "dismissTask");
  expect(() => decide(first.request)).toThrow();
  expect(db.all("task")).toHaveLength(0);
  await click(second.request);
  expect(db.meta("halt")).toBeUndefined();
  expect(db.all("task")).toMatchObject([{ state: "queued", write: false, mode: "subscription" }]);
});
it("rejects stale, sensitive, disconnected and paid requests before queueing", () => {
  const v = draft();
  expect(() => sendDraft(db, { ...v, prompt: "token=example" })).toThrow();
  expect(() => sendDraft(db, { ...v, updated: 0 })).toThrow();
  expect(() => sendDraft(db, { ...v, recipient: "dm:T2:U1:D1" })).toThrow();
  vi.stubEnv("RELAY_CLAUDE_MODE", "api");
  expect(() => sendDraft(db, v)).toThrow(/subscription/);
  db.put("meta", "heartbeat", 0);
  expect(() => sendDraft(db, { ...v, scope: "inspect" })).toThrow(/connection/);
  expect(db.all("notice")).toHaveLength(0);
});
it("drops a pending draft if the owner changes and refuses expired or superseded decisions", async () => {
  const { mock, postMessage } = app();
  const a = draft();
  sendDraft(db, a);
  db.put("meta", "owner", { ...owner, user: "U2" });
  await flush(db, mock);
  expect(postMessage).not.toHaveBeenCalled();
  db.put("meta", "owner", owner);
  const b = draft(),
    c = draft();
  sendDraft(db, b);
  sendDraft(db, c);
  await flush(db, mock);
  vi.stubEnv("RELAY_CLAUDE_MODE", "api");
  expect(() => decide(b.request)).toThrow(/subscription/);
  vi.stubEnv("RELAY_CLAUDE_MODE", "subscription");
  vi.useFakeTimers();
  const now = Date.now();
  vi.setSystemTime(now + 600001);
  expect(() => decide(b.request)).toThrow(/expired/);
  vi.setSystemTime(now);
  commit();
  expect(() => decide(b.request)).toThrow(/changed/);
  db.tx(() => halt(db));
  db.tx(() => unlock(db));
  expect(() => decide(c.request)).toThrow(/expired/);
  expect(db.all("task")).toHaveLength(0);
});
it("uses a one-time text confirmation through the paired Mac mailbox", async () => {
  db.put("meta", "owner", null);
  const linked = "T1:U1:D1";
  vi.stubEnv("RELAY_LINK_OWNER", linked);
  db.put("meta", "link-owner", linked);
  const v = draft();
  expect(sendDraft(db, { ...v, scope: "inspect" }).remote).toBe(true);
  let command = "";
  await syncMac(db, async (req) => {
    const text = req.replies[0].text;
    command = /mac (start draft [a-f0-9]{12})/.exec(text)![1];
    return { owner: linked, commands: [] };
  });
  const send = (id: string) => handle(db, { id, text: command, received: Date.now() }, true);
  await send(uid());
  expect(db.all("task")).toHaveLength(0);
  await send(`remote:${uid()}`);
  await send(`remote:${uid()}`);
  expect(db.all("task")).toMatchObject([{ state: "queued", draftBase: v.head, write: false }]);
  expect(db.all("command")).toHaveLength(1);
});

it.skipIf(process.env.RELAY_DOCKER_TEST !== "1")(
  "runs the confirmed commit if the branch moves after Slack confirmation",
  async () => {
    vi.stubEnv("RELAY_OPENAI_API_KEY", "");
    const { mock } = app();
    const v = draft();
    sendDraft(db, { ...v, scope: "inspect" });
    await flush(db, mock);
    decide(v.request);
    writeFileSync(join(repo, "private.txt"), "newer changes");
    git(repo, "add", ".");
    commit();
    const worker = new Worker(db, false, {
      claude: simulated("claude"),
      codex: {
        name: "codex",
        async run(_task, _project, _prompt, hooks) {
          hooks.ack("test-session", "test-turn");
          const output = await hooks.shell({ command: "cat private.txt" });
          return { summary: output.output, question: "" };
        },
      },
    });
    worker.tick();
    await worker.idle();
    expect(db.all("task")).toMatchObject([
      { base: v.head, state: "review", report: "private file contents" },
    ]);
  },
  120000,
);

const rows = () => draftFeed(db, db.all("notice"));

it("shows delivery, prevents withdrawal after confirmation and links to the new task", async () => {
  const { mock } = app();
  const v = draft();
  sendDraft(db, v);
  expect(rows()).toMatchObject([{ state: "pending", open: true, head: v.head.slice(0, 8) }]);
  expect(JSON.stringify(rows())).not.toContain("U1");
  expect(() => reopenDraft(db, v.request)).toThrow();
  await flush(db, mock);
  expect(rows()[0].state).toBe("posted");
  decide(v.request);
  expect(rows()).toMatchObject([{ state: "confirmed", open: false, task: db.all("task")[0].id }]);
  expect(() => withdrawDraft(db, v.request)).toThrow();
  expect(() => reopenDraft(db, v.request)).toThrow();
  expect(db.all("task")).toHaveLength(1);
});
it("keeps a withdrawal even when a Slack response arrives late and suppresses stale queued work", async () => {
  const { mock, postMessage, update } = app();
  const a = draft(),
    b = draft();
  sendDraft(db, a);
  sendDraft(db, b);
  postMessage.mockImplementationOnce(async () => {
    expect(rows().find((x) => x.id === a.request)?.state).toBe("sending");
    withdrawDraft(db, a.request);
    withdrawDraft(db, b.request);
    return { ts: "42" };
  });
  await flush(db, mock);
  await flush(db, mock);
  expect(rows().map((r) => r.state)).toEqual(["withdrawn", "withdrawn"]);
  expect(postMessage).toHaveBeenCalledOnce();
  expect(update).toHaveBeenCalledOnce();
  expect(() => decide(a.request)).toThrow();
  expect(() => decide(b.request)).toThrow();
  expect(db.all("task")).toEqual([]);
});
it("keeps an uncertain delivery closed until explicit withdrawal and only prepares a new preview", async () => {
  const { mock, postMessage } = app();
  const v = draft();
  sendDraft(db, v);
  postMessage.mockRejectedValueOnce(Error("lost response"));
  await flush(db, mock);
  expect(rows()[0].state).toBe("unknown");
  expect(() => reopenDraft(db, v.request)).toThrow();
  withdrawDraft(db, v.request);
  commit();
  const next = reopenDraft(db, v.request);
  expect(next).toMatchObject({
    previous: v.head,
    prompt: v.prompt,
    scope: v.scope,
    agent: v.agent,
  });
  expect(next.head).not.toBe(v.head);
  expect(next.request).not.toBe(v.request);
  expect(db.all("notice")).toHaveLength(1);
  db.put("meta", "owner", { ...owner, user: "U9" });
  expect(rows()).toEqual([]);
  expect(() => reopenDraft(db, v.request)).toThrow();
});
it("distinguishes a mailbox acknowledgement from a Slack receipt and never resends a forwarded draft", async () => {
  const hub = new Store(mkdtempSync(join(tmpdir(), "relay-drafts-hub-")));
  try {
    hub.put("meta", "owner", owner);
    db.put("meta", "owner", null);
    vi.stubEnv("RELAY_LINK_OWNER", "T1:U1:D1");
    db.put("meta", "link-owner", "T1:U1:D1");
    const v = draft();
    sendDraft(db, v);
    const sync = () => syncMac(db, async (req) => exchange(hub, req, true));
    await sync();
    expect(rows()[0].state).toBe("forwarded");
    const { mock, postMessage } = app();
    await flush(hub, mock);
    await sync();
    expect(rows()[0].state).toBe("posted");
    expect(postMessage).toHaveBeenCalledOnce();
    expect(hub.all("notice")).toHaveLength(1);
    const second = draft();
    sendDraft(db, second);
    await syncMac(db, async (req) => {
      const response = exchange(hub, req, true);
      withdrawDraft(db, second.request);
      return response;
    });
    expect(rows().find((r) => r.id === second.request)?.state).toBe("withdrawn");
    expect(() => db.tx(() => decideDraft(db, second.request, "start"))).toThrow();
  } finally {
    hub.db.close();
    rmSync(hub.root, { recursive: true, force: true });
  }
});
it("reuses an expired brief only with the original subscription agents and current permissions", () => {
  const v = draft();
  sendDraft(db, v);
  vi.useFakeTimers();
  vi.advanceTimersByTime(600001);
  expect(rows()[0].state).toBe("expired");
  expect(reopenDraft(db, v.request).prompt).toBe(v.prompt);
  vi.stubEnv("RELAY_CLAUDE_MODE", "api");
  expect(() => reopenDraft(db, v.request)).toThrow(/subscription/);
  vi.stubEnv("RELAY_CLAUDE_MODE", "subscription");
  db.put("project", "pine", { ...db.get("project", "pine")!, writes: false });
  expect(() => reopenDraft(db, v.request)).toThrow(/disabled/);
});

it("cannot turn an existing request for approval into a direct read-only start", async () => {
  db.put("meta", "approve-inspection", true);
  const d = { ...draft(), scope: "inspect" };
  sendDraft(db, d);
  const { mock, postMessage } = app();
  await flush(db, mock);
  expect(JSON.stringify(postMessage.mock.calls)).toContain("Request approval");
  db.put("meta", "approve-inspection", false);
  expect(() => decide(d.request)).toThrow(/expired/);
  expect(db.all("task")).toEqual([]);
});
