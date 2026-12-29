# How a message becomes work

The [operating mode](modes.md) selects a Slack ingress and storage location. Each local Node process owns a SQLite queue in WAL mode with full synchronous writes. The CLI can inspect that queue from other terminals. The shared Journal interface maps transactions to SQLite on the Mac and to synchronous SQLite transactions inside a Cloudflare Durable Object.

## Mac and cloud modes

- Local and awake modes use the Socket Mode flow below. Awake adds a child process running /usr/bin/caffeinate with an idle assertion tied to the parent PID. Relay releases it on shutdown. The menu app launches the same CLI and makes no model calls.
- Cloud mode replaces Bolt with a Worker at /slack/events. Slack signatures cover the timestamp and exact raw body. The allowed workspace and user are configured before the first DM, which pins its channel. The Worker accepts only direct, unedited user messages. Event receipt and routing commit together before Slack acknowledgement. A single SQLite Durable Object serializes alarms, posts plain-text notices and dispatches at most one API turn per alarm. A watchdog handles interrupted turns as uncertain. A rate-limited Slack post can be retried. Ambiguous provider requests and Slack posts are never automatically replayed.
- Cloud chat and local chat share conversation routing, history, opt-in checks, model clients, turn state and metering. Chief conversations use the dedicated Chief key and daily request count. Cloud Chief messages provide planning advice with no direct access to Mac state. A subscription destination enters the Mac mailbox. There is no cloud-native CLI or paid fallback.
- The Mac initiates authenticated HTTPS POSTs to /exchange at 15-second intervals when connected. Owner identity and the private link token are both required. Responses include pending Mac commands. Only a subsequent exchange after local inbox persistence acknowledges them. Notice UUIDs suppress duplicate replies. A Mac response can carry a C-ID and title for Slack thread mapping. Text-only decisions must still pass local checks. /import accepts only an explicit, selected web transcript under 500 KB. No transcript uploads run automatically.
- The optional self-managed always-on host and restricted SSH transport remain available separately. The diagram describes the local project execution path.

```mermaid
flowchart LR
  DM[Slack DM] <--> B[Bolt Socket Mode]
  B --> I[(Inbox)]
  CLI[Terminal] --> R
  I --> R[Router and policy]
  R <--> C[Optional Chief via Responses API]
  R --> T[(Conversation turns)]
  T --> H[Subscription CLI or explicit chat API]
  H --> D
  R --> M[(Optional Mac queue)]
  M <-->|SSH| P[Personal Mac worker]
  R --> Q[(Tasks and commands)]
  Q --> W[Worker]
  W --> A[Codex App Server]
  W --> L[Claude Code CLI]
  A -->|Dynamic tool| S[Offline Docker shell]
  L -->|Private MCP tool| S
  S --> V[Import validation, tests and Chromium]
  V --> D[(Decisions and outbox)]
  D --> B
```

## Boundaries

1. **Identity.** Slack pairs a workspace, user and DM with a short-lived local code. Bolt receives message.im and button payloads. A unique inbox ID handles event retries. Clicks require a stored Slack timestamp and the matching task, revision and decision generation.
2. **Reasoning.** Local status, usage, decisions and project controls avoid model calls. For open-ended messages the Chief proposes a strict tool call. Its inputs contain the current message, project names and aliases, and up to twenty task identifiers and states. The planner cannot provide a path, issue a shell command or grant a permission. Verbatim parts must reconstruct the owner message. Each part executes under a SQLite savepoint so one unclear target need not block independent work. The evaluation call sees the current brief excerpt, requirements, evidence, changed file names and a limited report. It cannot alter verdicts.
3. **Routing.** A bound button or report wins unless an explicit reference conflicts. Without a binding, use task ID, project name or alias and a unique pending decision. Ambiguity asks for clarification. An old generation is invalid even on the same revision. No recency fallback across multiple candidates. Single-report threads link to one revision. For grouped reports use buttons or an explicit ID in the main DM.
4. **Execution.** A state change and command record commit together. Dispatch marks the command before external I/O. The worker checks project policy, billing mode, remaining time, session ownership and state. Each task owns a branch and worktree starting at the registered branch tip. An acknowledged session is reused on subsequent turns. The CLI never imports arbitrary conversations. Running turns must finish or stop before a follow-up can run. In-flight steering is deferred.
5. **Evidence.** Both agents execute shell commands against isolated files and return a structured summary and question. Relay validates paths, exact preimages and sizes before importing text changes. Owner-configured verification commands run on separate fresh copies. A Playwright container shares only the offline network namespace of the temporary app. The agent cannot supply the verdict, executable, mount flags or assertion. The original checkout stays untouched. A temporary Git index generates a reviewable diff including new files. Export checks the reviewed digest. No auto-merge. Independent syntax and whitespace checks are separate from agent claims, product requirements, waivers and acceptance.
6. **Delivery.** Immediate questions and reports enter a persistent outbox. Related project reviews share a Slack post within the batching interval. Quiet hours hold routine delivery. Slack rate-limit responses with Retry-After back off up to five attempts. An uncertain send stays unknown. Slack DMs remain subject to Slack retention.
7. **Recovery.** On restart the service marks running or stopping work as recovery required, preserves the last session and holds unknown commands. A pause requests interruption first and records the final disposition when the adapter exits. Local process exit cannot prove remote cancellation. Queued work survives, subject to project holds. A task at capacity requires owner action. A missing session never causes an implicit new conversation.

## Conversations and always-on operation

The router checks the paired Slack event before any model planning. Explicit chat commands and thread replies bypass the Chief. A single transaction records the event receipt, conversation and turn. Original Slack timestamps and posted responses map to C-IDs. Task buttons stay bound to R-ID, revision and epoch. Mac messages require an explicit prefix. Unlinked threads and ambiguous titles stop locally.

The chat scheduler serializes turns per conversation and shares the service concurrency limit with project work. A running turn interrupted by a restart becomes uncertain. Capacity, authentication and uncertain results all hold later messages for an explicit retry or discard. Chat turns cannot invoke the coding tool bridge. Acknowledgements pin native session IDs. Imports reject already-owned sessions and check native metadata again before continuation. Codex uses current-account thread/list and thread/resume. Claude Code uses local Agent SDK metadata and CLI --resume in the original directory. The original terminal should be idle.

Export import is a local CLI operation. OpenAI Responses with store disabled and Anthropic Messages use dedicated keys, explicit opt-ins, a bounded text window and a shared daily chat request counter. Missing receipts or rates invalidate cost estimates. These copies have no live synchronization to consumer accounts. See [configuration and data flow](conversations.md).

The self-managed host’s optional Mac link uses a restricted SSH key and a pinned Slack owner tuple. A short-lived exchange process on the hub receives worker text replies, deduplicates by notice UUID and returns pending requests. The worker persists inbox entries before acknowledging them on the next exchange. An ambiguous delivery can be repeated safely with the same ID while both databases survive. This covers transport only. Provider dispatch has separate uncertainty handling. Transport checks run every five seconds while connected, with no idle model calls.

## Subscription boundary

| Code | Interface | Evidence required |
| --- | --- | --- |
| src/chief.ts | OpenAI Responses through the official SDK | Explicit RELAY_OPENAI_API_KEY on the client, store disabled, SDK retries disabled |
| src/codex.ts | App Server JSON messages over local stdio | initialize, account/read, personal ChatGPT plan, known model provider, read-only sandbox, matching thread and turn |
| src/claude.ts | Unmodified Claude Code in print mode with stream-json | auth status JSON for first-party Claude.ai subscription, expected session ID on init and result |
| src/auth.ts | Allowlisted child environments and metering | Worker-specific billing mode, no ambient provider keys, no Chief key |

The Claude Agent SDK is used only for local metadata lookup. The CLI provides a supported login surface and structured print mode without requiring Relay to obtain or transport OAuth credentials. This pilot does not assert subscription coverage for the SDK. For repository tasks both clients launch outside the worktree. Codex uses the experimental App Server dynamic tool relay_shell with thread, turn and call IDs. The App Server host sandbox stays read-only and direct shell execution is off. Claude runs in restricted mode with built-ins disabled, strict MCP configuration, and an explicitly allowed mcp__relay__shell tool. A per-run stdio bridge talks to the coordinator through a socket in a private temporary directory. The bridge never gets to choose Docker arguments. Tool calls serialize behind the provider receipt and use the task's pinned local image ID. Provider requests to broaden permissions are denied. Questions return as structured results for the next turn. See [execution](execution.md).

## Contracts and release checks

Inspect actual versions with `codex app-server generate-json-schema --experimental --out /tmp/relay-schema`, `claude --help` and `claude auth status --help`. Recheck login fields, billing terms, CLI flags, model pricing and scopes before changing supported versions.

- [Codex App Server](https://developers.openai.com/codex/app-server/) and [authentication](https://developers.openai.com/codex/auth/)
- [Claude Code CLI](https://code.claude.com/docs/en/cli-reference), [programmatic mode](https://code.claude.com/docs/en/headless) and [authentication](https://code.claude.com/docs/en/authentication)
- [Responses](https://platform.openai.com/docs/api-reference/responses)
- [Slack Socket Mode](https://docs.slack.dev/apis/events-api/using-socket-mode/), [Bolt](https://docs.slack.dev/tools/bolt-js/), [Block Kit](https://docs.slack.dev/block-kit/) and [scopes](https://docs.slack.dev/reference/scopes/)

## Local controls and coordination

The browser and listener are separate processes sharing the selected profile through short SQLite transactions. The browser gets static local assets and a JSON endpoint on a random loopback port. Every control request must match the exact host, origin, media type and ephemeral bearer. Only fixed operations are available. Credential fields are write-only, and login launches the official CLI. The dashboard shows chat text and task reports to its owner. Keep dashboard links private. The Swift app reads only an atomically replaced runtime.json containing a PID, heartbeat and state. No heartbeat invokes a model.

The listener persists stop state before normal planning. Task epoch changes invalidate pending commands. A stop closes approvals, marks queued chat turns blocked, cancels pending mailbox commands and rejects new dispatch. The Worker sends a persistent stop identifier with every subsequent exchange. Even if the cloud is unlocked before the Mac reconnects, a new identifier locks the Mac. While locked the Mac acknowledges skipped offers and returns a notice. Owners unlock each host separately. A revoked link denies access to imports and exchanges under the revoked credential. Rotation is a separate owner operation. Already dispatched network requests and a disconnected machine remain outside the stop guarantee.

Cross-provider transfers require an explicit five-minute preview ticket bound to the source revision or delivered Mac notice. Confirmation consumes the ticket transactionally and routes a new conversation through normal provider and billing checks. Remote answers are drawn only from replies already delivered through the mailbox. Only the first excerpt is offered. Profile search and briefings use local data. Retention runs during activity and skips unfinished conversations. See [data handling](controls.md#data-and-troubleshooting).

A before-call transaction reserves a request and estimated cost using serialized UTF-8 input bytes plus a framing allowance and the configured maximum output. A separate receipt records reported usage. Concurrent requests see unsettled reservations. Unpriced calls are refused when a daily ceiling is active. A failed or ambiguous call keeps its reservation until day rollover in RELAY_TZ. The estimate is a guardrail and has no knowledge of provider-side invoices, subscription overages or agent API charges.

## Shared memory and subscription workflows

The Journal stores owner-created notes under memory with a scope, explicit destination list and monotonic revision. Grant previews expire in five minutes. Changes invalidate outstanding grants. Context resolution happens at dispatch and prioritizes project notes over global notes. The context event records note IDs and revisions without duplicating note text. Revocation applies to later prompt assembly only. Notes are untrusted data and cannot trigger routing, write approval, billing mode changes or new jobs.

The router handles direct workflow commands before the optional planner. Each pair has one writing task and one independent review task per eligible revision. The writer's approval explicitly includes cross-provider review of filtered files. Finishing the writer, closing its command and creating the reviewer occur in one journal transaction. Provider authentication is repeated per task. The reviewer starts with a separate session and worktree at the original Git base. Its fingerprint is checked after applying the patch and its shell receives a read-only mount. A stale writer, missing receipt, unavailable login or changed billing mode stops progression. Relay never treats the reviewer's text as a control message. The owner must explicitly authorize another writing revision. Workflow jobs skip optional Chief evaluation.

Schedule state and child creation are committed together. The service checks due work locally. A recorded date prevents duplicate daily runs and a last-task reference holds later dispatch on unresolved work. No model participates in timer checks, summaries or routing recommendations. Checkpoints are separate private patch files and their journal records retain a checksum, task, file list and Git base. Restoring verifies the checksum and creates an independent worktree. The filesystem cannot participate in SQLite rollback. Inspect leftovers after unexpected shutdown.

GitHub, explicit extensions and voice commands each use a separate boundary. GitHub confirmations are consumed before remote writes. Unknown delivery is never replayed. Voice input can only propose a tool-free subscription chat. Alternate channel profiles have separate pinned senders, databases and transport-specific environments. See [workflow behavior](workflows.md) and [integration contracts](integrations.md).

## Mac first run

A Finder launch starts a loopback-only dashboard with a random session capability. The Mac app creates an awake profile with subscription workers, the local time zone, immediate Slack delivery and a zero daily API ceiling only when there is no existing configuration. Setup completion is stored in the local database. Wizard operations require the existing origin, bearer, content-type, profile and demo controls. They accept a fixed set of operations. The UI cannot supply shell commands, package names, download locations, working directories or login arguments.

The app bundles Node and lockfiles. A requested installation uses a temporary, digest-verified npm archive downloaded from the official registry. The private installer stages npm ci with lifecycle scripts disabled, runs only the pinned official Claude native installer, verifies client versions and promotes the completed directory. Agent processes use the existing allowlisted environments. The provider CLIs own browser callbacks and session persistence. Login stdout and stderr are discarded. Login success still requires the independent provider authentication check at dispatch. Slack credential probes use fixed HTTPS endpoints and reject redirects. The transient socket URL is discarded. The actual listener and one-use owner challenge establish DM delivery. Listener and dashboard lifetimes remain separate.

Practice setup creates a new Git repository in the local profile. It cannot grant permissions to a preexisting project. It registers the same approval, review, test and browser policy used by ordinary projects. The wizard can queue a draft for the paired DM. Only the owner can request and approve execution from Slack.

## Private Slack Home and task decisions

In Socket Mode, opening Home publishes a snapshot only for the paired workspace and Slack user. Message actions additionally require the paired DM. The main DM command `home` renders the same blocks. Slack receives project names and goals, chat titles and short task excerpts. Slack can retain previously displayed data after local deletion or revocation. Refresh updates the snapshot. The cloud-assisted Worker keeps a separate text summary with recent chats, pending mail and the last Mac connection. Subscription work still needs a connected Mac.

New chat and task forms carry a random, single-use reference. The journal binds it to the owner, form type, lock generation, active project versions and a ten-minute expiry. Submission validates the fields, checks subscription mode, queues the request or records a pending approval, logs the action and consumes the reference in one transaction. Form prompts cannot select permissions or invoke control commands. Recent login observations help order choices. Workers still verify authentication before dispatch. Continuing a chat links a new DM thread to the saved conversation. A reply invokes the selected provider under its billing policy. Looking up context and choosing among ambiguous matches make no model requests.

Task buttons require a delivered message, current task revision and epoch, and an open decision for that session. A confirmed second opinion binds an independent read-only reviewer to the eligible patch. Acceptance waits for the review. Confirmed reassignment at capacity cancels an eligible standalone task and starts a separate subscription task from its brief. The original session stays on file. Writes require fresh approval. Sharing before and after screenshots requires owner confirmation, RELAY_SLACK_SCREENSHOTS=1 and Slack files:write.

The Mac dashboard prepares a task draft for an active project without calling a model or sending a message. Explicit submission stores one notice per request ID, bound to the paired Slack destination, project version, branch tip, provider, access, lock generation and a ten-minute expiry. Delivery requires a connected listener. A pending draft is validated again before leaving the Mac. Slack receives the project name, abbreviated commit, brief, agents and access without command logs or source files.

Socket Mode actions require the original DM and Slack message timestamp. Linked Macs accept the exact one-time text command only through the paired mailbox. Confirmation rechecks the current branch and permissions. Consuming the draft, creating the task or approval, and recording the audit event share a transaction. Duplicate confirmations do not create more work. The worker uses the confirmed Git commit even if the branch advances after confirmation. Draft tasks require subscription mode and skip paid Chief evaluation. Agent authentication is still checked at dispatch. Dismissal creates no task.

### Draft delivery and withdrawal

The dashboard derives delivery state from the paired profile’s notice journal. Slack acknowledgement requires a successful post with a timestamp. It establishes delivery to Slack, with no inference about a person reading the message. The optional `track` list in the normal Mac mailbox exchange requests up to 20 delivery receipts by outgoing UUID. The receiver stores the forwarded notice ID as its deduplication marker and returns only IDs and delivery states for those forwarded notices. Older boolean markers or Workers without receipt support leave the dashboard at the mailbox stage. No extra Slack scopes, requests to providers or dedicated polling loop are needed.

Withdrawal and confirmation serialize through the same SQLite transaction boundary. Delivery checks the latest notice when claiming pending work. The local Slack and linked Mac paths preserve a concurrent withdrawal when asynchronous responses arrive. The decision handler rejects a closed draft even if Slack still displays the controls. Reuse checks the current recipient, project, original agent selection and access, then generates a fresh request ID and commit preview without posting or creating work.

The listener checks for queued work older than 30 minutes and outstanding decisions older than four hours. It schedules at most one automatic reminder per minute and once per task state and revision. It skips paused projects, review children and undelivered notices. Owners can mute automatic reminders or request a one-hour reminder on a current decision. Routine delivery respects quiet hours and drops superseded reminders. No model is involved.

The Mac wizard allows one verified login for chat. Practice uses one available worker or a writer and independent reviewer when both are available. The Finder picker returns a folder path for inspection. Registration requires a separate user action and starts read-only. The Swift menu app uses SMAppService for opt-in login startup independently of resuming the last listener mode.

## Context, setup and daily decisions

The Mac resolves explicit project names, IDs and aliases before trying partial matches. An ambiguous selection clears the previous choice. A selected project lasts 30 minutes on the paired profile and expires across an emergency stop. A generic project request can populate a ten-minute Slack form from the delivered notice. It never grants write access. A task thread takes precedence over the selected project. A later report in the same thread updates its task reference only for the same task and a current revision. Button receipts remain tied to the original message and revision.

The daily view uses local task and check state. Uncertain execution, failed checks and blocking questions take priority. The owner can open a report, rank work or request a fresh summary in an hour. A recommendation considers task type, project defaults, load and observed low capacity. Automatic selection is an explicit form choice. It considers only subscription logins verified within one hour and recomputes on submission. Each adapter authenticates at dispatch. A recommendation never transfers a running session.

A saved note belongs to the active project unless a specific scope is supplied. Editing increments its revision, clears grants and invalidates previous confirmation references. Goals and project rules are part of the normal task instructions. Agents receive only approved note destinations. The local dashboard can show private notes and project context. An owner can explicitly request notes in Slack.

The authenticated local dashboard offers three project operations. `readChecks` returns the registered branch tip, policy and project version. `tryChecks` validates the draft against that version and tip, resolves local image IDs and uses a detached worktree. Each command and browser viewport gets a fresh filtered copy. The run stops on disconnect, profile lock, project change or timeout. A moved branch invalidates results. The dashboard receives redacted output. Audit entries retain the commit and counts only, and temporary media and copies are removed on completion. No agent, task, Slack delivery or approval is created. `saveChecks` separately validates and commits the settings and audit entry in one transaction. It preserves the runner and viewport, refuses an empty policy and blocks changes with unfinished project tasks.

The scanner inspects committed paths and manifests. The optional public clone is HTTPS-only, disables credential prompts and hooks, uses a new private checkout and accepts GitHub repository names only. The owner reviews proposed commands and browser assertions. Registration checks branch and commit again and creates a read-only project. No package scripts or model calls run during discovery. Dependencies must be present in the offline runner. Each visual viewport gets a separate app and Chromium process. Before and after media stay local unless the owner explicitly requests Slack delivery.

## Releases and recovery

GitHub draft publication records the exact PR, head and tree. A deployment requires local opt-in, accepted work, passing registered checks, the expected PR head and the exact reviewed tree at the merged branch tip. A five-minute confirmation binds the target SHA, repository, environment, task fingerprint, project version and most recent environment deployment. Relay rechecks them before consuming the confirmation and writing an uncertain state in one transaction. It then requests deployment. Only a status check can show success. Rollback is a separate deployment of the prior observed successful SHA, with a separate confirmation. GitHub remains responsible for merge and environment protection. No remote action is retried on ambiguous delivery.

The Swift menu can restart a crashed listener it launched with bounded delays of 5, 20 and 60 seconds. Recovery never replays uncertain commands. A clean stop writes a final stopped heartbeat. Optional Sparkle integration is restricted to signed builds with a configured HTTPS appcast, public signing key and increasing build number. The cross-built preview has no updater.

### Personal setup and review protocol

Slack OAuth v2 is optional. Each authenticated dashboard owns one pending ten-minute installation. The public HTTPS return accepts a constrained code and state and can redirect only to the loopback finish route. The dashboard binds a random 256-bit state to its ephemeral port and consumes it before exchange. The exchange uses the original redirect URL, verifies the Slack app ID, scopes, bot identity and Socket Mode connection, and rechecks local setup eligibility before saving. Form secrets remain in process memory during setup. Operator-provided environment values remain in the private profile. Never collect a coding agent's OAuth token.

Project discovery is opt-in and bounded. It scans directory names and Git markers without running project commands. Only enrollment grants access. Versioned preferences can require approval for interactive read-only work. Updates can omit session receipts or both receipts and scheduled briefings. Task results, safety decisions and separately controlled reminders remain available.

Local phrase matching runs before model routing. A single exact project match can resume one paused personal subscription task through the normal state machine. Partial matches only show context. Thread receipts, project selection expiry, ambiguous choices, stale revisions and recovery state remain authoritative. Slack Home refreshes after activity for ten minutes following owner interaction, at most once every ten seconds automatically. Manual refresh remains available.

The private dashboard checks the current project version, task revision, epoch, session and decision expiry before accepting or requesting changes. Accepting an implementation requires independent automated checks and any configured reviewer. Human criteria are displayed separately. The dashboard displays the worker's billing mode and the latest Chief evaluation estimate when metered. Routing charges remain in daily totals. A change request creates a fresh approval in the original session. Version comparisons use local fingerprint-checked patches and saved test outcomes. Legacy checkpoints without recorded checks cannot establish a winner. Restoring a previous checkpoint always creates a separate review copy.

## From an outcome to an approved patch

The local router recognizes project outcomes, focus requests, the decision inbox, note suggestions, timeline queries and conversation handoffs before any model planner. These routes require no paid model. Their control records, owner receipt and notice are committed together. The Slack button references a locally stored command and is accepted only for a sent message in the paired DM. The cloud mailbox forwards text commands. Task and approval keys remain specific to each worker profile.

A G-ID records the goal, project version, committed base, stop epoch and distinct subscription workers. Starting the plan is time-limited and creates a read-only audit. The scheduler checks acceptance and atomically creates one implementation proposal. Only the normal approval path can queue that write. Existing command, permission, isolated worktree, test, reviewer and release gates still apply. A changed project, base or billing policy between stages blocks advancement. A recognized target date drives deduplicated reminders in the profile’s configured time zone. No scheduling or deployment authority is implied.

Handoffs bind source conversation, turn, version, redacted packet digest, destination project, base, subscription worker, stop epoch and expiry. The packet is untrusted context. It appears in the preview and then in the task history if confirmed. Retention of task records is independent of transcript deletion. Focus and design-copy previews use one-use, short-lived records bound to exact task keys or the displayed source standards. A copied design note has an empty provider grant list.

## Decisions and evidence

Recommendations derive from task state, recent account observations and the latest previously reviewed or accepted result on the same project. A regression matches a check by name and an observed passing verdict. Routine alerts are deduplicated per task decision or quota day and throttled. They follow the Slack delivery preferences. An absence of alerts gives no release guarantee.

Suggestions are derived at read time from owner messages and accepted reports. Keeping a suggestion creates a private, revisioned memory. Edits revoke provider access. The timeline combines retained task events, current notes, linked local chat turns and project events. Search returns up to 100 newest matching events. It does not send queries to providers. Only explicit owner requests return excerpts to Slack. Readiness records observed milestones and expires login evidence after one hour. Dispatch always performs its own check.

## Device isolation

Default mailbox envelopes omit the device field. A named worker must supply a valid device name and authenticate with its own token on the Worker or its matching forced SSH command. The Worker validates the name against the secret map before forwarding the request. Each device has a last-seen time, distinct queue, delivery receipts and chat thread mappings. Acknowledgements are accepted only for offered items for the authenticated device. Missing capacity and offline status never cause automatic reassignment. The local profile pins both worker name and Slack owner. Stop epochs apply across devices on their next connection.

## Read-only sources and offline plugins

Each project can bind one resource per adapter. Provider URLs and request shapes are fixed in code. The only POST is a Linear GraphQL query. Redirects are rejected, response size is bounded and only selected fields enter a Slack notice. Binding checks run before and after network I/O. Responses cannot authorize a command. Connectors require their own credentials, excluded from subscription worker environments. Disconnecting a binding does not revoke its token.

The sandbox plugin protocol pins a reviewed file digest and stores the confirmed source locally. Execution uses the local runner image by image ID, with no external network, a read-only mount of the module and JSON input, bounded output and a wall-clock limit. The old trusted host plugin protocol is separate. See the [field guide](field-guide.md) for examples.

## Dashboard conversations

The authenticated loopback dashboard reads `chatView` and submits a literal message through `changeChat`. It does not parse chat text as a Slack command or grant tools. A connected, paired local profile can send to Codex and Claude Code in subscription mode. The provider is fixed for a conversation. The queue checks billing again at dispatch and the native adapters verify sign-in. The dashboard has no paid chat send path. Reading a view and refreshing local status make no model calls.

A submission carries a request UUID and a fingerprint of the displayed state. This binds the paired destination, worker, stop epoch and subscription choices. For an existing chat it also binds the conversation, native session, latest turn and outstanding queue, including the attempt count. The write transaction checks the fingerprint, records the change and audit event, and stores a receipt with the payload digest and chat ID. An identical submission returns its receipt. A changed submission cannot reuse that UUID. Receipts survive deletion of the local conversation and contain no prompt text.

Slack and the Mac share the ordered queue and answer outbox. The Mac waits for earlier turns before accepting another reply. Slack can queue follow-ups. A blocked, uncertain or capacity-limited first turn holds later messages. The Mac dashboard and local Slack inbox show the reason. Retrying or skipping in the dashboard requires confirmation against that exact attempt. A receipt prevents duplicate queue mutations, but external delivery may still be uncertain. Relay never automatically retries an uncertain provider call.

## Public build boundaries

The support report is an allowlist built from profile flags and cached states. Unknown values collapse to fixed strings. Login observations expire after one hour. It never runs a provider, reads a credential store or sends the report. Saving from the dashboard exports the exact preview.

The Mac production dependency tree excludes the Claude Agent SDK, native clients and optional platform binaries. The optional metadata installer uses an independent npm lockfile, a private staging directory and an atomic rename. It disables lifecycle scripts and omits optional dependencies. If session verification fails, dispatch remains blocked. Subscription-only Keychain mode reads the two Slack items exclusively.

The [release checks](release.md) distinguish source kits, ad hoc Mac test images and Developer ID images. Signed builds embed the commit and architecture. Verification binds a local human review record to the final disk hash. Checksums detect accidental changes and must be obtained through a trusted channel. No pilot record is collected remotely.

## Personal pilot controls

`node scripts/setup.mjs pilot` runs the Mac wizard against ~/.relay-pilot with a restricted environment, subscription worker modes, no API credentials and a zero-dollar API ceiling. It preserves the Mac login for the official Claude CLI and keeps Codex in the pilot profile. The dashboard rejects attempts to enable metered API settings in this mode. Both workers require separate permission in the local setup wizard, recorded in the pilot database. The adapter checks it before using saved sign-ins, including on resume. Stop the listener to change it. Claude SDK metadata access is disabled in the pilot. Provider-side usage controls are still required. See the [provider review](provider-review.md).

The release inventory rejects the six [previous notice exceptions](notices.md). Optional paid Claude chats call the fixed Messages URL directly. Redirect responses and incomplete replies never trigger a second request. Codex spend blocks and reported Claude overages stop work for the owner to review.
