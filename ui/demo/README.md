# Relay interactive demo

Open index.html directly or run `pnpm demo:web` from the repository root. Use `pnpm demo:build` to generate dist/Relay-demo.html for offline review. There are no runtime dependencies outside this folder. The dashboard-only link is added by the authenticated local demo server.

The simulated DM opens with Atlas waiting for approval and Folio already approved. Each project has its own timer, controls and browser checks. The reader and cart checks exercise DOM controls locally. Try a new chat, reply to a recent conversation, or type `new Codex Beta | Plan a launch` and then `continue Beta | What’s the first step?` in the DM.

Messages and agent responses are local examples. Each thread keeps its draft and the last 60 messages in this tab. Restarting or refreshing clears the demo. No input goes to Slack or a model. Run `node tests/tour.mjs` for the standalone browser tests.

Inter and Newsreader Latin variable fonts are distributed via Fontsource 6.0.0 under the SIL Open Font License. See inter-license.txt and newsreader-license.txt. The Claude and OpenAI mark paths come from Simple Icons 13.21.0 (CC0). Product names and marks belong to their respective owners and identify the supported integrations.
