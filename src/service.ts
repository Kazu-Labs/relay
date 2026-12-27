import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { health } from "./auth.js";
import { bind, type Adapter as ChannelAdapter, exchangeChannel } from "./channels.js";
import { checkClaude } from "./claude.js";
import { checkCodex } from "./codex.js";
import { Conversations, recoverChats } from "./conversations.js";
import { prune } from "./history.js";
import { linkOwner, ssh, syncMac } from "./link.js";
import { handle } from "./router.js";
import { digest, flush, slack } from "./slack.js";
import { errorText, type Store, uid } from "./store.js";
import { recover, Worker } from "./worker.js";
import { register } from "./workspace.js";

export async function doctor(db: Store) {
  for (const a of ["codex", "claude"] as const) {
    try {
      if (a === "codex") await checkCodex(db);
      else checkClaude(db);
    } catch (e) {
      health(db, a, errorText(e));
    }
  }
}
function claim(db: Store) {
  db.tx(() => {
    const pid = db.meta<number>("pid");
    if (pid) {
      try {
        process.kill(pid, 0);
        throw Error("Another Relay worker is running");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
      }
    }
    db.put("meta", "pid", process.pid);
    db.put("meta", "stop", false);
  });
  recover(db);
  recoverChats(db);
}
export async function serve(
  db: Store,
  host?: string | Parameters<typeof syncMac>[1],
  channel?: ChannelAdapter,
) {
  if (db.meta("revoked")) throw Error("Profile revoked. Use a fresh private profile.");
  if (channel) bind(db, channel.owner);
  else if (db.meta("channel-owner")) throw Error("Use relay channel for this profile");
  const transport = typeof host === "string" ? ssh(host) : host;
  if (transport) linkOwner(db);
  else if (db.meta("link-owner")) throw Error("Use relay connect in this worker home");
  if (!channel && !transport && (!process.env.SLACK_APP_TOKEN || !process.env.SLACK_BOT_TOKEN))
    throw Error("Run relay init and configure both Slack tokens");
  claim(db);
  const worker = new Worker(db);
  const chats = new Conversations(db);
  const app = channel || transport ? undefined : slack(db);
  let heartbeat = 0;
  let nextSync = 0,
    offline = false;
  let closing = false,
    planning: Promise<void> | undefined,
    delivery: Promise<void> | undefined;
  const finish = () => {
    closing = true;
  };
  process.once("SIGINT", finish);
  process.once("SIGTERM", finish);
  if (app && !db.meta("owner"))
    console.log("Run relay pair in another terminal and DM the code to Relay.");
  db.put("meta", "connection", { state: "connecting", at: Date.now() });
  await doctor(db);
  await channel?.start();
  await app?.start();
  if (channel) console.log("Relay · private channel active");
  else if (transport) console.log("Relay · Mac worker running");
  else console.log("Relay · listening in Socket Mode");
  while (!closing && !db.meta("stop")) {
    if (db.meta("revoked")) break;
    if (Date.now() - heartbeat >= 4000) {
      prune(db);
      heartbeat = Date.now();
      db.put("meta", "heartbeat", heartbeat);
      const c = db.meta<{ state: string; at: number }>("connection");
      const state = db.meta("halt")
        ? "locked"
        : transport && heartbeat - (c?.at ?? 0) > 45000
          ? "stale"
          : (c?.state ?? "connecting");
      const file = join(db.root, "runtime.json");
      const temp = `${file}.${uid()}`;
      writeFileSync(temp, JSON.stringify({ pid: process.pid, at: heartbeat, state }), {
        flag: "wx",
        mode: 0o600,
      });
      renameSync(temp, file);
    }
    if (!planning) {
      const m = db.nextMessage();
      if (m)
        planning = handle(db, m).finally(() => {
          planning = undefined;
        });
    }
    worker.tick(chats.active.size);
    chats.tick(Number(process.env.RELAY_CONCURRENCY || 3) - worker.active.size);
    if (!delivery && transport && Date.now() >= nextSync) {
      digest(db, Date.now());
      delivery = syncMac(db, transport)
        .then(() => {
          db.put("meta", "connection", { state: "connected", at: Date.now() });
          if (offline) console.log("Mac link restored");
          offline = false;
        })
        .catch(() => {
          db.put("meta", "connection", { state: "offline", at: Date.now() });
          if (!offline) console.error("Mac link offline. Check connection, credentials and owner.");
          offline = true;
        })
        .finally(() => {
          nextSync = Date.now() + (offline ? 30000 : typeof host === "function" ? 15000 : 5000);
          delivery = undefined;
        });
    }
    if (!delivery && channel && Date.now() >= nextSync) {
      digest(db, Date.now());
      delivery = exchangeChannel(db, channel)
        .then(() => {
          offline = false;
          db.put("meta", "connection", { state: "connected", at: Date.now() });
        })
        .catch(() => {
          offline = true;
          db.put("meta", "connection", { state: "offline", at: Date.now() });
        })
        .finally(() => {
          delivery = undefined;
          nextSync = Date.now() + (offline ? 30000 : 3000);
        });
    }
    if (!delivery && app)
      delivery = flush(db, app).finally(() => {
        delivery = undefined;
      });
    await sleep(500);
  }
  for (const a of worker.active.values()) a.abort.abort();
  for (const a of chats.active.values()) a.abort.abort();
  await Promise.all([worker.idle(), chats.idle(), delivery, planning]);
  channel?.stop();
  await app?.stop();
  const end = join(db.root, "runtime.json");
  const tmp = `${end}.${uid()}`;
  writeFileSync(tmp, JSON.stringify({ pid: process.pid, at: Date.now(), state: "stopped" }), {
    mode: 0o600,
    flag: "wx",
  });
  renameSync(tmp, end);
  db.put("meta", "connection", { state: "stopped", at: Date.now() });
  db.put("meta", "pid", null);
}

export async function demo(db: Store) {
  claim(db);
  for (const name of ["Hima Games", "Ichinichi", "Denwa"]) {
    const p = register(name, db.root, true);
    p.aliases = p.id === "hima-games" ? ["Hima", "Ridge Runner"] : [];
    p.agent = p.id === "ichinichi" ? "claude" : "codex";
    p.writes = true;
    p.manager = p.id === "hima-games";
    if (!db.get("project", p.id)) db.put("project", p.id, p);
  }
  const worker = new Worker(db, true);
  const chats = new Conversations(db, true);
  console.log(
    "\n  ◈  R E L A Y    /    OFFLINE DEMO\n  Simulated agents · separate local history · no external calls\n\n  new Codex Trip | Plan a weekend\n  continue Trip | Make it shorter\n  Ask Claude to review Ichinichi\n  Have Codex improve Ridge Runner\n  Ask Codex to review Hima and fail verification\n  Get Hima Games ready for launch by Friday\n  inbox   ·   outcomes   ·   timeline hima-games\n  status   ·   help   ·   /restart   ·   /exit\n",
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "you › " });
  function display() {
    for (const n of db.all("notice"))
      if (n.status === "pending") {
        console.log(`\n  relay › ${n.text.replaceAll("\n", "\n          ")}\n`);
        db.put("notice", n.id, { ...n, status: "sent" });
      }
  }
  display();
  if (process.stdin.isTTY) rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (text === "/exit") break;
    if (text === "/restart") {
      recover(db);
      console.log("Restored persisted state.");
    } else if (text) await handle(db, { id: uid(), text, received: Date.now() }, true);
    do {
      worker.tick();
      chats.tick();
      await chats.idle();
      display();
      await worker.idle();
      display();
    } while (
      !db.meta("halt") &&
      db.all("task").some((t) => t.state === "queued" && !db.get("project", t.project)?.paused)
    );
    if (process.stdin.isTTY) rl.prompt();
  }
  db.put("meta", "pid", null);
}
