import { lstatSync, opendirSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join, parse } from "node:path";
import { z } from "zod";
import { compareVersions, comparisonPatches, restore } from "./checkpoints.js";
import { readOnly } from "./chief.js";
import { checksPassed, rankAgents, reviewed } from "./flows.js";
import { describe, move, queue } from "./state.js";
import { key, redact, ref, type Store, type Task } from "./store.js";
import { reviewedPatch } from "./workspace.js";

export function findProjects(input: unknown) {
  const path = z.string().min(1).max(2048).parse(input);
  if (!isAbsolute(path) || lstatSync(path).isSymbolicLink())
    throw Error("Choose a local parent folder.");
  const root = realpathSync(path);
  if (root === parse(root).root) throw Error("Select a smaller folder.");
  const found: { name: string; path: string }[] = [];
  let budget = 1500;
  function visit(folder: string, depth: number) {
    if (budget-- <= 0 || found.length >= 30) return;
    const marker = lstatSync(join(folder, ".git"), { throwIfNoEntry: false });
    if (marker?.isDirectory() || marker?.isFile()) {
      found.push({ name: basename(folder), path: folder });
      return;
    }
    if (!depth) return;
    const dir = opendirSync(folder);
    try {
      while (budget-- > 0 && found.length < 30) {
        const e = dir.readSync();
        if (!e) break;
        if (
          !e.isDirectory() ||
          e.name.startsWith(".") ||
          ["Library", "node_modules", "vendor", "dist", "build"].includes(e.name)
        )
          continue;
        try {
          visit(join(folder, e.name), depth - 1);
        } catch {
          /* inaccessible child */
        }
      }
    } finally {
      dir.closeSync();
    }
  }
  visit(root, 2);
  return found;
}

export function suggest(db: Store, input: unknown) {
  const { project, prompt, updated } = z
    .object({
      project: z.string(),
      prompt: z.string().trim().min(1).max(1000),
      updated: z.coerce.number(),
    })
    .parse(input);
  const p = db.get("project", project);
  if (!p || p.paused || p.updated !== updated || db.meta("halt"))
    throw Error("Project changed. Reopen the draft.");
  const agents = rankAgents(db, p.agent, prompt).filter((a) => a.ready);
  const requested = /\b(?:ask|have|use) (codex|claude)\b/i.exec(prompt)?.[1]?.toLowerCase();
  const first = requested ? agents.find((a) => a.agent === requested) : agents[0];
  if (!first) throw Error("Check subscription logins or wait for capacity. No eligible agent.");
  const write =
    p.writes &&
    !readOnly(prompt) &&
    /\b(make|fix|write|implement|build|add|create|change|improve|simplify|redesign|update|remove|refactor)\b/i.test(
      prompt,
    );
  return {
    agent: first.agent,
    scope: !write ? "inspect" : agents.length > 1 ? "team" : "write",
    reason:
      "Based on recent login checks, task wording, project preference and workload. No API fallback.",
  };
}

export function preferences(db: Store, input: unknown) {
  const prefs = z
    .object({
      updates: z.enum(["all", "summary", "essential"]),
      inspection: z.enum(["approve", "direct"]),
      stamp: z.coerce.number().int(),
    })
    .parse(input);
  return db.tx(() => {
    if (prefs.stamp !== (db.meta("preferences-at") ?? 0))
      throw Error("Preferences changed. Refresh first.");
    db.put("meta", "preferences-at", Math.max(Date.now(), prefs.stamp + 1));
    db.put("meta", "updates", prefs.updates);
    db.put("meta", "approve-inspection", prefs.inspection === "approve");
    db.log("preferences", "profile", { updates: prefs.updates, inspection: prefs.inspection });
    return "Preferences saved for future tasks and updates.";
  });
}

// verify() prepends the owner's criteria. They require human judgment and are
// never counted as automated passes, even when all configured checks pass.
export function reviewReady(db: Store, t: Task) {
  const checked = (task: Task) =>
    checksPassed(task) &&
    task.evidence.every(
      (e, i) =>
        e.verdict === "passed" || (e.verdict === "unverified" && task.criteria[i] === e.check),
    );
  if (!reviewed(db, t)) return false;
  if (t.reviewer && !checked(db.get("task", t.reviewedBy!)!)) return false;
  return !t.write || checked(t);
}

export function resultAction(db: Store, input: unknown) {
  const v = z
    .object({
      key: z.string(),
      action: z.enum(["accept", "changes", "compare", "undo", "patch"]),
      updated: z.coerce.number(),
      text: z.string().trim().max(1000).optional(),
    })
    .parse(input);
  return db.tx(() => {
    const t = db.get("task", v.key.split(":")[0]);
    const p = t && db.get("project", t.project);
    if (
      !t ||
      !p ||
      p.updated !== v.updated ||
      key(t) !== v.key ||
      db.meta("halt") ||
      db.meta("revoked") ||
      p.paused ||
      !["review", "accepted"].includes(t.state)
    )
      throw Error("Result changed or locked. Reopen the task.");
    if (v.action === "patch") {
      const patch = reviewedPatch(t);
      return {
        summary: "Current changes · local copy",
        versions: [
          { label: t.id, patch: redact(patch).slice(0, 64000), truncated: patch.length > 64000 },
        ],
      };
    }
    if (v.action === "compare")
      return { summary: compareVersions(db, t.id), versions: comparisonPatches(db, t) };
    if (v.action === "undo") {
      const versions = db.all("checkpoint").filter((c) => c.task === t.id);
      const prior = versions.at(-2);
      if (!prior || versions.at(-1)?.hash !== t.fingerprint)
        throw Error("No matching previous checkpoint.");
      const copy = restore(db, prior.id);
      return `Restored ${prior.id} in ${copy.id}. Inspect the new copy in Tasks. Your checkout is untouched.`;
    }
    const d = db.get("decision", v.key);
    if (
      !d ||
      d.closed ||
      d.expires <= Date.now() ||
      d.session !== t.session ||
      !d.options.includes(v.action) ||
      t.state !== "review" ||
      t.reviewOf ||
      (v.action === "accept" && !reviewed(db, t))
    )
      throw Error("Open a current, fully reviewed result.");
    if (t.write && t.files.length) reviewedPatch(t);
    if (v.action === "accept") {
      if (!reviewReady(db, t)) throw Error("Review outstanding checks in Slack first.");
      move(db, t, "accepted");
      db.notify(`Accepted ${t.id} on the dashboard. No merge or deployment.`, {
        ref: ref(t),
        releaseTask: t.write && t.files.length ? t.id : undefined,
      });
      return "Accepted locally. No merge or deployment.";
    }
    if (
      (t.reviewedBy &&
        ["running", "queued", "stopping"].includes(db.get("task", t.reviewedBy)?.state ?? "")) ||
      !v.text ||
      redact(v.text) !== v.text ||
      v.text.includes("[redacted]") ||
      !t.write ||
      !p.writes ||
      !t.session ||
      t.automation ||
      t.mode !== "subscription" ||
      readOnly(v.text)
    )
      throw Error("Describe a scoped change without secrets for a writable subscription session.");
    t.reviewedBy = undefined;
    t.brief.push(v.text);
    t.criteria.push(v.text);
    t.revision++;
    t.evidence = [];
    t.report = undefined;
    t.question = undefined;
    queue(db, t);
    db.notify(describe(t), { ref: ref(t) });
    return "Changes requested. Approve the new revision in Slack.";
  });
}
