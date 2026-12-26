import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { checksPassed, reviewed } from "./flows.js";
import {
  confirmation,
  type Binding as Repo,
  shipping,
  shippingControl,
  shipTicket,
} from "./shipping.js";
import { type Message, redact, type Store, uid } from "./store.js";
import { reviewedPatch } from "./workspace.js";

type Publish = {
  project: string;
  repo: string;
  title: string;
  expires: number;
  task?: string;
  hash?: string;
  version: number;
};
export function bindGitHub(
  db: Store,
  id: string,
  name: string,
  publish = false,
  environment?: string,
  previewHost?: string,
) {
  if (!db.get("project", id) || !/^[a-zA-Z0-9][a-zA-Z0-9-]*\/[\w-][\w.-]*$/.test(name))
    throw Error("Choose a registered project and owner/repository.");
  if (environment && (!publish || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/.test(environment)))
    throw Error("Enable publishing and select a valid GitHub environment.");
  if (previewHost && (!publish || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(previewHost)))
    throw Error("Enable publishing and enter a trusted HTTPS hostname.");
  db.put("meta", `github:${id}`, { name, publish, environment, previewHost });
  db.log("github-config", id, { name, publish });
}
function readRepo(db: Store, project: string) {
  const repo = db.meta<Repo>(`github:${project}`);
  if (!repo) throw Error("Bind this repository locally with relay project github.");
  return repo;
}
function publishable(db: Store, id: string) {
  const t = db.get("task", id);
  if (
    !t?.write ||
    !t.files.length ||
    !t.base ||
    t.state !== "accepted" ||
    !checksPassed(t) ||
    !reviewed(db, t) ||
    !db.get("project", t.project)?.writes
  )
    throw Error("Requires an accepted current patch with passing independent checks.");
  reviewedPatch(t);
  return t;
}
const types = { issues: "issues", prs: "pulls", ci: "actions/runs", branches: "branches" };
const usage =
  "github issues|prs|ci|branches PROJECT · github issue PROJECT | title · github draft R-ID | title";
const sha = z.string().regex(/^[a-f0-9]{40}$/);
export async function github(db: Store, m: Message, transport = fetch) {
  const raw = m.text.trim();
  if (raw.includes("[redacted]") || redact(raw) !== raw || raw.length > 350) return usage;
  const read = /^github (issues|prs|ci|branches) ([\w-]+)$/i.exec(raw);
  const preview = /^github (issue|draft) ([\w-]+)\s*\|\s*([^\n]{1,150})$/i.exec(raw);
  const confirm = /^github confirm ([a-f0-9]{12})$/.exec(raw);
  const token = process.env.RELAY_GITHUB_TOKEN;
  if (
    !token ||
    [
      process.env.RELAY_OPENAI_API_KEY,
      process.env.RELAY_ANTHROPIC_API_KEY,
      process.env.SLACK_APP_TOKEN,
      process.env.RELAY_GEMINI_API_KEY,
      process.env.SLACK_BOT_TOKEN,
      process.env.RELAY_CHATGPT_API_KEY,
      process.env.RELAY_CLAUDE_CHAT_API_KEY,
    ].includes(token)
  )
    return "Configure a dedicated fine-grained RELAY_GITHUB_TOKEN locally.";
  const action = shipping.exec(raw),
    ship = confirmation.exec(raw)?.[1];
  const pending = ship ? shipTicket(db, ship) : undefined;
  if (ship && (!pending || pending.expires <= Date.now()))
    return "Expired or already submitted. Check GitHub.";
  if (!read && !preview && !confirm && !ship && !action) return usage;
  const ticket = confirm ? `publish:${confirm[1]}` : "";
  const request = ticket ? db.meta<Publish>(ticket) : undefined;
  if (confirm && (!request || request.expires <= Date.now()))
    return "Expired or already submitted. Check GitHub before retrying.";
  const taskId =
    preview?.[1].toLowerCase() === "draft"
      ? preview[2]
      : (request?.task ?? pending?.task ?? action?.[2]);
  const task = taskId ? publishable(db, taskId) : undefined;
  const project = task?.project ?? read?.[2] ?? preview?.[2] ?? request?.project ?? "";
  const repo = readRepo(db, project);
  const p = db.get("project", project)!;
  const epoch = db.meta("halt-epoch");
  const check = () => {
    const active = db.get("project", project);
    if (
      !active ||
      active.updated !== p.updated ||
      JSON.stringify(readRepo(db, project)) !== JSON.stringify(repo)
    )
      throw Error("Project access changed.");
    if (db.meta("halt") || db.meta("revoked") || db.meta("halt-epoch") !== epoch)
      throw Error("Dispatch stopped.");
  };
  const call = async (path: string, body?: unknown) => {
    check();
    const res = await transport(`https://api.github.com/repos/${repo.name}/${path}`, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw Error(`GitHub HTTP ${res.status}`);
    return res.json();
  };
  if (read) {
    const type = read[1].toLowerCase() as keyof typeof types;
    const result = await call(`${types[type]}?per_page=10`);
    const rows = z
      .array(
        z.object({
          number: z.number().optional(),
          title: z.string().optional(),
          name: z.string().optional(),
          status: z.string().optional(),
          conclusion: z.string().nullish(),
          pull_request: z.unknown().optional(),
        }),
      )
      .parse(type === "ci" ? result.workflow_runs : result);
    return [
      `${repo.name} · ${type}`,
      ...rows
        .filter((x) => type !== "issues" || !x.pull_request)
        .map((x) =>
          [x.number, x.title ?? x.name, x.conclusion ?? x.status].filter(Boolean).join(" · "),
        ),
    ].join("\n");
  }
  if (!repo.publish || p.paused) return "GitHub writes disabled. Enable locally for this project.";
  if (task && (action || ship))
    return shippingControl(
      db,
      task,
      p,
      repo,
      action?.[1] ?? (pending?.rollback ? "rollback" : "deploy"),
      call,
      () => {
        check();
        publishable(db, task.id);
      },
      ship,
    );
  if (preview) {
    const code = uid().replaceAll("-", "").slice(0, 12);
    db.tx(() => {
      check();
      db.put("meta", `publish:${code}`, {
        repo: repo.name,
        project,
        task: task?.id,
        hash: task?.fingerprint,
        title: preview[3],
        version: p.updated,
        expires: Date.now() + 300000,
      });
    });
    return `${repo.name} · ${task ? `publish the accepted patch from ${task.id} on a new branch and open a draft PR against ${p.branch} · ${task.files.length} files · ${task.fingerprint}` : "create an issue"}\n${preview[3]}\nReview the full patch locally. This may trigger CI and charges. Within 5 minutes send github confirm ${code}`;
  }
  if (
    !request ||
    request.repo !== repo.name ||
    request.version !== p.updated ||
    request.hash !== task?.fingerprint ||
    request.project !== project
  )
    return "Changed request. Preview again.";
  const receipt = `submitted:${ticket}`;
  db.tx(() => {
    check();
    if (!db.meta(ticket) || db.meta(receipt)) throw Error("Already submitted.");
    db.put("meta", receipt, true);
    db.db.prepare("DELETE FROM records WHERE kind='meta' AND id=?").run(ticket);
    db.log("github-start", project, { task: task?.id });
  });
  if (!task) {
    const issue = await call("issues", { title: request.title });
    return `Issue created · ${repo.name} #${z.number().parse(issue.number)}`;
  }
  const head = await call(`commits/${encodeURIComponent(p.branch)}`);
  if (head.sha !== task.base) throw Error("Base branch changed.");
  const tree = task.files.map((path) => {
    const file = join(task.dir, path);
    return {
      path,
      mode: statSync(file).mode & 0o111 ? "100755" : "100644",
      type: "blob",
      content: readFileSync(file, "utf8"),
    };
  });
  reviewedPatch(task);
  const newTree = await call("git/trees", { base_tree: sha.parse(head.commit.tree.sha), tree });
  const commit = await call("git/commits", {
    message: request.title,
    tree: sha.parse(newTree.sha),
    parents: [task.base],
  });
  const branch = `relay/${task.id}-${task.revision}`;
  await call("git/refs", { ref: `refs/heads/${branch}`, sha: sha.parse(commit.sha) });
  const pr = await call("pulls", {
    title: request.title,
    base: p.branch,
    head: branch,
    draft: true,
  });
  db.tx(() => {
    db.put("meta", `release:${task.id}`, {
      repo: repo.name,
      pr: z.number().int().positive().parse(pr.number),
      head: commit.sha,
      tree: newTree.sha,
      state: "Draft PR",
    });
    db.log("draft-opened", task.id, { pr: pr.number });
  });
  return `Draft PR opened · ${repo.name} #${z.number().parse(pr.number)}`;
}
