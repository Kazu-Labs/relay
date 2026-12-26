import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { automaticChecks, move } from "./state.js";
import { redact, type Store, type Task, uid } from "./store.js";
import { fingerprint, isolate, patch, reviewedPatch, verify } from "./workspace.js";

export type Checkpoint = {
  id: string;
  task: string;
  base: string;
  hash: string;
  files: string[];
  at: number;
  revision?: number;
  checks?: { check: string; verdict: string }[];
};
function file(db: Store, id: string) {
  return join(db.root, "checkpoints", `${id}.patch`);
}
export function checkpoint(db: Store, t: Task) {
  if (!t.base || !t.write || !t.files.length) return;
  const data = reviewedPatch(t);
  const id = `K-${uid().slice(0, 12)}`;
  mkdirSync(join(db.root, "checkpoints"), { recursive: true, mode: 0o700 });
  writeFileSync(file(db, id), data, { flag: "wx", mode: 0o600 });
  db.put("checkpoint", id, {
    id,
    task: t.id,
    base: t.base,
    hash: fingerprint(data),
    files: t.files,
    at: Date.now(),
    revision: t.revision,
    checks: automaticChecks(t).map(({ check, verdict }) => ({ check, verdict })),
  });
  db.log("checkpoint", t.id, { id, revision: t.revision });
}
export function applyRevision(t: Task, data: string, hash: string, files: string[]) {
  if (!t.base || fingerprint(data) !== hash) throw Error("Revision fingerprint changed");
  execFileSync(
    "git",
    [
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "core.fsmonitor=false",
      "apply",
      "--whitespace=nowarn",
      "-",
    ],
    {
      input: data,
      cwd: t.dir,
      env: { HOME: process.env.HOME, PATH: process.env.PATH },
      timeout: 15000,
      stdio: ["pipe", "ignore", "pipe"],
    },
  );
  t.files = files;
  t.fingerprint = fingerprint(patch(t));
  if (t.fingerprint !== hash) throw Error("Snapshot differs from reviewed patch");
}
// Never reverse-apply onto a live directory. Restore to a fresh, independently reviewable branch.
export function restore(db: Store, id: string) {
  const c = db.get("checkpoint", id);
  if (!c || db.meta("halt") || db.meta("revoked"))
    throw Error("Unknown checkpoint or dispatch locked.");
  const source = db.get("task", c.task)!;
  const p = db.get("project", source.project)!;
  if (p.paused || !p.writes || source.base !== c.base) throw Error("Project or base changed.");
  const data = readFileSync(file(db, c.id), "utf8");
  if (fingerprint(data) !== c.hash) throw Error("Corrupt checkpoint.");
  const task = `R-${uid().slice(0, 8)}`;
  if (db.get("task", task)) throw Error("ID conflict");
  const t: Task = {
    id: task,
    project: p.id,
    agent: source.agent,
    dir: join(db.root, "work", task),
    state: "review",
    revision: 1,
    epoch: 0,
    brief: [`Restored ${c.id} of ${source.id}`],
    write: false,
    elapsed: 0,
    corrections: 0,
    created: Date.now(),
    updated: Date.now(),
    criteria: ["Verify restored revision independently"],
    files: [],
    evidence: [],
    report: "Local restoration. No agent ran and previous verification does not carry over.",
  };
  isolate(p, t, c.base);
  applyRevision(t, data, c.hash, c.files);
  t.evidence = verify(t);
  move(db, t, "review");
  db.log("restored", task, { checkpoint: c.id });
  return t;
}

export function compareVersions(db: Store, id: string) {
  const versions = db.all("checkpoint").filter((c) => c.task === id);
  if (versions.length < 2) return "Two saved versions are needed for a comparison.";
  const [a, b] = versions.slice(-2);
  const checks = (v: Checkpoint) =>
    v.checks?.filter((e) => /^(Command ·|Chromium |Simulated test)/.test(e.check)) ?? [];
  const summary = (v: Checkpoint) =>
    `Version ${versions.indexOf(v) + 1} · ${v.id} · ${v.files.length} files · ${checks(v).length ? `${checks(v).filter((e) => e.verdict === "passed").length} of ${checks(v).length} checks passed` : "no recorded test results"}\n${v.files.slice(0, 8).join(", ").slice(0, 350)}`;
  const clean = (v: Checkpoint) =>
    checks(v).length > 0 && v.checks?.every((e) => e.verdict === "passed");
  const comparable =
    a.base === b.base &&
    checks(a).length === checks(b).length &&
    checks(a).every((e, i) => e.check === checks(b)[i].check);
  const best = comparable && clean(a) !== clean(b) ? (clean(a) ? a : b) : undefined;
  return [
    summary(a),
    summary(b),
    best
      ? `${best.id} has stronger verification on the same checks. Review the changes before choosing.`
      : "The evidence doesn’t identify a winner. Compare the changes against your goal.",
    "Restore creates a separate copy. Your original checkout stays unchanged.",
  ].join("\n");
}

export function comparisonPatches(db: Store, t: Task) {
  const list = db
    .all("checkpoint")
    .filter((c) => c.task === t.id)
    .slice(-2);
  if (list.length !== 2 || list[1].hash !== t.fingerprint)
    throw Error("No matching pair of saved revisions.");
  return list.map((c) => {
    const data = readFileSync(file(db, c.id), "utf8");
    if (c.base !== t.base || fingerprint(data) !== c.hash)
      throw Error("Checkpoint changed or corrupt.");
    return { label: c.id, patch: redact(data).slice(0, 64000), truncated: data.length > 64000 };
  });
}
