// This process has no worktree or host mounts. Its only peer is the disposable app.

import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";

const { record, port, path, click, expect, width, height } = JSON.parse(process.argv[2]);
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
const frames = [];
let size = 0;
const stream = record ? await page.context().newCDPSession(page) : null;
stream?.on("Page.screencastFrame", ({ data, sessionId }) => {
  if (frames.length < 60 && size + data.length < 3500000) {
    frames.push(data);
    size += data.length;
  }
  stream.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
});
if (stream)
  await stream.send("Page.startScreencast", {
    format: "jpeg",
    quality: 70,
    maxWidth: 960,
    maxHeight: 720,
  });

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
  if (record) await sleep(350);
  if (click) await page.locator(click).click();
  await page.getByText(expect, { exact: false }).first().waitFor({ state: "visible" });
  if (new URL(page.url()).origin !== origin) throw Error("Unexpected browser destination");
} catch (e) {
  failure = e.message.slice(0, 450);
}
if (stream) {
  await sleep(500);
  await stream.send("Page.stopScreencast");
}
const screenshot = await page.screenshot({ type: "png" });
console.log(
  JSON.stringify({
    frames,
    failure: failure || errors[0] || "",
    png: screenshot.toString("base64"),
  }),
);
await browser.close();
