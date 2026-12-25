// This process has no worktree or host mounts. Its only peer is the disposable app.

import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";

const { port, path, click, expect, width, height } = JSON.parse(process.argv[2]);
const origin = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--disable-dev-shm-usage", "--disable-background-networking"],
});
const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: "block" });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message.slice(0, 200)));
await page.route("**/*", (route) =>
  new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
);
page.setDefaultTimeout(6000);
let failure = "";
try {
  const deadline = Date.now() + 25000;
  for (;;) {
    try {
      const response = await page.goto(origin + path, { waitUntil: "domcontentloaded" });
      if (!response?.ok()) throw Error(`HTTP ${response?.status()}`);
      break;
    } catch (e) {
      if (Date.now() > deadline || !String(e).includes("ERR_CONNECTION_REFUSED")) throw e;
      await sleep(250);
    }
  }
  if (click) await page.locator(click).click();
  await page.getByText(expect, { exact: false }).first().waitFor({ state: "visible" });
  if (new URL(page.url()).origin !== origin) throw Error("Unexpected browser destination");
} catch (e) {
  failure = e.message.slice(0, 450);
}
const screenshot = await page.screenshot({ type: "png" });
console.log(
  JSON.stringify({ failure: failure || errors[0] || "", png: screenshot.toString("base64") }),
);
await browser.close();
