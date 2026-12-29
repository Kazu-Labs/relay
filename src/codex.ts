import { spawn } from "node:child_process";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";
import type { Adapter, Hooks, Session } from "./agent.js";
import {
  authenticate,
  Capacity,
  environment,
  health,
  mode,
  requirePilotApproval,
  Unavailable,
} from "./auth.js";
import { shellSchema } from "./sandbox.js";
import type { Store } from "./store.js";
import { resultSchema } from "./workspace.js";

function server(db: Store, cwd: string, personalProfile = false) {
  requirePilotApproval(db, "codex");
  const env = environment("codex", db.loginRoot);
  if (personalProfile) {
    if (mode("codex") !== "subscription")
      throw new Unavailable("Personal Codex imports require subscription mode");
    delete env.CODEX_HOME;
  }
  const child = spawn(
    "codex",
    [
      "app-server",
      "--forced-login-method",
      mode("codex") === "subscription" ? "chatgpt" : "api",
      "--disable",
      "shell_tool",
      "--disable",
      "unified_exec",
      "--disable",
      "multi_agent",
      ...[
        "apps",
        "plugins",
        "hooks",
        "image_generation",
        "view_image",
        "skill_mcp_dependency_install",
      ].flatMap((x) => ["--disable", x]),
      "-c",
      "mcp_servers={}",
      "-c",
      'web_search="disabled"',
      "-c",
      'model_provider="openai"',
    ],
    { cwd, env },
  );
  child.on("error", () => child.stdout.destroy());
  child.stdin.on("error", () => {});
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const closed = new Promise<void>((resolve) => child.on("close", () => resolve()));
  let seq = 0,
    blocked = false;
  function send(data: unknown) {
    child.stdin.write(`${JSON.stringify(data)}\n`);
  }
  async function next(tool?: (params: unknown) => Promise<unknown>) {
    for (;;) {
      const line = await lines.next();
      if (line.done) throw Error("Codex disconnected. Check installation and session.");
      const msg = JSON.parse(line.value);
      if (msg.method && msg.id != null) {
        if (tool && msg.method === "item/tool/call") {
          send({ id: msg.id, result: await tool(msg.params) });
          continue;
        }
        blocked = true;
        if (msg.method.endsWith("/requestApproval"))
          send({ id: msg.id, result: { decision: "decline" } });
        else
          send({ id: msg.id, error: { code: -32601, message: "Relay policy denied this tool" } });
        continue;
      }
      return msg;
    }
  }
  async function call(method: string, params: unknown) {
    const id = ++seq;
    send({ id, method, params });
    for (;;) {
      const msg = await next();
      if (msg.id !== id) continue;
      if (msg.error) {
        if (/usage limit|rate limit/i.test(msg.error.message))
          throw new Capacity("Codex limit reached");
        throw Error(`Codex rejected ${method}. Check login, version and session.`);
      }
      return msg.result;
    }
  }
  async function login() {
    const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
    try {
      await call("initialize", {
        clientInfo: { name: "relay", version: "0.6.0-alpha.1" },
        capabilities: { experimentalApi: true },
      });
      send({ method: "initialized" });
      if (personalProfile) {
        const { config } = await call("config/read", {
          includeLayers: false,
          excludeOrigins: true,
          cwd,
        });
        if (
          !config ||
          Object.keys(config.mcp_servers ?? {}).length ||
          config.notify?.length ||
          config.openai_base_url ||
          config.chatgpt_base_url ||
          config.model_providers?.openai
        )
          throw new Unavailable(
            "Unsafe custom profile. Remove MCP, custom endpoints and notification hooks.",
          );
      }
      authenticate("codex", (await call("account/read", { refreshToken: false })).account);
      const limits = await call("account/rateLimits/read", {}).catch((e) => {
        if (e instanceof Capacity || e instanceof Unavailable) throw e;
        return null;
      });
      if (mode("codex") === "subscription" && limits?.rateLimits?.spendControlReached === true) {
        health(db, "codex", "capacity");
        throw new Capacity(
          "Codex spending limit reached. Check the original account before resuming.",
        );
      }
      const windows = [limits?.rateLimits?.primary, limits?.rateLimits?.secondary].filter(
        (w) => typeof w?.usedPercent === "number",
      );
      const quota = windows
        .map(
          (w) =>
            100 -
            w.usedPercent +
            "% left" +
            (w.windowDurationMins ? ` / ${w.windowDurationMins} min` : ""),
        )
        .join(", ");
      const full = windows.find((w) => w.usedPercent >= 100);
      health(db, "codex", full ? "capacity" : "login verified", quota, full?.resetsAt);
      if (full)
        throw new Capacity(
          "Codex limit reached" +
            (full.resetsAt ? ` until ${new Date(full.resetsAt * 1000).toISOString()}` : ""),
        );
    } catch (e) {
      if (e instanceof Capacity || e instanceof Unavailable) throw e;
      throw new Unavailable("Codex unavailable. Verify the CLI and run relay login codex.");
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    login,
    call,
    next,
    blocked: () => blocked,
    interrupt(threadId: string, turnId: string) {
      send({ id: ++seq, method: "turn/interrupt", params: { threadId, turnId } });
    },
    async close() {
      child.stdin.end();
      const timer = setTimeout(() => child.kill("SIGKILL"), 1500);
      await closed;
      clearTimeout(timer);
    },
  };
}
export async function checkCodex(db: Store) {
  const s = server(db, db.root);
  try {
    await s.login();
  } finally {
    await s.close();
  }
}
export function codex(db: Store): Adapter {
  return {
    name: "codex",
    run: (t, _, prompt, h) => runCodex(db, t, prompt, h, false),
  };
}

export async function runCodex(db: Store, t: Session, prompt: string, h: Hooks, chat = true) {
  const runDir = join(db.root, "sessions", t.id);
  mkdirSync(runDir, { recursive: true });
  const cwd = realpathSync(runDir);
  const s = server(db, cwd, t.personalProfile);
  let threadId = "",
    turnId = "";
  h.signal.addEventListener(
    "abort",
    () => {
      if (threadId && turnId) s.interrupt(threadId, turnId);
      void s.close();
    },
    { once: true },
  );
  try {
    await s.login();
    h.signal.throwIfAborted();
    const opened = await s.call(t.session ? "thread/resume" : "thread/start", {
      threadId: t.session,
      dynamicTools:
        chat || t.session
          ? undefined
          : [
              {
                type: "function",
                name: "relay_shell",
                description:
                  "Run a POSIX command in the isolated project. Returns exit status and output. Files persist across commands.",
                inputSchema: z.toJSONSchema(shellSchema),
              },
            ],
      cwd,
      sandbox: "read-only",
      approvalPolicy: "never",
      modelProvider: "openai",
    });
    threadId = z.string().min(1).parse(opened.thread.id);
    if (
      (t.session && t.session !== threadId) ||
      opened.cwd !== cwd ||
      opened.modelProvider !== "openai" ||
      opened.sandbox?.type !== "readOnly" ||
      opened.sandbox.networkAccess
    )
      throw Error("Codex identity or sandbox mismatch");
    h.signal.throwIfAborted();
    const started = await s.call("turn/start", {
      threadId,
      input: [{ type: "text", text: prompt }],
      outputSchema: chat ? undefined : z.toJSONSchema(resultSchema),
    });
    turnId = z.string().min(1).parse(started.turn.id);
    h.ack(threadId, turnId);
    const receipts = new Map<string, unknown>();
    const handleTool = async (input: unknown) => {
      const params = z
        .object({
          threadId: z.literal(threadId),
          turnId: z.literal(turnId),
          callId: z.string().min(1),
          tool: z.literal("relay_shell"),
          arguments: shellSchema,
          supportedResultFormat: z.string().nullish(),
        })
        .parse(input);
      if (receipts.has(params.callId)) return receipts.get(params.callId);
      const outcome = await h.shell(params.arguments);
      const result =
        params.supportedResultFormat === "structuredContent"
          ? { success: true, structuredContent: outcome }
          : {
              success: true,
              contentItems: [{ type: "inputText", text: JSON.stringify(outcome) }],
            };
      receipts.set(params.callId, result);
      return result;
    };
    let answer = "";
    for (;;) {
      const { method, params } = await s.next(chat ? undefined : handleTool);
      if (params?.threadId !== threadId) continue;
      h.heartbeat();
      if (
        method === "item/completed" &&
        params.turnId === turnId &&
        params.item.type === "agentMessage"
      )
        answer = params.item.text;
      if (method === "turn/completed" && params.turn.id === turnId) {
        const turn = params.turn;
        if (
          turn.error?.codexErrorInfo === "usageLimitExceeded" ||
          /usage limit|rate limit/i.test(turn.error?.message ?? "")
        )
          throw new Capacity("Codex limit reached");
        if (s.blocked()) throw Error("Codex requested a blocked tool. No permission granted.");
        if (turn.status !== "completed")
          throw Error(`Codex turn ${turn.status}. Inspect session before retrying.`);
        return chat
          ? { summary: z.string().min(1).parse(answer), question: "" }
          : resultSchema.parse(JSON.parse(answer));
      }
    }
  } finally {
    await s.close();
  }
}
const thread = z.object({
  id: z.string().uuid(),
  name: z.string().nullish(),
  preview: z.string(),
  cwd: z.string(),
  status: z.object({ type: z.string() }),
  modelProvider: z.string(),
});
export async function codexThreads(db: Store, personal: boolean, id?: string) {
  const s = server(db, db.root, personal);
  try {
    await s.login();
    const response = (
      await s.call("thread/list", {
        limit: 100,
        archived: false,
        currentAccountOnly: true,
        includedThreadIds: id ? [id] : undefined,
      })
    ).data;
    return z
      .array(thread)
      .parse(response)
      .filter((x) => x.modelProvider === "openai" && ["idle", "notLoaded"].includes(x.status.type))
      .map((x) => ({ id: x.id, title: x.name || x.preview, cwd: x.cwd }));
  } finally {
    await s.close();
  }
}
