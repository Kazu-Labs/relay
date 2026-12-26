import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "../runner/node_modules/playwright-core/index.mjs";

execFileSync(process.execPath, ["scripts/preview.mjs", "--build"]);
const file = readFileSync("dist/Relay-demo.html", "utf8");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
});
const errors = [];
page.setDefaultTimeout(4000);
page.on("pageerror", (e) => errors.push(String(e)));
page.on("request", (r) => errors.push(`Unexpected request ${r.url().slice(0, 80)}`));
const click = (k) => page.locator(`[data-do="${k}"]`).click();
const has = async (s, text) =>
  assert((await page.locator(s).innerText()).includes(text), `${s} missing ${text}`);
const layout = async (label) => {
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        "body,.bar,.workspace,.thread,#composer,.work,.stage,.actions,.billing,.message,.meta,.tools",
      ),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className || el.nodeName),
  );
  assert.deepEqual(overflow, [], label);
};
try {
  await page.setContent(file);
  await page.evaluate(() => document.fonts.ready);
  await click("help");
  await page.keyboard.press("Escape");
  await click("usage");
  await has("#content", "$0.00");
  await click("close");
  await click("edit");
  await click("writer-codex");
  await has(".agent:first-child", "Codex");
  await click("questions");
  await click("ask-2");
  await has("#chat", "tokens");
  await page.fill("#question", "<img src=oops onerror='throw Error()'>");
  await page.press("#question", "Enter");
  assert.equal(await page.locator("#chat img").count(), 0);
  await click("approve");
  await click("pause");
  await has(".status", "Paused");
  await click("resume");
  await click("skip");
  await has("#chat", "4 checks passed");
  const plus = page.getByLabel("Increase quantity"),
    minus = page.getByLabel("Decrease quantity");
  assert(await minus.isDisabled());
  await plus.click();
  await has(".total", "$64.00");
  await click("checks");
  assert.equal(await page.locator("ul.checks li").count(), 4);
  await click("activity");
  await has(".agent:first-child", "Codex");
  await click("preview");
  await click("compare");
  await has(".item", "Qty 1");
  await click("compare");
  await has(".total", "$64.00");
  await minus.click();
  await has(".total", "$32.00");
  await click("inspect");
  await has("pre", "Math.max");
  await click("close");
  await click("accept");
  await click("command");
  await has(".prompt-command", "team atlas codex then claude");
  await click("close");
  await click("another");
  await click("approve");
  await click("skip");
  await has(".status", "Issue found");
  assert.equal(await page.locator("[data-do=accept]").count(), 0);
  const mode = page.getByRole("button", { name: "Dark mode" });
  await mode.click();
  await click("reopen");
  assert.equal(await mode.getAttribute("aria-pressed"), "false");
  await click("fix");
  await has(".status", "Awaiting approval");
  await click("approve");
  await click("skip");
  await mode.click();
  await click("reopen");
  assert.equal(await mode.getAttribute("aria-pressed"), "true");
  await click("accept");
  await has(".status", "Accepted");
  await click("restart");
  await click("approve");
  await click("restart");
  await page.waitForTimeout(2200);
  await has(".status", "Awaiting approval");
  for (const width of [320, 375, 390, 768, 801, 912, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: width < 801 ? 844 : 768 });
    await click("examples");
    await click("example-0");
    await layout(`start ${width}`);
    await click("approve");
    await click("skip");
    await layout(`cart ${width}`);
    await click("activity");
    await layout(`activity ${width}`);
    assert(
      await page
        .locator(".indicator.checked svg")
        .evaluateAll(
          (icons) =>
            icons.length === 3 && icons.every((i) => i.getBoundingClientRect().width <= 20),
        ),
    );
    assert(
      await page
        .locator("#activity")
        .evaluate((panel) => panel.scrollHeight <= panel.clientHeight + 1),
      `activity clipped ${width}`,
    );
    await click("checks");
    await layout(`checks ${width}`);
    await click("accept");
    await layout(`accepted ${width}`);
  }
  assert.deepEqual(errors, []);
  console.log(
    "Verified offline demo, privacy, both team orders, review loop, controls and 9 viewport widths.",
  );
} finally {
  await browser.close();
  if (errors.length) console.error(errors);
}
