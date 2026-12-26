import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
if (git("status", "--porcelain", "--untracked-files=no").trim())
  throw Error("Commit reviewed changes before making a release archive.");
const ref = git("rev-parse", "HEAD").trim();
const files = git("ls-tree", "-rz", "--name-only", ref).split("\0").filter(Boolean);
const version = JSON.parse(git("show", `${ref}:package.json`)).version;
if (
  !/^\d+\.\d+\.\d+(-[.\da-z-]+)?$/.test(version) ||
  !git("show", `${ref}:src/cli.ts`).includes(`.version("${version}")`)
)
  throw Error("CLI and package versions must match.");
const privateFile =
  /(^|\/)(?:\.env(?!\.example$)|\.relay|\.wrangler|\.dev\.vars|node_modules|worker\.json|runtime\.json|chat\.html|conversations.*\.json|.*\.(?:log|sqlite.*|db|pem|key|p12|mobileprovision))(?:$|\/|\.)/i;
const credential =
  /(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:xox[baprs]-|xapp-|sk-|github_pat_|ghp_)[A-Za-z0-9_-]{24,})/;
for (const file of files) {
  if (privateFile.test(file)) throw Error(`Unexpected private path: ${file}`);
  if (!/\.(png|mp4|woff2)$/.test(file) && credential.test(git("show", `${ref}:${file}`)))
    throw Error(`Potential credential in ${file}`);
}
mkdirSync("dist", { recursive: true });
const zip = `relay-${version}.zip`;
git("archive", "--format=zip", "--prefix=relay/", `--output=dist/${zip}`, ref);
const hash = createHash("sha256")
  .update(readFileSync(`dist/${zip}`))
  .digest("hex");
writeFileSync(`dist/${zip}.sha256`, `${hash}  ${zip}\n`);
console.log(`${ref.slice(0, 10)} · ${files.length} tracked files · dist/${zip} · ${hash}`);
