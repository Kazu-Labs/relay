# Contributing

Use Node 24.14+ and the pinned pnpm. Install with `pnpm install --frozen-lockfile`. Try `pnpm demo` with no credentials. Make one small change at a time, add a failing regression test first, then run `pnpm check`. Use `pnpm format` before review.

A useful change describes the owner's message, the exact state before it arrives and the observed outcome. Cover retries and restarts for side effects. Use temporary Git repositories and synthetic credentials. Never upload real traces.

## Isolated execution suite

With Docker available run `pnpm runner` then `pnpm test:docker`. This uses synthetic provider responses with real terminal commands, Git, Node tests, Chromium and a private app server. Network access is needed to build the runner. Never enable live tests in CI.

## Optional local subscription smoke tests

Only run with permission to consume subscription allowance, after official login. Set no Chief key in the shell. These tests create isolated sample repositories and fresh databases, retain local worktrees, and use the official local login profile. Run one provider at a time.

```sh
RELAY_LIVE=codex pnpm exec vitest run src/live.test.ts
RELAY_LIVE=claude pnpm exec vitest run src/live.test.ts
```

For a manual release check, pair a disposable Slack workspace and use only test projects. Start both agents. Reply to the older report, double-click an action, try a stale decision, pause one project, restart, and check both session IDs and the original checkout. Verify behavior under an exhausted allowance. Wrong-session writes, unauthorized actions, duplicate dispatch and false receipts block release.

## Dashboard and Worker checks

Run `pnpm build` and `npm ci --prefix runner --ignore-scripts --no-audit --no-fund`. Set CHROME_BIN to a local Chromium executable and run `pnpm test:ui`. Set RELAY_SHOTS to an existing private output directory to capture the disposable workspace. Use only simulated data in documentation. Run `pnpm test:cloud` for local Worker emulation and `pnpm test:runtime` for the packaged JavaScript dependency check. See the [release guide](docs/release.md) for Mac-only steps.
