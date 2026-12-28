import type { App, types } from "@slack/bolt";
import { mode } from "./auth.js";
import { heldChats, routeChat } from "./chat-core.js";
import { readOnly } from "./chief.js";
import { focus, priorities } from "./desk.js";
import { decideDraft } from "./drafts.js";
import { suggest } from "./experience.js";
import { checksPassed, make, rankAgents, reviewed, safe } from "./flows.js";
import { adviceFor } from "./perspective.js";
import { type Binding, releaseFor } from "./shipping.js";
import { automaticChecks, describe, details } from "./state.js";
import {
  type Agent,
  errorText,
  key,
  type Notice,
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
  const needs = priorities(db);
  const ids = new Set(needs.map((t) => t.id));
  const active = tasks.filter(
    (t) =>
      !ids.has(t.id) &&
      !(t.reviewOf && t.state === "review") &&
      !db.get("project", t.project)?.paused,
  );
  const held = new Map(heldChats(db).map((c) => [c.id, c]));
  const working = active.filter((t) => t.state !== "paused"),
    paused = active.filter((t) => t.state === "paused");
  const completed = db
    .all("task")
    .filter((t) => t.state === "accepted" && !t.reviewOf)
    .sort((a, b) => b.updated - a.updated);
  const chats = db
    .all("conversation")
    .sort((a, b) => Number(held.has(b.id)) - Number(held.has(a.id)) || b.updated - a.updated);
  const releases = db
    .all("task")
    .filter(
      (t) =>
        t.state === "accepted" &&
        t.write &&
        t.files.length &&
        db.meta<Binding>(`github:${t.project}`)?.publish,
    )
    .sort((a, b) => b.updated - a.updated);
  const pages = Math.max(
    1,
    Math.ceil(
      Math.max(
        completed.length,
        needs.length,
        working.length,
        paused.length,
        projects.length,
        chats.length,
        releases.length,
      ) / 5,
    ),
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
      button("inbox", "Decisions"),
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
      const checks = automaticChecks(t);
      const progress =
        t.state === "running"
          ? ` · ${t.turn ? "session confirmed" : "starting"} · ${Math.max(0, Math.floor((Date.now() - t.updated) / 60000))}m since update`
          : ["accepted", "review"].includes(t.state)
            ? ` · ${t.files.length} files · ${checks.length ? `${checks.filter((e) => e.verdict === "passed").length}/${checks.length} passed` : "no automated checks"}${t.evidence.some((e) => e.artifact) ? " · screenshots" : ""}${releaseFor(db, t.id)?.url ? " · preview" : ""}`
            : "";
      blocks.push(
        row(
          `${title} · ${state} · ${agentName(t.agent)}${progress}\n${short(desc)}${needs.includes(t) ? `\n${adviceFor(t)}` : ""}`,
          button("show", "View in DM", key(t)),
        ),
      );
    }
  };
  group("Needs you", needs);
  group("Working now", working);
  group("Paused", paused);
  group("Completed", completed);
  if (!tasks.length) blocks.push(row("No open tasks. Start a chat or choose a project below."));
  if (slice(chats).length) blocks.push(header("Recent chats"));
  for (const c of slice(chats)) {
    const label =
      c.provider === "claude-code"
        ? "Claude Code"
        : c.provider === "codex"
          ? "Codex"
          : `${c.provider} · paid API`;
    const stopped = held.get(c.id);
    blocks.push(
      row(
        `${short(c.title)}\n${label}${stopped ? ` · ${stopped.why}` : ""}`,
        button("resume", stopped ? "Inspect" : "Continue", c.id),
      ),
    );
  }
  if (slice(projects).length) blocks.push(header("Projects"));
  for (const p of slice(projects))
    blocks.push(
      row(
        `${p.name} · ${p.paused ? "Paused" : p.writes ? "Writes need approval" : "Read only"}${p.goal ? `\n${short(p.goal)}` : ""}`,
        p.paused ? undefined : button("task", "New task", `project:${p.id}`),
      ),
    );
  const accepted = slice(releases);
  if (accepted.length) blocks.push(header("Releases"));
  for (const t of accepted)
    blocks.push(
      row(
        `${t.project} · ${releaseFor(db, t.id)?.state ?? "Accepted"}\n${short(t.brief[0])}`,
        button("release", "View in DM", t.id),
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
function field(
  id: string,
  label: string,
  max: number,
  optional = false,
  initial_value?: string,
): types.InputBlock {
  return {
    type: "input",
    block_id: id,
    optional,
    label: plain(label),
    element: {
      type: "plain_text_input",
      action_id: "field",
      multiline: id === "prompt",
      initial_value,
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
  approval?: boolean;
};
export function compose(
  db: Store,
  owner: Owner,
  kind: Ticket["kind"],
  project?: string,
  prompt?: string,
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
  const requested = /^\s*(?:ask|have) (claude|codex)\b/i.exec(prompt ?? "")?.[1].toLowerCase();
  const providers = rankAgents(db, preferred, prompt ?? "")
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
  if (
    kind === "task" &&
    providers.length === 2 &&
    rankAgents(db, preferred, "").some((x) => x.ready)
  )
    providers.unshift(option("suggest", "Use the best verified subscription for this task"));
  const nonce = uid();
  const ticket: Ticket = {
    kind,
    owner,
    expires: Date.now() + 600000,
    epoch: db.meta("halt-epoch"),
    approval: !!db.meta("approve-inspection"),
    projects: Object.fromEntries(projects.map((p) => [p.id, p.updated])),
  };
  db.put("meta", `form:${nonce}`, ticket);
  const blocks: types.KnownBlock[] = [];
  if (kind === "task") {
    if (project && prompt) {
      try {
        const p = projects[0];
        const choice = suggest(db, { project, updated: p.updated, prompt });
        blocks.push(
          row(
            `Suggested · ${agentName(choice.agent)} · ${choice.scope === "team" ? "propose changes + independent review" : choice.scope === "write" ? "propose changes" : "read only"} · ${p.execution?.tests.length ?? 0} configured test commands · ${p.execution?.browser ? "Chromium screenshots" : "no browser check"}. Select the access you want below.`,
          ),
        );
      } catch {
        blocks.push(
          row("No recommendation. Check subscription logins and capacity before starting."),
        );
      }
    }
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
          ...(providers.length >= 2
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
      providers.find((x) => x.value === requested)?.value ??
        providers.find((x) => x.value !== "suggest")!.value,
    ),
    field("prompt", kind === "task" ? "What should the agent do?" : "Message", 1000, false, prompt),
    row(
      kind === "task"
        ? db.meta("approve-inspection")
          ? "Read-only tasks and writes require approval in Messages. Uses subscriptions."
          : "Read-only tasks start on submission. Writes and sharing with the second reviewer require approval in Messages. Uses subscriptions."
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
      (ticket.kind === "task" && ticket.approval && !db.meta("approve-inspection")) ||
      db.meta("halt") ||
      db.meta("halt-epoch") !== ticket.epoch
    )
      throw Error("Form closed or expired. Open a fresh one.");
    const { project, scope } = values;
    const agent =
      values.agent === "suggest" && ticket.kind === "task"
        ? rankAgents(db, db.get("project", project)?.agent, values.prompt ?? "").find(
            (x) => x.ready,
          )?.agent
        : values.agent;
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

type ViewedHome = { page: number; until: number; next: number; seq: number };
function latest(db: Store) {
  return Number(db.db.prepare("SELECT MAX(seq) AS n FROM events").get()?.n ?? 0);
}
// Refresh only a recently opened native tab, on new events. Slack messages
// and scheduled background work must never depend on a successful view update.
export async function refreshHome(db: Store, app: App, now: number) {
  const watch = db.meta<ViewedHome>("viewed-home");
  const owner = db.meta<Owner>("owner");
  if (!watch || !owner || db.meta("revoked") || watch.until <= now || watch.next > now) return;
  const seq = latest(db);
  if (watch.seq === seq) return;
  db.put("meta", "viewed-home", { ...watch, seq, next: now + 10000 });
  await app.client.views.publish({
    user_id: owner.user,
    view: { type: "home", blocks: homeBlocks(db, watch.page) },
  });
}
export function bindHome(app: App, db: Store) {
  const publish = (user: string, page = 0) => {
    db.put("meta", "viewed-home", {
      page,
      until: Date.now() + 600000,
      next: Date.now() + 10000,
      seq: latest(db),
    });
    return app.client.views.publish({
      user_id: user,
      view: { type: "home", blocks: homeBlocks(db, page) },
    });
  };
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
    if (name === "startTask" || name === "dismissTask") {
      if (home || !body.message?.ts) return;
      const ts = body.message.ts;
      try {
        db.tx(() => decideDraft(db, value, name === "startTask" ? "start" : "dismiss", ts));
      } catch (e) {
        db.notify(errorText(e));
      }
      return;
    }
    if (name === "inbox") {
      db.receive(owner, { id: `inbox:${action.action_ts}`, text: "inbox", received: Date.now() });
      return;
    }
    if (name === "choice") {
      if (home || !body.message?.ts) return;
      const source = db.get("notice", value);
      if (
        !source?.choice ||
        source.status !== "sent" ||
        source.ts !== body.message.ts ||
        source.retired
      )
        return;
      db.receive(owner, {
        id: `choice:${value}`,
        text: source.choice.command,
        received: Date.now(),
      });
      return;
    }
    if (name === "chat" || name === "task") {
      try {
        const source =
          name === "task" && value.startsWith("draft:")
            ? db.get("notice", value.slice(6))
            : undefined;
        const draft = source?.taskDraft;
        if (
          value.startsWith("draft:") &&
          (!draft ||
            draft.expires <= Date.now() ||
            draft.epoch !== db.meta("halt-epoch") ||
            home ||
            source?.ts !== body.message?.ts)
        )
          throw Error("Draft expired. Send your request again.");
        const view = compose(
          db,
          owner,
          name,
          name === "task" && value.startsWith("project:") ? value.slice(8) : draft?.project,
          draft?.prompt,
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
    if (name === "openLink" || name === "previewLink") return;
    if (name === "release") {
      const t = db.get("task", value);
      if (t?.state === "accepted") db.notify(details(t), { releaseTask: t.id });
      return;
    }
    if (name === "confirmGithub" && /^(?:ship|confirm) [a-f0-9]{12}$/.test(value)) {
      db.receive(owner, { text: `github ${value}`, id: `owner:${value}`, received: Date.now() });
      return;
    }
    if (["draft", "deploy", "rollback", "status"].includes(name)) {
      const t = db.get("task", value);
      if (t?.state !== "accepted") return;
      const command =
        name === "draft"
          ? `draft ${t.id} | ${short(t.brief[0])}`
          : `${name === "status" ? "release" : name} ${t.id}`;
      db.receive(owner, {
        text: `github ${command}`,
        id: `github:${action.action_ts}`,
        received: Date.now(),
      });
      return;
    }
    if (name === "focus") {
      const p = db.get("project", value);
      if (p) db.tx(() => focus(db, p));
      return;
    }
    if (name === "laterDigest") {
      const due = Date.now() + 3600000;
      if (Number(db.meta("digest-due")) <= Date.now() || !db.meta("digest-due"))
        db.tx(() => {
          db.put("meta", "digest-due", due);
          db.notify("Here’s your latest briefing.", { routine: true, due, digest: "Briefing" });
          db.notify("I’ll check back in an hour. Quiet hours apply.");
        });
      return;
    }
    if (name === "restore" && /^[a-f0-9]{12}$/.test(value)) {
      db.receive(owner, {
        text: `restore copy ${value}`,
        id: `restore:${value}`,
        received: Date.now(),
      });
      return;
    }
    if (name === "brief" || name === "usage" || name === "plan") {
      db.receive(owner, {
        text: name === "brief" ? "briefing" : name === "plan" ? "plan my day" : "usage",
        id: `hub:${name}:${action.action_ts}`,
        received: Date.now(),
      });
      return;
    }
    db.tx(() => {
      if (name === "projectNotes") {
        if (!db.get("project", value)) return;
        db.notify(
          db
            .all("memory")
            .filter((n) => n.scope === value)
            .slice(-8)
            .map(
              (n) => `${n.id} · ${n.destinations.join(", ") || "private"}\n${n.text.slice(0, 180)}`,
            )
            .join("\n") || "No saved notes yet. Select the project and say “Remember that…”",
        );
      } else if (name === "nudges") {
        db.put("meta", "mute-nudges", value === "off");
        db.notify(
          value === "off"
            ? "Automatic follow-ups muted. Task results still arrive."
            : "Automatic follow-ups enabled.",
        );
      } else if (name === "show") {
        const t = db.get("task", value.split(":")[0]);
        if (t && key(t) === value) {
          const release = releaseFor(db, t.id);
          db.notify(
            [
              details(t),
              release?.url ? `Verified preview · ${release.url}` : "",
              t.evidence.some((e) => e.artifact)
                ? "Open Tasks on your Mac to compare screenshots."
                : "",
            ]
              .filter(Boolean)
              .join("\n"),
            { ref: ref(t) },
          );
        } else db.notify("That task changed. Refresh Home or send “home”.");
      } else if (name === "resume") {
        const c = db.get("conversation", value);
        if (!c) return db.notify("That conversation is no longer available.");
        const stopped = heldChats(db).find((x) => x.id === c.id);
        if (stopped)
          return db.notify(
            `${short(c.title)} · ${c.id}\n${stopped.why}\nOpen Chats on your Mac to inspect the waiting message. In the main DM, “retry ${c.id}” may send it twice. “discard ${c.id}” skips it and allows later messages to run.`,
          );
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
      b === "accept" && t.evidence.some((e) => e.verdict === "failed")
        ? "A check failed. Review Details before accepting this result."
        : undefined,
    );
  }
  if (t.state === "review" && db.all("checkpoint").filter((c) => c.task === t.id).length >= 2) {
    add("compare", "Compare versions");
    add("previous", "Restore options");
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
    !t.outcome &&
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
    !t.outcome &&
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

export function cards(db: Store, n: Notice): types.KnownBlock[] | undefined {
  if (n.choice && !db.meta("halt") && !db.meta("revoked"))
    return [row(n.text), actions(button("choice", n.choice.label, n.id))];
  if (
    !n.digest &&
    !n.projects &&
    !n.taskChoices &&
    !n.launch &&
    !n.taskDraft &&
    !n.projectCard &&
    !n.restoreCode &&
    !n.confirmCode &&
    !n.releaseTask
  )
    return;
  if (db.meta("halt") || db.meta("revoked")) return [row("Relay is locked.")];
  const list: types.KnownBlock[] = [];
  const project = (id: string) => db.get("project", id)?.name || id;
  if (n.digest) {
    const jobs = priorities(db);
    const active = db.all("task").filter((t) => ["queued", "running"].includes(t.state));
    list.push(
      header(
        n.digest === "Morning"
          ? "Good morning"
          : n.digest === "Evening"
            ? "Evening update"
            : n.digest === "Plan"
              ? "Today’s plan"
              : "Your briefing",
      ),
      row(`${jobs.length} need attention · ${active.length} running or queued`),
    );
    if (n.recap) list.push(row(n.recap));
    const top = jobs[0];
    if (top)
      list.push(
        row(
          `Start with ${project(top.project)} · ${top.state === "recovery" ? "Check uncertain delivery before retrying" : top.evidence.some((e) => e.verdict === "failed") ? "Resolve failed checks before accepting" : top.state === "input" ? "An agent needs your answer" : top.state === "capacity" ? "Choose whether to wait or reassign" : top.state === "approval" ? "Work is waiting for approval" : "Review the evidence"}`,
        ),
      );
    if (n.digest === "Plan") {
      for (const [i, t] of jobs.slice(0, 5).entries())
        list.push(
          row(
            `${i + 1}. ${project(t.project)} · ${labels[t.state] ?? t.state}\n${short(t.question || t.brief.at(-1) || "")}`,
            button("show", "Open", key(t)),
          ),
        );
    }
    const ready = (t: Task) =>
      t.state === "review" && !t.evidence.some((e) => e.verdict === "failed");
    for (const [name, rows] of [
      ["Decisions", jobs.filter((t) => !ready(t))],
      ["Ready for review", jobs.filter(ready)],
    ] as const) {
      if (n.digest === "Plan") break;
      if (rows.length) list.push(header(name));
      for (const t of rows.slice(0, 4)) {
        const checks = t.evidence.filter((e) => /^(Command ·|Chromium )/.test(e.check));
        list.push(
          row(
            `${project(t.project)} · ${labels[t.state] ?? t.state}${checks.length ? ` · ${checks.filter((e) => e.verdict === "passed").length}/${checks.length} checks passed` : ""}\n${short(t.question || t.report || t.brief.at(-1) || "")}`,
            button("show", "View", key(t)),
          ),
        );
      }
    }
    if (!jobs.length) list.push(row("Nothing waiting for a decision."));
    const finished = db
      .all("task")
      .filter((t) => t.state === "accepted" && !t.reviewOf && Date.now() - t.updated < 86400000)
      .sort((a, b) => b.updated - a.updated);
    if (finished.length)
      list.push(
        row(
          `Accepted in the past day · ${finished.length}\n${finished
            .slice(0, 3)
            .map((t) => `${project(t.project)} · ${short(t.brief.at(-1) || "")}`)
            .join("\n")}`,
        ),
      );
    list.push(
      actions(
        button("refresh", "Review work", "0"),
        ...(n.digest === "Plan"
          ? [button("usage", "Check usage")]
          : [button("plan", "Plan my day")]),
        button("laterDigest", "In 1 hour"),
      ),
    );
    return list;
  }
  list.push(row(n.text));
  if (n.launch && !n.launch.closed && n.launch.expires > Date.now())
    list.push(
      actions(
        button(
          "startTask",
          n.launch.scope === "inspect" && !db.meta("approve-inspection")
            ? "Start read-only task"
            : "Request approval",
          n.id,
        ),
        button("dismissTask", "Dismiss", n.id),
      ),
    );
  if (n.confirmCode)
    list.push(
      actions(
        button(
          "confirmGithub",
          n.confirmCode.startsWith("ship") ? "Confirm deployment" : "Confirm GitHub write",
          n.confirmCode,
        ),
      ),
    );
  if (n.releaseTask) {
    const t = db.get("task", n.releaseTask);
    const binding = t && db.meta<Binding>(`github:${t.project}`);
    if (t && t.state === "accepted" && binding?.publish && checksPassed(t)) {
      const r = releaseFor(db, t.id);
      if (!r) list.push(actions(button("draft", "Prepare draft PR", t.id)));
      else if (r.repo === binding.name) {
        const controls = [
          button("status", "Check status", t.id),
          {
            ...button("openLink", "Open PR", t.id),
            url: `https://github.com/${r.repo}/pull/${r.pr}`,
          },
        ];
        if (binding.environment && r.state === "Merged")
          controls.push(button("deploy", "Review deployment", t.id));
        if (
          binding.environment &&
          r.previous &&
          !r.rollback &&
          ["Shipped", "error", "failure"].includes(r.state)
        )
          controls.push(button("rollback", "Review rollback", t.id));
        if (r.url && new URL(r.url).host === binding.previewHost)
          controls.push({ ...button("previewLink", "View preview", t.id), url: r.url });
        list.push(row(`${r.repo} · PR #${r.pr} · ${r.state}`), actions(...controls));
      }
    }
  }
  if (n.taskDraft) list.push(actions(button("task", "Review task", `draft:${n.id}`)));
  if (n.projectCard)
    list.push(
      actions(
        button("task", "New task", `project:${n.projectCard}`),
        button("projectNotes", "Saved notes", n.projectCard),
        button("refresh", "Review work", "0"),
      ),
    );
  for (const id of n.projects ?? [])
    list.push(row(project(id), button("focus", "Open project", id)));
  for (const id of n.choices ?? []) {
    const c = db.get("conversation", id);
    if (c) list.push(row(short(c.title), button("resume", "Inspect chat", id)));
  }
  for (const id of n.taskChoices ?? []) {
    const t = db.get("task", id.split(":")[0]);
    if (t && key(t) === id)
      list.push(
        row(`${project(t.project)} · ${short(t.brief.at(-1) || "")}`, button("show", "View", id)),
      );
  }
  if (n.restoreCode) list.push(actions(button("restore", "Restore separate copy", n.restoreCode)));
  return list;
}

export function reviewBlocks(t: Task, text: string, buttons: types.Button[]): types.KnownBlock[] {
  const checks = automaticChecks(t);
  const failed = checks.filter((c) => c.verdict === "failed");
  const passed = checks.filter((c) => c.verdict === "passed").length;
  const label = checks.length ? `${passed}/${checks.length} checks passed` : "No automated checks";
  const status = failed.length
    ? `Check failed · ${short(failed[0].check)}`
    : t.reviewedBy
      ? `Independent review · ${t.reviewedBy}`
      : adviceFor(t);
  const remaining = text.split("\n").slice(1).join("\n").trim();
  return [
    header(`${t.project} · Review ${t.id}`.slice(0, 140)),
    row(`${agentName(t.agent)} · r${t.revision} · ${t.files.length} files · ${label}\n${status}`),
    ...(remaining ? [row(remaining.slice(0, 2900))] : []),
    ...(buttons.length ? [actions(...buttons)] : []),
    { type: "divider" },
  ];
}
