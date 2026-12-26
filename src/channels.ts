import { createServer } from "node:http";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { mode } from "./auth.js";
import type { Owner, Store } from "./store.js";

export const channels = z.enum(["telegram", "discord", "teams"]);
export type Channel = z.infer<typeof channels>;
const numeric = z.string().regex(/^\d{1,22}$/);
const schema = z.object({
  id: z.string().min(1).max(200),
  text: z.string().min(1).max(8000),
  at: z.number().finite(),
});
export function incoming(db: Store, owner: Owner, event: unknown) {
  const msg = schema.safeParse(event);
  if (!msg.success || Math.abs(Date.now() - msg.data.at) > 300000 || !db.meta("channel-owner"))
    return false;
  const { id, text, at } = msg.data;
  return db.receive(owner, { id: `${owner.team}:${id}`, text, received: at });
}
export function bind(db: Store, o: Owner) {
  if (
    db.meta("revoked") ||
    db.meta("link-owner") ||
    process.env.SLACK_BOT_TOKEN ||
    process.env.SLACK_APP_TOKEN ||
    process.env.RELAY_OPENAI_API_KEY ||
    process.env.RELAY_GEMINI_API_KEY ||
    (process.env.RELAY_CHAT_APIS && process.env.RELAY_CHAT_APIS !== "off") ||
    mode("codex") !== "subscription" ||
    mode("claude") !== "subscription"
  )
    throw Error("Use a separate subscription-only profile without Slack or API access.");
  db.tx(() => {
    const old = db.meta<Owner>("owner");
    if (
      (old &&
        (!db.meta("channel-owner") ||
          old.user !== o.user ||
          old.channel !== o.channel ||
          old.team !== o.team)) ||
      (!old &&
        (db.meta("pair") ||
          db.all("notice").length ||
          db.all("task").length ||
          db.all("conversation").length))
    )
      throw Error("Choose a fresh profile for this channel and owner.");
    db.put("meta", "owner", o);
    db.put("meta", "channel-owner", o);
  });
}
export type Adapter = {
  owner: Owner;
  start(): Promise<void>;
  stop(): void;
  poll(): Promise<void>;
  send(text: string): Promise<void>;
};
async function api(url: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw Error("Channel unavailable");
  return r.json();
}
function telegram(db: Store, user: string): Adapter {
  numeric.parse(user);
  const token = z
    .string()
    .regex(/^\d+:[\w-]+$/)
    .parse(process.env.RELAY_TELEGRAM_TOKEN);
  const owner = { team: "telegram", channel: user, user };
  const call = async (action: string, body: unknown) => {
    const response = await api(`https://api.telegram.org/bot${token}/${action}`, body);
    if (response.ok !== true) throw Error("Telegram failed");
    return response.result;
  };
  return {
    owner,
    async start() {
      await call("getMe", {});
    },
    stop() {},
    async poll() {
      const events = await call("getUpdates", {
        offset: db.meta("telegram-offset") ?? 0,
        timeout: 1,
        allowed_updates: ["message"],
      });
      for (const item of events) {
        const e = item.message;
        if (
          e?.chat?.type === "private" &&
          !e.from?.is_bot &&
          String(e.from?.id) === user &&
          String(e.chat.id) === user
        )
          incoming(db, owner, { id: String(item.update_id), text: e.text, at: e.date * 1000 });
        db.put("meta", "telegram-offset", item.update_id + 1);
      }
    },
    async send(text) {
      await call("sendMessage", {
        chat_id: user,
        text,
        link_preview_options: { is_disabled: true },
      });
    },
  };
}
function discord(db: Store, user: string): Adapter {
  numeric.parse(user);
  const channel = numeric.parse(process.env.RELAY_DISCORD_DM);
  const owner = { team: "discord", channel, user };
  const url = `https://discord.com/api/v10/channels/${channel}`;
  const headers = {
    Authorization: `Bot ${z.string().min(10).parse(process.env.RELAY_DISCORD_TOKEN)}`,
  };
  return {
    owner,
    async start() {
      const info = await api(url, undefined, headers);
      if (info.type !== 1 || info.recipients?.length !== 1 || info.recipients[0].id !== user)
        throw Error("Expected a private Discord DM with configured user.");
    },
    stop() {},
    async poll() {
      const rows = await api(`${url}/messages?limit=30`, undefined, headers);
      for (const e of rows.reverse()) {
        if (
          e.author?.id !== user ||
          e.author.bot ||
          e.guild_id ||
          e.webhook_id ||
          e.type !== 0 ||
          e.channel_id !== channel ||
          e.edited_timestamp
        )
          continue;
        incoming(db, owner, { id: e.id, text: e.content, at: Date.parse(e.timestamp) });
      }
    },
    async send(text) {
      for (const content of text.match(/[\s\S]{1,1900}/gu) ?? [])
        await api(
          `${url}/messages`,
          { content, allowed_mentions: { parse: [] }, flags: 4 },
          headers,
        );
    },
  };
}
function teams(db: Store, user: string): Adapter {
  const app = z.string().uuid().parse(process.env.RELAY_TEAMS_APP);
  const secret = z.string().min(10).parse(process.env.RELAY_TEAMS_SECRET);
  const tenant = z.string().uuid().parse(process.env.RELAY_TEAMS_TENANT);
  const channel = z.string().min(5).parse(process.env.RELAY_TEAMS_DM);
  const service = z
    .string()
    .regex(/^https:\/\/smba\.trafficmanager\.net\/[a-zA-Z0-9-]+\/$/)
    .parse(process.env.RELAY_TEAMS_SERVICE);
  const owner = { team: `teams-${tenant}`, channel, user };
  const keys = createRemoteJWKSet(new URL("https://login.botframework.com/v1/.well-known/keys"));
  const server = createServer(async (req, res) => {
    try {
      if (
        req.method !== "POST" ||
        req.url !== "/teams/messages" ||
        !req.headers.authorization?.startsWith("Bearer ")
      )
        throw Error();
      const { payload, protectedHeader } = await jwtVerify(
        req.headers.authorization.slice(7),
        keys,
        {
          algorithms: ["RS256"],
          issuer: "https://api.botframework.com",
          audience: app,
          requiredClaims: ["exp", "nbf", "serviceurl"],
        },
      );
      if (payload.serviceurl !== service) throw Error();
      const jwk = keys.jwks()?.keys.find((k) => k.kid === protectedHeader.kid);
      if (
        !jwk ||
        ("endorsements" in jwk &&
          (!Array.isArray(jwk.endorsements) || !jwk.endorsements.includes("msteams")))
      )
        throw Error();
      let raw = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        raw += part;
        if (raw.length > 64000) throw Error();
      }
      const e = JSON.parse(raw);
      if (
        e.serviceUrl !== service ||
        e.channelId !== "msteams" ||
        e.type !== "message" ||
        e.conversation?.conversationType !== "personal" ||
        e.channelData?.tenant?.id !== tenant ||
        e.conversation.id !== channel ||
        e.from?.id !== user
      )
        throw Error();
      incoming(db, owner, { text: e.text, id: e.id, at: Date.parse(e.timestamp) });
      res.writeHead(200).end();
    } catch {
      res.writeHead(403).end();
    }
  });
  return {
    owner,
    async start() {
      const port = z.coerce
        .number()
        .int()
        .min(1024)
        .max(65535)
        .parse(process.env.RELAY_TEAMS_PORT || 3978);
      await new Promise<void>((ok, fail) => {
        server.once("error", fail);
        server.listen(port, "127.0.0.1", ok);
      });
    },
    stop() {
      server.close();
    },
    async poll() {},
    async send(text) {
      const response = await fetch(
        `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
        {
          method: "POST",
          body: new URLSearchParams({
            grant_type: "client_credentials",
            client_id: app,
            client_secret: secret,
            scope: "https://api.botframework.com/.default",
          }),
          redirect: "error",
          signal: AbortSignal.timeout(12000),
        },
      );
      if (!response.ok) throw Error("Teams app unavailable");
      const access = z
        .string()
        .min(12)
        .parse((await response.json()).access_token);
      await api(
        `${service}v3/conversations/${encodeURIComponent(channel)}/activities`,
        { type: "message", text, textFormat: "plain" },
        { Authorization: `Bearer ${access}` },
      );
    },
  };
}
export function channelAdapter(db: Store, channel: Channel) {
  try {
    const user = z.string().min(1).parse(process.env.RELAY_CHANNEL_USER);
    return { telegram, discord, teams }[channel](db, user);
  } catch {
    throw Error("Incomplete channel settings. See docs/integrations.md.");
  }
}
export async function exchangeChannel(db: Store, adapter: Adapter) {
  await adapter.poll();
  if (db.meta("revoked")) return;
  const notice = db
    .all("notice")
    .find((n) => n.status === "pending" && !n.upload && n.due <= Date.now());
  if (!notice) return;
  db.put("notice", notice.id, { ...notice, status: "sending" });
  try {
    await adapter.send(notice.text);
    db.put("notice", notice.id, { ...notice, status: "sent" });
  } catch {
    db.put("notice", notice.id, { ...notice, status: "unknown" });
    throw Error("Uncertain delivery");
  }
}
