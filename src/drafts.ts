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

function recipient(db: Store) {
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
    agents: agents
      .sort((a, b) => Number(!!b.ready) - Number(!!a.ready))
      .map(({ agent, ready, limited }) => ({ agent, ready: !!ready, limited })),
  };
}
function validate(db: Store, d: Draft) {
  const p = projectFor(db, d.project);
  if (
    d.closed ||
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
    const draft = { ...fields, expires: Date.now() + 600000 };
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
      "",
      draft.scope === "inspect"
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
    const [, team, , channel] = draft.recipient.split(":");
    return {
      url: `https://app.slack.com/client/${team}/${channel}`,
      expires: draft.expires,
      remote,
    };
  });
}

// Called just before delivery. A delayed or superseded draft must not leak into another DM.
export function deliverable(db: Store, n: Notice) {
  if (!n.launch) return true;
  try {
    validate(db, n.launch);
    return true;
  } catch {
    db.tx(() => {
      db.put("notice", n.id, {
        ...n,
        status: "sent",
        retired: true,
        launch: { ...n.launch!, closed: "expired" },
      });
      db.log("draft-expired", n.id);
    });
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
