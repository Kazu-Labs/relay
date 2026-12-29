const $ = (s) => document.querySelector(s);
const auth = location.hash.slice(1) || sessionStorage.getItem("access");
history.replaceState(null, "", "/");
if (auth) sessionStorage.setItem("access", auth);
const escapeText = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const glyphs = {
  Next: "m9 6 6 6-6 6",
  Plus: "M5 12h14M12 5v14",
  Send: "M4 12h16m-7-7 7 7-7 7",
  Memory: "M5 3h15v18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 3v18M11 8h6M11 12h4",
  Workflows: "M3 3h6v6H3zM15 15h6v6h-6zM9 6h6a3 3 0 0 1 3 3v6M6 9v9h9",
  Overview: "M3 3h7v8H3zM14 3h7v5h-7zM3 15h7v6H3zM14 12h7v9h-7z",
  Tasks: "M9 5h12M9 12h12M9 19h12M2 5l1 1 2-2M2 12l1 1 2-2M2 19l1 1 2-2",
  Chats: "M5 4h14q2 0 2 2v10q0 2-2 2H9l-6 4V6q0-2 2-2ZM8 9h8M8 13h5",
  Projects: "M2 7V4h7l3 3h10v13H2ZM2 10h20",
  Activity: "M1 12h5l4-9 4 18 4-9h5",
  Setup: "M3 7h5m4 0h9M3 17h10m4 0h4M8 4h4v6H8zM13 14h4v6h-4z",
  Safety: "M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM8 12l3 3 5-6",
  Cost: "M3 6h18v14H3zM3 6l14-4v4M21 11h-6v4h6",
  Code: "m7 6-6 6 6 6m10-12 6 6-6 6M14 3 10 21",
  External: "M7 17 17 7M7 7h10v10",
  Time: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2",
  Stop: "M4 4h16v16H4zM9 9h6v6H9z",
};
const icon = (k) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" aria-hidden="true"><path d="${glyphs[k]}"/></svg>`;
const when = (n) =>
  new Date(n).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const act = (label, action, id = "", cls = "") =>
  `<button class="${cls}" data-action="${action}" data-id="${escapeText(id)}">${label}</button>`;
const badge = (s) => `<span class="badge ${escapeText(s)}">${escapeText(s)}</span>`;
const box = (title, body, go = "") =>
  `<article><div class="spread"><h2>${title}</h2>${go ? act("View all →", "nav", go, "link") : ""}</div>${body}</article>`;
const heading = (title, subtitle) => `<h1>${title}</h1><p>${subtitle}</p>`;
const field = (name, label, placeholder = "", type = "text") =>
  `<label>${label}<input name="${name}" autocomplete="off" type="${type}" placeholder="${escapeText(placeholder)}"></label>`;
let data,
  page = "",
  timeout;
function toast(text) {
  clearTimeout(timeout);
  $("#toast").hidden = false;
  $("#toast").textContent = text;
  timeout = setTimeout(() => {
    $("#toast").hidden = true;
  }, 6500);
}
async function api(action, input, signal) {
  const r = await fetch("/control", {
    method: "POST",
    signal,
    headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
    body: JSON.stringify({ action, input }),
  });
  if (r.status === 413) throw Error("Shorten the request and try again.");
  if (r.status === 403) throw Error("Open the private dashboard link printed by Relay.");
  const result = await r.json();
  if (!r.ok) throw Error(result);
  return result;
}
$("dialog").addEventListener("close", () => {
  if (!$("dialog").open) $("#details").replaceChildren();
});
function modal(body) {
  $("#toast").hidden = true;
  $("#details").innerHTML = body;
  $("dialog").showModal();
}
const draftLabels = {
  pending: "Queued for Slack",
  sending: "Sending",
  forwarded: "At cloud mailbox",
  posted: "In Slack",
  unknown: "Delivery uncertain",
  changed: "Project changed",
  expired: "Expired",
  dismissed: "Dismissed",
  withdrawn: "Withdrawn",
  confirmed: "Task created",
};
const needsDraft = (d) => d.open && ["posted", "unknown", "changed"].includes(d.state);
function draftsPanel(compact = false, drafts = data.drafts ?? []) {
  const rows = compact ? drafts.filter((d) => d.open).slice(0, 3) : drafts;
  if (!rows.length) return "";
  const row = (d) => {
    const task = d.task && data.tasks.find((t) => t.id === d.task);
    const name = data.projects.find((p) => p.id === d.project)?.name ?? d.project;
    const agent = d.agent === "claude" ? "Claude Code" : "Codex";
    const access = { inspect: "Read only", write: "Changes", team: "Changes + review" }[d.scope];
    const detail = {
      unknown: "Check Slack before preparing another draft. Relay won’t resend this one.",
      forwarded: "Waiting for Slack delivery confirmation.",
      changed: "Withdraw this draft and review the latest project settings.",
      posted:
        d.scope === "inspect"
          ? "Start or dismiss in your DM."
          : "Request approval or dismiss in your DM.",
    }[d.state];
    const state = task
      ? ({
          approval: "Needs approval",
          input: "Question",
          capacity: "At limit",
          review: "Ready to review",
          recovery: "Check delivery",
        }[task.state] ?? task.state[0].toUpperCase() + task.state.slice(1))
      : draftLabels[d.state];
    const actions = d.open
      ? `<a href="${escapeText(d.url)}" target="_blank" rel="noopener noreferrer" class="openDraft">Open Slack ${icon("External")}</a>${compact ? "" : act("Withdraw", "withdrawDraft", d.id)}`
      : task
        ? act("View task", "detail", task.id)
        : d.task
          ? ""
          : act("Reuse draft", "reopenDraft", d.id);
    return `<div class="draftRow">
      <div class="draftInfo"><small>${escapeText(name)} · ${agent} · ${access}</small>
      <b>${escapeText(d.title)}</b>
      ${detail ? `<small>${detail}</small>` : ""}
      </div>
      <div class="draftState"><span class="draftBadge ${escapeText(task?.state ?? d.state)}">${escapeText(state)}</span>
      <small>${d.open ? `Expires ${escapeText(new Date(d.expires).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }))}` : escapeText(d.task ?? d.head)}</small></div>
      <div class="draftActions">${actions}</div>
    </div>`;
  };
  return box("Slack drafts", rows.map(row).join(""), compact ? "Tasks" : "");
}
const taskRows = (rows) =>
  rows
    .map((t) =>
      act(
        `<span class="icon ${t.agent === "claude" ? "warm" : ""}">${icon("Code")}</span><span class="grow"><b>${escapeText(t.label)}</b><small>${escapeText(data.projects.find((p) => p.id === t.project)?.name)} · ${t.agent === "claude" ? "Claude Code" : "Codex"} · ${escapeText(t.id)}</small></span>${badge(t.state)}`,
        "detail",
        t.id,
        "row",
      ),
    )
    .join("") || "<p>No tasks here yet.</p>";
const providerList = () =>
  `<article class="providers"><div class="spread"><h2>Providers</h2>${act("Check logins", "doctor", "", "link")}</div>${data.providers.map((p) => `<div class="row"><span class="grow"><b>${p.label}</b><small>${escapeText(p.method === "API" ? "API" : `CLI · ${p.method}`)}${p.quota ? ` · ${escapeText(p.quota)}` : ""}</small></span><span class="muted">${escapeText(p.status)}</span></div>`).join("")}</article>`;
const chatName = (provider) =>
  ({
    codex: "Codex",
    "claude-code": "Claude Code",
    chatgpt: "ChatGPT",
    claude: "Claude",
    chief: "Chief of Staff",
  })[provider] || "Chat";
const subscription = (p) => p === "codex" || p === "claude-code";
const chatReady = () => data.demo || (data.chatAccess.paired && data.link === "connected");
function chatEntry(c) {
  const held = data.heldChats.find((h) => h.id === c.id);
  const state = held?.state ?? data.turns.find((t) => t.id === c.id)?.state;
  const name = data.projects.find((p) => p.id === c.project)?.name;
  return act(
    `<span class="icon ${c.provider.startsWith("claude") ? "warm" : ""}">${icon("Chats")}</span><span class="grow"><b>${escapeText(c.title)}</b><small>${chatName(c.provider)} · ${subscription(c.provider) ? "Subscription" : "Paid API"}${name ? ` · ${escapeText(name)}` : ""}</small><span class="excerpt">${escapeText(held?.why || c.excerpt)}</span></span>${state ? badge(state) : `<time>${when(c.at)}</time>`}`,
    "history",
    c.id,
    "row conversation",
  );
}
const chatRows = (rows) => rows.map(chatEntry).join("") || "<p>No matching conversations.</p>";
const newChatButton = () => act(`${icon("Plus")} New chat`, "newChat", "", "primary");
function composer(chat) {
  if (chat && !subscription(chat.provider))
    return "<p>API conversation · Read here or continue in Slack with your configured API.</p>";
  if (data.locked || data.revoked)
    return `<p>Dispatch locked. Check Safety before messaging.</p>${act("Open Safety", "nav", "Safety")}`;
  if (!chatReady())
    return (
      "<p>Connect Relay to your paired Slack DM to send messages.</p>" +
      act("Open Setup", "nav", "Setup")
    );
  const providers = data.chatAccess.providers;
  if (!providers.length || (chat && !providers.includes(chat.provider)))
    return "<p>Enable subscription mode in Setup to use this chat.</p>";
  if (chat?.held)
    return `<div class="held"><b>${chat.state === "uncertain" ? "Delivery uncertain" : chat.state === "capacity" ? "Waiting for capacity" : "Check login or session"}</b><p>${chat.state === "uncertain" ? "Inspect the provider first. Retrying may send the message twice." : "Check the original subscription before retrying."} ${chat.waiting > 1 ? `${chat.waiting - 1} later message(s) waiting.` : ""}</p><small>Stopped message</small><pre>${escapeText(chat.held)}</pre><div class="line">${act("Retry message", "resolveChat", "retry") + act("Skip message", "resolveChat", "discard", "danger")}</div><p role="alert"></p></div>`;
  if (chat?.waiting)
    return `<p role="status" class="awaiting">${chat.state === "queued" ? "Queued" : "Waiting for a reply"} · Updating automatically</p>`;
  return `<form id="sendChat">
 ${chat ? "" : `<label>Subscription<select name="provider">${providers.map((p) => `<option value="${p}">${chatName(p)}</option>`).join("")}</select></label><label>Title (optional)<input name="title" autocomplete="off" maxlength="80" placeholder="Use the start of your message"></label>`}
 <label>Message<textarea rows="3" name="text" required maxlength="7400" placeholder="Write a message…" spellcheck="true"></textarea></label>
 <div class="spread"><small>${data.demo ? "Simulated locally" : "Subscription · Replies also go to Slack"}<br>⌘ / Ctrl + Enter to send</small><button class="primary" type="submit">${chat ? "Send reply" : "Start chat"} ${icon("Send")}</button></div><p role="alert"></p>
 </form>`;
}
function messages(chat) {
  return (
    (chat.truncated ? "<small>Showing the latest 60 messages</small>" : "") +
      chat.lines
        .map(
          (l) =>
            `<div class="message ${l.role === "user" ? "mine" : ""}"><small>${l.role === "user" ? "You" : chatName(chat.provider)}${l.at ? ` · ${when(l.at)}` : ""}${l.state !== "done" ? ` · ${escapeText(l.state)}` : ""}</small><div>${escapeText(l.content)}</div></div>`,
        )
        .join("") || "<p>No messages saved on this Mac yet.</p>"
  );
}
function renderChat(chat = null) {
  const id = chat?.id;
  modal(`<div id="room" data-id="${escapeText(id)}" data-provider="${escapeText(chat?.provider)}" data-enabled="${chatReady() && !data.locked && !data.revoked}" data-stamp="${chat?.stamp ?? data.chatAccess.stamp}">
 <h2>${chat ? escapeText(chat.title) : "New chat"}</h2>
 <small>${chat ? `${chatName(chat.provider)} · ${escapeText(id)}` : "Codex or Claude Code · Chat only, without project tools"}</small>
 ${chat ? `<div class="messages" tabindex="0" role="log" aria-label="Messages">${messages(chat)}</div>` : ""}
 <div class="composeArea">${composer(chat)}</div>
 ${chat ? chatTools(chat) : ""}</div>`);
  const feed = $("#room .messages");
  if (feed) feed.scrollTop = feed.scrollHeight;
  if (chat?.project) $("#chatProject select").value = chat.project;
  if (!chat) $("#sendChat textarea")?.focus({ preventScroll: true });
}
async function syncRoom() {
  const room = $("#room");
  if (!room || !$("dialog").open || room.dataset.busy) return;
  if (!room.dataset.id) {
    const ready = chatReady() && !data.locked && !data.revoked;
    const form = room.querySelector("#sendChat");
    if (!form) {
      if (ready && room.dataset.enabled !== "true") renderChat();
      return;
    }
    if (room.dataset.stamp !== data.chatAccess.stamp || !ready) {
      form.querySelector("button").disabled = true;
      form.querySelector("[role=alert]").textContent = ready
        ? "The active profile changed. Copy your draft and open a new chat."
        : "Disconnected or locked. Your draft is still here.";
      room.dataset.enabled = "false";
    } else if (room.dataset.enabled === "false") {
      form.querySelector("button").disabled = false;
      form.querySelector("[role=alert]").textContent = "";
      room.dataset.enabled = "true";
    }
    return;
  }
  const last = room.dataset.stamp;
  const c = await api("chatView", {
    id: room.dataset.id,
    stamp:
      room.dataset.enabled === String(chatReady() && !data.locked && !data.revoked)
        ? last
        : undefined,
  });
  if (!c) return;
  if (!room.isConnected || room.dataset.busy || room.dataset.stamp !== last) return;
  const area = room.querySelector(".composeArea");
  const draft = area.querySelector("textarea");
  const writable = chatReady() && !data.locked && !data.revoked;
  if (c.stamp === last && room.dataset.enabled === String(writable)) return;
  room.dataset.enabled = String(writable);
  if (c.stamp !== last) {
    const feed = room.querySelector(".messages");
    const bottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
    feed.innerHTML = messages(c);
    if (bottom) feed.scrollTop = feed.scrollHeight;
  }
  if (draft?.value) {
    if (!writable || c.waiting || c.stamp !== last || area.querySelector("button").disabled) {
      area.querySelector("button").disabled = true;
      area.querySelector("[role=alert]").textContent =
        "The chat or connection changed. Your draft is still here.";
      if (!area.querySelector("[data-action=reloadChat]"))
        area.insertAdjacentHTML(
          "beforeend",
          act("Review latest and keep draft", "reloadChat", c.id),
        );
    }
    return;
  }
  if (area.contains(document.activeElement) && c.stamp === last) return;
  room.dataset.stamp = c.stamp;
  area.innerHTML = composer(c);
  const handoff = room.querySelector("#handoffTask [name=at]");
  if (handoff && !room.querySelector("#handoffTask textarea").value) handoff.value = c.at;
}
async function sendChat(room, payload) {
  if (!room || room.dataset.busy) return;
  const error = room.querySelector("[role=alert]");
  const buttons = room.querySelectorAll(".composeArea button");
  const request = room.dataset.request || crypto.randomUUID();
  room.dataset.request = request;
  room.dataset.busy = "1";
  for (const b of buttons) b.disabled = true;
  const draft = room.querySelector("textarea[name=text]");
  if (draft) draft.readOnly = true;
  error.textContent = "Saving…";
  let saved = false;
  try {
    const id = await api("changeChat", { request, stamp: room.dataset.stamp, payload });
    saved = true;
    const c = await api("chatView", id);
    if (room.isConnected && $("dialog").open) renderChat(c);
    await refresh();
  } catch (e) {
    if (!room.isConnected) return;
    if (saved || e instanceof TypeError || e instanceof SyntaxError) {
      error.textContent = "Check Chats before sending again. The message may already be queued.";
      return;
    }
    error.textContent = e.message;
    delete room.dataset.busy;
    delete room.dataset.request;
    if (draft) draft.readOnly = false;
    for (const b of buttons) b.disabled = false;
  }
}
function chatTools(chat) {
  const id = chat.id;
  const eligible = data.projects.filter((p) => p.writes && !p.paused);
  const handoff =
    !data.demo && data.paired && chat && eligible.length
      ? `<details><summary>Turn this chat into a project task</summary><p>Send an excerpt of your last request and response to your private Slack DM. Review it there before requesting approval. Confirmed excerpts remain in the task history.</p><form id="handoffTask"><input type="hidden" name="id" value="${escapeText(id)}"><input type="hidden" name="at" value="${chat.at}"><div class="fields"><label>Project<select name="project">${eligible.map((p) => `<option value="${escapeText(p.id)}" ${chat.project === p.id ? "selected" : ""}>${escapeText(p.name)}</option>`).join("")}</select></label><label>Subscription worker<select name="agent"><option value="codex">Codex</option><option value="claude">Claude Code</option></select></label></div><label>What should change?<textarea name="goal" required maxlength="180" rows="2"></textarea></label><button>Send preview to Slack</button></form></details>`
      : "";
  return `${handoff}<details><summary>Link to a project timeline</summary><form id="chatProject"><input type="hidden" name="id" value="${escapeText(id)}"><label>Project<select name="project"><option value="">Unlinked</option>${projectChoices()}</select></label><button>Update timeline</button></form><small>Linking only affects local history. For a reviewed handoff, send handoff ${escapeText(id)} to codex on PROJECT | goal in your DM.</small></details>${act("Delete Relay copy", "forget", id, "danger")}`;
}
function reachability(d) {
  if (d.demo) return "";
  const cloud = d.selected === "cloud";
  const sleeping = cloud
    ? "Cloud-assisted mode can queue Mac work during sleep. Send “mac queue” in Slack to verify the Worker."
    : d.selected === "awake"
      ? "Idle sleep prevention is on while listening. Keep the lid open and stay online."
      : "Slack delivery stops during system sleep.";
  const fix = d.revoked
    ? "Profile revoked. Set up a fresh private profile."
    : d.locked
      ? "Dispatch is locked. Inspect work in Safety before unlocking."
      : !d.slackSaved && !cloud
        ? "Connect your Slack app in Setup."
        : !d.alive
          ? "Start the listener in Setup."
          : d.link !== "connected"
            ? "Check your internet connection. If this persists, stop the listener, verify settings and restart."
            : !d.paired
              ? "Pair your private Slack DM in Setup."
              : d.unknown
                ? "Check Activity and saved replies before retrying an uncertain delivery."
                : "";
  const title = fix ? "Check connection" : cloud ? "Mac worker connected" : "Slack connected";
  return box(
    title,
    `<p>${escapeText(fix || sleeping)}</p><small>Last connection event · ${d.contact ? when(d.contact) : "Unknown"}</small>${act("Diagnose and repair", "doctor", "", "link")}${fix ? act(d.locked ? "Open Safety" : "Open Setup", "nav", d.locked ? "Safety" : "Setup", "link") : cloud ? "" : "<small>Open Relay → Home in Slack or send <b>home</b> in Messages.</small>"}`,
  );
}

function preferenceBox() {
  const p = data.preferences;
  return box(
    "Personal preferences",
    `<form id="preferences"><input type="hidden" name="stamp" value="${p.stamp}">
 <div class="fields"><label>Updates<select name="updates">${[
   ["all", "All updates"],
   ["summary", "Briefings and decisions"],
   ["essential", "Results and decisions"],
 ]
   .map(([v, l]) => `<option value="${v}" ${p.updates === v ? "selected" : ""}>${l}</option>`)
   .join("")}</select></label>
 <label>New read-only tasks<select name="inspection"><option value="direct">Start when requested</option><option value="approve" ${p.inspection === "approve" ? "selected" : ""}>Ask for approval</option></select></label></div>
 <small>Reminders are managed in Slack Home. Writes always need approval. Existing schedules and approved team reviews keep their permissions.</small>
 <div class="line"><button>Save preferences</button></div></form>`,
  );
}
async function diagnostics() {
  modal(
    "<h2>Checking connections…</h2><p>Verifying logins and the local runner. No task will start.</p>",
  );
  try {
    const report = await api("doctor");
    const checks = canGuide() ? await api("wizard.check") : null;
    await refresh();
    if (!$("dialog").open) return;
    const fixes = [];
    const add = (name, body, action = "") =>
      fixes.push(
        `<div class="row"><span class="grow"><b>${name}</b><small>${body}</small></span>${action}</div>`,
      );
    for (const [i, p] of data.providers.slice(0, 2).entries()) {
      if (p.method !== "subscription") continue;
      const id = i ? "claude" : "codex";
      const waiting = data.tasks.filter((t) => t.agent === id && t.state === "capacity");
      if (waiting.length || p.status === "capacity")
        add(
          p.label,
          `Wait or explicitly reassign eligible work in Slack. ${escapeText(p.quota || "Reset time unknown.")}`,
          waiting.length ? act("Review task", "detail", waiting[0].id) : "",
        );
      if (!["login verified", "capacity", "connected"].includes(p.status))
        add(
          p.label,
          "Verify your subscription using official login.",
          act("Reconnect", "login", id),
        );
    }
    if (data.link !== "connected" || !data.paired)
      add(
        "Slack",
        escapeText(data.link),
        !data.alive && data.slackSaved
          ? act("Start listener", "start")
          : act("Open Setup", "nav", "Setup"),
      );
    if (checks) {
      if (!checks.git)
        add("Git", "Apple command line tools", act("Install Git", "wizard.open", "git"));
      if (!checks.online)
        add(
          "Docker",
          "Required for project checks",
          checks.docker
            ? act("Open Docker", "wizard.open", "docker")
            : '<a href="https://docs.docker.com/desktop/setup/install/mac-install/" target="_blank" rel="noreferrer">Get Docker</a>',
        );
      else if (!checks.runner)
        add(
          "Test runner",
          "Build the local test and browser image.",
          act("Build runner", "wizard.build"),
        );
    }
    modal(
      `<h2>Connection check</h2>${fixes.join("")}<pre>${escapeText(report)}</pre><p>${data.selected === "cloud" ? "Send mac queue in Slack to check your worker." : data.selected === "awake" ? "Keep this Mac connected with the lid open." : "Sleep interrupts Slack delivery. Turn on Keep Mac awake in Setup."}</p>${act("Check again", "doctor")}`,
    );
  } catch (e) {
    modal(`<p role="alert">${escapeText(e.message)}</p>`);
  }
}
function taskResult(t) {
  const project = data.projects.find((p) => p.id === t.project);
  const current = `${t.key}|${project?.updated}`;
  const cost =
    t.mode === "subscription"
      ? "Subscription worker · no API fallback"
      : t.cost != null
        ? `Estimated worker cost $${t.cost.toFixed(4)}`
        : data.demo
          ? "Simulated"
          : "Worker cost unavailable";
  const review = t.state === "review" && !t.reviewOf && !data.demo;
  const buttons = [];
  if (!data.demo && t.files.length && ["review", "accepted"].includes(t.state))
    buttons.push(act("View diff", "patch", current));
  if (t.visuals) buttons.push(act("Compare screenshots", "visuals", t.id));
  if (t.release?.url?.startsWith("https://"))
    buttons.push(
      `<a target="_blank" rel="noopener noreferrer" href="${escapeText(t.release.url)}">Open preview ↗</a>`,
    );
  if (!data.demo && t.versions >= 2 && ["review", "accepted"].includes(t.state))
    buttons.push(
      act("Compare versions", "compare", current),
      act("Undo to separate copy", "undo", current),
    );
  if (review && t.ready) buttons.push(act("Accept", "accept", current, "primary"));
  if (review && t.canChange) buttons.push(act("Request changes", "changes", current));
  const outstanding = t.checks.filter((c) => !c.startsWith("passed"));
  return modal(`${heading(escapeText(t.label), escapeText(`${project?.name || t.project} · ${t.id} · r${t.revision} · ${t.state}`))}
 <small>${escapeText(t.agent)} · ${cost}${t.evaluationCost != null ? ` · Chief evaluation ~$${t.evaluationCost.toFixed(5)}` : ""} · Send “usage” for daily totals</small>
 ${t.detail ? `<pre>${escapeText(t.detail)}</pre>` : ""}
 ${t.files.length ? `<details><summary>${t.files.length} changed files</summary><pre>${escapeText(t.files.join("\n"))}</pre></details>` : ""}
 ${t.reviewOf ? `<p>Independent review of ${escapeText(t.reviewOf)}</p>` : t.reviewer ? `<h3>Independent review · ${escapeText(t.reviewer)}</h3><pre>${escapeText(t.reviewReport || "Pending")}</pre>` : ""}
 ${t.reviewChecks?.length ? `<pre>${escapeText(t.reviewChecks.join("\n"))}</pre>` : ""}
 ${t.manual.length ? `<h3>Check against your request</h3><p>${escapeText(t.manual.join(" · "))}</p>` : ""}
 ${t.checks.length ? `<h3>${t.checks.length - outstanding.length} of ${t.checks.length} ${t.checks.length === 1 ? "check" : "checks"} passed</h3>${t.checks.map((c) => `<div class="row">${badge(c.split(" · ")[0])}<span>${escapeText(c.split(" · ").slice(1).join(" · "))}</span></div>`).join("")}` : "<p>No checks recorded.</p>"}
 ${t.approval ? `<pre>Approve in Slack only after review · approve ${escapeText(t.approval)}</pre>` : ""}
 ${t.state === "capacity" ? `<p>Session preserved. Wait, pause or resume in Slack. Only standalone tasks can switch providers.</p><pre>${escapeText(`pause ${t.id}\nresume ${t.id}${t.switchAgent ? `\nreassign ${t.id} to ${t.switchAgent}` : ""}`)}</pre>` : ""}
 ${t.release ? `<p>${escapeText(t.release.repo)} · PR #${t.release.pr} · ${escapeText(t.release.state)}</p>` : ""}
 ${review && !t.ready ? "<p>Check outstanding results and reviewer status in Slack before accepting.</p>" : ""}
 <div class="line">${buttons.join("")}</div>`);
}

function plans() {
  const items = data.outcomes
    .map(
      (
        o,
      ) => `<div class="memo"><small>${escapeText(o.project)} · ${escapeText(o.id)}${o.due ? ` · Target ${escapeText(o.due)}` : ""}</small><h3>${escapeText(o.goal)}</h3><p>${escapeText(o.phase)}</p><small>${escapeText(o.reviewer)} audits → ${escapeText(o.writer)} implements → ${escapeText(o.reviewer)} reviews</small>
 ${o.report ? `<p>${escapeText(o.report)}</p>` : ""}<div class="line">${o.task ? act("Inspect", "detail", o.task) : ""}${o.closed || o.phase === "Accepted" ? "" : act("Stop plan", "stopOutcome", o.id)}</div></div>`,
    )
    .join("");
  return box(
    "Plan an outcome",
    `<p>Start with a read-only audit. After you accept it, review the proposed changes in Slack. The second agent checks the result independently.</p>
 ${data.demo ? "<small>Try “Get PROJECT ready for launch” in a paired DM.</small>" : `<form id="planOutcome"><div class="fields"><label>Project<select name="project">${projectChoices()}</select></label><label>Writer<select name="writer"><option value="claude">Claude Code</option><option value="codex">Codex</option></select></label></div><label>Goal<textarea name="goal" required maxlength="420" rows="2" placeholder="Make checkout usable with a keyboard"></textarea></label><small>Requires both subscriptions. No automatic release.</small><button>Send plan to Slack</button></form>`}
 ${items}`,
  );
}
function timelinePanel() {
  return box(
    "Timeline",
    `<form id="timeline"><div class="fields"><label>Project<select name="project"><option value="">All projects and chats</option>${projectChoices()}</select></label><label>Since · UTC<input type="date" name="after"></label></div><label>Search history<input name="query" maxlength="150" placeholder="A task, decision or topic"></label><button>Search timeline</button></form><section id="eventsFound" aria-live="polite"></section>`,
  );
}
function noteIdeas() {
  if (!data.suggestions.length) return "";
  return box(
    "Suggested notes",
    `<p>Based on accepted reports and your own chat messages. Save only what should be remembered.</p>${data.suggestions.map((n) => `<div class="memo"><small>${escapeText(n.category)} · ${escapeText(n.scope)} · ${escapeText(n.source)}</small><p>${escapeText(n.text)}</p><div class="line">${act("Review note", "idea", n.id)}${act("Dismiss", "dismissIdea", n.id, "link")}</div></div>`).join("")}`,
  );
}
let taskFilter = "All",
  taskQuery = "",
  taskProject = "";
const views = ["All", "Needs you", "Running", "Queued", "Paused", "Completed"];
function decisions() {
  const map = new Map(data.tasks.map((t) => [t.id, t]));
  const queue = data.decisions.slice(0, 5).flatMap(({ id, why }) => {
    const t = map.get(id);
    if (!t) return [];
    const project = data.projects.find((p) => p.id === t.project)?.name ?? t.project;
    const label =
      {
        approval: "Approval",
        input: "Question",
        capacity: "Limit",
        review: "Review",
        failed: "Failed",
        recovery: "Check delivery",
      }[t.state] || t.state;
    const check = t.checks.find((c) => c.startsWith("failed"));
    const hint = check || (t.state === "approval" ? why : t.detail) || why;
    return [
      act(
        `<span class="grow"><small>${escapeText(project)} · ${chatName(t.agent === "claude" ? "claude-code" : "codex")}</small><b>${escapeText(t.label)}</b><span class="excerpt">${escapeText(hint)}</span></span><span class="badge ${t.state}">${label}</span>${icon("Next")}`,
        "detail",
        id,
        "row attention",
      ),
    ];
  });
  const chat = data.heldChats.slice(0, 3).map(chatEntry);
  return `<article class="attentionList"><div class="spread"><h2>Needs your attention</h2>${act("View all →", "filterWork", "Needs you", "link")}</div>${[...chat, ...queue].join("") || '<p class="empty">All caught up. New questions and reviews will appear here.</p>'}</article>`;
}
function filteredWork() {
  const query = taskQuery.trim().toLowerCase();
  const states = {
    "Needs you": data.decisions.map((d) => d.id),
    Completed: ["accepted", "canceled"],
  };
  const matches = (t) => !query || t.toLowerCase().includes(query);
  const tasks = data.tasks.filter((t) => {
    if (taskProject && taskProject !== t.project) return false;
    if (
      taskFilter === "Needs you"
        ? !states[taskFilter].includes(t.id)
        : taskFilter === "Completed"
          ? !states.Completed.includes(t.state)
          : taskFilter !== "All" && t.state !== taskFilter.toLowerCase()
    )
      return false;
    const name = data.projects.find((p) => p.id === t.project)?.name;
    return matches([t.label, t.id, t.project, name, t.agent, t.state, t.detail].join(" "));
  });
  const pending = data.turns.filter((t, index) => {
    const chat = data.chats.find((c) => c.id === t.id) ?? data.heldChats.find((h) => h.id === t.id);
    const project = data.projects.find((p) => p.id === t.project);
    return (
      (!taskProject || taskProject === t.project) &&
      matches([t.id, chat?.title, chat?.provider, t.project, project?.name].join(" ")) &&
      (taskFilter === "All" ||
        taskFilter.toLowerCase() === t.state ||
        (taskFilter === "Needs you" &&
          data.heldChats.some((h) => h.id === t.id) &&
          data.turns.findIndex((turn) => turn.id === t.id) === index))
    );
  });
  const drafts = (data.drafts ?? []).filter(
    (d) =>
      (!taskProject || taskProject === d.project) &&
      matches(`${d.project} ${d.title}`) &&
      (taskFilter === "All" || (taskFilter === "Needs you" && needsDraft(d))),
  );
  const chats = pending
    .map((t) => {
      const c = data.chats.find((c) => c.id === t.id),
        h = data.heldChats.find((c) => c.id === t.id);
      return act(
        `<span class="icon">${icon("Chats")}</span><span class="grow"><b>${escapeText(c?.title || h?.title || t.id)}</b><small>${escapeText(h?.why || t.id)}</small></span>${badge(t.state)}`,
        "history",
        t.id,
        "row",
      );
    })
    .join("");
  const empty =
    '<article class="empty"><h2>No matching work</h2><p>Try another project or clear your filters.</p>' +
    act("Clear filters", "filterWork", "All") +
    "</article>";
  return (
    (drafts.length ? draftsPanel(false, drafts) : "") +
      (tasks.length ? box("Project work", taskRows(tasks)) : "") +
      (chats ? box("Chat queue", chats) : "") || empty
  );
}
function taskPage() {
  return `<h1>Tasks</h1><p>Review evidence, check deliveries and find work across your projects.</p>
 <div class="workFilters">
 <div class="viewTabs" role="group" aria-label="Filter by status">${views.map((v) => `<button data-action="workTab" data-id="${v}" aria-pressed="${taskFilter === v}">${v}</button>`).join("")}</div>
 <div class="searchWork"><input id="workQuery" type="search" value="${escapeText(taskQuery)}" aria-label="Search work" placeholder="Search tasks, projects or IDs…"><select id="workProject" aria-label="Filter by project"><option value="">All projects</option>${projectChoices()}</select></div>
 </div><div id="workResults">${filteredWork()}</div>`;
}
function replaceRows(el, html) {
  const active = document.activeElement;
  const focus = el.contains(active) && active.dataset.action ? active.dataset : null;
  const fragment = document.createElement("template");
  fragment.innerHTML = html;
  if (el.innerHTML === fragment.innerHTML) return;
  el.replaceChildren(fragment.content);
  if (focus)
    Array.from(el.querySelectorAll("[data-action]"))
      .find((b) => b.dataset.action === focus.action && b.dataset.id === focus.id)
      ?.focus({ preventScroll: true });
}
function updateWork() {
  const el = $("#workResults");
  if (!el) return;
  const next = filteredWork();
  replaceRows(el, next);
}
function showWork(view) {
  taskFilter = view;
  taskQuery = "";
  taskProject = "";
  page = "Tasks";
  render();
  window.scrollTo(0, 0);
}
function overview(d, live, stats) {
  const summary = d.demo
    ? "Offline demo · Try a conversation or inspect a review."
    : !d.paired
      ? "Pair your Slack DM in Setup to begin."
      : "Projects, conversations and decisions across your workspace.";
  const draft =
    !d.demo && d.paired && d.projects.some((p) => !p.paused)
      ? act("Draft task", "pickProject")
      : "";
  const recent = d.chats.filter((c) => !d.heldChats.some((h) => h.id === c.id)).slice(0, 3);
  const alerts = d.alerts.length
    ? box(
        "Worth checking",
        d.alerts
          .map((x) =>
            x.task
              ? act(escapeText(x.message), "detail", x.task, "row")
              : `<p>${escapeText(x.message)}</p>`,
          )
          .join(""),
      )
    : "";
  const cards = stats
    .map(([k, label, n], i) =>
      act(
        `<span>${icon(k)}${label}</span><strong>${n}</strong>`,
        i === 3 ? "nav" : "filterWork",
        i === 3 ? "Safety" : label,
        "card",
      ),
    )
    .join("");
  return `<div class="spread pageTitle"><h1>Overview</h1><div class="line">${draft}${newChatButton()}</div></div>
 <p>${summary}</p>
 <div class="stats">${cards}</div>
 <div class="columns"><div>${draftsPanel(true)}${decisions()}${alerts}${box("In progress", live.length ? taskRows(live.slice(0, 4)) : "<p>No project tasks in progress.</p>", "Tasks")}
 </div><div>${reachability(d)}${machines()}${box("Recent chats", recent.length ? chatRows(recent) : "<p>Start a new conversation here or in Slack.</p>", "Chats")}
 <article class="note"><h2>Daily briefing</h2><p>See what changed across your projects.</p>${act("Read briefing →", "briefing", "", "primary")}</article>${providerList()}</div></div>`;
}
function connectionsPanel() {
  if (data.demo) return "";
  return box(
    "Connected tools",
    `<details><summary>Read-only sources</summary><p>Select a project and the resource Relay can read. Save a dedicated token below under Source credentials, then restart. No data is retrieved during setup.</p>
 ${data.connections
   .map(
     (
       c,
     ) => `<div class="memo"><b>${escapeText(c.provider)}</b><small>${escapeText(c.permission)}</small><small>${escapeText(c.variable)} · ${c.configured ? "Configured" : "Missing"}</small>
 ${c.connections.map((x) => `<div class="row"><span class="grow">${escapeText(x.project)} · ${escapeText(x.resource)}</span>${act("Disconnect", "disconnectSource", `${x.provider}:${x.project}`)}</div>`).join("")}
 ${act("Choose resource", "bindSource", c.provider)}</div>`,
   )
   .join("")}</details>
 <details><summary>Offline plugins · ${data.plugins.length}</summary><p>Installed modules run in Docker with no network or project access.</p>${data.plugins.map((p) => `<p>${escapeText(p.name)} · ${escapeText(p.hash.slice(0, 10))}</p>`).join("")}</details>`,
  );
}
function machines() {
  if (data.devices.every((d) => !d.at && !d.waiting)) return "";
  return box(
    "Execution devices",
    `${data.devices.map((d) => `<div class="row"><span class="grow"><b>${escapeText(d.name)}</b><small>${d.at ? when(d.at) : "Never connected"} · ${d.waiting} queued</small></span>${badge(d.online ? "Recent" : "Offline")}</div>`).join("")}<small>Work stays assigned to the machine you selected.</small>`,
  );
}

function setup() {
  const cloud = data.selected === "cloud";
  return (
    heading(
      "Set up Relay",
      "Keep credentials on the selected profile. Saved keys are never displayed.",
    ) +
    (data.demo
      ? '<div class="banner">Offline demo · account and file changes are disabled.</div>'
      : "") +
    (canGuide() ? act("Open setup wizard", "guide", "", "primary") : "") +
    (data.demo ? "" : preferenceBox()) +
    (!data.demo && data.readiness?.length
      ? box(
          "Setup progress",
          `<details><summary>${data.readiness.filter((r) => r.observed).length} of ${data.readiness.length} milestones recorded</summary><p>Observed on this profile. Check logins again for current availability. Optional steps can wait.</p>${data.readiness.map((r) => `<div class="row"><span class="grow"><b>${escapeText(r.label)}</b>${r.observed ? "" : `<small>${escapeText(r.next)}</small>`}</span>${badge(r.observed ? "Recorded" : "Pending")}</div>`).join("")}</details>`,
        )
      : "") +
    connectionsPanel() +
    '<form id="settings">' +
    box(
      "1. Choose where to run",
      cloud
        ? '<p>Cloud-assisted · the Worker receives Slack events and your Mac pulls tasks.</p><input type="hidden" name="selected" value="cloud">'
        : `<label>Mac power policy<select name="selected"><option value="local">Follow system sleep settings</option><option value="awake" ${data.selected === "awake" ? "selected" : ""}>Keep Mac awake while Relay runs</option></select></label><small>For Cloudflare use a separate profile with relay dashboard --mode cloud.</small>`,
    ) +
    box(
      "2. Connect Slack",
      `<p>Create an app from <code>${cloud ? "slack-cloud-manifest.yaml" : "slack-manifest.yaml"}</code> and install it. Leave existing fields blank to keep them.</p><div class="fields">${cloud ? field("RELAY_SLACK_OWNER", "Workspace and user", "T123:U123") + field("SLACK_SIGNING_SECRET", "Signing secret", "", "password") + field("RELAY_CLOUD_URL", "Worker origin", "https://…workers.dev") + field("RELAY_LINK_OWNER", "Paired identity", "T123:U123:D123") : field("SLACK_APP_TOKEN", "App token", "xapp-…", "password")}${field("SLACK_BOT_TOKEN", "Bot token", "xoxb-…", "password")}</div>${cloud ? "<small>First save the Slack values. Deploy worker.json following docs/modes.md, then DM identity and save the remaining two fields.</small>" : ""}`,
    ) +
    box(
      data.pilot ? "3. Subscription-only pilot" : "3. Set optional API access",
      `${data.pilot ? "<p>Paid API access is locked for this pilot. Provider usage rules still apply.</p><details><summary>Chat retention</summary>" : `<p>Subscription chats use Codex and Claude Code. Paid chats require separate keys and explicit selection.</p><details><summary>Billing and retention</summary><div class="fields"><label>Paid chats<select name="RELAY_CHAT_APIS"><option value="">Keep current setting</option><option value="off">Off</option><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="openai,anthropic">Both</option></select></label>${field("RELAY_MODEL", "Chief model ID")}${field("RELAY_CHATGPT_MODEL", "OpenAI chat model ID")}${field("RELAY_OPENAI_API_KEY", "Chief key", "", "password")}${field("RELAY_CHATGPT_API_KEY", "OpenAI chat key", "", "password")}${field("RELAY_CLAUDE_CHAT_API_KEY", "Claude chat key", "", "password")}${field("RELAY_CLAUDE_CHAT_MODEL", "Claude model ID")}${field("RELAY_RATES", "USD per million tokens · input, output", '{"model-id":[1,2]}')}${field("RELAY_DAILY_USD", "Estimated API budget (USD/day)", "Set RELAY_RATES first")}`}${field("RELAY_RETENTION_DAYS", "Chat retention (days)", "0 keeps history")}</div></details>${cloud ? "" : `<details><summary>GitHub and private Slack uploads</summary>${field("RELAY_GITHUB_TOKEN", "Dedicated GitHub token", "", "password")}<label>Allow screenshot and recording uploads<select name="RELAY_SLACK_SCREENSHOTS"><option value="">Keep current setting</option><option value="0">Off</option><option value="1">Allow confirmed uploads</option></select></label><small>Slack needs files:write. Each upload requires your action in Messages. Configure a repository under Projects.</small></details><details><summary>Quiet hours and briefings</summary><p>Routine updates wait during quiet hours. Use the same start and end time to turn quiet hours off. Times use ${escapeText(data.quiet.zone)}.</p><div class="fields"><label>Time zone<input name="RELAY_TZ" value="${escapeText(data.quiet.zone)}"></label><label>Quiet from<input type="time" name="RELAY_QUIET_FROM" value="${escapeText(data.quiet.from)}"></label><label>Until<input type="time" name="RELAY_QUIET_UNTIL" value="${escapeText(data.quiet.until)}"></label>${field("RELAY_MORNING", "Morning briefing", "", "time")}${field("RELAY_EVENING", "Evening briefing", "", "time")}</div><small>Leave briefing times blank to keep existing settings.</small></details>`}${data.demo ? "" : `<details><summary>Source credentials</summary><p>Optional. Use a separate read-only token for each source. Stored in your private local profile. Leave blank to preserve an existing token.</p><div class="fields">${data.connections.map((c) => field(c.variable, `${c.provider} token`, "", "password")).join("")}</div></details>`}<div class="line"><button class="primary">Save settings</button></div><small>${escapeText(data.home)} · stop Relay before saving</small>`,
    ) +
    "</form>" +
    box(
      "4. Sign in with your subscriptions",
      `<div class="line">${act("Log in to Codex", "login", "codex")}${act("Log in to Claude Code", "login", "claude")}${act("Check logins", "doctor")}</div><p>Finish sign-in in the provider’s browser window. Never paste login tokens into Slack.</p>${!data.pilot && !data.demo && !data.metadataReady ? `<details><summary>Import existing Claude Code sessions</summary><p>Optional. Download the Claude Agent SDK from npm for local session lookup. Your chats and tasks still run through Claude Code.</p>${act("Enable Claude session imports", "installMetadata")}</details>` : ""}`,
    ) +
    box(
      "5. Start and verify",
      `<div class="line">${act(data.alive ? "Stop listener" : "Start listener", data.alive ? "stop" : "start", "", "primary")}${!cloud && !data.paired ? act("Generate pairing code", "pair") : ""}</div><p>${cloud ? "Send <b>mac queue</b> in Slack to check the Worker." : "After pairing, send <b>home</b> to see your workspace without using model allowance."}</p>`,
    )
  );
}
const projectChoices = () =>
  data.projects
    .map((p) => `<option value="${escapeText(p.id)}">${escapeText(p.name)}</option>`)
    .join("");
function memoryPage() {
  return (
    heading(
      "Memory",
      "Notes start private. Choose which destinations can use them on future turns.",
    ) +
    noteIdeas() +
    box(
      "Saved notes",
      data.memories
        .map(
          (m) =>
            `<div class="memo"><div class="spread"><b>${escapeText(m.scope)}</b><small>${escapeText(m.id)}</small></div><p>${escapeText(m.text)}</p><div class="line">${badge(m.destinations.join(" · ") || "Private")}${act("Edit", "editNote", m.id)}${act("Manage sharing", "note", m.id)}${act("Delete", "eraseNote", m.id, "danger")}</div></div>`,
        )
        .join("") || "No notes saved.",
    ) +
    '<form id="newNote">' +
    box(
      "Add a note",
      `<label>Scope<select name="scope"><option value="global">All projects and chats</option>${projectChoices()}</select></label>${field("text", "Note", "A decision or preference, up to 600 characters")}<button class="primary">Save privately</button>`,
    ) +
    "</form>"
  );
}
function workflowsPage() {
  return (
    heading(
      "Workflows",
      "Coordinate subscription agents. Only the writer can edit files. Every write requires approval.",
    ) +
    plans() +
    box(
      "Plan an independent review",
      `<form id="compose"><div class="fields"><label>Project<select name="project">${projectChoices()}</select></label><label>Writer → reviewer<select name="pair"><option value="claude then codex">Claude Code → Codex</option><option value="codex then claude">Codex → Claude Code</option></select></label></div>${field("brief", "Task", "Describe the change and expected behavior")}<button class="primary">${!data.demo && data.paired ? "Prepare Slack draft" : "Preview DM command"}</button></form>`,
    ) +
    box("Linked tasks", taskRows(data.tasks.filter((t) => t.reviewer || t.reviewOf))) +
    box(
      "Scheduled work",
      data.schedules
        .map(
          (s) =>
            `<div class="row"><span class="grow"><b>${escapeText(s.brief)}</b><small>${escapeText(s.project)} · ${escapeText(s.agent)} · ${escapeText(s.daily || s.after || when(s.due))}</small></span>${s.enabled ? act("Disable", "unschedule", s.id) : badge("Inactive")}</div>`,
        )
        .join("") ||
        "Schedule a read-only review with schedule daily 09:00 PROJECT codex | Review changes.",
    ) +
    box(
      "Checkpoints",
      data.checkpoints
        .map(
          (c) =>
            `<p>${escapeText(c.task)} · ${when(c.at)}<br><code>relay rollback ${escapeText(c.id)} --confirm</code></p>`,
        )
        .join("") ||
        "Successful edits create local checkpoints. Restore to a new worktree with the CLI.",
    ) +
    box("Agent outcomes", `<pre>${escapeText(data.metrics)}</pre>`)
  );
}
function render() {
  const d = data;
  $("nav").innerHTML = [
    "Overview",
    "Tasks",
    "Chats",
    "Projects",
    "Memory",
    "Workflows",
    "Activity",
    "Safety",
    "Setup",
  ]
    .map((k) => act(icon(k) + k, "nav", k, page === k ? "active" : ""))
    .join("");
  if (d.demo)
    $("nav").insertAdjacentHTML("beforeend", act(`${icon("Workflows")}Guided demo`, "tour"));
  $("#mode").textContent = d.demo
    ? "Offline demo"
    : d.selected === "cloud"
      ? "Cloud-assisted"
      : d.selected === "awake"
        ? "Keep Mac awake"
        : "Local Mac";
  $("#connection").textContent = d.link;
  $("#connection").className = d.link === "connected" ? "online" : "";
  $("#panic").innerHTML = icon("Stop") + (d.locked ? "Unlock dispatch" : "Emergency stop");
  $("#panic").dataset.action = d.locked ? "unlock" : "halt";
  const live = d.tasks.filter((t) => ["running", "queued", "stopping"].includes(t.state));
  const stats = [
    [
      "Tasks",
      "Needs you",
      d.decisions.length + d.heldChats.length + (d.drafts ?? []).filter(needsDraft).length,
    ],
    [
      "Activity",
      "Running",
      live.filter((t) => t.state === "running").length +
        d.turns.filter((t) => t.state === "running").length,
    ],
    [
      "Time",
      "Queued",
      live.filter((t) => t.state === "queued").length +
        d.turns.filter((t) => t.state === "queued").length,
    ],
    ["Cost", "API today", d.budget.unknown ? "Unknown" : `$${d.budget.spent.toFixed(2)}`],
  ];
  const top = d.locked
    ? '<div class="banner">Dispatch locked · review interrupted work before resuming.</div>'
    : "";
  const pages = {
    Overview: () => overview(d, live, stats),
    Tasks: taskPage,
    Chats: () =>
      `<div class="spread pageTitle"><h1>Chats</h1>${newChatButton()}</div><p>Continue on this Mac or in your paired Slack DM.</p><input id="search" type="search" aria-label="Search chats" placeholder="Search conversations…"><article id="results">${chatRows(d.chats)}</article>`,
    Projects: () =>
      `${heading("Projects", "Each write still needs approval. Only register repositories you trust.") + box("Access", d.projects.map((p) => `<div class="row"><span class="grow"><b>${escapeText(p.name)}</b><small>${escapeText(p.branch)}</small></span>${badge(p.writes ? "Approval required" : "Read only")}${d.demo ? "" : (p.paused ? "" : act("Draft task", "draftTask", p.id, "primary")) + act("Checks", "checks", p.id) + act("Context", "context", p.id) + act("GitHub", "binding", p.id)}${act(p.writes ? "Make read-only" : "Allow proposals", "access", p.id)}</div>`).join("") || "No repositories connected.")}<form id="project">${box("Add a Git repository", `${field("name", "Project name") + field("path", "Absolute path to local checkout")}<div class="line">${d.platform === "darwin" && !d.demo ? '<button type="button" data-action="chooseFolder">Choose folder…</button>' : ""}<button type="button" data-action="scan">Find repositories</button><button class="primary">Review setup</button></div>`)}</form>${d.demo ? "" : `<form id="clone">${box("From public GitHub", `${field("repo", "Repository", "owner/repository")}<small>Copies the project to this Mac. Choose a local folder for private code.</small><button>Clone and review</button>`)}</form>`}`,
    Memory: memoryPage,
    Workflows: workflowsPage,
    Activity: () =>
      `${heading("Activity", "Most recent local events. Sensitive payloads are omitted.")}${timelinePanel()}<input id="filter" placeholder="Filter by event or task ID" aria-label="Filter activity"><article>${d.events.map((e) => `<div class="row log"><time>${when(e.at)}</time><b class="grow">${escapeText(e.kind)}</b><span class="mini">${escapeText(e.subject)}</span></div>`).join("")}</article>`,
    Safety: () =>
      heading(
        "Safety and usage",
        "An emergency stop holds dispatch until you explicitly unlock it.",
      ) +
      box(
        "Get help",
        `<p>Check connection and sign-in status before reporting a problem. Preview a local report without messages, project names, paths or tokens.</p>${act("Preview support report", "support")}`,
      ) +
      box("Privacy and context", `<pre>${escapeText(d.privacy)}</pre>`) +
      box("Usage", `<pre>${escapeText(d.usage)}</pre>`) +
      box(
        "Connection",
        `<p>${escapeText(d.link)} · ${d.contact ? when(d.contact) : "No contact recorded"} · ${d.unknown} uncertain deliveries</p>${act("Revoke this profile", "revoke", "", "danger")}`,
      ),
    Setup: setup,
  };
  replaceRows($("#content"), top + pages[page]());
  if (page === "Tasks") $("#workProject").value = taskProject;
  $("nav .active")?.setAttribute("aria-current", "page");
}
let guideOpen = false;
function canGuide() {
  return !data.demo && data.platform === "darwin" && data.personal && !data.revoked;
}
async function wizard() {
  const { guide } = await import("./wizard.js");
  guideOpen = true;
  guide(api, data, escapeText, async () => {
    guideOpen = false;
    data = await api("status");
    page = data.paired ? "Overview" : "Setup";
    await refresh();
  });
}
async function refresh(force = true) {
  if (guideOpen) return;
  const previous = data;
  const next = await api("status");
  if (!force && previous !== data) return;
  data = next;
  if ($("#room"))
    await syncRoom().catch(() => {
      const room = $("#room");
      if (room && !room.dataset.busy) {
        const area = room.querySelector(".composeArea");
        if (area.querySelector("textarea")?.value) {
          area.querySelector("[role=alert]").textContent =
            "Chat unavailable. Copy your draft before reopening.";
          area.querySelector("button").disabled = true;
        } else area.innerHTML = "<p>Unable to load the latest chat. Reopen Chats.</p>";
      }
    });
  if (!page && data.onboarding && canGuide()) return wizard();
  if (!page) page = data.demo || data.paired ? "Overview" : "Setup";
  if (
    force ||
    previous?.locked !== data.locked ||
    previous?.alive !== data.alive ||
    (page === "Overview" && !$("dialog").open)
  )
    render();
  else {
    if (page === "Tasks") updateWork();
    if (page === "Chats" && !$("#search").value) replaceRows($("#results"), chatRows(data.chats));
    $("#connection").textContent = data.link;
    $("#connection").className = data.link === "connected" ? "online" : "";
  }
}
async function draftTask(id, options = {}) {
  let d;
  try {
    d = await api(options.reuse ? "reopenDraft" : "prepareDraft", id);
    if (options.head && (d.head !== options.head || String(d.updated) !== options.updated))
      throw Error("Project changed. Reopen Checks.");
    if (options.writer && (!d.writes || d.agents.length !== 2))
      throw Error("Enable proposals and both subscription workers for a team task.");
  } catch (err) {
    if ($("dialog").open) {
      const alert = document.createElement("p");
      alert.setAttribute("role", "alert");
      alert.textContent = err.message;
      $("#saveChecks [role=alert]")?.remove();
      $("#saveChecks")?.append(alert);
      alert.scrollIntoView({ block: "nearest" });
    } else toast(err.message);
    return;
  }
  const agentName = (a) => (a === "claude" ? "Claude Code" : "Codex");
  const prompt = d.prompt ?? options.prompt ?? "";
  const scope = d.scope ?? (options.writer ? "team" : "inspect");
  modal(`<h2>${escapeText(d.name)} · Task draft</h2>
    <small>${escapeText(d.branch)} · ${escapeText(d.head.slice(0, 8))}</small>
    ${d.previous && d.previous !== d.head ? `<p class="banner">The branch moved from ${escapeText(d.previous.slice(0, 8))} to ${escapeText(d.head.slice(0, 8))}. Review the new commit before sending.</p>` : ""}
    <p>${options.reuse ? "Review this new draft. Nothing has been sent." : "Send a draft to your paired Slack DM. You decide there whether to start."}</p>
    <form id="sendDraft">
    ${["request", "project", "updated", "head", "epoch", "recipient"].map((k) => `<input type="hidden" name="${k}" value="${escapeText(d[k])}">`).join("")}
    <label>Task<textarea name="prompt" maxlength="1000" required rows="4" placeholder="What should the agent do?">${escapeText(prompt)}</textarea></label>
    <div class="fields">
    <label>Subscription<select name="agent">${d.agents.map((a) => `<option value="${a.agent}" ${(d.agent ?? options.writer) === a.agent ? "selected" : ""}>${agentName(a.agent)}${a.limited ? " · At limit" : a.ready ? " · Verified" : " · Check login"}</option>`).join("")}</select></label>
    <label>Access<select name="scope"><option value="inspect">Read only</option>${d.writes ? `<option value="write" ${scope === "write" ? "selected" : ""}>Propose changes</option>${d.agents.length === 2 ? `<option value="team" ${scope === "team" ? "selected" : ""}>Changes + review</option>` : ""}` : ""}</select></label>
    </div>
    <button type="button" data-action="suggest">Suggest workflow</button><p id="suggestion" role="status"></p><small id="draftScope"></small>
    <div class="draftFooter"><small>Slack receives the project name, short commit ID, task, agent and access. Expires in 10 minutes.</small>
    <button class="primary">Send draft to Slack</button></div>
    </form>`);
  const editor = $("#sendDraft");
  const explain = () => {
    const name = editor.elements.agent.value;
    const scope = editor.elements.scope.value;
    $("#draftScope").textContent =
      scope === "team"
        ? `${agentName(name)} proposes changes. ${agentName(name === "codex" ? "claude" : "codex")} reviews the brief and filtered files after checks pass. Requires approval.`
        : scope === "write"
          ? "Changes require separate approval in Slack."
          : `Starting in Slack lets ${agentName(name)} inspect the committed files without editing them.${d.approval ? " Extra approval required." : ""}`;
    $("#draftScope").textContent +=
      ` Subscription only · ${d.tests ?? 0} test commands · ${d.browser ? (d.visual ? "desktop and mobile screenshots" : "Chromium screenshot") : "no browser check"}.`;
  };
  editor.onchange = explain;
  editor.elements.prompt.oninput = () => {
    $("#suggestion").textContent = "";
  };
  explain();
  editor.elements.prompt.focus();
}
async function queueDraft(form, fields) {
  const submit = form.querySelector("button");
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    const result = await api("sendDraft", fields);
    if (!form.isConnected || !$("dialog").open) return;
    modal(`<h2>Draft queued for Slack</h2><p>${result.remote ? "Use the exact confirmation in the DM while your Mac is online." : "Open the DM to start or dismiss your draft."} Nothing has started.</p>
      <small>Expires ${escapeText(when(result.expires))}</small>
      <div class="line">${act("Track draft", "trackDraft")}<a class="openDraft" href="${escapeText(result.url)}" target="_blank" rel="noopener noreferrer">Open Slack DM ${icon("External")}</a></div>`);
  } finally {
    submit.disabled = false;
  }
}
function checkEditor({ id, name, updated, branch, head, policy }) {
  const browser = policy.browser;
  const command = (value = "") =>
    `<label>Test command<textarea rows="2" name="tests" spellcheck="false" maxlength="2048" placeholder="node --test">${escapeText(value)}</textarea></label>`;
  const input = (key, title, placeholder = "", fallback = "") =>
    `<label>${title}<input name="${key}" value="${escapeText(browser?.[key] ?? fallback)}" placeholder="${escapeText(placeholder)}" autocomplete="off"></label>`;
  modal(`<h2>${escapeText(name)} · Checks</h2>
    <small>${escapeText(branch)} · ${escapeText(head.slice(0, 8))} · ${escapeText(policy.image)}</small>
    <p>Try these settings in offline Docker containers. Only committed files are included. No agent or API calls.</p>
    <form id="saveChecks">
    <input type="hidden" name="id" value="${escapeText(id)}">
    <input type="hidden" name="updated" value="${updated}">
    <input type="hidden" name="head" value="${escapeText(head)}">
    <fieldset>
      <div id="commands">${policy.tests.length ? policy.tests.map(command).join("") : command()}</div>
      <button id="addCommand" type="button" class="link" ${policy.tests.length >= 8 ? "hidden" : ""}>+ Add command</button>
      <details><summary>Browser verification <span id="probeLabel"></span></summary>
      ${input("server", "Start command", "python3 -m http.server 8000")}
      <div class="fields">${input("port", "Port", "8000") + input("path", "Page path", "", "/")}</div>
      ${input("click", "Click selector (optional)", "button") + input("expect", "Visible text", "Leave empty to skip browser checks")}
      <label class="consent"><input name="visual" type="checkbox" ${policy.visual ? "checked" : ""}>Check desktop and phone sizes</label>
      </details>
      <div class="line"><button value="try" class="primary">Run checks</button><button value="save">Save checks</button></div>
    </fieldset>
    <small>Running uses your draft. Saving applies it to future tasks.</small>
    <div role="status"></div>
    </form>`);
  const editor = $("#saveChecks");
  const add = $("#addCommand");
  add.onclick = () => {
    $("#commands").insertAdjacentHTML("beforeend", command());
    $("#commands label:last-child textarea").focus();
    add.hidden = $("#commands").children.length >= 8;
  };
  const updateProbe = () => {
    const value = editor.elements.namedItem("expect").value.trim();
    $("#probeLabel").textContent = value ? `· Find “${value}”` : "· Optional";
  };
  updateProbe();
  editor.oninput = () => {
    updateProbe();
    editor.querySelector("[role=status]").replaceChildren();
    editor.querySelector("[role=alert]")?.remove();
  };
}
function checkResult({ check, verdict, detail }) {
  const hint =
    verdict === "unverified"
      ? "No tests were detected. Check the command and file paths."
      : detail.startsWith("exit 127\n")
        ? "Check that the command is installed in the offline runner."
        : "";
  return `<details ${verdict === "passed" ? "" : "open"}><summary>${badge(verdict)} ${escapeText(check)}</summary>${hint ? `<p>${hint}</p>` : ""}${detail ? `<pre>${escapeText(detail)}</pre>` : ""}</details>`;
}
async function runChecks(editor, fields) {
  const controls = editor.querySelector("fieldset");
  const status = editor.querySelector("[role=status]");
  const dialog = editor.closest("dialog");
  const abort = new AbortController();
  const cancel = () => abort.abort();
  dialog.addEventListener("close", cancel, { once: true });
  controls.disabled = true;
  status.innerHTML =
    '<div class="line">Checking the committed files… <button type="button">Stop</button></div>';
  status.querySelector("button").onclick = cancel;
  status.scrollIntoView({ block: "nearest" });
  try {
    const { checks, passed, head, saved } = await api("tryChecks", fields, abort.signal);
    status.innerHTML = `<h3>${passed} of ${checks.length} passed · ${escapeText(head.slice(0, 8))}</h3>${checks.map(checkResult).join("")}`;
    if (saved) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "primary";
      button.textContent = "Draft task";
      status.append(button);
      button.onclick = () =>
        draftTask(fields.id, {
          head,
          updated: fields.updated,
          prompt:
            passed === checks.length
              ? "Review the project and suggest the highest-impact improvement. Explain how to test it."
              : "Investigate the project checks that did not pass. Explain the cause and suggest a fix.",
        });
    } else
      status.insertAdjacentHTML(
        "beforeend",
        "<p>These settings are unsaved. Save checks to use them in future tasks.</p>",
      );
  } catch (err) {
    status.textContent = abort.signal.aborted
      ? "Checks stopped. Your draft is unchanged."
      : err.message;
  } finally {
    controls.disabled = false;
    dialog.removeEventListener("close", cancel);
    if (dialog.open && editor.isConnected) status.scrollIntoView({ block: "nearest" });
  }
}
async function click(b) {
  const { action: a, id } = b.dataset;
  if (a === "idea" || a === "dismissIdea") {
    const n = data.suggestions.find((n) => n.id === id);
    if (a === "idea")
      return modal(
        `<h2>Review suggested note</h2><p>${escapeText(n.scope)} · No agent receives this until you explicitly share it.</p><form id="decideNote"><input type="hidden" name="id" value="${escapeText(id)}"><input type="hidden" name="choice" value="keep"><label>Note<textarea name="text" rows="5" maxlength="600" required>${escapeText(n.text)}</textarea></label><button>Save privately</button></form>`,
      );
    toast(await api("decideNote", { id, choice: "dismiss" }));
    return refresh();
  }
  if (a === "bindSource") {
    const c = data.connections.find((c) => c.provider === id);
    return modal(
      `<h2>${escapeText(c.provider)}</h2><p>${escapeText(c.permission)}. Reads go to the paired DM on request. Saving replaces the existing resource for this project.</p><form id="connectSource"><input type="hidden" name="provider" value="${escapeText(id)}"><label>Project<select name="project">${projectChoices()}</select></label>${field("resource", "Resource ID")}<button>Save read permission</button></form>`,
    );
  }
  if (a === "disconnectSource") {
    const [provider, project] = id.split(":");
    const c = data.connections
      .find((c) => c.provider === provider)
      .connections.find((x) => x.project === project);
    toast(await api(a, c));
    return refresh();
  }
  if (a === "support") {
    const report = await api("support");
    return modal(
      `<h2>Review support report</h2><p>This is a local snapshot. Login checks expire after an hour. No information has been sent.</p><pre id="supportReport">${escapeText(JSON.stringify(report, null, 2))}</pre><div class="line">${act("Save report", "saveSupport", "", "primary")}</div><small>Choose what to share. Never post logs, setup links or credentials. Report security concerns privately.</small>`,
    );
  }
  if (a === "saveSupport") {
    const link = document.createElement("a");
    const url = URL.createObjectURL(
      new Blob([$("#supportReport").textContent], { type: "application/json" }),
    );
    link.href = url;
    link.download = "relay-support.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return;
  }
  if (a === "doctor") return diagnostics();
  if (a === "wizard.open" || a === "wizard.build") {
    b.disabled = true;
    try {
      await api(a, id);
      return await diagnostics();
    } catch (e) {
      return modal(`<p>${escapeText(e.message)}</p>`);
    }
  }
  if (a === "scan") {
    const path =
      $("#project").elements.path.value.trim() ||
      (data.platform === "darwin" ? await api("chooseFolder") : "");
    if (!path) return toast("Enter the parent folder path first.");
    const found = await api("findProjects", path);
    return modal(
      `<h2>Choose a repository</h2><p>Search covers two levels. Review the selected folder before connecting it.</p>${found.map((p) => `<div class="row"><span class="grow">${escapeText(p.path)}</span>${act("Select", "selectRepo", p.path)}</div>`).join("") || "No repositories found."}`,
    );
  }
  if (a === "selectRepo") {
    $("dialog").close();
    $("#project").elements.path.value = id;
    $("#project").elements.namedItem("name").value = id.split("/").at(-1).slice(0, 60);
    return;
  }
  if (a === "suggest") {
    const editor = $("#sendDraft");
    if (!editor.reportValidity()) return;
    const fields = Object.fromEntries(new FormData(editor));
    try {
      const choice = await api("suggest", fields);
      if (!editor.isConnected || editor.elements.prompt.value !== fields.prompt) return;
      editor.elements.agent.value = choice.agent;
      editor.elements.scope.value = choice.scope;
      editor.onchange();
      $("#suggestion").textContent = choice.reason;
    } catch (e) {
      $("#suggestion").textContent = e.message;
    }
    return;
  }
  if (a === "chooseFolder") {
    const project = $("#project");
    b.disabled = true;
    try {
      const path = await api(a);
      if (path && project.isConnected) {
        project.elements.path.value = path;
        project.elements.namedItem("name").value ||= path.split("/").at(-1).slice(0, 60);
        project.elements.namedItem("name").focus();
      }
    } finally {
      b.disabled = false;
    }
    return;
  }
  if (a === "guide") return wizard();
  if (a === "tour") return location.assign("/tour/");
  if (a === "pickProject")
    return modal(
      `<h2>Choose a project</h2><p>Prepare a draft for your Slack DM.</p>${data.projects
        .filter((p) => !p.paused)
        .map((p) =>
          act(
            `<span class="grow"><b>${escapeText(p.name)}</b><small>${escapeText(p.branch)}</small></span>${badge(p.writes ? "Approval required" : "Read only")}`,
            "draftTask",
            p.id,
            "row",
          ),
        )
        .join("")}`,
    );
  if (a === "filterWork") return showWork(id);
  if (a === "workTab") {
    taskFilter = id;
    for (const tab of document.querySelectorAll(".viewTabs button"))
      tab.setAttribute("aria-pressed", String(tab === b));
    updateWork();
    return;
  }
  if (a === "nav") {
    $("dialog").close();
    $("#toast").hidden = true;
    if (id === "Tasks") return showWork("All");
    page = id;
    render();
    window.scrollTo(0, 0);
    return;
  }
  if (a === "trackDraft") {
    $("dialog").close();
    taskFilter = "All";
    taskProject = "";
    taskQuery = "";
    page = "Tasks";
    window.scrollTo(0, 0);
    return refresh();
  }
  if (a === "reopenDraft") return draftTask(id, { reuse: true });
  if (a === "draftTask") return draftTask(id);
  if (a === "checks") return checkEditor(await api("readChecks", id));
  if (a === "context") {
    const p = data.projects.find((x) => x.id === id);
    const notes = data.memories.filter((n) => n.scope === id);
    const open = data.tasks.filter(
      (t) => t.project === id && !["canceled", "accepted"].includes(t.state),
    );
    return modal(
      `<h2>${escapeText(p.name)}</h2><form id="projectInfo"><input type="hidden" name="id" value="${escapeText(id)}"><input type="hidden" name="updated" value="${p.updated}"><label>Also known as<input name="aliases" value="${escapeText(p.aliases.join(", "))}" placeholder="website, portfolio"></label><label>Goal shared with project agents<input name="goal" maxlength="300" value="${escapeText(p.goal)}"></label><label>Design standards shared with agents<input name="standards" maxlength="300" value="${escapeText(p.standards || "")}"></label><div class="fields"><label>Preferred worker<select name="agent"><option value="codex">Codex</option><option value="claude" ${p.agent === "claude" ? "selected" : ""}>Claude Code</option></select></label><label>Priority · higher first<input name="priority" type="number" min="0" max="99999" value="${p.priority}"></label></div><button class="primary">Save context</button></form><h3>Open work · ${open.length}</h3>${taskRows(open)}<h3>Saved notes · ${notes.length}</h3>${notes.map((n) => `<div class="memo"><small>${escapeText(n.destinations.join(", ") || "Private")}</small><p>${escapeText(n.text)}</p>${act("Edit", "editNote", n.id)}</div>`).join("")}`,
    );
  }
  if (a === "binding") {
    const p = data.projects.find((x) => x.id === id);
    const repo = p.github;
    return modal(`<h2>${escapeText(p.name)} · GitHub</h2><form id="binding"><input type="hidden" name="id" value="${escapeText(p.id)}">
      <label>Repository<input required name="name" value="${escapeText(repo?.name)}" placeholder="owner/repository"></label>
      <label class="consent"><input type=checkbox name="publish" ${repo?.publish ? "checked" : ""}>Allow confirmed issues and draft pull requests</label>
      <details><summary>Optional deployments</summary>
      <p>Use an environment with a GitHub deployment handler. Every deployment and rollback requires a separate confirmation and can incur charges. Leave empty to disable.</p>
      <label>Environment<input name="environment" value="${escapeText(repo?.environment)}" placeholder="staging"></label>
      <label>Trusted preview hostname<input name="host" value="${escapeText(repo?.previewHost)}" placeholder="preview.example.org"></label></details>
      <button class="primary">Save GitHub preferences</button></form>`);
  }
  if (a === "editNote") {
    const m = data.memories.find((x) => x.id === id);
    return modal(
      `<h2>Edit note</h2><form id="editNote"><input type="hidden" name="id" value="${escapeText(id)}"><input type="hidden" name="revision" value="${m.revision}"><label>${escapeText(m.scope)}<textarea required name="text" maxlength="600">${escapeText(m.text)}</textarea></label><p>Editing resets sharing. Earlier copies may persist.</p><button class="primary">Save privately</button></form>`,
    );
  }
  if (a === "visuals") {
    const t = data.tasks.find((x) => x.id === id);
    const shots = await api(a, { id, revision: t.revision });
    return modal(
      `<h2>Visual review · r${t.revision}</h2><p>Saved on this Mac</p>${shots
        .map(
          (x) =>
            `<h3>${escapeText(x.label)}</h3><div class="comparison">${["before", "after"]
              .filter((k) => x[k])
              .map(
                (k) =>
                  `<figure><figcaption>${k === "before" ? "Before" : "After"}</figcaption><img alt="${k}" src="data:image/png;base64,${x[k]}"></figure>`,
              )
              .join("")}</div>`,
        )
        .join("")}`,
    );
  }
  if (a === "note") {
    const m = data.memories.find((x) => x.id === id);
    const names =
      m.scope === "global"
        ? ["codex", "claude-code", "chatgpt", "claude", "chief"]
        : ["codex", "claude-code"];
    return modal(
      `<h2>Share this note</h2><p>${escapeText(m.text)}</p><form id="accessNote"><input type="hidden" name="noteId" value="${escapeText(id)}"><input type="hidden" name="revision" value="${m.revision}">${names.map((x) => `<label class="consent"><input type="checkbox" value="${x}" name="destinations" ${m.destinations.includes(x) ? "checked" : ""}>${x} · ${["codex", "claude-code"].includes(x) ? "subscription" : "paid chat API"}</label>`).join("")}<p>Applies to future requests. Earlier copies can persist. Saving makes no model call.</p><button class="primary">Save sharing</button></form>`,
    );
  }
  if (a === "detail") return taskResult(data.tasks.find((t) => t.id === id));
  if (["accept", "changes", "compare", "undo", "patch"].includes(a)) {
    const [key, updated] = id.split("|");
    if (a === "changes")
      return modal(
        `<h2>Request changes</h2><form id="resultAction"><input type="hidden" name="action" value="changes"><input type="hidden" name="key" value="${escapeText(key)}"><input type="hidden" name="updated" value="${escapeText(updated)}"><label>What should change?<textarea name="text" maxlength="1000" required></textarea></label><button class="primary">Request approval in Slack</button></form>`,
      );
    if (
      !["patch", "compare"].includes(a) &&
      !confirm(
        a === "accept"
          ? "Confirm you reviewed the request and results. Accept without merging or deploying?"
          : "Restore the previous version into a separate worktree? The current result stays intact.",
      )
    )
      return;
    try {
      const msg = await api("resultAction", { key, updated, action: a });
      if (msg.versions)
        return modal(
          `<h2>${a === "compare" ? "Compare versions" : "Review changes"}</h2><pre>${escapeText(msg.summary)}</pre>${msg.versions.map((v) => `<details open><summary>${escapeText(v.label)}</summary><pre>${escapeText(v.patch)}</pre>${v.truncated ? "<small>Long patch truncated. Inspect the local copy before accepting.</small>" : ""}</details>`).join("")}${act("Back to result", "detail", key.split(":")[0])}`,
        );
      modal(`<pre>${escapeText(msg)}</pre>`);
      await refresh();
    } catch (e) {
      modal(`<p role="alert">${escapeText(e.message)}</p>`);
    }
    return;
  }
  if (a === "history") return renderChat(await api("chatView", id));
  if (a === "newChat") return renderChat();
  if (a === "reloadChat") {
    const field = $("#sendChat textarea");
    const c = await api("chatView", id);
    if (!field.isConnected || !$("dialog").open) return;
    const draft = field.value;
    if (c.held || !data.chatAccess.providers.includes(c.provider)) {
      b.textContent = "Copy your draft and reopen to inspect the chat";
      return;
    }
    if (!chatReady() || data.locked || data.revoked || c.waiting) {
      b.textContent = "Still waiting · Check again";
      return;
    }
    renderChat(c);
    if ($("#sendChat textarea")) $("#sendChat textarea").value = draft;
    return;
  }
  if (a === "resolveChat") {
    const room = $("#room");
    if (
      !confirm(
        id === "retry"
          ? "Retry this exact message with the same subscription? An uncertain request may run twice."
          : "Skip this message? Any later queued messages can now run.",
      )
    )
      return;
    return sendChat(room, { id: room.dataset.id, action: id, provider: room.dataset.provider });
  }
  if (a === "briefing")
    return modal(`<h2>Daily briefing</h2><pre>${escapeText(data.briefing)}</pre>`);
  if (["start", "login"].includes(a)) $("dialog").close();
  const warn = {
    installMetadata:
      "Download the pinned Claude Agent SDK and dependencies from npm into this profile?",
    stopOutcome: "Stop this plan and cancel its outstanding work?",
    withdrawDraft: "Withdraw this draft? It can no longer start work. A copy may remain in Slack.",
    unschedule: "Stop future runs? Existing tasks are unaffected.",
    eraseNote: "Delete this note? Previous requests may retain copies.",
    access: "Change project access? Writes still require approval.",
    revoke: "Disable this profile permanently? You will need a new profile.",
    forget: "Delete this Relay chat copy? Provider and Slack history remain.",
    unlock: "Allow new work? Held tasks will wait for individual decisions.",
  };
  if (warn[a] && !confirm(warn[a])) return;
  if (a === "forget") $("dialog").close();
  b.disabled = true;
  try {
    const msg = await api(
      a === "access" ? "permissions" : a,
      a === "access" ? { id, writes: !data.projects.find((x) => x.id === id).writes } : id,
    );
    if (a === "login" || a === "pair" || a === "doctor") modal(`<pre>${escapeText(msg)}</pre>`);
    else toast(msg);
    await refresh();
  } finally {
    b.disabled = false;
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-action]");
  if (b) click(b).catch((e) => toast(e.message));
});
document.addEventListener("keydown", (e) => {
  if (
    e.target.matches("#sendChat textarea") &&
    e.key === "Enter" &&
    (e.metaKey || e.ctrlKey) &&
    !e.isComposing
  ) {
    e.preventDefault();
    if (!e.target.form.querySelector("button").disabled) e.target.form.requestSubmit();
  }
});
document.addEventListener("submit", async (e) => {
  const formId = e.target.getAttribute("id");
  if (!formId) return;
  e.preventDefault();
  const form = new FormData(e.target);
  if (formId === "sendChat") {
    const room = $("#room");
    const text = form.get("text").trim();
    if (!text) {
      room.querySelector("[role=alert]").textContent = "Write a message first.";
      return;
    }
    return sendChat(
      room,
      room.dataset.id
        ? { action: "reply", id: room.dataset.id, provider: room.dataset.provider, text }
        : { action: "new", title: form.get("title"), provider: form.get("provider"), text },
    );
  }
  if (formId === "compose") {
    if (!form.get("project") || !form.get("brief").trim())
      return toast("Choose a project and enter a task.");
    if (!data.demo && data.paired)
      return draftTask(form.get("project"), {
        prompt: form.get("brief"),
        writer: form.get("pair").split(" ")[0],
      });
    const writer = data.projects.find((p) => p.id === form.get("project"));
    return modal(
      `<h2>Review before sending</h2><p>${writer.writes ? "The reviewer will receive the request and filtered project snapshot." : "Enable write proposals for this project first."} Copy this command into your main DM.</p><pre>team ${escapeText(writer.id)} ${escapeText(form.get("pair"))} | ${escapeText(form.get("brief"))}</pre>`,
    );
  }
  if (formId === "accessNote") {
    try {
      const input = {
        id: form.get("noteId"),
        revision: Number(form.get("revision")),
        destinations: form.getAll("destinations"),
      };
      toast(await api("accessNote", input));
      $("dialog").close();
      await refresh();
    } catch (err) {
      toast(err.message);
    }
    return;
  }
  try {
    const fields = Object.fromEntries(form);
    if (formId === "timeline") {
      const rows = await api("timeline", fields);
      if (e.target.isConnected)
        $("#eventsFound").innerHTML =
          rows
            .map(
              (r) =>
                `<div class="memo"><small>${when(r.at)} · ${escapeText(r.project)}</small><h3>${escapeText(r.title)}</h3><p>${escapeText(r.body)}</p>${r.task ? act("Open result", "detail", r.task) : ""}</div>`,
            )
            .join("") || "<p>No matching events.</p>";
      return;
    }
    if (formId === "sendDraft") return await queueDraft(e.target, fields);
    if (formId === "saveChecks") {
      if (e.target.querySelector("fieldset").disabled) return;
      fields.tests = form.getAll("tests");
      fields.visual = form.has("visual");
      e.target.querySelector("[role=alert]")?.remove();
      if (e.submitter?.value !== "save") return runChecks(e.target, fields);
    }
    if (["project", "clone"].includes(formId)) {
      const submit = e.submitter;
      if (submit) submit.disabled = true;
      try {
        const source = formId === "clone" ? await api("clone", fields.repo.trim()) : fields;
        const d = await api("discover", source);
        const input = (k, title) =>
          `<label>${title}<input name="${k}" value="${escapeText(d[k])}"></label>`;
        return modal(`<h2>${escapeText(d.name)}</h2><p>${escapeText(d.framework)} · ${escapeText(d.branch)} · ${escapeText(d.head.slice(0, 8))}</p><small>${escapeText(d.layout.join(" · "))}</small>
        <form id="enroll">${["head", "branch", "name", "path"].map((k) => `<input type="hidden" name="${k}" value="${escapeText(d[k])}">`).join("")}
        <p>Review the commands before saving. After adding the project, choose Checks to try them in Docker.</p>
        ${d.dependencies ? "<p>Dependencies and toolchains must be available in the offline runner. Nothing will be installed automatically.</p>" : ""}
        ${input("tests", "Test command")}
        <details ${d.server ? "open" : ""}><summary>Browser verification</summary>
        ${input("server", "Start command") + input("port", "Port") + field("click", "Optional click selector", "button") + field("expect", "Visible text", "Leave empty to skip browser checks")}
        <label class="consent"><input name="visual" type="checkbox" checked>Compare desktop and phone, record when FFmpeg is available</label></details>
        ${d.repo ? `<label class="consent"><input name="github" type="checkbox" value="${escapeText(d.repo)}">Link ${escapeText(d.repo)} for read-only GitHub queries</label>` : ""}
        <button class="primary">Add read-only</button></form>`);
      } finally {
        if (submit) submit.disabled = false;
      }
    }
    if (formId === "settings") {
      const { selected, ...values } = fields;
      toast(await api("settings", { selected, values }));
    } else {
      toast(await api(formId, fields));
      if (e.target.closest("dialog")) $("dialog").close();
    }
    await refresh();
  } catch (err) {
    if (e.target.closest("dialog")) {
      let error = e.target.querySelector("[role=alert]");
      if (!error) {
        error = document.createElement("p");
        error.setAttribute("role", "alert");
        e.target.append(error);
      }
      error.textContent = err.message;
    } else toast(err.message);
  }
});
document.addEventListener("input", async (e) => {
  const value = e.target.value;
  if (e.target.id === "workQuery" || e.target.id === "workProject") {
    taskQuery = $("#workQuery").value;
    taskProject = $("#workProject").value;
    updateWork();
    return;
  }
  if (e.target.id === "search") {
    try {
      const rows = await api("search", value);
      if ($("#search")?.value === value) $("#results").innerHTML = chatRows(rows);
    } catch (err) {
      toast(err.message);
    }
  }
  if (e.target.id === "filter")
    for (const row of document.querySelectorAll(".log"))
      row.hidden = !row.textContent.toLowerCase().includes(value.toLowerCase());
});
const disconnected = (e) => {
  $("#connection").textContent = "Offline";
  $("#connection").className = "";
  toast(e.message);
};
refresh().catch(disconnected);
setInterval(() => {
  if (!document.hidden) refresh(false).catch(disconnected);
}, 5000);
