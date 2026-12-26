import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { health } from "./auth.js";
import { checkpoint } from "./checkpoints.js";
import { discover, enroll } from "./discovery.js";
import { make, rankAgents } from "./flows.js";
import { bindGitHub, github } from "./github.js";
import { cards, compose, submit } from "./home.js";
import { handle } from "./router.js";
import { releaseFor } from "./shipping.js";
import { move } from "./state.js";
import { ref, Store, uid } from "./store.js";
import { fingerprint, git, isolate, patch, register } from "./workspace.js";

let db: Store;
const temp = () => mkdtempSync(join(tmpdir(), "desk-"));
const owner = { user: "U", team: "T", channel: "D" };
const msg = (text: string) => ({ text, id: uid(), received: Date.now() });
const send = (text: string) => handle(db, msg(text), true);
const last = () => db.all("notice").at(-1)!;
const blocks = () => JSON.stringify(cards(db, last()));
function fixture() {
  const path = temp();
  git(path, "init", "-b", "main");
  writeFileSync(join(path, "index.html"), "old\n");
  writeFileSync(
    join(path, "package.json"),
    JSON.stringify({
      dependencies: { vite: "x" },
      scripts: { test: "touch should-never-run", dev: "vite --port 7777" },
    }),
  );
  git(path, "remote", "add", "origin", "https://github.com/test/site.git");
  git(path, "add", ".");
  commit(path);
  return { path, name: "Site" };
}
function commit(path: string) {
  git(
    path,
    "-c",
    "user.name=Relay",
    "-c",
    "user.email=test@example.org",
    "commit",
    "--allow-empty",
    "-m",
    "test",
  );
}
function change() {
  const p = register("Site", fixture().path);
  p.writes = true;
  db.put("project", p.id, p);
  const t = make(db, p, { text: "Adjust heading", criteria: [] }, "codex", true);
  isolate(p, t);
  t.files = ["index.html"];
  writeFileSync(join(t.dir, "index.html"), "new\n");
  t.fingerprint = fingerprint(patch(t));
  t.evidence = [{ check: "Command · test", verdict: "passed" }];
  move(db, t, "queued");
  move(db, t, "running");
  move(db, t, "review");
  checkpoint(db, t);
  return t;
}
beforeEach(() => {
  db = new Store(temp());
  db.put("meta", "owner", owner);
  vi.stubEnv("RELAY_CODEX_MODE", "subscription");
  vi.stubEnv("RELAY_CLAUDE_MODE", "subscription");
  vi.stubEnv("RELAY_GITHUB_TOKEN", "fixture");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw Error("Unexpected external access");
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  db.db.close();
});
it("reviews a committed project without executing scripts and rejects stale enrollment", () => {
  const input = fixture();
  const d = discover(input);
  expect(d).toMatchObject({
    framework: "Vite",
    tests: "npm test",
    port: 7777,
    server: "npm run dev",
    repo: "test/site",
  });
  expect(db.all("project")).toHaveLength(0);
  const config = { ...d, expect: "Ready", port: "7777", github: d.repo, visual: "on" };
  commit(input.path);
  expect(() => enroll(db, config)).toThrow(/changed/);
  enroll(db, { ...config, head: discover(input).head });
  expect(db.get("project", "site")).toMatchObject({
    writes: false,
    execution: { visual: true, tests: ["npm test"], browser: { port: 7777 } },
  });
  expect(db.meta("github:site")).toMatchObject({ publish: false });
  expect(existsSync(join(input.path, "should-never-run"))).toBe(false);
});
it("clarifies project aliases, keeps new notes private and cancels sharing after edits", async () => {
  for (const name of ["Lab site", "Lab shop"]) {
    const p = register(name, db.root, true);
    db.put("project", p.id, p);
  }
  await send("Let's work on my Lab");
  expect(last().projects).toHaveLength(2);
  await send("Remember that we prefer green");
  expect(db.all("memory")).toHaveLength(0);
  await send("Let's work on my Lab site");
  expect(blocks()).toContain("Saved notes");
  await send("Fix the heading");
  expect(last().taskDraft).toMatchObject({ project: "lab-site", prompt: "Fix the heading" });
  expect(db.all("task")).toHaveLength(0);
  expect(blocks()).toContain("Review task");
  await send("Remember that we prefer green");
  const n = db.all("memory")[0];
  expect(n.scope).toBe("lab-site");
  await send(`memory share ${n.id} codex`);
  const confirm = last().text.match(/memory confirm [\da-f]{12}/)![0];
  await send(`memory edit ${n.id} | Prefer cream`);
  await send(confirm);
  expect(db.get("memory", n.id)).toMatchObject({ text: "Prefer cream", destinations: [] });
  expect(fetch).not.toHaveBeenCalled();
});
it("offers the other subscription, a plan and a reversible checkpoint without acting on a vague request", async () => {
  const t = change();
  await send("Have Claude double-check that");
  expect(last().ref).toEqual(ref(t));
  expect(db.all("task")).toHaveLength(1);
  await send("What should I focus on today?");
  expect(blocks()).toContain("Today’s plan");
  await send("Where were we yesterday?");
  expect(blocks()).toContain("Ready for review");
  await send("Actually, go with the first version");
  const code = last().restoreCode;
  expect(code).toBeTruthy();
  expect(db.all("task")).toHaveLength(1);
  await send(`restore copy ${code}`);
  await send(`restore copy ${code}`);
  expect(db.all("task")).toHaveLength(2);
  expect(readFileSync(join(db.all("task")[1].dir, "index.html"), "utf8")).toBe("new\n");
  expect(readFileSync(join(db.get("project", "site")!.path, "index.html"), "utf8")).toBe("old\n");
  expect(fetch).not.toHaveBeenCalled();
});
it("rechecks agent choices and never substitutes a paid agent", () => {
  const p = register("Site", db.root, true);
  p.writes = true;
  db.put("project", "site", p);
  health(db, "codex", "login verified", "4% left / 300 min");
  health(db, "claude", "connected");
  expect(rankAgents(db, "codex", "review")[0].agent).toBe("claude");
  const form = compose(db, owner, "task", "site");
  expect(JSON.stringify(form)).toContain("independent review");
  const values = { agent: "suggest", prompt: "Review site", project: "site", scope: "inspect" };
  vi.stubEnv("RELAY_CLAUDE_MODE", "api");
  health(db, "codex", "capacity", "0% left", 1800000000);
  expect(() => submit(db, "T", "U", form.private_metadata!, values)).toThrow();
  expect(db.all("task")).toHaveLength(0);
  vi.stubEnv("RELAY_CLAUDE_MODE", "subscription");
  submit(db, "T", "U", form.private_metadata!, values);
  expect(db.all("task")[0]).toMatchObject({ agent: "claude", mode: "subscription" });
});
it("binds deployment to the exact merged tree, requires separate rollback and verifies remote status", async () => {
  const t = change();
  move(db, t, "accepted");
  bindGitHub(db, "site", "test/site", true, "staging", "preview.example.org");
  const head = "a".repeat(40),
    target = "b".repeat(40),
    tree = "c".repeat(40),
    prior = "d".repeat(40);
  db.put("meta", `release:${t.id}`, { pr: 3, repo: "test/site", state: "Draft PR", head, tree });
  let merged = false,
    changed = false,
    latest = { id: 7, sha: prior, environment: "staging" },
    url = "https://untrusted.example.org/";
  const posts: string[] = [];
  const transport = async (input: RequestInfo | URL, options?: RequestInit) => {
    const path = String(input).split("repos/test/site/")[1];
    if (path === "pulls/3")
      return Response.json({
        merged,
        head: { sha: head },
        base: { ref: "main" },
        merge_commit_sha: target,
      });
    if (path === "commits/main")
      return Response.json({ sha: target, commit: { tree: { sha: changed ? prior : tree } } });
    if (path.startsWith("deployments?sha")) return Response.json([{ ...latest, sha: head }]);
    if (path.startsWith("deployments?environment")) return Response.json([latest]);
    if (path.includes("/statuses?"))
      return Response.json([{ state: "success", environment_url: url }]);
    if (path === `deployments/${latest.id}`) return Response.json(latest);
    if (path === "deployments" && options?.method === "POST") {
      const body = JSON.parse(String(options.body));
      expect(body.auto_merge).toBe(false);
      posts.push(body.ref);
      latest = { ...latest, id: latest.id + 1, sha: body.ref };
      return Response.json(latest);
    }
    throw Error("Unexpected request");
  };
  const execute = (s: string) => github(db, msg(`github ${s}`), transport);
  const run = (s: string) => execute(`${s} ${t.id}`);
  const approve = async (action: string) => (await run(action)).match(/ship [a-f0-9]{12}$/)![0];
  await run("release");
  expect(releaseFor(db, t.id)?.url).toBeUndefined();
  url = "https://preview.example.org/site";
  await run("release");
  expect(releaseFor(db, t.id)?.url).toBe(url);
  merged = true;
  await run("release");
  const stale = await approve("deploy");
  changed = true;
  expect(await execute(stale)).toContain("differs");
  expect(posts).toEqual([]);
  changed = false;
  const code = await approve("deploy");
  expect(await execute(code)).toContain("requested");
  await execute(code);
  expect(posts).toEqual([target]);
  expect(releaseFor(db, t.id)?.state).toBe("Requested");
  expect(await run("release")).toContain("Shipped");
  const back = await approve("rollback");
  expect(posts).toEqual([target]);
  await execute(back);
  expect(posts).toEqual([target, prior]);
  expect(await run("release")).toContain("Rolled back");
  expect(await run("rollback")).toContain("Rollback needs");
  expect(posts).toHaveLength(2);
});
