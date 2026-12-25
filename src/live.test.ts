import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { mode } from "./auth.js";
import { handle } from "./router.js";
import { Store, uid } from "./store.js";
import { Worker } from "./worker.js";
import { git, register } from "./workspace.js";

// Explicit opt-in only. This never posts to Slack or targets a registered repository.
for (const agent of ["codex", "claude"] as const) {
  it.skipIf(process.env.RELAY_LIVE !== agent)(
    `live subscription round trip · ${agent}`,
    async () => {
      expect(mode(agent)).toBe("subscription");
      expect(process.env.RELAY_OPENAI_API_KEY).toBeFalsy();
      const root = mkdtempSync(join(homedir(), "relay-smoke-"));
      const db = new Store(root, process.env.RELAY_HOME || join(homedir(), ".relay"));
      const repo = mkdtempSync(join(tmpdir(), "smoke-"));
      git(repo, "init", "-b", "main");
      writeFileSync(join(repo, "README.md"), "The project mascot is a yellow bicycle.");
      git(repo, "add", ".");
      git(
        repo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.org",
        "commit",
        "-m",
        "test",
      );
      const p = register("Smoke", repo);
      db.put("project", p.id, p);
      const w = new Worker(db);
      async function send(text: string) {
        await handle(db, { id: uid(), text, received: Date.now() });
        w.tick();
        await w.idle();
        const t = db.all("task")[0];
        expect(t.state, t.report).toBe("review");
        return t;
      }
      const t = await send(`Ask ${agent} to review Smoke. Identify the mascot.`);
      expect(t.report).toMatch(/bicycle/i);
      const resumed = await send(`Make it shorter ${t.id}`);
      expect(resumed.session).toBe(t.session);
      expect(resumed.revision).toBe(2);
      db.db.close();
    },
    1250000,
  );
}
