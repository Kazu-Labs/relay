# Pilot delivery
- [x] Foundation · Node 24, strict TypeScript, local SQLite migration and owner pairing
- [x] Worker and terminal
- [x] Slack and providers
- [x] Recovery and routing
- [x] Reasoning and evidence
- [x] Offline build, lint, type checks and acceptance tests
- [x] Docker shell and independent Node and Playwright verification with fixture providers
- [ ] Signed-in Codex and Claude subscription smoke tests
- [ ] Live Responses billing and Slack scope, action and delivery checks
- [ ] Mac Keychain, launchd and real-device pilot
- [x] Browser and queue tests for subscription chat, duplicate requests, stale drafts, billing changes and recovery with simulated providers
- [x] Local dashboard and mobile layout tests against a simulated workspace
- [x] Worker emulation with signed fixtures, duplicate delivery, handoff, revocation and reconnect
- [x] Budget, retention, access and dispatch-lock regression tests
- [x] Staged production JavaScript dependency smoke test on Linux
- [x] Offline support export, dependency inventory and exact-build pilot record tests
- [ ] Verify [repository protections and signed images](docs/release.md#preparing-a-candidate) against the exact candidate
- [ ] Confirm current platform terms and review redistribution licenses
- [x] Swift app build and ad hoc DMG packaging on GitHub's macOS runner
- [ ] Developer ID signing, notarization, clean install, update and uninstall on physical Macs
- [ ] Private beta and release-owner review per [release guide](docs/release.md)

## 0.6 verification

- [x] Desktop and mobile wizard flows with simulated Slack and provider logins
- [x] One-use OAuth callback, draft delivery, withdrawal and stale approval tests
- [x] Project discovery, ambiguous follow-ups, review actions and separate-copy restoration
- [x] Private memory, sharing, revocation and provider-specific prompt tests
- [x] Real isolated patch, second read-only worktree, Chromium capture and recovery checkpoint with synthetic agents
- [x] Nine dashboard views and guarded sharing dialog in Chromium
- [x] Scheduling, receipt, fixture integration and cloud forwarding checks
- [ ] Real subscription pair, representative projects and account billing audit
- [ ] Validate optional providers, bot platforms, GitHub draft delivery and transcription on target devices

## Outcomes and private routing

- [ ] On a fresh personal profile, verify the wizard’s setup milestones against an actual paired DM, local subscription logins and a disposable practice project. Time the cold install separately from the warm start.
- [ ] Verify the audit, separate implementation approval, independent review and acceptance on an isolated fixture. Change the project, stop Relay and replay an old button. Confirm no second dispatch.
- [ ] Preview a handoff, change the source chat and confirm rejection. Check that a saved suggestion is private and editing removes grants.
- [ ] Confirm each named machine sees only its queue. Take one offline, reply to its chat thread and verify the request waits. Remove its key and confirm rejected access.
- [ ] Inspect each optional source with test-only credentials. Verify request scopes, redirects, redaction, failed access and disconnect behavior. Exercise an offline sandbox module and confirm it cannot access the project or network.
- [ ] Run `pnpm docs:build` and `pnpm test:ui`. Verify mobile navigation, keyboard search and all manual instructions before publishing.
