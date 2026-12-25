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
  Overview: "M3 3h7v8H3zM14 3h7v5h-7zM3 15h7v6H3zM14 12h7v9h-7z",
  Tasks: "M9 5h12M9 12h12M9 19h12M2 5l1 1 2-2M2 12l1 1 2-2M2 19l1 1 2-2",
  Chats: "M5 4h14q2 0 2 2v10q0 2-2 2H9l-6 4V6q0-2 2-2ZM8 9h8M8 13h5",
  Projects: "M2 7V4h7l3 3h10v13H2ZM2 10h20",
  Activity: "M1 12h5l4-9 4 18 4-9h5",
  Setup: "M3 7h5m4 0h9M3 17h10m4 0h4M8 4h4v6H8zM13 14h4v6h-4z",
  Safety: "M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM8 12l3 3 5-6",
  Cost: "M3 6h18v14H3zM3 6l14-4v4M21 11h-6v4h6",
  Code: "m7 6-6 6 6 6m10-12 6 6-6 6M14 3 10 21",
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
async function api(action, input) {
  const r = await fetch("/control", {
    method: "POST",
    headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
    body: JSON.stringify({ action, input }),
  });
  if (r.status === 403) throw Error("Open the private dashboard link printed by Relay.");
  const result = await r.json();
  if (!r.ok) throw Error(result);
  return result;
}
function modal(body) {
  $("#details").innerHTML = body;
  $("dialog").showModal();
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
const chatRows = (rows) =>
  rows
    .map((c) =>
      act(
        `<span class="grow"><b>${escapeText(c.title)}</b><small>${escapeText(c.excerpt)}</small></span>${badge(c.provider)} <code>${escapeText(c.id)}</code>`,
        "history",
        c.id,
        "row",
      ),
    )
    .join("") || "<p>No matches.</p>";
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
      "3. Set optional API access",
      `<p>Subscription chats use Codex and Claude Code. Paid chats require separate keys and explicit selection.</p><details><summary>Billing and retention</summary><div class="fields"><label>Paid chats<select name="RELAY_CHAT_APIS"><option value="">Keep current setting</option><option value="off">Off</option><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="openai,anthropic">Both</option></select></label>${field("RELAY_MODEL", "Chief model ID")}${field("RELAY_CHATGPT_MODEL", "OpenAI chat model ID")}${field("RELAY_OPENAI_API_KEY", "Chief key", "", "password")}${field("RELAY_CHATGPT_API_KEY", "OpenAI chat key", "", "password")}${field("RELAY_CLAUDE_CHAT_API_KEY", "Claude chat key", "", "password")}${field("RELAY_CLAUDE_CHAT_MODEL", "Claude model ID")}${field("RELAY_RATES", "USD per million tokens · input, output", '{"model-id":[1,2]}')}${field("RELAY_DAILY_USD", "Estimated API budget (USD/day)", "Set RELAY_RATES first")}${field("RELAY_RETENTION_DAYS", "Chat retention (days)", "0 keeps history")}</div></details><div class="line"><button class="primary">Save settings</button></div><small>${escapeText(data.home)} · stop Relay before saving</small>`,
    ) +
    "</form>" +
    box(
      "4. Sign in with your subscriptions",
      `<div class="line">${act("Log in to Codex", "login", "codex")}${act("Log in to Claude Code", "login", "claude")}${act("Check logins", "doctor")}</div><p>Use the official login window. Never paste login tokens into Slack.</p>`,
    ) +
    box(
      "5. Start and verify",
      `<div class="line">${act(data.alive ? "Stop listener" : "Start listener", data.alive ? "stop" : "start", "", "primary")}${!cloud && !data.paired ? act("Generate pairing code", "pair") : ""}</div><p>After pairing, DM <b>new Codex First | Say hello</b> to test the subscription connection. This consumes allowance.</p>`,
    )
  );
}
function render() {
  const d = data;
  $("nav").innerHTML = ["Overview", "Tasks", "Chats", "Projects", "Activity", "Safety", "Setup"]
    .map((k) => act(icon(k) + k, "nav", k, page === k ? "active" : ""))
    .join("");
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
  const pending = d.tasks.filter((t) =>
    ["input", "review", "approval", "failed", "recovery", "capacity"].includes(t.state),
  );
  const live = d.tasks.filter((t) => ["running", "queued", "stopping"].includes(t.state));
  const stats = [
    ["Tasks", "Needs you", pending.length],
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
  const title = heading(
    "Overview",
    d.demo
      ? "Explore a simulated workspace. No messages or model calls leave this device."
      : d.paired
        ? "Your projects, conversations and pending decisions."
        : "Connect Slack and pair your workspace in Setup.",
  );
  const top = d.locked
    ? '<div class="banner">Dispatch locked · review interrupted work before resuming.</div>'
    : "";
  const pages = {
    Overview: () =>
      `${title}<div class="stats">${stats.map(([k, label, n], i) => act(`${icon(k) + label}<strong>${n}</strong>`, "nav", i === 3 ? "Safety" : "Tasks", "card")).join("")}</div><div class="columns"><div>${box("Needs your attention", taskRows(pending.slice(0, 4)), "Tasks")}${box("In progress", taskRows(live.slice(0, 4)))}</div><div>${providerList()}<article class="note"><h2>Daily briefing</h2><p>Review decisions, failed checks and quiet projects in one place.</p>${act("Read briefing →", "briefing", "", "primary")}</article></div></div>`,
    Tasks: () =>
      heading(
        "Tasks",
        "Open a task to inspect its evidence. Decisions remain bound to their Slack revision.",
      ) +
      box("Project work", taskRows(d.tasks)) +
      box(
        "Chat queue",
        d.turns
          .map((t) => `<div class="row">${escapeText(t.id)}${badge(t.state)}</div>`)
          .join("") || "No pending messages.",
      ),
    Chats: () =>
      `${heading("Chats", "Search titles and saved messages in this profile.")}<input id="search" type="search" aria-label="Search chats" placeholder="Search conversations…"><article id="results">${chatRows(d.chats)}</article>`,
    Projects: () =>
      `${heading("Projects", "Each write still needs approval. Only register repositories you trust.") + box("Access", d.projects.map((p) => `<div class="row"><span class="grow"><b>${escapeText(p.name)}</b><small>${escapeText(p.branch)}</small></span>${badge(p.writes ? "Approval required" : "Read only")}${act(p.writes ? "Make read-only" : "Allow proposals", "access", p.id)}</div>`).join("") || "No repositories connected.")}<form id="project">${box("Add a Git repository", `${field("name", "Project name") + field("path", "Absolute path to local checkout")}<button class="primary">Add read-only</button>`)}</form>`,
    Activity: () =>
      `${heading("Activity", "Most recent local events. Sensitive payloads are omitted.")}<input id="filter" placeholder="Filter by event or task ID" aria-label="Filter activity"><article>${d.events.map((e) => `<div class="row log"><time>${when(e.at)}</time><b class="grow">${escapeText(e.kind)}</b><span class="mini">${escapeText(e.subject)}</span></div>`).join("")}</article>`,
    Safety: () =>
      heading(
        "Safety and usage",
        "An emergency stop holds dispatch until you explicitly unlock it.",
      ) +
      box("Usage", `<pre>${escapeText(d.usage)}</pre>`) +
      box(
        "Connection",
        `<p>${escapeText(d.link)} · ${d.contact ? when(d.contact) : "No contact recorded"} · ${d.unknown} uncertain deliveries</p>${act("Revoke this profile", "revoke", "", "danger")}`,
      ),
    Setup: setup,
  };
  $("#content").innerHTML = top + pages[page]();
}
async function refresh(force = true) {
  const previous = data;
  data = await api("status");
  if (!page) page = data.demo || data.paired ? "Overview" : "Setup";
  if (
    force ||
    previous?.locked !== data.locked ||
    previous?.alive !== data.alive ||
    page === "Overview" ||
    page === "Tasks"
  )
    render();
  else {
    $("#connection").textContent = data.link;
    $("#connection").className = data.link === "connected" ? "online" : "";
  }
}
async function click(b) {
  const { action: a, id } = b.dataset;
  if (a === "nav") {
    page = id;
    render();
    window.scrollTo(0, 0);
    return;
  }
  if (a === "detail") {
    const t = data.tasks.find((x) => x.id === id);
    return modal(
      `${heading(escapeText(t.label), `${escapeText(t.id)} · ${escapeText(t.state)}`)}<pre>${escapeText([t.detail, ...t.checks, t.approval ? `Approve in Slack only after review · approve ${t.approval}` : ""].filter(Boolean).join("\n") || "No evidence yet.")}</pre>`,
    );
  }
  if (a === "history") {
    const lines = await api(a, id);
    return modal(
      `<h2>${escapeText(id)}</h2>${lines.map((x) => `<b>${escapeText(x.role)}</b><pre>${escapeText(x.content)}</pre>`).join("")}${act("Delete Relay copy", "forget", id, "danger")}`,
    );
  }
  if (a === "briefing")
    return modal(`<h2>Daily briefing</h2><pre>${escapeText(data.briefing)}</pre>`);
  const warn = {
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
document.addEventListener("submit", async (e) => {
  if (!e.target.id) return;
  e.preventDefault();
  try {
    toast(await api(e.target.id, Object.fromEntries(new FormData(e.target))));
    await refresh();
  } catch (err) {
    toast(err.message);
  }
});
document.addEventListener("input", async (e) => {
  const value = e.target.value;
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
