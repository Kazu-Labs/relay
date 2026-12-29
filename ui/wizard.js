const paths = {
  tools: "M3 5h18v12H3zM8 21h8M12 17v4",
  login: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0",
  dm: "M4 4h16v13H9l-5 4zM8 9h8M8 12h5",
  task: "m8 6-6 6 6 6m8-12 6 6-6 6m-3-14-2 16",
  done: "m5 12 4 4L19 6",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3",
  claude: "M12 2v20M2 12h20M5 5l14 14M5 19 19 5M8 3l8 18M3 8l18 8M3 16l18-8M8 21l8-18",
  codex: "M4 5h16v14H4zM8 9l3 3-3 3m5 0h3",
};
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
const button = (label, name, cls = "") =>
  `<button type="button" class="${cls}" data-step="${name}">${label}</button>`;
const link = (text, url) =>
  `<a href="${url}" target="_blank" rel="noreferrer noopener">${text}</a>`;
const note = (body) => `<div class="w-note">${body}</div>`;
const row = (symbol, title, hint, action = "") =>
  `<div class="w-row"><div class="w-symbol ${symbol}">${icon(symbol)}</div><div><strong>${title}</strong><small>${hint}</small></div>${action}</div>`;
const ready = (label = "Ready") => `<span class="w-ok">${icon("done")}${label}</span>`;
const task =
  "team playground claude then codex | Fix only index.html so clicking Start changes the button label to Ready. Run node --test. Leave the tests and server unchanged.";
const stages = [
  ["tools", "This Mac"],
  ["login", "Subscriptions"],
  ["dm", "Slack connection"],
  ["task", "First task"],
];
export function guide(api, initial, esc, exit) {
  const root = document.querySelector("#wizard");
  let info = initial,
    tools = {},
    manifest = {},
    checks = {},
    step = info.paired ? 3 : info.slackSaved ? 2 : 0,
    busy = false,
    code = "",
    team = "",
    showTokens = !info.slackSaved,
    oauthUntil = 0,
    sent = "",
    waiting = 0,
    closed = false;
  const next = (label, name = "next") => button(label, name, "w-next");
  const body = root;
  document.body.classList.add("setup-open");
  root.hidden = false;
  const verified = (i) =>
    (!info.pilot || info.providers[i].approved) &&
    info.providers[i].method === "subscription" &&
    ["login verified", "capacity"].includes(info.providers[i].status);
  const connected = () => info.link === "connected";
  const slackUrl = () =>
    `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(manifest.json || "")}`;
  const title = (h, p) => `<h1>${h}</h1><p>${p}</p>`;
  const toolsView = () => {
    const both = tools.claude && tools.codex;
    const pinned = tools.claude === "2.1.358" && tools.codex === "0.180.0";
    return (
      title(
        "Welcome to Relay",
        "Send a Slack DM from anywhere. Let Claude Code make a change on your Mac and Codex check the result.",
      ) +
      `<div class="w-list">${row("tools", "Relay for Mac", "Includes Node.js and the local dashboard", ready())}${row("codex", "Codex", tools.codex ? `Version ${esc(tools.codex)}` : "Official OpenAI client", tools.codex ? ready("Found") : "")}${row("claude", "Claude Code", tools.claude ? `Version ${esc(tools.claude)}` : "Official Anthropic client", tools.claude ? ready("Found") : "")}</div>` +
      note(
        both
          ? "Your clients are available. Next, verify each subscription directly with its provider."
          : "Relay downloads a verified temporary copy of npm to install both official clients privately. Existing installations stay in place.",
      ) +
      footer(
        both
          ? (pinned ? "" : button("Install tested versions", "install", "w-text")) +
              next("Continue →", "verify")
          : next("Install clients", "install"),
      )
    );
  };
  const accounts = () =>
    title(
      "Connect your accounts",
      "Sign in through the official clients. Check that your plan allows local automated use before starting work.",
    ) +
    `<div class="w-list">${["codex", "claude"]
      .map((k, i) => {
        const allowed = !info.pilot || info.providers[i].approved;
        const state = verified(i)
          ? ready(info.providers[i].status === "capacity" ? "At limit" : "Verified")
          : button("Sign in", k);
        const review = info.pilot
          ? link(
              "Plan rules",
              i
                ? "https://code.claude.com/docs/en/legal-and-compliance"
                : "https://developers.openai.com/codex/auth/",
            )
          : "";
        return row(
          k,
          i ? "Claude Code" : "Codex",
          (i ? "Claude.ai Pro or Max" : "ChatGPT Plus or Pro") + (review ? ` · ${review}` : ""),
          allowed ? state : button("Review", `review-${k}`),
        );
      })
      .join("")}</div>` +
    (info.pilot
      ? ["codex", "claude"]
          .map((k, i) =>
            info.providers[i].approved
              ? button(i ? "Disable Claude Code" : "Disable Codex", `disable-${k}`, "w-text")
              : "",
          )
          .join("")
      : "") +
    note(
      "A verified login confirms the account type only. Turn off extra usage, fast mode and automatic credit purchases. Check provider billing after the first turn.",
    ) +
    footer(
      verified(0) || verified(1)
        ? next(verified(0) && verified(1) ? "Connect Slack →" : "Continue with one agent →")
        : button("Check logins", "verify", "w-next"),
    );
  function slack() {
    if (showTokens && !info.alive && !info.paired)
      return (
        title(
          "Connect Slack",
          "Create one private Slack app for this Mac. You’ll need permission to install it in your workspace.",
        ) +
        (info.oauthReady ? button("Connect with Slack", "oauth", "w-next") : "") +
        `<ol><li>${link("Create the Relay app in Slack", slackUrl())}, choose a workspace and review the permissions. If Slack asks for a manifest, ${button("copy the YAML", "manifest", "w-text")} and paste it.</li>
  <li>In <b>Basic Information → App-Level Tokens</b>, generate a token with <code>connections:write</code>.</li>
  <li>In <b>OAuth &amp; Permissions</b>, install to your workspace and copy the Bot User OAuth Token.</li></ol>
  <div class="w-fields"><label>App token<input id="w-app" type="password" autocomplete="off" placeholder="xapp-…" maxlength="500"></label><label>Bot token<input id="w-bot" type="password" autocomplete="off" placeholder="xoxb-…" maxlength="500"></label></div><small>Use the same app for both. Saved in a private file on this Mac.</small>` +
        footer(next("Verify and save", "save")) +
        (info.oauthReady
          ? ""
          : `<details><summary>Use Slack OAuth instead of a bot token</summary><p>Enter the app token above. Register your own HTTPS callback in Slack.</p><div class="w-fields"><label>Client ID<input id="w-client" autocomplete="off"></label><label>Client secret<input id="w-secret" type="password" autocomplete="off"></label></div><label>Redirect URL<input id="w-redirect" type="url" placeholder="https://…/slack/oauth/return"></label>${button("Connect with Slack", "oauth")}</details>`)
      );
    if (!connected())
      return (
        title(
          "Start the listener",
          "Relay uses Slack Socket Mode. You don’t need a public server.",
        ) +
        row(
          "dm",
          esc(team || "Slack workspace"),
          info.alive ? "Connecting to Slack…" : "Tokens saved",
          info.alive ? button("Stop", "stop") : info.paired ? "" : button("Edit tokens", "edit"),
        ) +
        note(
          info.selected === "awake"
            ? "Keep this Mac online with the lid open. Relay prevents idle sleep while the listener runs. Stop it from Setup at any time."
            : "This Mac will follow its normal sleep settings. Slack may miss messages while it sleeps.",
        ) +
        footer(info.alive ? button("Check connection", "refresh") : next("Start listener", "start"))
      );
    return (
      title(
        "Pair your private DM",
        "Open Slack → Apps → Relay → Messages. Only the first DM with the correct code will control this workspace.",
      ) +
      row("dm", esc(team || "Slack workspace"), "Socket Mode", ready("Connected")) +
      (info.paired
        ? note(
            "Open Relay → Home in Slack, or send home in Messages. Opening your workspace uses no model allowance.",
          )
        : code
          ? `<div class="w-code"><code>${esc(code)}</code>${button("Copy code", "copy")}</div><p>Send the code alone within 10 minutes. Waiting for your DM…</p>${button("Get a new code", "pair", "w-text")}`
          : note(
              "Keep your pairing code private. The code can be used once and expires in ten minutes.",
            )) +
      (!info.paired ? button("Stop to change tokens", "stop", "w-text") : "") +
      footer(
        info.paired
          ? next("Continue →")
          : code
            ? button("Check pairing", "refresh")
            : next("Generate code", "pair"),
      )
    );
  }
  function sandbox() {
    if (!info.paired || !connected()) return slack();
    const available = [0, 1].filter((i) => verified(i) && info.providers[i].status !== "capacity");
    const single = available.length < 2;
    const draft = info.drafts?.find(
      (d) => d.id === sent || (!sent && d.project === "playground" && d.open),
    );
    if (sent || draft) {
      const t = info.tasks?.find((t) => t.id === draft?.task);
      return (
        title("Follow your first task", esc(t?.state || draft?.state || "Checking delivery")) +
        note(
          t?.state === "review"
            ? "Check the result and screenshots in your dashboard. Nothing merges automatically."
            : t?.state === "approval"
              ? "Review the plan in Slack and approve only if it looks right."
              : draft?.open
                ? "Open your Slack DM and request approval. If delivery is uncertain, check Slack before retrying."
                : "Open your dashboard for task details and next steps.",
        ) +
        row("dm", "Delivery", draft?.state ? esc(draft.state) : "Waiting for confirmation") +
        (t
          ? row("task", esc(t.agent === "claude" ? "Claude Code" : "Codex"), esc(t.state)) +
            row(
              "tools",
              "Checks",
              esc(t.checks?.slice(0, 3).join(" · ") || "No automated results yet"),
            ) +
            (t.reviewer
              ? row(
                  "login",
                  "Independent review",
                  t.reviewReport ? "Report received" : "Waiting for the reviewer",
                )
              : "")
          : "") +
        footer((draft ? link("Open Slack", esc(draft.url)) : "") + next("Finish setup", "finish"))
      );
    }
    if (info.practice && checks.runner && checks.git && available.length)
      return (
        title(
          single ? "Your first task" : "Your first team task",
          "Send the draft to Slack, then review and approve it there. Uses your subscription.",
        ) +
        `<div class="w-command">${esc(task.split(" | ")[1])}</div>` +
        row(
          available.includes(1) ? "claude" : "codex",
          available.includes(1) ? "Claude Code" : "Codex",
          "Fixes the button in an isolated copy",
        ) +
        (single ? "" : row("codex", "Codex", "Reviews after Node and Chromium pass")) +
        note("Review the results before accepting. Nothing merges automatically.") +
        button("Send draft to Slack", "sendPractice", "w-next") +
        footer((single ? "" : button("Copy task", "task")) + next("Finish setup", "finish"))
      );
    if (!available.length)
      return (
        title(
          "Your Slack DM is ready",
          "Verify a subscription with available capacity to start practice.",
        ) + footer(button("Check subscriptions", "verify") + next("Finish setup", "finish"))
      );
    return (
      title(
        "Try a coding task",
        single
          ? "Chat now or prepare your Mac for project work."
          : "Your DM is paired. You can start chatting now, or prepare a practice repository for a two-agent review.",
      ) +
      `<div class="w-list">${row("tools", "Git", "Apple Command Line Tools", checks.git ? ready() : button("Install Git", "git"))}${row("tools", "Docker Desktop", "Runs tests in isolated containers", checks.online ? ready() : checks.docker ? button("Open Docker", "docker") : link("Get Docker", "https://docs.docker.com/desktop/setup/install/mac-install/"))}${row("task", "Test runner", "Node tests and a Chromium browser", checks.runner ? ready() : checks.online ? button("Build runner", "build") : "")}</div>` +
      note(
        single
          ? "You can add a trusted repository after setup. Building the runner downloads Docker layers."
          : "Playground is a new Git project with a broken button. Edits require your approval. Building the runner downloads Docker layers and may take several minutes.",
      ) +
      footer(
        button("Finish with chat", "finish", "w-text") +
          (checks.git && checks.runner
            ? next("Create Playground", "practice")
            : next("Check again", "check")),
      )
    );
  }
  function footer(actions) {
    return `<div class="w-foot">${step > 0 ? button("Back", "back", "w-back") : ""}<div>${actions}</div></div>`;
  }
  function paint() {
    if (closed) return;
    if (step === 3 && (!info.paired || !connected())) step = 2;
    body.innerHTML = `<div class="w-panel"><div class="w-rail"><div class="w-brand"><img src="/mark.svg" width="36" alt="">Relay</div><div class="w-steps">${stages.map(([k, v], i) => `<div class="${step === i ? "current" : step > i ? "past" : ""}" ${step === i ? 'aria-current="step"' : ""}><span>${icon(step > i ? "done" : k)}</span>${v}</div>`).join("")}</div>
   <div class="w-orbit"><i></i><i></i><i></i></div>
   <div class="w-private">${icon("lock")}Personal workspace</div></div>
   <div class="w-main"><div class="w-top"><span>STEP 0${step + 1} / 04</span>${button("Dashboard", "leave", "w-text")}</div>
   <div class="w-view">${[toolsView, accounts, slack, sandbox][step]()}</div><div class="w-status" role="status"></div></div></div>`;
  }
  function status(text, error = false) {
    const target = root.querySelector(".w-status");
    if (target) {
      target.textContent = text;
      target.classList.toggle("error", error);
    }
  }
  async function act(a) {
    if (busy || closed) return;
    if (a === "leave" || a === "finish") {
      if (a === "finish") await api("wizard.finish");
      closed = true;
      clearInterval(timer);
      root.hidden = true;
      root.innerHTML = "";
      root.onclick = null;
      document.body.classList.remove("setup-open");
      return exit();
    }
    const pending = {
      init: "Checking this Mac…",
      install: "Downloading and verifying both clients. This may take a few minutes…",
      codex: "Finish ChatGPT sign-in in your browser…",
      claude: "Finish Claude.ai sign-in in your browser…",
      save: "Verifying both tokens with Slack…",
      verify: "Checking your subscriptions…",
      build: "Building the test runner. Keep this tab open…",
      start: "Starting the Slack listener…",
      practice: "Creating the practice project…",
    };
    busy = true;
    root.setAttribute("aria-busy", "true");
    if (a !== "oauthCheck" && a !== "track") status(pending[a] || "Checking…");
    try {
      if (a === "manifest" || a === "copy" || a === "task") {
        const value = a === "manifest" ? manifest.yaml : a === "task" ? task : code;
        try {
          await navigator.clipboard.writeText(value);
          status("Copied to clipboard.");
        } catch {
          const text = document.createElement("textarea");
          text.value = value;
          text.readOnly = true;
          root.querySelector(".w-view").prepend(text);
          text.select();
          status("Press ⌘C to copy the selected text.");
        }
        return;
      }
      if (a === "init") manifest = await api("wizard.manifest");
      if (a === "init" || (a === "back" && step === 1)) tools = await api("wizard.tools");
      if (a === "back") step--;
      if (a === "next") step++;
      if (a === "edit") showTokens = !info.paired;
      if (a === "install" || a === "verify") {
        if (a === "install") tools = await api("wizard.install");
        step = 1;
        paint();
        status(pending.verify);
        await api("doctor");
      }
      if (/^(review|disable)-(codex|claude)$/.test(a)) {
        const agent = a.split("-")[1];
        const approved = a.startsWith("review");
        const name = agent === "claude" ? "Claude Code in print mode" : "Codex App Server";
        if (
          approved &&
          !window.confirm(
            `Enable ${name} for Slack requests from this Mac? Confirm your plan permits this automation and you have reviewed overage settings. A subscription login alone does not establish permission or prevent charges.`,
          )
        ) {
          status("Provider left off.");
          return;
        }
        await api("pilotProvider", { agent, approved });
        if (approved) await api("doctor");
      }
      if (a === "codex" || a === "claude") await api("login", a);
      if (a === "oauth") {
        const tab = window.open("about:blank", "_blank");
        if (tab) tab.opener = null;
        try {
          const fields = Object.fromEntries(
            ["client", "secret", "redirect", "app"].map((k) => [
              k,
              root.querySelector(`#w-${k}`)?.value.trim() || "",
            ]),
          );
          const url = await api("wizard.oauth", fields);
          oauthUntil = Date.now() + 600000;
          paint();
          if (tab) tab.location.replace(url);
          root.querySelector(".w-status").innerHTML = link(
            "Continue in Slack and return here",
            esc(url),
          );
        } catch (error) {
          tab?.close();
          throw error;
        }
        return;
      }
      if (a === "oauthCheck") {
        const latest = await api("status");
        if (!latest.slackSaved) return;
        oauthUntil = 0;
        showTokens = false;
      }
      if (a === "sendPractice" && !sent) {
        const d = await api("prepareDraft", "playground");
        const ready = (i) => verified(i) && info.providers[i].status !== "capacity";
        await api("sendDraft", {
          ...d,
          agent: ready(1) ? "claude" : "codex",
          scope: ready(0) && ready(1) ? "team" : "write",
          prompt: task.split(" | ")[1],
        });
        sent = d.request;
      }
      if (a === "save") {
        const values = {
          SLACK_APP_TOKEN: root.querySelector("#w-app").value.trim(),
          SLACK_BOT_TOKEN: root.querySelector("#w-bot").value.trim(),
        };
        if (
          !values.SLACK_APP_TOKEN.startsWith("xapp-") ||
          !values.SLACK_BOT_TOKEN.startsWith("xoxb-")
        )
          throw Error("Enter the app token and bot token in their matching fields.");
        team = await api("wizard.slack", values);
        showTokens = false;
      }
      if (a === "start" || a === "stop") {
        await api(a);
        waiting = a === "start" ? Date.now() : 0;
        code = "";
      }
      if (a === "pair") code = (await api("pair")).split(" · ").at(-1);
      if (a === "git" || a === "docker") await api("wizard.open", a);
      if (a === "build") checks = await api("wizard.build");
      if (a === "practice") await api("wizard.practice");
      info = await api("status");
      if (step === 3 && !["build", "track", "sendPractice"].includes(a))
        checks = await api("wizard.check");
      if (info.paired) code = "";
      paint();
      if (a === "verify" && (!verified(0) || !verified(1)))
        status("One login is enough to chat. Sign in to both for two-agent work.");
      if (waiting && connected()) waiting = 0;
      if (waiting && Date.now() - waiting > 25000 && !info.alive) {
        waiting = 0;
        status("Listener stopped. Verify both tokens and Socket Mode, then retry.", true);
      }
    } finally {
      busy = false;
      root.removeAttribute("aria-busy");
    }
  }
  const run = (a) => act(a).catch((e) => status(e.message, true));
  root.onclick = (e) => {
    const button = e.target.closest("[data-step]");
    if (button) run(button.dataset.step);
  };
  const timer = setInterval(() => {
    if (!document.hidden && step === 3 && sent) run("track");
    if (!document.hidden && step === 2 && oauthUntil > Date.now() && !info.slackSaved)
      run("oauthCheck");
    if (step === 2 && !document.hidden && (waiting || info.alive) && !info.paired) run("refresh");
  }, 2500);
  paint();
  run("init");
}
