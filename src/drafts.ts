import { z } from "zod";
import { mode } from "./auth.js";
import { readOnly } from "./chief.js";
import { make, rankAgents, safe } from "./flows.js";
import { identity, owner } from "./mailbox.js";
import { describe } from "./state.js";
import { type Notice, redact, ref, type Store, uid } from "./store.js";
import { projectCommit } from "./workspace.js";

type Draft = NonNullable<Notice["launch"]>;
const inputSchema = z.object({
  request: z.uuid(),
  project: z.string(),
  updated: z.coerce.number().int(),
  head: z.string(),
  agent: z.enum(["codex", "claude"]),
  scope: z.enum(["inspect", "write", "team"]),
  prompt: z.string().trim().min(1).max(1000),
  recipient: z.string(),
  epoch: z.string(),
});

export function recipient(db: Store) {
  if (db.meta("channel-owner")) throw Error("Open your paired Slack profile first.");
  const remote = db.meta<string>("link-owner");
  if (remote && !db.meta("owner")) return `mac:${owner.parse(remote)}`;
  if (!remote && db.meta("owner")) return `dm:${identity(db)}`;
  throw Error("Pair your Slack DM in Setup first.");
}
function projectFor(db: Store, id: string) {
  const p = db.get("project", id);
  if (!p || p.paused || db.meta("halt") || db.meta("revoked"))
    throw Error("Resume the project and unlock Relay first.");
  if (redact(p.name) !== p.name || /[\r\n]/.test(p.name))
    throw Error("Use a simple project name without secrets.");
  return p;
}

export function prepareDraft(db: Store, input: unknown) {
  const p = projectFor(db, z.string().parse(input));
  const target = recipient(db);
  const agents = rankAgents(db, p.agent, "").filter((x) => mode(x.agent) === "subscription");
  if (!agents.length) throw Error("Enable at least one subscription worker in Setup.");
  return {
    request: uid(),
    project: p.id,
    name: p.name,
    branch: p.branch,
    head: projectCommit(p),
    updated: p.updated,
    epoch: db.meta<string>("halt-epoch") ?? "",
    recipient: target,
    writes: p.writes,
    tests: p.execution?.tests.length ?? 0,
    browser: !!p.execution?.browser,
    visual: !!p.execution?.visual,
    approval: !!db.meta("approve-inspection"),
    agents: agents
      .sort((a, b) => Number(!!b.ready) - Number(!!a.ready))
      .map(({ agent, ready, limited }) => ({ agent, ready: !!ready, limited })),
  };
}
function validate(db: Store, d: Draft) {
  const p = projectFor(db, d.project);
  if (
    d.closed ||
    (d.scope === "inspect" && d.approval && !db.meta("approve-inspection")) ||
    d.expires <= Date.now() ||
    d.epoch !== (db.meta("halt-epoch") ?? "") ||
    d.recipient !== recipient(db)
  )
    throw Error("Draft closed or expired. Prepare a new one on your Mac.");
  if (p.updated !== d.updated || projectCommit(p) !== d.head)
    throw Error("Project changed. Prepare a new draft.");
  safe(d.prompt);
  const reviewer: Draft["agent"] | undefined =
    d.scope === "team" ? (d.agent === "codex" ? "claude" : "codex") : undefined;
  if (mode(d.agent) !== "subscription" || (reviewer && mode(reviewer) !== "subscription"))
    throw Error("This draft requires subscription logins. No API fallback.");
  if (d.scope !== "inspect" && (!p.writes || readOnly(d.prompt)))
    throw Error("Choose read only, or enable proposals and describe a change.");
  return { p, reviewer };
}

const label = (agent: string) => (agent === "claude" ? "Claude Code" : "Codex");
const shortCode = (id: string) => id.replaceAll("-", "").slice(0, 12);

export function sendDraft(db: Store, input: unknown) {
  const { request, ...fields } = inputSchema.parse(input);
  return db.tx(() => {
    if (db.get("notice", request))
      throw Error("Draft already queued. Check Slack before sending another.");
    const draft = {
      ...fields,
      approval: !!db.meta("approve-inspection"),
      expires: Date.now() + 600000,
    };
    const { p, reviewer } = validate(db, draft);
    const remote = draft.recipient.startsWith("mac:");
    const connection = db.meta<{ state: string; at: number }>("connection");
    if (
      connection?.state !== "connected" ||
      Date.now() - Number(db.meta("heartbeat") ?? 0) > 15000 ||
      (remote && Date.now() - connection.at > 45000)
    )
      throw Error("Start Relay and check the Slack connection in Setup.");
    const code = shortCode(request);
    const summary = [
      `Task draft · ${p.name} · ${draft.head.slice(0, 8)}`,
      `${label(draft.agent)}${reviewer ? ` → ${label(reviewer)}` : ""} · Subscription · ${draft.scope === "inspect" ? "Read only" : "Propose changes"}`,
      "",
      draft.prompt,
      `Verification · ${p.execution?.tests.length ?? 0} configured test command(s) · ${p.execution?.browser ? "Chromium screenshots" : "no browser check"}`,
      "",
      draft.scope === "inspect" && !db.meta("approve-inspection")
        ? "Starting uses your subscription."
        : "The next step requests approval. No work starts until you approve.",
      "Expires in 10 minutes.",
      ...(remote
        ? [`Reply in the main DM with “mac start draft ${code}” or “mac dismiss draft ${code}”.`]
        : []),
    ].join("\n");
    if (redact(summary) !== summary || summary.length > 2700)
      throw Error("Shorten the draft and remove sensitive text.");
    db.notify(summary, { id: request, launch: draft });
    db.log("draft-queued", request, {
      project: p.id,
      head: draft.head,
      scope: draft.scope,
      agent: draft.agent,
    });

    return {
      url: draftUrl(draft),
      expires: draft.expires,
      remote,
    };
  });
}

// Check the current row inside the delivery transaction. An older snapshot
// may predate a withdrawal made while Slack was handling another notice.
export function deliverable(db: Store, n: Notice) {
  if (!n.launch) return true;
  const current = db.get("notice", n.id);
  if (!current?.launch || current.status !== "pending" || current.launch.closed) return false;
  try {
    validate(db, current.launch);
    return true;
  } catch {
    current.status = "canceled";
    current.launch.closed = "expired";
    db.put("notice", current.id, current);
    db.log("draft-expired", current.id);
    return false;
  }
}

// The caller owns the transaction. Consumption and queueing must commit together.
export function decideDraft(db: Store, id: string, action: "start" | "dismiss", ts?: string) {
  const n = db.get("notice", id);
  const d = n?.launch;
  if (
    !n ||
    !d ||
    n.status !== "sent" ||
    n.retired ||
    d.closed ||
    (d.recipient.startsWith("dm:") ? !ts || n.ts !== ts : ts !== undefined) ||
    d.recipient !== recipient(db)
  )
    throw Error("Draft unavailable or already handled.");
  if (action === "dismiss") {
    d.closed = "dismissed";
    db.notify("Draft dismissed. Nothing started.");
  } else {
    const { p, reviewer } = validate(db, d);
    const t = make(
      db,
      p,
      { text: d.prompt, criteria: [d.prompt] },
      d.agent,
      d.scope !== "inspect",
      { reviewer, draftBase: d.head },
    );
    d.closed = t.id;
    db.notify(describe(t), { ref: ref(t) });
  }
  db.put("notice", id, n);
  db.log("draft-closed", id, { result: d.closed });
}

export function remoteDraft(db: Store, id: string, text: string) {
  const match = /^(start|dismiss) draft ([a-f0-9]{12})$/.exec(text);
  const options =
    match && id.startsWith("remote:") && db.meta("link-owner")
      ? db.all("notice").filter((n) => n.launch && shortCode(n.id) === match[2])
      : [];
  if (!match || options.length !== 1)
    throw Error("Use the exact draft command in your paired Slack DM.");
  decideDraft(db, options[0].id, match[1] === "start" ? "start" : "dismiss");
  return true;
}

function draftUrl(draft: Draft) {
  const [, team, , channel] = draft.recipient.split(":");
  return `https://app.slack.com/client/${team}/${channel}`;
}
function expired(db: Store, d: Draft) {
  return d.expires <= Date.now() || d.epoch !== (db.meta("halt-epoch") ?? "");
}

function draftState(db: Store, n: Notice, d: Draft) {
  if (d.closed) return d.closed.startsWith("R-") ? "confirmed" : d.closed;
  if (expired(db, d)) return "expired";
  const project = db.get("project", d.project);
  if (!project || project.paused || project.updated !== d.updated) return "changed";
  if (n.status === "unknown" || d.receipt === "unknown") return "unknown";
  if (n.status === "pending") return "pending";
  if (n.status === "sending") return "sending";
  if (d.recipient.startsWith("mac:")) return d.receipt === "posted" ? "posted" : "forwarded";
  return n.status === "sent" && n.ts ? "posted" : "unknown";
}

export function draftFeed(db: Store, notices: Notice[]) {
  if (db.meta("revoked")) return [];
  let target: string;
  try {
    target = recipient(db);
  } catch {
    return [];
  }
  const rows = notices
    .flatMap((n) => {
      const d = n.launch;
      if (!d || d.recipient !== target) return [];
      const state = draftState(db, n, d);
      const open = !d.closed && !expired(db, d);
      const task = state === "confirmed" ? d.closed : undefined;
      return [
        {
          id: n.id,
          project: d.project,
          title: redact(d.prompt).replace(/\s+/g, " ").slice(0, 140),
          agent: d.agent,
          scope: d.scope,
          head: d.head.slice(0, 8),
          expires: d.expires,
          state,
          open,
          task,
          url: draftUrl(d),
        },
      ];
    })
    .reverse();
  return [...rows.filter((r) => r.open), ...rows.filter((r) => !r.open).slice(0, 6)];
}

function ownedDraft(db: Store, input: unknown) {
  const n = db.get("notice", z.uuid().parse(input));
  if (!n?.launch || db.meta("revoked") || n.launch.recipient !== recipient(db))
    throw Error("This draft isn’t available in the current Slack profile.");
  return { n, d: n.launch };
}

export function withdrawDraft(db: Store, input: unknown) {
  return db.tx(() => {
    const { n, d } = ownedDraft(db, input);
    if (d.closed || expired(db, d))
      throw Error("Draft already closed. Check Tasks for any work that started.");
    d.closed = "withdrawn";
    if (n.status === "pending") n.status = "canceled";
    db.put("notice", n.id, n);
    db.log("draft-withdrawn", n.id, { project: d.project });
    return "Draft withdrawn. Any copy in Slack can no longer start work.";
  });
}

export function reopenDraft(db: Store, input: unknown) {
  const { d } = ownedDraft(db, input);
  if (d.closed?.startsWith("R-") || (!d.closed && !expired(db, d)))
    throw Error("Check the existing task or withdraw the active draft first.");
  const next = prepareDraft(db, d.project);
  if (
    !next.agents.some((x) => x.agent === d.agent) ||
    (d.scope === "team" && next.agents.length !== 2)
  )
    throw Error("Restore the original subscription settings or prepare a new task.");
  if (d.scope !== "inspect" && !next.writes)
    throw Error("Proposals are disabled. Review project access first.");
  return { ...next, prompt: d.prompt, agent: d.agent, scope: d.scope, previous: d.head };
}
