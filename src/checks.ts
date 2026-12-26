import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { execution, imageId, independentChecks, runnerImage } from "./sandbox.js";
import { redact, type Store, uid } from "./store.js";
import { git, projectCommit, Stage } from "./workspace.js";

const config = z.object({
  id: z.string(),
  updated: z.coerce.number().int(),
  head: z.string(),
  tests: z.array(z.string().max(2048)).max(8),
  server: z.string().max(2048),
  port: z.string(),
  path: z.string().max(512),
  click: z.string().max(400),
  expect: z.string().max(240),
  visual: z.boolean(),
});
function project(db: Store, id: string) {
  const p = db.get("project", id);
  if (!p || p.paused || db.meta("halt") || db.meta("revoked"))
    throw Error("Resume the project and unlock Relay first.");
  return p;
}
function clean(v: unknown) {
  const s = JSON.stringify(v);
  if (redact(s) !== s || s.includes("[redacted]"))
    throw Error("Remove credentials from check settings before continuing.");
}
export function readChecks(db: Store, input: unknown) {
  const p = project(db, z.string().parse(input));
  const policy = execution.parse(p.execution ?? {});
  clean(policy);
  return {
    id: p.id,
    name: p.name,
    branch: p.branch,
    head: projectCommit(p),
    updated: p.updated,
    policy,
  };
}
function selected(db: Store, input: unknown) {
  const v = config.parse(input);
  clean(v);
  const p = project(db, v.id);
  if (v.updated !== p.updated || projectCommit(p) !== v.head)
    throw Error("The project or branch changed. Reopen Checks.");
  if (v.expect.trim()) {
    if (!v.server.trim()) throw Error("Enter a start command or clear the expected browser text.");
    if (!/^\d+$/.test(v.port) || Number(v.port) < 1024 || Number(v.port) > 65535)
      throw Error("Enter a browser port from 1024 to 65535.");
    if (v.path && !/^\/(?![/\\])/.test(v.path))
      throw Error("Use a local page path starting with /.");
  }
  const policy = execution.parse({
    image: p.execution?.image,
    tests: v.tests.filter((s) => s.trim()),
    browser: v.expect.trim()
      ? {
          ...p.execution?.browser,
          server: v.server,
          port: v.port,
          path: v.path || "/",
          click: v.click.trim() || undefined,
          expect: v.expect,
        }
      : undefined,
    visual: v.visual,
  });
  return { p, head: v.head, policy };
}
export function saveChecks(db: Store, input: unknown) {
  return db.tx(() => {
    const { p, policy } = selected(db, input);
    if (
      db.all("task").some((t) => t.project === p.id && !["accepted", "canceled"].includes(t.state))
    )
      throw Error("Finish or cancel open project tasks before changing their checks.");
    if (!policy.tests.length && !policy.browser)
      throw Error("Add a test command or visible browser text before saving.");
    db.put("project", p.id, {
      ...p,
      execution: policy,
      updated: Math.max(Date.now(), p.updated + 1),
    });
    db.log("checks-saved", p.id, { tests: policy.tests.length, browser: !!policy.browser });
    return "Checks saved for future tasks.";
  });
}

const checking = new WeakSet<Store>();
export async function tryChecks(db: Store, input: unknown, signal: AbortSignal) {
  const { p, policy, head } = selected(db, input);
  if (!policy.tests.length && !policy.browser)
    throw Error("Enter a test command or visible browser text to run a check.");
  if (checking.has(db)) throw Error("Another check is running. Wait for it to finish.");
  const epoch = db.meta("halt-epoch");
  const stop = new AbortController();
  const combined = AbortSignal.any([
    signal,
    stop.signal,
    AbortSignal.timeout(Math.min(600, p.seconds) * 1000),
  ]);
  const stale = () =>
    db.meta("halt-epoch") !== epoch ||
    db.meta("halt") ||
    db.meta("revoked") ||
    db.get("project", p.id)?.updated !== p.updated;
  const watch = setInterval(() => {
    if (stale()) stop.abort();
  }, 500);
  const run = uid();
  checking.add(db);
  try {
    db.log("checks-start", p.id, { run, head });
    const lookup = async (name: string) =>
      imageId(name).catch(() => {
        throw Error(
          `Start Docker and check that ${name} is installed. Use the Mac setup wizard to build Relay’s runner.`,
        );
      });
    combined.throwIfAborted();
    const image = await lookup(policy.image);
    const browserImage =
      policy.browser && policy.image !== runnerImage ? await lookup(runnerImage) : image;
    combined.throwIfAborted();
    if (stale()) throw Error("Project changed. Reopen Checks.");
    const scratch = mkdtempSync(join(db.root, "check-"));
    const dir = join(scratch, "source");
    let added = false;
    try {
      git(p.path, "worktree", "add", "--detach", dir, head);
      added = true;
      const stage = new Stage({ dir, files: [], write: false });
      const checks = await independentChecks(
        { scratch },
        policy,
        image,
        browserImage,
        () => stage.copy(),
        combined,
      );
      combined.throwIfAborted();
      if (stale() || projectCommit(p) !== head)
        throw Error("Project changed during the run. Reopen Checks and run again.");
      const passed = checks.filter((x) => x.verdict === "passed").length;
      db.log("checks-finish", p.id, { run, head, passed, total: checks.length });
      return {
        head,
        saved:
          JSON.stringify(execution.parse({ ...policy, visual: !!policy.visual })) ===
          JSON.stringify(execution.parse({ ...p.execution, visual: !!p.execution?.visual })),
        passed,
        checks: checks.map(({ check, verdict, detail }) => ({ check, verdict, detail })),
      };
    } finally {
      try {
        if (added) git(p.path, "worktree", "remove", "--force", dir);
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    }
  } catch (e) {
    db.log("checks-stopped", p.id, { run });
    if (combined.aborted) throw Error("Checks stopped. Review the time limit and project status.");
    throw e;
  } finally {
    clearInterval(watch);
    checking.delete(db);
  }
}
