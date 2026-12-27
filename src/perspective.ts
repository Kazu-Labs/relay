import { day } from "./auth.js";
import { type Journal, key, redact, type Task, uid } from "./journal.js";

export function adviceFor(t: Task) {
  if (t.state === "recovery")
    return "Delivery is uncertain. Inspect the worktree before retrying to avoid repeating work.";
  if (t.state === "input")
    return "The agent is blocked. Reply in this report’s thread to continue.";
  if (t.state === "capacity" && (t.outcome || t.reviewer || t.reviewOf || t.automation))
    return "Waiting for the selected subscription. Resume when capacity returns.";
  if (t.state === "capacity")
    return "The session is saved. Wait for capacity or review reassignment options.";
  if (t.state === "failed") return "Work stopped. Inspect the last check before retrying.";
  if (t.state === "approval") return "Check the scope and billing. Nothing runs until you approve.";
  if (t.state === "paused") return "Paused. Resume only when ready.";
  if (t.state === "review") {
    if (t.evidence.some((e) => e.verdict === "failed"))
      return "A check failed. Request a correction before accepting.";
    if (t.reviewOf) return "Check the independent report before deciding on the writer’s result.";
    return "Compare the result with your request. Acceptance leaves the checkout unchanged.";
  }
  return "No decision needed.";
}

export function signals(db: Journal, now = Date.now()) {
  const all = db.all("task").sort((a, b) => a.updated - b.updated);
  const recent = new Map<string, Task>();
  const paused = new Set(
    db
      .all("project")
      .filter((p) => p.paused)
      .map((p) => p.id),
  );
  const list: { id: string; message: string; task?: string }[] = [];
  for (const t of all) {
    const prior = recent.get(t.project);
    if (t.state === "accepted" || t.state === "review") recent.set(t.project, t);
    if (["accepted", "canceled", "paused"].includes(t.state) || paused.has(t.project)) continue;
    const regression = t.evidence.find(
      (e) =>
        e.verdict === "failed" &&
        prior &&
        prior.updated < t.updated &&
        prior.evidence.some((prev) => prev.check === e.check && prev.verdict === "passed"),
    );
    const message = regression
      ? `Previously passing check failed · ${regression.check.slice(0, 100)}. Compare with ${prior?.id} before accepting.`
      : now - t.updated >= 3 * 86400000
        ? `No change in three days. ${adviceFor(t)}`
        : "";
    if (message)
      list.push({ id: key(t), task: t.id, message: `${t.project} · ${t.id} · ${message}` });
  }
  const today = day(now);
  for (const plan of db.all("outcome")) {
    if (
      plan.closed ||
      !plan.audit ||
      !plan.due ||
      plan.epoch !== db.meta("halt-epoch") ||
      paused.has(plan.project)
    )
      continue;
    const task = db.get("task", plan.implementation ?? plan.audit);
    if (!task || task.state === "canceled" || (plan.implementation && task.state === "accepted"))
      continue;
    const days = (Date.parse(plan.due) - Date.parse(today)) / 86400000;
    if (days > 1) continue;
    const label = days === 1 ? "tomorrow" : days === 0 ? "today" : "past due";
    list.push({
      id: `${plan.id}-${label}`,
      task: task.id,
      message: `${plan.project} · ${plan.id} · target ${plan.due} (${label}). ${task.id} · ${task.state}. Check remaining work before release.`,
    });
  }
  for (const agent of ["codex", "claude"]) {
    const h = db.meta<{ state: string; quota?: string; at: number }>(
      `health-${agent}-subscription`,
    );
    if (
      h &&
      now - h.at < 3600000 &&
      h.quota &&
      /(?:^|\s)(?:[0-9]|10)% left|(?:^|\s)(?:9\d|100)% used/.test(h.quota)
    )
      list.push({
        id: `${agent}-${Math.floor(now / 86400000)}`,
        message: `${agent} · ${h.quota}. Consider holding nonurgent work. No provider was changed.`,
      });
  }
  return list;
}

export function alertOwner(db: Journal, now: number) {
  if (
    db.meta("halt") ||
    db.meta("revoked") ||
    db.meta("mute-nudges") ||
    db.meta("updates") === "essential" ||
    Number(db.meta("next-alert")) > now
  )
    return;
  db.tx(() => {
    const pending = signals(db, now)
      .filter((x) => !db.meta(`alert:${x.id}`))
      .slice(0, 4);
    db.put("meta", "next-alert", now + (pending.length ? 3600000 : 60000));
    if (!pending.length) return;
    for (const x of pending) db.put("meta", `alert:${x.id}`, true);
    db.notify(`Worth checking\n${pending.map((x) => x.message).join("\n")}`, {
      routine: true,
      taskChoices: pending.flatMap((x) => (x.task ? [key(db.get("task", x.task)!)] : [])),
    });
  });
}

export type Suggestion = {
  id: string;
  scope: string;
  source: string;
  text: string;
  category: string;
};
export function suggestions(db: Journal) {
  const results: Suggestion[] = [];
  const seen = new Set(db.all("memory").map((n) => n.text.toLowerCase()));
  const add = (scope: string, source: string, text: string, category: string) => {
    text = text.trim().replace(/\s+/g, " ").slice(0, 500);
    const id = `N-${source}`;
    if (
      !text ||
      redact(text) !== text ||
      text.includes("[redacted]") ||
      seen.has(text.toLowerCase()) ||
      db.meta(`suggested:${id}`)
    )
      return;
    seen.add(text.toLowerCase());
    results.push({ id, scope, source, text, category });
  };
  for (const task of db.all("task").reverse()) {
    if (
      task.state !== "accepted" ||
      task.reviewOf ||
      !task.report ||
      task.report.startsWith("Local restoration")
    )
      continue;
    const line =
      task.report
        .split(/\n|(?<=\.) /)
        .find((s) => /\b(decided|chose|because|prefer|standard|always|avoid|adopted)\b/i.test(s)) ||
      task.report.split("\n")[0];
    add(
      task.project,
      task.id,
      line,
      /design|font|spacing|colour|color|layout/i.test(line) ? "Design" : "Decision",
    );
  }
  for (const t of db.all("turn").reverse()) {
    if (t.state !== "done") continue;
    const line = t.text
      .split(/\n|(?<=\.) /)
      .find((s) =>
        /^(?:we (?:decided|prefer|chose)|i prefer|always use|our standard is)\b/i.test(s.trim()),
      );
    if (line) add("global", `${t.conversation}-${t.at}`, line, "Preference");
  }
  return results.slice(0, 20);
}

export function decideNote(db: Journal, id: string, choice: "keep" | "dismiss", text?: string) {
  const candidate = suggestions(db).find((n) => n.id === id);
  if (!candidate || db.meta("halt") || db.meta("revoked"))
    throw Error("Suggestion changed or expired.");
  const value = (text ?? candidate.text).trim();
  if (!value || value.length > 600 || redact(value) !== value || value.includes("[redacted]"))
    throw Error("Use a short note without sensitive information.");
  db.put("meta", `suggested:${id}`, choice);
  if (choice === "dismiss") return "Suggestion dismissed.";
  const note = `M-${uid().slice(0, 12)}`;
  db.put("memory", note, {
    id: note,
    scope: candidate.scope,
    source: `suggestion:${id}`,
    text: value,
    created: Date.now(),
    revision: 1,
    destinations: [],
  });
  db.log("memory-saved", note, { scope: candidate.scope });
  return `Saved privately · ${note}. Choose who can use it in Memory.`;
}

export function timeline(db: Journal, project: string, query = "", after = 0, includeChats = true) {
  const projects = new Set(db.all("project").map((p) => p.id));
  const tasks = new Map(
    db
      .all("task")
      .filter((t) => !project || t.project === project)
      .map((t) => [t.id, t]),
  );
  const notes = new Map(
    db
      .all("memory")
      .filter((n) => !project || n.scope === project)
      .map((n) => [n.id, n]),
  );
  const rows: { at: number; project: string; title: string; body: string; task?: string }[] = [];
  const add = (at: number, p: string, title: string, body: string, task?: string) => {
    if (at < after || (project && project !== p)) return;
    const safe = redact(body);
    const needle = query.toLowerCase();
    const index = safe.toLowerCase().indexOf(needle);
    if (index < 0 && !`${p} ${title} ${task ?? ""}`.toLowerCase().includes(needle)) return;
    const offset = Math.max(0, index - 60);
    rows.push({
      at,
      project: p,
      title,
      body: (offset ? "…" : "") + safe.slice(offset, offset + 350),
      task,
    });
  };
  for (const row of db.db
    .prepare("SELECT at,kind,subject,data FROM events WHERE at>=? ORDER BY seq DESC")
    .all(after)) {
    const id = String(row.subject),
      t = tasks.get(id),
      at = Number(row.at),
      kind = String(row.kind);
    if (t) {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(String(row.data));
      } catch {
        continue;
      }
      if (!data || typeof data !== "object") continue;
      if (kind === "task")
        add(
          at,
          t.project,
          `${id} · ${data.state} · r${data.revision}`,
          t.brief[Math.max(0, Number(data.revision) - 1)] ?? t.brief[0],
          id,
        );
      else if (kind === "result")
        add(at, t.project, `${id} · report`, String(data.report || data.question || ""), id);
      else if (
        kind === "checkpoint" ||
        kind === "restored" ||
        kind.startsWith("github") ||
        kind.startsWith("release") ||
        kind === "review-linked" ||
        kind === "terminal-end"
      )
        add(
          at,
          t.project,
          `${id} · ${kind}`,
          kind === "terminal-end"
            ? `Command ${data.seq} · exit ${data.exit}`
            : String(data.id ?? data.checkpoint ?? data.state ?? ""),
          id,
        );
    } else if (notes.has(id) && ["memory-saved", "memory-edited"].includes(kind)) {
      const note = notes.get(id)!;
      if (kind === "memory-saved" && note.revision > 1) continue;
      if (kind === "memory-edited") {
        try {
          if (JSON.parse(String(row.data))?.revision !== note.revision) continue;
        } catch {
          continue;
        }
      }
      add(at, note.scope, `Saved note · ${id}`, note.text);
    } else if (projects.has(id)) add(at, id, kind, id);
  }
  if (includeChats)
    for (const turn of db.all("turn")) {
      const link = db.meta<string>(`chat-project:${turn.conversation}`);
      if (!project || link === project)
        add(
          turn.at,
          link ?? "Chats",
          `${turn.conversation} · ${turn.state}`,
          `${turn.text} ${turn.answer ?? ""}`,
        );
    }
  return rows.sort((a, b) => b.at - a.at).slice(0, 100);
}

export function readiness(db: Journal, now = Date.now()) {
  const tasks = db.all("task");
  const complete = tasks.filter(
    (t) =>
      t.mode === "subscription" &&
      t.session &&
      t.report &&
      (t.state === "review" || t.state === "accepted"),
  );
  const evidence = complete.flatMap((t) => t.evidence);
  const notices = db.all("notice");
  const step = (label: string, observed: boolean, next: string) => ({ label, observed, next });
  return [
    step(
      "Paired Slack DM",
      !!db.meta("owner") && !db.meta("revoked"),
      "Pair this profile in Setup. Linked devices pair on their host.",
    ),
    step(
      "Slack delivery",
      notices.some((n) => n.status === "sent" && !!n.ts && !n.retired) ||
        notices.some((n) => n.launch?.receipt === "posted"),
      "Send a draft and verify it reaches your private DM.",
    ),
    ...["codex", "claude"].map((agent) => {
      const state = db.meta<{ at: number; state: string }>(`health-${agent}-subscription`);
      return step(
        `${agent === "codex" ? "Codex" : "Claude Code"} subscription check`,
        !!state && state.at <= now && now - state.at < 3600000 && state.state === "login verified",
        "Check logins or wait for capacity. Results expire after one hour.",
      );
    }),
    step("Subscription result", complete.length > 0, "Start a read-only practice task."),
    step(
      "Passing test command",
      evidence.some((e) => e.verdict === "passed" && e.check.startsWith("Command · ")),
      "Add a test command and run a task.",
    ),
    step(
      "Passing Chromium check",
      evidence.some((e) => e.verdict === "passed" && e.artifact && e.check.startsWith("Chromium ")),
      "Configure a browser check on a web project.",
    ),
    step(
      "Independent review",
      complete.some(
        (t) =>
          t.reviewedBy &&
          complete.some(
            (r) => r.id === t.reviewedBy && r.reviewOf?.id === t.id && r.agent !== t.agent,
          ),
      ),
      "Start a team task and inspect both reports.",
    ),
    step(
      "Accepted change",
      complete.some((t) => t.write && t.state === "accepted"),
      "Accept only after reviewing the result.",
    ),
  ];
}
