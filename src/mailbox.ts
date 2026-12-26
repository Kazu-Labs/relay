import { z } from "zod";
import { type Message, type Owner, redact, type Journal as Store, uid } from "./journal.js";
export const owner = z.string().regex(/^[A-Z0-9]+:[A-Z0-9]+:D[A-Z0-9]+$/);
const letter = z.object({
  id: z.string().uuid(),
  text: z.string().min(1).max(8000),
  received: z.number(),
});
export type Mail = z.infer<typeof letter> & {
  state: "pending" | "delivered" | "expired" | "canceled";
};
export const request = z.object({
  owner,
  track: z.array(z.uuid()).max(20).optional(),
  ack: z.array(z.string().uuid()).max(20),
  replies: z
    .array(
      z.object({
        id: z.string().uuid(),
        text: z.string().max(2800),
        chat: z
          .string()
          .regex(/^C-[a-f0-9]{8}$/)
          .optional(),
        title: z.string().max(80).optional(),
        answerStart: z.boolean().optional(),
      }),
    )
    .max(20),
});
export const response = z.object({
  owner,
  receipts: z
    .array(
      z.object({
        id: z.uuid(),
        state: z.enum(["waiting", "posted", "unknown"]),
      }),
    )
    .max(20)
    .optional(),
  commands: z.array(letter).max(20),
  haltEpoch: z.string().optional(),
  locked: z.boolean().optional(),
});
export function identity(db: Store) {
  const o = db.meta<Owner>("owner");
  if (!o) throw Error("Pair Slack first");
  return owner.parse([o.team, o.user, o.channel].join(":"));
}
export function routeMac(db: Store, m: Message, enabled = process.env.RELAY_MAC_LINK === "1") {
  const match = /^mac(?:\s+([\s\S]+))?$/i.exec(m.text.trim());
  const remote = m.thread && db.meta(`mac-ts:${m.thread}`);
  if (!match && !remote) return false;
  const say = (s: string) => {
    db.notify(s, { thread: m.thread, remote: true });
    return true;
  };
  if (m.thread && !remote) return say("Use the main DM for Mac commands.");
  if (!enabled || !db.meta("owner")) return say("Mac forwarding is disabled on this host.");
  const text = match?.[1]?.trim();
  if (!text || /^mac\b/i.test(text))
    return say("Use “mac conversations” then “mac continue C-ID | message” or “mac status”.");
  if (redact(text) !== text || text.includes("[redacted]") || m.text.length > 8000)
    return say("Remove secrets or shorten this message.");
  if (/^queue$/i.test(text)) {
    const last = db.meta<number>("link-last");
    const pending = db.all("mail").filter((x) => x.state === "pending");
    return say(
      `Mac last connected · ${last && Date.now() - last < 45000 ? "recent" : "offline or unknown"} · ${last ? new Date(last).toISOString() : "never"}\nPending · ${pending.map((x) => x.id).join(", ") || "none"}\nMac work waits up to 24h. This host can answer queue requests and run only its own configured services. No automatic provider switch.`,
    );
  }
  if (/^unqueue\s+/i.test(text)) {
    const item = db.get("mail", text.split(/\s+/)[1]);
    if (item?.state !== "pending" || db.meta(`offered:${item.id}`))
      return say("Unknown or already offered to the worker. Check mac status.");
    db.put("mail", item.id, { ...item, state: "canceled" });
    return say(`Canceled ${item.id}`);
  }
  const id = uid();
  db.put("mail", id, { id, text, received: m.received, state: "pending" });
  return say(`Queued for your Mac · ${id} · waits until connected, up to 24h. Check “mac queue”.`);
}
// Both the restricted SSH command and authenticated Worker use this mailbox.
export function exchange(db: Store, value: unknown, enabled = process.env.RELAY_MAC_LINK === "1") {
  const req = request.parse(value);
  return db.tx(() => {
    if (!enabled || identity(db) !== req.owner) throw Error("Mac link disabled or owner mismatch");
    const now = Date.now();
    db.put("meta", "link-last", now);
    for (const reply of req.replies) {
      if (db.meta(`forward:${reply.id}`)) continue;
      if (reply.chat) db.put("meta", `remote:${reply.chat}`, reply.title ?? reply.chat);
      const noticeId = db.notify(`Mac · ${reply.text}`, {
        remote: true,
        remoteChat: reply.chat,
        answerStart: reply.answerStart,
      });
      db.put("meta", `forward:${reply.id}`, noticeId);
    }
    // Only a timestamp from Slack proves that a post was accepted. An old
    // boolean deduplication marker cannot provide that evidence.
    const receipts = req.track?.flatMap((id) => {
      const key = db.meta(`forward:${id}`);
      const n = typeof key === "string" ? db.get("notice", key) : undefined;
      if (!n?.remote) return [];
      const state =
        n.status === "sent" && n.ts
          ? ("posted" as const)
          : n.status === "pending" || n.status === "sending"
            ? ("waiting" as const)
            : ("unknown" as const);
      return [{ id, state }];
    });
    const commands: z.infer<typeof letter>[] = [];
    const pending = db.db
      .prepare(
        "SELECT value FROM records WHERE kind='mail' AND json_extract(value,'$.state')='pending' ORDER BY rowid",
      )
      .all();
    let resumed = 0;
    for (const row of pending) {
      const mail: Mail = JSON.parse(String(row.value));
      if (req.ack.includes(mail.id) && db.meta(`offered:${mail.id}`)) {
        if (now - mail.received >= 45000) resumed++;
        mail.state = "delivered";
      } else if (now - mail.received > 86400000) {
        mail.state = "expired";
        db.notify(
          `Mac request ${mail.id} expired without confirmed delivery. Check Mac status before resending.`,
          { remote: true },
        );
      } else if (!db.meta("halt") && commands.length < 20) {
        db.put("meta", `offered:${mail.id}`, true);
        commands.push(letter.parse(mail));
      }
      if (mail.state !== "pending") db.put("mail", mail.id, mail);
    }
    if (resumed)
      db.notify(
        `Your Mac is back online. It received ${resumed} waiting request(s). Send “mac status” to check progress.`,
        { remote: true },
      );
    return {
      owner: req.owner,
      ...(receipts ? { receipts } : {}),
      commands,
      haltEpoch: db.meta<string>("halt-epoch"),
      locked: !!db.meta("halt"),
    };
  });
}
