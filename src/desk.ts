import { day, mode } from "./auth.js";
import { compareVersions, restore } from "./checkpoints.js";
import { rankAgents, reviewed } from "./flows.js";
import { briefing } from "./history.js";
import { memoryControl } from "./memory.js";
import { current, details } from "./state.js";
import {
  key,
  type Message,
  type Project,
  type Ref,
  redact,
  ref,
  type Store,
  type Task,
  uid,
} from "./store.js";

const decisions = ["recovery", "input", "failed", "capacity", "approval", "review"];
export function priorities(db: Store) {
  const projects = new Map(db.all("project").map((p) => [p.id, p]));
  const score = (t: Task) =>
    t.state === "recovery"
      ? 0
      : t.evidence.some((e) => e.verdict === "failed")
        ? 1
        : t.state === "input"
          ? 2
          : 3;
  return db
    .all("task")
    .filter(
      (t) =>
        decisions.includes(t.state) &&
        !projects.get(t.project)?.paused &&
        !(t.reviewOf && t.state === "review") &&
        !(
          t.state === "review" &&
          t.reviewer &&
          !reviewed(db, t) &&
          ["running", "queued"].includes(db.get("task", t.reviewedBy ?? "")?.state ?? "")
        ),
    )
    .sort(
      (a, b) =>
        score(a) - score(b) ||
        (projects.get(b.project)?.priority ?? 0) - (projects.get(a.project)?.priority ?? 0) ||
        a.updated - b.updated,
    );
}
export function plan(db: Store) {
  const top = priorities(db).slice(0, 5);
  return top.length
    ? [
        "Today's plan",
        ...top.map(
          (t, i) =>
            `${i + 1}. ${db.get("project", t.project)?.name} · ${t.state === "recovery" ? "Inspect uncertain delivery" : t.evidence.some((e) => e.verdict === "failed") ? "Resolve a failed check" : ({ approval: "Check permissions", input: "Answer a question", capacity: "Wait or reassign", review: "Review the result", failed: "Inspect the failure" } as Record<string, string>)[t.state]}\n${(t.question || t.brief.at(-1) || "").slice(0, 110)}`,
        ),
      ].join("\n")
    : "No open decisions. Check Home for work in progress.";
}
export function focus(db: Store, p: Project) {
  db.put("meta", "current-project", {
    id: p.id,
    until: Date.now() + 1800000,
    epoch: db.meta("halt-epoch"),
  });
  const work = db
    .all("task")
    .filter((t) => t.project === p.id && !t.reviewOf && t.state !== "canceled")
    .sort((a, b) => b.updated - a.updated);
  const notes = db.all("memory").filter((n) => n.scope === p.id);
  const best = rankAgents(db, p.agent, "").find((x) => x.ready);
  db.notify(
    [
      p.name + (p.paused ? " · Paused" : p.writes ? " · Changes require approval" : " · Read only"),
      p.goal,
      ...work
        .slice(0, 3)
        .map(
          (t) => `${t.state} · ${(t.question || t.report || t.brief.at(-1) || "").slice(0, 120)}`,
        ),
      `${notes.length} private or shared notes · ${p.rules.length} project rules`,
      best
        ? `Suggested · ${best.agent === "claude" ? "Claude Code" : "Codex"} based on verified login, defaults and workload.`
        : "No recent verified login. Check subscriptions first.",
      "For 30 minutes you can refer to this project. Try “Remember that we prefer plain backgrounds”.",
    ]
      .filter(Boolean)
      .join("\n"),
    { projectCard: p.id },
  );
}
type RestoreTicket = {
  id: string;
  source: string;
  version: number;
  epoch?: string;
  expires: number;
};
export function desk(db: Store, m: Message, follow?: (t: Task, text: string) => void) {
  if (m.ref || (m.thread && !db.meta(`ts:${m.thread}`))) return false;
  const s = m.text.trim().replace(/[.!?]+$/, "");
  const pinned = m.thread ? db.meta<Ref>(`ts:${m.thread}`) : undefined;
  const say = (text: string) => {
    db.notify(text, { thread: m.thread });
    return true;
  };
  if (
    !m.thread &&
    /^(?:how(?:['’]s| is) everything going|how are (?:all )?(?:my |the )?projects (?:going|doing)|give me (?:an? )?overview)$/i.test(
      s,
    )
  ) {
    const items = db.all("project").sort((a, b) => b.priority - a.priority);
    const tasks = db.all("task");
    const rows = items.map((p) => {
      const work = tasks.filter((t) => t.project === p.id).sort((a, b) => b.updated - a.updated);
      const active = work.filter((t) => !["accepted", "canceled"].includes(t.state));
      const last = active[0] || work[0];
      return `${p.name} · ${p.paused ? "paused" : `${active.length} open`}${last ? ` · ${last.state} — ${(last.question || last.report || last.brief.at(-1) || "").slice(0, 80)}` : ""}`;
    });
    for (let i = 0; i < rows.length; i += 10) say(rows.slice(i, i + 10).join("\n"));
    return say(plan(db));
  }
  const intent =
    /^(?:keep working on|continue work on|let['’]s work on|open project|switch to|catch me up on|what['’]s happening (?:with|on)) (?:my |the )?(.+)$/i.exec(
      s,
    );
  if (intent && !m.thread) {
    const q = intent[1].toLowerCase();
    const all = db.all("project");
    const exact = all.filter((p) =>
      [p.id, p.name, ...p.aliases].some((a) => a.toLowerCase() === q),
    );
    const list = exact.length
      ? exact
      : all.filter((p) => [p.id, p.name, ...p.aliases].some((a) => a.toLowerCase().includes(q)));
    if (list.length === 1 && /^(keep working|continue work)/i.test(s)) {
      const p = list[0];
      const open = db
        .all("task")
        .filter(
          (t) => t.project === p.id && !t.reviewOf && !["canceled", "accepted"].includes(t.state),
        );
      if (p.paused || !open.length) focus(db, p);
      else if (open.length === 1) {
        const t = open[0];
        if (
          exact.length === 1 &&
          follow &&
          t.state === "paused" &&
          t.mode === "subscription" &&
          !t.automation
        )
          follow(t, `resume ${t.id}`);
        else db.notify(details(t), { ref: ref(t) });
      } else
        db.notify("Which task should I continue? Open one and reply in its thread.", {
          taskChoices: open.slice(0, 6).map(key),
        });
    } else if (list.length === 1) focus(db, list[0]);
    else {
      db.put("meta", "current-project", null);
      db.notify(
        list.length
          ? `Which project? ${list.map((p) => p.name).join(", ")}`
          : "I couldn't find that project. Choose one or add a folder on your Mac.",
        { projects: (list.length ? list : all).slice(0, 8).map((p) => p.id) },
      );
    }
    return true;
  }
  if (
    !m.thread &&
    /^(?:where were we(?: yesterday)?|catch me up|what did i miss|what['’]s (?:left|pending))$/i.test(
      s,
    )
  ) {
    const yesterday = /yesterday/i.test(s)
      ? new Date(Date.parse(day(Date.now())) - 86400000).toISOString().slice(0, 10)
      : undefined;
    const recent = yesterday
      ? db
          .all("task")
          .filter((t) => day(t.updated) === yesterday)
          .slice(-4)
          .map(
            (t) => `${t.project} · ${t.state} · ${(t.report || t.brief.at(-1) || "").slice(0, 90)}`,
          )
      : [];
    const recap = yesterday
      ? `Last updated yesterday · ${yesterday}\n${recent.join("\n") || "No tasks last updated that day."}`
      : undefined;
    db.notify([recap, briefing(db)].filter(Boolean).join("\n"), { digest: "Briefing", recap });
    return true;
  }
  if (
    !m.thread &&
    /^(?:what should i do next(?: today)?|plan my day|what should i (?:focus on|prioriti[sz]e)(?: today)?|today['’]s plan)$/i.test(
      s,
    )
  ) {
    db.notify(plan(db), { digest: "Plan" });
    return true;
  }
  const active = db.meta<{ id: string; until: number; epoch?: string }>("current-project");
  const task = pinned && current(db, pinned);
  const project = pinned
    ? task?.project
    : active && active.until > Date.now() && active.epoch === db.meta("halt-epoch")
      ? active.id
      : undefined;
  if (
    !m.thread &&
    project &&
    /^(?:(?:please )?(?:build|implement|fix|audit|review|inspect|investigate|test|debug|design|research)\b|(?:ask|have) (?:claude(?: code)?|codex) (?:to )?(?:build|implement|fix|audit|inspect|investigate|test|debug|design|research)\b)/i.test(
      s,
    ) &&
    !/\b(?:R-[a-f0-9]{8}|then|also|and have)\b/i.test(s)
  ) {
    const named = db
      .all("project")
      .some((p) =>
        [p.id, p.name, ...p.aliases].some((name) => s.toLowerCase().includes(name.toLowerCase())),
      );
    if (!named && db.meta("owner")) {
      if (s.length > 1000 || s.includes("[redacted]") || redact(s) !== s)
        return say("Shorten this task and remove sensitive text.");
      db.notify(
        `For ${db.get("project", project)?.name}? Review the project, access and agent before sending. Nothing started yet.`,
        {
          taskDraft: {
            project,
            prompt: m.text.trim(),
            expires: Date.now() + 600000,
            epoch: db.meta("halt-epoch"),
          },
        },
      );
      return true;
    }
  }
  const note = /^remember (?:that |for this project )(.+)$/i.exec(m.text.trim());
  if (note) {
    if (!project)
      return say("Which project? Send “Let’s work on” with its name, then repeat your note.");
    return memoryControl(db, { ...m, thread: undefined, text: `remember ${project} | ${note[1]}` });
  }
  const confirm = /^restore copy ([a-f0-9]{12})$/.exec(s);
  if (confirm && !m.thread) {
    const ticket = `restore:${confirm[1]}`;
    const pending = db.meta<RestoreTicket>(ticket);
    const saved = pending && db.get("checkpoint", pending.id);
    const source = saved && db.get("task", saved.task);
    if (
      !pending ||
      pending.expires <= Date.now() ||
      pending.epoch !== db.meta("halt-epoch") ||
      !source ||
      key(source) !== pending.source ||
      db.get("project", source.project)?.updated !== pending.version
    )
      return say("Restore expired or changed. Ask for the version again.");
    const copy = restore(db, pending.id);
    db.put("meta", ticket, null);
    db.notify(details(copy), { ref: ref(copy) });
    return true;
  }
  const opinion =
    /^(?:have|ask|let) (claude(?: code)?|codex) (?:double[ -]?check|review|check) (?:that|this|it|the changes)$/i.exec(
      s,
    );
  const version =
    /^(?:actually,? )?(?:go with|restore|show me|use) (?:the )?(first|previous|original|last|second) (?:version|revision)$/i.exec(
      s,
    );
  const compare =
    /^(?:which (?:version|revision) (?:was|is) better|compare (?:the )?(?:last two )?(?:versions|revisions))$/i.test(
      s,
    );
  const simplify =
    /^(?:actually,? )?(?:please )?(?:make (?:it|that|this) simpler|simplify (?:it|that|this))$/i.test(
      s,
    );
  if (!opinion && !version && !compare && !simplify) return false;
  if (pinned && !task) return say("This report changed. Open the latest report in Home.");
  const candidates = db
    .all("task")
    .filter(
      (t) =>
        !t.reviewOf &&
        t.write &&
        (!project || project === t.project) &&
        (!task || t.id === task.id) &&
        (version || compare
          ? db.all("checkpoint").some((c) => c.task === t.id)
          : t.state === "review"),
    );
  if (candidates.length !== 1) {
    db.notify(
      candidates.length
        ? "Which change? Open a report and reply in its thread."
        : "No matching change. Open the latest project report.",
      { taskChoices: candidates.slice(0, 6).map(key) },
    );
    return true;
  }
  const t = candidates[0];
  if (compare) return say(compareVersions(db, t.id));
  if (simplify && follow) {
    if (t.automation || t.mode !== "subscription")
      return say("Open the task and review the active permissions and billing mode first.");
    follow(t, "Make it simpler");
    return true;
  }
  if (opinion) {
    const other = opinion[1].toLowerCase() === "codex" ? "codex" : "claude";
    if (t.agent === other)
      return say(
        "That agent wrote this change. Choose the other subscription for independent review.",
      );
    if (
      t.reviewer ||
      t.automation ||
      !t.files.length ||
      t.mode !== "subscription" ||
      mode(other) !== "subscription" ||
      mode(t.agent) !== "subscription" ||
      t.evidence.some((e) => e.verdict === "failed")
    )
      return say(
        "Choose an eligible solo patch with no failed checks and two subscription agents.",
      );
    db.notify(
      "Confirm Second opinion to share a filtered project copy and brief for independent review.\n" +
        details(t),
      { ref: ref(t) },
    );
    return true;
  }
  const list = db.all("checkpoint").filter((c) => c.task === t.id);
  const c = list.at(
    ({ first: 0, original: 0, second: 1, previous: -2, last: -1 } as Record<string, number>)[
      version![1].toLowerCase()
    ],
  );
  if (!c) return say("That revision has no saved checkpoint.");
  const code = uid().replaceAll("-", "").slice(0, 12);
  db.put("meta", `restore:${code}`, {
    id: c.id,
    source: key(t),
    version: db.get("project", t.project)!.updated,
    epoch: db.meta("halt-epoch"),
    expires: Date.now() + 300000,
  });
  db.notify(
    `${t.project} · ${t.id} · saved version ${list.indexOf(c) + 1} · ${c.files.length} files\nRestore to a separate worktree? Your checkout stays unchanged. Within five minutes send restore copy ${code}`,
    { restoreCode: code },
  );
  return true;
}
