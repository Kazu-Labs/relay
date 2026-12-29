import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "@slack/bolt";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usage } from "./auth.js";
import { Conversations } from "./conversations.js";
import { linkSession, nativeSessions, verifyImport } from "./imports.js";
import { handle } from "./router.js";
import { flush } from "./slack.js";
import { key, ref, Store, uid } from "./store.js";
import { Worker } from "./worker.js";
import { git, register } from "./workspace.js";

let db: Store, w: Worker, path: string;
const task = () => db.all("task")[0];
const send = (text: string) => handle(db, { id: uid(), received: Date.now(), text });
const run = async () => {
  w.tick();
  await w.idle();
};
beforeEach(() => {
  db = new Store(mkdtempSync(join(tmpdir(), "protocol-")));
  path = mkdtempSync(join(tmpdir(), "fixture-"));
  git(path, "init", "-b", "main");
  writeFileSync(join(path, "index.js"), "let a=1;\n");
  git(path, "add", ".");
  git(path, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "test");
  const p = register("Pine", path);
  p.writes = true;
  db.put("project", p.id, p);
  for (const a of ["CLAUDE", "CODEX"]) vi.stubEnv(`RELAY_${a}_MODE`, "subscription");
  vi.stubEnv("PATH", `${db.root}:${process.env.PATH}`);
  vi.stubEnv("RELAY_OPENAI_API_KEY", "");
  vi.stubEnv("RELAY_BATCH_SECONDS", "0");
  vi.stubEnv("RELAY_MORNING", "");
  vi.stubEnv("RELAY_EVENING", "");
  vi.stubEnv("RELAY_QUIET_FROM", "00:00");
  vi.stubEnv("RELAY_QUIET_UNTIL", "00:00");
  if (process.env.RELAY_DOCKER_TEST !== "1")
    fake(
      "docker",
      `
 const args=process.argv.slice(2)
 if(args[0]==="context")console.log("unix:///var/run/docker.sock")
 if(args[0]==="image")console.log("sha256:"+"a".repeat(64))
 if(args[0]==="run"){
 if(args[args.indexOf("--network")+1]!=="none"||!args.includes("--read-only"))process.exit(125)
 const mount=args[args.indexOf("--mount")+1]
 const dir=mount.split("src=")[1].split(",")[0]
 if(args.at(-1)==="sed -i s/a=1/a=2/ index.js"&&!mount.includes("readonly"))require("node:fs").writeFileSync(dir+"/index.js","let a=2;")
 else if(args.at(-1)==="cat index.js")console.log(require("node:fs").readFileSync(dir+"/index.js","utf8"))
 else process.exit(125)
 }
 `,
    );
  w = new Worker(db);
});
afterEach(() => {
  db.db.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function fake(agent: string, code: string) {
  writeFileSync(
    join(db.root, agent),
    `#!/usr/bin/env node\n
 if(process.env.RELAY_OPENAI_API_KEY||process.env.OPENAI_API_KEY||process.env.ANTHROPIC_API_KEY)process.exit(99)
 const send=x=>console.log(JSON.stringify(x));
 const result={summary:"Prepared change",question:""};
 ${code}`,
    { mode: 0o700 },
  );
}
it("drives App Server stdio through login, edit, validation and exact resume", async () => {
  fake(
    "codex",
    `
 require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {id,method,params,result:reply}=JSON.parse(line)
 if(!id)return
 const respond=result=>send({id,result})
 switch(method){
 case "initialize":respond({});break
 case "account/read":respond({account:{type:"chatgpt",planType:"pro"}});break
 case "account/rateLimits/read":respond({rateLimits:{primary:{usedPercent:35}}});break
 case "thread/start":
 if(params.dynamicTools[0].name!=="relay_shell")process.exit(3)
 case "thread/resume":
 if(method==="thread/resume"&&params.threadId!=="test")process.exit(1)
 respond({thread:{id:"test"},sandbox:{type:"readOnly",networkAccess:false},cwd:process.cwd(),modelProvider:"openai"});break
 case "turn/start":{
 if(params.threadId!=="test")process.exit(1)
 if(params.input[0].text.includes("let a=1;"))process.exit(3)
 const turn={id:"turn",status:"completed"}
 respond({turn})
 send({method:"item/tool/call",id:"terminal",params:{threadId:"test",turnId:"turn",callId:"call",tool:"relay_shell",arguments:{command:"sed -i s/a=1/a=2/ index.js"}}})
 break}
 case undefined:{
 if(id!=="terminal"||JSON.parse(reply.contentItems[0].text).code!==0)process.exit(3)
 const turn={id:"turn",status:"completed"}
 send({method:"item/completed",params:{threadId:"test",turnId:"turn",item:{type:"agentMessage",text:JSON.stringify(result)}}})
 send({method:"turn/completed",params:{threadId:"test",turn}})
 break}
 default:process.exit(2)
 }
 })
 `,
  );
  await send("Have Codex edit Pine");
  await send(`approve ${key(task())}`);
  await run();
  expect(task().state, task().report).toBe("review");
  expect(usage(db)).toContain("65% left");
  expect(readFileSync(join(task().dir, "index.js"), "utf8")).toContain("a=2");
  expect(readFileSync(join(path, "index.js"), "utf8")).toContain("a=1");
  await send(`continue ${task().id} | Make it smaller`);
  await send(`approve ${key(task())}`);
  await run();
  expect(task().session).toBe("test");
  expect(task().revision).toBe(2);
  expect(task().state, task().report).toBe("review");
});
it("holds work when the Codex gateway reports a spending limit before opening a thread", async () => {
  fake(
    "codex",
    `
    require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
      const {id,method}=JSON.parse(line)
      if(!id)return
      const reply=result=>send({id,result})
      if(method==="initialize")reply({})
      else if(method==="account/read")reply({account:{type:"chatgpt",planType:"plus"}})
      else if(method==="account/rateLimits/read")reply({rateLimits:{spendControlReached:true}})
      else process.exit(2)
    })`,
  );
  await send("Ask Codex to review Pine");
  await run();
  expect(task().state, task().report).toBe("capacity");
  expect(task().session).toBeUndefined();
  expect(task().report).toContain("spending limit");
});
it("runs Claude print-mode stream, then preserves session on rejected limit", async () => {
  fake(
    "claude",
    `
 const args=process.argv
 if(args.includes("auth"))send({loggedIn:true,authMethod:"claude.ai",subscriptionType:"pro",apiProvider:"firstParty"})
 else{
 const resume=args.includes("--resume")
 const session_id=args[args.indexOf(resume?"--resume":"--session-id")+1]
 if(!args.includes("--restricted")||args[args.indexOf("--tools")+1]!=="")process.exit(1)
 process.stdin.resume()
 process.stdin.on("end",()=>{
 send({session_id,type:"system",subtype:"init",uuid:"init"})
 if(!resume){
 const config=JSON.parse(args[args.indexOf("--mcp-config")+1]).mcpServers.relay
 const rpc=JSON.stringify({jsonrpc:"2.0",method:"tools/call",params:{name:"shell",arguments:{command:"cat index.js"}},id:1})
 const reply=require("node:child_process").execFileSync(config.command,config.args,{input:rpc+"\\n",encoding:"utf8"})
 if(!reply.includes("let a=1;"))process.exit(4)
 }
 if(resume)send({type:"rate_limit_event",rate_limit_info:{status:"rejected",resetsAt:2000000000}})
 send({session_id,type:"result",subtype:"success",structured_output:result})
 })
 }
 `,
  );
  await send("Have Claude inspect Pine");
  await run();
  const original = task();
  expect(original.state, original.report).toBe("review");
  await send(`Make it shorter ${original.id}`);
  await run();
  expect(task().session).toBe(original.session);
  expect(task().state, task().report).toBe("capacity");
  expect(task().report).toContain("2033");
});
it("holds Claude work on reported overage even when the provider sends a successful result", async () => {
  fake(
    "claude",
    `
    const args=process.argv;
    if(args.includes("auth"))send({loggedIn:true,authMethod:"claude.ai",subscriptionType:"pro",apiProvider:"firstParty"})
    else {
      const session_id=args[args.indexOf("--session-id")+1];
      process.stdin.resume();
      process.stdin.on("end",()=>{
        send({type:"system",subtype:"init",uuid:"init",session_id});
        send({type:"rate_limit_event",rate_limit_info:{status:"allowed",overageInUse:true}});
        send({session_id,type:"result",subtype:"success",structured_output:result});
      });
    }`,
  );
  await send("Have Claude inspect Pine");
  await run();
  expect(task().state).toBe("capacity");
  expect(task().session).toBeTruthy();
  expect(task().report).toContain("extra usage");
});
it("never submits Claude work under an API login in subscription mode", async () => {
  fake(
    "claude",
    `if(process.argv.includes("auth"))send({loggedIn:true,authMethod:"api_key",apiProvider:"firstParty"});else process.exit(3)`,
  );
  await send("Ask Claude to audit Pine");
  await run();
  expect(task().state, task().report).toBe("failed");
  expect(task().session).toBeUndefined();
});
it("uses the dedicated Responses key, validates proposals and meters once", async () => {
  vi.stubEnv("RELAY_OPENAI_API_KEY", "fixture-chief");
  vi.stubEnv("RELAY_DAILY_CALLS", "1");
  vi.stubEnv("OPENAI_API_KEY", "wrong");
  const text = "Please assess Pine";
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(String(url)).toContain("api.openai.com/v1/responses");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer fixture-chief");
    const body = JSON.parse(String(init.body));
    expect(body.store).toBe(false);
    expect(body.tools[0].strict).toBe(true);
    return Response.json({
      status: "completed",
      usage: { input_tokens: 50, output_tokens: 25 },
      output: [
        {
          type: "function_call",
          name: "route",
          arguments: JSON.stringify({
            parts: [{ action: "create", text, criteria: ["Report risks"], readOnly: true }],
          }),
        },
      ],
    });
  });
  vi.stubGlobal("fetch", fetch);
  await send(text);
  await send("usage");
  await send("Please check Pine");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(task().write).toBe(false);
  expect(usage(db)).toContain("50 input / 25 output");
});
it("posts Block Kit once, binds thread, retires buttons and never retries uncertain delivery", async () => {
  db.put("meta", "owner", { user: "U", team: "T", channel: "D1" });
  await send("Have Codex edit Pine");
  const postMessage = vi
    .fn()
    .mockResolvedValueOnce({ ts: "1" })
    .mockRejectedValueOnce(Error("timeout"));
  const update = vi.fn();
  const app = { client: { chat: { postMessage, update } } } as unknown as App;
  await flush(db, app);
  expect(postMessage.mock.calls[0][0].blocks[1].elements[0].value).toBe(key(task()));
  expect(db.meta("ts:1")).toEqual(ref(task()));
  await send(`approve ${key(task())}`);
  await flush(db, app);
  await flush(db, app);
  expect(update).toHaveBeenCalledOnce();
  expect(postMessage).toHaveBeenCalledTimes(2);
  expect(db.all("notice").at(-1)?.status).toBe("unknown");
});
it("groups related reviews and binds each button separately", async () => {
  db.put("meta", "owner", { user: "U", team: "T", channel: "D1" });
  await send("Ask Codex to review Pine");
  await send("Ask Claude to review Pine");
  const demo = new Worker(db, true);
  demo.tick();
  await demo.idle();
  let count = 0;
  const postMessage = vi.fn().mockImplementation(async () => ({ ts: String(++count) }));
  await flush(db, { client: { chat: { postMessage } } } as unknown as App);
  const batch = postMessage.mock.calls.find(
    (row) =>
      row[0].blocks.filter((b: { type: string }) => b.type === "actions").length === 2 &&
      row[0].blocks.filter((b: { type: string }) => b.type === "header").length === 2,
  );
  expect(batch).toBeDefined();
  const ts = String(postMessage.mock.calls.indexOf(batch!) + 1);
  for (const t of db.all("task")) expect(db.meta(`click:${ts}:${key(t)}`)).toEqual(ref(t));
  expect(db.meta(`ts:${ts}`)).toBeUndefined();
});
it("requires an owner click and opt-in before queuing the current screenshot once", async () => {
  vi.stubEnv("RELAY_SLACK_SCREENSHOTS", "1");
  const { move } = await import("./state.js");
  await send("Ask Claude to inspect Pine");
  const t = task();
  move(db, t, "running");
  t.evidence = [{ check: "Chromium", verdict: "passed", artifact: "fixture.png" }];
  move(db, t, "review");
  const click = () =>
    handle(db, { text: "screenshot", id: uid(), ref: ref(t), received: Date.now() }, true);
  vi.stubEnv("RELAY_SLACK_SCREENSHOTS", "0");
  await click();
  expect(db.all("notice").filter((n) => n.upload)).toHaveLength(0);
  vi.stubEnv("RELAY_SLACK_SCREENSHOTS", "1");
  await click();
  await click();
  expect(db.all("notice").filter((n) => n.upload)).toHaveLength(1);
});
it("links a personal Codex thread and resumes it with the exact ID and no Relay shell", async () => {
  const id = uid();
  vi.stubEnv("RELAY_CHATGPT_API_KEY", "private");
  fake(
    "codex",
    `
 if(process.env.CODEX_HOME||process.env.RELAY_CHATGPT_API_KEY)process.exit(99)
 require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {id,method,params}=JSON.parse(line)
 if(!id)return
 const respond=result=>send({id,result})
 const thread={id:"${id}",preview:"Earlier work",status:{type:"notLoaded"},modelProvider:"openai",cwd:"/tmp"}
 switch(method){
 case "initialize":respond({});break
 case "config/read":respond({config:{}});break
 case "account/read":respond({account:{type:"chatgpt",planType:"pro"}});break
 case "account/rateLimits/read":respond({});break
 case "thread/list":
 if(!params.currentAccountOnly||params.includedThreadIds[0]!==thread.id)process.exit(3)
 respond({data:[thread]});break
 case "thread/resume":
 if(params.threadId!==thread.id||params.dynamicTools||params.sandbox!=="read-only")process.exit(3)
 respond({thread,sandbox:{type:"readOnly",networkAccess:false},cwd:process.cwd(),modelProvider:"openai"});break
 case "turn/start":{
 if(params.threadId!==thread.id||params.outputSchema)process.exit(3)
 const turn={id:"turn",status:"completed"}
 respond({turn})
 send({method:"item/completed",params:{threadId:thread.id,turnId:"turn",item:{type:"agentMessage",text:"Resumed!"}}})
 send({method:"turn/completed",params:{threadId:thread.id,turn}})
 break}
 default:process.exit(2)
 }
 })
 `,
  );
  const c = await linkSession(db, "codex", id, true);
  await expect(linkSession(db, "codex", id, true)).rejects.toThrow("Already linked");
  await send(`continue ${c} | what changed?`);
  const q = new Conversations(db);
  q.tick();
  await q.idle();
  expect(db.all("turn")[0].answer).toBe("Resumed!");
  expect(db.get("conversation", c)?.session).toBe(id);
});
it("starts and continues Claude Code conversation mode without a tool bridge or API credentials", async () => {
  vi.stubEnv("RELAY_CLAUDE_CHAT_API_KEY", "private");
  fake(
    "claude",
    `
 const args=process.argv
 if(process.env.RELAY_CLAUDE_CHAT_API_KEY)process.exit(9)
 if(args.includes("auth"))send({loggedIn:true,authMethod:"claude.ai",subscriptionType:"pro",apiProvider:"firstParty"})
 else{
 if(!args.includes("--safe-mode")||args.includes("--mcp-config")||args[args.indexOf("--tools")+1]!=="")process.exit(8)
 const resume=args.includes("--resume")
 const session_id=args[args.indexOf(resume?"--resume":"--session-id")+1]
 process.stdin.resume()
 process.stdin.on("end",()=>{
 send({session_id,type:"system",subtype:"init",uuid:"init"})
 send({session_id,type:"result",subtype:"success",result:resume?"continued":"started"})
 })
 }
 `,
  );
  await send("new Claude Code Release | plan a launch");
  const q = new Conversations(db);
  q.tick();
  await q.idle();
  const session = db.all("conversation")[0].session;
  expect(session).toBeTruthy();
  await send("continue Release | make it smaller");
  q.tick();
  await q.idle();
  expect(db.all("turn").map((t) => t.answer)).toEqual(["started", "continued"]);
  expect(db.all("conversation")[0].session).toBe(session);
  expect(db.all("task")).toHaveLength(0);
});
it("uses the official local Claude metadata reader for a synthetic existing session", async () => {
  vi.stubEnv("HOME", db.root);
  vi.stubEnv("CLAUDE_CONFIG_DIR", undefined);
  const sessionId = uid();
  // The SDK indexes the canonical project directory even when the OS uses a symlink for TMPDIR.
  const cwd = join(db.root, "workspace-alias");
  symlinkSync(path, cwd, "dir");
  const dir = join(db.root, ".claude", "projects", realpathSync(cwd).replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${sessionId}.jsonl`),
    `${JSON.stringify({ sessionId, cwd, type: "user", uuid: uid(), timestamp: new Date().toISOString(), message: { role: "user", content: "Synthetic example" } })}\n`,
  );
  const rows = await nativeSessions(db, "claude-code", false);
  expect(rows.some((x) => x.id === sessionId)).toBe(true);
  const id = await linkSession(db, "claude-code", sessionId, false);
  const c = db.get("conversation", id)!;
  expect(c.session).toBe(sessionId);
  expect(c.importDir).toBe(realpathSync(path));
  await verifyImport(db, c);
  await expect(verifyImport(db, { ...c, importDir: db.root })).rejects.toThrow("Cannot verify");
  await expect(verifyImport(db, { ...c, session: uid() })).rejects.toThrow("Cannot verify");
});
