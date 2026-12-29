# Dependency notices

The source is released under the MIT license in LICENSE. Third-party components keep their own terms. A maintainer must check the exact build before distributing binaries.

## What ships

- The Mac runtime includes production JavaScript packages, Node, fonts and demo assets. See `runtime-inventory.json` and `THIRD-PARTY-NOTICES.txt` inside Relay.app/Contents/Resources/runtime for package paths, declared licenses and files found in each package. The Node license is in NODE-LICENSE for signed builds and ZIP previews. The demo includes Inter and Newsreader license files in ui/demo.
- The package inventory covers real package directories under node_modules. It does not classify bundled code inside another file, system frameworks, Node itself or an optional Sparkle distribution. Review those separately. Keep required license and attribution files with any redistributed copies.
- Codex, Claude Code, their sign-ins and the optional Claude Agent SDK are installed locally by the user. Mac packages carry installation manifests. The source checkout uses the SDK for local metadata during development. Docker images and optional integrations have separate terms.

## Disposition of six previous findings

All six packages have been removed from the distributed Relay application. The inventory now rejects them at any version and also rejects a bundled npm folder. The production staging check found 117 JavaScript packages and zero missing notice files or license labels. Verify this against every final build. This resolves the packaging findings by exclusion. It does not settle conflicting upstream grants.

- **standardwebhooks** came through the Anthropic API SDK. Optional paid chat now calls the official Messages endpoint directly with a dedicated key, bounded timeout, no redirect following and no automatic retries. The Agent SDK and its dependencies remain available for development or explicitly requested local imports.
- **The other five packages** came through npm. The app no longer includes npm or its dependencies. When an owner chooses to install clients or imports, or build the runner, the Mac retrieves [npm 11.19.1](https://registry.npmjs.org/npm/-/npm-11.19.1.tgz) from the official registry. It checks a pinned SHA-512 digest before extraction and removes the temporary installer after use. Installs use locked dependency manifests. Docker images and locally installed tools are separate from the app.

The following evidence identifies what to recheck before ever reintroducing these packages. Do not distribute a development checkout with installed dependencies, a private profile, a local image or a previous preview alongside a release.

| Package | Evidence to check |
| --- | --- |
| standardwebhooks 1.3.0 | Package declares MIT without a separate license file. The [repository license at the published revision](https://github.com/standard-webhooks/standard-webhooks/blob/daee8284cfe9d4e435ec16e3e68a8f30084d6aaf/LICENSE) says Apache-2.0. Resolve applicability and retain required notices before distributing. |
| @npmcli/agent 4.0.2 | npm previously bundled the ISC declaration. Confirm attribution against the [published source](https://github.com/npm/agent/tree/db7852869c74ceb8985d7c36b291a2e7a866741c). |
| @sigstore/verify 3.1.1 | Check the [Apache-2.0 license](https://github.com/sigstore/sigstore-js/blob/c1dc7d4778a450787fc72b083f2490ad02b714c6/LICENSE) and any notices. |
| qrcode-terminal 0.12.0 | A license file was included but the manifest lacks a single license string. Check vendored code too. |
| spdx-exceptions 2.5.0 | Check the [upstream attribution](https://github.com/kemitchell/spdx-exceptions.json/tree/3aa64bec339abc6a3eca00c3436aaa7e154b8799) and CC-BY-3.0 declaration. |
| spdx-license-ids 3.0.23 | Check the [CC0-1.0 declaration](https://github.com/jslicense/spdx-license-ids/tree/a2a975daf48bbc2afdc8e7c304405b44c656fd53). |

Use `pnpm release:audit` for current registry advisories on production, runner, clients and the optional import tool. This sends package metadata to the registry. Advisory results do not establish distribution rights or certify the app.
