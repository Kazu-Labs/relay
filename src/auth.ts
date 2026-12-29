import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Agent, Journal as Store } from "./journal.js";

export class Capacity extends Error {}
export class Unavailable extends Error {}
export function pilotAllowed(db: Store, agent: Agent) {
  return process.env.RELAY_PILOT !== "1" || db.meta(`pilot-approved-${agent}`) === true;
}
export function requirePilotApproval(db: Store, agent: Agent) {
  if (!pilotAllowed(db, agent))
    throw new Unavailable("Review this provider in the Mac setup wizard before using it.");
}
export function chatConfig(provider: "chatgpt" | "claude" | "chief") {
  if (process.env.RELAY_PILOT === "1") throw new Unavailable("Paid APIs are off in the pilot.");
  if (provider === "chief") {
    const key = process.env.RELAY_OPENAI_API_KEY;
    if (
      !key ||
      [
        process.env.RELAY_CHATGPT_API_KEY,
        process.env.RELAY_CLAUDE_CHAT_API_KEY,
        process.env.RELAY_ANTHROPIC_API_KEY,
      ].includes(key)
    )
      throw new Unavailable("Configure a dedicated RELAY_OPENAI_API_KEY for Chief requests.");
    return { key, model: process.env.RELAY_MODEL || "gpt-4.1-mini" };
  }
  const open = provider === "chatgpt";
  const prefix = open ? "RELAY_CHATGPT" : "RELAY_CLAUDE_CHAT";
  const key = process.env[`${prefix}_API_KEY`];
  const model = process.env[`${prefix}_MODEL`] || (open ? "gpt-4.1-mini" : "");
  const billing = open ? "openai" : "anthropic";
  if (
    !process.env.RELAY_CHAT_APIS?.split(",")
      .map((x) => x.trim())
      .includes(billing) ||
    !key ||
    !model
  )
    throw new Unavailable(
      `Paid ${provider} API chat is off. Configure RELAY_CHAT_APIS (${billing}), ${prefix}_API_KEY and ${prefix}_MODEL on this host.`,
    );
  if (
    [
      process.env.RELAY_OPENAI_API_KEY,
      process.env.RELAY_ANTHROPIC_API_KEY,
      open ? process.env.RELAY_CLAUDE_CHAT_API_KEY : process.env.RELAY_CHATGPT_API_KEY,
    ].includes(key)
  )
    throw new Unavailable("Use separate keys for API chats, the Chief and coding agents.");
  return { key, model };
}
export function mode(agent: Agent) {
  if (process.env.RELAY_PILOT === "1") return "subscription";
  const m = process.env[`RELAY_${agent.toUpperCase()}_MODE`] ?? "subscription";
  if (m !== "subscription" && m !== "api") throw new Unavailable("Unknown billing mode");
  return m;
}
export function environment(agent: Agent, root: string) {
  const env: NodeJS.ProcessEnv = {};
  for (const k of ["HOME", "PATH", "USER", "LOGNAME", "TMPDIR", "LANG"])
    if (process.env[k]) env[k] = process.env[k];
  if (agent === "codex") {
    env.CODEX_HOME = join(root, `codex-${mode(agent)}`);
    mkdirSync(env.CODEX_HOME, { recursive: true, mode: 0o700 });
  } else if (mode(agent) === "api") {
    const key = process.env.RELAY_ANTHROPIC_API_KEY;
    if (
      !key ||
      [
        process.env.RELAY_OPENAI_API_KEY,
        process.env.RELAY_CHATGPT_API_KEY,
        process.env.RELAY_CLAUDE_CHAT_API_KEY,
      ].includes(key)
    )
      throw new Unavailable("Set a separate RELAY_ANTHROPIC_API_KEY");
    env.ANTHROPIC_API_KEY = key;
  }
  return env;
}
export function authenticate(agent: Agent, value: unknown) {
  const api = mode(agent) === "api";
  if (agent === "codex") {
    const a = z.object({ type: z.string(), planType: z.string().optional() }).safeParse(value).data;
    if (
      a &&
      (api
        ? a.type === "apiKey"
        : a.type === "chatgpt" && ["plus", "pro", "prolite", "promax"].includes(a.planType ?? ""))
    )
      return;
    throw new Unavailable(`Codex login unverified. Run relay login codex for ${mode(agent)}.`);
  }
  const a = z
    .object({
      loggedIn: z.boolean(),
      authMethod: z.string(),
      apiProvider: z.string(),
      subscriptionType: z.string().nullish(),
      apiKeySource: z.string().nullish(),
    })
    .safeParse(value).data;
  if (
    a?.loggedIn &&
    a.apiProvider === "firstParty" &&
    (api
      ? a.authMethod === "api_key" && a.apiKeySource === "ANTHROPIC_API_KEY"
      : a.authMethod === "claude.ai" &&
        ["pro", "max"].includes(a.subscriptionType?.toLowerCase() ?? "") &&
        !a.apiKeySource)
  )
    return;
  throw new Unavailable(`Claude login unverified. Check claude auth status for ${mode(agent)}.`);
}
type Health = { at: number; state: string; quota?: string; reset?: number };
export function health(db: Store, a: Agent, state: string, quota?: string, reset?: number) {
  const id = `health-${a}-${mode(a)}`;
  const prev = db.meta<Health>(id);
  if (prev?.state === "capacity" && /limit reached/i.test(state) && Date.now() - prev.at < 30000)
    return;
  db.put("meta", id, { at: Date.now(), state, quota, reset });
}
export function day(at: number) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: process.env.RELAY_TZ || "Asia/Tokyo",
  }).format(at);
}
function priceFor(model: string) {
  let rates: unknown;
  try {
    rates = JSON.parse(process.env.RELAY_RATES || "{}")[model];
  } catch {}
  return z.tuple([z.number().positive(), z.number().positive()]).safeParse(rates).data;
}
export function budget(db: Store, date = day(Date.now())) {
  const rows = db.db
    .prepare(
      "SELECT kind,data FROM events WHERE subject=? AND kind IN ('chief-request','chatgpt-request','claude-request','chief','chatgpt','claude')",
    )
    .all(date);
  const pending = new Map<string, number | undefined>();
  let spent = 0,
    unknown = false,
    legacy = 0;
  for (const row of rows) {
    const data = JSON.parse(String(row.data));
    if (String(row.kind).endsWith("-request")) {
      if (data.receipt) pending.set(data.receipt, data.reserve);
      else legacy++;
    } else {
      if (data.receipt) pending.delete(data.receipt);
      else legacy--;
      if (typeof data.usd !== "number") unknown = true;
      else spent += data.usd;
    }
  }
  let reserved = 0;
  for (const amount of pending.values())
    if (typeof amount !== "number") unknown = true;
    else reserved += amount;
  const raw = process.env.RELAY_DAILY_USD;
  return {
    spent,
    reserved,
    unknown: unknown || legacy > 0,
    limit: raw?.trim() ? Number(raw) : null,
  };
}
// Reserve before network I/O. Ambiguous receipts retain their reservation until the day rolls over.
export function reserve(
  db: Store,
  kind: "chief" | "chatgpt" | "claude",
  model: string,
  input: unknown,
  maxOutput: number,
) {
  const date = day(Date.now());
  return db.tx(() => {
    if (db.meta("halt")) throw new Unavailable("Emergency stop active");
    const chief = kind === "chief";
    const count = db.db
      .prepare(
        chief
          ? "SELECT count(*) AS n FROM events WHERE kind='chief-request' AND subject=?"
          : "SELECT count(*) AS n FROM events WHERE kind IN ('chatgpt-request','claude-request') AND subject=?",
      )
      .get(date);
    if (
      !(
        Number(count?.n) <
        Number(
          chief
            ? (process.env.RELAY_DAILY_CALLS ?? 50)
            : (process.env.RELAY_CHAT_DAILY_CALLS ?? 20),
        )
      )
    )
      throw new Capacity(
        chief ? "Daily Chief request cap reached" : "Daily API chat request cap reached",
      );
    const price = priceFor(model);
    const maxInput = new TextEncoder().encode(JSON.stringify(input)).byteLength + 4096;
    const hold = price ? (price[0] * maxInput + price[1] * maxOutput) / 1e6 : undefined;
    const { limit, spent, reserved, unknown } = budget(db, date);
    if (limit !== null) {
      if (!Number.isFinite(limit) || limit < 0 || unknown || hold === undefined)
        throw new Unavailable(
          "API budget needs valid prices and complete usage. Check RELAY_RATES and RELAY_DAILY_USD.",
        );
      if (spent + reserved + hold > limit)
        throw new Capacity("Estimated daily API budget would be exceeded");
    }
    const receipt = crypto.randomUUID();
    db.log(`${kind}-request`, date, { model, receipt, reserve: hold });
    return { date, receipt };
  });
}
export function meter(
  db: Store,
  model: string,
  input: number,
  output: number,
  kind = "chief",
  date = day(Date.now()),
  receipt?: string,
) {
  const price = priceFor(model);
  const usd = price ? (input * price[0] + output * price[1]) / 1e6 : undefined;
  db.log(kind, date, { model, input, output, usd, receipt });
  return usd;
}
function totals(db: Store, kind: string, label: string) {
  const rows = db.db
    .prepare("SELECT data FROM events WHERE kind=? AND subject=?")
    .all(kind, day(Date.now()));
  let input = 0,
    output = 0,
    usd = 0,
    known = true;
  for (const row of rows) {
    const r = JSON.parse(String(row.data));
    input += r.input;
    output += r.output;
    usd += r.usd ?? 0;
    if (r.usd === undefined) known = false;
  }
  const attempts = Number(
    db.db
      .prepare("SELECT count(*) AS n FROM events WHERE kind=? AND subject=?")
      .get(`${kind}-request`, day(Date.now()))?.n,
  );
  if (attempts > rows.length) known = false;
  return (
    "Today · " +
    label +
    " API · " +
    attempts +
    " calls · " +
    input +
    " input / " +
    output +
    " output tokens · " +
    (known ? `~$${usd.toFixed(5)}` : "estimate unavailable (missing rate or usage)")
  );
}
export function usage(db: Store) {
  const tasks = db.all("task");
  const b = budget(db);
  const turns = db.all("turn");
  return [
    `API budget · ${b.limit === null ? "no USD limit" : `$${b.limit}/day`} · ${b.unknown ? "incomplete usage" : `$${b.spent.toFixed(5)} estimated · $${b.reserved.toFixed(5)} reserved`}`,
    ...(process.env.RELAY_GEMINI_API_KEY
      ? [
          `Gemini CLI · paid API · ${db.db.prepare("SELECT count(*) AS n FROM events WHERE kind='gemini-request' AND subject=?").get(day(Date.now()))?.n} attempts · cost unknown, excluded from USD totals`,
        ]
      : []),
    totals(db, "chief", "Chief"),
    totals(db, "chatgpt", "ChatGPT (OpenAI)"),
    totals(db, "claude", "Claude"),
    ...(["chatgpt", "claude"] as const).map((provider) => {
      try {
        return `${provider} API · configured · ${chatConfig(provider).model}`;
      } catch {
        return `${provider} API · disabled or incomplete`;
      }
    }),
    `API chat cap · ${process.env.RELAY_CHAT_DAILY_CALLS ?? 20} requests/day`,
    `Chats · ${
      turns
        .filter((t) => !["done", "discarded"].includes(t.state))
        .map((t) => `${t.conversation} ${t.state}`)
        .join(", ") || "none pending"
    }`,
    ...(["codex", "claude"] as const).map((a) => {
      const info = db.meta<Health>(`health-${a}-${mode(a)}`);
      return (
        a +
        " · " +
        mode(a) +
        " · " +
        (info ? `${info.state} as of ${new Date(info.at).toISOString()}` : "not checked") +
        " · " +
        (info?.quota || "quota unknown") +
        (info?.reset ? ` · reset ${new Date(info.reset * 1000).toISOString()}` : "")
      );
    }),
    ...["running", "queued", "capacity"].map(
      (s) =>
        s +
        " · " +
        (tasks
          .filter((t) => t.state === s)
          .map((t) => t.id)
          .join(", ") || "none"),
    ),
  ].join("\n");
}
