import { execFile } from "node:child_process";
import type { z } from "zod";
import { deliverable } from "./drafts.js";
import { deviceName, exchange, owner, type request, response } from "./mailbox.js";
import { halt } from "./safety.js";
import { redact, type Store } from "./store.js";

export { exchange, identity, routeMac } from "./mailbox.js";
export async function stdioExchange(db: Store, trustedDevice?: string) {
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    data += chunk;
    if (data.length > 500000) throw Error("Oversized request");
  }
  process.stdout.write(
    JSON.stringify(
      exchange(
        db,
        JSON.parse(data),
        undefined,
        trustedDevice ? deviceName.parse(trustedDevice) : undefined,
      ),
    ),
  );
}
export function linkOwner(db: Store) {
  if (db.meta("revoked")) throw Error("This worker was revoked. Configure a fresh worker profile.");
  const id = owner.parse(process.env.RELAY_LINK_OWNER);
  if (
    db.meta("owner") ||
    process.env.SLACK_APP_TOKEN ||
    process.env.SLACK_BOT_TOKEN ||
    process.env.RELAY_MAC_LINK === "1"
  )
    throw Error("Use a separate unpaired worker home without Slack tokens");
  if (db.meta("link-owner") && db.meta("link-owner") !== id) throw Error("Worker owner mismatch");
  const device = deviceName.optional().parse(process.env.RELAY_DEVICE || undefined);
  if (db.meta("worker-name") && db.meta("worker-name") !== (device ?? "mac"))
    throw Error("Use a separate home per worker.");
  db.put("meta", "worker-name", device ?? "mac");
  db.put("meta", "link-owner", id);
  return id;
}
export async function syncMac(
  db: Store,
  transport: (req: z.infer<typeof request>) => Promise<unknown>,
) {
  const id = linkOwner(db);
  const device = deviceName.optional().parse(process.env.RELAY_DEVICE || undefined);
  const notices = db.all("notice");
  const outgoing = notices
    .filter((x) => x.status === "pending" && !x.upload && x.due <= Date.now())
    .slice(0, 20)
    .filter((n) => !n.launch || db.tx(() => deliverable(db, n)));
  const track = notices
    .filter(
      (n) =>
        n.launch?.recipient === `mac:${id}` &&
        !n.launch.closed &&
        n.launch.expires > Date.now() &&
        !["posted", "unknown"].includes(n.launch.receipt ?? "") &&
        (outgoing.includes(n) || n.status === "sent"),
    )
    .slice(0, 20)
    .map((n) => n.id);
  const res = response.parse(
    await transport({
      owner: id,
      ...(device ? { device } : {}),
      ...(track.length ? { track } : {}),
      ack: db.meta<string[]>("link-ack") ?? [],
      replies: outgoing.map((x) => ({
        id: x.id,
        text: x.text,
        chat: x.conversation,
        answerStart: x.answerStart,
        title: x.conversation ? db.get("conversation", x.conversation)?.title : undefined,
      })),
    }),
  );
  if (res.owner !== id || res.device !== device) throw Error("Wrong Slack owner");
  db.tx(() => {
    if (db.meta("revoked")) return;
    if (res.haltEpoch && (res.locked || db.meta("seen-halt") !== res.haltEpoch)) {
      halt(db);
      db.put("meta", "seen-halt", res.haltEpoch);
    }
    for (const n of outgoing) {
      const current = db.get("notice", n.id);
      if (current?.status === "pending") db.put("notice", n.id, { ...current, status: "sent" });
    }
    for (const { id: key, state } of res.receipts ?? []) {
      if (!track.includes(key)) continue;
      const current = db.get("notice", key);
      if (!current?.launch || current.launch.closed || current.launch.receipt === state) continue;
      current.launch.receipt = state;
      db.put("notice", key, current);
    }
    if (db.meta("halt")) {
      for (const m of res.commands) {
        const key = `done:remote:${m.id}`;
        if (!db.meta(key))
          db.notify(
            `Skipped Mac request ${m.id} while locked. Inspect state and send again after unlocking.`,
          );
        db.put("meta", key, true);
      }
      db.put(
        "meta",
        "link-ack",
        res.commands.map((m) => m.id),
      );
      return;
    }
    for (const m of res.commands) {
      const key = `remote:${m.id}`;
      if (!db.get("inbox", key) && !db.meta(`done:${key}`))
        db.put("inbox", key, { ...m, id: key, text: redact(m.text) });
    }
    db.put(
      "meta",
      "link-ack",
      res.commands.map((x) => x.id),
    );
  });
}
export function ssh(host: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(host)) throw Error("Use a trusted SSH config alias");
  return (req: z.infer<typeof request>) =>
    new Promise<unknown>((resolve, reject) => {
      const child = execFile(
        "ssh",
        [
          "-T",
          "-o",
          "BatchMode=yes",
          "-o",
          "StrictHostKeyChecking=yes",
          "-o",
          "ConnectTimeout=8",
          "-o",
          "ForwardAgent=no",
          "-o",
          "ControlPath=none",
          "--",
          host,
          "relay-exchange",
        ],
        {
          timeout: 20000,
          maxBuffer: 2000000,
          env: {
            HOME: process.env.HOME,
            PATH: process.env.PATH,
            SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK,
          },
        },
        (err, out) => {
          if (err) return reject(Error("SSH unavailable"));
          try {
            resolve(JSON.parse(out));
          } catch {
            reject(Error("Invalid response"));
          }
        },
      );
      child.stdin?.on("error", () => {});
      child.stdin?.end(JSON.stringify(req));
    });
}
