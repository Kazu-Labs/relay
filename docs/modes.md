# Choose how Relay runs

| | Keep Mac awake | Cloud-assisted |
| --- | --- | --- |
| Slack connection | Mac over Socket Mode | Cloudflare Worker over signed HTTPS |
| When the display sleeps | Everything runs | Everything runs while the Mac stays awake |
| When the Mac sleeps or loses internet | Relay disconnects. Slack may drop messages. | API chats and Chief conversations stay online. Mac work waits for reconnection. |
| Codex and Claude Code | Local subscription sessions | Same local tools on the Mac after it reconnects |
| What you need | Mac, Slack app and CLI logins | Mac, Slack app, Cloudflare account and a one-time deployment |
| Costs | Electricity plus any enabled paid APIs | Cloudflare usage and any enabled paid APIs |
| Default settings directory | ~/.relay | ~/.relay-cloud |

**Start with Keep Mac awake** if you leave the laptop plugged in. Choose cloud-assisted if you close the lid or carry it with you. Both options work from a Slack DM on your phone. Neither requires a server you administer.

## Install once

Use a regular Mac account with Git, Node 24.14 or newer, pnpm 11.25.0 and the official tools. Start in the checkout. If needed, install the CLI versions used for development.

```sh
npm install -g pnpm@11.25.0 @openai/codex@0.180.0 @anthropic-ai/claude-code@2.1.358
pnpm install --frozen-lockfile
pnpm build
```

Only run one listener for each Slack app. The two profiles keep separate private databases, settings and Codex logins. Never copy OAuth credentials. Do not put private files in the checkout.

## Option A — Keep Mac awake

1. Create and install a Slack app using [the Socket Mode manifest](../slack-manifest.yaml). Generate an app-level xapp- token with connections:write and obtain the installed xoxb- bot token. See [Slack setup](setup.md#slack-socket-mode).
2. Initialize the local profile. If you already use Relay, skip init and keep your existing settings and pairing.

```sh
export RELAY_HOME="$HOME/.relay"
pnpm relay init --mode awake
```

3. Set SLACK_APP_TOKEN and SLACK_BOT_TOKEN in ~/.relay/.env. For an existing profile set RELAY_MODE=awake to remember your choice. Leave all API keys blank for subscription-only use.
4. Sign in with your ChatGPT and Claude subscriptions and start the listener.

```sh
pnpm relay login codex
pnpm relay login claude
pnpm relay start --mode awake
```

5. From another terminal in the checkout run `pnpm relay pair`. DM that code to the app within ten minutes.

The macOS caffeinate utility prevents idle system sleep only while Relay runs. The screen may lock or power down. Keep the lid open and connect power. Closing the lid, manual sleep, shutdown or loss of connectivity can still interrupt Relay. Stop with Ctrl-C or `pnpm relay stop`. Start with `--mode local` for the original behavior that follows your Mac’s sleep settings.

## Option B — Cloud-assisted

Cloudflare runs a private Worker and one SQLite-backed Durable Object in your account. This mode needs no SSH, public Mac port or always-on computer. Check [Cloudflare pricing](https://developers.cloudflare.com/workers/platform/pricing/) and availability in your account before deployment. Do not use this personal integration to share subscription access.

### 1. Set up Slack and the two private files

Create and install an app using [the cloud Slack manifest](../slack-cloud-manifest.yaml) at [Slack apps](https://api.slack.com/apps). It requests chat:write and im:history. Keep Socket Mode off. The event URL is added after deployment.

```sh
export RELAY_HOME="$HOME/.relay-cloud"
pnpm relay init --mode cloud
```

In **~/.relay-cloud/worker.json**, fill in the three empty fields. Keep each value a JSON string.

- RELAY_SLACK_OWNER is your workspace ID and Slack member ID joined by a colon, for example `T12345:U67890`. Find the workspace ID in the Slack browser URL after /client/ and copy your member ID from your Slack profile menu.
- SLACK_SIGNING_SECRET comes from Basic Information → App Credentials.
- SLACK_BOT_TOKEN is the xoxb- bot token from OAuth & Permissions.

Relay generates the same random RELAY_CLOUD_TOKEN in both files. Leave it private. The **.env** file belongs to the Mac worker. Keep Slack credentials and paid API keys out of it. If an existing settings file blocks initialization, use a fresh private directory and keep RELAY_HOME set to it for all worker commands.

### 2. Choose paid capabilities

With the generated defaults, Cloudflare can accept, queue and report work without calling a model. To enable any paid features add only the corresponding fields to worker.json.

| What you want while the Mac sleeps | Optional settings |
| --- | --- |
| Chief for priorities and planning | Dedicated RELAY_OPENAI_API_KEY and optionally RELAY_MODEL |
| ChatGPT-style conversations through OpenAI Responses | RELAY_CHATGPT_API_KEY, RELAY_CHATGPT_MODEL and set RELAY_CHAT_APIS to openai |
| Claude conversations through Anthropic Messages | RELAY_CLAUDE_CHAT_API_KEY, RELAY_CLAUDE_CHAT_MODEL and set RELAY_CHAT_APIS to anthropic |
| Both API chat destinations | Configure both sets and use openai,anthropic for RELAY_CHAT_APIS |

Use separate API keys for the Chief and conversations. The two consumer subscriptions cover eligible CLI usage only. Review provider-side extra usage settings. Every API continuation can resend prior text. RELAY_CHAT_DAILY_CALLS limits combined API chat attempts. RELAY_DAILY_CALLS limits the Chief separately. A value of "0" turns off those calls. Set your time zone and model rates as explained in [billing](conversations.md). These two limits count requests. For a shared estimated dollar ceiling also configure RELAY_DAILY_USD with RELAY_RATES in worker.json. [Budget details](controls.md#control-spending).

### 3. Deploy to your account and connect Slack

Review wrangler.jsonc. Choose a unique Worker name if relay-personal already exists in your account. The last command below publishes to Cloudflare and uploads the secrets in the specified file.

```sh
pnpm exec wrangler login
pnpm exec wrangler deploy --secrets-file "$RELAY_HOME/worker.json"
```

Copy the HTTPS workers.dev origin that Wrangler prints. In Slack app settings enable **Event Subscriptions**. Set the Request URL to the origin followed by `/slack/events`. After Slack verifies it, subscribe to the **message.im** bot event, save, and reinstall if Slack requests it. Enable the writable App Home Messages tab. DM **identity** to the app. Only your configured workspace and user can bind the first private DM.

In **~/.relay-cloud/.env** set RELAY_CLOUD_URL to the HTTPS origin alone and RELAY_LINK_OWNER to the complete value from the identity reply. Verify the hostname carefully before sending the worker token.

### 4. Start the Mac worker

```sh
export RELAY_HOME="$HOME/.relay-cloud"
pnpm relay login codex
pnpm relay login claude
pnpm relay doctor
pnpm relay start --mode cloud
```

The Mac pulls work over outbound HTTPS about every 15 seconds when awake and retries connectivity failures after 30 seconds. No model calls are made by connection checks. One Mac per queue. If you already have a CLI session, [link it locally](conversations.md#3-continue-earlier-work) in this worker profile. Use the same profile for project registration, Docker setup and tests. Existing repositories and native credentials stay on the Mac. Agent messages and reports go through Cloudflare and Slack.

### 5. Check it from your phone

```text
new Codex Roadmap | Compare the next two milestones
new Claude Code Review | What would you test?
mac queue
conversations
continue Roadmap | Add a risk column
mac usage
```

Try stopping the Mac process and sending a new Codex request. Slack should confirm that it is waiting. Reopen the worker, then verify a single reply and an empty queue. The operating system may suspend a task in progress. A provider disconnect can require manual recovery.

- For cloud API chats send `new ChatGPT Draft | Write an intro`, `new Claude Ideas | Suggest titles` or `new Chief Priorities | Help plan the week`. The Chief here is a conversational advisor with no live Mac inspection or execution privileges.
- Reply in a provider response thread or use `continue C-12345678 | message`. Cloud conversations and previously reported Mac chats appear in `conversations`. For existing Mac sessions use `mac conversations` then `mac continue C-12345678 | message`. Use the ID if titles overlap.
- From **Projects → Draft task** on a connected Mac, send a preview to the paired Slack DM. Copy the exact `mac start draft` or `mac dismiss draft` command into the main DM. The Mac must receive it within ten minutes. A proposal still requires separate approval.
- **Tasks → Slack drafts** shows **At cloud mailbox** until the paired Worker returns a Slack receipt. Update the Worker from the same checkout to receive this status. Earlier Workers can still forward tasks. Withdrawal blocks the Mac from acting on an old command, though a message may remain in Slack.
- For real project tasks use `mac Ask Codex to review Pine`. Use explicit text approvals such as `mac approve R-12345678:1:1` with the actual revision and epoch. Cloud mode uses text replies. Buttons and media uploads remain local Socket Mode features.
- Use `mac unqueue UUID` before a request is offered to the Mac. Pending requests expire after 24 hours at the next exchange. Check Mac status before repeating unconfirmed work.
- Send `usage` for cloud API totals and `mac usage` for local subscriptions and tasks. A stopped or uncertain turn waits for your decision. Review history before retrying. There is no automatic provider switch.
- For a web export, list its IDs locally with `pnpm relay sessions exports chatgpt FILE`. After reviewing the content, `pnpm relay sessions upload chatgpt FILE ID` explicitly transfers just that selected text conversation to the Worker. Use `claude` for Claude exports. The request limit is 500 KB. Repeating the same source ID returns the existing copy. Import itself makes no model call. Consumer web histories do not sync.

## Optional Mac menu bar

After setting up either standard profile, install the Xcode command line tools if needed. From the checkout run

```sh
pnpm mac:build
open dist/Relay.app
```

Click **Relay** in the menu bar. Choose **Start on this Mac · Keep awake** or **Start cloud-assisted worker**. Stop the current process before switching. The menu shows heartbeat and connection state for the listener it started. Use the two dashboard entries for setup, safety controls and inspecting independently launched listeners. Opening a dashboard again from the menu replaces the previous dashboard session for that mode. Use `mac queue` in Slack to confirm connectivity. Enable **Resume last mode on open** and add the app to System Settings → General → Login Items for automatic startup after login. Avoid a simultaneous launchd listener.

The app is locally built and ad hoc signed. It stores paths to this checkout, Node and your executable search path. Rebuild after moving the project or changing Node installations. The menu uses ~/.relay and ~/.relay-cloud. For custom homes use the CLI.

## Switching and removal

A Slack app uses either Socket Mode or HTTPS events. To reuse the same Slack DM, stop the old process, change the Slack app's delivery setting, and follow the selected mode’s Slack steps. An app-level token is needed only in Socket Mode. Keep the same bot installation and verify permissions. A new app has a separate DM. Switching modes never moves private databases or login sessions automatically.

Stopping the Mac worker leaves Cloudflare running. To disable the cloud service, turn off Slack event delivery, stop the worker, revoke its secrets and remove the Worker and Durable Object storage through Cloudflare after preserving wanted history. Omitting an existing secret on redeployment can leave it active. Explicitly delete obsolete keys and rotate both copies of the link token together. Protect worker.json like a password vault. Slack and provider retention are independent.

## Checking work while away

In the cloud-assisted DM, send **home** for last Mac contact, recent chats and queue depth. **mac queue** lists pending IDs. A recent connection means a successful authenticated exchange within 45 seconds. While your Mac sleeps you can check the queue and browse chat listings. Explicitly configured paid chats on the remote host use their own credentials. Subscription tools and local projects wait for their worker. A request can wait up to 24 hours. The mailbox announces receipt of delayed requests once the Mac acknowledges them. That message confirms delivery only. Check **mac status** for execution and approvals. A new connection never authorizes retries of uncertain tasks.

For uninterrupted local coding use an always-on personal machine with its own repository, Docker, supported subscription sign-in and one paired Slack listener. Avoid two listeners on the same Slack app. Keep secrets on their respective machines. Relay never moves login tokens or silently promotes queued work to paid execution.
