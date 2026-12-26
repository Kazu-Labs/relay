import { execFile } from "node:child_process";
import type { z } from "zod";
import { deliverable } from "./drafts.js";
import { exchange, owner, type request, response } from "./mailbox.js";
import { halt } from "./safety.js";
import { redact, type Store } from "./store.js";

export { exchange, identity, routeMac } from "./mailbox.js";
export async function stdioExchange(db: Store) {
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    data += chunk;
    if (data.length > 500000) throw Error("Oversized request");
  }
  process.stdout.write(JSON.stringify(exchange(db, JSON.parse(data))));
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
  db.put("meta", "link-owner", id);
  return id;
}
export async function syncMac(
  db: Store,
  transport: (req: z.infer<typeof request>) => Promise<unknown>,
) {
  const id = linkOwner(db);
  const outgoing = db
    .all("notice")
    .filter((x) => x.status === "pending" && !x.upload && x.due <= Date.now())
    .filter((n) => deliverable(db, n))
    .slice(0, 20);
  const res = response.parse(
    await transport({
      owner: id,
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
  if (res.owner !== id) throw Error("Wrong Slack owner");
  db.tx(() => {
    if (db.meta("revoked")) return;
    if (res.haltEpoch && (res.locked || db.meta("seen-halt") !== res.haltEpoch)) {
      halt(db);
      db.put("meta", "seen-halt", res.haltEpoch);
    }
    for (const n of outgoing) db.put("notice", n.id, { ...n, status: "sent" });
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
