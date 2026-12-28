import type { Hooks, Session } from "./agent.js";
import { Capacity, chatConfig, mode, Unavailable } from "./auth.js";
import { apiChat, type ChatLine } from "./chat-api.js";
import { type Message, redact, type Journal as Store, uid } from "./journal.js";
import { contextFor } from "./memory.js";

export const startChat = (s: string) =>
  /^(?:new|start(?: a)?(?: new)?)(?: chat| conversation)?(?: with)?\s+(claude[ -]code|chatgpt|codex|claude|chief)(?=\s|$|[|:])\s*(?:about\s+|:\s*)?([\s\S]*)$/i.exec(
    s,
  );
const labels = {
  chief: "Chief of Staff · OpenAI API",
  chatgpt: "ChatGPT · OpenAI API",
  claude: "Claude · Anthropic API",
  codex: "Codex · subscription",
  "claude-code": "Claude Code · subscription",
};
export type Provider = keyof typeof labels;
export type Conversation = Session & {
  provider: Provider;
  title: string;
  updated: number;
  history?: ChatLine[];
  source?: string;
};
export type Turn = {
  id: string;
  conversation: string;
  text: string;
  thread?: string;
  state: "queued" | "running" | "capacity" | "uncertain" | "blocked" | "done" | "discarded";
  answer?: string;
  at: number;
  attempt?: number;
};
export const chatHelp =
  "Send “new Codex Trip | Plan a weekend” or use Claude Code, ChatGPT or Claude. ChatGPT and Claude require paid APIs. Reply in the Slack thread or send “continue Trip | Make it shorter”. Send “conversations” to switch.";
export function createChat(provider: Provider, title: string): Conversation {
  return {
    id: `C-${uid().slice(0, 8)}`,
    provider,
    title: redact(title).replace(/\s+/g, " ").trim().slice(0, 80) || "Untitled",
    updated: Date.now(),
  };
}
function heading(c: Conversation) {
  return `${c.id} · ${labels[c.provider]} · ${c.title}${c.history ? " · export copy" : ""}`;
}
function available(provider: Provider) {
  if (provider === "codex" || provider === "claude-code") {
    if (mode(provider === "codex" ? "codex" : "claude") !== "subscription")
      throw new Unavailable("Conversation mode requires subscription login. No API fallback.");
  } else chatConfig(provider);
}
function pending(t: Turn) {
  return t.state !== "done" && t.state !== "discarded";
}
export function listChats(db: Store) {
  const latest = new Map<string, string>();
  for (const t of db.all("turn"))
    if (pending(t) && !latest.has(t.conversation)) latest.set(t.conversation, t.state);
  return [
    ...db
      .all("conversation")
      .map((c) => ({ at: c.updated, text: `${heading(c)} · ${latest.get(c.id) ?? "ready"}` })),
    ...db.all("task").map((t) => ({
      at: t.updated,
      text: `${t.id} · ${t.agent === "claude" ? "Claude Code" : "Codex"} · ${t.project} · ${t.state}`,
    })),
  ]
    .sort((a, b) => b.at - a.at)
    .map((x) => x.text);
}
function post(db: Store, c: Conversation, text: string, thread?: string, answer = false) {
  const body = redact(text);
  for (let i = 0; i < body.length; i += 2400)
    db.notify(`${heading(c)}\n${body.slice(i, i + 2400)}`, {
      thread,
      conversation: c.id,
      answerStart: answer && i === 0,
    });
}
export function routeChat(db: Store, m: Message, demo: boolean) {
  const s = m.text.trim();
  const bound = m.thread ? db.meta<string>(`chat-ts:${m.thread}`) : undefined;
  const start = startChat(s);
  const next =
    /^continue\s+([^|]+?)\s*\|\s*([\s\S]*)$/i.exec(s) ??
    /^(?:continue\s+)?(C-[a-f0-9]{8})\s+([\s\S]+)$/i.exec(s);
  const control = /^(history|retry|discard)\s+(C-[a-f0-9]{8})$/i.exec(s);
  const list = /^(?:list )?(?:conversations|chats|sessions)(?:\s+(\d+))?$/i.exec(s);
  const say = (text: string) => {
    db.notify(text, { thread: m.thread });
    return true;
  };
  if (
    !bound &&
    !start &&
    !next &&
    !control &&
    !list &&
    !/^(?:new (?!task\b)|continue\b|C-[a-f0-9]{8}\b|history\b)/i.test(s)
  )
    return false;
  if (m.thread && !bound) return say("Start or select a chat in the main DM.");
  if (s.length > 8000 || redact(s) !== s || s.includes("[redacted]"))
    return say("Remove secrets or shorten this message. Nothing sent.");
  if (bound && /^(?:mac\s|continue R-|R-[0-9a-f]{8}\b)/i.test(s))
    return say("Use the main DM to switch tasks or send Mac commands.");
  if (list) {
    const offset = (Math.max(1, Number(list[1] || 1)) - 1) * 12;
    const rows = listChats(db);
    return say(
      [
        rows.slice(offset, offset + 12).join("\n") || "No conversations on this page.",
        rows.length > offset + 12 ? `More · conversations ${offset / 12 + 2}` : "",
        chatHelp,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  let c: Conversation | undefined,
    prompt = "";
  if (start) {
    if (bound) return say("Start a new conversation in the main DM.");
    const provider = start[1].toLowerCase().replace(" ", "-") as Provider;
    const rest = start[2],
      bar = rest.indexOf("|");
    prompt = rest.slice(bar + 1).trim();
    c = createChat(provider, bar < 0 ? prompt.slice(0, 42) : rest.slice(0, bar));
  } else {
    const name = (control?.[2] ?? next?.[1] ?? bound)?.trim().toLowerCase();
    if (!name) return say(chatHelp);
    const matches = db
      .all("conversation")
      .filter((x) =>
        /^c-[0-9a-f]{8}$/.test(name) ? x.id.toLowerCase() === name : x.title.toLowerCase() === name,
      );
    if (matches.length !== 1)
      return say("Choose one conversation by ID. Send “conversations” for the list.");
    c = matches[0];
    if (bound && bound !== c.id)
      return say("That ID belongs to another conversation. Switch in the main DM.");
    prompt = next ? next[2].trim() : s;
  }
  const chat = c;
  const turns = db.all("turn").filter((t) => t.conversation === chat.id);
  const first = turns.find(pending);
  const op = control?.[1].toLowerCase();
  if (op === "history") {
    const history = [
      ...(chat.history ?? []).map((x) => `${x.role} · ${x.content}`),
      ...turns
        .filter((t) => t.state === "done")
        .flatMap((t) => [`You · ${t.text}`, `Reply · ${t.answer}`]),
    ];
    post(
      db,
      chat,
      history.slice(-6).join("\n").slice(-4800) || "No saved messages in Relay yet.",
      m.thread,
    );
    return true;
  }
  if (op) {
    if (!first || ["queued", "running"].includes(first.state))
      return say(`No stopped turn for ${c.id}`);
    resolveTurn(db, first, op === "retry" ? "retry" : "discard");
    return say(`${c.id} · ${first.state}`);
  }
  if (!prompt) return say(chatHelp);
  if (first && !["queued", "running"].includes(first.state))
    return say(`${c.id} is ${first.state}. Inspect first, then retry ${c.id} or discard ${c.id}.`);
  if (!demo)
    try {
      available(c.provider);
    } catch (e) {
      return say(e instanceof Unavailable ? e.message : "Check chat configuration.");
    }
  if (start && db.get("conversation", c.id)) return say("ID already in use. Please send again.");
  queueMessage(db, c, m, prompt, !!(start || first));
  return true;
}
// Call with the owner's receipt transaction open. Dashboard text is always literal.
export function queueMessage(
  db: Store,
  c: Conversation,
  m: Message,
  prompt: string,
  announce: boolean,
) {
  if (db.get("turn", m.id)) throw Error("Message already recorded. Refresh your chat.");
  c.updated = Date.now();
  db.put("conversation", c.id, c);
  db.put("turn", m.id, {
    id: m.id,
    conversation: c.id,
    text: prompt,
    at: c.updated,
    state: "queued",
    thread: m.thread,
  });
  if (m.ts && !m.thread) db.put("meta", `chat-ts:${m.ts}`, c.id);
  db.log("chat-queued", c.id, { id: m.id, provider: c.provider });
  if (announce) post(db, c, "Queued. Reply in this thread or use the ID.", m.thread);
}

// Keep the query aligned with the partial outstanding_turns index.
export function pendingTurns(db: Store): Turn[] {
  return db.db
    .prepare(
      "SELECT value FROM records WHERE kind='turn' AND json_extract(value,'$.state') NOT IN ('done','discarded') ORDER BY rowid",
    )
    .all()
    .map((row) => JSON.parse(String(row.value)));
}

export function heldChats(db: Store, queue = pendingTurns(db)) {
  const first = new Map<string, Turn>();
  for (const t of queue) if (!first.has(t.conversation)) first.set(t.conversation, t);
  return [...first.values()].flatMap((t) => {
    const c = db.get("conversation", t.conversation);
    if (!c || t.state === "running" || t.state === "queued") return [];
    const why =
      t.state === "uncertain"
        ? "Delivery uncertain. Check the provider before retrying."
        : t.state === "capacity"
          ? "Waiting for capacity. Retry when available."
          : "Check the login and session before retrying.";
    return [{ id: c.id, title: c.title, provider: c.provider, state: t.state, why, at: t.at }];
  });
}
export function resolveTurn(db: Store, t: Turn, action: "retry" | "discard") {
  if (
    !["blocked", "capacity", "uncertain"].includes(t.state) ||
    db.meta("halt") ||
    db.meta("revoked")
  )
    throw Error("Chat no longer available for this action.");
  t.state = action === "retry" ? "queued" : "discarded";
  db.put("turn", t.id, t);
  db.log(`chat-${action}`, t.conversation, { id: t.id });
}

function stopped(db: Store, t: Turn, reason: string) {
  db.put("turn", t.id, t);
  db.log(`chat-${t.state}`, t.conversation, { id: t.id });
  const id = t.conversation;
  post(
    db,
    db.get("conversation", id)!,
    `${reason} · ${t.state}. Later messages wait. Inspect before “retry ${id}” (may duplicate a request) or “discard ${id}”.`,
    t.thread,
  );
}
export function recoverChats(db: Store) {
  db.tx(() => {
    for (const t of db.all("turn"))
      if (t.state === "running")
        stopped(db, { ...t, state: "uncertain" }, "Interrupted with unknown outcome");
  });
}
export class ChatQueue {
  active = new Map<string, { abort: AbortController; done: Promise<void> }>();
  constructor(
    readonly db: Store,
    readonly demo = false,
    readonly native?: (c: Conversation, prompt: string, h: Hooks) => Promise<string>,
  ) {}
  tick(slots = Number(process.env.RELAY_CONCURRENCY || 3)) {
    if (this.db.meta("halt")) {
      for (const a of this.active.values()) a.abort.abort();
      return;
    }
    const seen = new Set<string>();
    for (const t of pendingTurns(this.db)) {
      if (this.active.size >= slots) break;
      if (seen.has(t.conversation)) continue;
      seen.add(t.conversation);
      if (t.state !== "queued" || this.active.has(t.conversation)) continue;
      const abort = new AbortController();
      t.state = "running";
      t.attempt = (t.attempt ?? 0) + 1;
      const claimed = this.db.tx(() => {
        if (this.db.meta("halt") || this.db.get("turn", t.id)?.state !== "queued") return false;
        this.db.put("turn", t.id, t);
        this.db.log("chat-start", t.conversation, { id: t.id });
        return true;
      });
      if (!claimed) continue;
      const done = this.perform(t, abort).finally(() => this.active.delete(t.conversation));
      this.active.set(t.conversation, { abort, done });
    }
  }
  async idle() {
    await Promise.all([...this.active.values()].map((x) => x.done));
  }
  async perform(t: Turn, abort: AbortController) {
    const db = this.db,
      c = db.get("conversation", t.conversation)!;
    const timer = setTimeout(() => abort.abort(), 180000);
    const hooks: Hooks = {
      signal: abort.signal,
      heartbeat() {},
      async shell() {
        throw Error("Tools disabled");
      },
      ack(session, turn) {
        db.tx(() => {
          if (
            !session ||
            !turn ||
            (c.session && c.session !== session) ||
            db.all("task").some((x) => x.session === session) ||
            db.all("conversation").some((x) => x.id !== c.id && x.session === session)
          )
            throw Error("Session mismatch");
          c.session = session;
          db.put("conversation", c.id, c);
          db.log("chat-ack", c.id, { id: t.id, session, turn });
        });
      },
    };
    try {
      let answer: string,
        note = "";
      if (this.demo) answer = `Simulated reply · ${t.text}`;
      else {
        available(c.provider);
        const notes = contextFor(db, c.provider, c.id);
        if (c.provider === "codex" || c.provider === "claude-code") {
          if (!this.native) throw new Unavailable("Subscription conversations run on the Mac.");
          answer = await this.native(
            c,
            `Reply conversationally, without tools.${notes}\n\n${t.text}`,
            hooks,
          );
        } else {
          const r = await apiChat(db, c, { ...t, text: t.text + notes }, abort.signal);
          answer = r.answer;
          note = `${r.model + (r.trimmed ? " · older context omitted" : "")}\n`;
        }
      }
      abort.signal.throwIfAborted();
      db.tx(() => {
        t.answer = redact(answer);
        t.state = "done";
        c.updated = Date.now();
        db.put("conversation", c.id, c);
        db.put("turn", t.id, t);
        db.log("chat-done", c.id, { id: t.id });
        post(db, c, note + t.answer, t.thread, true);
      });
    } catch (e) {
      t.state =
        e instanceof Capacity ? "capacity" : e instanceof Unavailable ? "blocked" : "uncertain";
      db.tx(() =>
        stopped(
          db,
          t,
          e instanceof Capacity || e instanceof Unavailable
            ? e.message
            : "Could not confirm the provider result. Check login, model and session locally.",
        ),
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
