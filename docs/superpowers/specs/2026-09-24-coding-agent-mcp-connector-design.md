# Coding-agent (MCP) connector — design

## Goal

Replace the claude.ai page-driving connector (broken by claude.ai's 2026 layout
change, and fragile by nature) with an officially supported path: the user works
in a **coding agent** — **Claude Code** first, **Antigravity** next — on their own
subscription, and the agent gets AppSheet tools through a small local **MCP
server** that talks to the add-on's sidebar.

The agent reads the open app, writes and **stages** a changeset into the Build
tab, and can run **Build now** — each build confirmed by the user through the
agent's tool-permission prompt, or by clicking Build now. Nothing is ever saved
until the user clicks **Save** in AppSheet.

Audience: the owner and their team (a few people who can follow setup steps).

## Decisions

| # | Decision |
|---|---|
| D1 | Connect through **MCP**, not by driving a chat web page and not via the Agent SDK (third-party products may not use a user's claude.ai login). |
| D2 | Helper ↔ add-on transport = **WebSocket on 127.0.0.1**, held by the **sidebar** (not the background script, which Firefox can suspend). |
| D3 | The helper ships inside the **AppSheet skill repo turned plugin** (`t4nk3rchu/appsheet-architect`), so one install gives the agent the skill and the tools. |
| D4 | Security = accept only `Origin: moz-extension://…`, bind 127.0.0.1 only. **No pairing token** in v1. |
| D5 | **Remove** the claude.ai session mode. Claude in the add-on = **API key only**. Gemini Gem mode stays (for now). |
| D6 | New provider **"Coding agent (MCP)"** (`provider: "agent"`). In that mode the sidebar shows **Build + About only**; all other tools stay available with the other providers. |
| D7 | Four tools, including **`appsheet_build`** (agent can run Build now). Confirmation = the agent's per-tool permission prompt. |
| D8 | Fixed port **47813** on both sides; not configurable in v1. |
| D9 | Claude Code packaging first; Antigravity manifest added after verifying its layout with a real install. |

## Architecture

```
Coding agent (Claude Code CLI / desktop Code tab; later Antigravity)
  └─ plugin "appsheet-architect"
       ├─ skill  skills/appsheet/ (AppSheet know-how + changeset format)
       └─ MCP helper  mcp/server.mjs  (stdio MCP to the agent; started by the agent)
             ▲  WebSocket ws://127.0.0.1:47813  (Origin must be moz-extension://)
             ▼
Firefox: AppSheet Copilot sidebar, provider = "Coding agent (MCP)"
  └─ agent-link: connects while open, runs tool requests
             ▼  existing bridge (callBridge → active tab)
AppSheet editor tab (read app; apply changeset on Build)
```

The sidebar talks to the editor exactly as today (`getSchema`, `getTables`,
`applyChangeset`, `editorReady`); the new code only adds a second way to trigger
the Build tab's existing validate/apply flow.

## Tools (MCP server `appsheet-copilot`)

All tools act on the AppSheet app open in Firefox's **active tab** (same rule as
the sidebar today). Errors come back as plain-text tool errors the agent can
relay.

### `appsheet_get_app` — no input
Returns:
```json
{
  "appId": "…", "appName": "…",
  "tables":      [{ "name": "Tasks", "columns": [{ "name": "status", "type": "Enum", "values": ["New","Done"] }] }],
  "views":       [{ "name": "Tasks_Deck", "type": "deck", "table": "Tasks" }],
  "slices":      [{ "name": "Open tasks", "table": "Tasks" }],
  "actions":     [{ "name": "Mark done", "table": "Tasks", "type": "SET_COLUMN_VALUE" }],
  "formatRules": [{ "name": "Overdue", "table": "Tasks" }],
  "bots":        [{ "name": "Notify owner" }]
}
```
`tables` = existing `extractTables` output. The name lists come from the
always-loaded `currentApp().appTemplate` (the `cached*` lists are empty until the
user opens those editor pages): slices `AppData.TableSlices[]` (`Name`,
`SourceTable`), actions `AppData.DataActions[]` (`Name`, `Table`, `ActionType`),
format rules `Presentation.FormatRules[]` (`Name`, `TableOrSlice`), bots
`Behavior.AppBots[]` (`Name`). Where views live is found in the spike. A list that
can't be read is returned empty, never blocks the call.

### `appsheet_stage_changeset` — `{ appId, changes }`
- Refuses if `appId` ≠ the active app ("The open app changed — call appsheet_get_app again").
- Replaces the Build box with `{"changes": …}` (pretty-printed), runs the existing
  validator, shows a *"Staged by your coding agent"* banner.
- Returns `{ appName, changeCount, plan: string[] (summarize()), issues: [{ level, msg }] }`.
- The tool description says it replaces whatever is in the box.

### `appsheet_build` — `{ appId }`
- Runs **Build now** on the Build box **as it is now** (including any user edits).
- Refuses when: box empty / not valid JSON / validation has an `error`-level
  issue / `appId` ≠ active app / editor not ready / a build is already running.
- Same path as the button: backup first, then `applyChangeset`.
- Returns `{ results: [{ label, level: "ok"|"warn"|"error", detail? }], saved: false,
  note: "Not saved — the user must click Save in AppSheet." }`.

### `appsheet_get_build_result` — no input
Returns the last build (by the user or the agent): `{ status: "none" }` or
`{ status: "built", appId, by: "user"|"agent", at, results }`.

### Timeouts
Helper waits for the sidebar's reply: 30 s for get_app / stage / get_build_result,
10 min for build. One request at a time; a second concurrent request gets
"The sidebar is busy with another request."

## Helper ↔ sidebar protocol

JSON text frames over one WebSocket.

```
sidebar → helper   { "type": "hello", "addonVersion": "1.4.0" }
helper  → sidebar  { "type": "call", "id": 7, "tool": "appsheet_stage_changeset", "args": { … } }
sidebar → helper   { "type": "result", "id": 7, "ok": true,  "result": { … } }
sidebar → helper   { "type": "result", "id": 7, "ok": false, "error": "…" }
```

- Helper accepts the upgrade only if `Origin` starts with `moz-extension://`
  (browsers always send Origin; web pages can't forge it). Otherwise HTTP 403.
- One sidebar at a time: a new connection replaces the old one (reloaded sidebar).
- Sidebar reconnects every 3 s while provider = agent and the sidebar is open.

## Helper behaviour (mcp/server.mjs)

- stdio MCP server exposing the four tools; WebSocket server on 127.0.0.1:47813.
- **Port busy** (another agent session's helper, or another program): keep
  retrying the bind every 5 s — the next session takes over when the first
  closes. Meanwhile tools reply: "Another coding-agent session has the AppSheet
  connection — use that session, or close it."
- **No sidebar connected**: "Open the AppSheet Copilot sidebar in Firefox and set
  Provider → Coding agent (MCP)."
- Written in plain JS using `@modelcontextprotocol/sdk` + `ws`, bundled into one
  committed file (`mcp/server.mjs`), so installing the plugin needs no npm step.
  Requires Node.js on PATH (Claude Code's native installer does not include it —
  a documented setup step).

## Add-on changes

### Provider "Coding agent (MCP)"
- New entry in Settings → Provider. No key or sign-in fields — only a status
  light: **Connected** / **Waiting for your coding agent**, plus one line of
  setup help linking to the README section.
- Tabs: **Build** and **About** only. The header **Link** button is not shown.
- Build tab in this mode: no request box, chips or Generate. Shows the status,
  then the JSON box (still editable), change list, **Build now**, results.
  Empty state: *"Ask your coding agent for a change — it will appear here to review."*
- All other providers keep all seven tabs unchanged.
- The options page (`src/popup/App.tsx`) lists the new provider too; `Settings.provider`
  gains `"agent"`, and `isSessionMode` stays false for it (no Link, no chat tab).

### Shared build logic
Move the Build tab's "parse + validate the box" and "Build now" logic out of the
`BuildApp` component into a small module/hook used by both the button and the
agent-link handlers. Lift the box text, validation and last results into
`Sidebar` (like `chatMsgs` today) so agent calls and the UI share one state.

### agent-link (new, sidebar)
WebSocket client + the four handlers. Handlers call the shared build logic and the
existing `lib/appsheet` functions. `get_app` adds a new bridge action (or extends
`getSchema`) to read the name lists from `currentApp()`.

### Remove the claude.ai session mode
- Delete `src/content/claude-driver.ts`; remove the `claude.ai` host permission
  and content script from the manifest.
- Background: drop the Claude connector branch (Gemini Gem keeps the session
  path).
- Settings: remove `claudeAuthMode`, `claudeSkillSource`, `claudeSkillName`.
  Stored values are ignored; a user on claude.ai session mode lands on
  **Claude (API)** and sees "Add your API key in Settings first".
- Remove the related Settings UI (sidebar + options page), i18n strings, tests.
- "Claude (claude.ai)" provider label → "Claude (API)".

### Firefox specifics
- If Firefox's default extension-page CSP blocks or upgrades `ws://127.0.0.1`
  (`upgrade-insecure-requests`), set `content_security_policy.extension_pages`
  explicitly (spike decides).
- Removing the claude.ai permission means the 1.4.0 update needs no new
  permission prompt (assuming the local WebSocket needs none — spike confirms).

## Plugin (repo t4nk3rchu/appsheet-architect)

```
appsheet-architect/
├─ .claude-plugin/
│   ├─ plugin.json        { name: "appsheet-architect", version, description }
│   └─ marketplace.json   { name, owner, plugins: [{ name: "appsheet-architect", source: "./" }] }
├─ .mcp.json              { mcpServers: { "appsheet-copilot": { command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/mcp/server.mjs"] } } }
├─ skills/appsheet/       SKILL.md + references/ + scripts/  (git mv from the repo root; content unchanged)
└─ mcp/
    ├─ src/server.js      source
    ├─ server.mjs         bundled, committed
    └─ package.json       dev-only: sdk, ws, bundler
```

- Install: `/plugin marketplace add t4nk3rchu/appsheet-architect` →
  `/plugin install appsheet-architect@appsheet-architect`.
- SKILL.md gains a section: when the `appsheet_*` tools are available — call
  `appsheet_get_app` first; write the changeset per `references/extension-changeset.md`;
  `appsheet_stage_changeset`; fix any reported issues and restage; then ask the
  user to review, or call `appsheet_build` if they asked you to build; always
  remind them to Save in AppSheet.
- Uploading the skill to claude.ai now uses the `skills/appsheet/` folder.
- `references/extension-changeset.md` stays a verbatim mirror of this repo's
  `instruction.md`.
- **Antigravity** (after Claude Code works): add its `plugin.json` +
  `mcp_config.json` pointing at the same `skills/` and `mcp/server.mjs`, after
  confirming the layout with a real install.

## Safety and privacy

- Unchanged: structure only, backup before every build, nothing saved until the
  user clicks Save in AppSheet.
- Changed: "every change is user-confirmed" now means **either** clicking Build now
  **or** approving the agent's `appsheet_build` permission prompt. README says:
  keep confirming each build by not choosing "always allow" for `appsheet_build`.
- The helper listens on 127.0.0.1 only and accepts only Firefox add-on pages.
  Known limit: another installed Firefox add-on could connect (pairing token is
  the upgrade if that matters).
- App structure goes sidebar → local helper → the user's own agent/model. AMO
  listing's privacy/safety text updated by hand.

## Error handling (what the agent sees)

| Situation | Message |
|---|---|
| No sidebar connected | Open the AppSheet Copilot sidebar in Firefox and set Provider → Coding agent (MCP). |
| Port held by another session | Another coding-agent session has the AppSheet connection — use that session, or close it. |
| Editor not open / not ready | Open the AppSheet editor as the active Firefox tab, then try again. |
| App changed | The open app changed — call appsheet_get_app again. |
| Build refused | Specific reason: empty box / invalid JSON / N errors in the changeset / build already running. |
| Sidebar busy | The sidebar is busy with another request. |
| Timeout | The sidebar didn't answer in time (N s). |

## Order of work

0. **Spike** (throwaway, go/no-go): (a) sidebar opens `ws://127.0.0.1` under
   Firefox MV3 CSP; (b) the desktop app's Code tab starts a plugin's MCP server
   (one-tool "ping" plugin) — if not, CLI works and desktop gets a manual MCP
   entry; (c) live `currentApp()` name lists. Stop and report if any fails.
1. Helper + its tests (plugin repo).
2. Add-on: provider, agent-link, handlers, shared build logic, Build-only mode + tests.
3. Remove claude.ai mode.
4. Plugin packaging + skill section + install from GitHub + manual end-to-end run.
5. Antigravity manifest + install test.
6. Docs (README "Use with a coding agent", safety wording, DEVELOPMENT.md
   protocol), version 1.4.0, release tag (AMO submit). AMO listing text by hand.

## Testing

- **Helper** (node:test, fake WebSocket client): rejects non-`moz-extension://`
  origins; routes results to the right call by id; "no sidebar" error; timeout;
  busy; second instance reports "another session" and takes over after the first
  exits.
- **Add-on** (vitest, bridge mocked): stage returns plan + issues and replaces the
  box; `appId` mismatch refused; build refused with errors / empty / invalid JSON;
  build result stored with `by`; Build-only tab set for provider agent; claude
  settings migration.
- **Manual end-to-end**: Claude Code → "add a Status column to Tasks" → staged →
  approve `appsheet_build` → change visible in the editor → Save.

## Non-goals (v1)

Claude desktop *chat* (non-Code) and claude.ai web connectors; Chrome; pairing
token; configurable port; several sidebars or a shared hub across agent sessions;
agent-triggered Save; the other sidebar tools (Formula/Explain/Fix/Ask/Types) in
agent mode.
