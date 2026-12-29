# Changelog

## 0.6.0-alpha.1 · Unreleased

- Isolated the Mac pilot, added a repository protection helper, stopped dispatch on provider spending signals and excluded all six previous notice exceptions from app packages.
- Added offline support report previews, Slack-only Keychain access and optional local Claude session metadata installation. Added release kit checksums, app dependency inventories and signed-image pilot verification.
- Added subscription chats to the Mac dashboard with Slack replies, draft protection, project and status filters, and confirmed recovery for stopped messages. Slack Home and the decision inbox now surface stalled chats.
- Added subscription launch plans with an audit, implementation approval and independent review, previewed chat handoffs and a decision inbox.
- Added mobile review cards, observed risk alerts, private note suggestions, timeline search, focus controls and setup evidence.
- Added named workers, seven opt-in read-only adapters, a Docker plugin protocol and a searchable offline field guide.

- Added a Mac setup wizard with subscription checks, optional Slack OAuth, a guided practice task and connection diagnostics.
- Added Slack Home, project aliases, conversational follow-ups, task drafts with delivery tracking and withdrawal, and reconnect notices for delayed Mac requests.
- Added repository discovery, workflow suggestions, project preferences and optional approval for read-only tasks.
- Added local result reviews with independent reports, automated checks, patch comparisons and restoration to a separate worktree.
- Added release preflight checks and optional signed Sparkle update feed staging. Developer preview ZIPs remain unsigned.
- Updated the isolated browser runner to Playwright Core 1.66.1 and the GitHub Actions workflow to Node 24-compatible actions.
- Added private notes with revision-bound destination grants, context inspection, and dashboard controls.
- Added two-agent subscription workflows, exact patch review, scoped feedback, advisory routing and read-only schedules.
- Added opt-in Chromium recordings and comparison images, patch checkpoints, project insights, task metrics and richer daily briefings.
- Added experimental GitHub, local voice, Ollama, explicit paid Gemini CLI, local plugin, Telegram, Discord and Teams integrations.
- Added a one-command source installer, nine-view browser tests and a fixture-based evaluation suite.

Rebuild the runner and deploy matching Worker code if using cloud mode. Existing profiles start with empty memory and no schedules. Optional credentials remain unset by default. No hosted execution account is required.

## 0.5.0-alpha.1 · Earlier preview

- Added a loopback dashboard, disposable demo, guided profile setup, Mac menu integration and a silent tour.
- Added conversation search, contextual continuation, explicit cross-provider previews, transcript removal and optional retention.
- Added a shared estimated daily USD ceiling for paid chats and Chief requests per profile. Unconfirmed receipts keep their reservations.
- Added persistent dispatch locks, Mac link revocation, project access changes, connection health, private diagnostics and briefings.
- Added package staging checks, Mac disk image tooling and a signing and notarization path for release maintainers.

Update the Mac and Worker together before using stop propagation and Mac answer handoffs. Preserve a private backup before upgrading. New flags are optional. Existing history remains until removed. Rebuild the menu app after moving the source tree or changing the Node installation.

## 0.4.0 · Pilot

Introduced Mac idle-sleep prevention, the native menu and cloud-assisted Slack delivery with optional API conversations and a sleeping-Mac queue.

## Earlier pilot work

Added Slack pairing, subscription agents, Git worktrees, isolated shell and browser checks, explicit approvals, conversation resumption, selected imports and optional SSH delivery.
