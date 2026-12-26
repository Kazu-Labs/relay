import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { simulated } from "./agent.js";
import { health } from "./auth.js";
import { restore } from "./checkpoints.js";
import { reviewed, runSchedules } from "./flows.js";
import { contextFor } from "./memory.js";
import { handle } from "./router.js";
import { key, Store, uid } from "./store.js";
import { Worker } from "./worker.js";
import { git, register, reviewedPatch } from "./workspace.js";

let db: Store;
const temp = () => mkdtempSync(join(tmpdir(), "relay-team-"));
const send = (text: string) => handle(db, { id: uid(), text, received: Date.now() }, true);
const tasks = () => db.all("task");
const last = () => db.all("notice").at(-1)?.text || "";
const run = async (w: Worker) => {
  w.tick();
  await w.idle();
};
beforeEach(() => {
  db = new Store(temp());
  for (const a of ["CODEX", "CLAUDE"]) vi.stubEnv(`RELAY_${a}_MODE`, "subscription");
  vi.stubEnv("RELAY_OPENAI_API_KEY", "");
  vi.stubEnv("RELAY_TZ", "UTC");
  const p = register("Oak", db.root, true);
  p.writes = true;
  db.put("project", p.id, p);
});
afterEach(() => {
  db.db.close();
  vi.unstubAllEnvs();
});
it("requires a single-use grant scoped to a project and provider and consults it at dispatch", async () => {
  await send("remember oak | Use the violet palette");
  const note = db.all("memory")[0];
  const context = (project?: string) => contextFor(db, "codex", "test", project);
  expect(context("oak")).toBe("");
  await send(`memory share ${note.id} codex`);
  const code = last().match(/memory confirm [a-f0-9]+/)![0];
  expect(context("oak")).toBe("");
  await send(code);
  expect(context("oak")).toContain("violet");
  expect(context("pine")).toBe("");
  expect(context()).toBe("");
  expect(contextFor(db, "claude-code", "test", "oak")).toBe("");
  await send(`memory private ${note.id}`);
  await send(code);
  expect(context("oak")).toBe("");
  await send(`memory forget ${note.id}`);
  expect(db.all("memory")).toHaveLength(0);
  await send("remember global | password=example");
  expect(db.all("memory")).toHaveLength(0);
});
it("pins reviewers, requires new write approval after feedback and rejects stale decisions", async () => {
  const w = new Worker(db, true, { codex: simulated("codex", 1), claude: simulated("claude", 1) });
  await send("team oak claude then codex | Improve typography");
  expect(tasks()[0].state).toBe("approval");
  expect(last()).toContain("share");
  await send(`approve ${key(tasks()[0])}`);
  await run(w);
  expect(tasks()[1]).toMatchObject({ agent: "codex", write: false, state: "queued" });
  await send(`accept ${tasks()[0].id}`);
  expect(tasks()[0].state).toBe("review");
  await run(w);
  const [t, r] = tasks();
  expect(reviewed(db, t)).toBe(true);
  expect(r.session).not.toEqual(t.session);
  await send(`address ${key(r)}`);
  expect(tasks()[0]).toMatchObject({ revision: 2, state: "approval", session: t.session });
  await send(`address ${key(r)}`);
  expect(last()).toContain("Stale");
  await send(`approve ${key(t)}`);
  expect(tasks()[0].state).toBe("approval");
  vi.stubEnv("RELAY_CLAUDE_MODE", "api");
  await send("team oak codex then claude | Try again");
  expect(tasks()).toHaveLength(2);
});
it("recommends only verified subscription agents and deduplicates schedules across restart", async () => {
  health(db, "codex", "capacity");
  health(db, "claude", "login verified");
  await send("route oak | review this");
  expect(last()).toContain("Suggested subscription · claude");
  await send("schedule daily 09:00 oak codex | Review quality");
  const next = Date.now() + 86400000;
  const due = Date.parse(`${new Date(next).toISOString().slice(0, 10)}T09:00Z`);
  runSchedules(db, due);
  expect(tasks()).toHaveLength(1);
  const root = db.root;
  db.db.close();
  db = new Store(root);
  runSchedules(db, due + 5000);
  expect(tasks()).toHaveLength(1);
  expect(tasks()[0].write).toBe(false);
  await send("emergency stop");
  expect(db.all("schedule")[0].enabled).toBe(false);
});
it("releases a dependent review exactly once after evidence and acceptance", async () => {
  const w = new Worker(db, true);
  await send("template release oak codex");
  const t = tasks()[0];
  await send(`after ${t.id} claude | Inspect docs`);
  await run(w);
  expect(tasks()).toHaveLength(1);
  await send(`accept ${t.id}`);
  runSchedules(db);
  runSchedules(db);
  expect(tasks()).toHaveLength(2);
  expect(tasks()[1].write).toBe(false);
});
it.skipIf(process.env.RELAY_DOCKER_TEST !== "1")(
  "reviews a real exact patch in a separate read-only Docker workspace and restores without touching the source",
  async () => {
    const repo = temp();
    git(repo, "init", "-b", "main");
    writeFileSync(join(repo, "text.txt"), "old\n");
    git(repo, "add", ".");
    git(repo, "-c", "user.email=a@b.example", "-c", "user.name=Fixture", "commit", "-m", "test");
    const p = register("Oak", repo);
    p.writes = true;
    db.put("project", p.id, p);
    await send("team oak claude then codex | Replace text");
    await send(`approve ${key(tasks()[0])}`);
    const w = new Worker(db, false, {
      claude: {
        name: "claude",
        async run(_t, _p, _prompt, h) {
          h.ack("writer", "turn");
          expect((await h.shell({ command: "echo changed > text.txt" })).code).toBe(0);
          return { summary: "done", question: "" };
        },
      },
      codex: {
        name: "codex",
        async run(_t, _p, prompt, h) {
          h.ack("reviewer", "turn");
          expect(prompt).toContain("+changed");
          expect(
            (await h.shell({ command: "test ! -w text.txt && grep changed text.txt" })).code,
          ).toBe(0);
          return { summary: "reviewed", question: "" };
        },
      },
    });
    await run(w);
    expect(tasks()[0].state, tasks()[0].report).toBe("review");
    await run(w);
    const [writer, reader] = tasks();
    expect(reader.state, reader.report).toBe("review");
    expect(reader.dir).not.toBe(writer.dir);
    expect(reviewedPatch(reader)).toEqual(reviewedPatch(writer));
    const saved = db.all("checkpoint")[0];
    const restored = db.tx(() => restore(db, saved.id));
    expect(reviewedPatch(restored)).toEqual(reviewedPatch(writer));
    expect(readFileSync(join(repo, "text.txt"), "utf8")).toBe("old\n");
  },
  180000,
);
it("routes the two-agent Slack example locally without charging the Chief", async () => {
  vi.stubEnv("RELAY_OPENAI_API_KEY", "fixture");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw Error("No provider access in tests");
    }),
  );
  try {
    await handle(db, {
      id: uid(),
      text: "Build a mobile layout for Oak. Have Claude implement it and Codex independently review it. Show me the result before merging.",
      received: Date.now(),
    });
    expect(tasks()).toHaveLength(1);
    expect(tasks()[0]).toMatchObject({ state: "approval", reviewer: "codex", agent: "claude" });
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
