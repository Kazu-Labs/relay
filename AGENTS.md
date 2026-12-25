# Working on Relay

Use the existing checkout. Install with pnpm install --frozen-lockfile. Run pnpm check and test the terminal demo with a fresh temporary RELAY_HOME. Keep provider fixtures synthetic. Never run live tests, send Slack messages, use paid calls or publish without owner authorization.

Keep decisions, audit entries and commands transactional. A model may propose work but cannot authorize it. Preserve the separation between subscription workers and the dedicated Chief key. Treat unknown authentication as a stop condition. Do not replace missing sessions or silently replay uncertain commands. Update the architecture and acceptance tests when changing a protocol or policy. No secrets, personal logs, exported histories or database files belong in Git.
