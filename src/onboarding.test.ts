import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import dotenv from "dotenv";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { firstRun, manifest, personal, practice, signIn, slackAccount } from "./onboarding.js";
import { Store } from "./store.js";

let db: Store;
beforeEach(() => {
  db = new Store(mkdtempSync(join(tmpdir(), "wizard-")));
  vi.stubEnv("RELAY_CODEX_MODE", "subscription");
  vi.stubEnv("RELAY_CLAUDE_MODE", "subscription");
});
afterEach(() => {
  db.db.close();
  vi.unstubAllEnvs();
});

it("initializes an owner-only subscription profile once and preserves an existing file", () => {
  firstRun(db);
  const path = join(db.root, ".env");
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(db.meta("onboarding")).toBe(true);
  expect(dotenv.parse(readFileSync(path))).toMatchObject({
    RELAY_MODE: "awake",
    RELAY_CODEX_MODE: "subscription",
    RELAY_CLAUDE_MODE: "subscription",
    RELAY_DAILY_USD: "0",
    RELAY_CHAT_APIS: "off",
  });
  writeFileSync(path, "RELAY_MODE=local");
  firstRun(db);
  expect(readFileSync(path, "utf8")).toBe("RELAY_MODE=local");
  vi.stubEnv("RELAY_OPENAI_API_KEY", "synthetic");
  expect(personal()).toBe(false);
});
it("invokes only the official subscription commands without ambient credentials or a terminal", async () => {
  for (const k of [
    "RELAY_OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "SLACK_BOT_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
  ])
    vi.stubEnv(k, "fixture");
  vi.stubEnv("PATH", db.root);
  for (const agent of ["codex", "claude"] as const) {
    writeFileSync(
      join(db.root, agent),
      `#!/bin/sh
test ! -t 0 && test -z "$RELAY_OPENAI_API_KEY$ANTHROPIC_API_KEY$OPENAI_API_KEY$SLACK_BOT_TOKEN$CLAUDE_CODE_OAUTH_TOKEN" || exit 1
echo "$*|$CODEX_HOME" > args
`,
      { mode: 0o700 },
    );
    await signIn(db, agent, new AbortController().signal);
    expect(readFileSync(join(db.root, "args"), "utf8").trim()).toBe(
      agent === "codex" ? `login|${join(db.root, "codex-subscription")}` : "auth login --claudeai|",
    );
  }
  vi.stubEnv("RELAY_CLAUDE_MODE", "api");
  await expect(signIn(db, "claude", new AbortController().signal)).rejects.toThrow(/subscription/);
});
it("validates each Slack credential only against its own endpoint and keeps errors private", async () => {
  const { json } = manifest();
  expect(JSON.parse(json).oauth_config.scopes.bot).toEqual(["chat:write", "im:history"]);
  const tokens = { SLACK_APP_TOKEN: "xapp-synthetic", SLACK_BOT_TOKEN: "xoxb-synthetic" };
  const routes: string[] = [];
  const verify: typeof fetch = async (url, options) => {
    const bot = String(url).endsWith("auth.test");
    routes.push(String(url));
    expect(options?.redirect).toBe("error");
    expect(new Headers(options?.headers).get("authorization")).toBe(
      `Bearer ${bot ? tokens.SLACK_BOT_TOKEN : tokens.SLACK_APP_TOKEN}`,
    );
    return Response.json(
      bot
        ? { ok: true, team: "Fixture", team_id: "T1", bot_id: "B1" }
        : { ok: true, url: "wss://example.invalid" },
    );
  };
  expect((await slackAccount(tokens, verify)).team).toBe("Fixture");
  expect(routes).toEqual([
    "https://slack.com/api/auth.test",
    "https://slack.com/api/apps.connections.open",
  ]);
  await expect(
    slackAccount(tokens, async () => {
      throw Error(tokens.SLACK_BOT_TOKEN);
    }),
  ).rejects.toThrow(/^Slack could not verify the bot token/);
  await expect(slackAccount({ ...tokens, SLACK_APP_TOKEN: "invalid" }, verify)).rejects.toThrow();
  expect(routes).toHaveLength(2);
});
it("creates one unqueued practice repo with a failing test and never re-enables access", () => {
  expect(practice(db)).toBe("playground");
  expect(practice(db)).toBe("playground");
  const p = db.get("project", "playground")!;
  expect(p.execution?.browser?.expect).toBe("Ready");
  expect(spawnSync(process.execPath, ["--test"], { cwd: p.path }).status).toBe(1);
  expect(db.all("task")).toHaveLength(0);
  db.put("project", p.id, { ...p, writes: false });
  expect(() => practice(db)).toThrow(/already/);
  expect(db.get("project", p.id)?.writes).toBe(false);
});
