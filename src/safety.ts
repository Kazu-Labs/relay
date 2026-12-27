import { type Journal, type Message, type Task, uid } from "./journal.js";
import { stop } from "./state.js";

export const haltCommand = /^(?:emergency stop|stop all|pause all)$/i;
// Called inside the same transaction as receipt of an owner control.
export function halt(db: Journal, epoch = uid()) {
  if (db.meta("halt")) return;
  db.put("meta", "halt", epoch);
  db.put("meta", "halt-epoch", epoch);
  db.put("meta", "halt-time", Date.now());
  for (const s of db.all("schedule"))
    if (s.enabled) db.put("schedule", s.id, { ...s, enabled: false });
  for (const task of db.all("task")) {
    if (["running", "queued", "approval"].includes(task.state)) stop(db, task, "paused");
  }
  for (const t of db.all("turn")) {
    if (t.state === "queued") db.put("turn", t.id, { ...t, state: "blocked" });
  }
  for (const m of db.all("mail"))
    if (m.state === "pending") db.put("mail", m.id, { ...m, state: "canceled" });
  for (const m of db.all("inbox"))
    if (!db.meta(`done:${m.id}`)) db.put("meta", `done:${m.id}`, true);
  db.db
    .prepare(
      "DELETE FROM records WHERE kind='meta' AND (id LIKE 'intent:%' OR id LIKE 'transfer:%' OR id LIKE 'handoff:%' OR id LIKE 'grant:%' OR id LIKE 'publish:%' OR id LIKE 'voice:%')",
    )
    .run();
  db.log("emergency-stop", "system", { epoch });
  db.notify(
    "Emergency stop recorded. Queued work is held. Active stops requested. Already sent requests may still complete or incur charges. Inspect results before retrying.",
  );
}
export function unlock(db: Journal) {
  if (db.meta("revoked") || !db.meta("halt")) return false;
  if (
    db.all("task").some((t) => ["running", "stopping"].includes(t.state)) ||
    db.all("turn").some((t) => t.state === "running")
  )
    return false;
  db.put("meta", "halt", null);
  db.log("unlock", "system");
  db.notify(
    "Ready for new requests. Resume each paused task or retry each blocked conversation explicitly.",
  );
  return true;
}
export function safetyControl(db: Journal, m: Message, cloud = false) {
  const text = m.text.trim();
  if (!m.ref && haltCommand.test(text)) {
    if (db.meta("halt")) db.notify("Emergency stop is already active.");
    else halt(db);
    return true;
  }
  if (!db.meta("halt")) return false;
  if (cloud && !m.thread && /^unlock cloud$/i.test(text)) {
    if (!unlock(db)) db.notify("Wait for active requests to stop before unlocking.");
  } else
    db.notify(
      cloud
        ? "Dispatch is locked. Send “unlock cloud” when ready. Unlock the Mac separately with relay unlock."
        : "Dispatch is locked. Inspect work and run relay unlock locally.",
    );
  return true;
}
export function permissions(db: Journal, id: string, writes: boolean) {
  const project = db.get("project", id);
  if (!project) throw Error("Unknown project");
  if (
    db
      .all("task")
      .some(
        (t: Task) =>
          t.project === id && ["running", "queued", "stopping", "approval"].includes(t.state),
      )
  )
    throw Error("Pause active project work before changing permissions.");
  project.writes = writes;
  project.updated = Date.now();
  db.put("project", id, project);
  db.log("permissions", id, { writes });
}
