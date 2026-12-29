import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inventory } from "../macos/inventory.mjs";
import {
  checkedFile,
  checks,
  diskName,
  pilotIssues,
  pilotTemplate,
  sha,
  verifyInventory,
} from "../scripts/release-lib.mjs";

test("the list is exact, the digest binds the content and links cannot substitute release files", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "relay-verify-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "demo.html");
  writeFileSync(file, "original");
  const hash = sha(file);
  const hashes = { "demo.html": hash };
  verifyInventory(dir, ["demo.html"], hashes);
  assert.throws(() => verifyInventory(dir, ["demo.html", "unlisted"], hashes));
  assert.throws(() => verifyInventory(dir, ["demo.html"], { ...hashes, "private.json": hash }));
  assert.throws(() => checkedFile(dir, "../demo.html", hash));
  symlinkSync(file, join(dir, "link.html"));
  assert.throws(() => checkedFile(dir, "link.html", hash));
  writeFileSync(file, "replaced");
  assert.throws(() => verifyInventory(dir, ["demo.html"], hashes));
});
test("testing never overwrites a signed DMG, evidence is tied to one exact build", () => {
  const identity = { commit: "1".repeat(40), version: "0.6.0-alpha.1" };
  const arch = "arm64",
    hash = "2".repeat(64);
  assert.notEqual(diskName(identity.version, arch, false), diskName(identity.version, arch, true));
  assert.throws(() => diskName(identity.version, "../arm", true));
  const record = pilotTemplate(identity, arch, hash);
  const problems = () => pilotIssues(record, identity, arch, hash);
  assert(problems().length >= Object.keys(checks).length);
  Object.assign(record, {
    macOS: "14.5",
    docker: "4.12.0",
    codex: "0.180.0",
    claudeCode: "2.1.358",
    verifiedOn: "2026-01-01",
  });
  for (const k of Object.keys(record.checks)) record.checks[k] = true;
  assert.deepEqual(problems(), []);
  for (const [k, v] of [
    ["arch", "x86_64"],
    ["version", "0.1.0"],
    ["commit", "f".repeat(40)],
    ["dmgSha256", "0".repeat(64)],
    ["verifiedOn", "2099-12-31"],
    ["verifiedOn", "2026-02-30"],
    ["codex", "unverified"],
  ]) {
    assert(pilotIssues({ ...record, [k]: v }, identity, arch, hash).length);
  }
  record.checks.slack = "yes";
  assert.deepEqual(problems(), [checks.slack]);
});
test("runtime inventory covers nested packages and stops a bundled agent", (t) => {
  const root = mkdtempSync(join(tmpdir(), "relay-inventory-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, name] of [
    ["node_modules/parent", "parent"],
    ["node_modules/parent/node_modules/example", "example"],
    ["node_modules/.pnpm/bolt/node_modules/@slack/bolt", "@slack/bolt"],
  ]) {
    const dir = join(root, path);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name, version: "1.0.0", license: "MIT" }),
    );
    if (name !== "example") writeFileSync(join(dir, "LICENSE"), "Synthetic fixture");
  }
  const result = inventory(root);
  assert.equal(result.components.length, 3);
  assert.deepEqual(result.review, ["example@1.0.0"]);
  assert.equal(sha(join(root, "THIRD-PARTY-NOTICES.txt")), result.noticesSha256);
  writeFileSync(
    join(root, "node_modules/parent/node_modules/example/package.json"),
    JSON.stringify({ name: "@anthropic-ai/claude-agent-sdk", version: "1.0.0" }),
  );
  assert.throws(() => inventory(root), /separately/);
  for (const name of [
    "npm",
    "standardwebhooks",
    "@npmcli/agent",
    "@sigstore/verify",
    "qrcode-terminal",
    "spdx-exceptions",
    "spdx-license-ids",
  ]) {
    writeFileSync(
      join(root, "node_modules/parent/node_modules/example/package.json"),
      JSON.stringify({ name, version: "1.0.0" }),
    );
    assert.throws(() => inventory(root), /Excluded distribution dependency/);
  }
});

import { protect } from "../scripts/protect.mjs";

test("owner setup is read-only by default, binds required checks and preserves existing policies", () => {
  let enabled = false,
    rule;
  const writes = [];
  const api = (endpoint, method = "GET", body) => {
    if (method === "PUT") {
      writes.push(endpoint);
      if (endpoint === "private-vulnerability-reporting") enabled = true;
      else if (endpoint === "branches/main/protection") rule = body;
      else assert.fail("unexpected update");
      return null;
    }
    switch (endpoint) {
      case "":
        return {
          full_name: "Kazu-Labs/relay",
          default_branch: "main",
          permissions: { admin: true },
        };
      case "private-vulnerability-reporting":
        return { enabled };
      case "branches/main":
        return { protected: !!rule };
      case "branches/main/protection":
        return {
          ...rule,
          enforce_admins: { enabled: rule.enforce_admins },
          required_conversation_resolution: { enabled: true },
        };
      case "rules/branches/main":
        return [];
      case "commits/main/check-runs":
        return {
          check_runs: ["ubuntu", "macos"].map((os) => ({
            name: `offline (${os}-latest)`,
            app: { id: 15368 },
            conclusion: "success",
          })),
        };
      default:
        throw Error("unexpected endpoint");
    }
  };
  const report = () => {};
  assert.equal(protect(api, false, report), false);
  assert.deepEqual(writes, []);
  assert.equal(protect(api, true, report), true);
  assert.equal(protect(api, true, report), true);
  assert.equal(rule.required_status_checks.checks.length, 2);
  assert.equal(rule.required_pull_request_reviews.required_approving_review_count, 0);
  assert.equal(rule.allow_deletions, false);
  assert.equal(rule.allow_force_pushes, false);
  rule = {};
  assert.equal(protect(api, true, report), false);
  assert.deepEqual(writes, ["private-vulnerability-reporting", "branches/main/protection"]);
});

import { pilotEnvironment } from "../scripts/pilot.mjs";

test("personal pilot isolates existing Slack and model credentials and pins zero API spend", () => {
  const env = pilotEnvironment("/Users/test", {
    PATH: "/usr/bin",
    SLACK_BOT_TOKEN: "secret",
    OPENAI_API_KEY: "secret",
    RELAY_OPENAI_API_KEY: "secret",
    ANTHROPIC_API_KEY: "secret",
    RELAY_HOME: "/secret",
    RELAY_CODEX_MODE: "api",
    RELAY_CLAUDE_MODE: "api",
    RELAY_DAILY_USD: "5",
    RELAY_CHAT_APIS: "openai",
    CLAUDE_CONFIG_DIR: "/secret",
  });
  assert.equal(env.RELAY_HOME, "/Users/test/.relay-pilot");
  assert.equal(env.RELAY_DAILY_USD, "0");
  assert.equal(env.RELAY_CHAT_APIS, "off");
  assert.equal(env.RELAY_CLAUDE_MODE, "subscription");
  assert.equal(env.RELAY_CODEX_MODE, "subscription");
  assert(!JSON.stringify(env).includes("secret"));
});
