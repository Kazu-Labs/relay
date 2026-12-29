import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanSource, sha, verifyInventory } from "./release-lib.mjs";
import "./source.mjs";

const identity = cleanSource();
for (const entry of ["guide", "preview"])
  execFileSync(process.execPath, [`scripts/${entry}.mjs`, "--build"], { stdio: "inherit" });
const { commit, version } = identity;
const prefix = `relay-${version}-${commit.slice(0, 10)}-review`;
const stage = mkdtempSync(resolve("dist", `${prefix}-`));
const files = [
  `relay-${version}.zip`,
  "Relay-guide.html",
  "Relay-demo.html",
  "START-HERE.md",
  "SECURITY.md",
  "LICENSE",
  "NOTICE-REVIEW.md",
  "slack-manifest.yaml",
];
const inputs = [
  ...files.slice(0, 3).map((f) => join("dist", f)),
  "docs/pilot.md",
  "SECURITY.md",
  "LICENSE",
  "docs/notices.md",
  "slack-manifest.yaml",
];
for (const [i, file] of files.entries()) copyFileSync(inputs[i], join(stage, file));
const hashes = Object.fromEntries(files.map((file) => [file, sha(join(stage, file))]));
const manifest = join(stage, "manifest.json");
writeFileSync(
  manifest,
  `${JSON.stringify({ ...identity, channel: "source-review", files: hashes }, null, 2)}\n`,
);
verifyInventory(stage, files, JSON.parse(readFileSync(manifest, "utf8")).files);
writeFileSync(
  join(stage, "SHA256SUMS"),
  [...files, "manifest.json"].map((f) => `${sha(join(stage, f))}  ${f}\n`).join(""),
);
if (cleanSource().commit !== commit) throw Error("The checkout changed while staging.");
const name = `${prefix}.zip`;
const zip = join(stage, name);
execFileSync("zip", ["-q", "-X", zip, ...files, "manifest.json", "SHA256SUMS"], { cwd: stage });
execFileSync("unzip", ["-tq", zip]);
copyFileSync(zip, join("dist", name));
writeFileSync(join("dist", `${name}.sha256`), `${sha(zip)}  ${name}\n`);
console.log(`Source review kit · dist/${name} · no app, credentials or pilot records included`);
