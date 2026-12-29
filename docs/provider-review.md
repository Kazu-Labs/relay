# Provider rules for the personal pilot

Scope reviewed on 2026-12-29 · Codex 0.180.0, Claude Code 2.1.358 and optional Claude Agent SDK 0.3.358. This is an engineering assessment for one person using their own machine and accounts. Login checks do not prove a plan includes a particular type of use. The current legal and support pages were unavailable during review. Check them before live use and again before distribution.

The isolated pilot starts with both workers off. Review each plan separately on **Subscriptions**. Confirm only an eligible worker. Without confirmation that worker cannot access a saved session or receive prompts through the pilot. Revisit this screen with the listener stopped to disable it.

## Start with one private Slack app

Use a disposable workspace where you have permission to install a bot. The local manifest requests direct-message history and message posting. The app-level token opens Socket Mode. A paired Slack account can authorize work, so use MFA and never share the account. Install one listener per app. Workspace administrators and retention policies may affect messages.

Review [Slack API terms](https://slack.com/terms-of-service/api) and [Socket Mode](https://docs.slack.dev/apis/events-api/using-socket-mode/). Distributing open source for users to install their own Slack apps is different from offering a centrally operated Slack app. No Marketplace or organization-wide approval has been established.

## Codex

OpenAI's [Codex README](https://github.com/openai/codex#using-codex-with-your-chatgpt-plan) documents ChatGPT sign-in. The [App Server protocol](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md) exposes account, limit, thread and turn methods. The pinned schema contains the fields used for these operations. Relay checks the account type and plan before dispatch. Use the official login in the wizard. The pilot uses its own Codex profile.

Confirm current [plan inclusion](https://help.openai.com/en/articles/11369540-codex-in-chatgpt), [authentication guidance](https://developers.openai.com/codex/auth/) and [terms](https://openai.com/policies/terms-of-use/) for local App Server automation. Turn off automatic purchases and check for an existing credit balance or other metered features. Relay stops at reported exhausted windows or an explicit spending block. Missing limits are unknown. Relay never requests reset credits. A ChatGPT login does not guarantee that the provider will consume only included capacity.

## Claude Code

The [official client](https://github.com/anthropics/claude-code) has its own terms. Its [changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md) discusses headless mode, usage credits and rate events. The pinned client supports print, structured output, restricted tools and resume. Relay launches that CLI after checking first-party Claude.ai login and plan. It does not copy a browser session, read private OAuth tokens or pass a Claude API key to a subscription child.

Before enabling this worker, check [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance), [authentication](https://code.claude.com/docs/en/authentication), [programmatic execution](https://code.claude.com/docs/en/headless) and your [consumer terms](https://www.anthropic.com/legal/consumer-terms). Confirm that your plan allows an external local application to invoke the official CLI in print mode on prompts you send by Slack, and check how those turns are billed. A CLI flag alone is insufficient. If unclear, leave Claude disconnected and use a single eligible worker or the offline demo. Do not offer pooled accounts, subscription access as a service or automatic billing fallback.

Disable extra usage, usage credits, fast mode and auto-reload where applicable. The client may send a rate event only after a request starts. Relay stops when an event reports overage in use or enabled, preserving the session for review. Check provider activity before resuming. It cannot reverse charges already incurred.

## Optional imports and APIs

- The [Agent SDK license and terms](https://github.com/anthropics/claude-agent-sdk-typescript#license-and-terms) reference Anthropic's commercial terms. Relay only uses its local list and metadata functions for optional Claude session imports. No subscription inference runs through that SDK. The isolated pilot blocks this SDK lookup and its installer. For other profiles, leave imports off until you confirm the terms apply to your use. The Mac app ships no provider CLI or Agent SDK. Development installs include the SDK for tests and local import tooling.
- ChatGPT and Claude web subscriptions do not provide API billing. The optional OpenAI Responses and Anthropic Messages integrations use separate explicit keys. A web export makes a copy of selected text. Relay cannot open or update a live consumer web conversation. The personal pilot leaves both paid paths and the Chief off.
- Do not use customer or sensitive data during the pilot. Check provider retention, geographic and workspace rules. If a provider requires a different contract, use only an independently authorized mode. Never use a proxy or alternate credentials to bypass a limit.

## Before launch

Record the review date, actual plan, tool versions, permitted uses and billing evidence in your private release notes. Check one new chat and one resumed turn in each eligible account, then inspect provider usage. Verify an interrupted task stays held. Keep the provider terms checkbox incomplete until you have current policy evidence. Neither successful authentication nor an offline test provides that evidence.
