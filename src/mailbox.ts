import { z } from "zod";
import { type Message, type Owner, redact, type Journal as Store, uid } from "./journal.js";
export const owner = z.string().regex(/^[A-Z0-9]+:[A-Z0-9]+:D[A-Z0-9]+$/);
export const deviceName = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,23}$/)
  .refine((s) => !["mac", "default", "constructor", "prototype"].includes(s));
const letter = z.object({
  id: z.string().uuid(),
  text: z.string().min(1).max(8000),
  received: z.number(),
});
export type Mail = z.infer<typeof letter> & {
  device?: string;
  state: "pending" | "delivered" | "expired" | "canceled";
};
export const request = z.object({
  device: deviceName.optional(),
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
  device: deviceName.optional(),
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
export function devices(db: Store) {
  const rows = db.db
    .prepare("SELECT id,value FROM records WHERE kind='meta' AND id LIKE 'device-last:%'")
    .all();
  const pending = db.all("mail").filter((m) => m.state === "pending");
  const all = [
    { name: "mac", at: db.meta<number>("link-last") ?? 0 },
    ...rows.map((r) => ({ name: String(r.id).slice(12), at: Number(r.value) })),
  ];
  return all.map((x) => ({
    ...x,
    online: Date.now() - x.at < 45000,
    waiting: pending.filter((m) => (m.device ?? "mac") === x.name).length,
  }));
}
export function routeMac(db: Store, m: Message, enabled = process.env.RELAY_MAC_LINK === "1") {
  const reply = m.thread && db.meta<{ chat: string; device?: string }>(`worker-chat:${m.thread}`);
  if (reply) {
    if (/^(?:on |mac |new |start |continue |C-|R-)/i.test(m.text.trim())) {
      db.notify("Switch workers or chats from the main DM.", { thread: m.thread });
      return true;
    }
    return routeMac(
      db,
      {
        ...m,
        thread: undefined,
        text: `${reply.device ? `on ${reply.device} |` : "mac"} continue ${reply.chat} | ${m.text}`,
      },
      enabled,
    );
  }
  const named = /^on ([a-z][a-z0-9-]+)\s*\|\s*([\s\S]+)$/i.exec(m.text.trim());
  const device = named?.[1].toLowerCase();
  const list = /^(devices|machines)$/i.test(m.text.trim());
  const match = /^mac(?:\s+([\s\S]+))?$/i.exec(m.text.trim());
  const remote = m.thread && db.meta(`mac-ts:${m.thread}`);
  if (!match && !remote && !named && !list) return false;
  const say = (s: string) => {
    db.notify(s, { thread: m.thread, remote: true });
    return true;
  };
  if (m.thread && !remote) return say("Use the main DM for Mac commands.");
  if (!enabled || !db.meta("owner")) return say("Mac forwarding is disabled on this host.");
  if (list)
    return say(
      `${devices(db)
        .map(
          (x) =>
            `${x.name} · ${x.online ? "recent" : "offline or unknown"} · ${x.waiting} queued · ${x.at ? new Date(x.at).toISOString() : "never connected"}`,
        )
        .join("\n")}\nSend on NAME | status. No automatic rerouting.`,
    );
  if (device && (!deviceName.safeParse(device).success || !db.meta(`device-last:${device}`)))
    return say("Unknown worker. Send devices and choose a linked machine.");
  const text = named?.[2].trim() ?? match?.[1]?.trim();
  if (device && /^(?:on |devices$|machines$|mac\b)/i.test(text ?? ""))
    return say("Specify a single machine and request.");
  if (!text || /^mac\b/i.test(text))
    return say("Use “mac conversations” then “mac continue C-ID | message” or “mac status”.");
  if (redact(text) !== text || text.includes("[redacted]") || m.text.length > 8000)
    return say("Remove secrets or shorten this message.");
  if (/^queue$/i.test(text)) {
    const last = db.meta<number>(device ? `device-last:${device}` : "link-last");
    const pending = db.all("mail").filter((x) => x.state === "pending" && x.device === device);
    return say(
      `${device ?? "Mac"} last connected · ${last && Date.now() - last < 45000 ? "recent" : "offline or unknown"} · ${last ? new Date(last).toISOString() : "never"}\nPending · ${pending.map((x) => x.id).join(", ") || "none"}\nMac work waits up to 24h. This host can answer queue requests and run only its own configured services. No automatic provider switch.`,
    );
  }
  if (/^unqueue\s+/i.test(text)) {
    const item = db.get("mail", text.split(/\s+/)[1]);
    if (item?.state !== "pending" || item.device !== device || db.meta(`offered:${item.id}`))
      return say("Unknown or already offered to the worker. Check mac status.");
    db.put("mail", item.id, { ...item, state: "canceled" });
    return say(`Canceled ${item.id}`);
  }
  const id = uid();
  db.put("mail", id, { id, text, device, received: m.received, state: "pending" });
  return say(
    `Queued for ${device ?? "your Mac"} · ${id} · waits until connected, up to 24h. Check “${device ? `on ${device} |` : "mac"} queue”.`,
  );
}
// Both the restricted SSH command and authenticated Worker use this mailbox.
export function exchange(
  db: Store,
  value: unknown,
  enabled = process.env.RELAY_MAC_LINK === "1",
  trustedDevice?: string,
) {
  const req = request.parse(value);
  return db.tx(() => {
    if (!enabled || identity(db) !== req.owner || trustedDevice !== req.device)
      throw Error("Mac link disabled or owner mismatch");
    const now = Date.now();
    const tag = trustedDevice ? `${trustedDevice}:` : "";
    const name = trustedDevice ?? "Mac";
    db.put("meta", trustedDevice ? `device-last:${trustedDevice}` : "link-last", now);
    for (const reply of req.replies) {
      if (db.meta(`forward:${tag}${reply.id}`)) continue;
      if (reply.chat && !trustedDevice)
        db.put("meta", `remote:${reply.chat}`, reply.title ?? reply.chat);
      const noticeId = db.notify(`${name} · ${reply.text}`, {
        remote: true,
        remoteChat: reply.chat,
        remoteDevice: trustedDevice,
        answerStart: reply.answerStart,
      });
      db.put("meta", `forward:${tag}${reply.id}`, noticeId);
    }
    // Only a timestamp from Slack proves that a post was accepted. An old
    // boolean deduplication marker cannot provide that evidence.
    const receipts = req.track?.flatMap((id) => {
      const key = db.meta(`forward:${tag}${id}`);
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
      if (mail.device !== trustedDevice) continue;
      if (req.ack.includes(mail.id) && db.meta(`offered:${mail.id}`)) {
        if (now - mail.received >= 45000) resumed++;
        mail.state = "delivered";
      } else if (now - mail.received > 86400000) {
        mail.state = "expired";
        db.notify(
          `${name} request ${mail.id} expired without confirmed delivery. Check Mac status before resending.`,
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
        `${trustedDevice ?? "Your Mac"} is back online. It received ${resumed} waiting request(s). Send “${trustedDevice ? `on ${name} |` : "mac"} status” to check progress.`,
        { remote: true },
      );
    return {
      owner: req.owner,
      ...(trustedDevice ? { device: trustedDevice } : {}),
      ...(receipts ? { receipts } : {}),
      commands,
      haltEpoch: db.meta<string>("halt-epoch"),
      locked: !!db.meta("halt"),
    };
  });
}
