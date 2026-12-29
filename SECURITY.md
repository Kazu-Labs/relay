# Security and privacy

Relay is an experimental personal service for one trusted local account and one private Slack DM. Run it on a machine you control. Do not expose the database, use it as a hosted service, share logins, or grant access to repositories containing secrets or sensitive data.

## Getting help safely

Use **Safety → Preview support report** or `relay support` to inspect a local report. It contains fixed status labels, operating system family, runtime versions and flags. It never includes raw logs, user messages, URLs, provider output, device identifiers or local paths. The report can still reveal your configuration and whether an action needs attention. Nothing is uploaded. Review it before sharing and remove details you want to keep private. Avoid sending the profile directory, dashboard address, exports or credentials.

## Data leaving the machine

- Slack receives messages, agent reports, checked file names and any requested diff excerpts or owner-shared media. Check image contents and metadata yourself. Anyone with access to the paired Slack account can act as you.
- The Chief receives routing context and review excerpts when configured. The selected coding provider receives a scoped brief, project rules and the output of its terminal commands. Agents can inspect all staged project files. Commands can encode private information in their outputs. Register only projects suitable for the chosen provider. Text matching common credential patterns is filtered. Pattern matching cannot detect all secrets.
- Subscription authentication is checked through official tools. The worker environment allows basic process variables and provider-specific configuration only. Keep PATH, HOME, Git settings, installed tools, provider profiles and managed policies trusted. Disable additional billing at the provider. Never attach credentials or raw provider logs to an issue.

## Chat and remote worker trust

The listener stores chat prompts, answers, selected export text and the Mac mailbox in plaintext SQLite. Use disk encryption on both hosts. Public repos, cloud-synced folders and issue attachments are unsafe locations for exports. The selected API can receive prior messages when you continue a copy. Keep personal CLI profiles clean. Managed policies and external hooks remain part of the trusted computing base. Native session continuation appends to the original history.

The Mac link is optional and disabled by default. A compromised hub can send instructions to the worker, including approvals. The dedicated Mac key can retrieve queued text and submit replies. Use a private network, pinned host key, forced SSH command and no agent forwarding. Restrict the key to this one account. Revoke it on the hub and stop both processes if either machine is compromised. The owner tuple prevents misrouting and is not a secret.

## Cloud-assisted mode

Only enable this mode if you trust the Slack workspace, Cloudflare account and local machine. The Worker has a public URL. It checks Slack signatures and a five-minute timestamp window before dispatch, then enforces the configured workspace, user and pinned private channel. Cloudflare processes and stores DM text, titles, selected imports, model answers, queued Mac requests and Mac responses. The account administrator could read that data or alter instructions. Use a dedicated personal account with MFA. A compromised Worker can send commands and approvals to the Mac. Keep local projects read-only wherever possible.

The Worker cannot log in to subscription accounts. Only the local worker runs their official CLIs. Keep the generated 256-bit bearer token in private files and Cloudflare secrets. A stolen token and owner ID can access queued messages and forge worker replies or imports. Validate the HTTPS origin, rotate the token at both ends if exposed and protect worker.json as a secret. Store that file securely away from projects after deployment. Use a separate private home for this profile. No application-level end-to-end encryption is provided. Local cleanup does not remove cloud copies. See [removal instructions](docs/modes.md#switching-and-removal).

## What isolation covers

Relay authorizes arbitrary shell commands inside a disposable, non-root Linux container. Assume repository scripts are hostile. The work directory is a filtered copy. No host home directory, Git metadata, Docker socket or Relay credentials are mounted. Network access is disabled. The read-only policy mounts source read-only. Approved writes affect the copy, then a validator imports supported text changes. Dot paths, links and removals are rejected. Verification gets fresh writable scratch copies. Keep the Docker daemon, CLI profiles and images trusted and patched. Do not embed secrets in project images. Configure disk limits in Docker Desktop because bind-mounted staging files can consume local disk. Playwright uses container isolation with its normal Chromium launch defaults. Browser screenshots and logs may contain private data. Approval covers the stated task scope, not a guarantee that proposed code is safe. Review diffs and run project checks in an appropriate sandbox before applying them.

A Git worktree shares repository metadata. It is not an OS security boundary. Git filters, provider configuration, local administrators and concurrent filesystem changes are outside the isolation model. Register only trusted repositories. Do not edit the task directory during work or run the service as root. A storage failure during multi-file application can leave partial changes in the task worktree. Inspect recovery tasks locally.

## Storage and incident response

By default ~/.relay contains a plaintext SQLite database, event history, worktrees, queued media and a separate Codex profile. Use FileVault and private permissions. The CLI export command writes sensitive JSON to a new file. History is retained until manually removed. For removal stop Relay, preserve any wanted patches, remove clean task worktrees with Git from their registered repositories, sign out with official provider tools, and remove the relevant private storage and backups. Slack and provider copies have independent retention policies.

If a pairing code or account is compromised, stop Relay, revoke Slack tokens and affected provider sessions, and start with a fresh private RELAY_HOME. Report security issues privately through the repository's private vulnerability reporting channel if available. Do not include personal data or proof using live accounts.

## Dashboard and emergency controls

Anyone with a live dashboard URL and local access can act as the owner. Never share the URL, expose the port, paste it in Slack or put it behind a tunnel. The dashboard binds only to IPv4 loopback. The browser removes the fragment from its address bar and stores the session secret in sessionStorage. Use a trusted browser without untrusted extensions. Close the tab and stop the dashboard after setup. An active tab refreshes status and keeps the session alive.

Send `emergency stop` to hold dispatch. The Mac needs a successful exchange to learn about a remote stop. Use `revoke mac confirm` from the paired cloud DM to deny the current link token, then stop the device separately and rotate credentials. Neither action can undo existing requests. Local profile revocation leaves files and provider logins on disk. See [recovery and retention](docs/controls.md#stop-and-recover).

Only the current development version receives fixes during the pilot. Use [private vulnerability reporting](https://github.com/Kazu-Labs/relay/security/advisories/new) when enabled. If unavailable, request a private contact from the maintainers without disclosing details publicly.

## New trust boundaries in 0.6

Keep every optional integration disabled until you have reviewed its [access and billing requirements](docs/integrations.md). Treat messaging platforms, authenticated owner devices, private local executables and plugin configuration as trusted. A plugin runs with your operating system privileges. Filtering its process environment does not confine it. A private GitHub token with write access can publish private code. A newly created branch can trigger automation. Check the bound repository and exact patch manually.

Notes, approvals, media, checkpoint patches and imported history are private plaintext data. Only grant memory to destinations entitled to receive it. Team approval also shares the filtered implementation with the reviewer. Generated output and continuing sessions can preserve prior context. Deleting a note cannot withdraw earlier transmissions. Review clips and transcripts before sharing. Voice decoding uses local programs on external media, so keep those programs up to date. Back up private data securely. Never expose the dashboard or its URL to a public reverse proxy, even when configuring a Teams endpoint.

## GitHub environment access

Treat GitHub Deployments write access as production authority. Enable it only for a trusted project and handler that verifies the requested commit and enforces protected environments. A five-minute Slack approval triggers a real deployment request. A rollback redeploys code and cannot undo data changes. Check the current remote state after any timeout. Preview URLs are filtered to an explicitly trusted HTTPS hostname. Access control and protection against redirects are the preview provider’s responsibility.
