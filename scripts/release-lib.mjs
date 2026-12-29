import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
export const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
export function cleanSource() {
  if (git("status", "--porcelain", "--untracked-files=all").trim())
    throw Error("Use a clean checkout, including untracked files, before staging a release.");
  const commit = git("rev-parse", "HEAD").trim();
  const { version } = JSON.parse(git("show", `${commit}:package.json`));
  if (
    !/^\d+\.\d+\.\d+(-[.\da-z-]+)?$/.test(version) ||
    !git("show", `${commit}:src/cli.ts`).includes(`.version("${version}")`)
  )
    throw Error("CLI and package versions must match.");
  return { commit, version };
}
export function diskName(version, arch, signed) {
  if (!["arm64", "x86_64"].includes(arch)) throw Error("Specify arm64 or x86_64.");
  return `Relay-${version}-${arch}${signed ? "" : "-adhoc"}.dmg`;
}
export function checkedFile(dir, name, digest) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]+$/.test(name)) throw Error("Unsafe release filename.");
  const file = join(dir, name);
  if (!lstatSync(file).isFile() || !/^[a-f0-9]{64}$/.test(digest) || sha(file) !== digest)
    throw Error(`Unexpected file or SHA-256 mismatch for ${name}.`);
  return file;
}
export const checks = {
  providerTerms: "Current subscription permissions, overages off and pinned CLI contracts",
  distribution:
    "License review including all inventory exceptions, Node, npm and optional components",
  install: "Clean Mac, Gatekeeper, first launch outside checkout and Keychain",
  slack: "Private Slack DM pairing, reply, reconnect, duplicate event and revoked access",
  continuity: "Both subscription logins, chat and task resumption, no API fallback",
  isolation:
    "Denied write, approved edit, failing then passing tests, browser proof and independent review",
  recovery: "Emergency stop, interrupted work, stale approval, capacity and uncertain delivery",
  lifecycle: "Upgrade, rollback, backup recovery and uninstall on target hardware",
  pilots: "Independent pilot with consent, no unresolved release blockers",
  review: "Review source, history, media, checksums and privacy guidance",
};
export function pilotTemplate(identity, arch, digest) {
  return {
    ...identity,
    arch,
    dmgSha256: digest,
    verifiedOn: "",
    macOS: "",
    codex: "",
    claudeCode: "",
    docker: "",
    checks: Object.fromEntries(Object.keys(checks).map((k) => [k, false])),
  };
}
export function pilotIssues(record, identity, arch, digest) {
  const failures = [];
  for (const [key, value] of Object.entries({ ...identity, arch, dmgSha256: digest }))
    if (!value || record?.[key] !== value) failures.push(`Wrong or missing ${key}`);
  if (!/^[a-f0-9]{64}$/.test(digest)) failures.push("Missing DMG hash");
  const day = record?.verifiedOn;
  const date = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== day || +date > Date.now())
    failures.push("Enter a valid past or current date");
  for (const key of ["macOS", "codex", "claudeCode", "docker"])
    if (typeof record?.[key] !== "string" || !/^\d+\.\d+(\.\d+)?$/.test(record[key]))
      failures.push(`Record ${key} version`);
  for (const [key, label] of Object.entries(checks))
    if (record?.checks?.[key] !== true) failures.push(label);
  return failures;
}
export function verifyInventory(dir, names, hashes) {
  if (
    new Set(names).size !== names.length ||
    JSON.stringify(Object.keys(hashes).sort()) !== JSON.stringify([...names].sort())
  )
    throw Error("Release file list mismatch.");
  for (const name of names) checkedFile(dir, name, hashes[name]);
}
