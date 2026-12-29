import { readFileSync } from "node:fs";
import type { Store } from "./store.js";

const version = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
// Only fixed labels, booleans and release/runtime versions cross this boundary.
// Do not serialize a dashboard snapshot, exception, log line or provider response.
function known(value: unknown, choices: string[]) {
  return choices.find((c) => value === c) ?? "unknown";
}
export function supportReport(db: Store, demo = false, now = Date.now()) {
  const provider = (agent: "codex" | "claude") => {
    const mode = known(process.env[`RELAY_${agent.toUpperCase()}_MODE`] ?? "subscription", [
      "subscription",
      "api",
    ]);
    const result = db.meta<{ at: number; state: string }>(`health-${agent}-${mode}`);
    const lastCheck = !result
      ? "not checked"
      : !(result.at <= now && now - result.at < 3600000)
        ? "expired"
        : known(result.state, ["login verified", "unavailable", "capacity"]);
    return { mode, lastCheck };
  };
  const heartbeat = db.meta<number>("heartbeat");
  const link = db.meta<{ state: string; at: number }>("connection");
  const selected = known(process.env.RELAY_MODE || "local", ["local", "awake", "cloud"]);
  const fresh =
    !!heartbeat &&
    heartbeat <= now &&
    now - heartbeat < 15000 &&
    (selected !== "cloud" || (!!link && link.at <= now && now - link.at < 45000));
  return {
    format: "relay-support-v1",
    version,
    platform: process.platform,
    architecture: process.arch,
    node: process.version,
    profile: demo ? "demo" : selected,
    paired: !!(db.meta("owner") || db.meta("link-owner")),
    listener: demo
      ? "simulated"
      : fresh
        ? known(link?.state, ["connected", "offline", "connecting", "stopped"])
        : "no recent heartbeat",
    locked: !!db.meta("halt"),
    revoked: !!db.meta("revoked"),
    codex: provider("codex"),
    claudeCode: provider("claude"),
    needsDeliveryReview: db
      .all("notice")
      .some((n) => n.status === "unknown" || n.launch?.receipt === "unknown"),
    needsChatReview: db
      .all("turn")
      .some((t) => ["uncertain", "capacity", "blocked"].includes(t.state)),
    needsTaskReview: db
      .all("task")
      .some((t) => ["failed", "capacity", "recovery"].includes(t.state)),
  };
}
