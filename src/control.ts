import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";
import { budget, chatConfig, mode, pilotAllowed, requirePilotApproval, usage } from "./auth.js";
import { heldChats, pendingTurns } from "./chat-core.js";
import { changeChat, chatAccess, chatView } from "./chat-desk.js";
import { readChecks, saveChecks, tryChecks } from "./checks.js";
import { keychainItems } from "./config.js";
import { bindSource, catalog } from "./connectors.js";
import { priorities } from "./desk.js";
import { clonePublic, discover, enroll } from "./discovery.js";
import { draftFeed, prepareDraft, reopenDraft, sendDraft, withdrawDraft } from "./drafts.js";
import { findProjects, preferences, resultAction, reviewReady, suggest } from "./experience.js";
import { bindGitHub } from "./github.js";
import { briefing, forget, search, transcript } from "./history.js";
import { metrics, privacy } from "./intelligence.js";
import { devices } from "./mailbox.js";
import { editNote, listMemory, removeMemory } from "./memory.js";
import { cloudTransport, initMode, modes } from "./modes.js";
import { oauthConfigured, SlackInstall } from "./oauth.js";
import {
  buildRunner,
  chooseFolder,
  clientsReady,
  dockerReady,
  installClients,
  installMetadata,
  manifest,
  metadataModule,
  openUtility,
  personal,
  practice,
  signIn,
  slackAccount,
} from "./onboarding.js";
import { cancelOutcome, outcomePlan, outcomeView, proposeOutcome, transfer } from "./outcomes.js";
import { adviceFor, decideNote, readiness, signals, suggestions, timeline } from "./perspective.js";
import { halt, permissions, unlock } from "./safety.js";
import { imageId, runnerImage } from "./sandbox.js";
import { doctor } from "./service.js";
import { type Binding, releaseFor } from "./shipping.js";
import { automaticChecks, move } from "./state.js";
import { errorText, key, redact, type Store, uid } from "./store.js";
import { supportReport } from "./support.js";
import { register } from "./workspace.js";

export function running(db: Store) {
  const pid = db.meta<number>("pid");
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
export function snapshot(db: Store, demo = false) {
  const queue = pendingTurns(db);
  const alive = running(db);
  const configFile = join(db.root, ".env");
  const env = existsSync(configFile) ? dotenv.parse(readFileSync(configFile)) : {};
  const selected = demo ? "awake" : env.RELAY_MODE || process.env.RELAY_MODE || "local";
  const c = db.meta<{ state: string; at: number }>("connection");
  const fresh = Date.now() - Number(db.meta("heartbeat") || 0) < 15000;
  const link = demo
    ? "simulated"
    : !alive
      ? "stopped"
      : !fresh
        ? "no heartbeat"
        : selected === "cloud" && Date.now() - (c?.at || 0) > 45000
          ? "stale"
          : (c?.state ?? "starting");
  const versions = new Map<string, number>();
  for (const c of db.all("checkpoint")) versions.set(c.task, (versions.get(c.task) ?? 0) + 1);
  const allTasks = db.all("task");
  const byId = new Map(allTasks.map((t) => [t.id, t]));
  const tasks = allTasks
    .sort((a, b) => b.updated - a.updated)
    .map((t) => ({
      id: t.id,
      agent: t.agent,
      key: key(t),
      mode: t.mode,
      cost: t.cost,
      evaluationCost: t.evaluationCost,
      files: t.files.map((f) => redact(f)),
      write: t.write,
      canChange:
        !!t.session && t.write && !t.reviewOf && !t.automation && t.mode === "subscription",
      ready: reviewReady(db, t),
      manual: t.evidence
        .filter((e, i) => e.verdict === "unverified" && t.criteria[i] === e.check)
        .map((e) => e.check),
      reviewChecks:
        t.reviewedBy && byId.has(t.reviewedBy)
          ? automaticChecks(byId.get(t.reviewedBy)!)
              .filter((e) => e.verdict !== "passed")
              .map((e) => `${e.verdict} · ${e.check}`)
          : undefined,
      reviewReport: t.reviewedBy ? byId.get(t.reviewedBy)?.report : undefined,
      versions: versions.get(t.id) ?? 0,
      project: t.project,
      state: t.state,
      at: t.updated,
      label: redact(t.brief.at(-1) ?? "").slice(0, 160),
      detail: t.question || t.report,
      release: releaseFor(db, t.id),
      visuals: t.evidence.some((e) => e.artifact),
      revision: t.revision,
      checks: automaticChecks(t).map((e) => `${e.verdict} · ${e.check}`),
      reviewer: t.reviewer,
      reviewOf: t.reviewOf?.id,
      reviewedBy: t.reviewedBy,
      approval: t.state === "approval" ? key(t) : undefined,
      switchAgent:
        t.state === "capacity" &&
        !t.reviewOf &&
        !t.outcome &&
        !t.automation &&
        !t.reviewer &&
        t.mode === "subscription" &&
        mode(t.agent === "codex" ? "claude" : "codex") === "subscription"
          ? t.agent === "codex"
            ? "claude"
            : "codex"
          : undefined,
    }));
  const providers = ["codex", "claude", "chatgpt", "anthropic", "chief"].map((id) => {
    if (id === "codex" || id === "claude") {
      const info = db.meta<{ state: string; quota?: string; at: number }>(
        `health-${id}-${mode(id)}`,
      );
      return {
        label: id === "codex" ? "Codex" : "Claude Code",
        approved: pilotAllowed(db, id),
        method: mode(id),
        status: demo
          ? "Simulated"
          : !pilotAllowed(db, id)
            ? "Review in setup"
            : (info?.state ?? "Not checked"),
        quota: info?.quota,
        at: info?.at,
      };
    }
    let status = selected === "cloud" ? "Check in Slack" : "Disabled";
    try {
      chatConfig(id === "chatgpt" ? "chatgpt" : id === "chief" ? "chief" : "claude");
      status = "Configured";
    } catch {}
    return {
      label: id === "chatgpt" ? "ChatGPT" : id === "chief" ? "Chief of Staff" : "Claude",
      method: "API",
      status: demo ? "Simulated" : status,
    };
  });
  const budgetState = budget(db);
  const notices = db.all("notice");
  return {
    selected,
    pilot: process.env.RELAY_PILOT === "1",
    readiness: demo ? [] : readiness(db),
    preferences: {
      updates: db.meta("updates") ?? "all",
      inspection: db.meta("approve-inspection") ? "approve" : "direct",
      stamp: db.meta("preferences-at") ?? 0,
    },
    demo,
    alive,
    link,
    contact: c?.at,
    configured: existsSync(configFile),
    paired: !!(db.meta("owner") || db.meta("link-owner")),
    locked: !!db.meta("halt"),
    revoked: !!db.meta("revoked"),
    tasks,
    providers,
    projects: db
      .all("project")
      .map(
        ({
          id,
          name,
          writes,
          paused,
          branch,
          agent,
          goal: pGoal,
          aliases,
          priority,
          standards,
          updated,
        }) => ({
          id,
          name,
          goal: pGoal,
          priority,
          standards,
          aliases,
          updated,
          github: db.meta<Binding>(`github:${id}`),
          writes,
          paused,
          branch,
          agent,
        }),
      ),
    chatAccess: chatAccess(db, demo),
    heldChats: heldChats(db, queue),
    decisions: priorities(db).map((t) => ({ id: t.id, why: adviceFor(t) })),
    suggestions: suggestions(db),
    alerts: signals(db),
    devices: devices(db),
    outcomes: db
      .all("outcome")
      .reverse()
      .map((o) => outcomeView(db, o)),
    connections: demo ? [] : catalog(db),
    plugins: db.all("plugin").map(({ name, hash }) => ({ name, hash })),
    memories: listMemory(db),
    schedules: db.all("schedule").reverse(),
    checkpoints: db.all("checkpoint").reverse().slice(0, 30),
    metrics: metrics(db),
    privacy: privacy(db),
    briefing: briefing(db),
    budget: budgetState,
    usage: usage(db),
    chats: search(db, "")
      .slice(0, 50)
      .map((c) => ({ ...c, project: db.meta(`chat-project:${c.id}`) })),
    turns: queue.map((t) => ({
      id: t.conversation,
      project: db.meta<string>(`chat-project:${t.conversation}`),
      state: t.state,
    })),
    drafts: demo ? [] : draftFeed(db, notices),
    unknown: notices.filter((n) => n.status === "unknown" || n.launch?.receipt === "unknown")
      .length,
    events: db.logs().map(({ at, kind, subject }) => ({ at, kind, subject })),
    home: db.root,
    platform: process.platform,
    onboarding: !demo && !!db.meta("onboarding"),
    personal: personal(),
    metadataReady: existsSync(metadataModule(db.loginRoot)),
    oauthReady: !demo && oauthConfigured(),
    slackSaved: !!(process.env.SLACK_APP_TOKEN && process.env.SLACK_BOT_TOKEN),
    practice: !!db.meta("practice"),
    quiet: {
      from: env.RELAY_QUIET_FROM || process.env.RELAY_QUIET_FROM || "21:00",
      until: env.RELAY_QUIET_UNTIL || process.env.RELAY_QUIET_UNTIL || "08:00",
      zone: env.RELAY_TZ || process.env.RELAY_TZ || "Asia/Tokyo",
    },
  };
}
export function revoke(db: Store) {
  halt(db);
  db.put("meta", "revoked", true);
  db.put("meta", "stop", true);
  db.put("meta", "pair", null);
  db.log("revoked", "system");
}
const fields = z.enum([
  "RELAY_GITHUB_TOKEN",
  "RELAY_VERCEL_TOKEN",
  "RELAY_FIGMA_TOKEN",
  "RELAY_LINEAR_TOKEN",
  "RELAY_NOTION_TOKEN",
  "RELAY_CALENDAR_TOKEN",
  "RELAY_SENTRY_TOKEN",
  "RELAY_POSTHOG_TOKEN",
  "RELAY_SLACK_SCREENSHOTS",
  "RELAY_TZ",
  "RELAY_QUIET_FROM",
  "RELAY_QUIET_UNTIL",
  "RELAY_MORNING",
  "RELAY_EVENING",
  "SLACK_APP_TOKEN",
  "SLACK_BOT_TOKEN",
  "RELAY_MODEL",
  "RELAY_RATES",
  "RELAY_OPENAI_API_KEY",
  "RELAY_CHATGPT_API_KEY",
  "RELAY_CHATGPT_MODEL",
  "RELAY_CLAUDE_CHAT_API_KEY",
  "RELAY_CLAUDE_CHAT_MODEL",
  "RELAY_CHAT_APIS",
  "RELAY_DAILY_USD",
  "RELAY_RETENTION_DAYS",
  "RELAY_LINK_OWNER",
  "RELAY_CLOUD_URL",
  "RELAY_SLACK_OWNER",
  "SLACK_SIGNING_SECRET",
]);
const workerFields = new Set([
  "RELAY_MODEL",
  "RELAY_RATES",
  "SLACK_BOT_TOKEN",
  "RELAY_SLACK_OWNER",
  "SLACK_SIGNING_SECRET",
  "RELAY_OPENAI_API_KEY",
  "RELAY_CHATGPT_API_KEY",
  "RELAY_CHATGPT_MODEL",
  "RELAY_CLAUDE_CHAT_API_KEY",
  "RELAY_CLAUDE_CHAT_MODEL",
  "RELAY_CHAT_APIS",
  "RELAY_DAILY_USD",
  "RELAY_RETENTION_DAYS",
]);
function writePrivate(path: string, data: string) {
  const temp = `${path}.${uid()}`;
  writeFileSync(temp, data, { flag: "wx", mode: 0o600 });
  renameSync(temp, path);
}
function settings(db: Store, input: unknown) {
  if (running(db)) throw Error("Stop the service before changing settings.");
  const { values, selected } = z
    .object({ selected: modes, values: z.partialRecord(fields, z.string().max(4096)) })
    .parse(input);
  const file = join(db.root, ".env"),
    worker = join(db.root, "worker.json");
  const cloud = selected === "cloud";
  if (
    process.env.RELAY_PILOT === "1" &&
    (cloud ||
      Object.entries(values).some(
        ([k, v]) =>
          v.trim() &&
          (k.endsWith("_API_KEY") ||
            (k === "RELAY_DAILY_USD" && v !== "0") ||
            (k === "RELAY_CHAT_APIS" && v !== "off")),
      ))
  )
    throw Error("The personal pilot is subscription-only. Use a separate profile for paid APIs.");
  if (!existsSync(file)) initMode(db.root, selected);
  const original = readFileSync(file, "utf8");
  if ((dotenv.parse(original).RELAY_MODE === "cloud") !== cloud)
    throw Error("Choose a fresh profile to switch Slack transports.");
  const secrets = cloud ? JSON.parse(readFileSync(worker, "utf8")) : {};
  const patch: Record<string, string> = { RELAY_MODE: selected };
  for (const [name, raw] of Object.entries(values)) {
    const value = raw.trim();
    if (!value) continue;
    if (
      ["RELAY_QUIET_FROM", "RELAY_QUIET_UNTIL", "RELAY_MORNING", "RELAY_EVENING"].includes(name) &&
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)
    )
      throw Error("Use a valid 24-hour time.");
    if (name === "RELAY_TZ") {
      try {
        new Intl.DateTimeFormat("en", { timeZone: value });
      } catch {
        throw Error("Use a valid time zone.");
      }
    }
    if (name === "RELAY_RATES") {
      let rates: Record<string, [number, number]>;
      try {
        rates = z
          .record(
            z.string().regex(/^[a-zA-Z0-9_.:/-]+$/),
            z.tuple([z.number().positive(), z.number().positive()]),
          )
          .parse(JSON.parse(value));
      } catch {
        throw Error("Enter model prices as JSON with input and output USD per million tokens.");
      }
      const json = JSON.stringify(rates);
      if (cloud) secrets[name] = json;
      else patch[name] = json;
      continue;
    }
    if (
      !/^[A-Za-z0-9_.,:/+=-]+$/.test(value) ||
      (name === "RELAY_DAILY_USD" && !/^\d+(\.\d+)?$/.test(value)) ||
      (name === "RELAY_RETENTION_DAYS" && !/^\d+$/.test(value))
    )
      throw Error(`Invalid value for ${name}`);
    if (cloud && workerFields.has(name)) secrets[name] = value;
    else if (
      cloud
        ? ["RELAY_LINK_OWNER", "RELAY_CLOUD_URL"].includes(name) ||
          /^RELAY_(VERCEL|FIGMA|LINEAR|NOTION|CALENDAR|SENTRY|POSTHOG)_TOKEN$/.test(name)
        : ![
            "RELAY_CLOUD_URL",
            "RELAY_LINK_OWNER",
            "RELAY_SLACK_OWNER",
            "SLACK_SIGNING_SECRET",
          ].includes(name)
    )
      patch[name] = value;
    else throw Error(`Wrong profile for ${name}`);
  }
  if (cloud) writePrivate(worker, `${JSON.stringify(secrets, null, 2)}\n`);
  const kept = original
    .split("\n")
    .filter(
      (line) => !Object.hasOwn(patch, line.match(/^\s*(?:export\s+)?([A-Z_]+)\s*=/)?.[1] ?? ""),
    );
  writePrivate(
    file,
    `${kept.join("\n").trimEnd()}\n${Object.entries(patch)
      .map(([k, v]) => `${k}=${k === "RELAY_RATES" ? `'${v}'` : v}`)
      .join("\n")}\n`,
  );
  for (const [k, v] of Object.entries(patch)) process.env[k] = v;
  db.log("settings", "profile", { selected, keys: Object.keys(values) });
  return cloud
    ? "Saved locally. Deploy the Worker settings separately."
    : "Saved. Start Relay to apply.";
}

function cliArgs(...args: string[]) {
  const ts = import.meta.url.endsWith(".ts");
  return [
    ...(ts ? ["--import", import.meta.resolve("tsx")] : []),
    fileURLToPath(new URL(ts ? "./cli.ts" : "./cli.js", import.meta.url)),
    ...args,
  ];
}
const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
async function operation(
  db: Store,
  action: string,
  input: unknown,
  demo: boolean,
  signal: AbortSignal,
) {
  if (action === "support") return supportReport(db, demo);
  if (action === "status") return snapshot(db, demo);
  if (action === "chatView") {
    const v =
      typeof input === "string"
        ? { id: input, stamp: undefined }
        : z.object({ id: z.string(), stamp: z.string().optional() }).parse(input);
    const chat = chatView(db, v.id, demo);
    return chat.stamp === v.stamp ? null : chat;
  }
  if (action === "changeChat")
    return changeChat(db, input, demo, demo || snapshot(db).link === "connected");
  if (action === "editNote") {
    const v = z
      .object({ id: z.string(), text: z.string(), revision: z.coerce.number() })
      .parse(input);
    return db.tx(() => editNote(db, v.id, v.revision, v.text));
  }
  if (action === "eraseNote")
    return db.tx(() => removeMemory(db, z.string().parse(input)))
      ? "Note removed. Earlier copies may persist."
      : "Unknown note.";
  if (action === "newNote") {
    const { scope, text } = z
      .object({ scope: z.string(), text: z.string().trim().min(1).max(600) })
      .parse(input);
    if (
      (scope !== "global" && !db.get("project", scope)) ||
      redact(text) !== text ||
      text.includes("[redacted]")
    )
      throw Error("Choose a valid scope and remove sensitive text.");
    const id = `M-${uid().slice(0, 12)}`;
    db.tx(() => {
      db.put("memory", id, {
        id,
        scope,
        text,
        destinations: [],
        created: Date.now(),
        revision: 1,
        source: `dashboard:${id}`,
      });
      db.log("memory-saved", id, { scope });
    });
    return "Private note saved.";
  }
  if (action === "accessNote") {
    const grant = z
      .object({
        id: z.string(),
        revision: z.number(),
        destinations: z
          .array(z.enum(["codex", "claude-code", "chatgpt", "claude", "chief"]))
          .max(5),
      })
      .parse(input);
    return db.tx(() => {
      const x = db.get("memory", grant.id);
      if (!x || x.revision !== grant.revision) throw Error("Note changed. Reopen it.");
      if (
        grant.destinations.length &&
        (db.meta("halt") ||
          db.meta("revoked") ||
          (x.scope !== "global" &&
            grant.destinations.some((a) => a !== "codex" && a !== "claude-code")))
      )
        throw Error("Dispatch locked or unsupported scope.");
      x.destinations = grant.destinations;
      x.revision++;
      db.put("memory", x.id, x);
      db.log("memory-access", x.id, { destinations: x.destinations });
      return "Sharing preferences updated.";
    });
  }
  if (action === "unschedule") {
    const id = z.string().parse(input);
    return db.tx(() => {
      const s = db.get("schedule", id);
      if (!s) throw Error("Unknown schedule");
      db.put("schedule", id, { ...s, enabled: false });
      db.log("unscheduled", id);
      return "Future runs disabled.";
    });
  }
  if (action === "timeline") {
    const v = z
      .object({ project: z.string(), query: z.string().max(150), after: z.string().optional() })
      .parse(input);
    return timeline(db, v.project, v.query, v.after ? Date.parse(v.after) : 0);
  }
  if (action === "decideNote") {
    const v = z
      .object({ id: z.string(), choice: z.enum(["keep", "dismiss"]), text: z.string().optional() })
      .parse(input);
    return db.tx(() => decideNote(db, v.id, v.choice, v.text));
  }
  if (action === "chatProject") {
    const v = z.object({ id: z.string(), project: z.string() }).parse(input);
    return db.tx(() => {
      if (
        !db.get("conversation", v.id) ||
        (v.project && !db.get("project", v.project)) ||
        db.meta("revoked")
      )
        throw Error("Choose a current chat and project.");
      db.put("meta", `chat-project:${v.id}`, v.project || null);
      db.log("chat-linked", v.id, { project: v.project });
      return "Updated the local timeline. No messages shared.";
    });
  }
  if (action === "search") return search(db, z.string().max(160).parse(input)).slice(0, 100);
  if (action === "chatInfo") {
    const c = db.get("conversation", z.string().parse(input));
    return c ? { at: c.updated, project: db.meta(`chat-project:${c.id}`) } : null;
  }
  if (action === "history") {
    const c = db.get("conversation", z.string().parse(input));
    return c ? transcript(db, c).slice(-60) : [];
  }
  if (action === "halt") {
    db.tx(() => {
      halt(db);
      if (demo) for (const t of db.all("task")) if (t.state === "stopping") move(db, t, "paused");
    });
    return "Emergency stop recorded.";
  }
  if (action === "unlock")
    return db.tx(() => unlock(db))
      ? "Unlocked. Resume held work individually."
      : "Check for tasks still stopping.";
  if (action === "forget")
    return db.tx(() => forget(db, z.string().parse(input)))
      ? "Transcript removed."
      : "Finish or discard pending turns first.";
  if (action === "permissions") {
    const { id, writes } = z.object({ id: z.string(), writes: z.boolean() }).parse(input);
    db.tx(() => permissions(db, id, writes));
    return "Project permission saved.";
  }
  if (demo) throw Error("Unavailable in the offline demo.");
  if (action === "revoke") {
    db.tx(() => revoke(db));
    return "Local profile revoked. Rotate tokens with each provider.";
  }
  if (db.meta("revoked")) throw Error("Revoked profile. Choose a fresh RELAY_HOME.");
  if (action === "connectSource" || action === "disconnectSource")
    return bindSource(db, input, action === "disconnectSource");
  if (action === "stopOutcome") return db.tx(() => cancelOutcome(db, z.string().parse(input)));
  if (action === "handoffTask") {
    const x = z
      .object({
        id: z.string(),
        project: z.string(),
        agent: z.enum(["codex", "claude"]),
        goal: z.string().trim().min(1).max(180),
        at: z.coerce.number(),
      })
      .parse(input);
    return db.tx(() => {
      const p = db.get("project", x.project);
      const c = db.get("conversation", x.id);
      if (!p || !c || x.at !== c.updated || (!db.meta("owner") && !db.meta("link-owner")))
        throw Error("Reopen the chat and select a paired project.");
      transfer(db, x.id, x.agent, p, x.goal, false);
      return "Preview queued for your private Slack DM. No work started.";
    });
  }
  if (action === "planOutcome") {
    const v = z
      .object({
        project: z.string(),
        goal: z.string().trim().min(1).max(420),
        writer: z.enum(["codex", "claude"]),
      })
      .parse(input);
    return db.tx(() => {
      const p = db.get("project", v.project);
      if (!p || (!db.meta("owner") && !db.meta("link-owner")))
        throw Error("Pair Slack and choose a writable project.");
      const o = proposeOutcome(db, p, v.goal, false, v.writer);
      db.notify(outcomePlan(db, o), {
        choice: { command: `start outcome ${o.id}`, label: "Start read-only audit" },
      });
      return "Plan queued for Slack. No task started.";
    });
  }
  if (action === "settings") return settings(db, input);
  if (action === "installMetadata") {
    if (db.meta("revoked") || db.meta("halt")) throw Error("Unlock your profile first.");
    return installMetadata(db, signal);
  }
  if (action === "doctor") {
    await doctor(db);
    const report = snapshot(db)
      .providers.slice(0, 2)
      .map((p) => `${p.label} · ${p.status}`);
    try {
      await imageId(runnerImage);
      report.push("Docker runner · available");
    } catch {
      report.push(
        "Docker runner · unavailable. Run pnpm runner for project work. Chat can still run.",
      );
    }
    report.push(
      process.env.RELAY_MODE === "cloud"
        ? "Cloud link · verify in Slack with mac queue"
        : db.meta("owner")
          ? "Slack paired"
          : "Slack needs pairing",
    );
    return report.join("\n");
  }
  if (action === "pair") return `DM this code within ten minutes · ${db.tx(() => db.pair())}`;
  if (action === "pilotProvider") {
    if (process.env.RELAY_PILOT !== "1" || running(db) || db.meta("halt"))
      throw Error("Stop the listener and open the unlocked pilot before changing providers.");
    const { agent, approved } = z
      .object({ agent: z.enum(["codex", "claude"]), approved: z.boolean() })
      .parse(input);
    db.tx(() => {
      db.put("meta", `pilot-approved-${agent}`, approved);
      db.put("meta", `health-${agent}-subscription`, {
        state: approved ? "Not checked" : "Review in setup",
        at: Date.now(),
      });
      db.log("pilot-provider", agent, { approved });
    });
    return true;
  }
  if (action === "login") {
    const agent = z.enum(["codex", "claude"]).parse(input);
    requirePilotApproval(db, agent);
    if (mode(agent) !== "subscription") throw Error("Switch the agent to subscription mode first.");
    if (process.platform !== "darwin")
      return `RELAY_HOME=${quote(db.root)} ${[process.execPath, ...cliArgs("login", agent)].map(quote).join(" ")}`;
    await signIn(db, agent, signal);
    await doctor(db);
    const state = db.meta<{ state: string }>(`health-${agent}-subscription`)?.state;
    if (state !== "login verified" && state !== "capacity")
      throw Error("Subscription unverified. Check your personal plan and sign in again.");
    return state;
  }
  if (action.startsWith("wizard.")) {
    if (process.platform !== "darwin" || !personal())
      throw Error("Use a personal Mac profile with paid APIs off.");
    switch (action) {
      case "wizard.tools":
        return clientsReady();
      case "wizard.install":
        if (running(db)) throw Error("Stop the listener before installing clients.");
        return installClients(db, signal);
      case "wizard.manifest":
        return manifest();
      case "wizard.slack": {
        if (running(db) || db.meta("owner"))
          throw Error("Stop the listener and use an unpaired profile.");
        const { tokens, team } = await slackAccount(input);
        if (db.meta("owner") || db.meta("revoked") || signal.aborted)
          throw Error("Setup changed. Check the profile.");
        settings(db, { selected: process.env.RELAY_MODE || "awake", values: tokens });
        return team;
      }
      case "wizard.check":
        return dockerReady();
      case "wizard.open":
        await openUtility(input);
        return true;
      case "wizard.build":
        await buildRunner(signal);
        return dockerReady();
      case "wizard.practice": {
        const { runner, git } = await dockerReady();
        if (!git || !runner)
          throw Error("Check Git and Docker before creating the practice project.");
        return practice(db);
      }
      case "wizard.finish":
        if (!db.meta("owner") || snapshot(db).link !== "connected")
          throw Error("Connect and pair Slack before finishing.");
        db.put("meta", "onboarding", false);
        return true;
    }
  }
  if (action === "projectInfo") {
    const v = z
      .object({
        id: z.string(),
        updated: z.coerce.number(),
        goal: z.string().trim().max(300),
        standards: z.string().trim().max(300).optional(),
        priority: z.coerce.number().int().min(0).max(99999).optional(),
        agent: z.enum(["codex", "claude"]).optional(),
        aliases: z.string().max(200),
      })
      .parse(input);
    const aliases = v.aliases
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    if (
      redact(v.standards ?? "") !== (v.standards ?? "") ||
      redact(v.goal + v.aliases) !== v.goal + v.aliases ||
      aliases.some((a) => !/^[-\w ]{2,48}$/.test(a))
    )
      throw Error("Use plain aliases of 2–48 characters and remove secrets.");
    return db.tx(() => {
      const project = db.get("project", v.id);
      if (!project || project.updated !== v.updated || db.meta("halt"))
        throw Error("Project changed or locked. Reopen it.");
      if (
        db
          .all("task")
          .some(
            (t) =>
              t.project === v.id && ["approval", "queued", "running", "stopping"].includes(t.state),
          )
      )
        throw Error("Pause pending work before changing project instructions.");
      db.put("project", v.id, {
        ...project,
        goal: v.goal,
        standards: v.standards ?? project.standards,
        priority: v.priority ?? project.priority,
        agent: v.agent ?? project.agent,
        aliases,
        updated: Math.max(Date.now(), project.updated + 1),
      });
      db.log("project-settings", v.id);
      return "Project context saved.";
    });
  }
  if (action === "binding") {
    const x = z
      .object({
        id: z.string(),
        name: z.string(),
        publish: z.literal("on").optional(),
        environment: z.string().optional(),
        host: z.string().optional(),
      })
      .parse(input);
    db.tx(() =>
      bindGitHub(db, x.id, x.name, !!x.publish, x.environment || undefined, x.host || undefined),
    );
    return "GitHub preferences saved. Each write still needs separate confirmation.";
  }
  if (action === "withdrawDraft") return withdrawDraft(db, input);
  if (action === "reopenDraft") return reopenDraft(db, input);
  if (action === "preferences") return preferences(db, input);
  if (action === "resultAction") return resultAction(db, input);
  if (action === "findProjects") return findProjects(input);
  if (action === "suggest") return suggest(db, input);
  if (action === "prepareDraft") return prepareDraft(db, input);
  if (action === "sendDraft") return sendDraft(db, input);
  if (action === "readChecks") return readChecks(db, input);
  if (action === "saveChecks") return saveChecks(db, input);
  if (action === "tryChecks") return tryChecks(db, input, signal);
  if (action === "discover") return discover(input);
  if (action === "enroll") return enroll(db, input);
  if (action === "clone") return clonePublic(db, input, signal);
  if (action === "visuals") {
    const v = z.object({ id: z.string(), revision: z.number() }).parse(input);
    const t = db.get("task", v.id);
    if (!t || t.revision !== v.revision || !["accepted", "review"].includes(t.state))
      throw Error("Reopen the current report.");
    const root = join(db.root, "evidence", t.id, `r${t.revision}`);
    const image = (path?: string) => {
      if (
        !path?.startsWith(`${root}/`) ||
        !/^([a-f0-9-]+\.png|before\/[a-f0-9-]+\.png)$/.test(path.slice(root.length + 1)) ||
        realpathSync(path) !== path ||
        statSync(path).size > 10000000
      )
        return;
      return readFileSync(path).toString("base64");
    };
    return t.evidence
      .filter((x) => x.artifact)
      .slice(0, 2)
      .map((x) => ({ label: x.check, before: image(x.before), after: image(x.artifact) }));
  }
  if (action === "chooseFolder") return chooseFolder(signal);
  if (action === "project") {
    const { name, path } = z
      .object({ name: z.string().min(1).max(60), path: z.string().startsWith("/") })
      .parse(input);
    const project = register(name, path);
    db.tx(() => {
      if (db.all("project").some((p) => p.id === project.id || p.path === project.path))
        throw Error("Already registered");
      db.put("project", project.id, project);
      db.log("project-add", project.id);
    });
    return "Project added with read-only access.";
  }
  if (action === "start") {
    if (db.meta("channel-owner")) throw Error("Start this transport with relay channel.");
    if (running(db)) throw Error("Relay is already running.");
    if (process.env.RELAY_MODE === "cloud") {
      cloudTransport();
      if (!process.env.RELAY_LINK_OWNER)
        throw Error("Complete the cloud link identity before starting.");
    } else if (
      !keychainItems(process.env.RELAY_KEYCHAIN).length &&
      (!process.env.SLACK_APP_TOKEN || !process.env.SLACK_BOT_TOKEN)
    )
      throw Error("Save both Slack tokens before starting.");
    if (process.env.RELAY_MODE === "awake" && process.platform !== "darwin")
      throw Error("Choose local mode on this computer. Awake requires macOS.");
    const child = spawn(process.execPath, cliArgs("start"), {
      env: { ...process.env, RELAY_HOME: db.root },
      detached: true,
      stdio: "ignore",
    });
    await new Promise<void>((ok, fail) => {
      child.once("spawn", ok);
      child.once("error", fail);
    });
    child.unref();
    return "Start requested. Check the connection status.";
  }
  if (action === "stop") {
    db.put("meta", "stop", true);
    return "Shutdown requested.";
  }
  throw Error("Unsupported control");
}

export async function dashboard(db: Store, demo = false, open = false) {
  const tour: Record<string, string> = demo
    ? JSON.parse(readFileSync(new URL("../ui/demo/assets.json", import.meta.url), "utf8"))
    : {};
  const secret = randomBytes(32).toString("hex");
  let origin = "";
  const install = new SlackInstall();
  function installAllowed() {
    return (
      !demo &&
      process.platform === "darwin" &&
      personal() &&
      !running(db) &&
      !db.meta("owner") &&
      !db.meta("halt") &&
      !db.meta("revoked") &&
      !db.meta("link-owner")
    );
  }
  const server = createServer(async (req, res) => {
    const end = (status: number, body: string | Buffer, type = "text/plain") => {
      res.writeHead(status, {
        "content-type":
          type.startsWith("font/") || type.includes("charset=") ? type : `${type}; charset=utf-8`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "content-security-policy":
          "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
      });
      res.end(body);
    };
    if (`http://${req.headers.host}` !== origin) return end(403, "Denied");
    if (req.method === "GET") {
      if (req.url?.startsWith("/slack/finish?")) {
        try {
          if (!installAllowed()) throw Error();
          const { tokens } = await install.finish(new URL(req.url, origin).searchParams);
          if (!installAllowed()) throw Error();
          settings(db, { selected: process.env.RELAY_MODE || "awake", values: tokens });
          return end(200, "Slack connected. Return to Relay to start the listener.");
        } catch {
          return end(400, "Slack connection failed or expired. Return to Relay and try again.");
        }
      }
      if (demo && req.url?.startsWith("/tour/")) {
        const name = req.url.slice(6) || "index.html";
        if (name === "workspace.js")
          return end(
            200,
            readFileSync(new URL("../ui/return.js", import.meta.url)),
            "text/javascript; charset=utf-8",
          );
        if (!Object.hasOwn(tour, name)) return end(404, "Missing");
        const data = readFileSync(new URL(`../ui/demo/${name}`, import.meta.url));
        return end(
          200,
          name === "index.html"
            ? data.toString().replace("</body>", '<script src="workspace.js"></script></body>')
            : data,
          tour[name],
        );
      }
      const item = new Map([
        ["/", ["index.html", "text/html"]],
        ["/app.js", ["app.js", "text/javascript"]],
        ["/wizard.js", ["wizard.js", "text/javascript"]],
        ["/wizard.css", ["wizard.css", "text/css"]],
        ["/style.css", ["style.css", "text/css"]],
        ["/mark.svg", ["mark.svg", "image/svg+xml"]],
      ]).get(req.url ?? "");
      if (!item) return end(404, "Missing");
      return end(200, readFileSync(new URL(`../ui/${item[0]}`, import.meta.url), "utf8"), item[1]);
    }
    if (
      req.method !== "POST" ||
      req.url !== "/control" ||
      req.headers.origin !== origin ||
      req.headers.authorization !== `Bearer ${secret}` ||
      req.headers["content-type"] !== "application/json"
    )
      return end(403, "Denied");
    try {
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 16000) return end(413, "Request too large");
      }
      const { action, input } = JSON.parse(raw);
      timer.refresh();
      const abort = new AbortController();
      res.once("close", () => abort.abort());
      if (action === "wizard.oauth") {
        if (!installAllowed())
          throw Error("Use an unlocked, unpaired personal Mac profile and stop the listener.");
        return end(
          200,
          JSON.stringify(install.begin(input, Number(new URL(origin).port))),
          "application/json",
        );
      }
      const result = await operation(db, z.string().parse(action), input, demo, abort.signal);
      end(200, JSON.stringify(result), "application/json");
    } catch (e) {
      end(
        400,
        JSON.stringify(e instanceof z.ZodError ? "Check the input fields." : errorText(e)),
        "application/json",
      );
    }
  });
  const timer = setTimeout(() => server.close(), 1200000);
  server.on("close", () => clearTimeout(timer));
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", ok);
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("Could not open local controls");
  origin = `http://127.0.0.1:${addr.port}`;
  const url = `${origin}/${demo ? "tour/" : ""}#${secret}`;
  if (open && process.platform === "darwin")
    execFileSync("/usr/bin/open", [url], { env: { HOME: process.env.HOME } });
  return { server, url };
}
