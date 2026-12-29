# Relay for Mac

**Private developer preview.** This build has no Apple Developer ID signature or notarization. macOS may block it. If you need a verified installer, wait for a signed and notarized release. Keep your Mac’s security protections enabled.

## Open Relay

1. Under Apple menu → About This Mac, check **Chip** or **Processor**. Choose Apple Silicon for M-series Macs or Intel for Intel Macs.
2. Extract the matching ZIP and move the entire Relay.app into Applications. Open it from Finder. The preview opens a private setup page in the default browser. Keep its address private. The Swift DMG build also includes a menu-bar icon.
3. For an existing personal profile, open **Setup → Open setup wizard**. The wizard requires subscription workers and paid APIs off. It preserves existing settings. The app uses ~/.relay, separate from the earlier Terminal starter’s ~/.relay-first. Stop a previous listener before pairing the same Slack app.

## Walk through setup

- **This Mac** checks for Codex and Claude Code. Install clients to download both official packages into a versioned folder in your private profile. The app includes Node. It fetches a verified temporary npm installer for each requested install. It never needs a global install or a shell command.
- **Subscriptions** checks existing logins. In the [source pilot](pilot.md#start-a-separate-pilot-on-your-mac), select **Plan rules** and **Review** to enable each eligible provider first. To change providers later, stop the listener, reopen setup and go back to Subscriptions. Click **Sign in** and finish in your default browser. One verified login is enough to chat. Sign in to both for the two-agent practice task. Codex uses a dedicated profile and ChatGPT login. Claude Code shares the Mac’s regular Claude.ai login. Relay checks for eligible personal account types. Verify the [provider rules](provider-review.md) for your plan before dispatch. Disable overages and automatic credit purchases with each provider. This wizard uses no paid model keys. A fresh profile has a $0 daily API budget. The allowance of each subscription applies.
- **Slack connection** opens Slack’s app creation page with the local manifest. If the form is blank, use **Create New App → From a manifest**, choose the workspace and paste the wizard's YAML. Review the two scopes for direct messages and sending replies. Create the app. Generate an app token with **connections:write** under **Basic Information → App-Level Tokens**. Install the app to your workspace under **OAuth & Permissions**. Paste the xapp- and xoxb- values only into the local wizard. Click **Verify and save**. Relay validates the bot and Socket Mode credentials with Slack and stores them in a private .env file.
- **Pair your private DM** by starting the listener and sending the one-use code alone in **Slack → Apps → Relay → Messages** within ten minutes. Send `usage` to verify the connection. Pairing confirms that this DM reaches your Mac. Seeing a connected socket alone does not confirm delivery.
- **First task** lets you finish with chat, or prepare real coding work. Approve Apple’s Git installation if prompted. If Docker Desktop is missing, use **Get Docker**, finish Docker’s installer and open Docker Desktop. Once the engine is ready, choose **Check again → Build runner → Create Playground**. Relay builds the Docker image locally, creates a new Git project, and registers the tests. Building can take several minutes. Nothing is sent to a model by setup.

## Optional Slack OAuth

The two-token path works without a public server. For a private app you manage, **Connect with Slack** can replace copying the bot token. Slack still requires an app-level token with `connections:write` for Socket Mode.

1. Use your own HTTPS deployment of the Relay Worker return route. Register its exact `https://your-host/slack/oauth/return` address under **OAuth & Permissions → Redirect URLs**. Keep Socket Mode on. This return endpoint only forwards the browser to your Mac and works independently of the cloud mailbox. Disable query logging on this path and keep token rotation off for this profile.
2. In the unpaired wizard, enter the app token. Expand **Use Slack OAuth**, then enter your private Slack app’s client ID, client secret and return URL locally. Alternatively, preconfigure `SLACK_APP_TOKEN`, `RELAY_SLACK_CLIENT_ID`, `RELAY_SLACK_CLIENT_SECRET` and `RELAY_SLACK_REDIRECT_URI` in the private profile for a single connect button. Keep the secret out of the distributed app.
3. Click **Connect with Slack**. Approve in the same Mac browser and return to the wizard. If the browser blocks a pop-up, use the continuation link. The return expires after ten minutes. Only after verification does Relay save the two Slack tokens. Start the listener and pair your DM.

## Start in Slack

Send **home** in the paired DM. Choose **New chat**, pick your signed-in agent and ask it to plan your week. Open **Home → Continue** and reply in the thread to follow up. Opening the workspace is free. Sending a prompt uses your subscription.

If you already have a Socket Mode app, keep your pairing. Stop the old listener and open the updated app before sending **home**. To enable the native tab, open [your Slack app](https://api.slack.com/apps), enable **App Home → Home Tab** and add **app_home_opened** under **Event Subscriptions → Subscribe to bot events**. Keep **message.im** and **Interactivity** enabled. Save and reopen Home.

For a folder of repositories, choose **Projects → Find repositories**. Select a parent folder or enter its path. Relay checks at most two levels, skips hidden and dependency directories, and returns up to 30 choices. Selecting one fills in the form. For your own code, choose **Projects → Choose folder…** on the Mac, select a trusted Git repository, check its name and select **Review setup**. You can also use **From public GitHub** to clone a trusted repository. Review the suggested commands. For a browser test, enter visible text you expect and optionally a CSS selector to click. Leave the text empty to skip the browser test. Click **Add read-only**. Prepare the Docker runner before starting project work.

Choose **Checks** beside a project. Confirm the branch and commit, then click **Run checks**. Each command gets its own offline copy. Uncommitted edits and local dependencies stay on your Mac. Expand a result for details. For a site, open **Browser verification**, enter its start command, port and expected text, then run again. If you see a missing dependency, check what is installed in your runner. If you see *unverified*, confirm that your command found tests. The Playground starts with a deliberately broken button, so its checks should fail before the first fix.

**Stop** or close the window to cancel a run. Use **Save checks** to keep your changes for future tasks after open work is finished or canceled. Running a draft uses no subscription allowance, sends nothing to Slack and never approves a change.

## Chat from your Mac

1. With the listener connected and Slack paired, choose **Overview → New chat**. Pick Codex or Claude Code. Give the chat a short title you are comfortable seeing in Slack. Relay uses the start of your message if you leave it blank.
2. Try “Give me a three-step launch checklist.” Choose **Start chat** or press ⌘ Enter. This uses your subscription. Chat has no project tools. You can close the window while the listener runs.
3. Open **Chats** on your Mac or reply to the answer in your private Slack thread. Try “Which step should I do first?” The Mac shows up to 60 recent messages. If a Slack reply arrives while you type, read it and choose **Review latest and keep draft**. Draft text stays in the open window. Copy it before closing or reloading.
4. To organize a chat, expand **Link to a project timeline**. This adds a local reference. To request code changes, use **Turn this chat into a project task** with an eligible project. Review the preview and permissions in Slack.

### When a chat stops

Open **Tasks → Needs you**. Filter by project or search for a title or ID. In local Slack mode you can also send `inbox` and choose **Inspect chat**. In cloud-assisted mode send `mac inbox`.

- **Waiting for capacity** means you can leave the chat as it is and retry when allowance is available.
- **Check login or session** means you should verify the original subscription and session first.
- **Delivery uncertain** means the provider might already have received the message. Check there first. **Retry message** can send it twice. **Skip message** lets any later messages proceed and cannot undo a request the provider already received.

Both buttons ask for confirmation. Existing paid conversations are read-only here. Continue those in Slack only if you intend to use the configured API.

## Start a task from your Mac

1. Start Relay and pair Slack. Choose **Projects → Draft task** beside your repository. You can also choose **Draft task** after running saved checks. Relay suggests a review when they pass or an investigation when they don't. The suggestion is local and editable.
2. Review the commit and describe the outcome you want. **Suggest workflow** uses recent subscription checks, workload and task wording. Check the proposed writer, reviewer, access, test count and browser coverage. You can change them before sending. Choose Codex or Claude Code. Start with **Read only**. For changes, enable **Allow proposals** on the project first. **Changes + review** makes the selected agent the writer and the other agent the reviewer.
3. Choose **Send draft to Slack → Open Slack DM**. Slack receives the project name, short commit ID, request, agent and access level. Files, paths, check output and screenshots are excluded from the draft. Keep sensitive details out of the request.
4. Within ten minutes, choose **Start read-only task** or **Dismiss**. For changes, choose **Request approval** and review the separate approval before any work starts. In cloud-assisted mode, use the exact `mac start draft` or `mac dismiss draft` command shown in the DM while the Mac is connected.

Sending the draft uses no model calls. Starting uses your coding subscription. Stale drafts require a fresh preview. If delivery is uncertain, check the DM before sending another. You can also begin directly in Slack with **New task**.

## Track or withdraw a Slack draft

Choose **Track draft** after sending or open **Tasks → Slack drafts**. Overview shows up to three open drafts. Tasks shows all open drafts and the six most recent closed drafts. **View task** opens the resulting task, including its approval or review state.

| Status | What to do |
| --- | --- |
| Queued for Slack or Sending | Wait for delivery. Keep Relay running. |
| At cloud mailbox | The mailbox has the draft. Check your DM while Relay waits for a Slack receipt. Older cloud installations need the updated Worker to report receipts. |
| In Slack | Slack accepted the post. Open the DM to start, request approval or dismiss it. |
| Delivery uncertain | Check the DM. Withdraw the draft before replacing it. Relay will not automatically resend it. |
| Project changed | Review the latest project settings before preparing a replacement. |

**Withdraw** prevents a draft from starting a task even if a message arrives later. Copies can remain in Slack or the cloud mailbox. If Slack confirmation already created a task, use the task controls instead. **Reuse draft** opens a fresh preview of an expired, dismissed or withdrawn request on the current commit. Check the commit, agent, and access before choosing **Send draft to Slack** again.

## Make a project easy to find

Use **Projects → Context** to set a goal and aliases such as *website, portfolio*. Goals go to project agents. In Slack, send “Let’s work on my portfolio”, then “Remember that we prefer a simple background”. A project stays selected for 30 minutes. The next supported task request opens a draft you can review. Use **Memory** to inspect, edit, share or delete individual notes. Edited notes return to private.

**Tasks → Compare screenshots** shows locally saved phone and desktop captures for configured writes. The test runner must have the tools and dependencies your project requires. Use the practice project first if unsure. For optional Slack uploads, grant files:write, reinstall the Slack app, then enable confirmed uploads in **Setup → GitHub and private Slack uploads**. Review screenshots and recordings before sharing.

Send “Plan my day” to see the next decisions, “Have Claude double-check that” to offer a second opinion on a Codex patch or “Go with the first version” to offer a separate restore. If several tasks match, open one and reply in its thread.

## Try the two-agent practice task

Choose **Send draft to Slack**, then **Request approval** in your DM. You can also use **Copy task** for a pair. One available subscription can practice without a reviewer. With both verified, the practice workflow includes an independent review. Inspect the request and choose **Approve**. Claude Code changes the broken Start button. Relay runs Node tests and checks that clicking the button in Chromium produces Ready. Codex receives a separate read-only copy for review if the checks pass. Inspect both reports, the diff and individual check results before accepting. Acceptance leaves your main checkout unchanged.

For conversation only, send `new Codex Ideas | Suggest three weekend trips` or `new Claude Code Ideas2 | Compare train and bus travel`. Both use subscription allowance.

## Review and adjust

- In **Tasks**, open the result. Inspect the report, independent reviewer, automated checks and outstanding requirements. Use **View diff**, **Compare screenshots** or an available trusted HTTPS preview. **Accept** records a local decision. **Request changes** prepares a fresh approval for the same writer session.
- For two saved versions, **Compare versions** opens both patches and shows the recorded results. **Undo to separate copy** restores the preceding checkpoint in a new worktree. Verify that copy independently. This leaves your current result, main branch and any deployment untouched.
- In **Projects → Context**, set the preferred worker, priority, goal and design standards. Clear the text and set priority to zero to remove those preferences. Design standards go to project agents. Use **Memory** for notes that should stay private.
- **Setup → Personal preferences** controls session notifications, automatic briefings and extra approval for read-only work. Choose All updates and Start when requested to restore defaults. Adjust quiet hours and time zone separately. Existing schedules and previously approved team reviews retain their permissions.
- **Overview → Diagnose and repair** checks sign-in, Slack status and local tooling. For capacity limits, check the associated task. Wait or use the explicit pause, resume or eligible reassignment command in Slack. Reassignment creates a new task and preserves the earlier session history.

## Return or stop

To change your notification schedule, stop the listener, open **Setup → Quiet hours and briefings**, save and restart. **Mute reminders** in Slack Home disables automatic follow-ups while keeping task results. The Swift menu-bar build on macOS 13 or later offers **Open Relay at login** and **Resume last mode on open** as separate choices. **Recover after a listener crash** applies to listeners started by the Swift menu. It makes up to three delayed restart attempts and leaves uncertain jobs held. A listener started from Setup is separate. The Finder ZIP preview uses a simpler launcher without these menu options or automatic updates.

The local listener continues when you close the page. Use **Setup → Stop listener** before changing credentials or moving the app. Reopen Relay.app to get a new private dashboard session. A stopped listener can be restarted from Setup. The local profile prevents idle sleep while listening. Keep the Mac online with the lid open. For sleep-time queuing, see [operating modes](modes.md).

If a login fails, check that a browser can open, verify your subscription plan and retry. If the installed clients are incompatible, go back to **This Mac** and choose **Install tested versions**. If Slack receives no reply, check both tokens belong to the same app, Socket Mode is enabled, the Messages tab is writable and only one listener is running. Never send tokens or the dashboard URL to support.
