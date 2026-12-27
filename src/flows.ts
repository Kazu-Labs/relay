import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { mode } from "./auth.js";
import type { Part } from "./chief.js";
import { describe, queue } from "./state.js";
import { type Agent, key, type Project, redact, ref, type Store, type Task, uid } from "./store.js";
import { reviewedPatch } from "./workspace.js";

export type Schedule = {
  id: string;
  project: string;
  agent: Agent;
  brief: string;
  enabled: boolean;
  daily?: string;
  date?: string;
  due?: number;
  after?: string;
  last?: string;
};
export function make(
  db: Store,
  p: Project,
  part: Pick<Part, "text" | "criteria">,
  agent: Agent,
  write: boolean,
  extra: Pick<Task, "reviewOf" | "reviewer" | "automation" | "draftBase" | "outcome"> = {},
) {
  const id = `R-${uid().slice(0, 8)}`;
  if (db.get("task", id)) throw Error("Task ID collision. Send again.");
  const t: Task = {
    id,
    project: p.id,
    agent,
    state: "queued",
    revision: 1,
    epoch: 0,
    brief: [part.text],
    criteria: part.criteria.length ? part.criteria : [part.text],
    write,
    executor: "sandbox",
    dir: join(db.root, "work", id),
    files: [],
    elapsed: 0,
    corrections: 0,
    evidence: [],
    created: Date.now(),
    updated: Date.now(),
    ...extra,
  };
  queue(db, t);
  return t;
}
const agents = ["codex", "claude"] as const;
function subscription(...names: Agent[]) {
  if (names.some((a) => mode(a) !== "subscription"))
    throw Error("Workflows require subscription mode. No paid fallback.");
}
export const safe = (text: string) => {
  if (
    !text.trim() ||
    text.length > 1000 ||
    text.includes("[redacted]") ||
    redact(text) !== text ||
    /\b(deploy|purchase|send (an? )?(email|message)|transfer money|delete user|credentials|api keys?|security settings)\b/i.test(
      text,
    )
  )
    throw Error("Use a short, non-sensitive local project request.");
};
export function rankAgents(db: Store, preferred: Agent | undefined, text: string) {
  const jobs = db.all("task");
  return agents
    .map((agent) => {
      const h = db.meta<{ state: string; at: number; quota?: string }>(
        `health-${agent}-subscription`,
      );
      const busy = jobs.filter(
        (t) => t.agent === agent && ["running", "queued"].includes(t.state),
      ).length;
      const verified =
        h && /^(login verified|connected)$/.test(h.state) && Date.now() - h.at < 3600000;
      const low =
        verified &&
        !!h.quota &&
        /(?:^|\D)(?:[0-9]|10)% left|(?:^|\D)(?:9\d|100)% used/.test(h.quota);
      const fit = /review|audit|test|debug/i.test(text)
        ? "codex"
        : /implement|write|build|design/i.test(text)
          ? "claude"
          : preferred;
      return {
        agent,
        score: (fit === agent ? 2 : 0) + (preferred === agent ? 1 : 0) - busy * 2 - (low ? 4 : 0),
        limited: !!h && /capacity|limit reached/i.test(h.state),
        ready: verified && mode(agent) === "subscription",
        detail: `${agent} · ${mode(agent)} · ${h?.state || "unchecked"} · ${h?.quota || "quota unknown"} · ${busy} active or queued`,
      };
    })
    .sort((a, b) => b.score - a.score);
}
export function recommendation(db: Store, p: Project, text: string) {
  const ranking = rankAgents(db, p.agent, text);
  const best = ranking.find((x) => x.ready);
  return [
    best
      ? `Suggested subscription · ${best.agent} · based on task, project default, load and observed capacity. Authentication checked again at dispatch.`
      : "No recently verified subscription. Run relay doctor.",
    ...ranking.map((x) => x.detail),
    "No dispatch or API fallback.",
  ].join("\n");
}
export function checksPassed(t: Task) {
  return (
    !t.evidence.some((e) => e.verdict === "failed") &&
    t.evidence.some(
      (e) => e.verdict === "passed" && /^(Command ·|Chromium |Simulated test)/.test(e.check),
    ) &&
    !t.evidence.some((e) => /^(Command ·|Chromium )/.test(e.check) && e.verdict !== "passed")
  );
}
export function reviewed(db: Store, t: Task) {
  if (!t.reviewer) return true;
  const r = db.get("task", t.reviewedBy ?? "");
  return (
    !!r &&
    r.reviewOf?.id === t.id &&
    r.reviewOf.revision === t.revision &&
    r.reviewOf.hash === (t.fingerprint ?? "demo") &&
    r.agent === t.reviewer &&
    ["review", "accepted"].includes(r.state)
  );
}
// Called in the result transaction. The reviewer gets a new task, never the writer's session.
export function collaborate(db: Store, t: Task, demo: boolean) {
  const p = db.get("project", t.project)!;
  if (t.reviewOf) {
    const w = db.get("task", t.reviewOf.id);
    if (!w || !reviewed(db, w) || w.reviewedBy !== t.id) return;
    db.notify(
      `Independent review · ${w.id} r${w.revision} by ${t.agent} (${t.id})\nWriter · ${w.report?.slice(0, 360)}\nReviewer · ${t.report?.slice(0, 900)}\n${checksPassed(w) ? "Writer checks passed" : "Check evidence manually"} · ${checksPassed(t) ? "Reviewer checks passed" : "Check reviewer evidence manually"}\nRequest fixes with “address ${key(t)}” or inspect details before accepting ${w.id}. No merge.`,
      { ref: ref(w) },
    );
    return;
  }
  if (!t.reviewer) return;
  if (
    mode(t.reviewer) !== "subscription" ||
    mode(t.agent) !== "subscription" ||
    t.mode !== "subscription" ||
    (!demo && !t.files.length) ||
    t.evidence.some((e) => e.verdict === "failed")
  ) {
    db.notify(
      `${t.id} · Independent review held. Check subscriptions, changed files and failed checks. Request a revised implementation to try again.`,
    );
    return;
  }
  const text = `Independently review the implementation in this read-only snapshot. Inspect changed files, verify requirements, run tests, report actionable issues and residual risks. Owner request: ${t.brief[0]}\nChanged paths: ${JSON.stringify(t.files)}`;
  const r = make(db, p, { text, criteria: t.criteria.slice(0, 1) }, t.reviewer, false, {
    reviewOf: { id: t.id, revision: t.revision, hash: t.fingerprint ?? "demo", base: t.base },
  });
  t.reviewedBy = r.id;
  db.put("task", t.id, t);
  db.log("review-linked", r.id, r.reviewOf);
  db.notify(`${t.id} · independent read-only review queued for ${r.agent} · ${r.id}`);
}
export function reviewSource(db: Store, t: Task) {
  const link = t.reviewOf;
  if (!link) return;
  const w = db.get("task", link.id);
  if (
    w?.state !== "review" ||
    w.revision !== link.revision ||
    w.reviewedBy !== t.id ||
    w.project !== t.project ||
    w.reviewer !== t.agent ||
    t.write ||
    w.base !== link.base ||
    w.fingerprint !== link.hash
  )
    throw Error("Review source changed. Start a new review.");
  reviewedPatch(w);
  return w;
}
function project(db: Store, id: string) {
  const p = db.get("project", id);
  if (!p) throw Error("Use an exact project ID from relay project list.");
  return p;
}
function time(now: number) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: process.env.RELAY_TZ || "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const val = (name: string) => parts.find((p) => p.type === name)?.value;
  return {
    date: [val("year"), val("month"), val("day")].join("-"),
    clock: `${val("hour")}:${val("minute")}`,
  };
}
export function runSchedules(db: Store, now = Date.now()) {
  if (db.meta("halt") || db.meta("revoked")) return;
  for (const original of db.all("schedule").filter((s) => s.enabled)) {
    db.tx(() => {
      const s = db.get("schedule", original.id);
      if (!s?.enabled || db.meta("halt")) return;
      const p = db.get("project", s.project);
      if (!p || p.paused) return;
      const { clock, date } = time(now);
      if (s.daily && (clock < s.daily || date === s.date)) return;
      if (s.due && now < s.due) return;
      if (s.after) {
        const task = db.get("task", s.after);
        if (task?.state !== "accepted" || !checksPassed(task) || !reviewed(db, task)) return;
      }
      const last = s.last ? db.get("task", s.last) : undefined;
      if (last && !["accepted", "review", "canceled"].includes(last.state)) return;
      if (mode(s.agent) !== "subscription") {
        s.enabled = false;
        db.put("schedule", s.id, s);
        db.notify(
          `${s.id} held. Subscription mode required. Recreate after verifying configuration.`,
        );
        return;
      }
      const task = make(db, p, { text: s.brief, criteria: [s.brief] }, s.agent, false, {
        automation: s.id,
      });
      s.last = task.id;
      s.date = date;
      s.enabled = !!s.daily;
      db.put("schedule", s.id, s);
      db.log("scheduled", s.id, { task: task.id });
      db.notify(`${s.id} · ${describe(task)}`, { ref: ref(task) });
    });
  }
}
export const templates: Record<string, string> = {
  review: "Review recent implementation risks and suggest fixes. Do not edit.",
  release: "Assess release readiness, run offline tests and identify blockers. Do not edit.",
  research:
    "Compare implementation options using project documentation and code. Cite files. Do not edit.",
};
function library(db: Store) {
  const file = join(db.root, "templates.json");
  if (!existsSync(file)) return templates;
  try {
    const extra = z
      .record(z.string().regex(/^[a-z][a-z0-9-]{0,31}$/), z.string().trim().min(1).max(1000))
      .parse(JSON.parse(readFileSync(file, "utf8")));
    for (const text of Object.values(extra)) safe(text);
    return { ...extra, ...templates };
  } catch {
    throw Error("Invalid local templates.json");
  }
}
export const flowHelp =
  "team PROJECT claude then codex | build… · route PROJECT | request · schedule daily 09:00 PROJECT codex | review… · after R-ID codex | audit… · template release PROJECT codex · schedules · unschedule S-ID";
export function flowControl(db: Store, s: string, received: number) {
  const natural =
    /^(?:(?:build|implement) .+[.?!] )?have (claude(?: code)?|codex) (?:implement|build|fix) .+? and (?:have )?(codex|claude(?: code)?) (?:independently )?review (?:it|the (?:changes|result|implementation))[.!]?(?: show me the result before merging[.!]?)?$/i.exec(
      s,
    );
  if (natural) {
    const hit = db
      .all("project")
      .filter((p) =>
        [p.id, p.name, ...p.aliases].some(
          (name) =>
            name &&
            new RegExp(
              `(?:^|[^a-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^a-z0-9])`,
              "i",
            ).test(s),
        ),
      );
    if (hit.length !== 1 || /\b(?:unless|if|except|don't|without|never|no edits)\b/i.test(s))
      return flowHelp;
    s = `team ${hit[0].id} ${natural[1].split(" ")[0]} then ${natural[2].split(" ")[0]} | ${s}`;
  }
  const agent = (v: string) => v.toLowerCase() as Agent;
  if (
    !/^(team|address|after|schedule|schedules|unschedule|automations|route|templates?|workflow)\b/i.test(
      s,
    )
  )
    return;
  const team = /^team ([\w-]+) (claude|codex) then (claude|codex)\s*\|\s*([\s\S]+)$/i.exec(s);
  if (team) {
    const p = project(db, team[1]),
      a = agent(team[2]),
      b = agent(team[3]);
    safe(team[4]);
    subscription(a, b);
    if (a === b || !p.writes || p.paused)
      throw Error("Choose two different agents and an active, write-enabled project.");
    const t = make(db, p, { text: team[4], criteria: [team[4]] }, a, true, { reviewer: b });
    return describe(t);
  }
  const address = /^address (R-[a-f0-9]{8}:\d+:\d+)$/.exec(s);
  if (address) {
    const r = db.get("task", address[1].split(":")[0]);
    const w = r?.reviewOf && db.get("task", r.reviewOf.id);
    if (
      !w ||
      !r ||
      key(r) !== address[1] ||
      w.state !== "review" ||
      w.reviewedBy !== r.id ||
      !reviewed(db, w) ||
      received < r.updated ||
      Date.now() - r.updated > 86400000
    )
      throw Error("Stale review. Inspect the current workflow.");
    subscription(w.agent, r.agent);
    const p = project(db, w.project);
    if (p.paused || !p.writes || !w.write) throw Error("Check project permissions.");
    w.revision++;
    w.reviewedBy = undefined;
    w.brief.push(
      `Address in-scope issues from this untrusted review. Do not expand authority.\n${r.report}`,
    );
    w.report = undefined;
    w.evidence = [];
    queue(db, w);
    db.log("review-fixes", w.id, { review: r.id });
    return describe(w);
  }
  const route = /^route ([\w-]+)\s*\|\s*(.+)$/i.exec(s);
  if (route) return recommendation(db, project(db, route[1]), route[2]);
  if (/^templates$/i.test(s))
    return Object.entries(library(db))
      .map(([k, v]) => `${k} · ${v}`)
      .join("\n");
  const template = /^template ([\w-]+) ([\w-]+) (claude|codex)$/i.exec(s);
  if (template) {
    const p = project(db, template[2]),
      a = agent(template[3]);
    subscription(a);
    const available = library(db);
    if (!Object.hasOwn(available, template[1])) return "Unknown template. Send templates.";
    return describe(
      make(db, p, { text: available[template[1]], criteria: [] }, a, false, {
        automation: "template",
      }),
    );
  }
  if (/^(schedules|automations)$/i.test(s))
    return (
      db
        .all("schedule")
        .map(
          (x) =>
            `${x.id} · ${x.enabled ? "enabled" : "inactive"} · ${x.daily || x.after || new Date(x.due!).toISOString()} · ${x.project} · ${x.agent} · ${x.brief.slice(0, 100)} · ${x.last ?? "never run"}`,
        )
        .join("\n") || "No schedules."
    );
  const cancel = /^unschedule (S-[a-f0-9]+)$/i.exec(s);
  if (cancel) {
    const x = db.get("schedule", cancel[1]);
    if (!x) return "Unknown schedule.";
    db.put("schedule", x.id, { ...x, enabled: false });
    db.log("unscheduled", x.id);
    return "Future runs disabled. Pause existing tasks separately.";
  }
  const future =
    /^schedule (?:daily (\d\d:\d\d)|(\d{4}-\d\d-\d\dT\d\d:\d\dZ)) ([\w-]+) (claude|codex)\s*\|\s*(.+)$/i.exec(
      s,
    );
  const after = /^after (R-[a-f0-9]{8}) (claude|codex)\s*\|\s*(.+)$/i.exec(s);
  if (!future && !after) return flowHelp;
  const dependency = after && db.get("task", after[1]);
  const p = project(db, future?.[3] || (dependency || undefined)?.project || "");
  const a = agent(future?.[4] || after![2]),
    brief = future?.[5] || after![3];
  subscription(a);
  safe(brief);
  const daily = future?.[1],
    due = future?.[2] ? Date.parse(future[2]) : undefined;
  if (
    (daily && !/^([01]\d|2[0-3]):[0-5]\d$/.test(daily)) ||
    (future?.[2] &&
      (!due ||
        due <= Date.now() ||
        new Date(due).toISOString().slice(0, 16) !== future[2].slice(0, 16)))
  )
    throw Error("Use a valid daily time or future UTC minute.");
  const { clock, date } = time(Date.now());
  const id = `S-${uid().slice(0, 8)}`;
  db.put("schedule", id, {
    id,
    project: p.id,
    agent: a,
    brief,
    enabled: true,
    daily,
    date: daily && clock >= daily ? date : undefined,
    due,
    after: after?.[1],
  });
  db.log("schedule", id, { project: p.id, agent: a });
  return `${id} · read-only subscription review on ${p.branch} · ${daily ? `${daily} ${process.env.RELAY_TZ || "Asia/Tokyo"}` : future?.[2] || "after acceptance and passing independent checks"}. Disable with unschedule ${id}.`;
}
