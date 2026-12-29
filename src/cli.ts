#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { Command, Option } from "commander";
import dotenv from "dotenv";
import { z } from "zod";
import { budget, environment, mode, usage } from "./auth.js";
import { channelAdapter, channels } from "./channels.js";
import { restore } from "./checkpoints.js";
import { config } from "./config.js";
import { installPlugin, removePlugin } from "./connectors.js";
import { dashboard, revoke, snapshot } from "./control.js";
import { listChats } from "./conversations.js";
import { bindGitHub } from "./github.js";
import { briefing, forget, search } from "./history.js";
import {
  exportRows,
  linkSession,
  loadExport,
  native,
  nativeSessions,
  selectExport,
  web,
} from "./imports.js";
import { insights } from "./insights.js";
import { metrics, privacy, scorecard } from "./intelligence.js";
import { identity, linkOwner, stdioExchange } from "./link.js";
import { listMemory } from "./memory.js";
import { cloudRequest, cloudTransport, initMode, keepAwake, modes } from "./modes.js";
import { firstRun, installMetadata, macPath } from "./onboarding.js";
import { readiness, timeline } from "./perspective.js";
import { status } from "./router.js";
import { halt, permissions, unlock } from "./safety.js";
import { execution, imageId, runnerImage } from "./sandbox.js";
import { demo, doctor, serve } from "./service.js";
import { showcase } from "./showcase.js";
import { describe, details } from "./state.js";
import { errorText, redact, Store, uid } from "./store.js";
import { supportReport } from "./support.js";
import { git, register, reviewedPatch } from "./workspace.js";

process.umask(0o077);
// Only mode-bearing commands select a profile implicitly. RELAY_HOME always wins.
const args = process.argv.slice(3);
const cloudProfile =
  ["init", "start", "dashboard"].includes(process.argv[2]) &&
  (args.includes("--mode=cloud") || args.some((x, i) => x === "--mode" && args[i + 1] === "cloud"));
const home = resolve(
  process.env.RELAY_HOME || join(homedir(), cloudProfile ? ".relay-cloud" : ".relay"),
);
const preview = process.argv[2] === "dashboard" && args.includes("--demo");
const db = new Store(
  preview
    ? mkdtempSync(join(tmpdir(), "relay-preview-"))
    : process.argv[2] === "demo"
      ? join(home, "demo")
      : home,
);
if (process.platform === "darwin" && !preview) process.env.PATH = macPath(home);
if (preview || process.argv[2] === "demo") {
  process.env.RELAY_CODEX_MODE = "subscription";
  process.env.RELAY_CLAUDE_MODE = "subscription";
  process.env.RELAY_CONCURRENCY = "3";
} else dotenv.config({ path: join(home, ".env"), quiet: true });
if (["start", "doctor", "connect", "channel"].includes(process.argv[2])) config();
const cli = new Command()
  .name("relay")
  .version("0.6.0-alpha.1")
  .description("One Slack DM for your AI conversations and coding agents");
const print = (s: unknown) => console.log(s);
function task(id: string) {
  const t = db.get("task", id);
  if (!t) throw Error("Unknown task");
  return t;
}
function submit(text: string) {
  const id = uid();
  db.put("inbox", id, { id, text, received: Date.now() });
  print("Control recorded. Start Relay if offline. Check relay status for confirmation.");
}
const selectMode = () =>
  new Option("--mode <mode>", "local, awake (macOS) or cloud (Mac worker)")
    .choices(modes.options)
    .default(process.env.RELAY_MODE || "local");
cli
  .command("init")
  .addOption(selectMode())
  .action((o) => print(initMode(home, modes.parse(o.mode))));
cli.command("login <agent>").action((a) => {
  const agent = z.enum(["claude", "codex"]).parse(a);
  if (mode(agent) === "api") throw Error("Use dedicated API mode instructions in docs/setup.md");
  const r = spawnSync(agent, agent === "codex" ? ["login"] : ["auth", "login", "--claudeai"], {
    env: environment(agent, home),
    cwd: home,
    stdio: "inherit",
  });
  if (r.status !== 0) throw Error("Login did not complete. Check CLI installation.");
});
cli
  .command("pair")
  .action(() => print(`DM this single-use code within ten minutes · ${db.tx(() => db.pair())}`));
cli.command("doctor").action(async () => {
  print(`Node ${process.version} · ${git(home, "--version")}`);
  if (process.env.RELAY_MODE !== "cloud")
    for (const k of [
      "RELAY_OPENAI_API_KEY",
      "RELAY_CHATGPT_API_KEY",
      "RELAY_CLAUDE_CHAT_API_KEY",
      "SLACK_BOT_TOKEN",
      "SLACK_APP_TOKEN",
    ])
      print(`${k} · ${process.env[k] ? "configured" : "missing"}`);
  const selected = modes.parse(process.env.RELAY_MODE || "local");
  print(`Mode · ${selected}`);
  if (selected === "cloud") {
    cloudTransport();
    print(
      `Cloud URL and token configured · ${process.env.RELAY_LINK_OWNER ? "owner configured" : "set RELAY_LINK_OWNER"}`,
    );
  } else print(db.meta("owner") ? "Slack paired" : "Slack unpaired");
  try {
    print(`Docker runner · ${await imageId(runnerImage)}`);
  } catch {
    print("Local Docker runner unavailable · use a local Docker socket and run pnpm runner");
  }
  await doctor(db);
  print(usage(db));
});
cli
  .command("start")
  .addOption(selectMode())
  .action(async (o) => {
    const selected = modes.parse(o.mode);
    if (selected === "cloud") return serve(db, cloudTransport());
    const release = selected === "awake" ? await keepAwake() : undefined;
    try {
      await serve(db);
    } finally {
      release?.();
    }
  });
cli
  .command("connect <alias>")
  .description("Run the Mac worker with a trusted SSH host alias")
  .action((host) => serve(db, host));
cli
  .command("exchange", { hidden: true })
  .option("--device <name>")
  .action((o) => stdioExchange(db, o.device));
cli
  .command("channel <name>")
  .action((name) => serve(db, undefined, channelAdapter(db, channels.parse(name))));
cli.command("identity").action(() => print(identity(db)));
const sessions = cli
  .command("sessions")
  .description("Show Relay conversations and tasks")
  .action(() => print(listChats(db).join("\n")));
sessions
  .command("install-metadata")
  .description("Download the pinned Claude session metadata SDK for this profile from npm")
  .action(async () => print(await installMetadata(db, AbortSignal.timeout(600000))));
sessions
  .command("list <provider>")
  .option("--personal", "Use the default Codex profile")
  .action(async (p, o) => {
    for (const x of await nativeSessions(db, native.parse(p), !!o.personal))
      print(
        `${x.id} · ${redact(x.title || "")
          .replace(/\p{Cc}/gu, " ")
          .slice(0, 100)}`,
      );
  });
sessions
  .command("import <provider> <id>")
  .option("--personal", "Use the default Codex profile")
  .action(async (p, id, o) => print(await linkSession(db, native.parse(p), id, !!o.personal)));
sessions.command("exports <provider> <file>").action((p, file) => {
  for (const x of exportRows(web.parse(p), file))
    print(`${x.id} · ${x.title.replace(/\p{Cc}/gu, " ")}`);
});
sessions
  .command("load <provider> <file> <id>")
  .action((p, file, id) => print(loadExport(db, web.parse(p), file, id)));
sessions
  .command("upload <provider> <file> <id>")
  .description("Send one selected web export as text to your configured Worker")
  .action(async (p, file, id) => {
    if (process.env.RELAY_MODE !== "cloud") throw Error("Select your cloud worker home first.");
    const owner = linkOwner(db);
    const c = selectExport(web.parse(p), file, id);
    const result = await cloudRequest("/import")({
      owner,
      provider: c.provider,
      source: id,
      title: c.title,
      history: c.history,
    });
    print(z.object({ id: z.string().regex(/^C-[a-f0-9]{8}$/) }).parse(result).id);
  });
cli
  .command("dashboard")
  .description("Open the private local control center")
  .option("--demo", "Use a disposable offline showcase")
  .option("--open", "Open the browser on macOS")
  .option("--wizard", "Use the guided Mac setup for a fresh profile")
  .addOption(selectMode())
  .action(async (o) => {
    if (preview) showcase(db);
    else if (!existsSync(join(home, ".env"))) {
      if (o.wizard && o.mode === "awake") firstRun(db);
      else initMode(home, modes.parse(o.mode));
      dotenv.config({ path: join(home, ".env"), quiet: true });
    }
    const { url } = await dashboard(db, preview, o.open);
    if (!o.open || process.platform !== "darwin")
      print(`Private dashboard link · keep this in your browser only\n${url}`);
  });
cli.command("emergency-stop").action(() => {
  db.tx(() => halt(db));
  print("Stopped dispatch. Check active work and session state.");
});
cli
  .command("unlock")
  .action(() =>
    print(
      db.tx(() => unlock(db))
        ? "Ready for new work. Resume each task individually."
        : "Not locked or still stopping.",
    ),
  );
cli.command("briefing").action(() => print(briefing(db)));
cli
  .command("support")
  .description("Preview an offline support report. Nothing is sent.")
  .action(() => print(JSON.stringify(supportReport(db), null, 2)));
cli.command("diagnostics").action(() => {
  const { link, contact, configured, selected, paired, locked, unknown, alive } = snapshot(db);
  print({
    version: cli.version(),
    platform: process.platform,
    node: process.version,
    link,
    contact,
    configured,
    selected,
    paired,
    locked,
    unknown,
    alive,
  });
});
cli
  .command("revoke")
  .requiredOption("--confirm", "Permanently disable this local profile")
  .action(() => {
    db.tx(() => revoke(db));
    print("Profile disabled. Rotate credentials with the providers.");
  });
sessions.command("search <query>").action((q) => print(search(db, q)));
sessions
  .command("forget <id>")
  .requiredOption("--confirm", "Delete the completed Relay copy")
  .action((id) =>
    print(db.tx(() => forget(db, id)) ? "Removed Relay copy." : "No eligible conversation."),
  );
cli.command("stop").action(() => {
  db.put("meta", "stop", true);
  print("Shutdown requested");
});
cli
  .command("readiness")
  .description("Show observed setup milestones without contacting providers")
  .action(() => {
    print("This profile · recorded milestones, not a live health check");
    for (const item of readiness(db))
      print(item.observed ? `✓ ${item.label}` : `· ${item.label} — ${item.next}`);
  });
cli.command("status").action(() => print(status(db)));
cli
  .command("usage")
  .option("--refresh", "check local provider logins and Codex quota")
  .action(async (o) => {
    if (o.refresh) await doctor(db);
    print(usage(db));
  });
cli.command("logs [id]").action((id) => {
  for (const row of db.logs(id).reverse()) print(JSON.stringify(row));
});
cli.command("demo").action(() => demo(db));
const plugins = cli.command("plugin");
plugins
  .command("install <name> <file>")
  .option("--confirm <hash>")
  .action((name, path, o) => print(installPlugin(db, name, path, o.confirm)));
plugins.command("remove <name>").action((name) => removePlugin(db, name));
plugins
  .command("list")
  .action(() => print(db.all("plugin").map(({ name, hash }) => ({ name, hash }))));
cli
  .command("timeline <project>")
  .option("--search <words>")
  .action((p, o) => print(timeline(db, p, o.search)));
cli.command("memories").action(() => print(listMemory(db)));
cli
  .command("checkpoints [id]")
  .action((id) => print(db.all("checkpoint").filter((x) => !id || x.task === id)));
cli
  .command("rollback <checkpoint>")
  .requiredOption("--confirm")
  .action((id) => print(describe(db.tx(() => restore(db, id)))));
cli.command("export <file>").action((path) => {
  writeFileSync(
    path,
    JSON.stringify(
      db.db
        .prepare(
          "SELECT kind,id,value FROM records WHERE kind IN ('project','task','inbox','decision','command','conversation','turn','mail','memory','schedule')",
        )
        .all(),
    ),
    { flag: "wx" },
  );
});
cli
  .command("evaluate")
  .action(() =>
    print(
      JSON.stringify(
        { providers: scorecard(db), apiToday: budget(db), subscriptionCost: null },
        null,
        2,
      ),
    ),
  );
cli.command("metrics").action(() => print(metrics(db)));
cli.command("privacy").action(() => print(privacy(db)));
const projects = cli.command("project");
projects.command("insights <id>").action((id) => print(insights(db, id)));
projects
  .command("github <id> <repo>")
  .option("--publish", "Enable owner-confirmed issue creation and draft PRs")
  .option("--environment <name>", "Enable confirmed GitHub deployments")
  .option("--preview-host <host>", "Allow links from this HTTPS deployment hostname")
  .action((id, repo, o) => {
    db.tx(() => bindGitHub(db, id, repo, !!o.publish, o.environment, o.previewHost));
    print(
      `Repository bound. ${o.publish ? "Writes require preview and confirmation." : "Read-only."}`,
    );
  });
projects.command("access <id> <policy>").action((id, p) => {
  db.tx(() => permissions(db, id, z.enum(["read", "write"]).parse(p) === "write"));
  print("Project access updated.");
});
function executionOptions(command: Command) {
  return command
    .option("--image <image>", "local Docker image with project dependencies")
    .option(
      "--test <command>",
      "independent verification command (repeatable)",
      (v: string, all: string[]) => [...all, v],
      [] as string[],
    )
    .option("--serve <command>", "start a private local web app for browser checks")
    .option("--port <port>", "app port", "3000")
    .option("--route <path>", "browser route", "/")
    .option("--click <selector>", "click before checking")
    .option("--expect <text>", "require visible page text");
}
function policy(o: Record<string, unknown>) {
  return execution.parse({
    image: o.image,
    tests: o.test,
    browser:
      o.serve || o.expect || o.click
        ? { server: o.serve, port: o.port, path: o.route, click: o.click, expect: o.expect }
        : undefined,
  });
}
executionOptions(
  projects
    .command("configure <id>")
    .description("Replace the local sandbox image and verification policy"),
).action((id, o) => {
  db.tx(() => {
    const p = db.get("project", id);
    if (!p) throw Error("Unknown project");
    if (
      db
        .all("task")
        .some(
          (t) =>
            t.project === id && ["running", "stopping", "queued", "approval"].includes(t.state),
        )
    )
      throw Error("Pause active tasks before replacing checks");
    p.execution = policy(o);
    p.updated = Date.now();
    db.put("project", id, p);
    db.log("execution-configured", id);
  });
  print(`Sandbox checks configured for ${id}`);
});
executionOptions(projects.command("add <name> <path>"))
  .addOption(new Option("--agent <provider>").choices(["codex", "claude"]).default("codex"))
  .option("--alias <aliases...>")
  .option("--goal <goal>")
  .option("--write", "allow approval-gated edits in isolated command sessions")
  .option("--seconds <seconds>", "total task deadline", "600")
  .option("--manager", "allow one subscription correction")
  .option("--usd <usd>", "Claude API budget per run", "2")
  .action((name, path, o) => {
    const p = register(name, path);
    p.agent = o.agent;
    p.execution = policy(o);
    p.aliases = o.alias ?? [];
    p.goal = o.goal ?? "";
    p.writes = !!o.write;
    p.manager = !!o.manager;
    p.seconds = z.coerce.number().int().positive().max(86400).parse(o.seconds);
    p.usd = z.coerce.number().positive().parse(o.usd);
    db.tx(() => {
      if (db.all("project").some((q) => q.id === p.id || q.path === p.path))
        throw Error("Project already registered");
      db.put("project", p.id, p);
    });
    print(`Registered ${p.id} · ${p.agent}${p.writes ? " · approval required" : " · read only"}`);
  });
projects.command("list").action(() =>
  print(
    db
      .all("project")
      .map((p) => `${p.id} · ${p.path}`)
      .join("\n"),
  ),
);
projects.command("show <id>").action((id) => print(db.get("project", id)));
const tasks = cli.command("task");
tasks.command("list").action(() => print(db.all("task").map(describe).join("\n")));
tasks.command("show <id>").action((id) => {
  const t = task(id);
  print(details(t));
  print(t);
});
for (const op of ["pause", "resume", "cancel"]) {
  tasks.command(`${op} <id>`).action((id) => submit(`${op} ${task(id).id}`));
  if (op !== "cancel")
    projects.command(`${op} <id>`).action((id) => {
      if (!db.get("project", id)) throw Error("Unknown project");
      submit(`${op} ${id}`);
    });
}
tasks
  .command("share <id> <file>")
  .description("Upload an owner-reviewed image or clip to the paired DM")
  .action((id, path) => {
    task(id);
    if (!db.meta("owner")) throw Error("Pair Slack first");
    const source = realpathSync(path);
    if (!/\.(png|jpe?g|mp4|webm)$/i.test(source) || statSync(source).size > 20000000)
      throw Error("Choose an image or clip up to 20 MB");
    const dest = join(home, `${uid()}-${basename(source)}`);
    writeFileSync(dest, readFileSync(source), { flag: "wx" });
    db.notify(`${id}-${basename(source)}`, { upload: dest });
    print("Queued for private Slack delivery.");
  });
tasks.command("diff <id>").action((id) => {
  const t = task(id);
  print(git(t.dir, "status", "--short"));
  print(reviewedPatch(t));
});
tasks
  .command("patch <id> <file>")
  .description("Export an accepted patch for local review")
  .action((id, path) => {
    const t = task(id);
    if (t.state !== "accepted") throw Error("Accept the current review first");
    writeFileSync(path, reviewedPatch(t), { flag: "wx" });
    print("Patch exported. Review before applying.");
  });
cli.parseAsync().catch((e) => {
  console.error(errorText(e));
  process.exitCode = 1;
});
