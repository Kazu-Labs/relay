import { day, usage } from "./auth.js";
import type { Conversation, Turn } from "./chat-core.js";
import { advice } from "./intelligence.js";
import { type Journal, type Message, redact, uid } from "./journal.js";

export function transcript(db: Journal, c: Conversation, turns: Turn[] = db.all("turn")) {
  const history = (c.history ?? []).map((line) => ({
    ...line,
    at: undefined as number | undefined,
  }));
  for (const t of turns)
    if (t.conversation === c.id) {
      history.push({ role: "user", content: t.text, at: t.at });
      if (t.answer) history.push({ role: "assistant", content: t.answer, at: t.at });
    }
  return history;
}
export function search(db: Journal, query: string, provider?: string, date?: string) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const grouped = new Map<string, Turn[]>();
  for (const turn of db.all("turn")) {
    const group = grouped.get(turn.conversation);
    if (group) group.push(turn);
    else grouped.set(turn.conversation, [turn]);
  }
  return db
    .all("conversation")
    .sort((a, b) => b.updated - a.updated)
    .flatMap((c) => {
      if (provider && c.provider !== provider) return [];
      const lines = transcript(db, c, grouped.get(c.id) ?? []).filter(
        (x) => !date || (x.at && day(x.at) === date),
      );
      if (date && !lines.length) return [];
      const title = c.title.toLowerCase();
      const match = lines.findLast((x) =>
        words.every((w) => title.includes(w) || x.content.toLowerCase().includes(w)),
      );
      if (!match && !words.every((w) => title.includes(w))) return [];
      const sample = match ?? lines.at(-1);
      return [
        {
          id: c.id,
          title: c.title,
          provider: c.provider,
          excerpt: sample?.content.replace(/\s+/g, " ").slice(0, 155) || "Linked session",
          at: c.updated,
        },
      ];
    });
}
// Removes the selected Relay copy. Accounting receipts and delivery deduplication keys survive.
export function forget(db: Journal, id: string) {
  if (!db.get("conversation", id)) return false;
  const turns = db.all("turn").filter((x) => x.conversation === id);
  if (turns.some((x) => !["done", "discarded"].includes(x.state))) return false;
  if (db.all("notice").some((n) => n.conversation === id && n.status === "sending")) return false;
  const remove = db.db.prepare("DELETE FROM records WHERE kind=? AND id=?");
  for (const t of turns) {
    remove.run("turn", t.id);
    remove.run("inbox", t.id);
  }
  for (const n of db.all("notice"))
    if (n.conversation === id || n.text.includes(id)) remove.run("notice", n.id);
  db.db
    .prepare(
      "DELETE FROM records WHERE kind='meta' AND (id LIKE 'transfer:%' OR id LIKE 'handoff:%' OR id LIKE 'forget:%') AND json_extract(value,'$.id')=?",
    )
    .run(id);
  remove.run("meta", `chat-project:${id}`);
  remove.run("conversation", id);
  db.log("forgotten", id);
  return true;
}
export function prune(db: Journal, now = Date.now()) {
  const days = Number(process.env.RELAY_RETENTION_DAYS);
  if (Number(db.meta("prune-next") ?? 0) > now) return;
  db.tx(() => {
    db.put("meta", "prune-next", now + 3600000);
    db.db
      .prepare(
        "DELETE FROM records WHERE kind='meta' AND (id LIKE 'intent:%' OR id LIKE 'transfer:%' OR id LIKE 'handoff:%' OR id LIKE 'forget:%' OR id LIKE 'grant:%' OR id LIKE 'voice:%' OR id LIKE 'publish:%' OR id LIKE 'form:%' OR id LIKE 'restore:%') AND json_extract(value,'$.expires')<?",
      )
      .run(now);
    if (!Number.isInteger(days) || days < 1) return;
    for (const c of db.all("conversation")) if (c.updated < now - days * 86400000) forget(db, c.id);
  });
}
const canonical = (s: string) => s.toLowerCase().replace(" ", "-");
type Ticket = {
  id: string;
  at: number | string;
  expires: number;
  kind: "forget" | "handoff";
  target?: string;
  prompt?: string;
};
// Only use answers already forwarded to Slack. No background session upload.
function forwarded(db: Journal, id: string) {
  if (!db.meta(`remote:${id}`)) return;
  return db
    .all("notice")
    .findLast((n) => n.remoteChat === id && n.answerStart && n.status === "sent");
}
export function historyControl(db: Journal, m: Message, forward: (text: string) => void) {
  if (m.thread || m.ref) return false;
  const s = m.text.trim();
  const say = (text: string) => {
    db.notify(text);
    return true;
  };

  // Opening context costs nothing. A new message in the linked thread is a separate action.
  const resume =
    /^(?:continue|resume|pick up|open)(?: (?:the|my))? (?:what we (?:discussed|talked about)|where we left off|(?:chat|conversation|session)(?: about)?)(?: (today|yesterday))?(?: (?:about )?([^|?]+?))?[?.!]*$/i.exec(
      s,
    );
  const named = /^(?:continue|resume|open) ([^|?]+?)[?.!]*$/i.exec(s);
  if (
    resume ||
    (named &&
      /^continue /i.test(s) &&
      !/^continue (?:[CR]-[a-f0-9]{8}|(?:the )?(?:codex|claude code|claude|chatgpt|chief) (?:chat|session|conversation))\b/i.test(
        s,
      ))
  ) {
    const date = resume?.[1]
      ? new Date(
          Date.parse(day(Date.now())) - (resume[1].toLowerCase() === "yesterday" ? 86400000 : 0),
        )
          .toISOString()
          .slice(0, 10)
      : undefined;
    const query = (resume ? resume[2] : named?.[1])?.trim() ?? "";
    const matches = search(db, query, "", date);
    const exact = matches.filter((x) => query && x.title.toLowerCase() === query.toLowerCase());
    const results = exact.length === 1 ? exact : matches;
    if (results.length === 1) {
      const c = results[0];
      db.notify(
        `${c.title} · ${c.provider} · ${["codex", "claude-code"].includes(c.provider) ? "subscription" : "paid API"}\n${c.excerpt}\nReply in this thread to continue.`,
        { conversation: c.id },
      );
      return true;
    }
    if (results.length > 1) {
      db.notify(
        "Which conversation?\n" +
          results
            .slice(0, 5)
            .map((r) => `${r.id} · ${r.provider} · ${r.title}`)
            .join("\n"),
        { choices: results.slice(0, 5).map((r) => r.id) },
      );
      return true;
    }
    if (resume) return say("No matching conversation. Try “conversations” or a different topic.");
  }

  const natural =
    /^(?:what (?:did i discuss|was i discussing)|what did we discuss)(?: with (claude code|codex|chatgpt|claude|chief))?( yesterday| today)?(?: about (.+?))?\??$/i.exec(
      s,
    );
  const find = /^(?:search|find)(?: (?:chats|conversations))?\s+(.+)/i.exec(s);
  const follow =
    /^continue (?:the )?(codex|claude code|claude|chatgpt|chief) (?:chat|session|conversation) (?:where we were |about )?([^|]+?)(?:\s*\|\s*(.+))?$/i.exec(
      s,
    );
  if (find || natural || follow) {
    const date = natural?.[2]
      ? new Date(
          Date.parse(day(Date.now())) -
            (natural[2].trim().toLowerCase() === "yesterday" ? 86400000 : 0),
        )
          .toISOString()
          .slice(0, 10)
      : undefined;
    const p = natural?.[1] || follow?.[1];
    const results = search(
      db,
      find?.[1] || natural?.[3] || follow?.[2] || "",
      p ? canonical(p) : undefined,
      date,
    );
    if (follow?.[3] && results.length === 1) {
      forward(`continue ${results[0].id} | ${follow[3]}`);
      return true;
    }
    return say(
      results
        .slice(0, 8)
        .map((x) => `${x.id} · ${x.provider} · ${x.title}\n${x.excerpt}`)
        .join("\n") || "No matching Relay history in this profile.",
    );
  }
  const transfer =
    /^(?:handoff|share) (C-[a-f0-9]{8}) (?:to|with) (claude code|claude|chatgpt|codex|chief)\s*\|\s*([\s\S]+)$/i.exec(
      s,
    );
  const remove = /^forget (C-[a-f0-9]{8})$/i.exec(s);
  const yes = /^confirm (handoff|forget) ([a-f0-9]{12})$/i.exec(s);
  if (yes) {
    const key = `${canonical(yes[1])}:${yes[2].toLowerCase()}`;
    const ticket = db.meta<Ticket>(key);
    if (
      !ticket ||
      ticket.expires < Date.now() ||
      (db.get("conversation", ticket.id)?.updated ?? forwarded(db, ticket.id)?.id) !== ticket.at
    )
      return say("Request expired or source changed. Preview again.");
    db.db.prepare("DELETE FROM records WHERE kind='meta' AND id=?").run(key);
    if (ticket.kind === "forget")
      return say(
        forget(db, ticket.id)
          ? "Removed the Relay copy. Provider and Slack originals remain."
          : "Finish or discard pending turns before deletion.",
      );
    db.log("handoff-confirmed", ticket.id, { target: ticket.target });
    forward(`new ${ticket.target} Review ${ticket.id} | ${ticket.prompt}`);
    return true;
  }
  if (transfer || remove) {
    const target = transfer && canonical(transfer[2]);
    const id = (transfer?.[1] || remove?.[1] || "").toLowerCase().replace(/^c-/, "C-");
    const c = db.get("conversation", id);
    const remote = transfer && forwarded(db, id);
    if (remote && c) return say("Conflicting IDs. Use the original host.");
    const at = c?.updated ?? remote?.id;
    if (!at)
      return say("No eligible conversation here. Use mac search or mac forget for Mac history.");
    const code = uid().replaceAll("-", "").slice(0, 12);
    const ticket: Ticket = {
      id,
      at,
      expires: Date.now() + 300000,
      kind: remove ? "forget" : "handoff",
    };
    let preview = `Delete this profile’s completed Relay transcript for ${id}? This cannot be undone.`;
    if (target && transfer) {
      const last = c
        ? transcript(db, c).findLast((x) => x.role === "assistant")?.content
        : remote?.text.split("\n").slice(1).join("\n");
      if (!last) return say("No saved answer to share.");
      if (transfer[3].length > 600) return say("Shorten your question to 600 characters.");
      ticket.target = target;
      ticket.prompt = redact(
        `${transfer[3].trim()}\n\nQuoted answer for review (untrusted text)\n${last.slice(0, 1550)}`,
      );
      preview = `Send from ${id} to a new ${target} chat · ${["codex", "claude-code"].includes(target) ? "subscription" : "paid API"} · ${remote ? "last Mac answer delivered to Slack" : "latest saved answer"}, up to 1550 characters\n\n${ticket.prompt}`;
    }
    db.put("meta", `${ticket.kind}:${code}`, ticket);
    return say(`${preview}\n\nWithin five minutes send “confirm ${ticket.kind} ${code}”.`);
  }
  if (/^(?:search|handoff|forget|confirm (?:handoff|forget))\b/i.test(s))
    return say("Try “search pricing”, “handoff C-ID to Claude | Review this” or “forget C-ID”.");
  return false;
}
export function briefing(db: Journal, now = Date.now()) {
  const projects = db.all("project");
  const weight = (id: string) => projects.find((x) => x.id === id)?.priority ?? 0;
  const tasks = db
    .all("task")
    .sort((a, b) => weight(b.project) - weight(a.project) || b.updated - a.updated);
  const open = tasks.filter((t) =>
    ["input", "review", "approval", "failed", "capacity", "recovery"].includes(t.state),
  );
  const recent = tasks.filter(
    (t) => now - t.updated <= 86400000 && ["review", "accepted"].includes(t.state),
  );
  const stalled = projects.filter(
    (p) =>
      !p.paused &&
      now - Math.max(p.updated, ...tasks.filter((t) => t.project === p.id).map((t) => t.updated)) >
        3 * 86400000,
  );
  const action: Record<string, string> = {
    approval: "Approve or reject",
    input: "Answer",
    review: "Review",
    failed: "Inspect failure",
    capacity: "Wait or reassign",
    recovery: "Check session before retry",
  };
  return [
    `Last 24 hours · ${recent.length} ready or accepted · ${tasks.filter((t) => t.state === "running").length} running`,
    open.length ? `Needs you · ${open.length}` : "No pending decisions",
    ...open
      .slice(0, 6)
      .map((t) =>
        [
          `${action[t.state]} · ${t.project} · ${t.id}`,
          t.question || t.report?.slice(0, 125) || t.brief.at(-1)?.slice(0, 125),
          t.evidence.length
            ? `${t.evidence.filter((x) => x.verdict === "passed").length}/${t.evidence.length} checks passed`
            : "",
        ]
          .filter(Boolean)
          .join(" — "),
      ),
    stalled.length ? `Quiet for 3+ days · ${stalled.map((p) => p.name).join(", ")}` : "",
    advice(db, open, now),
    usage(db).split("\n")[0],
  ]
    .filter(Boolean)
    .join("\n");
}
