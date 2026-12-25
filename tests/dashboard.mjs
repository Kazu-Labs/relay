import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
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
  await page.waitForSelector("h1", { timeout: 5000 });
  await shot("overview");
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
  await page.getByText("Which pricing experiment comes first?").waitFor({ timeout: 3000 });
  await shot("history");
  await click("Close");
  for (const x of ["Projects", "Activity", "Safety", "Setup", "Tasks"]) {
    await click(x);
    await shot(x.toLowerCase());
  }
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
  for (const p of ["Overview", "Tasks", "Chats", "Setup", "Safety", "Projects", "Activity"]) {
    await click(p);
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true, p);
  }
  assert.deepEqual(errors, []);
  console.log("Verified dashboard, browser search, review, stop and seven mobile views.");
} finally {
  await browser.close();
  server.close();
  db.db.close();
  if (errors.length) console.error(errors);
}
