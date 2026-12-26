import { mode } from "./auth.js";
import {
  key,
  type Ref,
  ref,
  type State,
  type Journal as Store,
  type Task,
  uid,
} from "./journal.js";

const allowed: Record<State, State[]> = {
  approval: ["queued", "paused", "canceled"],
  queued: ["running", "paused", "canceled", "failed"],
  running: ["input", "review", "stopping", "failed", "capacity", "recovery"],
  stopping: ["paused", "canceled", "recovery"],
  paused: ["queued", "approval", "input", "review", "capacity", "recovery", "failed", "canceled"],
  capacity: ["queued", "approval", "paused", "canceled"],
  recovery: ["canceled", "paused", "queued", "approval"],
  failed: ["canceled", "queued", "approval", "paused"],
  review: ["accepted", "paused", "queued", "approval", "canceled", "review"],
  input: ["paused", "queued", "approval", "canceled"],
  accepted: [],
  canceled: [],
};
export function current(db: Store, r: Ref) {
  const t = db.get("task", r.id);
  return t && key(ref(t)) === key(r) ? t : undefined;
}
export function move(db: Store, t: Task, state: State) {
  if (t.epoch && !allowed[t.state].includes(state))
    throw Error(`Cannot move ${t.state} to ${state}`);
  const prior = db.get("task", t.id) ?? t;
  const d = db.get("decision", key(prior));
  if (d) {
    d.closed = Date.now();
    db.put("decision", key(prior), d);
  }
  const prev = t.command && db.get("command", t.command);
  if (prev && prev.status === "pending" && state !== "running")
    db.put("command", prev.id, { ...prev, status: "void" });
  t.epoch++;
  t.state = state;
  t.updated = Date.now();
  if (state === "queued") {
    const id = uid();
    t.command = id;
    db.put("command", id, {
      id,
      task: t.id,
      revision: t.revision,
      session: t.session,
      status: "pending",
    });
  }
  const options =
    state === "review"
      ? [
          "accept",
          "details",
          "changes",
          ...(process.env.RELAY_SLACK_SCREENSHOTS === "1" && t.evidence.some((e) => e.artifact)
            ? ["screenshot"]
            : []),
        ]
      : state === "approval"
        ? ["approve", "reject"]
        : state === "input"
          ? ["details", "changes"]
          : state === "capacity"
            ? ["resume", "pause"]
            : null;
  if (options)
    db.put("decision", key(t), {
      ...ref(t),
      project: t.project,
      session: t.session,
      options,
      expires: t.updated + 86400000,
    });
  db.put("task", t.id, t);
  db.log("task", t.id, {
    state,
    revision: t.revision,
    epoch: t.epoch,
    command: t.command,
    session: t.session,
    turn: t.turn,
  });
}
export function queue(db: Store, t: Task) {
  if (t.mode && mode(t.agent) !== t.mode)
    throw Error("Billing mode changed. Restore original mode.");
  t.mode = mode(t.agent);
  const extra = db.meta("approve-inspection") && !t.automation && !t.reviewOf;
  move(db, t, extra || t.write || t.mode === "api" ? "approval" : "queued");
}
export function stop(db: Store, t: Task, target: "paused" | "canceled") {
  if (t.state === "running") {
    t.before = "running";
    t.stop = target;
    move(db, t, "stopping");
  } else if (
    t.state !== "stopping" &&
    t.state !== target &&
    !["accepted", "canceled"].includes(t.state)
  ) {
    t.before = t.state;
    move(db, t, target);
  }
}
export const label = (t: Task) => `${t.project} · ${t.id} r${t.revision} · ${t.agent}`;
export function describe(t: Task) {
  return (
    label(t) +
    " · " +
    (t.state === "approval"
      ? "Approve " +
        (t.write ? "offline shell + isolated file writes" : "offline shell, read-only source") +
        (t.reviewer
          ? ` and share the brief and resulting filtered project files with ${t.reviewer} for an independent read-only subscription review unless a check fails`
          : "") +
        " (" +
        t.mode +
        ") with “approve " +
        key(t) +
        "” or reject."
      : t.state === "stopping"
        ? "stop requested"
        : t.state) +
    "\n" +
    (t.state === "approval" ? t.brief.at(-1)?.slice(0, 2200) : t.brief.at(-1)?.slice(0, 190))
  );
}
export const evidence = (t: Task) =>
  t.evidence.map((e, i) => `${i + 1}. ${e.verdict} — ${e.check.slice(0, 120)}`).join("\n");
export function details(t: Task) {
  return [
    describe(t),
    t.question,
    t.report,
    t.files.join(", "),
    evidence(t),
    ...t.evidence.filter((e) => e.detail).map((e) => e.detail?.slice(-400)),
    t.mode === "subscription"
      ? "Subscription worker · no API fallback"
      : t.cost != null
        ? `Estimated worker cost $${t.cost.toFixed(4)}`
        : "Worker cost unavailable",
    `${Math.round(t.elapsed / 1000)}s elapsed`,
  ]
    .filter(Boolean)
    .join("\n");
}

export const automaticChecks = (t: Task) =>
  t.evidence.filter((e, i) => e.verdict !== "unverified" || t.criteria[i] !== e.check);
