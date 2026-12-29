# Personal setup on macOS

For idle sleep prevention or serverless access while this Mac sleeps, see [the operating mode guide](modes.md). For a self-managed always-on host see [the conversation guide](conversations.md).

## Prerequisites and sign-in

Use a logged-in Mac account, Git with worktree support, Node 24.14+ and pnpm 11.25.0. Build as in the [quick start](../README.md). This guide uses `relay` for `node /absolute/path/to/relay/dist/cli.js`.

The local contracts were inspected with Codex 0.180.0 and Claude Code 2.1.358. Check provider terms and supported versions before using a subscription. Install the official tools if needed.

```sh
npm install -g @openai/codex@0.180.0 @anthropic-ai/claude-code@2.1.358
codex --version
claude --version
relay init
relay login codex
relay login claude
```

Choose ChatGPT in the Codex browser flow. Relay uses a dedicated CODEX_HOME under ~/.relay/codex-subscription, then reuses that official login. A login in another Codex profile does not transfer. Claude uses its ordinary local Claude.ai profile. If already signed in to Claude, check `claude auth status --json` locally before deciding whether to sign in again. Never paste account status, OAuth tokens or keys in a DM or issue.

Relay expects personal ChatGPT Plus/Pro and Claude Pro/Max login metadata. Unknown plans, providers or auth methods block dispatch. Keep profiles free of custom model endpoints, plugin servers and account overrides. Disable provider-side extra usage and automatic credit purchases if you want a strict subscription allowance. Relay never consumes a reset credit on your behalf. Login verification cannot establish whether provider-side overages are enabled.

## Build the sandbox

Install Docker Desktop and start it with a local Unix socket. From the checkout run `pnpm runner` then `pnpm test:docker`. The image build downloads the toolchain. Task containers run offline. [Set test commands, browser assertions and project dependencies](execution.md) before your first real session. If upgrading from 0.1, configure each project locally and start new tasks.

## Slack Socket Mode

1. At [Slack apps](https://api.slack.com/apps), choose **Create New App → From a manifest**, select your workspace, select YAML and paste [slack-manifest.yaml](../slack-manifest.yaml). Review and create.
2. In **Basic Information → App-Level Tokens**, generate one app token with **connections:write**. Save it as SLACK_APP_TOKEN (xapp-).
3. Confirm **Socket Mode**, **Interactivity**, **App Home → Home Tab** and the writable **Messages Tab** are enabled. Subscribe to the bot events **message.im** and **app_home_opened**. The manifest uses **im:history** for DMs and **chat:write** to send and update reports. No public webhook or user token is required.
4. Under **OAuth & Permissions** install the app to that workspace. Save the bot token as SLACK_BOT_TOKEN (xoxb-). Optional private uploads need **files:write** and reinstallation. Share only a reviewed image or clip with `relay task share TASK_ID /absolute/path/clip.mp4`. Delivery uses the paired channel.
5. Put the two Slack tokens and, optionally, RELAY_OPENAI_API_KEY in ~/.relay/.env, or configure Keychain below. Use a dedicated OpenAI project key with Responses access and your chosen billing account. An API call can cost money even with a ChatGPT subscription. Available credits are handled by OpenAI. Without a Chief key only deterministic routing and local reviews are available.
6. Run `relay doctor`. Register the root of each trusted repository with at least one commit and a checked-out local branch. Run `relay project add Example "$HOME/Code/example" --agent codex --seconds 600`. Add `--write` for approval-gated shell writes and `--test "node --test"` for an independent Node test run. Add `--manager` only for one bounded subscription correction on a failed local check. Default operation is Assistant.
7. Run `relay start`. From another terminal run `relay pair`. DM the one-time code within ten minutes. Check for the pairing confirmation. The first valid code binds one workspace, owner and DM. Other users, channels, bot messages and edits are ignored. Never post the code publicly.

### Upgrade an existing Slack app

Stop the old listener before starting the updated build with the same profile. Send `home` in your paired DM to try the controls with Interactivity enabled. To add the Home tab, open your app at [Slack apps](https://api.slack.com/apps), enable **App Home → Home Tab** and add **app_home_opened** under **Event Subscriptions → Subscribe to bot events**. Keep **message.im**, save and reopen Home. These changes need no additional bot scopes. Keep cloud-assisted apps on their separate manifest.

### Secret storage

The CLI reads ~/.relay/.env, independently of the current directory. Set RELAY_HOME in the shell to change the storage root. Use a private directory outside every project and keep permissions at 0700 for the directory and 0600 for the file. Existing environment variables take precedence. The example values are placeholders and editable estimates.

For subscription-only CLI use on macOS, set RELAY_KEYCHAIN=slack. Create only relay.SLACK_APP_TOKEN and relay.SLACK_BOT_TOKEN in Keychain Access and leave both token fields empty in the profile file. This mode never requests the Chief key. Use the manual setup path for Keychain profiles. The personal wizard stores Slack tokens in the private profile file.

For a separately funded Chief as well, create three generic password items in Keychain Access. Use your short login name from `id -un` as Account, and the following item names.

- relay.RELAY_OPENAI_API_KEY
- relay.SLACK_APP_TOKEN
- relay.SLACK_BOT_TOKEN

Set RELAY_KEYCHAIN=1 and leave those three values empty in ~/.relay/.env. Run `relay doctor` interactively before starting launchd. Relay uses the macOS security tool only for these named application secrets. The providers manage their own credentials.

### Usage and limits

Run `relay usage --refresh` for authentication checks and the available Codex rate windows. `relay usage` reads local observations. Claude usage comes from stream events. Login checks alone cannot determine remaining usage. Ask “How much Codex usage do I have left?” or “Is Claude close to its limit?” for the consolidated view.

RELAY_MODEL sets the default. RELAY_ROUTINE_MODEL, RELAY_PLANNING_MODEL and RELAY_EVALUATION_MODEL override individual jobs. Use a Responses model supporting strict function calls. Verify RELAY_RATES against [OpenAI pricing](https://openai.com/api/pricing/). Each entry lists USD per million input and output tokens. Estimates ignore caching discounts, tax, credits and subscription prices. Missing rates or missing responses make the estimate unavailable. RELAY_DAILY_CALLS defaults to 50 Chief requests per local day including failed attempts. Set a provider spending limit too. Agent usage is separate.

At capacity, wait without further dispatch. Then send `resume TASK_ID` or `pause TASK_ID`. Explicit `reassign TASK_ID to Claude` or `reassign TASK_ID to Codex` creates a fresh task from the brief on a new worktree and retires the previous task. Previous edits and transcripts stay with the original. There is no automatic provider or billing switch.

### Optional separately billed workers

Leave both mode variables at subscription unless you intend to pay for worker API calls. Changing mode blocks existing tasks bound to the previous mode. Restart after editing settings.

- For Codex set RELAY_CODEX_MODE=api. Use the official CLI with `CODEX_HOME="$HOME/.relay/codex-api" codex login --with-api-key` and provide a **different** API key through standard input from a secure source. Create that private directory first. Adjust the path for RELAY_HOME. Relay checks for apiKey account type and cannot compare credentials held privately by Codex.
- For Claude set RELAY_CLAUDE_MODE=api and a dedicated RELAY_ANTHROPIC_API_KEY. The CLI must attest API key authentication from ANTHROPIC_API_KEY. Ambiguous or changed metadata fails closed. Claude receives a per-run CLI budget from project `--usd`, default 2. Codex has no corresponding dollar cap in this pilot.
- API workers require approval for each run, including read-only work. No automatic API corrections. Worker invoices are outside the Chief estimate. Hosted execution is out of scope.

## Background service

Start interactively first. Stop the foreground process with Ctrl-C. Create ~/Library/LaunchAgents/dev.kazu.relay.plist from [the template](dev.kazu.relay.plist). Replace the absolute paths using `command -v node`, `command -v codex` and `command -v claude`. Include their directories in PATH. Keep secrets out of the plist.

```sh
plutil -lint "$HOME/Library/LaunchAgents/dev.kazu.relay.plist"
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/dev.kazu.relay.plist"
launchctl print "gui/$(id -u)/dev.kazu.relay"
# Unload when you want to stop the background service
launchctl bootout "gui/$(id -u)/dev.kazu.relay"
```

The template runs at login and restarts on failure. `relay stop` requests a clean stop. The Mac must be awake, online and logged in. A sleeping Mac cannot supervise sessions.

## Troubleshooting

- **No message** — Check pairing, workspace installation, Socket Mode and Messages Tab. Inspect `relay logs` for delivery failures. An uncertain send is held to avoid duplicates. Ask for status after reconnecting.
- **Wrong login** — Run `relay doctor`. Confirm the CLI version and account type. Use the provider's official login. Never change a mode to work around a quota.
- **Task interrupted** — Check `relay task show TASK_ID`, logs and the saved worktree. If delivery is uncertain send `retry TASK_ID` for a revision token. Only repeat after inspection. Missing sessions require explicit cancellation and a new task. Never delete a worktree to retry.
- **No report yet** — Default batching is five minutes, quiet hours 21:00–08:00 Asia/Tokyo. Adjust RELAY_BATCH_SECONDS, RELAY_TZ, RELAY_QUIET_FROM, RELAY_QUIET_UNTIL, RELAY_MORNING and RELAY_EVENING. Set equal quiet times to disable, or blank a digest time to disable that digest. Direct queries work during quiet hours.
- **Plan rejected** — Use separate sentences, exact project names and one approval per message. Check available API credits, model function calling and RELAY_DAILY_CALLS. Status and usage stay local.
