# Terminal execution and browser evidence

Relay 0.2 connects the official local Codex App Server and Claude Code CLI to a disposable Linux shell. The agent chooses commands and receives their output until the turn ends. This supports reading code, applying changes with scripts, running tests, and debugging failures. The Mac runs the provider clients and keeps their login sessions. There is no fallback to an unsandboxed host shell.

## Try a project locally

Open **Projects → Checks** on the Mac. Review the local branch and commit and use **Run checks** to exercise up to eight commands and an optional Chromium assertion. This runs your draft once without a provider login or API key. Only run commands and repositories you trust. Each step runs on a separate filtered copy, so combine dependent build and test steps in the same command. Set a start command that serves the app over loopback, a port from 1024 to 65535, a path starting with `/`, and text Chromium should find. Optionally enter a selector to click first. Clear the expected text to skip the browser step.

The runner must already contain the necessary tools. Checks run offline for up to the project time limit or ten minutes, whichever comes first. Stop or close the dialog to cancel. Results belong to this draft only. Saving is a separate action and does not change write access. Future tasks repeat verification on their own revisions.

## Build and check

Install Docker Desktop on macOS or Docker Engine on Linux. Select a trusted local Docker context backed by a Unix socket. The Mac's login environment and launchd PATH must include the Docker CLI. From this repository:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm runner
pnpm test:docker
node dist/cli.js doctor
```

The local runner image contains Node 24, npm, Python 3, Git, ripgrep, Chromium and Playwright Core. Building downloads packages. Running a task never pulls an image. Rebuild to pick up browser security fixes and after updating the runner. Ensure the Docker VM can mount the private Relay storage root.

The Docker test suite uses generated repositories and fixture providers. It runs the underlying commands, including a real failing test and an independent rerun. No provider sign-in is required. [Live checks](../CONTRIBUTING.md) are separate and can consume subscription allowance.

## Register a project

Use the CLI from the [Mac guide](setup.md). For example, a project with Node built-in tests, a local server and a button might use:

```sh
relay project add Pine "$HOME/Code/pine" --agent codex --write \
  --test 'node --test' \
  --serve 'node server.cjs' --port 3000 --route / \
  --click 'button#run' --expect 'Done'
```

Change the commands and selectors to match your app. The server must run in the foreground on IPv4 loopback or all interfaces inside the container. No port is published. Omit the click for a load-only check. Omit all browser options for non-web projects. Repeat --test up to eight times. Each command gets its own fresh copy, so put dependent steps in one command.

Already registered in 0.1? Keep your task history and explicitly enable the new policy from the Mac. This replaces all verification and image options while keeping the original write ceiling. Pause active work first. Start a **new task** after upgrading. Older approvals and sessions cannot activate this executor.

```sh
relay project configure pine --test 'node --test' \
  --serve 'node server.cjs' --port 3000 --click 'button#run' --expect 'Done'
relay project show pine
```

## A working session

1. DM “Have Codex fix the Pine run button and run the tests.” Or name Claude instead. Omit --write at registration to keep all agent commands read-only.
2. Review the task, provider, mode and requested access. Approve the current write decision. Approval permits multiple commands in this isolated turn. Subscription Manager mode can request one correction within the existing scope and time limit. API worker turns always require explicit approval.
3. Ask for status or use `relay logs TASK_ID`. The audit trail contains command hashes, task and turn identifiers, and exit codes. Shell output goes back to the provider. The Chief receives verdicts and check names, excluding raw test logs and screenshot paths.
4. Review the independent evidence with `relay task show TASK_ID`. Look for exit status, output excerpt and screenshot path. The screenshot lives under ~/.relay/evidence/TASK_ID/rN. Share reviewed evidence using `relay task share TASK_ID /absolute/path/to/image.png`. For an on-demand screenshot button set RELAY_SLACK_SCREENSHOTS=1 and grant files:write, reinstall the Slack app, then restart Relay. Only click if you want the image sent to the paired DM.
5. Reply to the report to revise the same session, or accept and [export a patch](../README.md#review-locally). Inspect any changed tests. A command passing proves its exit status. Test code can be changed by a writing agent. The desktop browser checks an HTTP success, optional click, visible expected text and uncaught page errors. It cannot certify real-device performance.

## Offline dependencies

Host node_modules, local environment files, dotfiles and credentials stay outside the sandbox. Use a reviewed local image containing Linux dependencies. For example, in a trusted Node project, build the following Dockerfile using a minimal context containing the two manifests. The parent /node_modules is discoverable from /work. For tools that require project-local modules, copy dependencies from a trusted image path as part of each command.

```dockerfile
FROM relay-runner:local
USER root
WORKDIR /
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
ENV PATH="/node_modules/.bin:${PATH}"
USER node
WORKDIR /work
```

Build locally with `docker build -t pine-tools:local .` in the minimal context and set `--image pine-tools:local` on project add or configure. Do not include secrets, API keys, credential helpers or private network configuration in the image. Custom images must support numeric non-root users, /usr/bin/timeout and /bin/sh. The browser always uses the separate Relay runner. Rebuild after dependency changes.

## Limits and recovery

- Each invocation starts a new /bin/sh in /work. Files persist for the turn. Shell variables, detached processes, working directory changes and /tmp do not persist. No interactive TTY, network installs, host tools, local Git history or public previews.
- Commands have a 90-second deadline, 2 MiB output limit per stream and a 24,000-character tail returned to the agent. The task also has an overall time budget. Each turn allows 80 terminal calls. The container has a read-only base, no Linux capabilities, no new privileges, 1.5 GiB memory, two CPUs and 192 processes.
- Staging filters sensitive paths, common key patterns and links. Eligible text files are limited to 4 MiB each and 64 million characters total. Selected tracked image and font assets are available read-only. Only up to 30 text files can be added or changed per turn. No deletions, new binaries, mode changes or links are imported. Common generated directories are excluded. Bare project directories without a commit cannot be registered.
- A missing image, unverified login or unsupported tool interface stops execution. Check Docker, CLI versions, authentication and `relay logs`. After an interruption, unfinished writes may remain in a private staging directory recorded as quarantined. Treat those files as untrusted. Review the task worktree before an explicit retry. No automatic replay or billing switch occurs.
