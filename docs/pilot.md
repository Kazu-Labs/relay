# Try Relay and report a problem

Relay is a developer alpha for one person, one private Slack DM and a Mac you control. The source review kit includes a demo, searchable guide, Slack manifest and source. It contains no Mac installer. Do not disable Gatekeeper to run a preview.

## Try it without accounts

1. Open `Relay-demo.html` locally in a browser. Choose **New chat → Test strategy → Start chat**. Continue the conversation, then open the update from another project. Everything here is simulated.
2. Open `Relay-guide.html`. Press **/** to search for “account”, “approval” or “sleep”. The HTML files work offline. External documentation links require internet access.
3. To review the source, open the inner ZIP. Run `node scripts/setup.mjs` from its source folder with Node 24.14+ and pnpm 11.25.0. This installs locked packages and starts a local demo. Keep its private URL to yourself.

For file integrity, compare the outer ZIP hash with a value you got through a trusted channel. On macOS, run `shasum -a 256 -c SHA256SUMS` inside the extracted folder to check its contents. The enclosed checksums alone cannot establish who published the kit.

## Start a separate pilot on your Mac

Read [Provider rules](provider-review.md) before sending real work. Install Node 24.14 or later with npm. Open Terminal in the extracted source folder and run `node scripts/setup.mjs pilot`. The command installs locked dependencies, builds Relay and opens the wizard. Use the same command to reopen it. Keep this Terminal window open during setup. No GitHub admin access is needed to run Relay.

The pilot uses ~/.relay-pilot. Your regular Relay profile is separate. The launcher ignores inherited model and Slack keys and fixes API spending at $0 for Relay's optional model APIs. It cannot disable charges on a provider account. Claude Code uses your regular Claude.ai profile. Codex signs in separately. Choose a new Slack test app and keep your Mac awake with the lid open.

On **Subscriptions**, click **Plan rules** and check whether your plan allows local, Slack-triggered automation. Turn off provider overages. Select **Review** for one eligible worker, confirm only once you know it is permitted and use **Sign in** if needed. Unconfirmed workers stay off even with a saved login. Select **Continue with one agent** to pair Slack. Claude SDK imports are off throughout this pilot.

After pairing, send `usage`. Check for a verified subscription and disabled API access. Try `new Codex Pilot | Give me a three-step launch checklist` if Codex is eligible. Reply in its thread with `Make it shorter`. Check the same conversation on your Mac and the usage page of your provider before continuing.

Use **Setup → Stop listener** when finished. Closing the page or quitting the Terminal window alone may leave the listener running. The unsigned app preview uses the regular profile, so continue using the source command for this isolated pilot.

## Test with your own accounts

Use a separate Slack test workspace, a disposable project and your own eligible subscriptions. Review provider terms, sign-in mode and overage controls. Never send credentials to a maintainer. The wizard requires a personal profile. Leave paid API access off and the budget at zero. A local subscription task requires an awake Mac. Cloud-assisted mode can queue work while it sleeps.

1. On a clean test Mac, use an approved signed build or follow the source setup in the guide. Time the installation separately from pairing. Stop at unexpected permission prompts or security warnings.
2. Follow **Mac setup**. Pair your private Slack DM. Send `usage`. Confirm the worker modes before sending anything to a model.
3. Try a question with Codex and another with Claude Code. Reply once in Slack and once on the Mac. Confirm the right session continues. Check provider account activity for unexpected charges.
4. Use **Create Playground** for a read-only review, then try a two-agent fix. Decline a change once. Approve the reviewed plan on the next attempt. Check failing and passing tests, browser evidence, independent review and the original checkout.
5. Try an old approval button. Disconnect and reconnect. Use **Emergency stop** and verify nothing replays after unlock. If delivery is uncertain, inspect the provider first. A retry may send the message twice.
6. Quit, reopen and check history. Test an upgrade and recovery using disposable data before keeping real work in Relay. Disable startup items and remove the test installation when done.

## Get help without sharing your workspace

Open **Safety → Preview support report → Save report**, or run `relay support`. It shows OS family, architecture, Node and Relay versions, selected modes, cached login and connection states, and flags for work that needs attention. Checks can be stale. The report does not run providers or send anything. Inspect the entire file before sharing.

For an ordinary bug use the [issue form](https://github.com/Kazu-Labs/relay/issues/new/choose). Use fictional names and include just the steps, expected result and actual result. The report is optional. Avoid raw logs, profile files, dashboard links, medical or financial details, screenshots of private projects and account identifiers.

For a security concern, stop dispatch and see SECURITY.md. Use private vulnerability reporting if available. Otherwise ask for a private channel without posting details. If a token was exposed, rotate it at the provider. Removing a local profile cannot recall messages, grants or copies already sent elsewhere.

## Stop or roll back

1. Stop dispatch, check in-flight work and preserve wanted patches. Quit Relay and stop listeners on other machines. Remove login items or launch agents you enabled.
2. Back up the stopped profile and worktrees to encrypted storage. The default profiles are ~/.relay and ~/.relay-cloud. They can include credentials and private text.
3. If a build fails, keep the affected profile for local review. Restore a known compatible build with its matching backup while disconnected. Reconcile outstanding work with Slack and providers before reconnecting. Never run old and new listeners against one profile or automatically resend uncertain turns.
4. To leave the pilot, revoke links, uninstall the test Slack app and rotate its tokens. Remove test credentials from Keychain, optional cloud resources and local data once you have verified your backups. Provider histories and billing records have their own retention controls.
