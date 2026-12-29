import { execFileSync } from "node:child_process";
import { userInfo } from "node:os";
import { z } from "zod";

export function keychainItems(setting: string | undefined) {
  if (setting === "slack") return ["SLACK_APP_TOKEN", "SLACK_BOT_TOKEN"];
  if (setting === "1") return ["RELAY_OPENAI_API_KEY", "SLACK_APP_TOKEN", "SLACK_BOT_TOKEN"];
  return [];
}
export function config() {
  const env = process.env;
  const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
  z.object({
    RELAY_CONCURRENCY: z.coerce.number().int().min(1).max(12).optional(),
    RELAY_CHAT_DAILY_CALLS: z.coerce.number().int().min(0).optional(),
    RELAY_DAILY_USD: z.coerce.number().nonnegative().optional(),
    RELAY_RETENTION_DAYS: z.coerce.number().int().min(0).optional(),
    RELAY_DAILY_CALLS: z.coerce.number().int().min(0).optional(),
    RELAY_BATCH_SECONDS: z.coerce.number().min(0).max(86400).optional(),
    RELAY_QUIET_FROM: time.optional(),
    RELAY_QUIET_UNTIL: time.optional(),
    RELAY_MORNING: time.or(z.literal("")).optional(),
    RELAY_EVENING: time.or(z.literal("")).optional(),
  }).parse(env);
  new Intl.DateTimeFormat("en", { timeZone: env.RELAY_TZ || "Asia/Tokyo" });
  const items = keychainItems(env.RELAY_KEYCHAIN);
  if (!items.length) return;
  if (process.platform !== "darwin") throw Error("Keychain requires macOS");
  for (const k of items) {
    if (env[k]) continue;
    try {
      env[k] = execFileSync(
        "/usr/bin/security",
        ["find-generic-password", "-a", userInfo().username, "-s", `relay.${k}`, "-w"],
        { timeout: 30000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: {} },
      ).trim();
    } catch {
      throw Error(`Missing or inaccessible Keychain item relay.${k}`);
    }
  }
}
