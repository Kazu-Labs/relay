import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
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
import { bridge } from "./bridge.js";
import { type Store, uid } from "./store.js";
import { resultSchema } from "./workspace.js";

const flags = ["--restricted", "--strict-mcp-config"];
export function checkClaude(db: Store, cwd = db.root) {
  requirePilotApproval(db, "claude");
  const env = environment("claude", db.root);
  try {
    const status = execFileSync("claude", [...flags, "auth", "status", "--json"], {
      cwd,
      env,
      timeout: 12000,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });
    authenticate("claude", JSON.parse(status));
    health(db, "claude", "login verified");
    return env;
  } catch {
    throw new Unavailable(
      `Claude ${mode("claude")} unavailable. Check claude auth status and CLI version.`,
    );
  }
}
export function claude(db: Store): Adapter {
  return {
    name: "claude",
    run: (t, p, prompt, h) => runClaude(db, t, prompt, h, p.usd),
  };
}
export async function runClaude(db: Store, t: Session, prompt: string, h: Hooks, usd?: number) {
  const chat = usd === undefined;
  const env = checkClaude(db);
  h.signal.throwIfAborted();
  const id = t.session ?? uid();
  const terminal = chat ? undefined : await bridge(db, t, h);
  const cwd = terminal?.cwd ?? t.importDir ?? join(db.root, "sessions", t.id);
  if (!t.importDir) mkdirSync(cwd, { recursive: true, mode: 0o700 });
  const proc = spawn(
    "claude",
    [
      ...flags,
      "-p",
      ...(terminal
        ? ["--mcp-config", terminal.config, "--allowedTools", "mcp__relay__shell"]
        : ["--safe-mode"]),
      "--verbose",
      "--output-format",
      "stream-json",
      "--tools",
      "",
      "--permission-mode",
      "dontAsk",
      ...(chat ? [] : ["--json-schema", JSON.stringify(z.toJSONSchema(resultSchema))]),
      t.session ? "--resume" : "--session-id",
      id,
      ...(mode("claude") === "api" ? ["--max-budget-usd", String(usd)] : []),
    ],
    { cwd, env },
  );
  let exited = false;
  const stopped = new Promise<void>((resolve) => {
    proc.once("close", () => {
      exited = true;
      resolve();
    });
  });
  proc.on("error", () => proc.stdout.destroy());
  proc.stdin.on("error", () => {});
  proc.stderr.resume();
  const stop = () => {
    proc.kill("SIGINT");
    setTimeout(() => {
      if (!exited) proc.kill("SIGKILL");
    }, 2000).unref();
  };
  h.signal.addEventListener("abort", stop, { once: true });
  const lines = createInterface({ input: proc.stdout });
  proc.stdin.end(prompt);
  let limited = false,
    reset: number | undefined,
    acked = false;
  try {
    for await (const line of lines) {
      const event = JSON.parse(line);
      if (event.session_id && event.session_id !== id) throw Error("Claude session mismatch");
      h.heartbeat();
      if (
        event.type === "system" &&
        event.subtype === "init" &&
        event.session_id === id &&
        !acked
      ) {
        h.ack(id, event.uuid ?? id);
        acked = true;
      }
      if (event.type === "rate_limit_event") {
        const info = event.rate_limit_info;
        if (
          mode("claude") === "subscription" &&
          (info?.isUsingOverage ||
            info?.overageInUse ||
            info?.overageEnabled ||
            info?.rateLimitType === "overage")
        ) {
          health(db, "claude", "capacity");
          throw new Capacity(
            "Claude reported extra usage. Disable usage credits and check your provider activity before resuming. The current request may already have used credits.",
          );
        }
        limited ||= info?.status === "rejected";
        reset = typeof info?.resetsAt === "number" ? info.resetsAt : undefined;
        health(
          db,
          "claude",
          limited ? "capacity" : "connected",
          typeof info?.utilization === "number"
            ? `${Math.round(info.utilization * 100)}% used (${info.rateLimitType})`
            : info?.status,
          reset,
        );
      }
      if (event.type === "assistant" && event.error === "rate_limit") limited = true;
      if (event.type === "result") {
        if (
          limited ||
          (event.is_error && /usage limit|rate limit|hit your limit/i.test(event.result ?? ""))
        )
          throw new Capacity(
            "Claude limit reached" +
              (reset ? ` until ${new Date(reset * 1000).toISOString()}` : ""),
          );
        if (!acked || event.session_id !== id || event.is_error || event.subtype !== "success")
          throw Error("Claude failed or session unavailable. Inspect locally.");
        if (event.permission_denials?.length)
          throw Error("Claude requested a blocked tool. No permission granted.");
        if (chat) return { summary: z.string().min(1).parse(event.result), question: "" };
        return resultSchema.parse(event.structured_output ?? JSON.parse(event.result));
      }
    }
    if (limited) throw new Capacity("Claude limit reached");
    throw Error("Claude disconnected without a result. Check session and login.");
  } finally {
    if (!exited) stop();
    terminal?.close();
    await stopped;
  }
}
