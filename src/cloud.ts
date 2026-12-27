import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { DurableObjectNamespace, DurableObjectState } from "@cloudflare/workers-types";
import { z } from "zod";
import { usage } from "./auth.js";
import {
  ChatQueue,
  createChat,
  listChats,
  recoverChats,
  routeChat,
  startChat,
} from "./chat-core.js";
import { historyControl, prune } from "./history.js";
import { Journal, type Message, type Notice, type Owner, redact, type Sql } from "./journal.js";
import { exchange, request as exchangeSchema, identity, routeMac } from "./mailbox.js";
import { memoryControl } from "./memory.js";
import { halt, safetyControl } from "./safety.js";
import { slackReturn } from "./slack-return.js";

export type Bindings = {
  HUB: DurableObjectNamespace;
  RELAY_SLACK_OWNER: string;
  RELAY_CLOUD_TOKEN: string;
  RELAY_DEVICE_TOKENS?: string;
  SLACK_SIGNING_SECRET: string;
  SLACK_BOT_TOKEN: string;
};
const imported = z.strictObject({
  owner: z.string(),
  source: z.string().regex(/^[\w-]{1,128}$/),
  provider: z.enum(["chatgpt", "claude"]),
  title: z.string().max(80),
  history: z
    .array(z.strictObject({ role: z.enum(["assistant", "user"]), content: z.string().min(1) }))
    .min(1),
});
const eventSchema = z.object({
  type: z.literal("event_callback"),
  team_id: z.string().min(1),
  event_id: z.string().min(1),
  event: z.object({
    type: z.literal("message"),
    channel_type: z.literal("im"),
    channel: z.string().regex(/^D[A-Z0-9]+$/),
    user: z.string().min(1),
    text: z.string().min(1),
    ts: z.string().regex(/^\d+\.\d+$/),
    thread_ts: z.string().optional(),
    bot_id: z.never().optional(),
    subtype: z.never().optional(),
  }),
});
function same(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
function deny() {
  return new Response("Forbidden", { status: 403 });
}
function ok() {
  return new Response("ok");
}
export default {
  async fetch(req: Request, env: Bindings) {
    const path = new URL(req.url).pathname;
    if (req.method === "GET" && path === "/slack/oauth/return")
      return slackReturn(new URL(req.url));
    if (req.method !== "POST" || !["/slack/events", "/exchange", "/import"].includes(path))
      return new Response(null, { status: 404 });
    if (!/^T[A-Z0-9]+:[UW][A-Z0-9]+$/.test(env.RELAY_SLACK_OWNER) || !env.SLACK_BOT_TOKEN)
      return deny();
    const slack = path === "/slack/events";
    const auth = req.headers.get("authorization") ?? "";
    let device: string | undefined;
    if (!slack) {
      if (!/^[a-f0-9]{64}$/.test(env.RELAY_CLOUD_TOKEN)) return deny();
      if (!same(auth, `Bearer ${env.RELAY_CLOUD_TOKEN}`)) {
        if (path !== "/exchange" || !env.RELAY_DEVICE_TOKENS) return deny();
        try {
          const entries = Object.entries(
            z
              .record(z.string(), z.string().regex(/^[a-f0-9]{64}$/))
              .parse(JSON.parse(env.RELAY_DEVICE_TOKENS)),
          );
          const matches = entries.filter(([, token]) => same(auth, `Bearer ${token}`));
          if (matches.length !== 1) return deny();
          device = matches[0][0];
        } catch {
          return deny();
        }
      }
    }
    const limit = slack ? 100000 : 500000;
    if (Number(req.headers.get("content-length")) > limit) return deny();
    const raw = await req.text();
    if (raw.length > limit) return deny();
    if (slack) {
      const stamp = req.headers.get("x-slack-request-timestamp") ?? "";
      if (
        !env.SLACK_SIGNING_SECRET ||
        !/^\d{10}$/.test(stamp) ||
        Math.abs(Date.now() / 1000 - Number(stamp)) > 300
      )
        return deny();
      const mac = createHmac("sha256", env.SLACK_SIGNING_SECRET)
        .update(`v0:${stamp}:${raw}`)
        .digest("hex");
      if (!same(req.headers.get("x-slack-signature") ?? "", `v0=${mac}`)) return deny();
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return deny();
    }
    if (slack) {
      const challenge = z
        .object({ type: z.literal("url_verification"), challenge: z.string() })
        .safeParse(body).data;
      if (challenge) return Response.json({ challenge: challenge.challenge });
      const parsed = eventSchema.safeParse(body).data;
      if (!parsed || `${parsed.team_id}:${parsed.event.user}` !== env.RELAY_SLACK_OWNER)
        return ok();
      body = parsed;
    } else if (!(path === "/import" ? imported : exchangeSchema).safeParse(body).success)
      return deny();
    if (path === "/exchange" && exchangeSchema.parse(body).device !== device) return deny();
    const hub = env.HUB.get(env.HUB.idFromName("personal"));
    return hub.fetch(`https://relay.internal${path}`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
};

class EdgeJournal extends Journal {
  db: Sql;
  constructor(readonly state: DurableObjectState) {
    super();
    const sql = state.storage.sql;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS records(kind TEXT,id TEXT,value TEXT NOT NULL,PRIMARY KEY(kind,id))",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,at INTEGER,kind TEXT,subject TEXT,data TEXT)",
    );
    sql.exec(
      "CREATE INDEX IF NOT EXISTS pending_mail ON records(kind) WHERE kind='mail' AND json_extract(value,'$.state')='pending'",
    );
    sql.exec(
      "CREATE INDEX IF NOT EXISTS pending_notice ON records(kind) WHERE kind='notice' AND json_extract(value,'$.status')='pending'",
    );
    this.db = {
      prepare: (query) => ({
        get: (...args) => sql.exec(query, ...args).toArray()[0],
        all: (...args) => sql.exec(query, ...args).toArray(),
        run: (...args) => sql.exec(query, ...args),
      }),
    };
  }
  tx<T>(fn: () => T) {
    return this.state.storage.transactionSync(fn);
  }
}

const help =
  "Try “new Codex Trip | Plan a weekend” or “new Claude Code Review | Explain retries”. These wait for your Mac. Optional paid chats use “new ChatGPT”, “new Claude” or “new Chief”. Send “conversations”, “usage”, “mac queue” or “mac status”.";
function remoteChats(db: Journal) {
  return db.db
    .prepare(
      "SELECT id,value FROM records WHERE kind='meta' AND id LIKE 'remote:C-%' ORDER BY rowid DESC",
    )
    .all()
    .map((x) => ({ id: String(x.id).slice(7), title: String(JSON.parse(String(x.value))) }));
}
export function routeCloud(db: Journal, m: Message) {
  if (safetyControl(db, m, true)) return;
  const text = m.text.trim();
  const notify = (s: string) => db.notify(s, { thread: m.thread });
  if (!text || text.length > 8000 || text.includes("[redacted]") || redact(text) !== text)
    return notify("Shorten your message or remove secrets. Nothing dispatched.");
  const mac = (s: string) => routeMac(db, { ...m, thread: undefined, text: `mac ${s}` }, true);
  if (m.thread) {
    if (db.meta(`chat-ts:${m.thread}`)) return routeChat(db, m, false);
    if (db.meta(`worker-chat:${m.thread}`)) return routeMac(db, m, true);
    const remote = db.meta<string>(`remote-ts:${m.thread}`);
    if (remote) {
      if (/^(?:new |start |continue |mac |C-|R-)/i.test(text))
        return notify("Switch conversations from the main DM.");
      return mac(`continue ${remote} | ${text}`);
    }
    return notify("Unlinked thread. Use the main DM with the conversation ID.");
  }
  if (/^(?:home|menu|open relay|show (?:me )?(?:my )?workspace)[.!?]*$/i.test(text)) {
    const last = db.meta<number>("link-last");
    const queued = db.all("mail").filter((x) => x.state === "pending").length;
    const recent = [
      ...remoteChats(db).map((c) => `${c.title} · Mac · ${c.id}`),
      ...listChats(db),
    ].slice(0, 5);
    return notify(
      [
        "Relay · cloud-assisted",
        last && Date.now() - last < 45000 ? "Mac recently connected" : "Mac offline or unknown",
        "While away, check the queue or browse chats here. Subscription work waits for your Mac. Paid chats require explicit configuration and selection.",
        `Last Mac contact · ${last ? new Date(last).toISOString() : "never"}`,
        `${queued} waiting for your Mac. Local work runs after reconnection.`,
        "For projects send “mac status”. To start a subscription chat send “new Codex Ideas | Plan a launch”.",
        ...recent,
        "Reply in an existing thread or send “conversations” to find a chat.",
      ].join("\n"),
    );
  }
  if (/^(?:devices$|machines$|on [a-z][a-z0-9-]+\s*\|)/i.test(text)) return routeMac(db, m, true);
  if (
    /^(?:why did we |use the same design direction |(?:put everything else on hold and )?focus on |confirm (?:focus|design) |outcomes?\b|(?:start|stop) outcome |prepare change |get .+ ready for (?:a )?launch|timeline |inbox$|what happened while i was away|finish whatever is closest|take what we discussed|what[’\x27]s preventing us|handoff C-[a-f0-9]+ to .+ on |suggested notes|(?:keep|dismiss) note |read (?:vercel|figma|linear|notion|calendar|sentry|posthog)\b)/i.test(
      text,
    )
  )
    return mac(text);
  if (memoryControl(db, m, true)) return;
  if (
    /^(?:how(?:['’]s| is) everything going|how are (?:all )?(?:my |the )?projects (?:going|doing)|what should i do next|(?:actually,? )?make it simpler|which version was better|compare versions|(?:keep working on|continue work on|let['’]s work on) .+)[.!?]*$/i.test(
      text,
    )
  )
    return mac(text);
  if (
    /^(?:build|implement|have) .+\b(?:claude|codex)\b.+\b(?:codex|claude)\b.+review\b/i.test(text)
  )
    return mac(text);
  if (
    /^(?:team|address|after|schedule|schedules|unschedule|automations|route|insights|templates?|github|workflow|privacy|metrics|visuals|checkpoints?|rollback|ask local|ask sandbox|ask plugin)\b/i.test(
      text,
    )
  )
    return mac(text);
  if (
    historyControl(db, m, (prompt) => {
      routeCloud(db, { ...m, text: prompt });
    })
  )
    return;
  if (/^(?:briefing|what happened overnight[?]?)$/i.test(text)) return mac("briefing");
  if (/^identity$/i.test(text))
    return notify(`Set RELAY_LINK_OWNER on your Mac to ${identity(db)}`);
  if (/^help$/i.test(text)) return notify(help);
  if (/^(?:status|mac queue)$/i.test(text)) return mac("queue");
  if (/^mac(?:\s|$)/i.test(text)) return routeMac(db, m, true);
  const list = /^(?:list )?(?:conversations|chats|sessions)(?:\s+(\d+))?$/i.exec(text);
  if (list) {
    const page = Math.max(1, Number(list[1]) || 1);
    const rows = [...listChats(db), ...remoteChats(db).map((c) => `${c.id} · Mac · ${c.title}`)];
    return notify(
      `${(rows.slice((page - 1) * 12, page * 12).join("\n") || "No chats on this page.") + (rows.length > page * 12 ? `\nMore · conversations ${page + 1}` : "")}\nSend “mac conversations” for all local sessions.`,
    );
  }
  const start = startChat(text);
  if (start && /^(codex|claude[ -]code)$/i.test(start[1])) return mac(text);
  if (!start && /^(?:continue\s+|history\s+|discard\s+|retry\s+|C-)/i.test(text)) {
    const target =
      /^(?:(?:continue|history|discard|retry)\s+)?(C-[0-9a-f]{8})\b/i.exec(text)?.[1] ??
      /^continue\s+([^|]+)\|/i.exec(text)?.[1].trim();
    if (target) {
      const lower = target.toLowerCase();
      const match = (x: { id: string; title: string }) =>
        (/^c-[a-f0-9]{8}$/.test(lower) ? x.id : x.title).toLowerCase() === lower;
      const matches = remoteChats(db).filter(match);
      if (matches.length) {
        if (matches.length !== 1 || db.all("conversation").some(match))
          return notify(
            "Ambiguous conversation. Use a unique ID or “mac continue C-ID | message”.",
          );
        const end = text.indexOf("|");
        return mac(
          end > 0 && /^continue\s/i.test(text)
            ? `continue ${matches[0].id} ${text.slice(end)}`
            : text.replace(target, matches[0].id),
        );
      }
    }
  }
  if (
    /^(?:continue\s+)?R-[a-f0-9]{8}\b|^(?:ask|tell|have) (?:codex|claude)\b|^(?:approve|reject|accept|pause|retry|resume|cancel|details|diff|waive|reassign) R-/i.test(
      text,
    )
  )
    return mac(text);
  if (routeChat(db, m, false)) return;
  if (/^(?:usage|quota)$|\b(?:how much|spent today|close to its limit)\b/i.test(text))
    return notify(`${usage(db)}\nFor subscription usage and project status send “mac usage”.`);
  return notify(`${help} For project work, send “mac Ask Codex to review Pine”.`);
}

export function ingest(db: Journal, event: z.infer<typeof eventSchema>) {
  return db.tx(() => {
    const e = event.event;
    const sender = { team: event.team_id, user: e.user, channel: e.channel };
    const owner = db.meta<Owner>("owner");
    if (
      owner &&
      (owner.channel !== sender.channel || owner.user !== sender.user || owner.team !== sender.team)
    )
      return false;
    const id = event.event_id;
    if (db.meta(`done:${id}`)) return false;
    if (!owner) db.put("meta", "owner", sender);
    routeCloud(db, {
      id,
      text: redact(e.text).slice(0, 8001),
      received: Math.floor(Number(e.ts) * 1000),
      ts: e.ts,
      thread: e.thread_ts,
    });
    db.put("meta", `done:${id}`, true);
    db.log("dm", id);
    return true;
  });
}

async function post(db: Journal, n: Notice, token: string) {
  n.status = "sending";
  n.attempts++;
  db.put("notice", n.id, n);
  try {
    const response = await fetch("https://slack.com/api/chat.postMessage", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        channel: db.meta<Owner>("owner")!.channel,
        thread_ts: n.thread,
        text: "Relay · private update",
        unfurl_links: false,
        unfurl_media: false,
        blocks: [{ type: "section", text: { type: "plain_text", text: n.text } }],
      }),
    });
    if (response.status >= 300 && response.status < 400) throw Error("Slack redirect refused");
    if (response.status === 429 && n.attempts < 5) {
      n.status = "pending";
      n.due = Date.now() + Math.max(1, Number(response.headers.get("retry-after")) || 10) * 1000;
      db.put("notice", n.id, n);
      return;
    }
    const { ts } = z
      .object({ ok: z.literal(true), ts: z.string().min(1) })
      .parse(await response.json());
    db.tx(() => {
      if (n.conversation) db.put("meta", `chat-ts:${ts}`, n.conversation);
      if (n.remoteChat && n.remoteDevice)
        db.put("meta", `worker-chat:${ts}`, { chat: n.remoteChat, device: n.remoteDevice });
      else if (n.remoteChat) db.put("meta", `remote-ts:${ts}`, n.remoteChat);
      db.put("notice", n.id, { ...n, status: "sent", ts });
    });
  } catch {
    db.put("notice", n.id, { ...n, status: "unknown" });
  }
}
export class RelayHub {
  private active?: ChatQueue;
  readonly db: EdgeJournal;
  constructor(
    readonly state: DurableObjectState,
    readonly env: Bindings,
  ) {
    this.db = new EdgeJournal(state);
  }
  private authorized() {
    const owner = this.db.meta<Owner>("owner");
    return owner && `${owner.team}:${owner.user}` === this.env.RELAY_SLACK_OWNER;
  }
  async fetch(req: Request) {
    const payload = await req.json();
    const path = new URL(req.url).pathname;
    const fingerprint = createHash("sha256")
      .update(this.env.RELAY_CLOUD_TOKEN || "")
      .digest("hex");
    if (
      (path === "/import" || path === "/exchange") &&
      this.db.meta("revoked-link") === fingerprint
    )
      return deny();
    if (new URL(req.url).pathname === "/import") {
      const input = imported.parse(payload);
      if (!this.authorized() || input.owner !== identity(this.db)) return deny();
      const id = this.db.tx(() => {
        const source = `${input.provider}/${input.source}`;
        const prev = this.db.all("conversation").find((x) => x.source === source);
        if (prev) return prev.id;
        const c = createChat(input.provider, input.title);
        if (this.db.get("conversation", c.id)) throw Error("ID conflict");
        this.db.put("conversation", c.id, {
          ...c,
          source,
          history: input.history.map((x) => ({ ...x, content: redact(x.content) })),
        });
        this.db.log("chat-import", c.id, { provider: c.provider, copy: true });
        return c.id;
      });
      return Response.json({ id });
    }
    if (new URL(req.url).pathname === "/exchange") {
      if (!this.authorized()) return deny();
      const request = exchangeSchema.parse(payload);
      if (request.owner !== identity(this.db)) return deny();
      const result = exchange(this.db, request, true, request.device);
      if (request.replies.length || this.pending()) await this.wake();
      return Response.json(result);
    }
    const event = eventSchema.parse(payload);
    if (`${event.team_id}:${event.event.user}` !== this.env.RELAY_SLACK_OWNER) return deny();
    const e = event.event;
    if (!e.thread_ts && /^revoke mac confirm$/i.test(e.text.trim())) {
      if (!this.authorized() || this.db.meta<Owner>("owner")?.channel !== e.channel) return deny();
      this.db.tx(() => {
        const key = `done:${event.event_id}`;
        if (this.db.meta(key)) return;
        this.db.put("meta", key, true);
        this.db.put("meta", "revoked-link", fingerprint);
        halt(this.db);
        this.db.notify(
          "Mac link revoked. Stop the local worker separately. Rotate RELAY_CLOUD_TOKEN on both hosts before reconnecting.",
        );
        this.db.log("revoked", "mac");
      });
    } else ingest(this.db, event);
    if (this.db.meta("halt")) this.active?.tick(0);
    await this.wake();
    return ok();
  }
  private pending() {
    return this.db.db
      .prepare(
        "SELECT value FROM records WHERE kind='notice' AND json_extract(value,'$.status')='pending' ORDER BY rowid LIMIT 1",
      )
      .get()?.value;
  }
  private async wake() {
    const now = Date.now();
    const scheduled = await this.state.storage.getAlarm();
    if (scheduled === null || scheduled > now + 2000) await this.state.storage.setAlarm(now + 50);
  }
  async alarm() {
    if (!this.authorized() || !this.env.SLACK_BOT_TOKEN) return;
    // Durable Objects serialize alarm invocations. Arm a watchdog before external I/O.
    const storage = this.state.storage,
      db = this.db;
    await storage.setAlarm(Date.now() + 125000);
    recoverChats(db);
    prune(db);
    db.db
      .prepare(
        "UPDATE records SET value=json_set(value,'$.status','unknown') WHERE kind='notice' AND json_extract(value,'$.status')='sending'",
      )
      .run();
    const raw = this.pending();
    if (raw) {
      const n: Notice = JSON.parse(String(raw));
      if (n.due <= Date.now()) await post(db, n, this.env.SLACK_BOT_TOKEN);
      await storage.setAlarm(Math.max(Date.now() + 1050, n.due));
      return;
    }
    const queue = new ChatQueue(db);
    this.active = queue;
    queue.tick(1);
    if (queue.active.size) {
      await queue.idle();
      await storage.setAlarm(Date.now() + 50);
    } else await storage.deleteAlarm();
  }
}
