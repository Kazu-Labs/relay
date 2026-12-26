import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dashboard, snapshot } from "../dist/control.js";
import { Store } from "../dist/store.js";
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
  demo: false,
  personal: true,
  onboarding: true,
  paired: false,
  alive: false,
  link: "stopped",
  slackSaved: false,
};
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
    case "login":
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
    case "wizard.practice":
      info.practice = true;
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
  await click("codex");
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
  await click("finish");
  await page.getByRole("button", { name: "Overview", exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log("Mac wizard passed with simulated integrations on desktop and mobile.");
} finally {
  await browser.close();
  server.close();
  db.db.close();
  if (errors.length) console.error(errors);
}
