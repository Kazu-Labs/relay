import { mkdirSync, writeFileSync } from "node:fs";
import { cleanSource, git, sha } from "./release-lib.mjs";

const { commit: ref, version } = cleanSource();
const files = git("ls-tree", "-rz", "--name-only", ref).split("\0").filter(Boolean);
const privateFile =
  /(^|\/)(?:\.env(?!\.example$)|\.relay|\.wrangler|\.dev\.vars|node_modules|relay-support\.json|pilot-.*\.json|worker\.json|runtime\.json|chat\.html|conversations.*\.json|.*\.(?:log|sqlite.*|db|pem|key|p12|mobileprovision))(?:$|\/|\.)/i;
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
const hash = sha(`dist/${zip}`);
writeFileSync(`dist/${zip}.sha256`, `${hash}  ${zip}\n`);
console.log(`${ref.slice(0, 10)} · ${files.length} tracked files · dist/${zip} · ${hash}`);
