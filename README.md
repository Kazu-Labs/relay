<img src="ui/mark.svg" alt="" width="58">

# Relay

**Developer alpha · 0.6.0-alpha.1** &nbsp; [60-second tour](docs/media/relay-tour.mp4) · [Field guide](docs/field-guide.md) · [Setup guide](docs/controls.md) · [Release status](docs/release.md) · [Roadmap](ROADMAP.md)

**One Slack DM for Codex, Claude Code, OpenAI and Claude.** Choose whether to keep your Mac awake or let Cloudflare handle Slack while it sleeps.

![Relay DM showing project updates for Atlas and Folio alongside recent Codex and Claude Code chats](docs/media/guided-demo.png)

## Start here

- **Just looking?** [Watch the tour](docs/media/relay-tour.mp4) or [try the offline demo](#try-it-without-accounts). No Slack workspace or paid API keys required.
- **Trying Relay with your subscriptions?** Check [provider eligibility](docs/provider-review.md), then run `node scripts/setup.mjs pilot` on your Mac for the [isolated pilot](docs/pilot.md). Choose Codex or Claude Code. ChatGPT and Claude API chats are separately billed. Subscription work waits for your Mac to reconnect when it sleeps.
- **Having trouble?** Use **Safety → Preview support report** or `relay support`. Review the file locally. Follow [SECURITY.md](SECURITY.md) for sensitive issues.

Source is public. Signed Mac downloads are pending [release verification](docs/release.md). Keep Gatekeeper enabled.

## Take a project from chat to review

In a paired DM, try `Get Oak ready for launch by Friday`. Relay prepares an audit plan for a registered writable project. Inspect the plan, accept the audit, then approve a separate isolated change. The second subscription worker reviews eligible patches. Dates are guidance. You control acceptance and publishing.

- Ask `What happened while I was away?` or `inbox` for the latest decisions and recorded risks.
- Send `handoff C-ID to codex on Oak | Implement the layout` to preview a chat excerpt before authorizing project work.
- Review suggested notes in Memory. Search `timeline oak | checkout` or open Activity. Run `relay readiness` for observed setup progress.
- Use `devices` and `on studio | status` with separately authenticated workers. A sleeping machine queues work until it reconnects.
- Connect optional read-only sources in Setup or build an offline Docker plugin using [the example](sdk/sandbox.mjs).

See the [field guide](docs/field-guide.md) for permissions, billing and step-by-step examples.

### From your phone

After pairing, send **home** in your Slack DM or open **Apps → Relay → Home**. The local listener shows decisions first, followed by active work, completed results, recent chats and projects. When you open the native Home tab, Relay refreshes it on activity for ten minutes.

- **New chat** starts a Codex or Claude Code conversation without project access. Choose **Continue** to reopen one and reply in the thread. Try “Continue what we discussed yesterday” if you forgot its name.
- **New task** starts with read-only access. To change code, choose **Propose changes** or add an independent reviewer. Read and approve the plan in Messages.
- **View in DM** opens a task. You can request a second opinion on eligible patches, ask for a reminder or review the results. Ask “What needs my attention today?” to return.

Opening Home and looking up chats use no model allowance. New forms use subscriptions only. The cloud-assisted `home` command shows a text summary and Mac queue status. See [Slack setup and upgrades](docs/setup.md#slack-socket-mode).

### A day with Relay

Try **Overview → Diagnose and repair** to check sign-ins, Slack and Docker. **Setup → Personal preferences** controls notifications and optional extra approval.

Choose [**New chat**](docs/mac-wizard.md#chat-from-your-mac) on your Mac to ask Codex or Claude Code a question. The answer appears on your Mac and in your paired Slack DM. Reply in either place. If the conversation stops, open **Tasks → Needs you** to inspect the waiting message alongside project decisions. API chats are read-only in the Mac dashboard.

In the Mac dashboard, open **Projects → Choose folder… → Review setup** or clone a trusted public GitHub repository. Check the proposed commands and add the project read-only. Choose **Checks → Run checks** to try the tests and browser steps in Docker without spending subscription allowance. Use **Find repositories** to scan a parent folder. Choose [**Draft task**](docs/mac-wizard.md#start-a-task-from-your-mac) to send a preview to your Slack DM. Try **Suggest workflow** before sending to choose a subscription and access level. Start a read-only task there, request approval for changes, or dismiss it. [Track delivery](docs/mac-wizard.md#track-or-withdraw-a-slack-draft) or withdraw an unstarted request in **Tasks → Slack drafts**.

Open **Context** to give the project a short alias such as *website*. Then try these messages in your paired Slack DM.

| Send | What happens |
| --- | --- |
| How’s everything going? | Shows open work and recent outcomes across projects, followed by the next decisions. |
| Keep working on the website | Resumes one matching paused subscription task or asks which task you mean. |
| Actually, make it simpler | Prepares a revision for a matching result. Review the new approval before the writer runs. |
| Which version was better? | Compares recorded checks for the last two saved changes and explains when the evidence is inconclusive. |
| Let’s work on my website | Shows recent work, project goals and a subscription recommendation. Pick a project if several match. |
| Remember that we prefer simple backgrounds | Saves a private project note. Use Memory on the Mac to edit or share it. |
| Fix the heading | With an active project, opens a draft to review before sending. Changes still need approval. |
| Have Claude double-check that | Offers a second opinion on a suitable Codex patch. Confirm before sharing. |
| Go with the first version | Offers a separate copy from a saved checkpoint. The original stays intact. |
| What should I focus on today? | Ranks open decisions and links back to the reports. |

Check **Tasks → Compare screenshots** on the Mac for configured browser tests. Optional [GitHub releases](docs/integrations.md#release-a-reviewed-change) support draft PRs, trusted preview links, deployment requests and rollback. Only enable these for a repository you control.

### Use Relay.app on a Mac

The [Mac setup wizard](docs/mac-wizard.md) checks your clients, offers a private install, opens subscription sign-ins, connects Slack and prepares a practice task with Docker and Chromium. Fresh Mac app profiles have a $0 daily API budget. Developer previews require validation on real Macs before a signed release.

### Try it without accounts

Open [the interactive demo](ui/demo/index.html) in a browser from a local checkout. Choose **New chat → Test strategy → Start chat**. While you chat, Relay flags a bug in Folio. Open the update, try dark mode, then use **DM** to return to your conversation. To see two agents collaborate, choose **Atlas → Approve & run** and try changing the cart quantity. Messages and agents are simulated. The examples and checks run in your browser.

Run `pnpm docs:build` to generate the searchable offline guide at `dist/Relay-guide.html`. Run `pnpm demo:build` for a self-contained HTML file at `dist/Relay-demo.html`. For a local web preview, run `pnpm demo:web` and open http://localhost:3000. This serves only static demo assets. See [demo boundaries](docs/controls.md#guided-demo).

To tour the full application from the source directory with Node 24.14+ run

```sh
node scripts/setup.mjs
```

This installs the pinned dependencies, builds Relay and starts a disposable local dashboard. Open the private address printed in your terminal. On macOS it opens automatically. Select **Explore the full demo workspace** below the tour to try Memory and Workflows. For an interactive terminal simulation run `pnpm demo` with pnpm 11.25.0.

### Two subscription agents, one review

```text
remember pine | Keep checkout usable without a mouse.
memory share M-ID claude-code,codex
memory confirm CODE
team pine claude then codex | Improve keyboard navigation and add regression tests.
```

Replace the example project ID, note ID and confirmation code. After your approval the writer works on isolated files, Relay runs the registered checks and the second agent reviews a separate read-only copy of the same patch. Ask for another revision or inspect the result and accept it. Publishing a draft PR requires a separate GitHub confirmation.

[Memory and team workflows](docs/workflows.md) · [Schedules and checkpoints](docs/workflows.md#automation-and-briefings) · [GitHub, voice, local models, plugins and other messengers](docs/integrations.md)

![Plan a subscription team in Relay](docs/media/workflows.png)

### Connect your own workspace

[Choose a mode and set up the menu bar](docs/modes.md) · [Dashboard setup and recovery](docs/controls.md)

Use `node scripts/setup.mjs awake` on a Mac or `node scripts/setup.mjs cloud` for a separate cloud-assisted profile. No hosted Relay account is required. Read the [security model](SECURITY.md) before connecting real projects.

| Mode | Start | While your Mac sleeps |
| --- | --- | --- |
| Keep Mac awake | `pnpm relay start --mode awake` | Prevents idle sleep. Closing the lid can still disconnect Slack. |
| Cloud-assisted | `pnpm relay start --mode cloud` | Cloudflare handles API chats and queues Mac work until reconnection. |

Use `pnpm relay init --mode awake` or `pnpm relay init --mode cloud` for first setup. The cloud option requires a one-time Worker deployment and [its own Slack configuration](slack-cloud-manifest.yaml). Local Socket Mode remains the default. A private always-on host is still supported.

[Set up the always-on listener, billing and imports](docs/conversations.md) · [Slack app manifest](slack-manifest.yaml)

```text
new Codex Roadmap | What should we ship first?
new Claude Code Review | How would you test a failing webhook?
continue Roadmap | Give me a two-week plan
conversations
```

Reply in a Slack thread or use the conversation name or ID. Codex and Claude Code use official subscription logins by default. The optional `new ChatGPT` and `new Claude` commands use separately billed APIs. Relay can link native CLI sessions on their original host and import selected web chat text from exports. API conversations are independent of live ChatGPT and Claude website histories. A Mac-only request can wait in a private queue until the Mac reconnects.

## Coding tasks

> **You** · Have Claude review Ichinichi. Also ask Codex to investigate Hima Games without editing anything.<br>
> **Relay** · Two tasks queued, each with a separate Git worktree.<br>
> **You** · What needs my attention?<br>
> **You, replying to the earlier Ichinichi report** · Make it shorter and keep the smaller type.

Illustrative conversation. Relay remembers which session produced a report. Each reply targets a specific revision. Ambiguous decisions stay open. Accepting work never merges, publishes or deploys it.

**Personal developer alpha · MIT · Node 24 · TypeScript · SQLite**<br>
[Mac setup](docs/setup.md) · [How it works](docs/architecture.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Pilot checklist](CHECKLIST.md)

## First five minutes

From this checkout with Node 24.14+ and Git installed:

```sh
npm install -g pnpm@11.25.0
pnpm install --frozen-lockfile
pnpm build
pnpm demo
```

The terminal demo uses simulated agents, real routing, real SQLite and separate history in .relay/demo for pnpm demo. No network, Slack or keys required. Try the following lines one at a time.

```text
new Claude Code Launch | Plan a launch
continue Launch | Shorten the plan
conversations
Ask Claude to review Ichinichi
Ask Codex to investigate Ridge Runner
Looks good, go ahead.
Go with B for Ichinichi. Pause Denwa.
Ask Codex to review Hima and fail verification
/restart
status
/exit
```

Ask for a **question** in two reviews to simulate blocked work. Include **disconnect** to simulate a lost session. Try “Have Codex improve Ridge Runner” for a write approval. Copy the exact approval command Relay prints. Restart the demo to continue a previous conversation or use a new RELAY_HOME for a fresh one.

## Run real agents

Use Docker Desktop in Linux container mode, then build the local toolchain and test it.

```sh
pnpm runner
pnpm test:docker
```

Codex and Claude Code get an interactive command loop in an isolated project copy. They can inspect files, run scripts, see failures, change code and rerun tests. Your provider logins stay on the machine running the task. Relay independently runs the checks you register, including a real Playwright browser when configured. See the [execution guide](docs/execution.md) for permissions, offline dependencies and existing projects.

## Connect your Mac

Run from the checkout. The shell function below lasts for this terminal. The [setup guide](docs/setup.md) includes Slack, Keychain, billing, recovery, and launchd instructions.

```sh
export RELAY_CLI="$PWD/dist/cli.js"
relay() { node "$RELAY_CLI" "$@"; }
relay init
relay login codex
relay login claude
# Configure ~/.relay/.env and Slack before continuing
relay doctor
relay project add "Hima Games" "$HOME/Code/hima" --alias Hima "Ridge Runner"
relay project add Ichinichi "$HOME/Code/ichinichi" --agent claude --write --test "node --test"
relay start
```

In a second terminal in the checkout run `node dist/cli.js pair`. Send only the displayed code in a private DM to the app. Start with **Ask Codex to review Hima Games, read-only.**

### Who pays for each call?

| Component | Default authentication | Reporting |
| --- | --- | --- |
| Chief of Staff | Dedicated OpenAI Responses API key | Input and output tokens, estimated cost at configured rates |
| Codex | Official App Server with ChatGPT login | Login and available rate windows |
| Claude Code | Official Claude Code CLI with Claude.ai login | Login and any limit events the CLI reports |
| ChatGPT chat | Optional, separate OpenAI Responses API key | Calls, tokens, estimated cost |
| Claude chat | Optional, separate Anthropic Messages API key | Calls, tokens, estimated cost |

Configure [estimated daily spending limits](docs/controls.md#control-spending) with RELAY_DAILY_USD and RELAY_RATES. Use `relay usage` or ask “How much have we spent today?” Unknown quotas stay unknown. The default workers receive no API keys. A limit holds the task until you act. Check subscription overage settings with both providers before use. Relay cannot inspect invoices or guarantee how a provider bills a subscription.

### From the phone

| Send in the DM | Effect |
| --- | --- |
| briefing | Summarizes decisions, recent reviews, checks and quiet projects |
| search pricing | Searches titles and stored messages in this profile |
| continue the Codex session about pricing &#124; Revise the plan | Continues a unique match |
| handoff C-12345678 to Claude &#124; Review this | Previews the paid destination and exact excerpt for confirmation |
| emergency stop | Holds dispatch until manually unlocked |
| What needs my attention? | Lists open reviews, questions and failures |
| Pause Hima | Holds the project queue and requests active stops |
| Resume Hima | Releases the queue. Resume paused tasks individually |
| rules Ichinichi | Lists project rules |
| rule add Ichinichi &#124; Keep the editor usable offline | Saves an owner instruction |
| rule edit Ichinichi &#124; 1 Allow offline drafts | Revises rule 1 |
| rule remove Ichinichi &#124; 1 | Removes rule 1 |
| goal Ichinichi &#124; Ship private beta | Sets the current goal |
| prioritize Ichinichi | Raises queue priority |
| details R-12345678 | Shows report, evidence and elapsed time |
| diff R-12345678 | Sends a short patch excerpt to Slack |
| accept R-12345678 | Records acceptance and preserves evidence gaps |
| reassign R-12345678 to Claude | Starts a separate task from the brief when Codex is at capacity |

Use a real task ID. Decisions expire after 24 hours. Use a report thread or a task ID to remove ambiguity.

### Review locally

A writing turn requires both local write authorization through Projects or `--write` and approval of the task revision. The agent can run arbitrary offline commands in a staged copy. Relay imports validated text changes into its own worktree. Changes stay uncommitted under `~/.relay/work/R-…`. Export a reviewed patch after acceptance. Supply a new path and inspect the patch before applying it.

```sh
relay task show R-12345678
relay task diff R-12345678
relay task patch R-12345678 "$HOME/ichinichi.patch"
git -C "$HOME/Code/ichinichi" apply --check "$HOME/ichinichi.patch"
# Only after reviewing the patch and checking the destination
git -C "$HOME/Code/ichinichi" apply "$HOME/ichinichi.patch"
```

## What the pilot can prove

The offline suite exercises real SQLite, Git worktrees, patch export, both CLI protocols with local fixtures, mocked Slack delivery, simulated Mac disconnects, import fixtures and both API clients with mocked transports. Run `pnpm test:cloud` to bundle the Worker locally and exercise signed Slack events, alarm processing, text import and Mac reconnection with Miniflare. Outbound requests terminate at local fixtures. Live subscription dispatch, Slack workspace delivery, API billing and macOS operation require separate validation.

The Docker suite tests read-only enforcement, real shell commands, a failing test followed by a fix, and passing and failing Chromium assertions. Provider messages are simulated. Command success describes the registered command, and browser evidence describes one desktop viewport. Review the code and the tests before applying anything. Use a trusted, non-sensitive test repo first.
