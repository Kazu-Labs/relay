# Memory and independent review

Start from the extracted Relay source folder with Node 24.14 or later. Run `node scripts/setup.mjs` for an offline dashboard demo, `node scripts/setup.mjs awake` for the Mac profile or `node scripts/setup.mjs cloud` for cloud setup. The installer downloads pinned dependencies and builds the CLI. See [the setup guide](controls.md) for pairing. In other examples, `relay` means `node dist/cli.js` from this folder.

## A first workflow

To practice without an account, run `pnpm demo`. Send each line separately. Replace IDs with the ones Relay shows.

```text
remember hima-games | The checkout must support keyboard navigation.
memories
memory share M-ID codex,claude-code
memory confirm CODE
team hima-games claude then codex | Improve the checkout focus order and add a regression test.
approve R-ID:1:1
briefing
```

The terminal demo uses simulated agent replies. For real work register a repository with tests using [the execution guide](execution.md). Enable write proposals locally in Projects or with `relay project access PROJECT write`. Disable provider-side extra usage, sign in to the official CLIs and run `relay doctor`. These workflows require both selected agents to be in subscription mode. Leave the Chief and paid chat keys empty for subscription-only use.

## Memory

![Private notes and explicit sharing](media/memory.png)

- `remember global | Prefer metric units` saves a private note. Replace global with a registered project ID to scope a decision to its project. Use `memories PROJECT` or `memory show M-ID` to inspect notes.
- `memory share M-ID codex,claude-code` previews a replacement access list. Check it and send the one-time code within five minutes. Project notes are available only to named subscription agents on that project. Global notes can also name chatgpt, claude and chief for their explicitly enabled API chat destinations. A grant never enables billing.
- In Memory, add a note, open Manage sharing and check the destinations. Uncheck everything to make it private. Use `memory private M-ID` or `memory forget M-ID` in the main DM for revocation or deletion.
- Each turn can use up to eight allowed notes, project first, then newest first. Ordinary chats receive global notes only. API-mode coding agents, the routing planner, local plugins, Gemini and Ollama do not automatically receive notes. No embedding service or background model is used.
- Use Safety or `privacy` for the latest prepared context records. A record lists the destination and note revisions selected before a request. It cannot establish provider receipt. Prior conversation context, agent output, diffs, reports, worktrees, backups and external copies may retain information after revocation.
- The cloud Worker and Mac keep separate storage. Use `mac remember PROJECT | note`, `mac memory share M-ID codex,claude-code` and `mac memory confirm CODE` for Mac tasks. Unprefixed cloud notes stay on the Worker and can be shared with its API chats. The local dashboard manages its own profile.

## Independent implementation and review

On a paired Mac, use **Workflows → Prepare Slack draft** to review your project, writer and reviewer before sending the request to your Slack DM. Enable proposals first. In Slack, choose **Request approval** and review the scope before approving.

![Planning a subscription team in the dashboard](media/workflows.png)

```text
route pine | Implement keyboard navigation
team pine claude then codex | Improve focus order and add tests.
```

Routing suggests a recently verified subscription based on task keywords, project preference and active workload. It makes no model call and never changes the provider on its own. Login is checked again at dispatch. Absence of a quota report does not establish available allowance.

You can reverse the provider order or try “Build a keyboard shortcut for Pine. Have Claude implement it and Codex independently review it. Show me the result before merging.” Use the explicit team syntax when multiple projects are mentioned.

1. Read the approval and authorize the specific revision. This permits isolated edits by the writer and disclosure of the requested brief, filtered project snapshot and a diff excerpt to the reviewer. Changes and generated files may indirectly reveal writer context. No shared credentials or session IDs are needed.
2. The writer works in its own Git worktree. Existing project test and Chromium checks run independently. A failed check or absent patch holds automatic review. Projects with no configured tests can receive a review with missing evidence. Inspect the evidence yourself.
3. The second agent starts in its own session and separate worktree at the writer’s original base with the fingerprint-checked patch applied. Source files are read-only to its shell. The reviewer can run commands and report problems. It cannot modify the writer’s files.
4. Read both reports. Send `address R-REVIEWER:revision:epoch` using the actual key shown to propose fixes in the original writer session. The next write requires fresh approval. The replacement revision receives a new review. An independent review is evidence, never a guarantee of correctness.
5. Use `details R-ID`, `diff R-ID` and `accept R-WRITER` when ready. Acceptance does not publish or merge. Wait or resume a capacity-limited task. To change a pinned provider cancel and recreate the workflow. No invisible paid fallback runs.

## Automation and briefings

```text
schedule daily 09:00 pine codex | Review regressions in checkout.
schedule 2027-06-02T17:30Z pine claude | Review release readiness.
after R-12345678 codex | Audit the current branch for documentation gaps.
schedules
unschedule S-ID
templates
template release pine codex
insights pine
metrics
briefing
```

The active listener checks local schedules approximately every 15 seconds. Daily schedules use RELAY_TZ, default Asia/Tokyo, and run at most once on a local date. Pick a future UTC minute for one-time work. Missed days are coalesced. The Mac must be awake for execution. A paused project, unresolved prior run or unavailable subscription can delay work. Emergency stop disables future runs. Recreate them when ready.

Scheduling and templates authorize read-only subscription tasks. A dependency waits for acceptance plus passing independent checks and any required team review. It reviews the registered branch at execution time. Acceptance does not put the predecessor patch onto that branch. Use a team workflow to review an unmerged patch. No scheduled writes or publications run.

Built-in templates include review, research and release. Copy examples/templates.json to your profile as templates.json for additional locally reviewed prompts. Names cannot replace built-ins. The template text goes directly to an isolated read-only task. Project insights inspect committed Git paths, recent history, manifest locations, direct npm dependencies and recorded failures. Churn indicates where to investigate. It does not prove a defect.

Morning and evening briefings include a suggested next action, stalled projects, evidence, yesterday’s estimated API usage and timestamped subscription observations. Configure RELAY_MORNING, RELAY_EVENING, RELAY_TZ and quiet hours. The optional cloud transport forwards the Mac briefing when connected.

## Evidence and rollback

Choose the desktop and phone option in Projects during setup, or add `"visual": true` to the project execution settings. Configure a browser assertion. Relay repeats the check at a second viewport and pairs before and after captures by viewport. For a single viewport, use RELAY_VISUAL_REVIEW=1 instead. Install ffmpeg for recording, then rebuild the runner with `pnpm runner` if necessary. Relay attempts the same scenario before and after each write. It stores screenshots and a short silent MP4 sampled from the after-run Chromium screencast. Playback is sampled at four frames per second and may differ from wall time. Inspect `relay task show R-ID` for paths. Missing browser or video dependencies can leave partial evidence.

For local Slack only, add files:write, reinstall the Slack app, set RELAY_SLACK_SCREENSHOTS=1 and restart. After checking the files for sensitive data, send the exact `visuals R-ID:revision:epoch` command from the active review. It requests one upload of the available comparison images and clip. Text diffs are available separately. Cloud and other messaging adapters do not forward media.

Each nonempty validated write can save a private patch checkpoint. In Slack, ask “Go with the first version” in a current task thread and confirm the proposed separate copy. Alternatively, run `relay checkpoints R-ID` then `relay rollback K-ID --confirm` locally to restore that revision in a new worktree. Inspect and independently test the result. The source checkout, current task and remote branches remain unchanged. Checkpoints require the original Git base and owner-enabled project writes. Protect the profile’s checkpoints and evidence directories separately from chat retention.
