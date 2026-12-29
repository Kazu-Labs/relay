import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { Capacity, mode, Unavailable } from "./auth.js";
import type { ChatLine } from "./chat-api.js";
import { codexThreads } from "./codex.js";
import { type Conversation, createChat } from "./conversations.js";
import { metadataModule } from "./onboarding.js";
import { redact, type Store } from "./store.js";

export const native = z.enum(["codex", "claude-code"]);
export const web = z.enum(["chatgpt", "claude"]);
type Native = z.infer<typeof native>;
type Web = z.infer<typeof web>;
function check(provider: Native, personal: boolean) {
  if (provider !== "codex" && personal)
    throw Error("--personal selects the default Codex profile only");
  if (mode(provider === "codex" ? "codex" : "claude") !== "subscription")
    throw new Unavailable("Select subscription mode before linking sessions");
}
export async function nativeSessions(
  db: Store,
  provider: Native,
  personal: boolean,
  id?: string,
  dir?: string,
) {
  check(provider, personal);
  if (id !== undefined) z.string().uuid().parse(id);
  if (provider === "codex") return codexThreads(db, personal, id);
  if (process.env.RELAY_PILOT === "1")
    throw new Unavailable("Claude SDK imports are off in the pilot.");
  if (process.env.CLAUDE_CONFIG_DIR)
    throw new Unavailable("Use the default Claude Code profile for session imports");
  const module = metadataModule(db.loginRoot);
  let sdk: typeof import("@anthropic-ai/claude-agent-sdk");
  try {
    if (
      !existsSync(module) &&
      !existsSync(
        new URL("../node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs", import.meta.url),
      )
    )
      throw Error();
    sdk = existsSync(module)
      ? await import(pathToFileURL(module).href)
      : await import("@anthropic-ai/claude-agent-sdk");
  } catch {
    throw new Unavailable(
      "Enable Claude session imports in Setup or run relay sessions install-metadata.",
    );
  }
  const rows = id
    ? [await sdk.getSessionInfo(id, { dir })]
    : await sdk.listSessions({ limit: 100 });
  return rows.flatMap((x) => (x ? [{ id: x.sessionId, title: x.summary, cwd: x.cwd }] : []));
}
export async function verifyImport(db: Store, c: Conversation) {
  try {
    if (!c.session) throw Error();
    const rows = await nativeSessions(
      db,
      native.parse(c.provider),
      !!c.personalProfile,
      c.session,
      c.importDir,
    );
    const found = rows.find((x) => x.id === c.session);
    if (!found || (c.importDir && (!found.cwd || realpathSync(found.cwd) !== c.importDir)))
      throw Error();
  } catch (e) {
    if (e instanceof Capacity) throw e;
    throw new Unavailable(
      "Cannot verify the original session. Check its availability and login on the importing host.",
    );
  }
}
function save(db: Store, c: Conversation) {
  return db.tx(() => {
    if (
      db.get("conversation", c.id) ||
      db
        .all("conversation")
        .some((x) => x.source === c.source || (c.session && x.session === c.session)) ||
      (c.session && db.all("task").some((t) => t.session === c.session))
    )
      throw Error("Already linked. Use relay sessions and continue by ID.");
    db.put("conversation", c.id, c);
    db.log("chat-import", c.id, { provider: c.provider, copy: !!c.history });
    return c.id;
  });
}
export async function linkSession(db: Store, provider: Native, id: string, personal: boolean) {
  const rows = await nativeSessions(db, provider, personal, id);
  const selected = rows.find((x) => x.id === id);
  if (!selected) throw Error("No available matching session in this profile");
  const c = createChat(provider, selected.title || id);
  if (provider === "claude-code") {
    if (!selected.cwd || !isAbsolute(selected.cwd) || !statSync(selected.cwd).isDirectory())
      throw Error("Claude Code working directory unavailable");
    c.importDir = realpathSync(selected.cwd);
  }
  c.session = id;
  c.personalProfile = personal;
  c.source = `${provider}/${id}`;
  return save(db, c);
}
const record = z.record(z.string(), z.unknown());
const text = (v: unknown) => (typeof v === "string" ? v : "");
export function exportRows(provider: Web, path: string) {
  if (!statSync(path).isFile() || statSync(path).size > 128 * 1024 * 1024)
    throw Error("Use an extracted conversations JSON file up to 128 MiB");
  const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(raw)) throw Error("Expected conversations.json");
  return raw.map((value) => {
    const row = record.parse(value);
    const id = provider === "chatgpt" ? text(row.conversation_id) || text(row.id) : text(row.uuid);
    if (!id || !/^[\w-]{1,128}$/.test(id))
      throw Error("Missing conversation ID. Check export format and provider.");
    return { id, title: redact(text(row.title) || text(row.name) || id).slice(0, 80), row };
  });
}
function history(provider: Web, row: Record<string, unknown>) {
  const lines: ChatLine[] = [];
  function add(role: string, parts: unknown) {
    if ((role !== "user" && role !== "assistant") || !Array.isArray(parts)) return;
    const content = parts.map(text).filter(Boolean).join("\n").trim();
    if (content) lines.push({ role, content: redact(content) });
  }
  if (provider === "chatgpt") {
    const mapping = record.parse(row.mapping);
    const seen = new Set<string>();
    let id = text(row.current_node);
    while (id) {
      if (seen.has(id)) throw Error("Invalid conversation branch");
      seen.add(id);
      const node = record.parse(mapping[id]);
      if (node.message) {
        const msg = record.parse(node.message);
        const content = record.parse(msg.content);
        if (
          !record.safeParse(msg.metadata).data?.is_visually_hidden_from_conversation &&
          (!msg.recipient || msg.recipient === "all") &&
          ["text", "multimodal_text"].includes(text(content.content_type) || "text")
        )
          add(text(record.parse(msg.author).role), content.parts);
      }
      id = text(node.parent);
    }
    lines.reverse();
  } else {
    for (const msg of z.array(record).parse(row.chat_messages)) {
      const parts = Array.isArray(msg.content)
        ? msg.content.flatMap((x) => {
            const b = record.safeParse(x).data;
            return b?.type === "text" ? [b.text] : [];
          })
        : [];
      add(msg.sender === "human" ? "user" : text(msg.sender), text(msg.text) ? [msg.text] : parts);
    }
  }
  if (!lines.some((x) => x.role === "user")) throw Error("No supported text history");
  return lines;
}
export function loadExport(db: Store, provider: Web, path: string, id: string) {
  return save(db, selectExport(provider, path, id));
}
export function selectExport(provider: Web, path: string, id: string) {
  const rows = exportRows(provider, path).filter((x) => x.id === id);
  if (rows.length !== 1) throw Error("Select one unique conversation ID");
  const c = createChat(provider, rows[0].title);
  c.source = `${provider}/${id}`;
  c.history = history(provider, rows[0].row);
  return c;
}
