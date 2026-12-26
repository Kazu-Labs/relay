import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "@slack/bolt";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { health } from "./auth.js";
import { checkpoint, compareVersions } from "./checkpoints.js";
import { findProjects, preferences, resultAction, suggest } from "./experience.js";
import { make } from "./flows.js";
import { homeBlocks, refreshHome } from "./home.js";
import { exchange, routeMac } from "./mailbox.js";
import { SlackInstall } from "./oauth.js";
import { handle } from "./router.js";
import { slackReturn } from "./slack-return.js";
import { move, stop } from "./state.js";
import { key, ref, Store, uid } from "./store.js";
import { fingerprint, git, isolate, patch, register } from "./workspace.js";

const temp = () => mkdtempSync(join(tmpdir(), "relay-experience-"));
let db: Store;
beforeEach(() => {
  db = new Store(temp());
  for (const a of ["CODEX", "CLAUDE"]) vi.stubEnv(`RELAY_${a}_MODE`, "subscription");
  vi.stubEnv("RELAY_OPENAI_API_KEY", "");
  db.put("project", "oak", {
    ...register("Oak", db.root, true),
    aliases: ["website"],
    writes: true,
  });
});
afterEach(() => {
  db.db.close();
  vi.unstubAllEnvs();
});
const send = (text: string, thread?: string) =>
  handle(db, { text, thread, id: uid(), received: Date.now() }, true);
const makeTask = (write = true) =>
  make(
    db,
    db.get("project", "oak")!,
    { text: "Simplify the navbar", criteria: [] },
    "codex",
    write,
  );

it("keeps Slack secrets local and consumes a successful return only once", async () => {
  const s = new SlackInstall();
  const c = {
    client: "111.222",
    secret: "syntheticsecret",
    app: "xapp-1-A123-fixture",
    redirect: "https://owner.example/slack/oauth/return",
  };
  const url = new URL(s.begin(c, 43210));
  expect(url.href).not.toContain(c.secret);
  expect(url.href).not.toContain(c.app);
  const state = url.searchParams.get("state")!;
  const bridge = slackReturn(new URL(`${c.redirect}?code=fixture&state=${state}`));
  const dest = new URL(bridge.headers.get("Location")!);
  expect(dest.origin).toBe("http://127.0.0.1:43210");
  expect(
    slackReturn(new URL(`${c.redirect}?code=fixture&state=80.${state.split(".")[1]}`)).status,
  ).toBe(400);
  const request = vi.fn(async (u: Parameters<typeof fetch>[0]) =>
    Response.json(
      String(u).endsWith("access")
        ? { ok: true, app_id: "A123", scope: "im:history,chat:write", access_token: "xoxb-fake" }
        : { ok: true, bot_id: "B1", team_id: "T1" },
    ),
  );
  await expect(s.finish(new URLSearchParams("state=wrong&code=fake"), request)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  expect((await s.finish(dest.searchParams, request)).team).toBe("T1");
  await expect(s.finish(dest.searchParams, request)).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(3);
  expect(() =>
    s.begin({ ...c, redirect: "http://owner.example/slack/oauth/return" }, 43210),
  ).toThrow();
});
it("rejects bad scopes, wrong apps and expired Slack returns without emitting secrets", async () => {
  const s = new SlackInstall();
  const begin = () => {
    const params = new URL(
      s.begin(
        {
          client: "1.2",
          secret: "syntheticsecret",
          app: "xapp-1-A1-fixture",
          redirect: "https://owner.example/slack/oauth/return",
        },
        54321,
      ),
    ).searchParams;
    params.set("code", "fixture");
    return params;
  };
  for (const [app_id, scope] of [
    ["A1", "chat:write"],
    ["A2", "chat:write,im:history"],
  ]) {
    await expect(
      s.finish(begin(), async () =>
        Response.json({ ok: true, app_id, scope, access_token: "xoxb-private" }),
      ),
    ).rejects.toThrow("Slack installation failed");
  }
  const params = begin();
  const spy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 600001);
  try {
    await expect(s.finish(params, vi.fn())).rejects.toThrow("Invalid Slack return");
  } finally {
    spy.mockRestore();
  }
});
it("discovers repositories only within the chosen depth without following links or registering them", () => {
  const dir = temp();
  for (const path of ["Oak", ".hidden", "group/Site", "group/deeper/App", "node_modules/library"])
    mkdirSync(join(dir, path, ".git"), { recursive: true });
  symlinkSync(join(dir, "Oak"), join(dir, "alias"));
  expect(
    findProjects(dir)
      .map((p) => p.name)
      .sort(),
  ).toEqual(["Oak", "Site"]);
  expect(db.all("project")).toHaveLength(1);
});
it("suggests a verified subscription pair, respects read-only and cannot silently change a named worker", () => {
  const input = {
    project: "oak",
    updated: db.get("project", "oak")!.updated,
    prompt: "Build a navigation bar",
  };
  expect(() => suggest(db, input)).toThrow(/subscription/);
  health(db, "claude", "login verified");
  health(db, "codex", "login verified");
  expect(suggest(db, input)).toMatchObject({ agent: "claude", scope: "team" });
  expect(suggest(db, { ...input, prompt: "Review the navbar without editing" }).scope).toBe(
    "inspect",
  );
  health(db, "codex", "capacity");
  expect(() => suggest(db, { ...input, prompt: "Ask Codex to build a navbar" })).toThrow();
  expect(db.all("task")).toHaveLength(0);
});
it("applies extra approval without weakening write gates and rejects stale preferences", () => {
  const pref = { stamp: 0, updates: "essential", inspection: "approve" };
  preferences(db, pref);
  expect(makeTask(false).state).toBe("approval");
  expect(() => preferences(db, pref)).toThrow(/changed/);
  preferences(db, { ...pref, stamp: db.meta("preferences-at"), inspection: "direct" });
  expect(makeTask(false).state).toBe("queued");
  expect(makeTask().state).toBe("approval");
});
it("resumes one exact project task, clarifies ambiguous work and ignores stale threads", async () => {
  const t = makeTask(false);
  stop(db, t, "paused");
  await send("Keep working on the website");
  expect(db.get("task", t.id)?.state).toBe("queued");
  const second = makeTask();
  stop(db, second, "paused");
  await send("Keep working on Oak");
  expect(db.all("notice").at(-1)?.taskChoices).toHaveLength(2);
  expect(db.get("task", second.id)?.state).toBe("paused");
  await send("How’s everything going?");
  expect(db.all("notice").at(-2)?.text).toContain("Oak · 2 open");
  const active = db.get("task", t.id)!;
  move(db, active, "running");
  active.write = true;
  move(db, active, "review");
  db.put("meta", "ts:one", ref(active));
  await send("Actually, make it simpler", "one");
  expect(db.get("task", t.id)).toMatchObject({ revision: 2, state: "approval" });
  await send("Actually, make it simpler", "one");
  expect(db.all("notice").at(-1)?.text).toMatch(/changed/);
  await send("What should I do next?");
  expect(db.all("notice").at(-1)?.text).toMatch(/Check permissions/);
});
it("compares real patches, restores into another tree, and pins change requests to one result", async () => {
  const dir = temp();
  git(dir, "init", "-b", "main");
  writeFileSync(join(dir, "index.html"), "initial\n");
  git(dir, "add", ".");
  git(dir, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "base");
  const p = { ...register("Oak", dir), writes: true };
  db.put("project", "oak", p);
  const t = makeTask();
  move(db, t, "queued");
  move(db, t, "running");
  isolate(p, t);
  t.session = "fixture";
  t.files = ["index.html"];
  for (const [i, text] of ["one", "two"].entries()) {
    writeFileSync(join(t.dir, "index.html"), `${text}\n`);
    t.revision = i + 1;
    t.fingerprint = fingerprint(patch(t));
    t.evidence = [{ check: "Command · node --test", verdict: i ? "passed" : "failed" }];
    move(db, t, "review");
    checkpoint(db, t);
  }
  expect(compareVersions(db, t.id)).toContain("stronger verification");
  await send("Which version was better?");
  expect(db.all("notice").at(-1)?.text).toContain("stronger verification");
  const args = { key: key(t), updated: p.updated };
  expect(resultAction(db, { ...args, action: "compare" })).toMatchObject({
    versions: [
      { patch: expect.stringContaining("+one") },
      { patch: expect.stringContaining("+two") },
    ],
  });
  expect(resultAction(db, { ...args, action: "undo" })).toMatch(/Restored/);
  expect(readFileSync(join(db.all("task")[1].dir, "index.html"), "utf8")).toBe("one\n");
  expect(readFileSync(join(dir, "index.html"), "utf8")).toBe("initial\n");
  resultAction(db, { ...args, action: "changes", text: "Make the headline shorter" });
  expect(db.get("task", t.id)).toMatchObject({
    revision: 3,
    state: "approval",
    session: "fixture",
  });
  expect(() => resultAction(db, { ...args, action: "accept" })).toThrow(/changed/);
});
it("rejects local acceptance without evidence, refreshes viewed Home and shows completed work", async () => {
  const t = makeTask();
  move(db, t, "queued");
  move(db, t, "running");
  move(db, t, "review");
  const input = { action: "accept", key: key(t), updated: db.get("project", "oak")!.updated };
  expect(() => resultAction(db, input)).toThrow(/outstanding/);
  t.evidence = [{ check: "Command · test", verdict: "passed" }];
  move(db, t, "review");
  resultAction(db, { ...input, key: key(t) });
  expect(JSON.stringify(homeBlocks(db))).toContain("Completed");
  const publish = vi.fn();
  const app = { client: { views: { publish } } } as unknown as App;
  db.put("meta", "owner", { user: "U1", team: "T1", channel: "D1" });
  const now = Date.now();
  db.put("meta", "viewed-home", { until: now + 60000, next: 0, seq: 0, page: 0 });
  await refreshHome(db, app, now);
  await refreshHome(db, app, now + 15000);
  expect(publish).toHaveBeenCalledTimes(1);
});
it("announces reconnect once only after a waiting message is acknowledged", () => {
  db.put("meta", "owner", { user: "U1", team: "T1", channel: "D1" });
  routeMac(db, { text: "mac status", received: Date.now() - 60000, id: uid() }, true);
  const request = { owner: "T1:U1:D1", ack: [], replies: [] };
  const sent = exchange(db, request, true);
  const ack = { ...request, ack: [sent.commands[0].id] };
  const count = () => db.all("notice").filter((n) => n.text.includes("back online")).length;
  expect(count()).toBe(0);
  exchange(db, ack, true);
  exchange(db, ack, true);
  expect(count()).toBe(1);
});
