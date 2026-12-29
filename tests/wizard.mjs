import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dashboard, snapshot } from "../dist/control.js";
import { decideDraft, prepareDraft, sendDraft } from "../dist/drafts.js";
import { collaborate } from "../dist/flows.js";
import { move } from "../dist/state.js";
import { Store } from "../dist/store.js";
import { git } from "../dist/workspace.js";
import { chromium } from "../runner/node_modules/playwright-core/index.mjs";

const db = new Store(mkdtempSync(join(tmpdir(), "relay-first-")));
const { server, url } = await dashboard(db, true);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
});
const page = await browser.newPage({
  viewport: { width: 1180, height: 770 },
  permissions: ["clipboard-read", "clipboard-write"],
});
page.setDefaultTimeout(5500);
const info = {
  ...snapshot(db, true),
  platform: "darwin",
  pilot: true,
  demo: false,
  personal: true,
  onboarding: true,
  paired: false,
  alive: false,
  link: "stopped",
  slackSaved: false,
};
for (const p of info.providers.slice(0, 2)) p.approved = false;
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let paired = false,
  runner = false;
await page.route("**/control", (route) => {
  const { action, input } = route.request().postDataJSON();
  let json = true;
  switch (action) {
    case "status":
      info.paired = paired;
      json = info;
      break;
    case "wizard.tools":
      json = {};
      break;
    case "wizard.install":
      json = { codex: "0.180.0", claude: "2.1.358" };
      break;
    case "doctor":
      break;
    case "pilotProvider":
      info.providers[input.agent === "codex" ? 0 : 1].approved = input.approved;
      break;
    case "login":
      assert(info.providers[input === "codex" ? 0 : 1].approved);
      info.providers[input === "codex" ? 0 : 1].status = "login verified";
      break;
    case "wizard.manifest":
      json = { json: "manifest", yaml: "fixture" };
      break;
    case "wizard.slack":
      json = "Practice";
      info.slackSaved = true;
      break;
    case "start":
      info.alive = true;
      info.link = "connected";
      break;
    case "pair":
      json = "DM this code within ten minutes · 1234567890abcdef";
      break;
    case "wizard.check":
      json = { git: true, docker: true, online: true, runner };
      break;
    case "wizard.build":
      runner = true;
      json = { git: true, docker: true, online: true, runner };
      break;
    case "prepareDraft":
      assert.equal(input, "playground");
      json = { request: "first", project: "playground" };
      break;
    case "sendDraft":
      assert.equal(input.scope, "team");
      assert.equal(input.agent, "claude");
      info.drafts = [
        {
          id: "first",
          project: "playground",
          state: "posted",
          open: true,
          url: "https://app.slack.com/client/T1/D1",
        },
      ];
      break;
    case "wizard.practice":
      info.practice = true;
      break;
    case "chooseFolder":
      json = "/Users/test/Code/Folio";
      break;
    case "wizard.finish":
      info.onboarding = false;
      break;
    default:
      errors.push(action);
  }
  return route.fulfill({ json });
});
const idle = () => page.locator("#wizard:not([aria-busy])").waitFor();
async function click(a) {
  await idle();
  await page.locator(`#wizard [data-step="${a}"]`).click();
  if (a !== "finish") await idle();
}
async function shot(name) {
  if (process.env.RELAY_SHOTS)
    await page.screenshot({ path: join(process.env.RELAY_SHOTS, `wizard-${name}.png`) });
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth), name);
  await page.setViewportSize({ width: 1180, height: 770 });
}
try {
  await page.goto(url);
  await page.locator("#return a").click();
  await idle();
  await shot("intro");
  await click("install");
  page.once("dialog", (dialog) => dialog.dismiss());
  await click("review-claude");
  assert.equal(info.providers[1].approved, false);
  page.once("dialog", (dialog) => dialog.accept());
  await click("review-codex");
  await click("codex");
  await page.getByText("Continue with one agent →").waitFor();
  assert.equal(info.providers[1].approved, false);
  page.once("dialog", (dialog) => dialog.accept());
  await click("review-claude");
  await click("claude");
  await shot("accounts");
  await click("next");
  await shot("slack");
  await click("save");
  await page.getByText(/matching fields/).waitFor();
  await page.fill("#w-app", "xapp-fixture");
  await page.fill("#w-bot", "xoxb-fixture");
  await click("save");
  await click("start");
  await click("pair");
  await page.getByText("1234567890abcdef").waitFor();
  paired = true;
  await click("refresh");
  await click("next");
  await click("build");
  await click("practice");
  await shot("ready");
  await click("task");
  assert.match(
    await page.evaluate(() => navigator.clipboard.readText()),
    /^team playground claude then codex/,
  );
  await click("sendPractice");
  await page.getByText("Follow your first task").waitFor();
  await shot("first-draft");
  await click("finish");
  await page.getByRole("button", { name: "Overview", exact: true }).waitFor();
  await page.getByText(/Idle sleep prevention/).waitFor();
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await page.getByText(/Paid API access is locked/).waitFor();
  assert.equal(
    await page.locator('[name="RELAY_OPENAI_API_KEY"],[name="RELAY_CHAT_APIS"]').count(),
    0,
  );
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByRole("button", { name: "Choose folder…" }).click();
  await page.waitForFunction(
    () => document.querySelector("#project [name=name]").value === "Folio",
  );
  assert.equal(await page.inputValue("#project [name=path]"), "/Users/test/Code/Folio");
  await shot("folder");
  assert.deepEqual(errors, []);
  // Exercise the real local server contract, with no Slack credentials or provider calls.
  const clean = new Store(mkdtempSync(join(tmpdir(), "relay-prefs-")));
  const prefs = await dashboard(clean);
  try {
    await page.unrouteAll();
    await page.goto(prefs.url);
    await page.locator("#settings").waitFor();
    await page.selectOption("#preferences [name=updates]", "summary");
    await page.click("#preferences button");
    await page.getByText(/Preferences saved for future/).waitFor();
    assert.equal(clean.meta("updates"), "summary");
    await page.getByText("Quiet hours and briefings").click();
    await page.fill("[name=RELAY_QUIET_FROM]", "20:15");
    await page.locator("#settings button.primary").click();
    await page.getByText("Saved. Start Relay to apply.").waitFor();
    assert.match(readFileSync(join(clean.root, ".env"), "utf8"), /RELAY_QUIET_FROM=20:15/);
    const repo = mkdtempSync(join(tmpdir(), "relay-wizard-git-"));
    git(repo, "init", "-b", "main");
    writeFileSync(join(repo, "index.html"), "<h1>Hello</h1>");
    writeFileSync(join(repo, "index.test.js"), "");
    git(repo, "add", ".");
    git(
      repo,
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=test@example.org",
      "commit",
      "-m",
      "test",
    );
    const button = (name) => page.getByRole("button", { name, exact: true }).click();
    await button("Projects");
    await page.fill("#project [name=name]", "Website");
    await page.fill("#project [name=path]", repo);
    await button("Find repositories");
    await button("Select");
    await page.fill("#project [name=name]", "Website");
    await button("Review setup");
    await page.getByText(/Static HTML/).waitFor();
    assert.equal(await page.inputValue("#enroll [name=tests]"), "node --test");
    assert.equal(clean.all("project").length, 0);
    await page.fill("#enroll [name=expect]", "Hello");
    await button("Add read-only");
    await button("Context");
    assert.equal(clean.get("project", "website").writes, false);
    assert.equal(clean.get("project", "website").execution.visual, true);
    await page.fill("[name=aliases]", "portfolio");
    await page.fill("#projectInfo [name=standards]", "Readable contrast");
    await page.fill("#projectInfo [name=priority]", "3");
    await button("Save context");
    await page.locator("dialog").waitFor({ state: "hidden" });
    assert.equal(clean.get("project", "website").priority, 3);
    assert.equal(clean.get("project", "website").standards, "Readable contrast");
    assert.deepEqual(clean.get("project", "website").aliases, ["portfolio"]);
    await button("GitHub");
    await page.fill("#binding [name=name]", "test/site");
    await button("Save GitHub preferences");
    await page.locator("dialog").waitFor({ state: "hidden" });
    assert.equal(clean.meta("github:website").publish, false);
    await button("Checks");
    const editor = page.locator("#saveChecks");
    await editor.waitFor();
    assert.equal(await editor.locator("textarea").inputValue(), "node --test");
    await shot("checks");
    await editor.locator("textarea").fill("grep Hello index.html");
    await button("+ Add command");
    await editor.locator("textarea").last().fill("exit 1");
    await editor.locator("summary").first().click();
    assert.equal(await editor.locator("[name=expect]").inputValue(), "Hello");
    await editor.locator("[name=visual]").uncheck();
    await editor.locator("summary").first().click();
    if (process.env.RELAY_DOCKER_TEST === "1") {
      await button("Run checks");
      await editor.getByText(/2 of 3 passed/).waitFor({ timeout: 160000 });
      await editor.getByText("exit 1", { exact: true }).filter({ visible: true }).first().waitFor();
      await shot("check-results");
      assert.deepEqual(clean.get("project", "website").execution.tests, ["node --test"]);
    }
    await editor.locator("textarea").last().fill("node --test");
    await button("Save checks");
    await page.locator("dialog").waitFor({ state: "hidden" });
    const saved = clean.get("project", "website").execution;
    assert.deepEqual(saved.tests, ["grep Hello index.html", "node --test"]);
    assert.equal(saved.browser.expect, "Hello");
    assert.equal(saved.visual, false);
    assert.equal(clean.all("task").length, 0);
    clean.put("meta", "owner", { team: "T1", user: "U1", channel: "D1" });
    clean.put("meta", "pid", process.pid);
    for (const id of ["codex", "claude"])
      clean.put("meta", `health-${id}-subscription`, { state: "login verified", at: Date.now() });
    clean.put("meta", "connection", { state: "connected", at: Date.now() });
    clean.put("meta", "heartbeat", Date.now());
    if (process.env.RELAY_DOCKER_TEST === "1") {
      await button("Checks");
      await editor.waitFor();
      await button("Run checks");
      await editor.getByRole("button", { name: "Draft task" }).click({ timeout: 160000 });
      assert.match(await page.inputValue("#sendDraft textarea"), /Review|Investigate/);
    } else await button("Draft task");
    assert.equal(await page.inputValue("#sendDraft [name=scope]"), "inspect");
    assert.equal(await page.locator("#sendDraft [name=scope] option").count(), 1);
    await page.fill("#sendDraft textarea", "Review the mobile layout and suggest one improvement.");
    clean.put("meta", "health-codex-subscription", { at: Date.now(), state: "login verified" });
    await button("Suggest workflow");
    await page
      .locator("#suggestion")
      .getByText(/No API fallback/)
      .waitFor();
    assert.equal(await page.inputValue("#sendDraft [name=scope]"), "inspect");
    await shot("task-draft");
    await button("Close");
    assert.equal(clean.all("notice").length, 0);
    await button("Draft task");
    await page.fill("#sendDraft textarea", "Review the mobile layout and suggest one improvement.");
    clean.put("meta", "heartbeat", Date.now());
    await button("Send draft to Slack");
    await page.getByText("Draft queued for Slack").waitFor();
    assert.equal(
      await page.locator(".openDraft").getAttribute("href"),
      "https://app.slack.com/client/T1/D1",
    );
    assert.equal(clean.all("notice").length, 1);
    assert.equal(clean.all("notice")[0].status, "pending");
    assert.equal(clean.all("task").length, 0);
    await button("Track draft");
    await page.getByText("Queued for Slack", { exact: true }).waitFor();
    const original = clean.all("notice")[0];
    clean.put("notice", original.id, { ...original, ts: "42", status: "sent" });
    await button("Overview");
    await page.getByText("In Slack", { exact: true }).waitFor({ timeout: 8000 });
    await button("Tasks");
    await page.getByRole("button", { name: "Withdraw", exact: true }).waitFor();
    await shot("deliveries");
    page.once("dialog", (d) => d.accept());
    await button("Withdraw");
    await page.getByText("Withdrawn", { exact: true }).waitFor();
    assert.equal(clean.all("task").length, 0);
    assert.equal(clean.get("notice", original.id).launch.closed, "withdrawn");
    await button("Reuse draft");
    await page.locator("dialog[open] #sendDraft").waitFor();
    assert.equal(await page.inputValue("#sendDraft textarea"), original.launch.prompt);
    assert.notEqual(await page.inputValue("#sendDraft [name=request]"), original.id);
    await button("Close");
    assert.equal(clean.all("notice").length, 1);
    await button("Projects");
    page.once("dialog", (d) => d.accept());
    await button("Allow proposals");
    await page.getByRole("button", { name: "Make read-only" }).waitFor();
    await button("Workflows");
    await page.fill("#compose input[name=brief]", "Improve the mobile header");
    await button("Prepare Slack draft");
    await page.locator("dialog[open] #sendDraft").waitFor();
    assert.equal(await page.inputValue("#sendDraft [name=scope]"), "team");
    assert.equal(await page.inputValue("#sendDraft [name=agent]"), "claude");
    await page.getByText(/Codex reviews the brief/).waitFor();
    await shot("team-draft");
    clean.put("meta", "heartbeat", Date.now());
    await button("Send draft to Slack");
    await page.getByText("Draft queued for Slack").waitFor();
    const team = clean.all("notice").at(-1);
    clean.put("notice", team.id, { ...team, ts: "43", status: "sent" });
    clean.tx(() => decideDraft(clean, team.id, "start", "43"));
    const check = prepareDraft(clean, "website");
    sendDraft(clean, {
      ...check,
      prompt: "Check the keyboard navigation on the pricing page",
      scope: "inspect",
      agent: "codex",
    });
    clean.put("notice", check.request, {
      ...clean.get("notice", check.request),
      ts: "44",
      status: "sent",
    });
    await button("Track draft");
    await page.getByText("Needs approval", { exact: true }).waitFor();
    await shot("draft-history");
    await button("View task");
    await page.getByText(/Approve in Slack only after review/).waitFor();
    await button("Close");
    clean.tx(() => {
      const task = clean.all("task")[0];
      move(clean, task, "queued");
      move(clean, task, "running");
      task.session = "synthetic";
      task.report = "The mobile navigation now fits the available width.";
      task.evidence = [
        { check: task.criteria[0], verdict: "unverified" },
        { check: "Command · node --test", verdict: "passed" },
      ];
      move(clean, task, "review");
      collaborate(clean, task, true);
      const child = clean.get("task", task.reviewedBy);
      move(clean, child, "running");
      child.report = "Checked keyboard navigation and the phone layout.";
      child.evidence = [{ check: "Command · node --test", verdict: "passed" }];
      move(clean, child, "review");
    });
    await page
      .locator(".draftRow")
      .getByText("Ready to review", { exact: true })
      .waitFor({ timeout: 12000 });
    await button("View task");
    await page.getByRole("button", { name: "Accept", exact: true }).waitFor();
    await shot("result");
    await button("Request changes");
    await page.fill("#resultAction textarea", "Make the text shorter");
    await page.click("#resultAction button");
    await page.getByText(/Changes requested/).waitFor();
    assert.equal(clean.all("task")[0].revision, 2);
    await button("Memory");
    await page.fill("#newNote [name=text]", "First preference");
    await button("Save privately");
    await button("Edit");
    await page.fill("#editNote textarea", "Second preference");
    await page.locator("#editNote button").click();
    await page.getByText("Second preference").waitFor();
    await button("Workflows");
    await page.fill("#planOutcome textarea", "Improve mobile navigation for launch");
    await button("Send plan to Slack");
    await page
      .locator("#planOutcome")
      .locator("..")
      .getByText("Proposed", { exact: true })
      .waitFor({ timeout: 4000 });
    assert.equal(clean.all("outcome").length, 1);
    assert.match(clean.all("notice").at(-1).choice.command, /^start outcome G-/);
    await button("Setup");
    await page.getByText("Read-only sources", { exact: true }).click();
    await page.getByRole("button", { name: "Choose resource" }).first().click();
    await page.fill("#connectSource [name=resource]", "fixture");
    await button("Save read permission");
    await page.locator("#connectSource").waitFor({ state: "hidden" });
    assert.equal(clean.all("connection")[0]?.resource, "fixture");
    await page.getByText("Read-only sources", { exact: true }).click();
    await button("Disconnect");
    await page.getByText("Disconnected. Revoke the credential separately.").waitFor();
    assert.equal(clean.all("connection").length, 0);
    const chat = {
      id: "C-123abc45",
      provider: "claude-code",
      title: "Website concept",
      updated: Date.now(),
    };
    clean.put("conversation", chat.id, chat);
    clean.put("turn", "fixture", {
      id: "fixture",
      conversation: chat.id,
      text: "Use wider margins",
      answer: "Use 32px.",
      state: "done",
      at: chat.updated,
    });
    await button("Chats");
    await page.fill("#search", "Website concept");
    await page.locator("#results button").first().click();
    await page.getByText("Turn this chat into a project task").click({ timeout: 10000 });
    await page.fill("#handoffTask textarea", "Implement the agreed margins");
    await button("Send preview to Slack");
    await page.locator("#handoffTask").waitFor({ state: "hidden" });
    assert.match(clean.all("notice").at(-1).choice.command, /^prepare change /);
    assert.deepEqual(errors, []);
  } finally {
    prefs.server.close();
    clean.db.close();
  }
  console.log("Mac wizard passed with simulated integrations on desktop and mobile.");
} finally {
  await browser.close();
  server.close();
  db.db.close();
  if (errors.length) console.error(errors);
}
