import { z } from "zod";
import { type Project, type Store, type Task, uid } from "./store.js";

export type Binding = {
  name: string;
  publish: boolean;
  environment?: string;
  previewHost?: string;
};
export type Release = {
  repo: string;
  pr: number;
  head: string;
  tree: string;
  state: string;
  deployment?: number;
  environment?: string;
  target?: string;
  previous?: string;
  url?: string;
  rollback?: boolean;
};
type Ticket = {
  repo: string;
  environment: string;
  target: string;
  task: string;
  hash: string;
  expires: number;
  previous?: string;
  last?: number;
  rollback: boolean;
  version: number;
};
type Api = (path: string, body?: unknown) => Promise<unknown>;
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const deployment = z.object({ id: z.number().int().positive(), sha, environment: z.string() });
export const releaseFor = (db: Store, id: string) => db.meta<Release>(`release:${id}`);
export const shipping = /^github (release|deploy|rollback) (R-[a-f0-9]{8})$/;
export const confirmation = /^github ship ([a-f0-9]{12})$/;
export function shipTicket(db: Store, code: string) {
  return db.meta<Ticket>(`publish:ship:${code}`);
}
function privateLink(input: unknown, host?: string) {
  if (!host || typeof input !== "string" || !URL.canParse(input)) return;
  const u = new URL(input);
  if (
    u.protocol === "https:" &&
    u.host === host &&
    !u.username &&
    !u.password &&
    !u.search &&
    !u.hash &&
    /^\/[\w./-]*$/.test(u.pathname)
  )
    return u.href;
}
// A deployment is a request to an owner-managed GitHub integration. Only GitHub status can mark success.
export async function shippingControl(
  db: Store,
  t: Task,
  p: Project,
  binding: Binding,
  action: string,
  api: Api,
  guard: () => void,
  code?: string,
) {
  const r = releaseFor(db, t.id);
  if (!r || r.repo !== binding.name) return "Open a draft PR for this accepted revision first.";
  const rk = `release:${t.id}`;
  const env = binding.environment;
  const verify = () => {
    guard();
    if (
      JSON.stringify(r) !== JSON.stringify(releaseFor(db, t.id)) ||
      JSON.stringify(binding) !== JSON.stringify(db.meta(`github:${p.id}`)) ||
      db.get("project", p.id)?.updated !== p.updated
    )
      throw Error("Release changed");
  };
  const save = (patch: Partial<Release>) =>
    db.tx(() => {
      verify();
      db.put("meta", rk, { ...r, ...patch });
      db.log("release", t.id, { state: patch.state, deployment: patch.deployment });
    });
  if (action === "release" && r.deployment) {
    const d = deployment.parse(await api(`deployments/${r.deployment}`));
    if (d.sha !== r.target || d.id !== r.deployment || d.environment !== r.environment)
      throw Error("Deployment changed");
    const status = z
      .array(
        z.object({
          state: z.enum([
            "pending",
            "queued",
            "in_progress",
            "success",
            "failure",
            "error",
            "inactive",
          ]),
          environment_url: z.string().nullish(),
        }),
      )
      .parse(await api(`deployments/${d.id}/statuses?per_page=1`))[0];
    const state =
      status?.state === "success"
        ? r.rollback
          ? "Rolled back"
          : "Shipped"
        : (status?.state ?? "pending");
    const url =
      status?.state === "success"
        ? privateLink(status.environment_url, binding.previewHost)
        : undefined;
    save({ state, url });
    return `${r.repo} · ${d.environment} · ${state} · ${d.sha}`;
  }
  if (r.state === "Delivery uncertain")
    return "Deployment delivery uncertain. Inspect GitHub before taking further action.";
  const rollback = action === "rollback";
  let target: string;
  if (rollback) {
    if (
      !r.previous ||
      !r.deployment ||
      r.rollback ||
      r.environment !== env ||
      !["Shipped", "failure", "error"].includes(r.state)
    )
      return "Check release status first. Rollback needs a recorded previous successful deployment.";
    target = sha.parse(r.previous);
  } else {
    if (action !== "release" && r.deployment)
      return "This release already has a deployment. Check its status.";
    const pr = z
      .object({
        merged: z.boolean(),
        merge_commit_sha: sha.nullish(),
        head: z.object({ sha }),
        base: z.object({ ref: z.string() }),
      })
      .parse(await api(`pulls/${r.pr}`));
    if (pr.head.sha !== r.head || pr.base.ref !== p.branch)
      return "Pull request changed. Inspect and re-review it in GitHub.";
    if (!pr.merged || !pr.merge_commit_sha) {
      if (action === "release" && binding.previewHost) {
        const builds = z
          .array(deployment)
          .parse(await api(`deployments?sha=${r.head}&per_page=10`));
        for (const build of builds.filter((d) => d.sha === r.head).slice(0, 3)) {
          const result = z
            .array(z.object({ state: z.string(), environment_url: z.string().nullish() }))
            .parse(await api(`deployments/${build.id}/statuses?per_page=1`))[0];
          const url =
            result?.state === "success"
              ? privateLink(result.environment_url, binding.previewHost)
              : undefined;
          if (url) {
            save({ state: "Preview ready", url });
            return `PR #${r.pr} · preview ready for this exact commit. Review before merging.`;
          }
        }
        save({ state: "Draft PR", url: undefined });
      }
      return `Review and merge PR #${r.pr} in GitHub before requesting a deployment.`;
    }
    const head = z
      .object({ sha, commit: z.object({ tree: z.object({ sha }) }) })
      .parse(await api(`commits/${encodeURIComponent(p.branch)}`));
    if (head.sha !== pr.merge_commit_sha || head.commit.tree.sha !== r.tree)
      return "The merged branch differs from the accepted revision. No deployment.";
    target = head.sha;
    if (action === "release") {
      save({ state: "Merged", url: undefined });
      return `${r.repo} · PR #${r.pr} merged · verified tree · ${target}`;
    }
  }
  if (!env || !binding.publish || !t.fingerprint)
    return "Enable a GitHub deployment environment on your Mac first.";
  const latest = z
    .array(deployment)
    .parse(await api(`deployments?environment=${encodeURIComponent(env)}&per_page=1`))[0];
  let previous: string | undefined;
  if (latest) {
    if (latest.environment !== env || (rollback && latest.id !== r.deployment))
      return "A newer deployment exists. Check GitHub.";
    const status = z
      .array(z.object({ state: z.string() }))
      .parse(await api(`deployments/${latest.id}/statuses?per_page=1`))[0];
    if (
      !status ||
      !(rollback ? ["success", "error", "failure"] : ["success"]).includes(status.state)
    )
      return "Wait for a completed deployment and verify the environment in GitHub.";
    if (status.state === "success") previous = latest.sha;
  } else if (rollback) return "Current deployment missing. Check GitHub.";
  const fingerprint = {
    repo: r.repo,
    task: t.id,
    hash: t.fingerprint,
    environment: env,
    target,
    rollback,
    version: p.updated,
    last: latest?.id,
    previous,
  };
  if (!code) {
    const id = uid().replaceAll("-", "").slice(0, 12);
    db.tx(() => {
      verify();
      db.put("meta", `publish:ship:${id}`, { ...fingerprint, expires: Date.now() + 300000 });
    });
    return `${rollback ? "Roll back" : "Deploy"} ${r.repo} · ${env} · PR #${r.pr}\nCommit ${target}\n${previous ? `Current commit ${previous}` : "No previous successful deployment recorded."}\nYour GitHub deployment handler may change live services and incur charges. Confirm within five minutes with github ship ${id}`;
  }
  const saved = shipTicket(db, code);
  if (!saved || saved.expires <= Date.now()) return "Confirmation expired.";
  const { expires, ...original } = saved;
  if (JSON.stringify(original) !== JSON.stringify(fingerprint))
    return "Release or environment changed. Preview again.";
  const reserved = {
    ...r,
    state: "Delivery uncertain",
    target,
    previous,
    environment: env,
    rollback,
    deployment: undefined,
    url: undefined,
  };
  db.tx(() => {
    verify();
    if (!shipTicket(db, code)) throw Error("Consumed ticket");
    db.db.prepare("DELETE FROM records WHERE kind='meta' AND id=?").run(`publish:ship:${code}`);
    db.put("meta", rk, reserved);
    db.log("deployment-start", t.id, { target, env, rollback });
  });
  const result = deployment.parse(
    await api("deployments", {
      ref: target,
      environment: env,
      auto_merge: false,
      description: `Relay ${t.id} · ${rollback ? "rollback" : "release"}`,
    }),
  );
  if (result.sha !== target || result.environment !== env)
    throw Error("Deployment response mismatch.");
  db.tx(() => {
    db.put("meta", rk, { ...reserved, state: "Requested", deployment: result.id });
    db.log("deployment-requested", t.id, { id: result.id });
  });
  return `${env} · deployment #${result.id} requested. Check status before assuming success.`;
}
