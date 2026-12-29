# Public preview release guide

**Current status – developer alpha.** The repository includes build scripts for macOS. No signed download, verified Homebrew tap, live workspace certification or provider endorsement is implied.

## Preparing a candidate

The source is already public. Start with the [pilot instructions](pilot.md). There is no release upload job. A green workflow covers synthetic checks and ad hoc packaging. It cannot certify a subscription plan or sign a public release.

1. Start with a fresh clone of the reviewed commit, install from the frozen lockfile and run the reproducible checks below. Run `pnpm release:audit` with registry access. Resolve material advisories. Review the [dependency dispositions](notices.md) and the exact staged inventory.
2. Run `pnpm release:kit` with Git, zip and unzip installed. It builds the source archive, offline guide and demo from a clean checkout. The review ZIP in dist contains only the listed review files, a commit manifest and SHA-256 checksums. Test the extracted kit. Share only after reviewing it.
3. Use `pnpm release:status` with the authenticated GitHub CLI. It reads the Kazu-Labs/relay repository and exits nonzero unless private vulnerability reports are enabled, main is protected at this commit and the latest push workflow for it passed. Missing access is unknown and blocks verification. Check the protection rules yourself. Require both offline jobs and pull request review, restrict force pushes and deletions, and agree on who can respond to security reports.
4. Select only architectures you can test. Use an official Node distribution, set up Developer ID and follow the Mac steps below. Ad hoc files always end in `-adhoc.dmg`. Never publish an ad hoc image, an unsigned ZIP, a whole dist directory or a pilot record.
5. On a Mac, set RELAY_APPLE_TEAM_ID to your public 10-character team ID. Run `pnpm release:pilot arm64` or replace arm64 with x86_64. The command verifies the checksum, signing team, Developer ID, notarization ticket and Gatekeeper assessment. It mounts the image read-only to verify the app, executables, build stamp and notice hash. Use only locally built, trusted candidates. The command creates a private JSON record in dist. It refuses to overwrite an existing record.
6. Complete the maintainer checks below. Enter the actual device and client versions, date (YYYY-MM-DD) and only the checks you verified in the record. Retain supporting evidence privately. The record is a human attestation. Do not mark an untested feature as supported. Keep cloud, paid APIs, extra channels, integrations and updates out of launch claims until individually validated.
7. Run `pnpm release:verify arm64` on the release Mac for each target architecture. It repeats the image and repository checks and compares the record with the exact commit, disk hash, version and architecture. Rebuilds require a new record. Publish only after the owner approves the final artifacts, support channel, audience and release notes. The commands never create a GitHub release, change settings or publish the website.

## Configure GitHub as the owner

Use a GitHub CLI session with Administration read/write permission for Kazu-Labs/relay. Run `node scripts/protect.mjs` to inspect status. To enable both settings, run `node scripts/protect.mjs --apply`. The command reads the result back from GitHub. Check for two **Verified** lines. It will not replace existing branch rules.

For the sole maintainer it requires pull requests, up-to-date branches, both GitHub Actions offline jobs and resolved discussions. Rules apply to administrators. Force pushes and deletions are disabled. No outside approval is required until another reviewer is available. Add a reviewer requirement as the team grows. Confirm who will handle reports in GitHub Security. If the CLI lacks permissions, use repository Settings → Branches and Settings → Advanced Security → Private vulnerability reporting as an administrator.

## If a release goes wrong

Pause distribution, disable the affected download or update feed and preserve evidence privately. Tell users to stop dispatch and reconcile incomplete operations. Follow the [rollback procedure](pilot.md#stop-or-roll-back). Revoke compromised credentials at their source. Require a newly verified build before resuming distribution.

## Compatibility and product boundaries

| Surface | Supported design | Validation needed before public preview |
| --- | --- | --- |
| CLI and local dashboard | Node 24.14+, pnpm 11.25.0, Git, one local owner | Real clean Mac installations and supported browser versions |
| Codex | Official App Server, version 0.180.0 contract, verified personal ChatGPT login | Current schema, plan support, provider permission and live continuation |
| Claude Code | Official CLI 2.1.358 contract, structured output and resume. SDK reads local session metadata only | Current flags, programmatic subscription policy, overage controls and live continuation |
| ChatGPT and Claude web | Selected export text can seed separate paid API conversations | Current export formats, model prices and provider retention |
| Slack and Cloudflare | Private Socket Mode DM or signed Worker events and Durable Object | Real installation scopes, app reconnects, sleep and wake, retries, rotation and storage removal |
| Code execution | Trusted Git projects, local Docker Linux containers, offline tools and Chromium | Docker Desktop and project-specific images on supported hardware |

Use a provider's own app for live web account history. Use its official CLI for unrestricted interactive terminal workflows. Relay adds asynchronous Slack control, scoped code execution, review gates and local evidence. It does not mirror consumer chat history, run subscription tools in the cloud, or share accounts.

## Reproducible checks

Run from a clean checkout. Do not put live secrets in CI.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test:cloud
pnpm test:runtime
pnpm runner
pnpm test:docker
CHROME_BIN="$(command -v chromium)" pnpm test:ui
printf 'new Codex Trip | Hello\ncontinue Trip | More\n/exit\n' | RELAY_HOME="$(mktemp -d)" pnpm demo
```

Use the installed Chrome path as appropriate. The Worker command performs a local dry run and Miniflare tests. The runtime test stages production dependencies without optional provider binaries and checks initialization, local support output, provider package exclusion and offline chat. CI includes Linux and macOS jobs. Successful Linux checks do not certify macOS.

## Maintainer validation

1. Review the [provider assessment](provider-review.md), [current provider documentation](architecture.md#contracts-and-release-checks), pricing and permitted personal programmatic use. Confirm the SDK, Node, runner image and all bundled dependency licenses permit the intended distribution. Supply required notices. Keep the official client installations separate.
2. On each target Mac perform a clean install and connect a disposable Slack workspace. Run the [opt-in live tests](../CONTRIBUTING.md#optional-local-subscription-smoke-tests) with approval. Check the login mode in each provider. Verify a second turn resumes the same session. Confirm incorrect billing modes and unavailable sessions fail closed. Use synthetic limit events in automated tests.
3. Use a disposable Git repo. Verify a read-only review, denied writes, approved edits, failed then passing tests, Chromium evidence, unchanged source and patch export. Test duplicates, stale buttons, provider disconnect and restart mid-turn. Any unauthorized change or repeat dispatch blocks release.
4. Put the Mac to sleep. Check one queued subscription request, one response after wake and no unexpected API usage. If authorized, check one metered request against provider records. Test lock, revoke, token rotation, manual retry and teardown.
5. Have independent pilot users set up their own accounts without help. Record exact versions, elapsed setup time, failure points and anonymized results with consent. Never collect provider logs or tokens. Fix blockers and repeat.
6. Review the exact Git tree and release archive for secrets and personal files. Enable private vulnerability reports, branch protections and required checks. Publish only with owner approval.

## Source release

Run `pnpm release:source` from a clean commit to create a source ZIP and SHA-256 file in dist. The script checks release version consistency and rejects common credential patterns and private paths. It archives tracked files from HEAD only. Manually review the file list, media and commit history as well. No upload occurs.

## macOS builds

Use a clean native Mac with Xcode command line tools and an official Node distribution matched to the target architecture. Inspect the Node binary with `otool -L` to rule out local Homebrew runtime paths. Keep distribution builds free of local directories and profiles.

- `pnpm mac:build` creates a checkout-bound ad hoc app for development.
- `pnpm mac:package` builds a local test DMG with Node, the profile-independent CLI, UI and production packages. A new staging folder is used per build. The app downloads a verified temporary npm installer when requested and the wizard can install the official coding clients privately. Git and Docker Desktop still require local installation for repository tasks.
- `pnpm mac:release` requires RELAY_APPLE_IDENTITY set to the Developer ID Application identity, RELAY_NOTARY_PROFILE set to a preconfigured notarytool Keychain profile and RELAY_NODE_LICENSE pointing to the matching Node license. This command sends the signed image to Apple. Run it only with explicit authorization. It signs the nested runtime and app, creates and signs a disk image, requests notarization, staples and validates the ticket, assesses the image and generates a checksum and an architecture-specific cask named `relay-ARCH.rb` in dist.

Before distribution verify the mounted application with Gatekeeper on another Mac, test both official browser sign-ins, Slack pairing and the practice workflow, move it to Applications and test startup after removing the source checkout. Review the generated cask URL and checksum against the actual approved release. Run Homebrew audit and install checks before adding it to a maintained tap. For two architectures combine the generated casks with Homebrew architecture-specific checksums. No automatic background updater runs.

## Upgrade and uninstall

Stop all listeners, quit the menu, and back up private profiles with appropriate encryption. Preserve wanted worktree patches. For source installs update the checkout, install from the frozen lockfile and rebuild. Update both sides of a cloud link. For a future published cask use `brew upgrade --cask relay` and `brew uninstall --cask relay` with the reviewed tap. For manual installs replace or remove Relay.app. Remove login items and launchd services. Uninstall leaves private data in place. Follow [security cleanup](../SECURITY.md#storage-and-incident-response) and [cloud removal](modes.md#switching-and-removal). Do not delete a profile containing the only copy of wanted work.

## 0.6 pilot checks

Verify the [paired agent flow](workflows.md) using two disposable accounts or your own eligible subscriptions. Confirm a stale reviewer cannot overwrite a later revision. Exercise the [optional integrations](integrations.md) only with owner authorization. Test unpublished sample repositories, private bot identities, subscription caps, an expired preview and attempted cross-project access. Review the precise files the GitHub draft would publish. Do not authorize a public push during a private pilot. Test a restored checkpoint against the original worktree before relying on it.

### Private cross-built preview

The portable ZIP uses a small Go Finder launcher and opens the same local dashboard. The Swift menu and Apple signing pipeline are specific to the Mac-built DMG. From Linux with Go, tar, zip and Chromium, run the normal frozen install, `pnpm build` and `npm ci --prefix runner --ignore-scripts`. Place the official Node v24.22.3 darwin-arm64 and darwin-x64 tar.gz archives in a separate staging directory. Run `node macos/preview.mjs arm64 /path/to/staging` and repeat with `x64`. The script checks the pinned SHA-256 before extraction, stages production packages and npm, tests the JS runtime on the build host and produces a ZIP with a checksum. The ZIP has no Apple Developer ID or notarization. Keep it out of the public release pipeline. Verify first launch, credentials, Gatekeeper, signed components and the full wizard on real target devices before distribution.

## Optional updates for the signed Mac menu build

Use an audited, properly signed Sparkle 2 distribution suitable for Developer ID redistribution. Set RELAY_SPARKLE_DIR to the absolute directory containing Sparkle.framework. Set RELAY_UPDATE_FEED to an architecture-specific HTTPS appcast XML URL, RELAY_UPDATE_PUBLIC_KEY to the base64 Ed25519 **public** key from Sparkle’s key tooling and RELAY_BUILD_NUMBER to a strictly increasing positive integer. Keep the signing key in the release owner’s Keychain. Updates are optional. Omit all updater settings to build without the framework.

Run the existing authorized Developer ID signing and notarization process on macOS. Generate the appcast and update signatures using the matching official Sparkle tools against the final stapled disk images. Verify Gatekeeper, nested helper signatures, update prompts, a successful upgrade from the previous signed release and rejection of a modified download in a private staging feed. Test with active jobs and profile recovery before enabling an update feed. The menu allows separate opt-in checks and automatic installation. No feed or artifact is published by the build. The ZIP preview has no Sparkle integration.

### Staging signed updates

On the release Mac, run `pnpm mac:preflight` with the signing settings above. This checks the local identity, Node license, Xcode tools and optional Sparkle tools and Keychain public key. It does not contact Apple's notary service. With Sparkle enabled, keep the matching `bin/generate_keys` and `bin/generate_appcast` beside the framework in the same distribution. The default Sparkle Keychain account must match the configured public key.

After signed DMG validation, `pnpm mac:release` stages the final disk image and a signed single-build feed in a fresh architecture-specific directory under `dist`. The download URL is relative to the configured feed directory. Check the increment against the last published build, stage the DMG beside the feed and validate an upgrade privately before publishing anything. This process neither updates an existing multi-version feed nor uploads to a release host.
