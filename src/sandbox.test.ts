import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { simulated } from "./agent.js";
import { handle } from "./router.js";
import { browserCheck, execution, imageId, runnerImage, shell } from "./sandbox.js";
import { key, Store, uid } from "./store.js";
import { Worker } from "./worker.js";
import { git, register, reviewedPatch } from "./workspace.js";

const docker = it.skipIf(process.env.RELAY_DOCKER_TEST !== "1");
docker(
  "runs real commands with read-only files, no host secrets or network",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "relay-read-"));
    writeFileSync(join(dir, "index.js"), "original");
    const image = await imageId(runnerImage);
    const result = await shell(
      image,
      dir,
      false,
      `set -e
 test -z "$RELAY_OPENAI_API_KEY$OPENAI_API_KEY$ANTHROPIC_API_KEY$SLACK_BOT_TOKEN"
 test ! -S /var/run/docker.sock
 test ! -w /etc/passwd
 test ! -e /work/.git
 test ! -e /sys/class/net/eth0
 cat index.js
 echo modified > index.js`,
      new AbortController().signal,
    );
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("original");
    expect(readFileSync(join(dir, "index.js"), "utf8")).toBe("original");
  },
  120000,
);
docker(
  "uses a shell to fix a real failing test, reruns independently and verifies a Chromium click",
  async () => {
    vi.stubEnv("RELAY_OPENAI_API_KEY", "");
    vi.stubEnv("RELAY_CODEX_MODE", "subscription");
    const db = new Store(mkdtempSync(join(tmpdir(), "relay-db-")));
    const src = mkdtempSync(join(tmpdir(), "relay-checkout-"));
    git(src, "init", "-b", "main");
    writeFileSync(
      join(src, "index.html"),
      "<button onclick=\"this.innerText='Broken'\">Run</button>",
    );
    writeFileSync(
      join(src, "app.test.js"),
      `require('node:test')('button text',()=>require('node:assert').match(require('node:fs').readFileSync('index.html','utf8'),/Done/))`,
    );
    writeFileSync(
      join(src, "server.cjs"),
      "require('node:http').createServer((_,res)=>res.end(require('node:fs').readFileSync('index.html'))).listen(3000,'127.0.0.1')",
    );
    git(src, "add", ".");
    git(
      src,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.org",
      "commit",
      "-m",
      "fixture",
    );
    const p = register("Pine", src);
    p.execution = execution.parse({
      tests: ["node --test"],
      visual: true,
      browser: { server: "node server.cjs", port: 3000, click: "button", expect: "Done" },
    });
    p.writes = true;
    db.put("project", p.id, p);
    const send = (text: string) => handle(db, { id: uid(), text, received: Date.now() }, true);
    const current = () => db.all("task")[0];
    await send("Ask Codex to fix Pine");
    await send(`approve ${key(current())}`);
    const calls: number[] = [];
    const worker = new Worker(db, false, {
      claude: simulated("claude"),
      codex: {
        name: "codex",
        async run(_t, _p, _prompt, h) {
          h.ack("session", "turn");
          for (const command of [
            "node --test",
            "sed -i s/Broken/Done/ index.html && node --test",
          ]) {
            const result = await h.shell({ command });
            calls.push(result.code);
          }
          return { summary: "Changed button text", question: "" };
        },
      },
    });
    worker.tick();
    await worker.idle();
    const t = current();
    expect(t.state, t.report).toBe("review");
    expect(calls).toEqual([1, 0]);
    expect(t.evidence.find((e) => e.check.includes("node --test"))?.detail).toMatch(/pass 1/);
    const browser = t.evidence.find((e) => e.check.startsWith("Chromium"));
    expect(browser?.verdict, browser?.detail).toBe("passed");
    expect(existsSync(browser!.artifact!)).toBe(true);
    expect(readFileSync(browser!.artifact!).length).toBeGreaterThan(1000);
    const shots = t.evidence.filter((e) => e.check.startsWith("Chromium"));
    expect(shots).toHaveLength(2);
    expect(shots[1].check).toContain("390×844");
    for (const shot of shots) {
      expect(shot.verdict, shot.detail).toBe("passed");
      expect(existsSync(shot.before!)).toBe(true);
      expect(shot.before).not.toBe(shot.artifact);
    }
    if (process.env.RELAY_VISUAL_REVIEW === "1") {
      expect(existsSync(browser!.before!)).toBe(true);
      expect(readFileSync(browser!.video!).subarray(4, 8).toString()).toBe("ftyp");
    }
    expect(reviewedPatch(t)).toContain("Done");
    expect(readFileSync(join(src, "index.html"), "utf8")).toContain("Broken");
    db.db.close();
    vi.unstubAllEnvs();
  },
  420000,
);

docker(
  "rejects a false browser claim and records a failure screenshot",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "relay-fail-"));
    writeFileSync(join(dir, "index.html"), "<strong>Still broken</strong>");
    const id = await imageId(runnerImage);
    const check = await browserCheck(
      id,
      id,
      dir,
      execution.parse({
        browser: {
          port: 8000,
          server: "python3 -m http.server 8000 --bind 127.0.0.1",
          expect: "Fixed",
        },
      }).browser!,
      new AbortController().signal,
      mkdtempSync(join(tmpdir(), "proof-")),
    );
    expect(check.verdict).toBe("failed");
    expect(check.detail).toContain("Fixed");
    expect(check.artifact).toBeTruthy();
  },
  130000,
);
