# One Slack DM from anywhere

This guide covers self-managed hosts, local imports and the optional SSH queue. For a Mac-only or serverless setup see [Choose how Relay runs](modes.md).

Run **one** Slack listener on a private computer that stays awake and online. A spare Linux machine, an always-on Mac mini or your own single-user VM can run Relay. You control this host, its storage and its logins. A VM can have a separate hosting bill. Relay never provisions infrastructure. The phone only needs Slack.

| DM destination | What runs on that host | What you can continue |
| --- | --- | --- |
| Codex | Official Codex App Server with ChatGPT subscription login | A new or linked local Codex thread |
| Claude Code | Official CLI with Claude.ai subscription login | A new or linked local Claude Code session |
| ChatGPT | OpenAI Responses API, separately enabled and billed | A Relay chat or a copy of selected ChatGPT export text |
| Claude | Anthropic Messages API, separately enabled and billed | A Relay chat or a copy of selected Claude export text |

The two API destinations do **not** create, read or update live chats on chatgpt.com or claude.ai. The web subscriptions don't supply these API keys. No cookies, OAuth token extraction or web UI automation. For subscription-only conversations use **Codex** and **Claude Code**. Leave paid chat destinations off. Provider overages and credit purchases must also be disabled in the provider accounts if unwanted.

## 1. Set up the always-on host

Install Git, Node 24.14+, pnpm 11.25.0 and the [official CLIs](setup.md#prerequisites-and-sign-in) for the agents you want. Use a regular account and put this checkout at ~/relay. Run these commands on the host.

```sh
cd ~/relay
pnpm install --frozen-lockfile
pnpm build
export RELAY_CLI="$PWD/dist/cli.js"
relay() { node "$RELAY_CLI" "$@"; }
relay init
relay login codex
relay login claude
```

Follow the official login prompts on this machine. If Codex requires device authorization on a headless host, check `codex login --help` and use its supported device flow with `CODEX_HOME="$HOME/.relay/codex-subscription"`. Claude Code can reuse an existing Claude.ai login under this user. If your provider cannot verify the login here, keep that agent on a supported machine. Never copy login files. Trusted profiles only, without custom endpoints, hooks, plugins or MCP servers.

Create a private Slack app from [the manifest](../slack-manifest.yaml) and follow [the Slack instructions](setup.md#slack-socket-mode). Store the following values in the **host's** private ~/.relay/.env with file mode 0600. Keep tokens out of Slack, chat prompts and Git.

| Setting | Value |
| --- | --- |
| SLACK_APP_TOKEN | Slack app token beginning xapp- with connections:write |
| SLACK_BOT_TOKEN | Installed bot token beginning xoxb- with chat:write and im:history |
| RELAY_CODEX_MODE and RELAY_CLAUDE_MODE | Keep both at subscription |
| RELAY_TZ | Your IANA time zone for usage days and reminders |
| RELAY_OPENAI_API_KEY | Optional dedicated Chief of Staff key for natural language task planning. Explicit chat commands work without it. |
| RELAY_CHAT_APIS | Empty by default. To opt in, set openai, anthropic or openai,anthropic |
| RELAY_CHATGPT_API_KEY and RELAY_CHATGPT_MODEL | Separate OpenAI project key with Responses access and a supported text model. Default gpt-4.1-mini. Select the billing account with your credits. |
| RELAY_CLAUDE_CHAT_API_KEY and RELAY_CLAUDE_CHAT_MODEL | Separate Anthropic Console key with Messages access and an available model ID from your account |
| RELAY_CHAT_DAILY_CALLS | Combined API chat attempts per day, default 20. Set 0 to stop paid chat dispatch. The Chief has its own RELAY_DAILY_CALLS. |
| RELAY_RATES | JSON mapping exact model IDs to [input, output] USD per million tokens. Check provider pricing. Missing rates or receipts leave estimates unknown. |

Use distinct keys for the Chief, optional chat services and any optional API coding workers. The chat cap counts attempts, including failed requests. It is **not a dollar limit**. Each paid turn resends a recent suffix of the selected text history, up to 48,000 input characters including the new question, with a 3,000 output token limit. Older context omissions are labeled. Use provider spending controls and check actual billing. The chat keys use the environment or the private file. The optional macOS Keychain helper covers the original Slack and Chief variables only.

```sh
relay doctor
relay start
# From a second terminal
node ~/relay/dist/cli.js pair
```

DM the one-time code to the Slack app within ten minutes. Only the paired user, workspace and DM work. Check the pairing confirmation. No Docker or repository is required for text chat. For real coding, also clone the repository onto this host, build [the runner and project checks](execution.md) and register the project there. Local-only files on a sleeping Mac are unavailable.

## 2. Try it from Slack

```text
new Codex Roadmap | Compare two release strategies
new Claude Code Review | Explain how to test retries
conversations
continue Roadmap | Put the risks in a table
history C-12345678
usage
```

With the corresponding paid destinations enabled you can also send

```text
new ChatGPT Pitch | Draft a two-sentence pitch
new Claude Launch | Write three launch headlines
continue Pitch | Make the first sentence shorter
```

Replace sample IDs with the ones Relay sends. Reply in the Slack thread of the original request or Relay's response to stay in that conversation. In the main DM, use a unique title or `continue C-12345678 | message`. Use `conversations 2` for the next page. Text after the first vertical bar is one message. Without a bar the entire text following the provider becomes the opening prompt. Send controls like `usage` in the main DM. Agent responses never run as commands.

C- conversations have no project shell or approval powers. For a coding task send `Ask Codex to review Pine` or `Have Claude Code fix the failing test in Pine`. Continue a review or answer an open question with `continue R-12345678 | Check the edge case too`. Project permissions and fresh write approvals still apply. [Coding task controls](../README.md#from-the-phone) include pause and explicit reassignment.

A limit, failed login or uncertain response holds the conversation and later turns. Check the original provider and `history C-12345678` before sending `retry C-12345678` or `discard C-12345678`. Retry can repeat a request or charge. Discard skips the stopped turn and releases the queue. No automatic retry, provider switch or reset purchase. If a Slack post is uncertain, use history to retrieve recent saved text.

## 3. Continue earlier work

Mac packages keep the optional Claude session metadata reader outside the app. For **Claude Code imports** only, choose **Setup → Import existing Claude Code sessions → Enable Claude session imports** or run `relay sessions install-metadata`. This downloads the pinned official SDK and dependencies from npm into this profile with lifecycle scripts and optional binaries disabled. The SDK only looks up local metadata. New conversations and coding tasks use the official CLI. Source checkouts include the SDK as a development dependency.

Run imports locally on the machine with the sessions. Stop using the original terminal session before linking. Only link your own trusted sessions. The metadata list shows up to 100 recent entries. A known supported UUID can also be supplied directly.

```sh
relay sessions
relay sessions list codex --personal
relay sessions import codex CODEX_UUID --personal
relay sessions list claude-code
relay sessions import claude-code CLAUDE_UUID
```

Omit --personal on both Codex commands for Relay's isolated Codex profile. The default personal profile means ~/.codex. The Claude session needs its original project directory. Each import returns a C-ID. Tell Relay `continue C-12345678 | Where did we leave off?` to append to that native session. An existing R-ID already owns its session. Continue it by task ID instead. Concurrent use from another terminal can conflict. Native history stays with the CLI. Relay history shows replies since linking.

For web chats, request your [OpenAI export](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data) or Claude account export in privacy settings, unzip privately, review it and select one conversation. Copy only the reviewed data you want available on this host. Keep export files outside the checkout.

```sh
relay sessions exports chatgpt /private/openai/conversations.json
relay sessions load chatgpt /private/openai/conversations.json CHAT_ID
relay sessions exports claude /private/anthropic/conversations.json
relay sessions load claude /private/anthropic/conversations.json CHAT_UUID
```

Accepts a JSON array up to 128 MiB with ChatGPT mapping/current_node or Claude chat_messages. The importer follows the selected ChatGPT branch and reads user and assistant text. Files, tools, app memory, alternate branches and exact model behavior do not transfer. Unsupported export formats may need manual selection or conversion. Import saves a local copy. Only a subsequent continuation sends text to the selected provider. The conversation list and history commands can expose titles and excerpts in the paired Slack DM.

## 4. Stay connected after logout

On Linux, stop the foreground listener before installing [the systemd user unit](relay.service). Check that its PATH contains Node and both provider executables, especially when using a version manager. The example uses ~/relay and ~/.relay. Use a normal, non-root account.

```sh
mkdir -p ~/.config/systemd/user
cp ~/relay/docs/relay.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now relay.service
systemctl --user status relay.service
```

For startup without a login, enable lingering for this account with `loginctl enable-linger "$USER"` if allowed by your administrator. Test again after a reboot. Use `systemctl --user restart relay.service` after changing the configuration. On an always-on Mac use [launchd](setup.md) and keep it awake and logged in. No public HTTP listener is needed. Socket Mode needs an online listener. Slack might lose events sent during an outage.

## Optional Mac-only queue

Use this only for sessions or repos that must remain on your laptop. Your always-on host still responds immediately to other commands. This queue **does not wake the laptop**. Both machines and the Slack account must be trusted.

1. On the paired hub set RELAY_MAC_LINK=1 in ~/.relay/.env, restart the service and run `relay identity`. Keep this exact workspace, user and DM identifier for the Mac.
2. Create a dedicated SSH key on the Mac. Restrict **that key only** on the host with an authorized_keys entry like the following, using the real absolute paths and public key. Keep your existing admin login separate.

```text
restrict,command="/usr/local/bin/node /home/you/relay/dist/cli.js exchange" ssh-ed25519 PUBLIC_KEY relay-mac
```

3. Configure a trusted SSH alias on the Mac with the matching IdentityFile and IdentitiesOnly yes. Verify the host key fingerprint independently and pin it in known_hosts. The worker requires noninteractive SSH and strict host checking. Restrict network access to your private network where possible.
4. Build Relay on the Mac. Use a fresh, unpaired RELAY_HOME for this worker, for example `export RELAY_HOME="$HOME/.relay-worker"` before init and every worker command. Set RELAY_LINK_OWNER to the exact hub identity in its .env. Leave Slack tokens, paid chat keys and the Chief key blank, RELAY_MAC_LINK=0 and Keychain mode off. Sign in and link native sessions or register local projects here. Run `relay connect relay-hub` with your SSH alias and keep it running whenever awake.
5. Send `mac conversations`, `mac continue C-12345678 | Pick up here`, `mac Ask Codex to review Pine` or `mac usage`. Prefix every Mac command, including the exact textual approval, with mac. Replies are text only. Use `mac queue` for the last connection and pending IDs, or `mac unqueue UUID` before the first delivery attempt.

The Mac pulls commands over outbound SSH and sends text back. Pending requests expire after 24 hours at the next exchange. Once received by the worker, normal local queue rules apply. A missing receipt can mean a command already ran. Inspect local state before repeating it. The hub and worker keep separate SQLite databases, provider logins, usage reports and histories. Never share the same SQLite file across machines.
