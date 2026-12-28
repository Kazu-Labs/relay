import { z } from "zod";
import { mode } from "./auth.js";
import { createChat, queueMessage, resolveTurn, type Turn } from "./chat-core.js";
import { recipient } from "./drafts.js";
import { redact, type Store, uid } from "./store.js";
import { fingerprint } from "./workspace.js";

const provider = z.enum(["codex", "claude-code"]);
const message = z.string().trim().min(1).max(7400);
const schema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("new"),
    provider,
    title: z.string().trim().max(80),
    text: message,
  }),
  z.strictObject({ action: z.literal("reply"), id: z.string(), provider, text: message }),
  z.strictObject({ action: z.enum(["retry", "discard"]), id: z.string(), provider }),
]);
const input = z.strictObject({ request: z.uuid(), stamp: z.string(), payload: schema });
function target(db: Store, demo: boolean) {
  if (demo) return "demo";
  try {
    return recipient(db);
  } catch {
    return "";
  }
}
export function chatAccess(db: Store, demo: boolean) {
  const to = target(db, demo);
  const providers = provider.options.filter(
    (p) => demo || mode(p === "codex" ? "codex" : "claude") === "subscription",
  );
  return {
    paired: !!to,
    providers,
    stamp: fingerprint(
      JSON.stringify([to, db.meta("worker-name"), db.meta("halt-epoch"), providers]),
    ),
  };
}
const outstanding = (t: Turn) => t.state !== "done" && t.state !== "discarded";
export function chatView(db: Store, id: string, demo: boolean) {
  const c = db.get("conversation", id);
  if (!c) throw Error("Chat removed. Reopen Chats.");
  const turns = db.all("turn").filter((t) => t.conversation === id);
  const queue = turns.filter(outstanding);
  const first = queue[0];
  const stamp = fingerprint(
    JSON.stringify([
      chatAccess(db, demo).stamp,
      c.id,
      c.updated,
      c.provider,
      c.session,
      turns.at(-1)?.id,
      queue.map((t) => [t.id, t.state, t.attempt]),
    ]),
  );
  const lines = [
    ...(c.history ?? []).slice(-61).map(({ role, content }) => ({
      role,
      content: redact(content),
      state: "done",
    })),
    ...turns
      .slice(-61)
      .flatMap((t) => [
        { role: "user", content: redact(t.text), at: t.at, state: t.state },
        ...(t.state === "done" && t.answer
          ? [{ role: "assistant", content: redact(t.answer), state: "done" }]
          : []),
      ]),
  ];
  return {
    id,
    at: c.updated,
    title: c.title,
    provider: c.provider,
    project: db.meta<string>(`chat-project:${id}`),
    stamp,
    lines: lines.slice(-60),
    truncated: lines.length > 60,
    waiting: queue.length,
    state: first?.state ?? "ready",
    held:
      first && ["blocked", "capacity", "uncertain"].includes(first.state)
        ? redact(first.text)
        : undefined,
  };
}
// The receipt, exact queue head and mutation must share one transaction. A later failed
// attempt on the same turn gets a different stamp, even if its state is identical.
export function changeChat(db: Store, raw: unknown, demo: boolean, connected: boolean) {
  const { request, stamp, payload: v } = input.parse(raw);
  const signature = fingerprint(JSON.stringify([stamp, v]));
  return db.tx(() => {
    const receipt = `chat-submit:${request}`;
    const previous = db.meta<{ signature: string; id: string }>(receipt);
    if (previous) {
      if (previous.signature !== signature)
        throw Error("This request was already used. Reopen Chats.");
      return previous.id;
    }
    const access = chatAccess(db, demo);
    if (db.meta("halt") || db.meta("revoked") || !access.paired)
      throw Error("Pair Slack and unlock Relay before messaging.");
    if (!demo && !connected)
      throw Error("Reconnect Relay before sending. Your message was not queued.");
    if (!access.providers.includes(v.provider))
      throw Error("Choose a subscription worker. No API fallback.");
    const view = v.action === "new" ? undefined : chatView(db, v.id, demo);
    if (stamp !== (view?.stamp ?? access.stamp) || (view && view.provider !== v.provider))
      throw Error("This chat or profile changed. Check the latest message before trying again.");
    const c =
      v.action === "new"
        ? createChat(v.provider, v.title || v.text.slice(0, 42))
        : db.get("conversation", v.id)!;
    if (v.action === "new" && db.get("conversation", c.id))
      throw Error("Chat ID collision. Try again.");
    if (v.action === "new" || v.action === "reply") {
      if (view?.waiting) throw Error("Wait for the current reply or inspect the stopped message.");
      if ([v.text, c.title].some((s) => redact(s) !== s || s.includes("[redacted]")))
        throw Error("Remove sensitive text before sending.");
      const id = uid();
      queueMessage(db, c, { id, text: v.text, received: Date.now() }, v.text, false);
      if (demo) {
        const t = db.get("turn", id)!;
        db.put("turn", id, { ...t, state: "done", answer: `Simulated reply · ${v.text}` });
        db.log("chat-done", c.id, { id });
      }
    } else {
      const first = db.all("turn").find((t) => t.conversation === c.id && outstanding(t));
      if (!first || !view?.held || demo) throw Error("No stopped message available.");
      resolveTurn(db, first, v.action);
    }
    db.put("meta", receipt, { signature, id: c.id });
    return c.id;
  });
}
