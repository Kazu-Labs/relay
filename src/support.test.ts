import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { keychainItems } from "./config.js";
import { verifyInstaller } from "./onboarding.js";
import { Store } from "./store.js";
import { supportReport } from "./support.js";

afterEach(() => vi.unstubAllEnvs());
it("only exports fixed states, never payloads or untrusted provider and config strings", () => {
  const db = new Store(mkdtempSync(join(tmpdir(), "relay-private-marker-")));
  try {
    const secret = "private-marker";
    vi.stubEnv("RELAY_MODE", secret);
    vi.stubEnv("RELAY_CODEX_MODE", "subscription");
    vi.stubEnv("RELAY_CLAUDE_MODE", secret);
    vi.stubEnv("RELAY_OPENAI_API_KEY", secret);
    const now = Date.now();
    db.put("meta", "owner", { team: secret, channel: secret, user: secret });
    db.put("meta", "heartbeat", now);
    db.put("meta", "connection", { state: secret, at: now });
    db.put("meta", "health-codex-subscription", { state: secret, quota: secret, at: now });
    db.put("turn", secret, {
      text: secret,
      id: secret,
      at: now,
      conversation: secret,
      state: "uncertain",
    });
    db.notify(secret);
    db.log(secret, secret, { secret });
    const report = supportReport(db, false, now);
    expect(report).toMatchObject({
      paired: true,
      profile: "unknown",
      listener: "unknown",
      needsChatReview: true,
      codex: { mode: "subscription", lastCheck: "unknown" },
      claudeCode: { mode: "unknown" },
    });
    expect(JSON.stringify(report)).not.toContain(secret);
    db.put("meta", "health-codex-subscription", { state: "login verified", at: now });
    expect(supportReport(db, false, now).codex.lastCheck).toBe("login verified");
    expect(supportReport(db, false, now + 3600000).codex.lastCheck).toBe("expired");
  } finally {
    db.db.close();
    rmSync(db.root, { recursive: true, force: true });
  }
});
it("supports Slack-only Keychain retrieval without requesting a paid key", () => {
  expect(keychainItems("slack")).toEqual(["SLACK_APP_TOKEN", "SLACK_BOT_TOKEN"]);
  expect(keychainItems("1")).toContain("RELAY_OPENAI_API_KEY");
  expect(keychainItems(undefined)).toEqual([]);
});

it("rejects a changed npm archive before extraction", () => {
  expect(() => verifyInstaller(Buffer.from("bad archive"))).toThrow("does not match npm");
});
