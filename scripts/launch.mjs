import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  checkedFile,
  checks,
  cleanSource,
  diskName,
  pilotIssues,
  pilotTemplate,
  sha,
} from "./release-lib.mjs";

const identity = cleanSource();
const [action, arch] = process.argv.slice(2);
const { commit, version } = identity;
const run = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
function repositoryChecks() {
  const api = (path) => JSON.parse(run("gh", "api", `repos/Kazu-Labs/relay/${path}`));
  const tests = [
    [
      "Protected main at this commit",
      () => {
        const b = api("branches/main");
        return b.protected && b.commit.sha === commit;
      },
    ],
    ["Private vulnerability reporting", () => api("private-vulnerability-reporting").enabled],
    [
      "Passing push checks for this commit",
      () =>
        api(`actions/workflows/check.yml/runs?branch=main&event=push&head_sha=${commit}&per_page=1`)
          .workflow_runs[0]?.conclusion === "success",
    ],
  ];
  let ok = true;
  for (const [label, test] of tests) {
    let result;
    try {
      result = !!test();
    } catch {
      result = undefined;
    }
    console.log(`${result === undefined ? "UNKNOWN" : result ? "PASS" : "BLOCKED"} · ${label}`);
    if (!result) ok = false;
  }
  return ok;
}
// Only mount a locally built image after Gatekeeper, notarization and team checks.
function verifyMac(file) {
  if (process.platform !== "darwin") throw Error("Verify the final image on macOS.");
  const team = process.env.RELAY_APPLE_TEAM_ID;
  if (!team || !/^[A-Z0-9]{10}$/.test(team)) throw Error("Set the public RELAY_APPLE_TEAM_ID.");
  function signature(target) {
    run(
      "/usr/bin/codesign",
      "--verify",
      "--strict",
      "--deep",
      "-R",
      `anchor apple generic and certificate leaf[subject.OU] = "${team}" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists`,
      target,
    );
  }
  signature(file);
  run("/usr/bin/xcrun", "stapler", "validate", file);
  run(
    "/usr/sbin/spctl",
    "--assess",
    "--type",
    "open",
    "--context",
    "context:primary-signature",
    file,
  );
  const mount = mkdtempSync(join(tmpdir(), "relay-inspect-"));
  run("/usr/bin/hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, file);
  try {
    const app = join(mount, "Relay.app");
    signature(app);
    run("/usr/sbin/spctl", "--assess", "--type", "execute", app);
    for (const bin of ["Relay", "node"])
      run("/usr/bin/lipo", join(app, "Contents/MacOS", bin), "-verify_arch", arch);
    const resources = join(app, "Contents/Resources");
    const stamp = JSON.parse(readFileSync(join(resources, "build.json"), "utf8"));
    if (stamp.arch !== arch || stamp.commit !== commit || stamp.version !== version)
      throw Error("Wrong installer build.");
    const dir = join(resources, "runtime");
    const inventory = JSON.parse(readFileSync(join(dir, "runtime-inventory.json"), "utf8"));
    checkedFile(dir, "THIRD-PARTY-NOTICES.txt", inventory.noticesSha256);
    if (!existsSync(join(dir, "NODE-LICENSE"))) throw Error("Missing Node license.");
    console.log("Review manually ·", inventory.review.join(", "));
  } finally {
    run("/usr/bin/hdiutil", "detach", mount);
    rmdirSync(mount);
  }
}
function main() {
  console.log(`Relay ${version} · ${commit}`);
  if (action === "status") {
    if (!repositoryChecks()) process.exitCode = 1;
    console.log("Repository checks only. Run release:verify for each signed build.");
    return;
  }
  if (!["pilot", "verify"].includes(action)) throw Error("Use status, pilot or verify.");
  const name = diskName(version, arch, true);
  const sum = readFileSync(resolve("dist", `${name}.sha256`), "utf8")
    .trim()
    .split("  ");
  if (sum.length !== 2 || sum[1] !== name) throw Error("Wrong checksum filename.");
  const file = checkedFile(resolve("dist"), name, sum[0]);
  verifyMac(file);
  const local = resolve("dist", `pilot-${commit.slice(0, 10)}-${arch}-${sum[0].slice(0, 10)}.json`);
  if (action === "pilot") {
    writeFileSync(local, `${JSON.stringify(pilotTemplate(identity, arch, sum[0]), null, 2)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
    console.log("Local review record ·", local);
    for (const [key, label] of Object.entries(checks)) console.log(`${key} · ${label}`);
    return;
  }
  const failures = pilotIssues(JSON.parse(readFileSync(local, "utf8")), identity, arch, sum[0]);
  if (!repositoryChecks()) failures.push("Repository checks pending.");
  if (failures.length) throw Error(failures.join("\n"));
  if (cleanSource().commit !== commit || sha(file) !== sum[0])
    throw Error("Recheck changed files.");
  console.log(
    "Local checks passed. Release-owner approval is still required. Nothing was published.",
  );
}
try {
  main();
} catch (e) {
  console.error("BLOCKED ·", e.message);
  process.exitCode = 1;
}
