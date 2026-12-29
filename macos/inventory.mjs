import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

// Index real package directories, skipping pnpm links and nested example package.json files.
export function inventory(dir) {
  const components = [];
  const notices = [];
  if (existsSync(join(dir, "macos/npm"))) throw Error("Do not bundle npm.");
  const excluded = new Set([
    "standardwebhooks",
    "npm",
    "@npmcli/agent",
    "@sigstore/verify",
    "qrcode-terminal",
    "spdx-exceptions",
    "spdx-license-ids",
  ]);
  function walk(folder, group) {
    const items = readdirSync(folder, { withFileTypes: true });
    const parent = dirname(folder);
    const container =
      basename(parent) === "node_modules" ||
      (basename(parent).startsWith("@") && basename(dirname(parent)) === "node_modules");
    if (container && items.some((f) => f.name === "package.json" && f.isFile())) {
      const pkg = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
      if (!pkg.name || !pkg.version) throw Error("Missing bundled package metadata.");
      if (/^(@anthropic-ai\/claude-|@openai\/codex)/.test(pkg.name))
        throw Error("Install official clients and the session lookup SDK separately.");
      if (excluded.has(pkg.name)) throw Error(`Excluded distribution dependency: ${pkg.name}`);
      const license = typeof pkg.license === "string" ? pkg.license : "NOASSERTION";
      const files = items
        .filter(
          (f) => f.isFile() && /^(copying|licen[cs]e|notice|copyright)([._-]|$)/i.test(f.name),
        )
        .map((f) => f.name)
        .sort();
      const name = `${pkg.name}@${pkg.version}`;
      const path = relative(dir, folder);
      const texts = files.map((file) => readFileSync(join(folder, file), "utf8"));
      notices.push(
        [
          `${name} (${license})`,
          path,
          ...(texts.length
            ? texts
            : ["No separate notice found in this directory. See the notice review guide."]),
        ].join("\n"),
      );
      components.push({
        group,
        name: pkg.name,
        version: pkg.version,
        license,
        path,
        notices: files,
      });
    }
    for (const item of items) if (item.isDirectory()) walk(join(folder, item.name), group);
  }
  walk(resolve(dir, "node_modules"), "runtime");
  if (!components.some((c) => c.name === "@slack/bolt"))
    throw Error("Incomplete runtime inventory.");
  const detail = notices.sort().join("\n\n----------------\n\n");
  writeFileSync(join(dir, "THIRD-PARTY-NOTICES.txt"), detail);
  components.sort((a, b) => a.path.localeCompare(b.path, "en"));
  const review = components
    .filter((p) => !p.notices.length || p.license === "NOASSERTION")
    .map((p) => `${p.name}@${p.version}`);
  const result = {
    components,
    review,
    noticesSha256: createHash("sha256").update(detail).digest("hex"),
  };
  writeFileSync(join(dir, "runtime-inventory.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(
    `${components.length} production packages. Review notice gaps · ${review.join(", ") || "none detected"}`,
  );
  return result;
}
