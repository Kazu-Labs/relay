import { ChatQueue } from "./chat-core.js";
import { runClaude } from "./claude.js";
import { runCodex } from "./codex.js";
import { verifyImport } from "./imports.js";
import type { Store } from "./store.js";

export * from "./chat-core.js";
export class Conversations extends ChatQueue {
  constructor(db: Store, demo = false) {
    super(db, demo, async (c, prompt, hooks) => {
      if (c.source) await verifyImport(db, c);
      const run = c.provider === "codex" ? runCodex : runClaude;
      return (await run(db, c, prompt, hooks)).summary;
    });
  }
}
