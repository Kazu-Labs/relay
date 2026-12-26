# Relay interactive demo

Open index.html directly or run `pnpm demo:web` from the repository root. Use `pnpm demo:build` to generate dist/Relay-demo.html for offline review. There are no runtime dependencies outside this folder. The dashboard-only link is added by the authenticated local demo server.

The cart and reader are deterministic examples. Their checks exercise DOM controls locally. The demo never sends input to Slack or a model. Restarting, switching examples or refreshing clears the current task.

Inter and Newsreader Latin variable fonts are distributed via Fontsource 6.0.0 under the SIL Open Font License. See inter-license.txt and newsreader-license.txt. The Claude and OpenAI mark paths come from Simple Icons 13.21.0 (CC0). Product names and marks belong to their respective owners and identify the supported integrations.
