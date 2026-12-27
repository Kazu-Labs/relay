import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createChat } from "./chat-core.js";
import { bindSource, installPlugin, readSource, removePlugin, runPlugin } from "./connectors.js";
import { focus } from "./desk.js";
import { make } from "./flows.js";
import { decisionButtons, reviewBlocks } from "./home.js";
import { devices, exchange, routeMac } from "./mailbox.js";
import { deadline, progressOutcomes } from "./outcomes.js";
import { alertOwner, readiness, signals, suggestions, timeline } from "./perspective.js";
import { handle } from "./router.js";
import { move } from "./state.js";
import { key, Store, type Task, uid } from "./store.js";
import { Worker } from "./worker.js";
import { register } from "./workspace.js";

let db: Store;
beforeEach(() => {
  db = new Store(mkdtempSync(join(tmpdir(), "relay-plans-")));
  for (const a of ["CODEX", "CLAUDE"]) vi.stubEnv(`RELAY_${a}_MODE`, "subscription");
  vi.stubEnv("RELAY_OPENAI_API_KEY", "");
  for (const name of ["Oak", "Pine"])
    db.put("project", name.toLowerCase(), {
      ...register(name, db.root, true),
      writes: true,
      standards: "Use one solid background color.",
    });
});
afterEach(() => {
  db.db.close();
  rmSync(db.root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
const message = (text: string) => ({ id: uid(), text, received: Date.now() });
const send = (text: string) => handle(db, message(text), true);
const last = () => db.all("notice").at(-1)!;
const create = (id = "oak") =>
  make(db, db.get("project", id)!, { text: "Check navigation", criteria: [] }, "codex", false);
function accept(t: Task) {
  move(db, t, "running");
  t.report = "We chose a solid background because it improved legibility.";
  move(db, t, "review");
  move(db, t, "accepted");
}
it("requires a preview, an accepted audit and a new write approval before a subscription team can implement a goal", async () => {
  await send("Get Oak ready for launch by Friday");
  expect(db.all("task")).toHaveLength(0);
  const start = last().choice!.command;
  await send(start);
  await send(start);
  const [audit] = db.all("task");
  expect(audit).toMatchObject({
    state: "queued",
    write: false,
    mode: "subscription",
    draftBase: "demo",
  });
  progressOutcomes(db, true);
  expect(db.all("task")).toHaveLength(1);
  accept(audit);
  progressOutcomes(db, true);
  progressOutcomes(db, true);
  const change = db.all("task")[1];
  expect(change).toMatchObject({
    state: "approval",
    write: true,
    mode: "subscription",
    reviewer: audit.agent,
    draftBase: "demo",
  });
  expect(change.agent).not.toEqual(audit.agent);
  expect(db.all("task")).toHaveLength(2);
  await send(`stop outcome ${audit.outcome}`);
  expect(db.get("task", change.id)?.state).toBe("canceled");
  expect(db.get("task", audit.id)?.state).toBe("accepted");
});
it("stops plans when the subscription mode or project changes", async () => {
  await send("outcome Oak | Polish navigation");
  await send(last().choice!.command);
  accept(db.all("task")[0]);
  const p = db.get("project", "oak")!;
  db.put("project", p.id, { ...p, updated: p.updated + 1 });
  progressOutcomes(db, true);
  expect(db.all("outcome")[0].closed).toBe(true);
  vi.stubEnv("RELAY_CODEX_MODE", "api");
  await send("Get Pine ready for launch");
  expect(db.all("outcome")).toHaveLength(1);
  expect(db.all("task")).toHaveLength(1);
});
it("binds handoff to the previewed turn and never dispatches a write directly", async () => {
  const c = createChat("claude", "Homepage");
  db.put("conversation", c.id, c);
  const turn = {
    conversation: c.id,
    id: uid(),
    text: "I prefer wide margins.",
    answer: "Use 32px.",
    at: Date.now(),
    state: "done" as const,
  };
  db.put("turn", turn.id, turn);
  db.put("meta", `chat-project:${c.id}`, "oak");
  expect(timeline(db, "oak", "wide margins")).toHaveLength(1);
  await send("timeline oak | wide margins");
  expect(last().text).toBe("No matching events.");
  const request = `handoff ${c.id} to codex on Oak | Update the margins`;
  await send(request);
  const stale = last().choice!.command;
  db.put("turn", turn.id, { ...turn, answer: "Use 24px." });
  await send(stale);
  expect(db.all("task")).toHaveLength(0);
  await send(request);
  const valid = last().choice!.command;
  await send(valid);
  await send(valid);
  expect(db.all("task")).toHaveLength(1);
  expect(db.all("task")[0].state).toBe("approval");
  expect(db.all("task")[0].brief[0]).toContain("24px");
});
it("saves suggestions only on request and keeps design transfers private", async () => {
  const t = create();
  accept(t);
  focus(db, db.get("project", "oak")!);
  expect(db.all("memory")).toHaveLength(0);
  const [n] = suggestions(db);
  await send(`keep note ${n.id}`);
  expect(db.all("memory")[0].destinations).toEqual([]);
  expect(suggestions(db)).toHaveLength(0);
  await send("Why did we make that decision?");
  expect(last().text).toContain("legibility");
  await send("Use the same design direction as our last project");
  await send(last().choice!.command);
  expect(db.all("memory")[1]).toMatchObject({
    scope: "oak",
    destinations: [],
    source: "design:pine",
  });
  expect(timeline(db, "oak", "legibility")).toHaveLength(1);
  expect(timeline(db, "pine", "legibility")).toHaveLength(0);
  expect(timeline(db, "oak", "accepted")[0].task).toBe(t.id);
});
it("consents only to the exact list of other tasks", async () => {
  const a = create(),
    b = create("pine");
  focus(db, db.get("project", "oak")!);
  const command = "Put everything else on hold and focus on this";
  await send(command);
  const confirm = last().choice!.command;
  move(db, b, "running");
  await send(confirm);
  expect(db.get("task", b.id)?.state).toBe("running");
  await send(command);
  await send(last().choice!.command);
  expect(db.get("task", b.id)?.state).toBe("stopping");
  expect(db.get("task", a.id)?.state).toBe("queued");
});
it("shows observed regressions once and binds the action to a mobile review", () => {
  const a = create();
  a.evidence = [{ check: "unit tests", verdict: "passed" }];
  accept(a);
  db.put("task", a.id, { ...a, updated: a.updated - 100 });
  const b = create();
  move(db, b, "running");
  b.evidence = [{ check: "unit tests", verdict: "failed" }];
  move(db, b, "review");
  alertOwner(db, Date.now());
  alertOwner(db, Date.now() + 3601000);
  expect(db.all("notice").filter((n) => n.text.includes("Previously passing"))).toHaveLength(1);
  const buttons = decisionButtons(db, b, ["accept", "details"]);
  const blocks = reviewBlocks(b, "Oak\nAgent report · failed", buttons);
  expect(JSON.stringify(blocks)).toContain("Check failed · unit tests");
  expect(buttons[0].confirm).toBeTruthy();
});
it("isolates device commands, acknowledgements, and worker identity", () => {
  db.put("meta", "owner", { team: "T", user: "U", channel: "D1" });
  const base = { owner: "T:U:D1", ack: [], replies: [] };
  const named = { ...base, device: "studio" };
  expect(() => exchange(db, named, true)).toThrow();
  exchange(db, named, true, "studio");
  routeMac(db, message("on studio | status"), true);
  const [m] = exchange(db, named, true, "studio").commands;
  expect(exchange(db, { ...base, ack: [m.id] }, true).commands).toEqual([]);
  expect(devices(db).find((x) => x.name === "studio")?.waiting).toBe(1);
  expect(exchange(db, { ...named, ack: [m.id] }, true, "studio").commands).toEqual([]);
});
it.each([
  ["vercel", { deployments: [{ name: "Fixture", state: "READY" }] }],
  [
    "linear",
    {
      data: { issues: { nodes: [{ identifier: "A", title: "Fixture", state: { name: "Open" } }] } },
    },
  ],
  ["calendar", { items: [{ summary: "Fixture", start: { date: "2026-12-10" } }] }],
  ["figma", { name: "Fixture", document: { children: [] } }],
  [
    "notion",
    { results: [{ type: "paragraph", paragraph: { rich_text: [{ plain_text: "Fixture" }] } }] },
  ],
  ["sentry", [{ title: "Fixture", count: "1" }]],
  ["posthog", { results: [{ name: "Fixture" }] }],
] as const)(
  "reads only the selected %s resource with a separate credential",
  async (provider, payload) => {
    const k = `RELAY_${provider.toUpperCase()}_TOKEN`;
    vi.stubEnv(k, "synthetic-private");
    const c = { provider, project: "oak", resource: "sample" };
    expect(() => bindSource(db, { ...c, resource: "https://example.org" })).toThrow();
    bindSource(db, c);
    const request = vi.fn(async (url: Parameters<typeof fetch>[0], options?: RequestInit) => {
      expect(String(url)).toMatch(/^https:\/\//);
      expect(options?.redirect).toBe("error");
      expect(JSON.stringify(options?.headers)).toContain("synthetic-private");
      expect(options?.method).toEqual(provider === "linear" ? "POST" : "GET");
      return Response.json(payload);
    });
    expect(await readSource(db, `read ${provider} oak`, request)).toContain("Fixture");
    vi.stubEnv("RELAY_OPENAI_API_KEY", "synthetic-private");
    expect(await readSource(db, `read ${provider} oak`, request)).toContain("Configure");
    bindSource(db, c, true);
    await readSource(db, `read ${provider} oak`, request);
    expect(request).toHaveBeenCalledTimes(1);
  },
);
it("refuses unconfirmed or changed extensions", () => {
  const file = join(db.root, "test.mjs");
  writeFileSync(file, "// v1");
  const hash = installPlugin(db, "test", file).split(" ").at(-1);
  writeFileSync(file, "// v2");
  expect(() => installPlugin(db, "test", file, hash)).toThrow();
  expect(db.all("plugin")).toHaveLength(0);
});
it.skipIf(process.env.RELAY_DOCKER_TEST !== "1")(
  "executes the example SDK with an offline runner",
  async () => {
    const file = join(process.cwd(), "sdk", "sandbox.mjs");
    installPlugin(db, "check", file, installPlugin(db, "check", file).split(" ").at(-1));
    expect(await runPlugin(db, "check", "Read this input")).toContain("3 words");
    removePlugin(db, "check");
    await expect(runPlugin(db, "check", "again")).rejects.toThrow();
  },
);

it("takes an owner from a goal through a complete two-agent review without accepting on their behalf", async () => {
  const worker = new Worker(db, true);
  const tick = async () => {
    worker.tick();
    await worker.idle();
  };
  await send("Get Oak ready for launch by Friday");
  await send(last().choice!.command);
  await tick();
  const [audit] = db.all("task");
  await send(`accept ${audit.id}`);
  await tick();
  const writer = db.all("task")[1];
  expect(writer.state).toBe("approval");
  await send(`approve ${key(writer)}`);
  await tick();
  expect(db.all("task")[2].state).toEqual("queued");
  await send(`accept ${writer.id}`);
  expect(db.get("task", writer.id)?.state).toBe("review");
  await tick();
  expect(db.all("task")[2].state).toBe("review");
  await send("Finish whatever is closest to shipping");
  expect(last().text).toContain(writer.id);
  expect(db.get("task", writer.id)?.state).toBe("review");
  await send(`accept ${writer.id}`);
  expect(db.get("task", writer.id)?.state).toBe("accepted");
  expect(db.all("task").every((t) => t.mode === "subscription")).toBe(true);
});
it("never counts pending Slack notices or stale logins as setup evidence", () => {
  const id = db.notify("test");
  const now = Date.now();
  db.put("meta", "health-codex-subscription", { state: "login verified", at: now - 3600000 });
  expect(readiness(db, now).some((s) => s.observed)).toBe(false);
  db.put("notice", id, { ...db.get("notice", id)!, status: "sent", ts: "100.1" });
  expect(
    readiness(db, now)
      .filter((s) => s.observed)
      .map((s) => s.label),
  ).toEqual(["Slack delivery"]);
});
it("discards data after disconnection and refuses invalid source responses", async () => {
  const config = { provider: "figma", project: "oak", resource: "test" };
  bindSource(db, config);
  vi.stubEnv("RELAY_FIGMA_TOKEN", "sample-test-value");
  await expect(
    readSource(db, "read figma oak", async () => Response.json({ error: "unexpected" })),
  ).rejects.toThrow();
  await expect(
    readSource(db, "read figma oak", async () => {
      bindSource(db, config, true);
      return Response.json({ document: { children: [] } });
    }),
  ).rejects.toThrow("Connection changed");
});

it("resolves local target days and alerts only for started, unfinished plans", async () => {
  vi.stubEnv("RELAY_TZ", "Asia/Tokyo");
  const time = Date.parse("2026-12-24T17:00:00Z");
  expect(deadline("Launch by Friday", time)).toBe("2026-12-25");
  expect(deadline("Launch by Monday", time)).toBe("2026-12-28");
  expect(() => deadline("Launch by 2027-02-30", time)).toThrow();
  await send("Get Oak ready for launch by tomorrow");
  expect(signals(db)).toHaveLength(0);
  await send(last().choice!.command);
  expect(signals(db)[0].message).toContain("tomorrow");
  await send(`stop outcome ${db.all("outcome")[0].id}`);
  expect(signals(db)).toHaveLength(0);
});
