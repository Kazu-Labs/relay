# Your first Relay workspace

## Guided demo

Open **New chat**, choose **Test strategy** and start the conversation. Leave a draft in the reply box. Folio’s review is already underway. When Relay reports a problem, open the update and try changing the theme and reopening the article. Request a fix, approve the second pass and repeat the check. Use **DM** to return to **Recent chats** and finish your draft.

For a second project, select **Atlas**. Use **Edit plan** to switch the agents’ roles or approve the plan as shown. Open **Launch plan** and send a follow-up while the cart checks run. Relay posts the result in the DM. Type `briefing` there to check both projects.

The browser tests the same example components that visitors use. Slack, agent replies, elapsed time, the diff and billing are simulated. Accepting a change modifies no files. Restarting or reloading clears the threads and draft messages.

The static server (`pnpm demo:web`, port 3000 by default) only serves files listed in `ui/demo/assets.json`. The portable file (`pnpm demo:build`) embeds the fonts, notices and scripts. Neither version calls the dashboard, Slack or an agent. They require no credentials. To evaluate a site integration, use those static assets in their own page. Keep the private dashboard and its control endpoint off public hosts.

## Try the interface

From the source directory with Node 24.14+ and pnpm 11.25.0, run `pnpm install --frozen-lockfile`, then `pnpm relay dashboard --demo`. Open the private address printed in the terminal. Select **Explore the full demo workspace** below the guided example. The disposable workspace uses simulated projects and conversations. Click a task for its evidence, search Chats for “pricing”, then try Emergency stop and Unlock. No Slack app, repository, model key or CLI login is needed. Close the tab and end the process with Ctrl+C when done.

[One-minute silent tour](media/relay-tour.mp4) · [Project overview](media/overview.png) · [Chat search result](media/history.png)

## Connect a Mac

If you have Relay.app, use the [Mac setup wizard](mac-wizard.md) without Terminal. The commands below are for source checkouts.

Install the [official clients and prerequisites](modes.md#install-once). Choose one profile for your Slack app.

| Goal | Command on the Mac | Setup |
| --- | --- | --- |
| Stay connected while plugged in with the lid open | `pnpm relay dashboard --mode awake --open` | Install [Socket Mode](../slack-manifest.yaml), create an app token with connections:write, enter the bot and app tokens |
| Let the Mac sleep | `pnpm relay dashboard --mode cloud --open` | Follow the [cloud setup](modes.md), including Worker deployment, signing secret, Slack owner and link identity |
| Follow normal sleep settings | `pnpm relay dashboard --open` | Use Socket Mode. Messages can be missed during sleep |

On first use the profile is initialized. An existing profile keeps its settings. Use Setup to change the local sleep policy. For a custom profile, export RELAY_HOME before launching. This overrides automatic profile selection. Use a private directory with owner-only permissions.

![Setup screen with synthetic data](media/setup.png)

1. Open Setup. Save only the fields you want to set. Blank fields preserve previous values. Stop the service first. Secret fields write to the profile’s private .env or worker.json. Keep these outside Git and backups shared with others. Editing worker.json does not update a running Worker. Deploy changes separately.
2. Leave paid chats off and the Chief key blank for a subscription-only start. Disable provider-side overages. Use the login buttons and finish each provider’s own login in your browser on macOS. Check logins. A missing or incompatible login blocks that destination.
3. Start the listener once through Setup, the CLI or the menu. A listener started from Setup runs independently of the browser and menu. Stop it in Setup or with `pnpm relay stop`. A menu-started listener stops when you quit the app. In Socket Mode generate a pairing code and send it in your private Slack DM within ten minutes. In cloud mode send `identity` after deploying, then finish the Mac link setup.
4. Choose [**New chat** on the Mac](mac-wizard.md#chat-from-your-mac) or send the equivalent message in Slack. Try `new Codex Trip | Suggest two activities` and `continue Trip | Pick one`. This uses subscription allowance. Chat sessions run without tools. To run commands, register a trusted Git project in Projects, build the [Docker runner](execution.md), then ask for a project review. New dashboard registrations start read-only. Review detected tests and browser settings during enrollment. Choose **Checks** to try or edit them before your first task. Use the CLI for advanced execution settings.
5. Use Safety for usage, recent provider status and uncertain deliveries. The dashboard reads the local database. In cloud mode ask Slack for `usage` to see cloud API costs and `mac usage` for local subscriptions. A heartbeat shows process health. It cannot establish that a provider will accept the next request.

## Find, continue or share

Send commands in the main DM. Replace the sample ID with one returned by Relay.

```text
search pricing
what did I discuss with Claude yesterday about pricing?
continue the Codex session about checkout | Test the main assumption
handoff C-12345678 to Claude Code | Check the reasoning
briefing
what happened overnight?
```

Search uses local titles and stored messages. Date searches use the configured time zone and dated turns. If multiple sessions match, select by ID. In cloud mode use `mac search checkout` to search the Mac and `mac continue C-ID | message` for its local chat. Briefings summarize pending decisions, recent work, evidence and projects quiet for three days. A cloud briefing waits for the Mac.

Handoff shows the destination, billing method, question and up to 1,550 characters of the latest assistant answer. Check the quoted text before entering the single-use confirmation shown in Slack within five minutes. A changed source invalidates the preview. It starts a new chat. Cloud mode can use the latest Mac answer already reported through the updated Worker. A newer local answer may still be offline. Use `handoff` in the main DM for cloud destinations. No provider session or login is transferred.

## Control spending

Codex and Claude Code require verified subscription sessions by default. No subscription quota is inferred. Paid API chats require explicit selection and separate keys. The optional Chief uses RELAY_OPENAI_API_KEY and RELAY_MODEL. See [billing](setup.md) for configuration.

For a daily spending guard, enter current prices as a JSON map in Setup, for example `{"example-model":[1,2]}` for $1 input and $2 output per million tokens. Set RELAY_DAILY_USD in the same profile. Zero blocks metered requests. Leaving it unset keeps only the request-count limits. Set the Worker values separately in cloud mode.

The guard covers Chief requests and API chats in a single database. Unknown prices block new calls under a ceiling. Pending and ambiguous requests reserve their estimate through the configured day. Estimates omit tax, caching, credits, subscription overages, hosting and separately configured agent API mode. Set provider limits too. Only the provider can confirm the actual invoice.

## Stop and recover

- Send `emergency stop` in the paired DM or press Emergency stop. This holds dispatch, pauses tasks, blocks queued chat turns, cancels pending mailbox deliveries and requests cancellation of active agents. Interrupted actions may have already run. Check provider history and the worktree before retrying.
- A cloud stop reaches the Mac on its next successful exchange. A local stop covers only the selected profile. If the Mac cannot connect, stop it locally as well. To restore new requests send `unlock cloud` for the Worker, then use Unlock dispatch or `pnpm relay unlock` on the Mac. Resume paused work individually. An interrupted session can require manual recovery.
- For a lost Mac send `revoke mac confirm` in the original cloud DM. This blocks the current link credential for imports and exchanges and locks cloud dispatch. It cannot remotely kill a disconnected process. Rotate RELAY_CLOUD_TOKEN to a newly generated 32-byte random hex value on both sides before reconnecting. Stop and secure the device separately.
- To permanently disable a local profile use `pnpm relay revoke --confirm`. Rotate Slack and provider credentials through their official controls. Use a fresh profile to reconnect.

## Data and troubleshooting

Use `pnpm relay diagnostics` for a status summary without prompts or keys. Review all output before sharing. Use `pnpm relay export /absolute/private/path.json` for a sensitive local record export. It requires a new filename. This export is for inspection and excludes provider credentials.

Use Chats → Delete Relay copy, `forget C-ID` and its confirmation in Slack, or `pnpm relay sessions forget C-ID --confirm`. Pending turns must finish or be discarded. Set RELAY_RETENTION_DAYS to a positive integer for cleanup during activity, or zero for manual deletion. This removes completed conversation records and associated turns from that profile. It does not erase audit receipts, copied text elsewhere, forwarded Mac messages, SQLite remnants, backups, Slack messages, provider sessions or another host's data. Use the [removal guide](modes.md#switching-and-removal) for full teardown.
