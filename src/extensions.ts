import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { day } from "./auth.js";
import { readSource, runPlugin } from "./connectors.js";
import { github } from "./github.js";
import { type Message, redact, type Store } from "./store.js";

// Plugins are trusted local programs. Exchange one bounded JSON message, never shell strings.
export const pluginRequest = z.strictObject({
  version: z.literal(1),
  prompt: z.string().min(1).max(4000),
});
export const pluginReply = z.strictObject({
  version: z.literal(1),
  text: z.string().min(1).max(12000),
});
const manifest = z.record(
  z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  z.object({ executable: z.string().refine(isAbsolute), billing: z.literal("local") }).strict(),
);
function invoke(
  bin: string,
  args: string[],
  input: string,
  dir: string,
  env: NodeJS.ProcessEnv = {},
) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      bin,
      args,
      {
        cwd: dir,
        env: { HOME: dir, PATH: process.env.PATH, LANG: "en_US.UTF-8", ...env },
        maxBuffer: 300000,
        timeout: 90000,
        killSignal: "SIGKILL",
      },
      (err, out) => (err ? reject(Error("Provider unavailable")) : resolve(out)),
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}
async function extension(db: Store, text: string) {
  const match =
    /^ask (local|gemini-paid|(?:sandbox|plugin) [a-z][a-z0-9-]{0,31})\s*\|\s*([\s\S]{1,4000})$/i.exec(
      text,
    );
  if (!match || redact(text) !== text || text.includes("[redacted]"))
    return "Use ask local | question, or ask plugin NAME | question.";
  const [, name, prompt] = match;
  if (name.startsWith("sandbox ")) return runPlugin(db, name.slice(8), prompt);
  if (name === "local") {
    const model = process.env.RELAY_OLLAMA_MODEL;
    if (!model || !/^[\w.:-]+$/.test(model) || /cloud/i.test(model))
      return "Set RELAY_OLLAMA_MODEL to an installed local model.";
    const r = await fetch("http://127.0.0.1:11434/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, prompt, stream: false, options: { num_predict: 1500 } }),
      redirect: "error",
      signal: AbortSignal.timeout(90000),
    });
    if (!r.ok) throw Error();
    return z.object({ response: z.string() }).parse(await r.json()).response;
  }
  const dir = mkdtempSync(join(tmpdir(), "relay-extension-"));
  try {
    if (name === "gemini-paid") {
      const secret = process.env.RELAY_GEMINI_API_KEY;
      const limit = Number(process.env.RELAY_GEMINI_DAILY_CALLS ?? 0);
      if (
        !secret ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        process.env.RELAY_DAILY_USD?.trim() ||
        process.env.RELAY_MODE === "cloud" ||
        [
          process.env.RELAY_OPENAI_API_KEY,
          process.env.RELAY_CHATGPT_API_KEY,
          process.env.RELAY_CLAUDE_CHAT_API_KEY,
          process.env.RELAY_ANTHROPIC_API_KEY,
        ].includes(secret)
      )
        return "Gemini CLI requires a dedicated key, a positive explicit call limit and a local profile without a USD guard. No subscription fallback.";
      const date = day(Date.now());
      db.tx(() => {
        if (
          db.meta("halt") ||
          Number(
            db.db
              .prepare("SELECT COUNT(*) AS n FROM events WHERE kind='gemini-request' AND subject=?")
              .get(date)?.n,
          ) >= limit
        )
          throw Error("Limit reached");
        db.log("gemini-request", date);
      });
      const policy = join(dir, "deny.toml");
      writeFileSync(policy, '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n');
      const value = await invoke(
        "gemini",
        [
          "--output-format",
          "json",
          "--policy",
          policy,
          "-p",
          "Answer the stdin question as text only. No tools.",
        ],
        prompt,
        dir,
        { GEMINI_API_KEY: secret, GEMINI_CLI_HOME: dir },
      );
      const result = z
        .object({ response: z.string(), error: z.undefined().optional() })
        .parse(JSON.parse(value));
      return `Gemini · paid API · cost unknown\n${result.response}`;
    }
    const path = join(db.root, "plugins.json");
    if (!existsSync(path)) return "No local plugins installed.";
    const plugins = manifest.parse(JSON.parse(readFileSync(path, "utf8")));
    const key = name.slice(7);
    if (!Object.hasOwn(plugins, key)) return "Unknown local plugin.";
    const value = await invoke(
      plugins[key].executable,
      [],
      JSON.stringify(pluginRequest.parse({ version: 1, prompt })),
      dir,
    );
    return pluginReply.parse(JSON.parse(value)).text;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export async function externalControl(db: Store, m: Message, demo: boolean) {
  if (
    m.ref ||
    m.thread ||
    !/^(?:github\b|read (?:vercel|figma|linear|notion|calendar|sentry|posthog)\b|ask (?:local|gemini(?:-paid)?|plugin|sandbox)\b)/i.test(
      m.text.trim(),
    )
  )
    return false;
  const isGit = /^github\b/i.test(m.text.trim());
  const epoch = db.meta("halt-epoch");
  const reserved = db.tx(() => {
    if (db.meta("halt") || db.meta("revoked") || db.meta(`done:${m.id}`)) return false;
    db.put("meta", `done:${m.id}`, true);
    db.log("external-request", m.id, { kind: isGit ? "github" : m.text.trim().split(" ")[1] });
    return true;
  });
  if (!reserved) return true;
  const ticket = /^github (confirm|ship) ([a-f0-9]{12})$/.exec(m.text.trim());
  const releaseTask = ticket
    ? db.meta<{ task: string }>(`publish:${ticket[1] === "ship" ? "ship:" : ""}${ticket[2]}`)?.task
    : /^github (?:deploy|release|rollback) (R-[a-f0-9]{8})$/.exec(m.text.trim())?.[1];
  let result: string;
  try {
    result = demo
      ? "External integrations are disabled in the demo."
      : isGit
        ? await github(db, m)
        : /^read /i.test(m.text.trim())
          ? await readSource(db, m.text.trim().toLowerCase())
          : await extension(db, m.text.trim());
  } catch {
    result = isGit
      ? "GitHub request unavailable or delivery uncertain. Check binding, approvals, base, permissions and remote state before retrying."
      : "Check local integration, credentials and limits. No fallback. Inspect usage before retrying.";
  }
  db.tx(() => {
    db.log("external-finish", m.id);
    if (db.meta("halt-epoch") === epoch && !db.meta("halt")) {
      const confirmCode =
        isGit && /^github (?:issue |draft |deploy |rollback )/i.test(m.text.trim())
          ? result.match(/github ((?:confirm|ship) [a-f0-9]{12})$/)?.[1]
          : undefined;
      db.notify(result, { confirmCode, releaseTask: confirmCode ? undefined : releaseTask });
    }
  });
  return true;
}
