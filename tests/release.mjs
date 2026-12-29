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
    ["macos/npm", "npm"],
    ["macos/npm/node_modules/example", "example"],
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
    join(root, "macos/npm/node_modules/example/package.json"),
    JSON.stringify({ name: "@anthropic-ai/claude-agent-sdk", version: "1.0.0" }),
  );
  assert.throws(() => inventory(root), /separately/);
});
