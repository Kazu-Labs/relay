// This page is standalone. All example state, including chat, stays in this tab.
(() => {
  const $ = (s) => document.querySelector(s);
  const paths = {
    compose:
      "M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M17 4l3 3M10 17l-3 1 1-4L18 3q1-1 2 0l1 1q1 1 0 2L10 17z",
    back: "m15 6-6 6 6 6",
    bell: "M6 10a6 6 0 0 1 12 0c0 4 2 5 2 7H4c0-2 2-3 2-7m4 10q2 2 4 0",
    layers: "m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
    bubble: "M21 11.5a9 8.5 0 0 1-9 8.5q-2 0-4-.9L3 21l1.2-5.2A9 8.5 0 1 1 21 11.5Z",
    slackCode: "m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16",
    help: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9.2 9a2.9 2.9 0 1 1 5 2c-1 1-2.2 1.3-2.2 3M12 17h.01",
    reset: "M3 4v6h6M3 10a9 9 0 1 1 1 7",
    right: "m9 6 6 6-6 6",
    down: "m6 9 6 6 6-6",
    x: "m6 6 12 12M6 18 18 6",
    pulse: "M2 12h5l3-9 4 18 3-9h5",
    info: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v5m0-9v.2",
    shield: "m12 2 8 3v6c0 5-3 8-8 11-5-3-8-6-8-11V5zM8.5 11.5l2.5 2.5 4.5-5",
    add: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 7.5v9M7.5 12h9",
    send: "m21 3-7 18-4-7-7-4zM10 14 21 3",
    flask: "M9 3h6m-5 0v6l-6 10q-1 2 2 2h12q3 0 2-2L14 9V3M8 14h8",
    checks:
      "M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM3 8h18m-13 6 3 3 5-6",
    owner: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0",
    tick: "m5 12 4.5 4.5L19 7",
    edit: "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
    arrow: "M4 12h16m-6-6 6 6-6 6",
    bag: "M5 8h14l1 13H4zM9 10V6a3 3 0 0 1 6 0v4",
    moon: "M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z",
    sun: "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
    undo: "M4 5v6h6m-6 0a8 8 0 1 1 1 6",
    play: "M6 4v16l13-8z",
  };
  const marks = {
    // Provider marks from Simple Icons. The demo assets have no network dependencies.
    claude:
      "m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z",
    codex:
      "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z",
  };
  const icon = (name) =>
    `<svg viewBox="0 0 24 24" aria-hidden="true" fill="${name === "play" || marks[name] ? "currentColor" : "none"}" stroke="${marks[name] ? "none" : "currentColor"}" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75"><path d="${marks[name] || paths[name]}"/></svg>`;
  const relay = `<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#13624e"/><path d="M8 14.5h20L22 8.5m6 6-6 6M32 25.5H12l6 6m-6-6 6-6" stroke="white" stroke-width="3.1" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const face = `<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#f4d29e" d="M0 0h48v48H0z"/><path fill="#2d4652" d="M5 49c1-11 9-12 16-15h6c7 3 14 4 16 15"/><path fill="#c87b51" d="M19 28v9c2 5 9 5 11-1v-7z"/><path fill="#f1ae79" d="M14 16c0-10 20-9 20 0v7c0 6-4 11-9 11-6 0-11-6-11-12"/><path fill="#172d31" d="M14 26c-3-1-4-6-3-10-2-6 4-6 5-8 3-4 9-6 13-3 9-2 11 11 5 14-1-4-3-5-4-6-2 3-9 5-13 4l-1 8z"/><circle cx="14" cy="23" r="3" fill="#f1ae79"/><path d="M20 22h.1m9 0h.1" stroke-linecap="round" stroke-width="2.4" stroke="#212828"/><path d="M22 27q3 3 6 0" fill="none" stroke="#653929" stroke-width="1.3" stroke-linecap="round"/></svg>`;
  const slack = `<svg viewBox="0 0 24 24" aria-hidden="true">${["#36c5f0", "#2eb67d", "#ecb22e", "#e01e5a"].map((color, i) => `<g fill="${color}" transform="rotate(${i * 90} 12 12)"><rect x=".5" y="6.6" width="10.7" height="4.7" rx="2.35"/><path d="M11.2 5.3H8.85a2.35 2.35 0 1 1 2.35-2.35z"/></g>`).join("")}</svg>`;
  for (const node of document.querySelectorAll("[data-icon]")) {
    const k = node.dataset.icon;
    node.innerHTML = k === "relay" ? relay : k === "slack" ? slack : icon(k);
  }
  const button = (id, text, glyph, style = "border") =>
    `<button data-do="${id}" class="${style}">${glyph ? icon(glyph) : ""}${text}</button>`;
  const dialog = $("dialog");
  const agent = { claude: "Claude Code", codex: "Codex" };
  const samples = [
    {
      name: "Cart controls",
      icon: "bag",
      prompt:
        "Add quantity controls to the cart in Atlas. The total should update as I change the number of items.",
      build: "Build the quantity controls",
      project: "Atlas",
      review: "Check totals and quantity limits",
      test: "Update the subtotal",
      summary: "Try the cart. The total updates instantly and the quantity stops at one.",
      code: "const count = Math.max(1, quantity + delta);\nsubtotal = count * unitPrice;",
    },
    {
      name: "Reading mode",
      icon: "moon",
      prompt: "Add a dark mode to the Folio reader. Remember my choice when I reopen the article.",
      build: "Add a dark mode switch",
      project: "Folio",
      review: "Check that the theme is saved",
      test: "Switch between light and dark",
      summary: "Switch the theme, then reopen the article. Your choice now sticks.",
      code: "theme = dark ? 'night' : 'day';",
    },
  ];
  const ann = (text) => {
    $("#announcement").textContent = text;
  };
  const close = () => dialog.close();
  function modal(title, body) {
    $("#title").textContent = title;
    $("#content").innerHTML = body;
    if (!dialog.open) dialog.showModal();
  }
  function usage() {
    modal(
      "Subscription-first",
      `<p>The demo uses no accounts or model calls. In Relay, each agent uses its own verified subscription.</p>
 <div class="summary"><div>Claude Code<b>Claude subscription</b></div><div>Codex<b>ChatGPT subscription</b></div><div>Demo API cost<b>$0.00</b></div></div>
 <p>ChatGPT and Claude chats use separately billed APIs when enabled. If a coding subscription hits its limit, Relay holds the task. It won’t switch to paid API billing automatically. Provider overage settings are separate.</p>`,
    );
  }
  function jump(selector) {
    $(selector).scrollIntoView({
      block: "nearest",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }
  const common = {
    copy: async () => {
      const code = $(".prompt-command");
      try {
        await navigator.clipboard.writeText(code.textContent);
        if (dialog.open && code.isConnected) $("[data-do=copy]").textContent = "Copied";
      } catch {
        window.getSelection().selectAllChildren(code);
        $("[data-do=copy]").textContent = "Selected · copy to clipboard";
      }
    },
    close,
    usage,
    help,
    home: () => openView(inbox),
    new: newChat,
    restart,
    showActivity: () => jump(".work"),
  };
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) {
      const b = dialog.getBoundingClientRect();
      if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
        close();
    }
  });
  function createTask(view, sample) {
    let changes,
      issue,
      writer,
      reviewer,
      phase,
      revision,
      tab,
      timer,
      checks,
      progress,
      report,
      kind;
    const fixture = () => samples[sample];
    const reviewProblem = () => issue;
    const say = (who, html) => post(view, who, html);
    const scrollChat = () => scrollLog(view);
    function actions(body) {
      view.log.querySelector(".actions")?.remove();
      if (!body) return;
      const area = document.createElement("div");
      area.className = "actions";
      area.innerHTML = body;
      view.log.querySelector(".message:last-child .reply").append(area);
      scrollChat();
    }
    function choices() {
      if (phase === "plan")
        actions(
          button("approve", revision ? "Approve fix" : "Approve & run", "play", "primary") +
            (revision ? "" : button("edit", "Edit plan", "edit")),
        );
      if (phase === "running")
        actions(button("pause", "Pause") + button("skip", "Skip ahead", "arrow"));
      if (phase === "paused") actions(button("resume", "Resume", "play", "primary"));
      if (phase === "review")
        actions(
          (reviewProblem()
            ? button("fix", "Request fix", "undo", "primary")
            : button("accept", "Accept change", "tick", "primary")) +
            button("inspect", "View diff", "checks"),
        );
      if (phase === "done")
        actions(
          button("home", "Back to DM", "back", "primary") +
            button("command", "Slack command", "slackCode"),
        );
      if (phase === "failed") actions(button("restart", "Restart demo", "reset"));
    }
    function plan() {
      return revision
        ? `I’ll send the review back to <b>${agent[writer]}</b> to save your theme choice. The tests and independent review will run again.`
        : `I’ll have <b>${agent[writer]}</b> build this in an isolated copy, then <b>${agent[reviewer]}</b> will review the changes. You’ll get the final say.`;
    }
    function start() {
      clearTimeout(timer);
      issue = false;
      changes = null;
      writer = "claude";
      reviewer = "codex";
      progress = -1;
      phase = "plan";
      revision = 0;
      tab = "activity";
      checks = [];
      report = "";
      kind = "current";
      say("You", fixture().prompt);
      say("Relay", plan());
      choices();
      if (sample === 1) run();
    }
    function state() {
      if (phase === "done") return "Accepted";
      if (phase === "failed") return "Checks failed";
      if (phase === "paused") return "Paused";
      if (phase === "running") return ["Building", "Testing", "Reviewing"][progress];
      if (phase === "review") return reviewProblem() ? "Issue found" : "Ready for review";
      return "Awaiting approval";
    }
    function timeline() {
      const f = fixture();
      const rows = [
        [writer, agent[writer], revision ? "Remember the chosen theme" : f.build],
        [
          "checks",
          "Automated tests",
          checks.length
            ? `${checks.filter((c) => c.ok).length} of ${checks.length} checks passed`
            : "Run unit and browser checks",
        ],
        [reviewer, agent[reviewer], report || f.review],
        [
          "owner",
          "You",
          phase === "done" ? "Accepted · no merge or deploy" : "Review and accept the result",
        ],
      ];
      return `<ol class="timeline">${rows
        .map(([k, title, copy], i) => {
          const status =
            i < progress
              ? i === 2 && reviewProblem()
                ? "needs"
                : "checked"
              : i === progress && phase === "running"
                ? "running"
                : i === progress && phase === "review"
                  ? "needs"
                  : "pending";
          return `<li class="agent ${status}"><span class="node ${k}">${icon(k)}</span><div><b>${title}</b><small>${copy}</small></div><span class="indicator ${status}">${status === "checked" ? icon("tick") : status === "needs" ? icon("info") : ""}<span class="sr">${status}</span></span></li>`;
        })
        .join("")}</ol>`;
    }
    function paint() {
      if (view !== current) {
        if (current && !current.task) directory();
        return;
      }
      const label = state(),
        hasResult = progress >= 3 || phase === "failed";
      const tone =
        phase === "running"
          ? "active"
          : phase === "done" || (phase === "review" && !reviewProblem())
            ? "done"
            : "";
      const tabs = ["Preview", "Activity", "Checks"];
      const heading = hasResult
        ? `<div class="tabs">${tabs.map((t) => `<button data-do="${t.toLowerCase()}" aria-pressed="${tab === t.toLowerCase()}">${t}</button>`).join("")}</div>`
        : `<h2><span data-icon="pulse">${icon("pulse")}</span>${phase === "plan" ? "Task plan" : "Task activity"}</h2>`;
      $("#activity").innerHTML =
        `<div class="bar">${heading}<span class="status ${tone}">${label}</span></div>` +
        (tab === "activity" ? timeline() : tab === "checks" ? evidence() : preview());
      if (tab === "preview") {
        changes ??= renderExample();
        $("#sample").append(kind === "original" ? renderExample(true) : changes);
      }
      $("#shortStatus").textContent = phase === "review" ? "Try the preview" : label;
      ann(label);
    }
    function advance() {
      if (phase !== "running") return;
      if (progress === 1) {
        checks = exercise();
        if (checks.some((c) => !c.ok)) {
          phase = "failed";
          tab = "checks";
          actions("");
          say("Relay", "A browser check failed. Review is on hold.");
          update(view, "A browser check failed. Review is on hold.", "See checks");
          choices();
          paint();
          return;
        }
      }
      progress++;
      if (progress === 3) {
        phase = "review";
        tab = "preview";
        kind = "current";
        if (sample === 1) {
          const reader = renderExample();
          for (const button of reader.querySelectorAll("button")) button.click();
          issue = !reader.classList.contains("night");
        }
        report = reviewProblem() ? "Theme resets on reopen" : "No issues found";
        actions("");
        say(
          "Relay",
          reviewProblem()
            ? `<b>${agent[reviewer]}</b> caught a bug the checks missed. Dark mode resets when you reopen the article. Try it in the preview.`
            : `All ${checks.length} checks passed. <b>${agent[reviewer]}</b> found no issues. ${fixture().summary}`,
        );
        update(
          view,
          reviewProblem()
            ? "<b>Codex</b> caught a bug. Dark mode resets when you reopen an article."
            : `${agent[reviewer]} finished the review. All ${checks.length} checks passed.`,
          reviewProblem() ? "Review issue" : "Try change",
        );
        choices();
      } else {
        timer = setTimeout(advance, sample && !revision ? 2600 : [2100, 1600, 1900][progress]);
      }
      paint();
    }
    function run() {
      changes = null;
      issue = false;
      actions("");
      phase = "running";
      progress = -1;
      tab = "activity";
      checks = [];
      report = "";
      say("You", revision ? "Approved. Fix the theme setting." : "Approved. Go ahead.");
      say(
        "Relay",
        `<b>${agent[writer]}</b> is working in a separate copy of ${view.title}. I’ll share the checks and review here.`,
      );
      choices();
      advance();
    }
    const tote = `<svg viewBox="0 0 68 72" aria-hidden="true"><rect width="68" height="72" rx="9" fill="#efede4"/><path d="M25 30V19c0-15 18-15 18 0v11" fill="none" stroke="#bfa47a" stroke-width="4"/><path fill="#d1b891" d="M15 23h37l4 39H12z"/><path fill="#e4cda9" d="M15 23h37l-3 39H12z"/><path fill="#255749" d="m17 48 10-14 4 6 5-8 10 16z"/><path d="M16 26h35" stroke="#cbb894" stroke-dasharray="2 1"/></svg>`;
    const price = (n) => `$${(n * 32).toFixed(2)}`;
    // Both the visitor's preview and the browser assertions use these components.
    function renderExample(original = false) {
      const box = document.createElement("div");
      if (sample === 0) {
        box.className = "cart";
        box.innerHTML = `<div class="item">${tote}<div><b>Atlas tote</b><small>Natural canvas · $32</small></div>
  ${original ? "<span>Qty 1</span>" : '<div class="amount"><button aria-label="Decrease quantity">−</button><output>1</output><button aria-label="Increase quantity">+</button></div>'}</div>
  <div class="total">Subtotal <b>$32.00</b></div>`;
        if (original) return box;
        const [minus, plus] = box.querySelectorAll("button");
        let quantity = 1;
        function adjust(delta) {
          quantity = Math.max(1, quantity + delta);
          box.querySelector("output").value = quantity;
          box.querySelector(".total b").textContent = price(quantity);
          minus.disabled = quantity === 1;
        }
        minus.onclick = () => adjust(-1);
        plus.onclick = () => adjust(1);
        adjust(0);
      } else {
        let dark = false,
          saved = false;
        box.className = "reader";
        box.innerHTML = `<div class="row"><b>FOLIO JOURNAL</b>${original ? "" : '<button aria-label="Dark mode"></button>'}</div><h3>A quieter trail</h3><p>Walk past the last cabin and follow the creek into the pines.</p>${original ? "" : button("reopen", "Reopen article", "reset", "text")}`;
        if (original) return box;
        const toggle = box.querySelector("button");
        function theme(value) {
          dark = value;
          box.classList.toggle("night", dark);
          toggle.setAttribute("aria-pressed", String(dark));
          toggle.innerHTML = icon(dark ? "sun" : "moon");
        }
        toggle.onclick = () => {
          theme(!dark);
          if (revision) saved = dark;
        };
        box.querySelector("[data-do=reopen]").onclick = () => {
          theme(saved);
          ann(saved ? "Reopened in dark mode" : "Reopened in light mode");
          if (box.isConnected && !matchMedia("(prefers-reduced-motion: reduce)").matches)
            box.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 260 });
        };
        theme(false);
      }
      return box;
    }
    function exercise() {
      const box = renderExample(),
        results = [];
      const test = (name, ok) => results.push({ name, ok });
      const [first, second] = box.querySelectorAll("button");
      if (sample === 0) {
        test("Starts at one item", box.querySelector("output").value === "1");
        second.click();
        test("Two items cost $64", box.querySelector(".total b").textContent === "$64.00");
        first.click();
        test("Removing one restores $32", box.querySelector(".total b").textContent === "$32.00");
        first.click();
        test(
          "Quantity stays above zero",
          first.disabled && box.querySelector("output").value === "1",
        );
      } else {
        test("Opens in light mode", !box.classList.contains("night"));
        first.click();
        test("Switches to dark mode", box.classList.contains("night"));
        test("Exposes toggle state", first.getAttribute("aria-pressed") === "true");
        if (revision) {
          second.click();
          test("Remembers the reader’s choice", box.classList.contains("night"));
        }
      }
      return results;
    }
    function preview() {
      return `<div class="stage"><div class="preview-top"><b>${view.title} / ${sample ? "Reader" : "Cart"}</b><button data-do="compare">${kind === "current" ? "Show original" : "Show change"}</button></div>
 <div id="sample"></div><p class="hint">${kind === "original" ? "Original version. Switch back to test the change." : sample ? "Toggle the theme, then reopen the article." : "Try the + and − buttons to check the total."}</p></div>`;
    }
    function evidence() {
      return `<div class="stage"><b>In-browser checks</b><ul class="checks">${checks.map((c) => `<li>${icon(c.ok ? "tick" : "x")}${c.name}</li>`).join("")}</ul><p class="hint">These checks run on the example in your browser. The agent review is simulated.</p></div>`;
    }
    function diff() {
      const code =
        fixture().code + (sample && revision ? "\nsaved = dark;\nthemeOnReopen = saved;" : "");
      modal(
        "Example changes",
        `<p>${view.title} / ${sample ? "Reader" : "Cart"} · ${agent[writer]}</p><pre><span>− ${sample ? "theme = 'day';" : "subtotal = unitPrice;"}</span>\n${code
          .split("\n")
          .map((s) => `+ ${s}`)
          .join(
            "\n",
          )}</pre><p><b>${agent[reviewer]} review</b><br>${report}. ${reviewProblem() ? "Save the selection and add a regression check before accepting." : "All example checks passed. Nothing has been merged."}</p>`,
      );
    }
    function edit() {
      modal(
        "Edit plan",
        `<p>Choose who makes the change. The other agent reviews a separate, read-only copy.</p>` +
          ["claude", "codex"]
            .map(
              (k) =>
                `<button class="choice" data-do="writer-${k}"><span class="node ${k}">${icon(k)}</span><span><b>${agent[k]} builds</b><small>${agent[k === "claude" ? "codex" : "claude"]} reviews</small></span>${k === writer ? icon("tick") : ""}</button>`,
            )
            .join("") +
          '<p class="hint">Both plans use subscription mode. You approve before work begins.</p>',
      );
    }
    const prompts = [
      "What’s the status?",
      "Who can edit my code?",
      "How much does this cost?",
      "What happens if a check fails?",
      "Does accepting merge the change?",
    ];
    function ask(q) {
      say("You", q.trim());
      const answer = /cost|usage|api|spend|paid|limit|subscription|price/i.test(q)
        ? "This demo uses no tokens. In Relay, the coding agents use your subscriptions. At a usage limit, the task waits without switching to API billing."
        : /merge|deploy|ship|publish/i.test(q)
          ? "Acceptance records your decision. Your original branch stays unchanged until you apply the patch yourself."
          : /fail|test|checks?\b/i.test(q)
            ? "A failed check holds the handoff to the reviewer. You can inspect the failure and request another attempt."
            : /who|permission|safe|access|isolat|review|edit|write/i.test(q)
              ? `After approval, ${agent[writer]} can edit only the isolated project copy. ${agent[reviewer]} gets a read-only copy for review.`
              : /status|progress|state|where|what.*(doing|now|next|task)|how long/i.test(q)
                ? `${state()}. ${{ plan: "Check the plan and approve it when you’re ready.", running: "I’ll bring the results back here.", paused: "Resume to continue this example.", review: reviewProblem() ? "Ask for a fix before you accept." : "Try the result before you accept.", done: "No changes were merged." }[phase]}`
                : "This is a guided demo. Ask about status, permissions, tests or cost. Use the buttons to change the task.";
      actions("");
      say("Relay", answer);
      choices();
      $("#composer").reset();
    }
    const handlers = {
      questions: () => suggestions("Ask about this task", prompts),
      command: () =>
        modal(
          "Try this in Relay",
          `<p>Once you’ve connected Slack, use this command in your private Relay DM. Replace <b>${view.title.toLowerCase()}</b> with the ID of a registered project.</p><code class="prompt-command">team ${view.title.toLowerCase()} ${writer} then ${reviewer} | ${fixture().prompt}</code><p>In a real project, approving the request allows isolated edits and uses your subscription allowances. Configure tests and browser checks on your Mac first.</p>${button("copy", "Copy command", "slackCode", "primary")}`,
        ),
      approve: () => {
        if (phase === "plan") run();
      },
      edit: () => {
        if (phase === "plan") edit();
      },
      pause: () => {
        if (phase !== "running") return;
        clearTimeout(timer);
        phase = "paused";
        choices();
        paint();
      },
      resume: () => {
        if (phase !== "paused") return;
        phase = "running";
        choices();
        paint();
        timer = setTimeout(advance, 1200);
      },
      skip: () => {
        while (phase === "running") {
          clearTimeout(timer);
          advance();
        }
      },
      fix: () => {
        if (phase !== "review" || !reviewProblem()) return;
        issue = false;
        revision++;
        actions("");
        say("You", "Please fix the theme reset and add a check for it.");
        phase = "plan";
        tab = "activity";
        checks = [];
        report = "";
        progress = -1;
        say("Relay", plan());
        choices();
        paint();
      },
      accept: () => {
        if (phase !== "review" || reviewProblem()) return;
        phase = "done";
        progress = 4;
        actions("");
        say("You", "I accept this change.");
        say(
          "Relay",
          "<b>Change accepted.</b> Your patch is ready. Nothing has been merged or deployed.",
        );
        update(view, "Change accepted. Your patch is ready.", "See result");
        choices();
        paint();
      },
      inspect: diff,
      compare: () => {
        kind = kind === "current" ? "original" : "current";
        paint();
        $('[data-do="compare"]').focus({ preventScroll: true });
      },
    };
    function handle(key, action, id) {
      if (action === "writer" && phase === "plan") {
        writer = id;
        reviewer = id === "codex" ? "claude" : "codex";
        close();
        actions("");
        view.log.querySelector(".message:last-child .reply").innerHTML = plan();
        choices();
        paint();
      } else if (["preview", "activity", "checks"].includes(action)) {
        tab = action;
        kind = "current";
        paint();
        $(`[data-do="${action}"]`).focus({ preventScroll: true });
      } else handlers[key]?.();
    }
    view.task = { state, paint, handle, ask, stop: () => clearTimeout(timer) };
    start();
  }

  // Each thread owns its transcript and draft. Only the open thread is mounted.
  const providers = { ...agent, chatgpt: "ChatGPT", anthropic: "Claude" };
  const symbol = (k) => (k === "chatgpt" ? "codex" : k === "anthropic" ? "claude" : k);
  const escapeText = (text) =>
    text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const shorten = (text, n) => (text.length > n ? `${text.slice(0, n - 1).trim()}…` : text);
  const input = $("#question");
  let current, inbox, projects, chats, minute, options;
  function newView(id, title, provider) {
    const log = document.createElement("div");
    log.setAttribute("role", "log");
    log.setAttribute("aria-label", "Messages");
    log.tabIndex = 0;
    log.addEventListener("scroll", () => log.classList.toggle("scrolled", log.scrollTop > 12));
    return { id, title, provider, log, draft: "", unread: false };
  }
  function scrollLog(view) {
    if (view === current) view.log.scrollTop = view.log.scrollHeight;
  }
  function post(view, who, html, badge = "") {
    const mine = who === "You";
    const entry = document.createElement("article");
    const hour = Math.floor(minute / 60);
    const stamp = `${hour % 12 || 12}:${String(minute % 60).padStart(2, "0")} ${hour % 24 < 12 ? "AM" : "PM"}`;
    minute++;
    entry.className = "message";
    entry.innerHTML = `<div class="avatar">${mine ? face : relay}</div><div><div class="meta"><strong>${who}</strong>${mine ? "" : '<span class="app">APP</span>'}<time>${stamp}</time>${badge}</div><div class="reply"></div></div>`;
    if (mine) entry.querySelector(".reply").textContent = html;
    else entry.querySelector(".reply").innerHTML = html;
    view.log.append(entry);
    if (view.log.childElementCount > 60) view.log.firstElementChild.remove();
    scrollLog(view);
  }
  function link(view, text) {
    return `<button class="thread-link" data-do="open-${view.id}">${escapeText(text)} ${icon("arrow")}</button>`;
  }
  function showNotice() {
    const pending = projects.filter((p) => p.unread);
    const latest = pending.at(-1);
    $("#notice").innerHTML =
      current === inbox || !latest
        ? ""
        : `<button data-do="open-${latest.id}">${icon("bell")}<span><b>${latest.title}</b> · ${latest.task.state()}${pending.length > 1 ? " (+1)" : ""}</span>${icon("right")}</button>`;
  }
  function update(view, text, label) {
    const badge = `<span class="alert">${icon("bell")} ${view.title} update</span>`;
    post(inbox, "Relay", `${text} ${link(view, label)}`, badge);
    view.unread = current !== view && (current !== inbox || dialog.open);
    const log = current.log;
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 5;
    showNotice();
    if (atEnd) scrollLog(current);
  }
  const logos = [
    '<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="10" fill="#e6eefa"/><path d="m5 26 11-19 4 7-7 12zm11 0 6-10 6 10z" fill="#4266a7"/></svg>',
    '<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="10" fill="#fcecdf"/><path d="m7 9 10 3v16L7 24zm12 3 10-3v15l-10 4z" fill="#c76a38"/><path d="m19 11 6-6v4z" fill="#de905c"/></svg>',
  ];
  function directory() {
    const active = document.activeElement;
    const panel = $("#activity");
    const scroll = $(".recent")?.scrollTop || 0;
    const rows = projects
      .map((p, i) => {
        const status = p.task.state();
        const tone = ["Building", "Testing", "Reviewing"].includes(status)
          ? "active"
          : ["Accepted", "Ready for review"].includes(status)
            ? "done"
            : status === "Issue found"
              ? "failed"
              : "";
        return `<button class="project" data-do="open-${p.id}">${logos[i]}<span class="details"><b>${p.title}</b><small>${samples[i].name}</small></span><span class="status ${tone}">${status}</span>${icon("right")}</button>`;
      })
      .join("");
    const threads = chats
      .map(
        (c) =>
          `<button class="conversation" data-do="open-${c.id}" aria-current="${c === current}"><span class="emblem ${symbol(c.provider)}">${icon(symbol(c.provider))}</span><span class="topic">${escapeText(c.title)}</span><small>${providers[c.provider]}</small>${icon("right")}</button>`,
      )
      .join("");
    panel.innerHTML = `<div class="directory"><h2>${icon("layers")}Projects</h2>${rows}<h2>${icon("bubble")}Recent chats</h2><div class="recent">${threads}</div></div>`;
    $(".recent").scrollTop = scroll;
    if (active?.dataset.do?.startsWith("open-") && !active.isConnected)
      panel.querySelector(`[data-do="${active.dataset.do}"]`)?.focus({ preventScroll: true });
    $("#shortStatus").textContent = "Projects & recent chats";
  }
  function openView(view) {
    close();
    if (current) {
      current.draft = input.value;
      current.log.removeAttribute("id");
    }
    current = view;
    view.unread = false;
    if (view === inbox) for (const p of projects) p.unread = false;
    const name = view === inbox ? "Relay" : view.title;
    $("#location").innerHTML =
      view === inbox
        ? `<span data-icon="slack">${slack}</span>Slack${icon("right")}Relay`
        : `<button data-do="home" aria-label="Back to Relay DM">${icon("back")}${slack} DM</button><span class="thread-name">${escapeText(name)}</span>`;
    $("#location").title = name;
    $("#messages").replaceChildren(view.log);
    view.log.id = "chat";
    view.log.setAttribute("aria-label", view === inbox ? "Relay DM" : name);
    input.value = view.draft;
    input.placeholder =
      view === inbox
        ? "Message Relay…"
        : view.task
          ? `Ask about ${name}…`
          : `Reply to ${providers[view.provider]}…`;
    showNotice();
    if (view.task) view.task.paint();
    else {
      directory();
      $(".recent").scrollTop = 0;
      ann(view === inbox ? "Relay direct message" : `${name} with ${providers[view.provider]}`);
    }
    scrollLog(view);
    if (matchMedia("(max-width:800px)").matches && $(".thread").getBoundingClientRect().top < 0)
      $(".thread").scrollIntoView({ block: "start" });
  }
  function help() {
    modal(
      "One DM for all your work",
      `<ol class="how">
    <li><b>Review Atlas</b>Approve the cart update. Leave the thread while Claude Code builds and Codex reviews.</li>
    <li><b>Start or continue a chat</b>Choose New chat or open a recent one. Reply in the thread, then use DM to go back. Your history and drafts stay here.</li>
    <li><b>Watch for updates</b>Folio is already running. When Relay flags a bug, open the update, try the preview and request a fix.</li>
    </ol><p>Try typing <b>new Codex Beta | Plan a launch</b> in the DM. Come back with <b>continue Beta | What’s the first step?</b></p><p>Slack, agents and billing are simulated. The previews and checks run in this tab. Restarting or reloading clears your demo.</p>${button("close", "Got it", "tick", "primary")}`,
    );
  }
  function suggestions(title, prompts) {
    options = prompts;
    modal(
      title,
      prompts
        .map(
          (q, i) =>
            `<button class="example" data-do="ask-${i}">${escapeText(q)}${icon("arrow")}</button>`,
        )
        .join(""),
    );
  }
  function briefing() {
    return projects
      .map((p) => `<b>${p.title}</b> · ${p.task.state()} ${link(p, "Open thread")}`)
      .join("<br>");
  }
  function askInbox(text) {
    post(inbox, "You", text);
    const targets = projects.filter((p) => text.toLowerCase().includes(p.title.toLowerCase()));
    const [target] = targets;
    if (/^conversations$|recent chat|list chats/i.test(text))
      post(
        inbox,
        "Relay",
        `Your latest chats${chats
          .slice(0, 8)
          .map((c) => link(c, `${c.title} · ${providers[c.provider]}`))
          .join("")}`,
      );
    else if (/cost|usage|spend|spent|billing/i.test(text))
      post(
        inbox,
        "Relay",
        `The demo has spent $0.00. No model calls have been made. ${button("usage", "See how billing works", null, "thread-link")}`,
      );
    else if (targets.length === 1)
      post(
        inbox,
        "Relay",
        `<b>${target.title}</b> · ${target.task.state()}. ${link(target, "Open thread")}`,
      );
    else if (
      target ||
      /status|update|attention|project|brief|progress|catch me up|working/i.test(text)
    )
      post(inbox, "Relay", briefing());
    else
      post(
        inbox,
        "Relay",
        `Try a project briefing or start a conversation with an agent.<div class="actions">${button("brief", "Get briefing", "layers")}${button("new", "New chat", "compose")}</div>`,
      );
  }

  const starters = [
    [
      "Launch plan",
      "How should we roll out the beta?",
      "Invite ten customers first. Watch where they stop during setup, then widen access once they can finish without help.",
      "Send the first ten invites on Monday. Check setup completion on Tuesday and interview anyone who got stuck.",
    ],
    [
      "Pricing page",
      "What should we change on the pricing page?",
      "Put the monthly price next to each plan name and show one clear reason to upgrade.",
      "Try “Free for personal projects. Upgrade for shared workspaces.” Keep the price visible above each button.",
    ],
    [
      "Test strategy",
      "How should we test a login flow?",
      "Start with a successful sign-in. Then check a wrong password, a locked account and an expired session.",
      "Use a fresh browser profile for each case. Verify the redirect after sign-in and confirm a signed-out user can’t revisit private pages.",
    ],
    [
      "Release notes",
      "Draft release notes for the cart update.",
      "You can now change item quantities right in your cart and see the total update instantly.",
      "Adjust quantities and see your new total before checkout.",
    ],
  ];
  function newChat() {
    const choices = (keys) =>
      keys
        .map(
          (k) =>
            `<label><input type="radio" name="provider" value="${k}" ${k === "codex" ? "checked" : ""}><span class="${symbol(k)}">${icon(symbol(k))}${providers[k]}</span></label>`,
        )
        .join("");
    modal(
      "New chat",
      `<form id="newChat">
    <fieldset><legend>Use a subscription</legend><div class="providers">${choices(["codex", "claude"])}</div>
    <details><summary>Optional API chats</summary><p>ChatGPT and Claude require separate API billing in Relay. This demo is free.</p><div class="providers">${choices(["chatgpt", "anthropic"])}</div></details></fieldset>
    <label>Chat name <small>Optional</small><input name="title" maxlength="48" placeholder="e.g. Beta launch" autocomplete="off"></label>
    <label>First message<textarea name="prompt" maxlength="250" required placeholder="What would you like to ask?"></textarea></label>
    <div class="starters">${starters
      .slice(2)
      .map(([name], i) => `<button type="button" data-do="starter-${i + 2}">${name}</button>`)
      .join("")}</div>
    <button class="primary" type="submit">${icon("send")} Start chat</button>
    <p class="fine">Sample replies only. Your messages stay in this tab.</p></form>`,
    );
    const form = $("#newChat");
    const field = form.elements.prompt;
    form.oninput = () => field.setCustomValidity("");
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!field.value.trim()) {
        field.setCustomValidity("Enter a message or choose an example.");
        field.reportValidity();
        return;
      }
      createChat(
        form.elements.provider.value,
        form.elements.namedItem("title").value.trim(),
        field.value.trim(),
      );
    };
    form.querySelector("details").ontoggle = (e) => {
      if (!e.target.open && e.target.querySelector(":checked"))
        form.elements.provider.value = "codex";
    };
  }
  function createChat(provider, title, prompt, seed = false) {
    const topic =
      starters.find((s) => s[1] === prompt) ||
      (/launch|roll.?out|beta/i.test(prompt)
        ? starters[0]
        : /pric/i.test(prompt)
          ? starters[1]
          : /login|sign.in/i.test(prompt)
            ? starters[2]
            : /release notes|cart/i.test(prompt)
              ? starters[3]
              : null);
    const base = title || topic?.[0] || shorten(prompt.replace(/\s+/g, " "), 36);
    let name = base;
    for (let i = 2; chats.some((t) => t.title.toLowerCase() === name.toLowerCase()); i++)
      name = `${base} (${i})`;
    const view = newView(chats.length + 2, name, provider);
    view.topic = topic;
    view.first = prompt;
    view.turn = 0;
    chats.unshift(view);
    reply(view, prompt);
    if (!seed) {
      post(
        inbox,
        "Relay",
        `Started <b>${escapeText(name)}</b> with ${providers[provider]}. ${link(view, "Continue chat")}`,
      );
      openView(view);
    }
  }
  function followUp(view) {
    if (view.turn > 1) return "What was my first question?";
    if (!view.topic) return "Recap this chat";
    return [
      "What’s the first step?",
      "Show me an example",
      "How do I verify that?",
      "Make it shorter",
    ][starters.indexOf(view.topic)];
  }
  function reply(view, prompt) {
    const first = view.turn === 0;
    view.turn++;
    if (!first) {
      chats = [view, ...chats.filter((c) => c !== view)];
      if (view === current) {
        directory();
        $(".recent").scrollTop = 0;
      }
    }
    view.log.querySelector(".follow")?.remove();
    post(view, "You", prompt);
    const subject = escapeText(shorten(view.first, 100));
    let answer;
    if (first)
      answer =
        view.topic?.[2] ||
        `I’ll keep this thread focused on “${subject}”. This demo has sample answers for launch plans, pricing, login tests and release notes. Try a recap to see what stays in this chat.`;
    else if (/first (question|message)|recap|remember|summari[sz]e/i.test(prompt))
      answer = `You started with “${subject}”${view.topic ? ` We discussed this approach — ${view.topic[2]}` : ""}`;
    else if (view.turn === 2 && view.topic) answer = view.topic[3];
    else
      answer = `Your original request was “${subject}”. Your follow-up stays in this ${providers[view.provider]} thread. Replies here are simulated.`;
    post(
      view,
      "Relay",
      `<b>${providers[view.provider]}</b> · ${answer}${view.turn <= 2 ? `<div class="actions follow">${button("follow", followUp(view), "undo")}</div>` : ""}`,
    );
  }
  function send(text) {
    const q = text.trim();
    if (!q) {
      if (current.task) current.task.handle("questions");
      else if (current === inbox)
        suggestions("Ask Relay", [
          "What needs my attention?",
          "Recent chats",
          "How much have we spent today?",
        ]);
      else
        suggestions(`Reply to ${providers[current.provider]}`, [
          ...new Set([followUp(current), "Recap this chat"]),
        ]);
      return;
    }
    input.value = "";
    if (current.task) return current.task.ask(q);
    if (current !== inbox) return reply(current, q);
    const start = q.match(/^new\s+(Claude Code|Codex|ChatGPT|Claude)\s+(.+)$/i);
    if (start) {
      const provider = Object.keys(providers).find(
        (k) => providers[k].toLowerCase() === start[1].toLowerCase(),
      );
      const text = start[2],
        split = text.indexOf("|");
      if (text.slice(split + 1).trim())
        return createChat(
          provider,
          split < 0 ? "" : text.slice(0, split).trim(),
          text.slice(split + 1).trim(),
        );
    }
    if (/^new chat$/i.test(q)) return newChat();
    const resume = q.match(/^continue\s+([^|]+?)(?:\s*\|\s*(.+))?$/i);
    if (resume) {
      const match = chats.find((c) => c.title.toLowerCase() === resume[1].trim().toLowerCase());
      if (match) {
        if (resume[2]) reply(match, resume[2]);
        return openView(match);
      }
      post(inbox, "Relay", "I couldn’t find that chat. Choose one from Recent chats.");
      return;
    }
    askInbox(q);
  }
  function restart() {
    close();
    for (const p of projects || []) p.task.stop();
    current = null;
    minute = 9 * 60 + 28;
    inbox = newView("dm", "Relay");
    chats = [];
    createChat("claude", "", starters[1][1], true);
    createChat("codex", "", starters[0][1], true);
    projects = samples.map((s, i) => newView(i, s.project));
    projects.forEach(createTask);
    minute = 9 * 60 + 41;
    post(inbox, "You", "What needs my attention today?");
    post(
      inbox,
      "Relay",
      `<b>Atlas</b> needs your approval for the cart update. <b>Claude Code</b> is working on dark mode for <b>Folio</b>.${link(projects[0], "Review Atlas plan")}`,
    );
    openView(inbox);
    window.scrollTo(0, 0);
  }
  $("#composer").onsubmit = (e) => {
    e.preventDefault();
    send(input.value);
  };
  document.addEventListener("click", (event) => {
    const key = event.target.closest("[data-do]")?.dataset.do;
    if (!key) return;
    const [action, id] = key.split("-");
    if (action === "open")
      return openView([...projects, ...chats].find((v) => v.id === Number(id)));
    if (action === "starter") {
      const field = $("#newChat textarea");
      field.setCustomValidity("");
      field.value = starters[id][1];
      field.focus();
    } else if (action === "questions") send("");
    else if (action === "follow") reply(current, followUp(current));
    else if (action === "brief") askInbox("What needs my attention?");
    else if (action === "ask") {
      close();
      send(options[id]);
    } else if (common[key]) common[key]();
    else current.task?.handle(key, action, id);
  });
  restart();
})();
