import { Capacity, day, mode, Unavailable, usage } from "./auth.js";
import { compareVersions } from "./checkpoints.js";
import { completionRequest, type Part, propose, readOnly } from "./chief.js";
import { chatHelp, routeChat } from "./conversations.js";
import { desk } from "./desk.js";
import { remoteDraft } from "./drafts.js";
import { externalControl } from "./extensions.js";
import { collaborate, flowControl, make, reviewed } from "./flows.js";
import { briefing, historyControl } from "./history.js";
import { insights } from "./insights.js";
import { metrics, privacy } from "./intelligence.js";
import { routeMac } from "./link.js";
import { memoryControl } from "./memory.js";
import { coordinate } from "./outcomes.js";
import { safetyControl } from "./safety.js";
import { current, describe, details, move, queue, stop } from "./state.js";
import {
  errorText,
  key,
  type Message,
  type Project,
  type Ref,
  ref,
  type Store,
  type Task,
  uid,
} from "./store.js";
import { reviewedPatch } from "./workspace.js";

function mentions(s: string, name: string) {
  return new RegExp(
    `(?:^|[^a-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^a-z0-9])`,
    "i",
  ).test(s);
}
export function status(db: Store) {
  const projects = db.all("project").sort((a, b) => b.priority - a.priority);
  const tasks = db.all("task").filter((t) => t.state !== "canceled");
  return (
    projects
      .map((p) => {
        const items = tasks
          .filter((t) => t.project === p.id)
          .sort(
            (a, b) =>
              Number(b.state !== "accepted") - Number(a.state !== "accepted") ||
              b.updated - a.updated,
          );
        return [
          p.name +
            (p.paused ? " · paused" : "") +
            (p.priority ? ` · priority ${p.priority}` : "") +
            (p.goal ? ` · ${p.goal}` : ""),
          ...items
            .slice(0, 8)
            .map((t) =>
              [describe(t), t.question || t.report?.slice(0, 100)].filter(Boolean).join(" — "),
            ),
          items.length > 8 ? "More in relay task list" : "",
        ]
          .filter(Boolean)
          .join("\n");
      })
      .join("\n\n") || "No projects yet. Use relay project add locally."
  );
}
function projectPause(db: Store, p: Project, paused: boolean) {
  p.paused = paused;
  p.updated = Date.now();
  db.put("project", p.id, p);
  if (paused)
    for (const t of db.all("task").filter((t) => t.project === p.id)) {
      if (["running", "approval", "input", "review"].includes(t.state)) stop(db, t, "paused");
    }
  return (
    p.name +
    (paused
      ? " · queue held. Active stops requested."
      : " · queue released. Resume paused tasks by ID.")
  );
}
const help =
  "Try “Ask Codex to review Hima Games”, “status”, “usage”, “pause Denwa”, “details R-…”, “accept R-…”, “rule add Denwa | Always require consent”. Reply in a report thread or include a task ID to revise it.";
function route(db: Store, m: Message, part: Part, bound?: Ref) {
  const s = part.text.trim();
  const reply = (text: string, t?: Task) => db.notify(text, { thread: m.thread, ref: t && ref(t) });
  const show = (t: Task) => reply(describe(t), t);
  if (/^help$/i.test(s))
    return reply(
      `${chatHelp}\n${help}\nTry “search pricing”, “handoff C-ID to Claude | Review”, “briefing” or “emergency stop”. Try “inbox”, “Get PROJECT ready for launch”, “suggested notes”, “timeline PROJECT” or “devices”. Send “workflow”, “memory” or “templates” for subscription workflows.`,
    );
  if (/\b(usage|quota|spent|how much|close to (?:its |the )?limit)\b/i.test(s))
    return reply(usage(db));
  if (
    /accomplish|needs (?:me|my)|attention|stuck|least confident|what should i prioritize/i.test(s)
  ) {
    const today = /accomplish/i.test(s);
    const results = db
      .all("task")
      .filter((t) =>
        today
          ? day(t.updated) === day(Date.now()) && ["review", "accepted"].includes(t.state)
          : /least confident/i.test(s)
            ? t.evidence.some((e) => ["failed", "unverified"].includes(e.verdict))
            : /stuck/i.test(s)
              ? ["failed", "capacity", "recovery", "input", "stopping"].includes(t.state)
              : ["approval", "input", "failed", "capacity", "recovery", "review"].includes(t.state),
      );
    results.sort(
      (a, b) =>
        db.get("project", b.project)!.priority - db.get("project", a.project)!.priority ||
        a.updated - b.updated,
    );
    return reply(
      results
        .map((t) =>
          [describe(t), t.question || t.report?.slice(0, 130)].filter(Boolean).join(" · "),
        )
        .join("\n") || "No matching tasks.",
    );
  }
  if (
    /^(?:status|briefing|what.*(?:working on|attention|needs me|accomplish|prioritize)|.*(?:stuck|least confident))/i.test(
      s,
    )
  )
    return reply(status(db));
  if (completionRequest.test(s)) {
    const active = db.all("task").filter((t) => ["running", "queued"].includes(t.state));
    const t = bound ? current(db, bound) : active.length === 1 ? active[0] : undefined;
    if (bound && !t) return reply("This update is out of date. Send “home” for the latest.");
    if (t && !active.some((x) => x.id === t.id)) return reply(details(t), t);
    if (!active.length)
      return reply("No running or queued tasks. Send “home” to see what needs you.");
    return reply(
      t
        ? `I’ll DM you when ${t.project} · ${t.id} finishes or needs input.`
        : `I’ll send a separate update for each of the ${active.length} active tasks when it finishes or needs input.`,
    );
  }
  if (!s) return reply("Empty instruction.");
  if (/^(?:get |ask for )?(?:a )?second opinion[?.!]*$/i.test(s)) {
    const open = db
      .all("task")
      .filter(
        (t) =>
          t.state === "review" &&
          t.write &&
          !t.reviewer &&
          !t.reviewOf &&
          !t.outcome &&
          !t.automation &&
          t.files.length,
      );
    const t = bound
      ? open.find((x) => key(x) === key(bound))
      : open.length === 1
        ? open[0]
        : undefined;
    if (!t)
      return reply(
        "Open one completed change in Home and choose Second opinion. Only an eligible standalone patch can be shared.",
      );
    return reply(
      "Review the change, then confirm Second opinion to share it with the other subscription agent.\n" +
        details(t),
      t,
    );
  }
  if (part.action === "clarify" && !/^(?:pause|resume|prioritize)\b/i.test(s))
    return reply("Please specify the project, task and intended action.");
  if (/^(?:approve|retry|reassign|waive)\b/i.test(s) && m.text.trim() !== s)
    return reply("Send that decision as a separate message.");
  const tasks = db.all("task");
  const ids = s.match(/\bR-[a-f0-9]{8}\b/gi) ?? [];
  const matches = tasks.filter((t) => mentions(s, t.id));
  const projects = db.all("project");
  const named = projects.filter((p) => [p.name, p.id, ...p.aliases].some((a) => mentions(s, a)));
  let t = bound ? current(db, bound) : matches[0];
  if (bound && !t) return reply("That report has changed. Ask for status before acting.");
  if (
    named.length > 1 ||
    ids.length > matches.length ||
    matches.length > 1 ||
    (t && ((matches[0] && matches[0].id !== t.id) || (named[0] && named[0].id !== t.project)))
  )
    return reply("Conflicting or unknown references. Send one current task ID per instruction.");
  let p: Project | undefined = projects.find((p) => p.id === t?.project) ?? named[0];
  if (!t && !p && /^(?:pause|resume|cancel|reject|reassign|retry|rule|rules|goal|waive)\b/i.test(s))
    return reply("Include a registered project or task ID.");
  if (
    (!t && !p && /^(?:make|change|remove|add|use|go with)\b.*\b(?:for|in|on)\s+\S+/i.test(s)) ||
    /^(?:if|unless|when|don't|do not|never ask)\b/i.test(s)
  )
    return reply("Please give a direct instruction with a current task ID or project name.");
  if (
    /^(?:approve|reject|cancel|waive|retry|reassign|pause|resume|accept)\b/i.test(s) &&
    /\b(?:unless|if|after|when|except)\b/i.test(s)
  )
    return reply("Conditional decisions need an explicit, unconditional reply.");
  const save = (p: Project) => {
    p.updated = Date.now();
    db.put("project", p.id, p);
    db.log("project", p.id, { source: m.id });
  };
  if (p && !t) {
    if (/^(pause|resume)\b/i.test(s)) return reply(projectPause(db, p, /^pause/i.test(s)));
    if (/^(?:prioritize|.*focus on)\b/i.test(s)) {
      p.priority = Math.max(0, ...projects.map((x) => x.priority)) + 1;
      save(p);
      const others = /pause everything else/i.test(m.text)
        ? projects
            .filter((x) => x.id !== p!.id && x.priority === 0)
            .map((x) => projectPause(db, x, true))
        : [];
      return reply([`${p.name} is first.`, ...others].join("\n"));
    }
    if (/^goal\s/i.test(s) && s.includes("|")) {
      p.goal = s.split("|")[1].trim();
      save(p);
    }
    if (/^(goal|what.*goal)/i.test(s)) return reply(p.goal || "No goal set.");
    const rule = s.match(/^rule (add|edit|remove)\b[^|]*\|\s*(.+)$/i);
    if (rule) {
      const action = rule[1].toLowerCase(),
        value = rule[2];
      const index = Number(value.split(" ")[0]) - 1;
      const r = {
        text: action === "edit" ? value.slice(value.indexOf(" ") + 1) : value,
        source: m.id,
        at: Date.now(),
      };
      if (action === "add") p.rules.push(r);
      else if (!p.rules[index]) return reply("Check the rule number first.");
      else if (action === "edit") p.rules[index] = r;
      else p.rules.splice(index, 1);
      save(p);
    }
    if (rule || /^(rules|what rules)/i.test(s))
      return reply(p.rules.map((r, i) => `${i + 1}. ${r.text}`).join("\n") || "No saved rules.");
    if (/^(always|never|i never)\b/i.test(s))
      return reply(`Save for ${p.name}? Send “rule add ${p.id} | ${s}”.`);
  }
  const agent = /\bclaude\b/i.test(s) ? "claude" : /\bcodex\b/i.test(s) ? "codex" : p?.agent;
  const dangerous =
    /\b(deploy|purchase|send (?:an? )?(?:email|message)|transfer money|book a|delete user|credentials|api keys?|security settings)\b/i;
  if (
    !t &&
    part.action === "create" &&
    !/^(?:pause|resume|cancel|approve|accept|reject|retry|reassign|waive)\b/i.test(s)
  ) {
    if (!p || !agent)
      return reply("Which registered project? Include its name and the instruction.");
    if (dangerous.test(s) || (/\bclaude\b/i.test(s) && /\bcodex\b/i.test(s)))
      return reply("I can only assign one local coding agent per task within the project policy.");
    return show(make(db, p, part, agent, p.writes && !part.readOnly && !readOnly(s)));
  }
  if (!t && part.action === "create")
    return reply("Name one registered project and an explicit instruction.");
  if (!t) {
    const candidates = tasks.filter(
      (x) =>
        (!p || x.project === p.id) && ["approval", "review", "input", "capacity"].includes(x.state),
    );
    if (candidates.length !== 1)
      return reply(
        "Which task? " +
          (candidates.map((x) => `${x.id} ${x.project}`).join(" · ") ||
            "Send a current ID or ask for a new task."),
      );
    t = candidates[0];
    p = db.get("project", t.project);
  }
  if (!p) throw Error("Missing project");

  if (!bound && !matches.length && !named.length && /\b(?:in|for|on)\s+[A-Z][a-z]+/.test(s))
    return reply("Which project? Include a registered project or task ID.");
  if (
    !bound &&
    !matches.length &&
    !named.length &&
    part.action === "follow" &&
    !/^(?:yes|no|looks good|keep it|make |change |reduce |go with |use |i like |accept|approve|pause|details|resume|cancel|reject|try |please |remove |add )/i.test(
      s,
    )
  )
    return reply(`Which task? Include ${t.id} if you mean ${p.name}.`);
  if (/^diff\b/i.test(s))
    return reply(
      `${reviewedPatch(t).slice(0, 2500)}\nCheck the full patch locally before applying.`,
      t,
    );
  if (/^details/i.test(s)) return reply(details(t), t);
  if (!Number.isFinite(m.received) || m.received < t.updated)
    return reply("The task changed after that message. Check status.");
  if (/^(pause|cancel|reject)\b/i.test(s)) {
    stop(db, t, /^pause/i.test(s) ? "paused" : "canceled");
    return show(t);
  }
  if (p.paused) return reply(`Resume ${p.name} first.`);
  if (/^resume\b/i.test(s) && t.state === "paused") {
    if (["review", "input", "capacity", "recovery", "failed"].includes(t.before ?? ""))
      move(db, t, t.before!);
    else if (t.before === "running") move(db, t, "recovery");
    else queue(db, t);
    return show(t);
  }
  if (
    /^reassign\b/i.test(s) &&
    t.state === "capacity" &&
    matches.length === 1 &&
    agent &&
    agent !== t.agent &&
    /\b(?:claude|codex)\b/i.test(s)
  ) {
    if (t.reviewOf || t.reviewer || t.outcome || t.automation)
      return reply(
        "This workflow pins the provider. Cancel and create a new workflow to change it.",
      );
    const next = make(
      db,
      p,
      { ...part, text: t.brief.join("\n"), criteria: t.criteria },
      agent,
      t.write,
    );
    move(db, t, "canceled");
    return show(next);
  }
  if (
    (/^resume\b/i.test(s) && t.state === "capacity") ||
    (/^retry\b/i.test(s) && matches.length && ["failed", "recovery"].includes(t.state))
  ) {
    if (t.state === "recovery" && !t.session)
      return reply(
        "No confirmed session. Inspect the worktree, cancel, then explicitly start a new task.",
      );
    if (t.state === "recovery" && !s.includes(key(t)))
      return reply(
        "Delivery uncertain. After local inspection send “retry " +
          key(t) +
          "” to repeat in the same session.",
      );
    queue(db, t);
    return show(t);
  }
  const d = db.get("decision", key(t));
  if (!d || d.closed || d.expires < Date.now() || d.session !== t.session)
    return reply(
      "No current decision. Use status to check the task or pause and resume to reopen review.",
    );
  if (s === "screenshot") {
    const artifact = t.evidence.find((e) => e.artifact)?.artifact;
    if (
      !m.ref ||
      !artifact ||
      !d.options.includes(s) ||
      process.env.RELAY_SLACK_SCREENSHOTS !== "1"
    )
      return reply("Use the screenshot button on a current review with private uploads enabled.");
    const receipt = `share:${key(t)}`;
    if (db.meta(receipt)) return reply("Screenshot already requested.");
    db.put(
      "meta",
      receipt,
      db.notify(`${t.id}-r${t.revision}.png`, { upload: artifact, ref: ref(t), routine: true }),
    );
    return;
  }
  if (t.state === "approval") {
    if (((bound && s === "approve") || s === `approve ${key(t)}`) && mode(t.agent) === t.mode) {
      move(db, t, "queued");
      return show(t);
    }
    return show(t);
  }
  if (t.state === "capacity")
    return reply(
      t.outcome || t.reviewer || t.reviewOf || t.automation
        ? `This workflow pins the provider. Wait for capacity or pause ${t.id}.`
        : `Wait for capacity, resume by ID or reassign ${t.id} to another agent.`,
    );
  if (/^changes$/i.test(s))
    return reply(`Reply in this thread with your instructions for ${t.id}.`, t);
  if (
    /^(accept|looks good|keep it|yes)(?:[,.! ]*(?:go ahead|R-[a-f0-9]{8}))?[.! ]*$/i.test(s) &&
    t.state === "review"
  ) {
    if (t.reviewer && t.base) reviewedPatch(t);
    if (!reviewed(db, t))
      return reply("Wait for a current independent review or cancel and start another task.");
    move(db, t, "accepted");
    return db.notify(`Accepted ${t.id}. No merge or deployment.\n${details(t)}`, {
      ref: ref(t),
      thread: m.thread,
      releaseTask: t.write && t.files.length ? t.id : undefined,
    });
  }
  if (/^waive\b/i.test(s) && t.state === "review" && matches.length) {
    const e = t.evidence[Number(s.split(" ").at(-1)) - 1];
    if (!e || e.verdict === "passed")
      return reply("Send waive TASK_ID CHECK_NUMBER for an open check.");
    e.verdict = "waived by owner";
    move(db, t, "review");
    return reply(details(t), t);
  }
  if (
    dangerous.test(s) ||
    /^(approve|accept|pause|resume|reassign|retry|waive|reject|rule)\b/i.test(s) ||
    (agent && /\b(codex|claude)\b/i.test(s) && agent !== t.agent)
  )
    return reply(`Please clarify the change for ${t.id}.`);
  if (t.reviewer && (readOnly(s) || part.readOnly))
    return reply("Request a scoped implementation change or start a separate read-only review.");
  if (t.reviewer) {
    const child = t.reviewedBy && db.get("task", t.reviewedBy);
    if (child && ["running", "stopping", "queued"].includes(child.state))
      return reply("Wait for or cancel the independent review first.");
    t.reviewedBy = undefined;
  }
  if (t.reviewOf && t.state !== "input")
    return reply(`Use address ${key(t)} to request changes from the original writer.`);
  t.replyThread = m.thread;
  t.brief.push(s);
  t.revision++;
  t.criteria.push(...part.criteria);
  t.question = undefined;
  t.report = undefined;
  t.evidence = [];
  if (readOnly(s) || part.readOnly) t.write = false;
  queue(db, t);
  return show(t);
}

function shareVisuals(db: Store, id: string) {
  const t = db.get("task", id.split(":")[0]);
  const proofs = t?.evidence.filter((e) => e.artifact).slice(0, 2);
  if (
    !t ||
    !proofs?.length ||
    t.state !== "review" ||
    key(t) !== id ||
    !db.meta("owner") ||
    db.meta(`visuals:${id}`) ||
    process.env.RELAY_SLACK_SCREENSHOTS !== "1"
  )
    return db.notify("Use a current, unshared review with local Slack uploads enabled.");
  for (const [index, proof] of proofs.entries())
    for (const [kind, path] of Object.entries({
      before: proof.before,
      after: proof.artifact,
      recording: proof.video,
    }))
      if (path)
        db.notify(
          `${t.id}-r${t.revision}-${index + 1}-${kind}.${kind === "recording" ? "mp4" : "png"}`,
          {
            upload: path,
            ref: ref(t),
          },
        );
  db.put("meta", `visuals:${id}`, true);
}
// New shortcuts use the exact decision from the clicked message. Never infer consent from text.
function shortcut(db: Store, m: Message, demo: boolean) {
  if (!m.ref || !["later", "visuals", "opinion", "switch", "compare", "previous"].includes(m.text))
    return false;
  const t = current(db, m.ref);
  const d = db.get("decision", key(m.ref));
  if (
    !t ||
    !d ||
    d.closed ||
    d.session !== t.session ||
    d.expires <= Date.now() ||
    !Number.isFinite(m.received) ||
    m.received < t.updated
  ) {
    db.notify("That decision is no longer current. Refresh Home.");
    return true;
  }
  const p = db.get("project", t.project);
  const other = t.agent === "claude" ? "codex" : "claude";
  if (["compare", "previous"].includes(m.text) && t.state === "review") {
    if (m.text === "compare") db.notify(compareVersions(db, t.id));
    else {
      const list = db.all("checkpoint").filter((c) => c.task === t.id);
      const prior = list.at(-2);
      if (!prior || !p || p.paused || list.at(-1)?.hash !== t.fingerprint)
        throw Error("No matching previous copy.");
      const code = uid().replaceAll("-", "").slice(0, 12);
      db.put("meta", `restore:${code}`, {
        id: prior.id,
        source: key(t),
        version: p.updated,
        epoch: db.meta("halt-epoch"),
        expires: Date.now() + 300000,
      });
      db.notify(
        `Restore ${prior.id} from ${t.id} to a separate worktree? No existing checkout will change. Send restore copy ${code} within five minutes.`,
        { restoreCode: code },
      );
    }
  } else if (m.text === "later") {
    const receipt = `later:${key(t)}`;
    if (d.expires <= Date.now() + 3600000)
      db.notify("This decision expires within the hour. Review it now.");
    else if (Number(db.meta(receipt)) > Date.now()) db.notify("A reminder is already scheduled.");
    else {
      const due = Date.now() + 3600000;
      db.put("meta", receipt, due);
      db.put("meta", `nudge:${key(t)}`, true);
      db.notify(`Reminder · ${describe(t)}`, { routine: true, ref: ref(t), due });
      db.notify("I’ll remind you in an hour if this still needs you. Quiet hours apply.");
    }
  } else if (m.text === "visuals") shareVisuals(db, key(t));
  else if (
    !p ||
    p.paused ||
    (t.write && !p.writes) ||
    t.reviewer ||
    t.reviewOf ||
    t.outcome ||
    t.automation ||
    t.mode !== "subscription" ||
    mode(t.agent) !== "subscription" ||
    mode(other) !== "subscription"
  ) {
    db.notify("Check project access and both subscription logins. No provider changed.");
  } else if (m.text === "switch" && t.state === "capacity") {
    const next = make(db, p, { text: t.brief.join("\n"), criteria: t.criteria }, other, t.write);
    move(db, t, "canceled");
    db.notify(describe(next), { ref: ref(next) });
  } else if (
    m.text === "opinion" &&
    t.state === "review" &&
    t.write &&
    t.files.length &&
    !t.evidence.some((e) => e.verdict === "failed")
  ) {
    if (!demo) reviewedPatch(t);
    t.reviewer = other;
    move(db, t, "review");
    collaborate(db, t, demo);
  } else db.notify("This option no longer applies. Refresh Home.");
  db.log("shortcut", t.id, { action: m.text, decision: key(m.ref) });
  return true;
}

export async function handle(db: Store, m: Message, demo = false) {
  if (db.meta(`done:${m.id}`)) return;
  if (
    db.tx(() => {
      if (!safetyControl(db, m)) return false;
      db.put("meta", `done:${m.id}`, true);
      return true;
    })
  )
    return;
  if (!m.ref && m.thread && db.meta(`worker-chat:${m.thread}`)) {
    db.tx(() => {
      if (!db.meta(`done:${m.id}`)) {
        routeMac(db, m);
        db.put("meta", `done:${m.id}`, true);
      }
    });
    return;
  }
  if (m.ref) {
    try {
      if (
        db.tx(() => {
          if (!shortcut(db, m, demo)) return false;
          db.put("meta", `done:${m.id}`, true);
          return true;
        })
      )
        return;
    } catch (e) {
      db.tx(() => {
        db.notify(errorText(e));
        db.put("meta", `done:${m.id}`, true);
      });
      return;
    }
  }
  if (!m.ref && !m.thread && /^(start|dismiss) draft\b/i.test(m.text.trim())) {
    try {
      db.tx(() => {
        if (db.meta(`done:${m.id}`) || db.meta("halt")) return;
        remoteDraft(db, m.id, m.text.trim());
        db.put("meta", `done:${m.id}`, true);
      });
    } catch (e) {
      db.tx(() => {
        db.notify(errorText(e));
        db.put("meta", `done:${m.id}`, true);
      });
    }
    return;
  }
  if (!m.thread && !m.ref) {
    try {
      if (
        db.tx(() => {
          if (db.meta(`done:${m.id}`)) return true;
          if (!coordinate(db, m, demo)) return false;
          db.put("meta", `done:${m.id}`, true);
          return true;
        })
      )
        return;
    } catch (e) {
      db.tx(() => {
        db.notify(errorText(e));
        db.put("meta", `done:${m.id}`, true);
      });
      return;
    }
  }
  if (await externalControl(db, m, demo)) return;
  const follow = /^continue\s+(R-[a-f0-9]{8})\s*\|\s*([\s\S]+)$/i.exec(m.text.trim());
  if (
    !m.ref &&
    db.tx(() => {
      if (db.meta(`done:${m.id}`) || db.meta("halt")) return true;
      try {
        if (
          desk(db, m, (t, text) =>
            route(db, m, { text, action: "follow", criteria: [text], readOnly: false }, ref(t)),
          )
        ) {
          db.put("meta", `done:${m.id}`, true);
          return true;
        }
      } catch (e) {
        db.notify(errorText(e));
        db.put("meta", `done:${m.id}`, true);
        return true;
      }
      if (!m.thread) {
        try {
          if (memoryControl(db, m)) {
            db.put("meta", `done:${m.id}`, true);
            return true;
          }
          const text = m.text.trim();
          if (
            /^(?:home|menu|open relay|show (?:me )?(?:my )?(?:workspace|projects|dashboard)|new (?:chat|task)|start a (?:chat|task)|what (?:needs my attention|should i do next)(?: today)?|show me (?:everything )?(?:i.m waiting on|waiting for me))[?.!]*$/i.test(
              text,
            )
          ) {
            if (db.meta("owner")) db.notify("Relay workspace", { hub: 0 });
            else db.notify(`Relay workspace\n${briefing(db)}`);
            db.put("meta", `done:${m.id}`, true);
            return true;
          }
          const voice = /^voice (codex|claude-code) ([a-f0-9]{12})$/.exec(text);
          if (/^voice\b/i.test(text)) {
            const ticket = `voice:${voice?.[2]}`;
            const saved = db.meta<{ text: string; expires: number }>(ticket);
            if (voice && saved && saved.expires > Date.now()) {
              db.db.prepare("DELETE FROM records WHERE kind='meta' AND id=?").run(ticket);
              routeChat(db, { ...m, text: `new ${voice[1]} Voice | ${saved.text}` }, demo);
            } else db.notify("Transcript missing or expired.");
            db.put("meta", `done:${m.id}`, true);
            return true;
          }
          const visual = /^visuals (R-[a-f0-9]{8}:\d+:\d+)$/.exec(text);
          if (visual) {
            shareVisuals(db, visual[1]);
            db.put("meta", `done:${m.id}`, true);
            return true;
          }
          const special = /^metrics$/i.test(text)
            ? metrics(db)
            : /^privacy$/i.test(text)
              ? privacy(db)
              : /^insights\b/i.test(text)
                ? demo
                  ? "Repository inspection requires a registered real project."
                  : insights(db, text.split(" ")[1])
                : /^checkpoints?\b/i.test(text)
                  ? db
                      .all("checkpoint")
                      .map((c) => `${c.id} · ${c.task} · ${new Date(c.at).toISOString()}`)
                      .join("\n") || "No checkpoints."
                  : /^rollback\b/i.test(text)
                    ? "Use relay rollback K-ID --confirm locally to restore to a fresh worktree."
                    : /^visuals\b/i.test(text)
                      ? "Use visuals R-ID:revision:epoch from a current review."
                      : flowControl(db, text, m.received);
          if (special !== undefined) {
            const linked =
              /^(?:team|address|template |build |implement |have )/i.test(text) &&
              special.match(/ · (R-[a-f0-9]{8}) r/);
            const task = linked ? db.get("task", linked[1]) : undefined;
            db.notify(special, task ? { ref: ref(task) } : {});
            db.put("meta", `done:${m.id}`, true);
            return true;
          }
        } catch (e) {
          db.notify(errorText(e));
          db.put("meta", `done:${m.id}`, true);
          return true;
        }
      }
      if (
        !m.thread &&
        /^(?:briefing|summarize (?:what happened )?(?:while i was asleep|overnight)|what (?:happened|changed) overnight|show me (?:everything )?waiting for (?:my )?approval)[?.!]*$/i.test(
          m.text.trim(),
        )
      ) {
        db.notify(briefing(db), { digest: "Briefing" });
        db.put("meta", `done:${m.id}`, true);
        return true;
      }
      if (
        m.text.length <= 8000 &&
        !m.text.includes("[redacted]") &&
        historyControl(db, m, (text) => {
          routeChat(db, { ...m, text }, demo);
        })
      ) {
        db.put("meta", `done:${m.id}`, true);
        return true;
      }
      const inChat = m.thread && db.meta(`chat-ts:${m.thread}`);
      if (
        !(inChat ? routeChat(db, m, demo) : routeMac(db, m) || (!follow && routeChat(db, m, demo)))
      )
        return false;
      db.put("meta", `done:${m.id}`, true);
      return true;
    })
  )
    return;
  if (m.thread && !m.ref && !db.meta(`ts:${m.thread}`)) {
    db.tx(() => {
      db.notify("Unlinked thread. Send the conversation or task ID in the main DM.");
      db.put("meta", `done:${m.id}`, true);
    });
    return;
  }
  let parts: Part[];
  let failure =
    "Could not validate the plan. Nothing dispatched. Check Chief settings or send shorter instructions.";
  try {
    parts =
      m.text.length > 8000 || m.text.includes("[redacted]")
        ? [{ text: "", action: "clarify", criteria: [], readOnly: true }]
        : follow
          ? [
              {
                text: `${follow[1]} ${follow[2]}`,
                action: "follow",
                criteria: [follow[2]],
                readOnly: readOnly(follow[2]),
              },
            ]
          : await propose(db, m.text, demo || !!m.ref);
  } catch (e) {
    if (e instanceof Capacity || e instanceof Unavailable)
      failure = `${e.message}. Nothing dispatched.`;
    parts = [];
  }
  db.tx(() => {
    if (db.meta(`done:${m.id}`)) return;
    if (db.meta("halt")) {
      db.put("meta", `done:${m.id}`, true);
      return;
    }
    const bound = m.ref ?? (m.thread ? db.meta<Ref>(`ts:${m.thread}`) : undefined);
    if (!parts.length) db.notify(failure);
    else if (m.thread && !bound) db.notify("Unlinked thread. Send the task ID in the main DM.");
    else if (parts.length > 8 || m.text.length > 8000 || m.text.includes("[redacted]"))
      db.notify(
        "Message too long or contains sensitive content. Please shorten or remove secrets.",
      );
    else
      for (const part of parts) {
        db.db.exec("SAVEPOINT action");
        try {
          route(db, m, part, bound);
          db.log("action", m.id, { part });
        } catch (e) {
          db.db.exec("ROLLBACK TO action");
          db.notify(errorText(e));
          db.log("rejected", m.id, { reason: errorText(e) });
        }
        db.db.exec("RELEASE action");
      }
    db.put("meta", `done:${m.id}`, true);
  });
}
