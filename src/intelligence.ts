import { budget, day } from "./auth.js";
import { type Journal, redact, type Task } from "./journal.js";

export function scorecard(db: Journal) {
  const tasks = db.all("task");
  return (["codex", "claude"] as const).map((agent) => {
    const list = tasks.filter((t) => t.agent === agent && t.executor === "sandbox");
    const results = list.filter((t) =>
      ["review", "accepted", "failed", "recovery", "canceled"].includes(t.state),
    );
    const completed = results.filter((t) => t.state === "review" || t.state === "accepted");
    const checks = completed
      .flatMap((t) => t.evidence)
      .filter((e) => e.verdict === "passed" || e.verdict === "failed");
    return {
      agent,
      tasks: list.length,
      completionRate: results.length ? completed.length / results.length : null,
      checkPassRate: checks.length
        ? checks.filter((e) => e.verdict === "passed").length / checks.length
        : null,
      completed: completed.length,
      closed: results.length,
      failed: results.filter((t) => ["failed", "recovery"].includes(t.state)).length,
      passed: checks.filter((e) => e.verdict === "passed").length,
      checks: checks.length,
      seconds: completed.length
        ? Math.round(completed.reduce((n, t) => n + t.elapsed, 0) / 1000 / completed.length)
        : null,
    };
  });
}
export function metrics(db: Journal) {
  return scorecard(db)
    .map(
      (r) =>
        `${r.agent} · ${r.tasks} tasks · ${r.completed}/${r.closed} terminal or review outcomes ready · ${r.failed} failed or uncertain · ${r.passed}/${r.checks} checks passed · mean completed duration ${r.seconds === null ? "unknown" : `${r.seconds}s`}`,
    )
    .join("\n");
}
export function advice(db: Journal, open: Task[], now: number) {
  const yesterday = new Date(Date.parse(day(now)) - 86400000).toISOString().slice(0, 10);
  const stats = budget(db, yesterday);
  const highest =
    open.find((t) => t.state === "recovery") ??
    open.find((t) => t.evidence.some((e) => e.verdict === "failed")) ??
    open[0];
  const action =
    highest?.state === "recovery"
      ? "Inspect uncertain execution before retrying"
      : highest?.evidence.some((e) => e.verdict === "failed")
        ? "Resolve failed checks before accepting"
        : highest?.state === "approval"
          ? "Check requested permissions"
          : highest?.state === "input"
            ? "Answer the blocking question"
            : highest?.state === "capacity"
              ? "Check the subscription limit"
              : "Review the evidence";
  const plans = ["codex", "claude"].map((a) => {
    const state = db.meta<{ state: string; at: number }>(`health-${a}-subscription`);
    return `${a} · ${state ? `${state.state} as of ${new Date(state.at).toISOString()}` : "unchecked"}`;
  });
  return [
    highest ? `Recommended · ${action} · ${highest.project} ${highest.id}` : "",
    `Yesterday API · ${stats.unknown || stats.reserved ? "incomplete receipts" : `~$${stats.spent.toFixed(5)}`}`,
    ...plans,
  ]
    .filter(Boolean)
    .join("\n");
}
export function disclosures(db: Journal) {
  return db.db
    .prepare("SELECT at,subject,data FROM events WHERE kind='context' ORDER BY seq DESC LIMIT 25")
    .all()
    .map((row) => {
      const { provider, project, notes } = JSON.parse(String(row.data));
      return { at: Number(row.at), subject: redact(String(row.subject)), provider, project, notes };
    });
}
export function privacy(db: Journal) {
  return [
    "Prepared context · may include owner prompt and earlier session history. Project tasks can read filtered source, rules and shell output. These records describe preparation, not confirmed delivery.",
    ...disclosures(db).map(
      (r) =>
        `${r.subject} · ${r.provider} · ${r.project || "chat"} · notes ${r.notes.join(", ") || "none"}`,
    ),
  ].join("\n");
}
