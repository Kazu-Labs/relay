import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatQueue, routeChat } from "../dist/chat-core.js";
import { dashboard } from "../dist/control.js";
import { Store, uid } from "../dist/store.js";
import { chromium } from "../runner/node_modules/playwright-core/index.mjs";

// Exercise the actual loopback controller and SQLite queue with a simulated provider.
// No Slack connection, Docker, API key or native client is used.
const db = new Store(mkdtempSync(join(tmpdir(), "relay-chat-browser-")));
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
});
const { server, url } = await dashboard(db);
const page = await browser.newPage({
  viewport: { width: 1200, height: 880 },
  reducedMotion: "reduce",
});
page.setDefaultTimeout(12500);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const beat = () => db.put("meta", "heartbeat", Date.now());
const timer = setInterval(beat, 1000);
const click = (name) => page.getByRole("button", { name, exact: true }).first().click();
const queue = new ChatQueue(db, true);
const finish = async () => {
  queue.tick();
  await queue.idle();
};
const shot = async (name) => {
  if (process.env.RELAY_SHOTS)
    await page.screenshot({ path: join(process.env.RELAY_SHOTS, `${name}.png`) });
};
try {
  db.put("meta", "pid", process.pid);
  beat();
  db.put("meta", "owner", { team: "T1", user: "U1", channel: "D1" });
  db.put("meta", "connection", { state: "connected", at: Date.now() });
  await page.goto(url);
  await click("New chat");
  assert.deepEqual(await page.locator("#sendChat option").allTextContents(), [
    "Codex",
    "Claude Code",
  ]);
  await page.selectOption("#sendChat select", "claude-code");
  await page.fill("#sendChat input", "Launch notes");
  await page.fill("#sendChat textarea", "secret=testvalue");
  await click("Start chat");
  await page.getByText(/Remove sensitive text/).waitFor();
  assert.equal(db.all("turn").length, 0);
  await page.fill("#sendChat textarea", "Review the launch checklist");
  db.put("meta", "connection", { state: "disconnected", at: Date.now() });
  await page.locator("#sendChat button:disabled").waitFor();
  assert.equal(await page.inputValue("#sendChat textarea"), "Review the launch checklist");
  db.put("meta", "connection", { state: "connected", at: Date.now() });
  await page.locator("#sendChat button:enabled").waitFor();
  await page.press("#sendChat textarea", "Control+Enter");
  await page.locator(".awaiting").waitFor();
  const c = db.all("conversation")[0];
  assert.equal(c.provider, "claude-code");
  await finish();
  await page.locator("#sendChat textarea").waitFor();
  assert.equal(db.all("notice").at(-1).conversation, c.id);
  await page.fill("#sendChat textarea", "Keep this draft");
  db.tx(() =>
    routeChat(
      db,
      { id: uid(), text: `continue ${c.id} | New information from Slack`, received: Date.now() },
      true,
    ),
  );
  await finish();
  await page.getByText(/Your draft is still here/).waitFor();
  assert.equal(await page.inputValue("#sendChat textarea"), "Keep this draft");
  assert(await page.getByRole("button", { name: "Send reply" }).isDisabled());
  await click("Review latest and keep draft");
  assert.equal(await page.inputValue("#sendChat textarea"), "Keep this draft");
  await click("Send reply");
  await page.locator(".awaiting").waitFor();
  const t = db.all("turn").at(-1);
  assert.equal(t.text, "Keep this draft");
  db.put("turn", t.id, { ...t, state: "uncertain" });
  await page.getByRole("button", { name: "Retry message" }).waitFor();
  await shot("recovery");
  await click("Close");
  await page.locator(".attentionList .conversation").waitFor();
  await page.locator(".attentionList .conversation").click();
  page.once("dialog", (dialog) => dialog.dismiss());
  await click("Retry message");
  assert.equal(db.get("turn", t.id).state, "uncertain");
  page.once("dialog", (dialog) => dialog.accept());
  await click("Retry message");
  await page.locator(".awaiting").waitFor();
  await finish();
  await page.locator("#sendChat textarea").waitFor();
  assert.equal(db.all("turn").length, 3);
  await shot("desktop-chat");
  await page.setViewportSize({ width: 375, height: 812 });
  assert(
    await page.evaluate(
      () =>
        document.querySelector("dialog").scrollWidth <=
        document.querySelector("dialog").clientWidth,
    ),
  );
  assert(
    await page
      .locator("#sendChat textarea")
      .evaluate((field) => field.offsetWidth >= field.form.clientWidth - 2),
  );
  await shot("phone-chat");
  await click("Close");
  await click("Chats");
  await page.locator("#results button").first().click();
  await page.getByRole("log").getByText("Simulated reply · Keep this draft").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Verified subscription-only chat, Slack concurrency, stale drafts, recovery and mobile layout.",
  );
} finally {
  clearInterval(timer);
  await browser.close();
  server.close();
  db.db.close();
  rmSync(db.root, { recursive: true, force: true });
}
