# Development

Build, test and release notes for AppSheet Copilot. For using the add-on, see
[`README.md`](./README.md).

## Tech stack

- TypeScript, React
- [Vite](https://vitejs.dev/) + [`vite-plugin-web-extension`](https://github.com/aklinker1/vite-plugin-web-extension)
- [`webextension-polyfill`](https://github.com/mozilla/webextension-polyfill) (all extension API access goes through `browser.*`)
- [`fflate`](https://github.com/101arrowz/fflate) for reading uploaded `.zip` skill packages (no `eval`)
- [Vitest](https://vitest.dev/) for unit tests
- [`web-ext`](https://github.com/mozilla/web-ext) for linting, packaging and AMO submission

## Building

Requires Node.js 22.

```bash
npm install
npm run build:firefox   # production build → dist/
npm run dev             # watch build + launches Firefox via web-ext
npm run lint:ext        # lint the built extension in dist/
```

The build output in `dist/` is the extension; `dist/manifest.json` sits at its root.
To try a build, open `about:debugging#/runtime/this-firefox` → **Load Temporary
Add-on…** → pick `dist/manifest.json`.

> **Windows:** the scripts set `TARGET` inline (`TARGET=firefox vite build`), which only
> works in a POSIX shell. Run them from **Git Bash** or WSL, or in PowerShell:
> `$env:TARGET="firefox"; npx vite build`.

The manifest `description` must be 132 characters or fewer, or the build fails.

## Testing

```bash
npm test          # vitest run
npx tsc --noEmit  # type-check
```

## Coding-agent connection

The **Coding agent (MCP)** provider connects the sidebar to a local helper that ships
in the `mcp/` directory of [`t4nk3rchu/appsheet-architect`](https://github.com/t4nk3rchu/appsheet-architect)
(installed into Claude Code / Antigravity as a plugin). It's a plain WebSocket, not
MCP itself — the helper speaks MCP to the coding agent on one side and this small
protocol to the sidebar on the other.

- **Port:** `127.0.0.1:47813`. The desktop app / CLI starts one helper per Claude Code
  session; the first to start binds the port and acts as hub, relaying calls for the
  others (peers), so any open session can reach the tools, not just the one that
  happens to hold the port.
- **Origin rule:** the helper's WebSocket server accepts only two kinds of client —
  a `moz-extension://` origin (the sidebar), or a connection with no `Origin` header
  that presents the `appsheet-copilot-peer` subprotocol (another helper acting as a
  peer). Everything else gets `403`.
- **Frames:**
  - Sidebar → helper, on connect: `{ type: "hello", addonVersion }`.
  - Helper → sidebar, one call at a time: `{ type: "call", id, tool, args }`.
  - Sidebar → helper, the reply: `{ type: "result", id, ok, result }` or
    `{ type: "result", id, ok: false, error }`.
  - Peer-to-peer relay frames are the same `call` shape plus `timeoutMs`, sent over a
    connection opened with subprotocol `appsheet-copilot-peer` and no `Origin`.
- **Why the CSP change:** Firefox's default MV3 `extension_pages` CSP adds
  `upgrade-insecure-requests`, which rewrites the sidebar's `ws://127.0.0.1:47813` to
  `wss://` and breaks the connection. `src/manifest.ts` sets an explicit
  `content_security_policy.extension_pages` (`script-src 'self';`, no
  `upgrade-insecure-requests`) for Firefox only.
- **Sidebar-side code:** `src/lib/agent-link.ts` — `connectAgentLink()` is the
  WebSocket client (retries every 3 s while the provider is set to `agent`);
  `handleCall()` answers the four tools (`appsheet_get_app`,
  `appsheet_stage_changeset`, `appsheet_build`, `appsheet_get_build_result`) and is
  unit-tested with injected `AgentDeps`, no real socket needed.

**Testing it locally:** in Claude Code, `/plugin marketplace add <local checkout of
appsheet-architect>` then `/plugin install appsheet-architect@appsheet-architect`, and
start a session (it starts the helper). Load a dev build of this extension, open the
sidebar on an AppSheet app, set **Provider → Coding agent (MCP)**, and check the Build
tab shows **✓ Connected to your coding agent**; then ask the agent to call
`appsheet_get_app`. After changing the helper, update the installed plugin copy and
close every agent session so no old helper keeps the port. The helper's own tests:
`cd mcp && npm test` in that repo.

## Releasing

1. Bump `version` in both `package.json` and `src/manifest.ts`, and commit.
2. Push a matching tag:

   ```bash
   git tag v1.3.1 && git push origin v1.3.1
   ```

The add-on is **self-distributed**: it is not listed on addons.mozilla.org (the AMO page is
invisible), but Firefox only installs Mozilla-signed add-ons, so each release is signed on
AMO's **unlisted** channel.

[`.github/workflows/release.yml`](./.github/workflows/release.yml) runs the tests, builds,
fails if the tag doesn't match the built manifest version, has Mozilla sign the build
(automatic, usually minutes; needs the repository secrets `AMO_JWT_ISSUER` and
`AMO_JWT_SECRET` from https://addons.mozilla.org/developers/addon/api/key/ on the account
that owns the add-on), and attaches `appsheet-copilot-<version>.xpi` plus an
`updates.json` to the GitHub Release. The release fails if the secrets are missing.

Updates: `src/manifest.ts` sets `gecko.update_url` to
`…/releases/latest/download/updates.json`. Firefox polls that file, which always names the
latest release's `.xpi`. Mozilla accepts each version number once across both channels, so
never re-tag a version — bump it instead.

## AMO source review

The code is bundled and minified, so AMO reviewers get the source archive plus these
build steps: `npm install` then `npm run build:firefox` produces `dist/`. The manifest
sets `strict_min_version: 142` (the floor for `data_collection_permissions`) and
declares that the optional AI features transmit app structure to the provider the
user configures.

## Icons

`public/icons/icon48.png` and `icon128.png` are a magic-wand-and-sparkles mark on an
AppSheet-green rounded square. They live under `public/` because Vite copies that
directory verbatim into the build root, so the manifest's `icons/icon48.png` paths
resolve.
