// Offline Worker integration test. All outbound requests terminate at this fixture.
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { convertV4MiniflareOptions, Miniflare, Response } from "miniflare";

const posts = [],
  calls = [];
const secret = "test-slack",
  token = "a".repeat(64);
const mf = new Miniflare(
  convertV4MiniflareOptions({
    workers: [
      {
        name: "relay",
        modules: true,
        scriptPath: ".wrangler/test/cloud.js",
        compatibilityDate: "2025-10-01",
        compatibilityFlags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
        durableObjects: { HUB: { className: "RelayHub", useSQLite: true } },
        bindings: {
          SLACK_BOT_TOKEN: "fake-bot",
          SLACK_SIGNING_SECRET: secret,
          RELAY_CLOUD_TOKEN: token,
          RELAY_DEVICE_TOKENS: JSON.stringify({ studio: "b".repeat(64) }),
          RELAY_SLACK_OWNER: "T1:U1",
          RELAY_OPENAI_API_KEY: "chief",
          RELAY_CHAT_APIS: "openai,anthropic",
          RELAY_CHATGPT_API_KEY: "open",
          RELAY_CLAUDE_CHAT_API_KEY: "anthropic",
          RELAY_CLAUDE_CHAT_MODEL: "test-model",
        },
        outboundService: async (req) => {
          const body = await req.json();
          const auth = req.headers.get("authorization");
          if (req.url === "https://slack.com/api/chat.postMessage") {
            assert.equal(auth, "Bearer fake-bot");
            assert.equal(body.channel, "D1");
            const ts = `100.${posts.length}`;
            posts.push({ text: body.blocks[0].text.text, ts, thread: body.thread_ts });
            return Response.json({ ok: true, ts });
          }
          const usage = { input_tokens: 10, output_tokens: 20 };
          calls.push({ url: req.url, body, auth, key: req.headers.get("x-api-key") });
          if (req.url === "https://api.openai.com/v1/responses")
            return Response.json({
              object: "response",
              status: "completed",
              usage,
              output: [
                {
                  type: "message",
                  role: "assistant",
                  content: [{ type: "output_text", text: "OpenAI fixture" }],
                },
              ],
            });
          if (req.url === "https://api.anthropic.com/v1/messages")
            return Response.json({
              usage,
              stop_reason: "end_turn",
              content: [{ type: "text", text: "Claude fixture" }],
            });
          throw Error("Unexpected outbound request");
        },
      },
    ],
  }),
);
const send = (text, extra = {}, id = randomUUID(), key = secret, age = 0) => {
  const stamp = String(Math.floor(Date.now() / 1000) - age);
  const body = JSON.stringify({
    type: "event_callback",
    team_id: "T1",
    event_id: id,
    event: {
      type: "message",
      user: "U1",
      channel_type: "im",
      channel: "D1",
      ts: `${Math.floor(Date.now() / 1000)}.${Date.now()}`,
      text,
      ...extra,
    },
  });
  const sig = createHmac("sha256", key).update(`v0:${stamp}:${body}`).digest("hex");
  return mf.dispatchFetch("https://relay.test/slack/events", {
    method: "POST",
    body,
    headers: { "x-slack-signature": `v0=${sig}`, "x-slack-request-timestamp": stamp },
  });
};
const exchange = (data = {}, key = token) =>
  mf.dispatchFetch("https://relay.test/exchange", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify({ owner: "T1:U1:D1", ack: [], replies: [], ...data }),
  });
async function waitFor(fn) {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await sleep(150);
  }
  throw Error(`Timed out: ${JSON.stringify({ posts, calls })}`);
}
try {
  assert.equal((await send("new Codex x", {}, "fake", "wrong")).status, 403);
  assert.equal((await send("new Codex x", {}, "old", secret, 600)).status, 403);
  for (const extra of [
    { user: "U2" },
    { bot_id: "bot" },
    { subtype: "message_changed" },
    { channel_type: "channel" },
  ])
    await send("new Codex x", extra);
  assert.equal((await exchange()).status, 403);
  const id = randomUUID();
  for (let i = 0; i < 2; i++)
    assert.equal((await send("new Codex Trip | Hello", {}, id)).status, 200);
  await send("new Claude Code Another | Explain");
  await send("new Claude Code Wrong | no", { channel: "D2" });
  assert.equal((await exchange({}, "other")).status, 403);
  assert.equal((await exchange({ owner: "T1:U2:D1" })).status, 403);
  assert.equal(calls.length, 0);
  const msg = randomUUID();
  for (let i = 0; i < 2; i++) await send("new ChatGPT Notes | First", {}, msg);
  await waitFor(() => posts.some((p) => p.text.includes("OpenAI fixture")));
  const reply = posts.find((p) => p.text.includes("OpenAI fixture"));
  // The fixture records outgoing posts before the Worker receives Slack's timestamp.
  await sleep(200);
  await send("Second", { thread_ts: reply.ts });
  await waitFor(() => calls.length === 2);
  assert.deepEqual(
    calls[1].body.input.map((x) => x.content),
    ["First", "OpenAI fixture", "Second"],
  );
  assert.equal(calls[1].auth, "Bearer open");
  await send("new Chief Plan | Prioritize");
  await send("new Claude Review | Summarize");
  await waitFor(() => calls.length === 4);
  assert.equal(calls[2].auth, "Bearer chief");
  assert.equal(calls[3].auth, null);
  assert.equal(calls[3].key, "anthropic");
  await waitFor(() => posts.some((p) => p.text.includes("Claude fixture")));
  const { commands } = await (await exchange()).json();
  assert.deepEqual(
    commands.map((x) => x.text),
    ["new Codex Trip | Hello", "new Claude Code Another | Explain"],
  );
  const packet = {
    ack: commands.map((x) => x.id),
    replies: [
      {
        id: randomUUID(),
        text: "C-12345678 · Trip\nMy native response",
        answerStart: true,
        chat: "C-12345678",
        title: "Trip",
      },
    ],
  };
  for (let i = 0; i < 2; i++)
    assert.deepEqual((await (await exchange(packet)).json()).commands, []);
  await waitFor(() => posts.some((x) => x.text.includes("native response")));
  const remote = posts.find((x) => x.text.includes("native response"));
  const tracked = packet.replies[0].id;
  await waitFor(async () => {
    const receipt = await (await exchange({ track: [tracked, randomUUID()] })).json();
    if (receipt.receipts?.[0]?.state !== "posted") return false;
    assert.deepEqual(receipt.receipts, [{ id: tracked, state: "posted" }]);
    return true;
  });
  assert.equal(posts.filter((x) => x.text.includes("native response")).length, 1);
  await send("home");
  await waitFor(() =>
    posts.some((x) => x.text.includes("Last Mac contact") && x.text.includes("Trip")),
  );
  assert.equal(calls.length, 4);
  await sleep(150);
  await send("What else?", { thread_ts: remote.ts });
  await send("continue Trip | Make a list");
  assert.deepEqual(
    (await (await exchange()).json()).commands.map((x) => x.text),
    ["continue C-12345678 | What else?", "continue C-12345678 | Make a list"],
  );
  assert.equal(calls.length, 4);
  const upload = (owner) =>
    mf.dispatchFetch("https://relay.test/import", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        owner,
        provider: "claude",
        title: "Old chat",
        source: "demo",
        history: [
          { role: "user", content: "Earlier" },
          { role: "assistant", content: "Imported answer" },
        ],
      }),
    });
  assert.equal((await upload("T1:U2:D1")).status, 403);
  const imported = await (await upload("T1:U1:D1")).json();
  assert.match(imported.id, /^C-/);
  assert.deepEqual(await (await upload("T1:U1:D1")).json(), imported);
  assert.equal(calls.length, 4);
  await send(`continue ${imported.id} | More`);
  await waitFor(() => calls.length === 5);
  assert.deepEqual(
    calls[4].body.messages.map((m) => m.content),
    ["Earlier", "Imported answer", "More"],
  );

  await send("handoff C-12345678 to Claude | Check these details");
  await waitFor(() => posts.some((p) => p.text.includes("confirm handoff")));
  const preview = posts.find((p) => p.text.includes("confirm handoff")).text;
  assert.match(preview, /paid API/);
  assert.match(preview, /My native response/);
  assert.equal(calls.length, 5);
  const confirm = preview.match(/confirm handoff [a-f0-9]{12}/)[0];
  await send(confirm);
  await waitFor(() => calls.length === 6);
  assert.match(calls[5].body.messages[0].content, /My native response/);
  await send(confirm);
  await send("team pine claude then codex | Improve UX");
  const flowPacket = await (await exchange()).json();
  assert(flowPacket.commands.some((m) => m.text === "team pine claude then codex | Improve UX"));
  await send("remember global | Keep answers short");
  assert.equal(calls.length, 6);
  const studioKey = "b".repeat(64);
  assert.equal((await exchange({ device: "studio" })).status, 403);
  assert.equal((await exchange({}, studioKey)).status, 403);
  assert.equal((await exchange({ device: "other" }, studioKey)).status, 403);
  assert.deepEqual((await (await exchange({ device: "studio" }, studioKey)).json()).commands, []);
  await send("on studio | status");
  const named = await (await exchange({ device: "studio" }, studioKey)).json();
  assert.deepEqual(
    named.commands.map((m) => m.text),
    ["status"],
  );
  assert(!(await (await exchange()).json()).commands.some((m) => m.id === named.commands[0].id));
  const studioReply = randomUUID();
  await exchange(
    {
      device: "studio",
      ack: [named.commands[0].id],
      replies: [{ id: studioReply, text: "Studio fixture", chat: "C-11224455", answerStart: true }],
    },
    studioKey,
  );
  await waitFor(
    async () =>
      (await (await exchange({ device: "studio", track: [studioReply] }, studioKey)).json())
        .receipts?.[0]?.state === "posted",
  );
  await send("Please continue", {
    thread_ts: posts.find((x) => x.text.includes("Studio fixture")).ts,
  });
  assert.deepEqual(
    (await (await exchange({ device: "studio" }, studioKey)).json()).commands.map((m) => m.text),
    ["continue C-11224455 | Please continue"],
  );
  await send("emergency stop");
  const stopped = await (await exchange()).json();
  assert.equal(stopped.locked, true);
  assert(stopped.haltEpoch);
  assert.deepEqual(stopped.commands, []);
  await send("new Codex Blocked | Hello");
  await send("new Chief Blocked | Hello");
  await send("unlock cloud");
  const unlocked = await (await exchange()).json();
  assert.equal(unlocked.locked, false);
  assert.equal(unlocked.haltEpoch, stopped.haltEpoch);
  assert.deepEqual(unlocked.commands, []);
  assert.equal(calls.length, 6);
  await send("revoke mac confirm", { channel: "D2" });
  assert.equal((await exchange()).status, 200);
  await send("revoke mac confirm");
  assert.equal((await exchange()).status, 403);
  assert.equal((await upload("T1:U1:D1")).status, 403);
  console.log(
    "Worker verified · signed events, paid chat isolation, thread history, sleeping Mac queue and acknowledgements",
  );
} finally {
  await mf.dispose();
}
