import type { App, types } from "@slack/bolt";
import { mode } from "./auth.js";
import { routeChat } from "./chat-core.js";
import { readOnly } from "./chief.js";
import { make, rankAgents, reviewed, safe } from "./flows.js";
import { describe, details } from "./state.js";
import {
  type Agent,
  errorText,
  key,
  type Owner,
  redact,
  ref,
  type Store,
  type Task,
  uid,
} from "./store.js";

const plain = (text: string): types.PlainTextElement => ({
  type: "plain_text",
  text: redact(text),
  emoji: false,
});
const button = (name: string, label: string, value = name): types.Button => ({
  type: "button",
  action_id: `hub_${name}`,
  text: plain(label),
  value,
});
const row = (text: string, accessory?: types.Button): types.SectionBlock => ({
  type: "section",
  text: plain(text),
  accessory,
});
const header = (text: string): types.HeaderBlock => ({ type: "header", text: plain(text) });
const actions = (...elements: types.Button[]): types.ActionsBlock => ({
  type: "actions",
  elements,
});
const agentName = (a: Agent) => (a === "claude" ? "Claude Code" : "Codex");
const short = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 110);
const attention = ["input", "approval", "capacity", "recovery", "failed", "review"];
const labels: Partial<Record<Task["state"], string>> = {
  input: "Question",
  approval: "Needs approval",
  capacity: "Waiting for capacity",
  recovery: "Check delivery",
  failed: "Failed",
  review: "Review",
};
export function ownerFor(db: Store, team: string | undefined, user: string, channel?: string) {
  const owner = db.meta<Owner>("owner");
  if (
    !owner ||
    !team ||
    db.meta("revoked") ||
    owner.team !== team ||
    owner.user !== user ||
    (channel !== undefined && owner.channel !== channel)
  )
    return;
  return owner;
}
export function homeBlocks(db: Store, page = 0): types.KnownBlock[] {
  if (db.meta("halt") || db.meta("revoked"))
    return [header("Relay is locked"), row("Check the local Safety panel before resuming.")];
  const projects = db
    .all("project")
    .sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name));
  const tasks = db
    .all("task")
    .filter((t) => !["canceled", "accepted"].includes(t.state))
    .sort((a, b) => b.updated - a.updated);
  const needs = tasks.filter(
    (t) =>
      attention.includes(t.state) &&
      !(
        t.reviewer &&
        t.state === "review" &&
        !reviewed(db, t) &&
        ["queued", "running"].includes(db.get("task", t.reviewedBy || "")?.state || "")
      ),
  );
  const active = tasks.filter((t) => !needs.includes(t));
  const chats = db.all("conversation").sort((a, b) => b.updated - a.updated);
  const pages = Math.max(
    1,
    Math.ceil(Math.max(needs.length, active.length, projects.length, chats.length) / 5),
  );
  const index = Math.max(0, Math.min(page, pages - 1));
  const slice = <T>(list: T[]) => list.slice(index * 5, index * 5 + 5);
  const blocks: types.KnownBlock[] = [
    header("Relay"),
    {
      type: "context",
      elements: [
        plain(
          `Private workspace · ${new Date().toISOString().slice(11, 16)} UTC · Refresh for latest status`,
        ),
      ],
    },
    actions(
      button("chat", "New chat"),
      button("task", "New task"),
      button("refresh", "Refresh", String(index)),
    ),
  ];
  const group = (name: string, list: Task[]) => {
    const rows = slice(list);
    if (!rows.length) return;
    blocks.push(header(`${name} · ${list.length}`));
    for (const t of rows) {
      const title = projects.find((p) => p.id === t.project)?.name ?? t.project;
      const desc = t.question || t.report || t.brief.at(-1) || "";
      const state =
        t.reviewer && t.state === "review" && !reviewed(db, t)
          ? "Review pending"
          : (labels[t.state] ?? t.state);
      blocks.push(
        row(
          `${title} · ${state} · ${agentName(t.agent)}\n${short(desc)}`,
          button("show", "View in DM", key(t)),
        ),
      );
    }
  };
  group("Needs you", needs);
  group("Other work", active);
  if (!tasks.length) blocks.push(row("No open tasks. Start a chat or choose a project below."));
  if (slice(chats).length) blocks.push(header("Recent chats"));
  for (const c of slice(chats)) {
    const label =
      c.provider === "claude-code"
        ? "Claude Code"
        : c.provider === "codex"
          ? "Codex"
          : `${c.provider} · paid API`;
    blocks.push(row(`${short(c.title)}\n${label}`, button("resume", "Continue", c.id)));
  }
  if (slice(projects).length) blocks.push(header("Projects"));
  for (const p of slice(projects))
    blocks.push(
      row(
        `${p.name} · ${p.paused ? "Paused" : p.writes ? "Writes need approval" : "Read only"}${p.goal ? `\n${short(p.goal)}` : ""}`,
        p.paused ? undefined : button("task", "New task", `project:${p.id}`),
      ),
    );
  if (!projects.length)
    blocks.push(
      row("Add a Git folder in Relay → Projects on your Mac. Chat works without a project."),
    );
  if (pages > 1)
    blocks.push(
      actions(
        ...(index ? [button("prev", "Previous", String(index - 1))] : []),
        ...(index + 1 < pages ? [button("next", "Next", String(index + 1))] : []),
      ),
    );
  blocks.push(
    actions(
      button("brief", "Get briefing"),
      button("usage", "Check usage"),
      button(
        "nudges",
        db.meta("mute-nudges") ? "Enable reminders" : "Mute reminders",
        db.meta("mute-nudges") ? "on" : "off",
      ),
    ),
  );
  return blocks;
}

const option = (value: string, label: string) => ({ value, text: plain(label.slice(0, 70)) });
function select(
  id: string,
  label: string,
  options: ReturnType<typeof option>[],
  initial?: string,
): types.InputBlock {
  return {
    type: "input",
    block_id: id,
    label: plain(label),
    element: {
      type: "static_select",
      action_id: "field",
      options,
      initial_option: options.find((x) => x.value === initial),
    },
  };
}
function field(id: string, label: string, max: number, optional = false): types.InputBlock {
  return {
    type: "input",
    block_id: id,
    optional,
    label: plain(label),
    element: {
      type: "plain_text_input",
      action_id: "field",
      multiline: id === "prompt",
      max_length: max,
    },
  };
}
type Ticket = {
  kind: "task" | "chat";
  owner: Owner;
  expires: number;
  epoch?: string;
  projects: Record<string, number>;
};
export function compose(
  db: Store,
  owner: Owner,
  kind: Ticket["kind"],
  project?: string,
): types.ModalView {
  if (!ownerFor(db, owner.team, owner.user, owner.channel) || db.meta("halt"))
    throw Error("Check pairing and Safety on your Mac.");
  const projects = db
    .all("project")
    .filter((p) => !p.paused)
    .sort((a, b) => Number(b.id === project) - Number(a.id === project) || b.priority - a.priority)
    .slice(0, 100);
  if (kind === "task" && (!projects.length || (project && !projects.some((p) => p.id === project))))
    throw Error("Choose an active project in Relay → Projects on your Mac.");
  const preferred =
    kind === "task" && (project || projects.length === 1) ? projects[0]?.agent : undefined;
  const providers = rankAgents(db, preferred, "")
    .filter((x) => mode(x.agent) === "subscription")
    .sort((a, b) => Number(!!b.ready) - Number(!!a.ready))
    .map(({ agent, ready, limited }) =>
      option(
        agent,
        agentName(agent) +
          (ready ? " · recently verified" : limited ? " · last check at limit" : " · check login"),
      ),
    );
  if (!providers.length)
    throw Error("Enable a subscription login first. Paid agents are excluded.");
  const nonce = uid();
  const ticket: Ticket = {
    kind,
    owner,
    expires: Date.now() + 600000,
    epoch: db.meta("halt-epoch"),
    projects: Object.fromEntries(projects.map((p) => [p.id, p.updated])),
  };
  db.put("meta", `form:${nonce}`, ticket);
  const blocks: types.KnownBlock[] = [];
  if (kind === "task") {
    blocks.push(
      select(
        "project",
        "Project",
        projects.map((p) => option(p.id, p.name)),
        project ?? (projects.length === 1 ? projects[0].id : undefined),
      ),
      select(
        "scope",
        "Access",
        [
          option("inspect", "Read only"),
          option("write", "Propose changes"),
          ...(providers.length === 2
            ? [option("team", "Propose changes + independent review")]
            : []),
        ],
        "inspect",
      ),
    );
  } else blocks.push(field("title", "Chat name (optional)", 70, true));
  blocks.push(
    select(
      "agent",
      kind === "task" ? "Agent (writes first on a team)" : "Agent",
      providers,
      providers[0].value,
    ),
    field("prompt", kind === "task" ? "What should the agent do?" : "Message", 1000),
    row(
      kind === "task"
        ? "Read-only tasks start on submission. Writes and sharing with the second reviewer require approval in Messages. Uses subscriptions."
        : "Uses your subscription. No project access. Replies arrive in Messages.",
    ),
  );
  return {
    type: "modal",
    callback_id: "relay_compose",
    private_metadata: nonce,
    title: plain(kind === "task" ? "New task" : "New chat"),
    submit: plain("Send"),
    close: plain("Cancel"),
    blocks,
  };
}
// Only the form fields select authority. The prompt never goes through the command router.
export function submit(
  db: Store,
  team: string | undefined,
  user: string,
  nonce: string,
  values: Record<string, string>,
) {
  return db.tx(() => {
    const id = `form:${nonce}`;
    const ticket = db.meta<Ticket>(id);
    if (
      !ticket ||
      !ownerFor(db, team, user, ticket.owner.channel) ||
      ticket.owner.team !== team ||
      ticket.owner.user !== user ||
      ticket.expires <= Date.now() ||
      db.meta("halt") ||
      db.meta("halt-epoch") !== ticket.epoch
    )
      throw Error("Form closed or expired. Open a fresh one.");
    const { project, scope, agent } = values;
    const prompt = values.prompt?.trim(),
      title = values.title?.trim() || "";
    if ((agent !== "codex" && agent !== "claude") || mode(agent) !== "subscription")
      throw Error("Choose a subscription agent.");
    if (
      !prompt ||
      prompt.length > 1000 ||
      redact(prompt) !== prompt ||
      prompt.includes("[redacted]") ||
      title.length > 70 ||
      redact(title) !== title ||
      /[|\r\n]/.test(title)
    )
      throw Error("Use a short message without secrets and a simple chat name.");
    if (ticket.kind === "chat") {
      routeChat(
        db,
        {
          id,
          text: `new ${agent === "claude" ? "Claude Code" : "Codex"} ${title || prompt.replaceAll("|", " ").slice(0, 42)} | ${prompt}`,
          received: Date.now(),
        },
        false,
      );
    } else {
      const p = project && db.get("project", project);
      if (!p || p.paused || ticket.projects[p.id] !== p.updated)
        throw Error("Choose an active project. Reopen the form if settings changed.");
      safe(prompt);
      if (!["inspect", "write", "team"].includes(scope)) throw Error("Choose an access level.");
      if (scope !== "inspect" && (!p.writes || readOnly(prompt)))
        throw Error(
          "Use Read only for reviews or enable proposals in Projects and describe a change.",
        );
      const reviewer = scope === "team" ? (agent === "codex" ? "claude" : "codex") : undefined;
      if (reviewer && mode(reviewer) !== "subscription")
        throw Error("Both agents must use subscriptions.");
      const t = make(db, p, { text: prompt, criteria: [prompt] }, agent, scope !== "inspect", {
        reviewer,
      });
      db.notify(describe(t), { ref: ref(t) });
    }
    db.log("form-submitted", nonce, { kind: ticket.kind });
    db.db.prepare("DELETE FROM records WHERE kind='meta' AND id=?").run(id);
  });
}

export function bindHome(app: App, db: Store) {
  const publish = (user: string, page = 0) =>
    app.client.views.publish({
      user_id: user,
      view: { type: "home", blocks: homeBlocks(db, page) },
    });
  app.event("app_home_opened", async ({ event, body }) => {
    if (event.tab === "home" && ownerFor(db, body.team_id, event.user)) await publish(event.user);
  });
  app.action(/^hub_/, async ({ ack, body, action }) => {
    await ack();
    if (body.type !== "block_actions" || action.type !== "button" || !("action_id" in action))
      return;
    const home = body.view?.type === "home";
    if (!home && (!body.message || !body.channel)) return;
    const owner = ownerFor(db, body.team?.id, body.user.id, home ? undefined : body.channel?.id);
    if (!owner) return;
    const name = action.action_id.slice(4),
      value = action.value || "";
    if (["next", "prev", "refresh"].includes(name) && /^\d+$/.test(value)) {
      if (home) await publish(owner.user, Number(value));
      else db.notify("Relay workspace", { hub: Number(value) });
      return;
    }
    if (db.meta("halt")) return;
    if (name === "chat" || name === "task") {
      try {
        const view = compose(
          db,
          owner,
          name,
          name === "task" && value.startsWith("project:") ? value.slice(8) : undefined,
        );
        await app.client.views.open({ trigger_id: body.trigger_id, view });
      } catch (e) {
        db.notify(
          e instanceof Error && !("code" in e)
            ? errorText(e)
            : "Couldn’t open Slack’s form. Refresh and try again.",
        );
      }
      return;
    }
    if (name === "brief" || name === "usage") {
      db.receive(owner, {
        text: name === "brief" ? "briefing" : "usage",
        id: `hub:${name}:${action.action_ts}`,
        received: Date.now(),
      });
      return;
    }
    db.tx(() => {
      if (name === "nudges") {
        db.put("meta", "mute-nudges", value === "off");
        db.notify(
          value === "off"
            ? "Automatic follow-ups muted. Task results still arrive."
            : "Automatic follow-ups enabled.",
        );
      } else if (name === "show") {
        const t = db.get("task", value.split(":")[0]);
        if (t && key(t) === value) db.notify(details(t), { ref: ref(t) });
        else db.notify("That task changed. Refresh Home or send “home”.");
      } else if (name === "resume") {
        const c = db.get("conversation", value);
        if (!c) return db.notify("That conversation is no longer available.");
        const last = db.all("turn").findLast((t) => t.conversation === c.id && t.state === "done");
        const billing =
          c.provider === "codex" || c.provider === "claude-code" ? "subscription" : "paid API";
        db.notify(
          `${c.title} · ${c.provider} · ${billing}\n${last?.answer ? `${short(last.answer)}\n` : ""}Reply in this thread to continue.`,
          { conversation: c.id },
        );
      }
    });
    if (home) await publish(owner.user);
  });
  app.view("relay_compose", async ({ body, view, ack }) => {
    try {
      const values: Record<string, string> = {};
      for (const [id, block] of Object.entries(view.state.values))
        values[id] = block.field?.selected_option?.value ?? block.field?.value ?? "";
      submit(db, body.team?.id, body.user.id, view.private_metadata, values);
    } catch (e) {
      await ack({ response_action: "errors", errors: { prompt: errorText(e) } });
      return;
    }
    await ack();
  });
}

export function decisionButtons(db: Store, t: Task, options: string[]): types.Button[] {
  const other = t.agent === "claude" ? "codex" : "claude";
  const result: types.Button[] = [];
  const add = (name: string, label: string, warning?: string) => {
    result.push({
      type: "button",
      action_id: `relay_${name}`,
      value: key(t),
      text: plain(label),
      ...(warning
        ? {
            confirm: {
              title: plain(label),
              text: plain(warning),
              confirm: plain("Continue"),
              deny: plain("Cancel"),
            },
          }
        : {}),
    });
  };
  for (const b of options) {
    if (b === "accept" && !reviewed(db, t)) continue;
    if (b === "changes" && t.reviewOf && t.state !== "input") continue;
    add(
      b,
      b === "changes"
        ? t.state === "input"
          ? "Answer"
          : "Request changes"
        : b[0].toUpperCase() + b.slice(1),
    );
  }
  if (
    t.state === "review" &&
    t.evidence.some((e) => e.before && e.artifact) &&
    process.env.RELAY_SLACK_SCREENSHOTS === "1"
  )
    add(
      "visuals",
      "Before & after",
      "Upload the current before and after screenshots and any recording to your paired Slack DM?",
    );
  if (
    t.state === "capacity" &&
    !t.reviewer &&
    !t.reviewOf &&
    !t.automation &&
    mode(other) === "subscription" &&
    t.mode === "subscription"
  )
    add(
      "switch",
      `Use ${agentName(other)}`,
      `Cancel this task and start a separate task with ${agentName(other)} using the brief and filtered project files? The old session stays on file. Writes still require approval.`,
    );
  if (
    t.state === "review" &&
    t.write &&
    !t.reviewOf &&
    !t.reviewer &&
    !t.automation &&
    t.files.length &&
    t.mode === "subscription" &&
    mode(other) === "subscription" &&
    !t.evidence.some((e) => e.verdict === "failed")
  )
    add(
      "opinion",
      "Second opinion",
      `Share this brief and a filtered copy of the current patch and project with ${agentName(other)} for read-only review using your subscription?`,
    );
  if (!t.reviewOf) add("later", "Remind in 1 hour");
  return result;
}
export function chatChoices(db: Store, ids: string[]): types.KnownBlock[] {
  return ids.slice(0, 5).flatMap((id) => {
    const c = db.get("conversation", id);
    return c ? [row(`${short(c.title)} · ${c.provider}`, button("resume", "Continue", c.id))] : [];
  });
}
