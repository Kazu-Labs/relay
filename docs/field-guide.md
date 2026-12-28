# Run a project from Slack

Relay gives one person a private Slack DM for project work. Start with a tiny change you can verify yourself. Keep the Mac awake for the first run.

## Your first five minutes

1. Open the Relay developer preview and use the [Mac wizard](mac-wizard.md). Allow time for downloads. Verify Codex with ChatGPT and Claude Code with Claude.ai. Turn off provider overages before the first task.
2. Create your private Slack app from the wizard, install it and paste the app and bot tokens only into local Setup. Send the one-time pairing code in the app’s Messages tab.
3. Send `usage`. Confirm the subscription workers and check the budget. Fresh wizard profiles start at $0 for APIs. Codex and Claude Code use subscription allowance. ChatGPT and Claude web conversations require separately enabled paid API access for new responses.
4. For chat only, send `new Codex Launch | Give me a three-step launch checklist`. Reply inside that thread to continue. Send `conversations` to switch. On the connected Mac, use [**New chat**](mac-wizard.md#chat-from-your-mac) or pick the same chat in **Chats**. Answers also go to Slack. Check **Tasks → Needs you** if a message stops.
5. For coding, start Docker and use **Create Playground**. Send the practice task, inspect the draft and approve the exact request. Review the test result and the browser screenshot. Check **Setup → Setup progress** for recorded milestones.

The preview is unsigned. The setup time depends on downloads, Slack permissions, the provider login flows and your Docker installation. No live accounts are included.

## Plan a launch

Add a trusted Git repository in Projects. Register tests and a browser check, run the checks locally, then enable proposals. Use the name of your project in place of Oak.

```text
Get Oak ready for launch by Friday
outcomes
```

End a goal with `by Friday`, `by tomorrow` or `by YYYY-MM-DD` to see a target date in your configured time zone. A weekday means its next occurrence including today. Started plans can remind you the day before, on the target day and once if overdue. Reminders never authorize work. Inspect the revision, writer, reviewer and checks. Start the audit within ten minutes. Accepting the audit prepares an implementation request for separate approval. A project or branch change between stages requires a fresh plan.

The writer works in isolation. The other subscription worker independently reviews eligible patches. Failed checks require attention. Review the report, diff, tests, screenshots and release notes before accepting. Acceptance leaves your working copy alone. Publishing requires the separate [GitHub release workflow](integrations.md).

Use `outcome Oak | Make checkout usable with a keyboard` for another goal. Use `stop outcome G-ID` with the returned plan ID to stop pending work. Previously accepted results remain available. Requests already sent may finish.

## Decide what needs you

| Send in the main DM | What you get |
| --- | --- |
| inbox | Open decisions, reasons, recent results and next steps |
| What happened while I was away? | Current decisions and the latest accepted tasks |
| What’s preventing us from launching? | Open work and observed risks across projects |
| Finish whatever is closest to shipping | Results eligible for your review, with no automatic acceptance |
| Let’s work on Oak | Select Oak for the next 30 minutes |
| Put everything else on hold and focus on this | A five-minute confirmation listing other tasks to pause |
| Why did we make that decision last week? | Saved notes created last calendar week in the selected project |
| Use the same design direction as our last project | Preview the most recently updated other project’s standards as a private note |

Focus pauses the listed tasks only. Schedules, chats and future work stay active. If any task changes, request a new preview. Use `emergency stop` to hold the profile and inspect it locally before unlocking.

Routine alerts highlight a previously passing check that failed, unchanged work after three days and low remaining quota when recently reported. Select essential updates to suppress these alerts. The inbox shows recorded evidence. It cannot tell whether an untested product is ready for release.

## Move from a conversation to code

```text
handoff C-12345678 to codex on Oak | Implement the agreed layout
```

Use a real C-ID from `conversations`. You can also open a recent chat on your Mac and choose **Turn this chat into a project task**. The preview includes a bounded excerpt of the latest completed exchange. Imported web history alone has no completed Relay turn. Confirm the preview within five minutes. A second approval is required for writes. Changes to the chat or project invalidate the preview. The excerpt becomes part of the task record even if the chat is later deleted.

You can also say “Take what we discussed with Claude yesterday and have Codex implement it on Oak”. When the source is ambiguous, select the chat by ID. Linking a chat to a project in the dashboard includes its turns in timeline search, without granting agent access.

## Keep knowledge private

Open **Memory → Suggested notes** to review or edit candidates drawn from accepted reports and explicit preferences in your own messages. Only saved notes become memory. Agent text can be wrong. Check the source first.

```text
suggested notes
keep note N-ID
dismiss note N-ID
timeline oak | checkout
timeline oak since 2026-12-01
timeline oak since R-12345678
```

Replace example IDs with the IDs Relay returns. A task used as a starting point must be accepted in the same project. Open **Activity → Timeline** to search more events. Only share a saved note with the providers you choose. Editing it revokes prior grants. Private means withheld from models until shared. Text shown in your DM is also stored by Slack.

## Work across machines

The default setup runs locally. A sleeping computer cannot execute subscription work. Use [cloud-assisted or self-managed routing](modes.md) to receive DMs while away. Only an online worker with its own login can execute tasks.

1. Give each additional worker its own home, repository checkout and official logins. Set `RELAY_DEVICE=studio` and the same paired `RELAY_LINK_OWNER`. Choose a unique lowercase name of 2–24 letters, digits or hyphens, starting with a letter. Reserve `mac` for the default worker.
2. For the Cloudflare Worker, set the **secret** `RELAY_DEVICE_TOKENS` to a JSON object mapping names to unique random 64-character lowercase hex tokens. Assign each worker only its individual value as `RELAY_CLOUD_TOKEN`. Keep the primary token separate. Never copy provider sessions. Do not upload a named worker’s token as the primary Worker secret.
3. For SSH, use a separate restricted key per worker. Set the host’s forced command to invoke `relay exchange --device studio` for that key. Keep the original default key restricted to `relay exchange`.
4. Connect once, then send `devices`, `on studio | status` or `on studio | new Codex Ideas | Plan a release`. Reply in the linked chat thread or prefix the next command with the same machine. Use `on studio | queue` to check waiting work. Commands wait up to 24 hours. Only the selected worker can collect them.
5. To disconnect one worker, stop it and remove its credential from the cloud map or SSH authorized keys. Remove stale requests before reusing names. Emergency stop holds pending work across linked machines on their next exchange.

## Connect project tools

In **Setup → Source credentials**, save dedicated, least-privilege tokens and restart the service. Under **Connected tools**, choose a project and one resource per provider. Use identifiers only. Send `read linear oak` to fetch a summary. Each read goes to your paired DM. Disconnect the resource to stop reads and revoke credentials at the provider when done.

| Provider | Resource | Read operation |
| --- | --- | --- |
| vercel | Project ID | Latest deployment states |
| figma | File key | Name, modified time and pages |
| linear | Team key | Open issue titles and states via GraphQL |
| notion | Page ID | First top-level blocks |
| calendar | Calendar ID or primary | Next events using a Google OAuth access token |
| sentry | Organization slug | Unresolved issues on sentry.io |
| posthog | Project ID | Insights from US Cloud |

Use a Figma personal access token and a Linear personal API key for those two services. Google access tokens expire and require manual renewal. These adapters read on request. They do not sync continuously, write to providers or grant agents access. Use a test resource before connecting sensitive data.

## Build a plugin

Start with `sdk/sandbox.mjs`. Bundle a single JavaScript module under 100 KB. It receives one JSON object with `version` equal to 1 and a `prompt` string on standard input. Write one JSON object containing a `text` string of at most 12,000 characters on standard output.

```sh
relay plugin install count sdk/sandbox.mjs
relay plugin install count sdk/sandbox.mjs --confirm HASH
relay plugin list
```

Inspect the code and substitute the digest from the first command. In Slack, send `ask sandbox count | Count these words`. The module runs with a 30-second time limit in the offline Docker runner with only its code and request mounted read-only. No workspace, credentials or network are provided. Send only non-sensitive prompts. Remove the module with `relay plugin remove count`. The older `ask plugin` interface executes a trusted host process and has different permissions.
