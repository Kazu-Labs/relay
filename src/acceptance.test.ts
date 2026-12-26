import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { simulated } from "./agent.js";
import { authenticate, Capacity, environment, meter, usage } from "./auth.js";
import { handle } from "./router.js";
import { clock, dm } from "./slack.js";
import { move } from "./state.js";
import { key, type Ref, ref, Store, uid } from "./store.js";
import { recover, Worker } from "./worker.js";
import { apply, git, isolate, register, snapshot, verify } from "./workspace.js";

let db: Store, w: Worker;
const owner = { team: "T", channel: "D1", user: "U" };
const tasks = () => db.all("task");
const first = () => tasks()[0];
const last = () => db.all("notice").at(-1)!.text;
const ask = (text: string, r?: Ref) =>
  handle(db, { id: uid(), text, received: Date.now(), ref: r }, true);
const run = async () => {
  w.tick();
  await w.idle();
};
const create = async () => {
  await ask("Ask Codex to review Alpha");
  await run();
};
function reopen() {
  db.db.close();
  db = new Store(db.root);
  recover(db);
}
beforeEach(() => {
  vi.stubEnv("RELAY_CODEX_MODE", "subscription");
  vi.stubEnv("RELAY_CLAUDE_MODE", "subscription");
  db = new Store(mkdtempSync(join(tmpdir(), "relay-")));
  for (const name of ["Alpha", "Beta", "Delta"]) {
    const p = register(name, db.root, true);
    p.writes = true;
    p.agent = name === "Beta" ? "claude" : "codex";
    db.put("project", p.id, p);
  }
  w = new Worker(db, true, { codex: simulated("codex", 4), claude: simulated("claude", 4) });
});
afterEach(() => {
  vi.unstubAllEnvs();
  db.db.close();
});
it("pairs once, rejects unrelated channels, workspace, bots and users", () => {
  const code = db.pair();
  const e = { channel: "D1", channel_type: "im", user: "U", ts: "123", text: code };
  expect(dm(db, "T", "1", { ...e, text: "bad" })).toBe(false);
  expect(dm(db, "T", "2", e)).toBe(true);
  expect(() => db.pair()).toThrow();
  for (const patch of [
    { user: "X" },
    { channel_type: "channel" },
    { channel: "D2" },
    { bot_id: "X" },
    { subtype: "message_changed" },
  ])
    expect(dm(db, "T", "3", { ...e, ...patch })).toBe(false);
  expect(dm(db, "B", "4", e)).toBe(false);
  expect(db.all("inbox")).toHaveLength(0);
});
it("two Slack events launch independent concurrent Codex and Claude tasks exactly once", async () => {
  db.put("meta", "owner", owner);
  for (const text of ["Ask Codex to audit Alpha", "Have Claude review Beta"]) {
    const e = { ...owner, channel_type: "im", ts: "12", text };
    expect(dm(db, "T", text, e)).toBe(true);
    expect(dm(db, "T", text, e)).toBe(false);
    const m = db.get("inbox", text)!;
    await handle(db, m, true);
    await handle(db, m, true);
  }
  w.tick();
  expect(w.active.size).toBe(2);
  const [a, b] = tasks();
  expect(a.dir).not.toBe(b.dir);
  expect(a.session).not.toBe(b.session);
  expect(a.agent).toBe("codex");
  expect(b.agent).toBe("claude");
  expect(a.brief.join()).not.toContain("Beta");
  await w.idle();
  expect(db.all("command")).toHaveLength(2);
  expect(last()).toContain("Agent report");
});
it("routes a reply to an older Slack report to the original session", async () => {
  await create();
  const a = first();
  db.put("meta", "ts:1", ref(a));
  await ask("Ask Claude to review Beta");
  await run();
  await handle(db, { id: uid(), text: "Make it smaller", thread: "1", received: Date.now() }, true);
  await run();
  expect(first().revision).toBe(2);
  expect(first().session).toBe(a.session);
  expect(db.all("notice").at(-1)?.thread).toBe("1");
  expect(tasks()[1].revision).toBe(1);
});
it("asks when two decisions are open", async () => {
  await create();
  await ask("Ask Claude to inspect Beta");
  await run();
  await ask("Looks good, go ahead.");
  expect(last()).toContain("Which task");
  expect(tasks().every((t) => t.state === "review")).toBe(true);
});
it("isolates compound clauses and preserves read-only restrictions", async () => {
  await ask(
    "Have Claude simplify Beta. Also have Codex investigate Alpha. Don't make any SEO changes yet. Pause Delta.",
  );
  expect(tasks()).toHaveLength(2);
  expect(tasks()[1].write).toBe(false);
  expect(first().brief.join()).not.toContain("Alpha");
  expect(db.get("project", "delta")?.paused).toBe(true);
});
it("does not infer sensitive approval from an agent or casual consent", async () => {
  await ask("Ask Claude to edit Beta");
  await ask("yes");
  expect(first().state).toBe("approval");
  const r = ref(first());
  await ask(`approve ${key(r)}`);
  await ask("approve", r);
  await run();
  expect(db.all("command")).toHaveLength(1);
  await ask("deploy this", ref(first()));
  expect(first().revision).toBe(1);
});
it("rejects a superseded review even after a restart", async () => {
  await create();
  const old = first();
  await ask("Make it smaller", ref(old));
  await run();
  reopen();
  await ask("accept", ref(old));
  expect(first().session).toBe(old.session);
  expect(first().state).toBe("review");
  expect(last()).toContain("changed");
});
it("holds a paused project across restart", async () => {
  await ask("Pause Alpha");
  await ask("Ask Codex to review Alpha");
  reopen();
  new Worker(db, true).tick();
  expect(first().state).toBe("queued");
});
it("marks in-flight work uncertain without replay", async () => {
  await ask("Ask Codex to review Alpha");
  const t = first();
  move(db, t, "running");
  reopen();
  new Worker(db, true).tick();
  expect(first().state).toBe("recovery");
  await ask(`retry ${t.id}`);
  expect(first().state).toBe("recovery");
});
it("reports disconnects and preserves session", async () => {
  await ask("Ask Codex to review Alpha disconnect");
  await run();
  expect(first().state).toBe("recovery");
  expect(last()).toContain("disconnect");
  expect(first().session).toBeTruthy();
});
it("requires confirmation of a stop", async () => {
  await ask("Ask Codex to review Alpha");
  w.tick();
  await ask(`pause ${first().id}`);
  expect(first().state).toBe("stopping");
  await run();
  expect(first().state).toBe("paused");
});
it("distinguishes acceptance, waiver and proof", async () => {
  await create();
  expect(first().evidence[0].verdict).toBe("unverified");
  await ask("accept", ref(first()));
  expect(first().state).toBe("accepted");
  expect(first().evidence[0].verdict).toBe("unverified");
});
it("limits Manager to one correction", async () => {
  const p = db.get("project", "alpha")!;
  p.manager = true;
  db.put("project", p.id, p);
  await ask("Ask Codex to review Alpha fail");
  await run();
  await run();
  await run();
  expect(first().corrections).toBe(1);
  expect(first().revision).toBe(2);
  expect(first().state).toBe("review");
  expect(last()).toContain("failed");
});
it("blocks expired time budgets and missing sessions", async () => {
  await create();
  await ask("Make it smaller", ref(first()));
  const t = first();
  delete t.session;
  db.put("task", t.id, t);
  await run();
  expect(first().state).toBe("failed");
  await ask("Ask Claude to inspect Beta");
  const b = tasks()[1];
  b.elapsed = 999999;
  db.put("task", b.id, b);
  await run();
  expect(tasks()[1].state).toBe("failed");
});
it("supports user-managed project memory", async () => {
  await ask("rule add Alpha | No signup");
  await ask("rule edit Alpha | 1 Keep it short");
  await ask("rules Alpha");
  expect(last()).toContain("Keep it short");
  await ask("rule remove Alpha | 1");
  expect(db.get("project", "alpha")?.rules).toHaveLength(0);
});
it("uses owned worktrees, protects dirty source, rejects escaping and read-only edits", async () => {
  const path = mkdtempSync(join(tmpdir(), "project-"));
  git(path, "init", "-b", "main");
  writeFileSync(join(path, "index.js"), "let a=1;\n");
  git(path, "add", ".");
  git(path, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "test");
  writeFileSync(join(path, "index.js"), "dirty");
  const p = register("Alpha", path);
  await create();
  const t = first();
  isolate(p, t);
  const files = snapshot(t);
  expect(files["index.js"]).toContain("let a");
  const edits = [{ path: "index.js", before: "1", after: "2" }];
  expect(() => apply(t, files, edits)).toThrow();
  t.write = true;
  symlinkSync(path, join(t.dir, "escape"));
  for (const path of ["../x.js", "escape/x.js", ".git/config", "/tmp/x.js"])
    expect(() => apply(t, files, [{ path, before: "", after: "bad" }])).toThrow();
  apply(t, files, edits);
  expect(verify(t).at(-1)?.verdict).toBe("passed");
  expect(readFileSync(join(path, "index.js"), "utf8")).toBe("dirty");
  expect(existsSync(join(path, "x.js"))).toBe(false);
});
it("isolates all credentials from workers", () => {
  for (const name of [
    "RELAY_OPENAI_API_KEY",
    "SLACK_BOT_TOKEN",
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "CODEX_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "NODE_OPTIONS",
  ])
    vi.stubEnv(name, "forbidden");
  for (const a of ["claude", "codex"] as const)
    expect(JSON.stringify(environment(a, db.root))).not.toContain("forbidden");
});
it("requires positive paid subscription identification", () => {
  expect(() => authenticate("codex", { type: "apiKey" })).toThrow();
  expect(() => authenticate("codex", { type: "chatgpt", planType: "free" })).toThrow();
  authenticate("codex", { type: "chatgpt", planType: "plus" });
  const status = {
    loggedIn: true,
    apiProvider: "firstParty",
    authMethod: "claude.ai",
    subscriptionType: "max",
  };
  authenticate("claude", status);
  for (const invalid of [
    {},
    { ...status, authMethod: "api_key" },
    { ...status, apiKeySource: "ANTHROPIC_API_KEY" },
    { ...status, subscriptionType: null },
  ])
    expect(() => authenticate("claude", invalid)).toThrow();
});
it("requires explicit approval in API mode, never changes billing mid-task", async () => {
  vi.stubEnv("RELAY_CODEX_MODE", "api");
  await ask("Ask Codex to review Alpha");
  expect(first().state).toBe("approval");
  vi.stubEnv("RELAY_CODEX_MODE", "subscription");
  await ask("approve", ref(first()));
  expect(first().state).toBe("approval");
});
it("holds capacity until explicit reassignment", async () => {
  w.adapters.codex.run = async (t, _p, _s, h) => {
    h.ack("saved", t.id);
    throw new Capacity("limit reached");
  };
  await create();
  await run();
  expect(first().state).toBe("capacity");
  expect(first().session).toBe("saved");
  await ask(`reassign ${first().id} to Claude`);
  expect(tasks()[1].agent).toBe("claude");
  expect(first().state).toBe("canceled");
  expect(tasks()[1].session).toBeUndefined();
});
it("meters Chief costs without inventing subscription quota", () => {
  vi.stubEnv("RELAY_RATES", '{"test":[1,2]}');
  meter(db, "test", 1000, 1000);
  expect(usage(db)).toContain("$0.00300");
  expect(usage(db)).toContain("quota unknown");
});
it("respects Tokyo quiet hours across midnight", () => {
  vi.stubEnv("RELAY_TZ", "Asia/Tokyo");
  expect(clock(Date.parse("2026-01-01T13:30Z")).quiet).toBe(true);
  expect(clock(Date.parse("2026-01-01T00:00Z")).quiet).toBe(false);
});
it("exports only reviewed files including new paths and detects drift", async () => {
  const { patch, fingerprint, reviewedPatch } = await import("./workspace.js");
  const path = mkdtempSync(join(tmpdir(), "patch-"));
  git(path, "init", "-b", "main");
  git(
    path,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "--allow-empty",
    "-m",
    "test",
  );
  await create();
  const t = first();
  t.write = true;
  isolate(register("Alpha", path), t);
  apply(t, {}, [{ path: "src/new.js", before: "", after: "let a=1;\n" }]);
  t.fingerprint = fingerprint(patch(t));
  expect(reviewedPatch(t)).toContain("new file mode");
  expect(git(t.dir, "diff", "--cached")).toBe("");
  const file = join(db.root, "accepted.patch");
  writeFileSync(file, reviewedPatch(t));
  git(path, "apply", "--check", file);
  writeFileSync(join(t.dir, "src/new.js"), "let b=2;");
  expect(() => reviewedPatch(t)).toThrow();
});
it("never redirects unknown controls or conditional commands to the only open task", async () => {
  await create();
  for (const text of [
    "Pause Unknown",
    "Cancel Unknown",
    "Make it smaller for unknown",
    "Pause Alpha if it crashes",
    "Don't ask Codex to review Alpha",
  ])
    await ask(text);
  expect(db.get("project", "alpha")?.paused).toBe(false);
  expect(tasks()).toHaveLength(1);
  expect(first().state).toBe("review");
});
it("closes prior decisions even when the revision advances", async () => {
  await create();
  const old = key(first());
  await ask("Make it shorter", ref(first()));
  expect(db.get("decision", old)?.closed).toBeTruthy();
});
it("rejects an expired decision", async () => {
  await create();
  const d = db.get("decision", key(first()))!;
  db.put("decision", key(d), { ...d, expires: 0 });
  await ask("accept", ref(first()));
  expect(first().state).toBe("review");
});

it("blocks links, hidden files and silent overwrites from a staged terminal", async () => {
  const { Stage } = await import("./workspace.js");
  await create();
  const t = first();
  t.write = true;
  git(db.root, "init", "-b", "main");
  writeFileSync(join(db.root, "index.js"), "original");
  writeFileSync(join(db.root, ".env"), "private");
  writeFileSync(join(db.root, "icon.png"), Buffer.from([0, 12, 0, 15]));
  git(db.root, "add", "index.js", ".env", "icon.png");
  git(db.root, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "test");
  isolate(register("Alpha", db.root), t);
  for (const bad of ["link", ".env", "drift"]) {
    const stage = new Stage(t);
    expect(existsSync(join(stage.dir, ".env"))).toBe(false);
    expect(existsSync(join(stage.dir, ".git"))).toBe(false);
    expect(readFileSync(join(stage.dir, "icon.png"))).toEqual(Buffer.from([0, 12, 0, 15]));
    writeFileSync(join(stage.dir, "index.js"), "changed");
    if (bad === "link") symlinkSync(db.root, join(stage.dir, "link"));
    else if (bad === "drift") writeFileSync(join(t.dir, "index.js"), "owner edit");
    else writeFileSync(join(stage.dir, ".env"), "private");
    expect(() => stage.collect()).toThrow();
    expect(readFileSync(join(t.dir, "index.js"), "utf8")).not.toBe("changed");
    stage.close();
  }
});

it("answers everyday status requests without starting new work or spending API credits", async () => {
  await ask("Ask Codex to review Alpha");
  db.put("meta", "owner", owner);
  await ask("What needs my attention today?");
  expect(db.all("notice").at(-1)?.hub).toBe(0);
  await ask("Remind me when it's ready");
  expect(last()).toContain(first().id);
  await run();
  expect(first().state).toBe("review");
  expect(tasks()).toHaveLength(1);
  expect(db.all("command")).toHaveLength(1);
  expect(db.all("turn")).toHaveLength(0);
});
