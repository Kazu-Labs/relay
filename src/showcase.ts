import { createChat } from "./chat-core.js";
import { move } from "./state.js";
import { type Store, uid } from "./store.js";
import { register } from "./workspace.js";
export function showcase(db: Store) {
  for (const [i, name] of ["Atlas", "Sundial", "Forma"].entries()) {
    const p = register(name, db.root, true);
    p.writes = i === 0;
    p.agent = i === 1 ? "claude" : "codex";
    db.put("project", p.id, p);
  }
  const rows = [
    ["atlas", "Refine the mobile checkout", "approval"],
    ["sundial", "Review the invite flow", "review"],
    ["forma", "Diagnose delayed notifications", "running"],
    ["atlas", "Check keyboard navigation", "queued"],
    ["sundial", "Verify account recovery", "accepted"],
    ["forma", "Review dashboard changes", "review"],
  ] as const;
  for (const [i, [project, text, state]] of rows.entries()) {
    const id = `R-${12345678 + i * 34567}`;
    const now = Date.now() - (i + 1) * 240000;
    const completed = state === "review" || state === "accepted";
    move(
      db,
      {
        id,
        project,
        brief: [text],
        agent: project === "sundial" ? "claude" : "codex",
        state,
        epoch: 0,
        revision: 1,
        mode: "subscription",
        write: state === "approval",
        dir: "",
        files: [],
        criteria: [text],
        created: now,
        updated: now,
        elapsed: 0,
        corrections: 0,
        report: completed
          ? "Simulated review complete. Check the proposed changes before accepting."
          : undefined,
        evidence: completed
          ? [{ check: "Browser verification · simulated", verdict: "passed" }]
          : [],
      },
      state,
    );
    db.put("task", id, { ...db.get("task", id)!, updated: now });
  }
  for (const [provider, title, question, answer] of [
    [
      "codex",
      "Checkout",
      "How do we make checkout easier?",
      "Keep the cart summary visible and show delivery costs before payment.",
    ],
    [
      "claude-code",
      "Invitations",
      "What should we check before launch?",
      "Test expired invites, duplicate requests and screen reader labels.",
    ],
    [
      "chatgpt",
      "Launch plan",
      "Which pricing experiment comes first?",
      "Start with one clear monthly plan and measure trial conversion.",
    ],
    [
      "claude",
      "Release notes",
      "Draft a release note.",
      "You can now pick up a conversation from any device.",
    ],
  ] as const) {
    const c = createChat(provider, title),
      id = uid();
    db.put("conversation", c.id, c);
    db.put("turn", id, {
      id,
      conversation: c.id,
      text: question,
      answer,
      state: "done",
      at: Date.now(),
    });
  }
  db.log("demo-start", "offline");
}
