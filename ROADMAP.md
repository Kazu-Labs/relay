# Release roadmap

## Developer alpha

Try the dashboard and terminal demos offline. Exercise setup with a separate test workspace. The current build targets one owner per installation. The [release checklist](docs/release.md) tracks evidence required before recommending it to others.

## Private beta

- Verify the current provider contracts, allowed subscription use, overage controls, session resumption and capacity behavior on supported plans.
- Test installation, setup, login, sleep, upgrade, recovery and uninstall on physical Macs. Record hardware, OS and exact CLI versions.
- Have new users onboard independently with their own disposable projects and Slack workspaces. Resolve any unexpected billing, excessive permissions, lost work or repeated dispatch before expansion.
- Review privacy boundaries, dependency redistribution and the signed installer with independent reviewers.

## Public preview

Keep the public source usable while preparing signed downloads. Publish reviewed release artifacts only after release-owner approval. Maintain a dated compatibility table, checksums and a private security response channel. Upgrade through a reviewed Homebrew cask or a signed replacement image.

## Later

Validate the experimental channel adapters and provider interfaces on real installations. Consider a separately authenticated hosted mode. Shared personal subscription credentials and automatic paid fallback are outside the project scope.
