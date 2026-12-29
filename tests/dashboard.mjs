import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dashboard } from "../dist/control.js";
import { showcase } from "../dist/showcase.js";
import { Store } from "../dist/store.js";
import { chromium } from "../runner/node_modules/playwright-core/index.mjs";

const db = new Store(mkdtempSync(join(tmpdir(), "relay-ui-")));
showcase(db);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
});
const { server, url } = await dashboard(db, true);
const page = await browser.newPage({
  viewport: { width: 1392, height: 912 },
  reducedMotion: "reduce",
});
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const dir = process.env.RELAY_SHOTS;
async function shot(name) {
  if (dir) await page.screenshot({ path: join(dir, `${name}.png`) });
}
const click = (name) =>
  page.getByRole("button", { name, exact: true }).first().click({ timeout: 4000 });
try {
  await page.goto(url);
  await page.locator("#return a").click();
  await page.waitForSelector("h1", { timeout: 5000 });
  await shot("overview");
  await page.locator(".card").filter({ hasText: "Needs you" }).click();
  assert.equal(await page.locator("#workResults button.row").count(), 3);
  await page.selectOption("#workProject", "atlas");
  assert.equal(await page.locator("#workResults button.row").count(), 1);
  await page.fill("#workQuery", "missing item");
  await click("Clear filters");
  await page.fill("#workQuery", "keyboard");
  await click("Queued");
  assert.equal(await page.locator("#workResults button.row").count(), 1);
  await click("Overview");
  await click("New chat");
  await page.fill("#sendChat textarea", "First simulated question");
  await click("Start chat");
  await page.getByRole("log").getByText("Simulated reply · First simulated question").waitFor();
  await page.fill("#sendChat textarea", "Follow-up message");
  await click("Send reply");
  await page.getByRole("log").getByText("Simulated reply · Follow-up message").waitFor();
  await click("Close");
  await page.getByText("Refine the mobile checkout").first().click();
  await shot("review");
  await click("Close");
  await click("Read briefing →");
  await shot("briefing");
  await click("Close");
  await click("Chats");
  await shot("chats");
  await page.fill("#search", "pricing");
  await page.waitForFunction(
    () => document.querySelectorAll("#results button").length === 1,
    undefined,
    { timeout: 3000 },
  );
  await shot("search");
  await page.locator("#results button").click();
  await page
    .locator("#details")
    .getByText("Which pricing experiment comes first?")
    .waitFor({ timeout: 3000 });
  await shot("history");
  await page.getByText("Link to a project timeline").click();
  await page.selectOption("#chatProject select", "atlas");
  await click("Update timeline");
  await page.locator("#chatProject").waitFor({ state: "hidden" });
  await click("Activity");
  await page.selectOption("#timeline select", "atlas");
  await page.fill("#timeline input[name=query]", "pricing experiment");
  await click("Search timeline");
  await page
    .locator("#eventsFound")
    .getByText(/pricing experiment/)
    .waitFor({ timeout: 4000 });
  await shot("timeline");
  for (const x of ["Projects", "Activity", "Safety", "Setup", "Tasks"]) {
    await click(x);
    await shot(x.toLowerCase());
    if (x === "Safety") {
      await click("Preview support report");
      const preview = await page.locator("#supportReport").textContent();
      assert.equal(JSON.parse(preview).profile, "demo");
      assert(!preview.includes(db.root) && !preview.includes("checkout"));
      const wait = page.waitForEvent("download", { timeout: 4500 });
      await click("Save report");
      const saved = await wait;
      assert.equal(saved.suggestedFilename(), "relay-support.json");
      assert.equal(readFileSync(await saved.path(), "utf8"), preview);
      await click("Close");
    }
  }
  await click("Memory");
  await shot("memory");
  await page.fill('#newNote input[name="text"]', "Keep examples short");
  await click("Save privately");
  await page.getByText("Keep examples short").waitFor({ timeout: 4000 });
  await click("Manage sharing");
  await page.locator("#accessNote input[value=codex]").check();
  await click("Save sharing");
  await page.waitForSelector("#accessNote", { state: "hidden", timeout: 4000 });
  assert.deepEqual(db.all("memory").at(-1).destinations, ["codex"]);
  await click("Workflows");
  await page.fill('#compose input[name="brief"]', "Refine mobile checkout");
  await shot("workflows");
  await click("Preview DM command");
  await page
    .getByText("team atlas claude then codex | Refine mobile checkout")
    .waitFor({ timeout: 4000 });
  await click("Close");
  await click("Overview");
  await click("Emergency stop");
  await page.getByText(/Dispatch locked/).waitFor({ timeout: 3000 });
  assert(db.meta("halt"));
  await shot("locked");
  page.once("dialog", (d) => d.accept());
  await click("Unlock dispatch");
  await page.getByRole("button", { name: "Emergency stop" }).waitFor({ timeout: 3000 });
  assert(!db.meta("halt"));
  await page.setViewportSize({ width: 390, height: 844 });
  for (const p of [
    "Overview",
    "Tasks",
    "Chats",
    "Setup",
    "Safety",
    "Projects",
    "Activity",
    "Memory",
    "Workflows",
  ]) {
    await click(p);
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true, p);
  }
  assert.deepEqual(errors, []);
  console.log("Verified dashboard, browser search, review, stop and nine mobile views.");
} finally {
  await browser.close();
  server.close();
  db.db.close();
  if (errors.length) console.error(errors);
}
