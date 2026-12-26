import { App, LogLevel, SocketModeReceiver } from "@slack/bolt";
import { day } from "./auth.js";
import { briefing } from "./history.js";
import { current } from "./state.js";
import { errorText, key, type Owner, type Ref, type Store } from "./store.js";
import { voice } from "./voice.js";
export function dm(
  db: Store,
  team: string,
  id: string,
  e: {
    user?: string;
    bot_id?: string;
    subtype?: string;
    channel: string;
    channel_type?: string;
    text?: string;
    thread_ts?: string;
    ts: string;
  },
) {
  if (
    !team ||
    !id ||
    !e.user ||
    e.bot_id ||
    e.subtype ||
    !e.text ||
    e.channel_type !== "im" ||
    !e.channel.startsWith("D")
  )
    return false;
  return db.receive(
    { team, user: e.user, channel: e.channel },
    { id, ts: e.ts, text: e.text, thread: e.thread_ts, received: Math.floor(Number(e.ts) * 1000) },
  );
}
export function slack(db: Store) {
  const receiver = new SocketModeReceiver({
    appToken: process.env.SLACK_APP_TOKEN!,
    logLevel: LogLevel.ERROR,
  });
  for (const state of [
    "connected",
    "disconnected",
    "reconnecting",
    "connecting",
    "disconnecting",
  ]) {
    receiver.client.on(state, () => db.put("meta", "connection", { state, at: Date.now() }));
  }
  const app = new App({
    receiver,
    token: process.env.SLACK_BOT_TOKEN,

    logLevel: LogLevel.ERROR,
    clientOptions: { retryConfig: { retries: 0 }, rejectRateLimitedCalls: true, timeout: 15000 },
  });
  app.event("message", async ({ body, event }) => {
    if (event.subtype === "file_share") {
      await voice(db, body.team_id, body.event_id, event);
      return;
    }
    dm(db, body.team_id, body.event_id, event);
  });
  app.action(/^relay_/, async ({ ack, body, action }) => {
    await ack();
    if (
      body.type !== "block_actions" ||
      !body.team ||
      !body.channel ||
      !body.message ||
      action.type !== "button" ||
      !("action_id" in action)
    )
      return;
    const r = db.meta<Ref>(`click:${body.message.ts}:${action.value}`);
    if (!r || key(r) !== action.value) return;
    const text = action.action_id.slice(6);
    if (
      ![
        "approve",
        "reject",
        "accept",
        "details",
        "changes",
        "pause",
        "resume",
        "screenshot",
      ].includes(text)
    )
      return;
    db.receive(
      { team: body.team.id, user: body.user.id, channel: body.channel.id },
      {
        id: `button:${key(r)}:${text}:${action.action_ts}`,
        ref: r,
        text,
        received: Date.now(),
      },
    );
  });
  app.error(async (e) => {
    db.log("slack-error", "socket", errorText(e));
  });
  return app;
}
export function clock(now: number) {
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: process.env.RELAY_TZ || "Asia/Tokyo",
  }).format(now);
  const from = process.env.RELAY_QUIET_FROM || "21:00",
    until = process.env.RELAY_QUIET_UNTIL || "08:00";
  return {
    time,
    quiet: from > until ? time >= from || time < until : time >= from && time < until,
  };
}
export function digest(db: Store, now: number) {
  const { time, quiet } = clock(now);
  for (const [label, at] of [
    ["Morning", process.env.RELAY_MORNING ?? "09:00"],
    ["Evening", process.env.RELAY_EVENING ?? "18:00"],
  ]) {
    const id = label + day(now);
    if (!at || quiet || time < at || db.meta(id)) continue;
    db.put("meta", id, true);
    if (
      db
        .all("task")
        .some((t) => !["accepted", "canceled"].includes(t.state) || day(t.updated) === day(now))
    )
      db.notify(`${label} briefing\n${briefing(db, now)}`, { routine: true });
  }
}
export async function flush(db: Store, app: App) {
  const owner = db.meta<Owner>("owner");
  if (!owner) return;
  const channel = owner.channel;
  const now = Date.now();
  digest(db, now);
  const { quiet } = clock(now);
  const notices = db.all("notice");
  for (const n of notices) {
    if (n.status === "sent" && n.ts && n.ref && !current(db, n.ref) && !n.retired) {
      n.retired = true;
      db.put("notice", n.id, n);
      try {
        await app.client.chat.update({
          channel,
          ts: n.ts,
          text: "Earlier update",
          blocks: [
            { type: "section", text: { type: "plain_text", text: `${n.text}\n· Superseded` } },
          ],
        });
      } catch {
        db.log("update-failed", n.id);
      }
      continue;
    }
    if (n.status !== "pending" || n.due > now || (n.routine && quiet)) continue;
    if ((n.routine || n.upload) && n.ref && !current(db, n.ref)) {
      db.put("notice", n.id, { ...n, status: "sent", retired: true });
      continue;
    }
    // Related reviews share a post. Each button still carries its own decision key.
    const group = [
      n,
      ...(n.batch
        ? notices
            .filter(
              (other) =>
                other !== n &&
                other.status === "pending" &&
                other.batch === n.batch &&
                other.ref &&
                current(db, other.ref) &&
                other.attempts === 0,
            )
            .slice(0, 4)
        : []),
    ];
    const blocks = group.flatMap((item) => {
      const decision = item.ref && db.get("decision", key(item.ref));
      const buttons =
        decision && !decision.closed && decision.expires > now ? decision.options : [];
      return [
        { type: "section" as const, text: { type: "plain_text" as const, text: item.text } },
        ...(buttons.length
          ? [
              {
                type: "actions" as const,
                elements: buttons.map((b) => ({
                  type: "button" as const,
                  action_id: `relay_${b}`,
                  text: {
                    type: "plain_text" as const,
                    text: b === "changes" ? "Request changes" : b[0].toUpperCase() + b.slice(1),
                  },
                  value: key(item.ref!),
                })),
              },
            ]
          : []),
      ];
    });
    db.tx(() => {
      for (const item of group) {
        item.status = "sending";
        item.attempts++;
        db.put("notice", item.id, item);
      }
    });
    try {
      if (n.upload) {
        if (n.ref && process.env.RELAY_SLACK_SCREENSHOTS !== "1")
          throw Error("Screenshots disabled");
        await app.client.files.uploadV2({ channel_id: channel, file: n.upload, filename: n.text });
      } else {
        const res = await app.client.chat.postMessage({
          channel,
          thread_ts: n.thread,
          text: "Relay · private update",
          unfurl_links: false,
          unfurl_media: false,
          blocks,
        });
        if (!res.ts) throw Error("Missing timestamp");
        n.ts = res.ts;
      }
      db.tx(() => {
        for (const item of group) {
          const ts = n.ts;
          if (ts && item.conversation) db.put("meta", `chat-ts:${ts}`, item.conversation);
          if (ts && item.remote) db.put("meta", `mac-ts:${ts}`, true);
          if (item.ref && ts) {
            db.put("meta", `click:${ts}:${key(item.ref)}`, item.ref);
            if (group.length === 1) db.put("meta", `ts:${ts}`, item.ref);
            const d = db.get("decision", key(item.ref));
            if (d) db.put("decision", key(item.ref), { ...d, ts });
          }
          item.status = "sent";
          db.put("notice", item.id, { ...item, ts, retired: group.length > 1 });
        }
      });
    } catch (e) {
      const retry = (e as { retryAfter?: number }).retryAfter;
      for (const n of group) {
        n.status = retry && n.attempts < 5 ? "pending" : "unknown";
        n.due = Date.now() + Math.max(Number(retry || 0), 2 ** n.attempts) * 1000;
        db.put("notice", n.id, n);
        db.log(`delivery-${n.status}`, n.id, errorText(e));
      }
      break;
    }
  }
}
