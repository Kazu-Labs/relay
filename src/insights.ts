import type { Store } from "./store.js";
import { git } from "./workspace.js";

export function insights(db: Store, id: string) {
  const p = db.get("project", id);
  if (!p) throw Error("Use insights PROJECT with the registered ID.");
  const target = `refs/heads/${p.branch}`;
  const paths = git(p.path, "ls-tree", "-r", "--name-only", target).split("\n");
  const folders = new Map<string, number>();
  for (const path of paths) {
    const key = path.includes("/") ? path.split("/")[0] : "(root)";
    folders.set(key, (folders.get(key) || 0) + 1);
  }
  const manifests = paths.filter((x) =>
    /(^|\/)(package.json|pyproject.toml|Cargo.toml|go.mod|requirements.txt|pom.xml)$/.test(x),
  );
  const deps = manifests
    .filter((x) => x.endsWith("package.json"))
    .slice(0, 4)
    .flatMap((x) => {
      try {
        const m = JSON.parse(git(p.path, "show", `${target}:${x}`));
        return Object.keys(m.dependencies ?? {});
      } catch {
        return [];
      }
    });
  const failed = db
    .all("task")
    .filter((x) => x.project === id && x.evidence.some((e) => e.verdict === "failed"))
    .map((t) => t.id);
  const changes = git(p.path, "log", "-10", "--format=%h %as", "--no-show-signature", target);
  const churn = git(p.path, "log", "-30", "--format=", "--name-only", target)
    .split("\n")
    .filter(Boolean);
  const counts = new Map<string, number>();
  for (const path of churn) counts.set(path, (counts.get(path) ?? 0) + 1);
  const hot = [...counts].map(([x, n]) => ({ x, n })).sort((a, b) => b.n - a.n);
  return [
    `${p.name} · ${p.branch} · ${paths.length} paths`,
    p.goal,
    `Layout · ${[...folders]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([k, v]) => `${k} (${v})`)
      .join(", ")}`,
    `Manifests · ${manifests.slice(0, 8).join(", ") || "none detected"}`,
    `Direct npm dependencies · ${deps.slice(0, 16).join(", ") || "unknown"}`,
    `Most changed paths in 30 commits · ${hot
      .slice(0, 5)
      .map((x) => `${x.x} (${x.n})`)
      .join(", ")}`,
    `Recorded failed checks · ${failed.join(", ") || "none"}`,
    `Recent commits\n${changes}`,
  ]
    .filter(Boolean)
    .join("\n");
}
