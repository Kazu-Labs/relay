# Optional integrations

Start with [Slack and subscription agents](workflows.md). Every integration below is optional. Use a separate test workspace first. Relay does not provision accounts, install provider clients or upload settings on its own. Store credentials in a private profile, never in Git, Slack or a dashboard screenshot. Restart after changing settings. CLI examples assume `relay` means `node dist/cli.js`.

## GitHub

Configure RELAY_GITHUB_TOKEN with a dedicated fine-grained GitHub.com token restricted to one repository. For read-only access grant only needed permissions for issues, pull requests, actions and contents. Bind the local project with `relay project github pine owner/repository`. Send `github issues pine`, `github prs pine`, `github branches pine` or `github ci pine` in the main DM. These show recent items and recorded workflow status. Results may include private titles.

To opt into creating issues or publishing draft PRs, repeat the binding with `--publish` and grant only the corresponding write permissions.

```text
github issue pine | Document keyboard shortcuts
github draft R-12345678 | Improve focus handling
```

Review the title, destination, actual files and local patch. A draft requires an accepted, current writer patch and passing registered checks. Only send `github confirm CODE` for a request you want published. Confirmation expires after five minutes. Relay requires the GitHub branch tip to match the original base. It creates a new tree, commit, branch and draft PR using GitHub’s REST API. Draft creation does not merge or request deployment. A new branch or PR can trigger workflows and charges. Partial operations may leave remote objects or branches. Inspect GitHub after any uncertainty. Repeating a consumed confirmation does not retry it.

### Release a reviewed change

Keep this off unless you own the deployment integration. A GitHub Deployment request is an instruction to a separately configured handler. The handler needs to enforce environment protection, deploy the exact requested SHA and report status back to GitHub. Without a handler, requests may remain pending. A deployment or rollback can change live infrastructure and incur charges.

1. Stop the listener in Setup. Add the dedicated GitHub token under **GitHub and private Slack uploads**, save and restart. For release requests grant the repository permissions above plus Deployments read/write. In **Projects → GitHub**, choose the exact repository and opt in to confirmed writes. Set an environment only if you want deployment controls. The CLI equivalent is `relay project github pine owner/repository --publish --environment staging --preview-host preview.example.org`.
2. After checks pass, accept the patch in Slack and select **Prepare draft PR**. Verify the files locally and confirm the separate GitHub write. **Home → Releases** keeps recent accepted patches accessible.
3. Choose **Check status** or send `github release R-ID`. If your CI publishes a successful GitHub deployment for the PR head, **View preview** can open its HTTPS link on your configured hostname. Relay cannot grant authentication or make a public preview private. Use a host with its own access controls. Links with credentials, query strings or fragments are excluded.
4. Review and merge in GitHub. Check status again. Relay checks the PR head, base branch, merged commit and Git tree. Changes to the tree require a new review.
5. Select **Review deployment** or send `github deploy R-ID`. Verify the repository, environment, current SHA and proposed SHA. Confirm the one-use request within five minutes. Each request uses GitHub’s default status checks with auto-merge disabled. **Requested** means GitHub received it. Choose **Check status** for the result.
6. **Review rollback** or `github rollback R-ID` offers the previous SHA if Relay observed a successful deployment before the release and the recorded deployment is still the latest. Confirm separately. This cannot reverse database migrations or other side effects. Inspect uncertain responses in GitHub before proceeding.

## Voice in the Slack DM

Use local Socket Mode, grant files:read and reinstall the app. Install trusted ffmpeg and whisper.cpp executables named ffmpeg and whisper-cli. Set RELAY_VOICE=1 and RELAY_WHISPER_MODEL to an absolute path to a local model file. Use the paired owner account to send one audio file in the main DM. The local handler supports direct Slack private downloads under 12 MB with audio MIME types and no redirects. Playback is limited to the first two minutes. Local temporary audio is removed after processing.

Check the transcript before using the one-time `voice codex CODE` or `voice claude-code CODE` command. This creates a tool-free subscription conversation and consumes allowance. Transcription alone cannot issue commands. For project work send the reviewed instruction as text. Slack and Relay may retain the transcript. Cloud-assisted forwarding supports text only.

## Local tools and other models

- **Ollama** — Set RELAY_OLLAMA_MODEL to an installed local model and send `ask local | Explain this term`. Requests go to 127.0.0.1 port 11434. Use a trusted local server with cloud features disabled. No conversation history or credentials are sent by this adapter.
- **Gemini CLI** — An experimental separately billed option for an officially supported API-key installation. The inspected [Gemini CLI package](https://github.com/google-gemini/gemini-cli) at 0.74.1 describes enterprise and legacy API use. Personal Google AI plan billing is unavailable through this adapter. Leave this off for subscription-only use. If eligible, set a distinct RELAY_GEMINI_API_KEY and an explicit positive RELAY_GEMINI_DAILY_CALLS. Only `ask gemini-paid | question` invokes the CLI in a temporary home with a deny-tools policy. This single-turn adapter is disabled with RELAY_DAILY_USD or in cloud worker mode. Attempts are counted separately and estimated costs remain unknown. Check provider billing before enabling. No automatic routing chooses Gemini.
- **Plugin SDK** — Review examples/word-count.mjs and sdk/plugin.mjs. A plugin is a fully trusted local executable and can access resources available to your account. The temporary working directory and filtered environment do not sandbox its operating system privileges. Only register audited, local, non-billing tools.

To try the example make examples/word-count.mjs executable and create a private plugins.json in RELAY_HOME containing the following with the actual absolute path.

```json
{"count":{"executable":"/absolute/path/to/relay/examples/word-count.mjs","billing":"local"}}
```

Send `ask plugin count | How many words are here?`. The protocol is a single JSON request on stdin with version 1 and prompt, followed by one JSON object on stdout with version 1 and text. The caller supplies up to 4,000 characters. The SDK caps output at 12,000 characters and Relay displays up to 2,800 in a notice. Plugins receive no automatic memory, repository mounts or service keys. Their replies are displayed as data. Never enable untrusted plugins. A plugin's declaration cannot establish whether it uses billable services.

## Additional personal messaging adapters

These are experimental alternatives to Socket Mode. Use a new dedicated private RELAY_HOME per transport. Never reuse an existing Slack profile. Configure this profile’s .env with RELAY_CHANNEL_USER and the platform-specific variables below. Keep paid chat access, Chief, Gemini and Slack credentials unset. Complete the official Codex and Claude Code logins in this profile first. Only one listener may run per profile. Use `relay channel NAME` and text commands with explicit IDs. A profile permanently pins the platform, user and conversation. Check the IDs through the platform before starting.

| NAME | Required setup | Delivery |
| --- | --- | --- |
| telegram | BotFather token in RELAY_TELEGRAM_TOKEN and your numeric private Telegram user ID | Bot API getUpdates with offset, private messages only. Disable any existing webhook on the dedicated bot. |
| discord | RELAY_DISCORD_TOKEN for a bot, your user ID and RELAY_DISCORD_DM for your one-to-one bot DM channel ID | REST polling of the latest 30 messages. Requires bot access to the DM. Replies disable mentions. |
| teams | RELAY_TEAMS_TENANT and RELAY_TEAMS_APP UUIDs, RELAY_TEAMS_SECRET, personal conversation ID in RELAY_TEAMS_DM, channel-specific sender ID and exact RELAY_TEAMS_SERVICE such as https://smba.trafficmanager.net/amer/ | Single-tenant Microsoft Bot Framework. Configure an HTTPS endpoint forwarding only /teams/messages to the loopback listener on RELAY_TEAMS_PORT, default 3978. Preserve the Authorization header. Requires your own authenticated bot registration and HTTPS ingress. |

Teams verifies the signed JWT using the Bot Framework JWKS, issuer, app audience, time bounds and pinned service URL before accepting personal-channel activities. Relay uses app credentials only for sending replies to the pinned service. Provision and validate the platform configuration separately. These adapters have no cloud sleep queue. Events more than five minutes old can be skipped. Uncertain deliveries require manual inspection. Only text is supported. No live external platform delivery is certified by the offline suite.

## Observability and evaluation

Use `relay metrics` or DM `metrics` for observed task outcomes by CLI agent. `relay evaluate` emits JSON with completion rates, check results, failure counts, mean duration and a separate local API budget summary. A review is a completed run, even if checks failed. Canceled tasks count in the outcome denominator. Unverified and waived checks are excluded from the check pass rate. These are operational observations, not comparable standardized model benchmarks. Subscription cost is unknown. `pnpm test:evaluation` runs synthetic protocol, memory, workflow and integration scenarios. `RELAY_VISUAL_REVIEW=1 pnpm test:docker` additionally exercises isolated real shell, test, browser, video and rollback paths with synthetic agents. Install ffmpeg and build the runner first.
