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
const send = async (text) => {
  await page.fill("#question", text);
  await page.press("#question", "Enter");
};
const project = (i) => page.locator(".project").nth(i).click();
const recent = (title) => page.locator(".conversation").filter({ hasText: title }).click();
const click = (k) => page.locator(`[data-do="${k}"]`).click();
const has = async (s, text) =>
  assert((await page.locator(s).innerText()).includes(text), `${s} missing ${text}`);
const layout = async (label) => {
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        "body,.bar,.workspace,.thread,#composer,.work,.stage,.actions,.billing,.message,.meta,.tools,.project,.conversation,.recent,dialog,#newChat,.providers,#notice",
      ),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className || el.nodeName),
  );
  assert.deepEqual(overflow, [], label);
};
try {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await page.setContent(file);
  await page.evaluate(() => document.fonts.ready);
  await click("help");
  await page.keyboard.press("Escape");
  await click("usage");
  await has("#content", "$0.00");
  await click("close");
  await has("#chat", "Atlas");
  assert.equal(await page.locator(".project").count(), 2);
  await click("new");
  assert(await page.locator("[value=codex]").isChecked());
  await page.locator("label:has([value=claude])").click();
  await page.fill("input[name=title]", "My rollout");
  await click("starter-3");
  await page.locator("#newChat .primary").click();
  await has("#location", "My rollout");
  await has("#chat", "Claude Code");
  await click("follow");
  await has("#chat", "Adjust quantities");
  await page.fill("#question", "unsent draft");
  await page.clock.runFor(8000);
  await has("#notice", "Folio");
  await has("#notice", "Issue found");
  await has("#location", "My rollout");
  await page.locator("#notice button").click();
  await has(".status", "Issue found");
  assert.equal(await page.inputValue("#question"), "");
  await click("home");
  await has("#chat", "Folio update");
  await page.getByRole("button", { name: "Continue chat" }).click();
  assert.equal(await page.inputValue("#question"), "unsent draft");
  await send("What was my first question?");
  await has("#chat", "You started with");
  await recent("Launch plan");
  await click("follow");
  await has("#chat", "Monday");
  await recent("Pricing page");
  assert(!(await page.innerText("#chat")).includes("Monday"));
  await click("home");
  await send("new Codex Notes | How should we test a login flow?");
  await has("#location", "Notes");
  await click("home");
  await send("continue Notes | How can I verify that?");
  await has("#chat", "fresh browser profile");
  await click("home");
  await send("new Claude Code Notes | <img src=oops onerror='throw Error()'>");
  await has("#location", "Notes (2)");
  await click("home");
  await send("conversations");
  await has("#chat", "Notes (2)");
  await send("What needs my attention?");
  await has("#chat", "Issue found");
  await click("new");
  await page.locator("summary").click();
  await has("#newChat", "separate API billing");
  await page.locator("label:has([value=chatgpt])").click();
  await page.fill("input[name=title]", "<img src=oops>");
  await click("starter-2");
  await page.locator("#newChat .primary").click();
  await has("#chat", "ChatGPT");
  await click("home");
  assert.equal(await page.locator("img").count(), 0);
  await project(0);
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
  await page.locator("#chat [data-do=home]").click();
  await project(1);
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
  await project(0);
  await click("approve");
  await click("home");
  await recent("Pricing page");
  await page.clock.runFor(6000);
  await has("#notice", "Atlas");
  await has("#notice", "Ready for review");
  await has("#location", "Pricing page");
  await page.clock.runFor(2100);
  await has("#notice", "(+1)");
  await click("home");
  await has("#chat", "4 checks passed");
  await has("#chat", "Folio update");
  await project(0);
  await plus.click();
  await click("home");
  await project(0);
  await has(".total", "$64.00");
  await click("restart");
  await project(0);
  await click("approve");
  await click("restart");
  await page.clock.runFor(9000);
  assert.equal(await page.locator(".alert").count(), 1);
  assert.equal(await page.locator(".conversation").count(), 2);
  await has(".project:first-of-type", "Awaiting approval");
  for (const width of [320, 375, 390, 768, 801, 912, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: width < 801 ? 844 : 768 });
    await click("restart");
    await layout(`overview ${width}`);
    await click("new");
    await page.locator("summary").click();
    await layout(`new chat ${width}`);
    await click("starter-2");
    await page.locator("#newChat .primary").click();
    await click("follow");
    await page.clock.runFor(8100);
    await layout(`chat and notice ${width}`);
    await click("home");
    await layout(`updated DM ${width}`);
    await project(0);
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
    "Verified offline DM, background updates, thread history, privacy, approvals and previews at 9 widths.",
  );
} finally {
  await browser.close();
  if (errors.length) console.error(errors);
}
