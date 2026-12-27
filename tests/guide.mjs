import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "../runner/node_modules/playwright-core/index.mjs";

execFileSync(process.execPath, ["scripts/guide.mjs"]);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
});
try {
  const page = await browser.newPage();
  const issues = [];
  page.on("pageerror", (e) => issues.push(String(e)));
  page.on("request", (r) => {
    if (!r.url().startsWith("data:")) issues.push(r.url());
  });
  page.setDefaultTimeout(3500);
  await page.setContent(readFileSync("dist/Relay-guide.html", "utf8"));
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 850 });
    for (const a of await page.locator("nav a").all()) {
      await a.click();
      await page.waitForFunction(
        (name) => document.getElementById("chapter").textContent === name,
        await a.innerText(),
      );
      assert.equal(await page.locator("h1:visible").count(), 1);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    }
    await page.keyboard.press("/");
    await page.keyboard.type("read linear");
    await page.locator("#results a").first().click();
    await page.getByRole("heading", { name: "Connect project tools" }).waitFor();
    if (process.env.RELAY_SHOTS)
      await page.screenshot({ path: `${process.env.RELAY_SHOTS}/guide-${width}.png` });
  }
  assert.deepEqual(issues, []);
  console.log(
    "Verified offline guide navigation, chapter layout and search at desktop and phone widths.",
  );
} finally {
  await browser.close();
}
