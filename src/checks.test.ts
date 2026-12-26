import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { readChecks, saveChecks, tryChecks } from "./checks.js";
import { handle } from "./router.js";
import { execution } from "./sandbox.js";
import { Store, uid } from "./store.js";
import { git, register } from "./workspace.js";

function fixture() {
  const repo = mkdtempSync(join(tmpdir(), "relay-check-repo-"));
  const db = new Store(mkdtempSync(join(tmpdir(), "relay-check-db-")));
  onTestFinished(() => {
    db.db.close();
    for (const dir of [repo, db.root]) rmSync(dir, { recursive: true, force: true });
  });
  git(repo, "init", "-b", "main");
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
  writeFileSync(join(repo, "index.html"), "<h1>Hello</h1>");
  git(repo, "add", ".");
  commit();
  const p = register("Pine", repo);
  db.put("project", p.id, p);
  const draft = {
    ...readChecks(db, p.id),
    tests: ["grep Hello index.html"],
    server: "python3 -m http.server 8000 --bind 127.0.0.1",
    port: "8000",
    path: "/",
    click: "",
    expect: "Hello",
    visual: false,
  };
  return { db, repo, p, draft, commit };
}

it("requires a current, unlocked checkout and rejects empty or sensitive settings", async () => {
  const { db, draft, p, commit } = fixture();
  expect(() => saveChecks(db, { ...draft, tests: ["echo token=example"], expect: "" })).toThrow(
    /credentials/,
  );
  expect(() => saveChecks(db, { ...draft, tests: [], expect: "" })).toThrow(/Add a test/);
  await expect(
    tryChecks(db, { ...draft, tests: [], expect: "" }, new AbortController().signal),
  ).rejects.toThrow(/Enter a test/);
  expect(() => saveChecks(db, { ...draft, port: "80" })).toThrow(/port/);
  expect(() => saveChecks(db, { ...draft, path: "//example.com" })).toThrow(/local page/);
  await expect(tryChecks(db, draft, AbortSignal.abort())).rejects.toThrow(/stopped/);
  db.put("meta", "halt", true);
  expect(() => readChecks(db, p.id)).toThrow(/unlock/);
  db.put("meta", "halt", false);
  commit();
  expect(() => saveChecks(db, draft)).toThrow(/branch changed/);
  await expect(tryChecks(db, draft, new AbortController().signal)).rejects.toThrow(
    /branch changed/,
  );
  db.put("project", p.id, { ...p, paused: true });
  expect(() => readChecks(db, p.id)).toThrow(/Resume/);
});

it("preserves the existing runner and viewport and locks policy while tasks are open", async () => {
  const { db, p, draft } = fixture();
  p.execution = execution.parse({
    image: "private:local",
    browser: { server: draft.server, port: 8000, expect: "Old", width: 900 },
  });
  db.put("project", p.id, p);
  saveChecks(db, draft);
  expect(readChecks(db, p.id).policy).toMatchObject({
    image: "private:local",
    browser: { expect: "Hello", width: 900 },
    tests: draft.tests,
  });
  expect(() => saveChecks(db, draft)).toThrow(/changed/);
  await handle(db, { id: uid(), text: "Ask Codex to review Pine", received: Date.now() }, true);
  expect(() => saveChecks(db, { ...draft, ...readChecks(db, p.id) })).toThrow(/open project tasks/);
});

it.skipIf(process.env.RELAY_DOCKER_TEST !== "1")(
  "runs draft checks on disposable copies of the commit without changing tasks or the checkout",
  async () => {
    const { db, p, draft, repo } = fixture();
    const trees = () => git(repo, "worktree", "list", "--porcelain");
    const before = trees();
    writeFileSync(join(repo, "index.html"), "Local edits");
    const signal = new AbortController().signal;
    const attempt = tryChecks(
      db,
      {
        ...draft,
        tests: ["echo Edited > index.html", ...draft.tests, "exit 1", "echo '# tests 0'"],
      },
      signal,
    );
    await expect(tryChecks(db, draft, signal)).rejects.toThrow(/Another check/);
    const result = await attempt;
    expect(result.checks.map((x) => x.verdict)).toEqual([
      "passed",
      "passed",
      "failed",
      "unverified",
      "passed",
    ]);
    expect(result.passed).toBe(3);
    expect(result.checks.at(-1)?.check).toContain("Chromium");
    expect(JSON.stringify(result)).not.toContain(db.root);
    expect(db.get("project", p.id)).toEqual(p);
    expect(db.all("task")).toEqual([]);
    expect(readFileSync(join(repo, "index.html"), "utf8")).toBe("Local edits");
    expect(trees()).toBe(before);
    expect(readdirSync(db.root).filter((f) => f.startsWith("check-"))).toEqual([]);
  },
  180000,
);
