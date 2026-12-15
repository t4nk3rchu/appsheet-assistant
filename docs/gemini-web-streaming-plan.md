# Implementation Plan: Direct Gemini Web Streaming & Skill-Shaped Preview Staging in AppSheet Copilot

## Overview
Replace fragile tab-based DOM driving (`src/content/gemini-driver.ts`) with a direct Gemini Web BG3 HTTP streaming client ported from `d:\agx` (`src/agx_cli.py`) inside `appsheet-assistant`. Implementation and verification target **Firefox 142+ MV3 first** (`npm run build:firefox`, `npm run lint:ext`), while keeping APIs compatible with Chrome MV3 for a follow-up Chrome verification pass. The background script will use the browser's live `gemini.google.com` cookies via `fetch(..., { credentials: "include" })`, stream token deltas directly to the sidebar (`{ __hoc: "gemini-stream", streamId, text }`), shape output via the extension's AppSheet skills (`src/lib/skills.ts`, `src/lib/prompts.ts`) so `extractChangesetJson` (`src/lib/claude-msg.ts`, called by `BuildApp.generate()` in `src/sidebar/tabs.tsx`) auto-detects changesets into the **preview box only** (waiting until the user clicks **Apply**), drop Gemini Gem URL support (`geminiGemUrl` / `/gem/`), and keep `gemini-driver.ts` on `https://gemini.google.com/app` as an automatic tab fallback when HTTP protocol calls fail.

## Architecture Decisions
- **Background `fetch(..., { credentials: "include" })` over cookie export/paste:**
  `src/manifest.ts` already grants `host_permissions` for `https://gemini.google.com/*`. Running BG3 requests in `src/background/index.ts` reuses the browser's live Google session automatically—no `cookie.txt`, no manual `Copy as cURL`, and no `1061` stale-cookie rotation issues.
- **Session `declarativeNetRequest` header rewrite for `Origin` / `Referer`:**
  Extension background fetches send `Origin: moz-extension://...` or `chrome-extension://...`, which `gemini.google.com/_/BardChatUi/*` rejects. Declare `declarativeNetRequestWithHostAccess` in `src/manifest.ts` (triggers no extra install permission warning since `https://gemini.google.com/*` is already in `host_permissions`) and register a `declarativeNetRequest.updateSessionRules` rule scoped to `urlFilter: "https://gemini.google.com/_/BardChatUi/*"` and `tabIds: [-1]` (`tabs.TAB_ID_NONE`, matching background/extension-only non-tab requests in Firefox 142+ and Chrome) that sets `Origin: https://gemini.google.com` and `Referer: https://gemini.google.com/`. Do **not** use `initiatorDomains: [runtimeId]` because in Firefox `browser.runtime.id` is the Gecko addon ID (`appsheet-copilot@t4nk3rchu.github.io`), not the `moz-extension://<uuid>` hostname.
- **Persist session conversation state in `browser.storage.session`:**
  Both Firefox MV3 event pages (`background.scripts`) and Chrome MV3 service workers suspend after ~30s idle between turns. Persist `appSessions` (`conversationId`, `parentRequestId`, `parentResponseId`, fallback `chatUrl`/`tabId`), `sessionTurn`, and cached XSRF/page-config metadata in `browser.storage.session` so suspended backgrounds do not drop primed schemas or active conversations (while clearing naturally on browser close).
- **Target `STANDARD_WEB_CHAT` (`isAgentChat: false`) over `FEATURE_MODE_REMY`:**
  Google accounts without Gemini Agent entitlement return `code=1061` on `FEATURE_MODE_REMY`, whereas `STANDARD_WEB_CHAT` (`isAgentChat: false`, omitting `userSelectedFeatureMode`) succeeds across Free, Pro, and Ultra accounts while still supporting `requestedModeId`, `requestedModeCategory`, `requestedThinkingLevel`, and `conversationId`.
- **Runtime-dynamic protocol discovery + passive `persistedQueryId` self-healing + tab fallback:**
  1. Fetch `bl` (`cfb2h`), `f.sid` (`FdrFJe`), and `at` (`SNlM0e`) live from `GET https://gemini.google.com/app`.
  2. Fetch `X-Framework-XSRF-Token` from `GET /_/BardChatUi/graphql/xsrfToken` with `Accept: text/plain` (auto-refreshing once on HTTP `400`).
  3. Discover live account models (`modeId`, `modeCategory`, display label) from `batchexecute` `otAQ7b` (`GetUserStatus`).
  4. Isolate the only drift-prone constant (`persistedQueryId` / `querySignature` and RPC prefix) in `src/lib/gemini-web-protocol.ts`, allow a `MAIN`-world sniffer on `gemini.google.com` to cache any newer `persistedQueryId` seen during normal web usage in `browser.storage.local`, and fall back to `gemini-driver.ts` if HTTP fails with a protocol/parse error.
- **Anti-Workspace-extension prompt guard for skill-shaped changesets:**
  In `STANDARD_WEB_CHAT`, Gemini Web can occasionally invoke Google Workspace extensions (Gmail/Drive) on coding prompts. Adding a concise protocol guard in `src/lib/prompts.ts` / `src/lib/claude-msg.ts` alongside the AppSheet skill instructions instructs Gemini Web never to invoke Google Workspace/Gmail/Drive extensions and to emit raw changeset JSON so `extractChangesetJson` stages edits into the preview box reliably.
- **Drop Gemini Gem URLs (`geminiGemUrl` / `/gem/`):**
  Google is deprecating Gems in favor of skills. All domain guidance and formatting rules are injected directly from the extension's own skills (`src/lib/skills.ts`) and prompt builders (`src/lib/prompts.ts`), so `geminiGemUrl`, `/gem/` checks, and `mustStayOn` redirects are removed; tab fallback always targets `https://gemini.google.com/app`.
- **Preview-only staging (never auto-apply):**
  `extractChangesetJson` (`src/lib/claude-msg.ts`) auto-detects changeset JSON from Gemini Web responses and stages it into the preview/review box (`src/sidebar/tabs.tsx`), never mutating the AppSheet app until the user explicitly presses **Apply**. Wire `BuildApp.generate()` in `src/sidebar/tabs.tsx` to call `extractChangesetJson()` rather than duplicating inline `indexOf("{")..lastIndexOf("}")` parsing.
- **Preserve the existing `session-generate` / `gemini-stream` / `extractChangesetJson` contract & generalize `decideTurn()`:**
  Keep `src/lib/claude-gen.ts` (`runGen`, `primeApp`) and `src/sidebar/tabs.tsx` caller contracts unchanged where possible, routing `src/background/index.ts` through the HTTP client first and falling back to `gemini-driver.ts` on protocol/schema errors before user-visible deltas are emitted (never on `needsLogin` or `AbortError`). Update `ClaudeTurnState` and `decideTurn()` in `src/lib/claude-msg.ts` from `tabId: number` to `sessionKey: string` (`conversationId` in HTTP mode, `tab:${tabId}` in tab fallback mode) so tabless HTTP conversations track `systemSent` / `schemaChanged` cleanly.

## Wire Protocol Reference (Ported from `d:\agx\src\agx_cli.py`)
| Step | Method & Endpoint | Purpose / Key Fields |
|---|---|---|
| 1. Page Config | `GET https://gemini.google.com/app` | Extracts `WIZ_global_data` keys: `SNlM0e` (`at`), `cfb2h` (`bl`), `FdrFJe` (`f.sid`), `eptZe`/`Im6cmf` (`rpc_prefix`, default `/_/BardChatUi`). |
| 2. GraphQL XSRF | `GET https://gemini.google.com/_/BardChatUi/graphql/xsrfToken` | `Accept: text/plain`; returns `X-Framework-XSRF-Token` (refresh once on `400`). |
| 3. Live Models | `POST https://gemini.google.com/_/BardChatUi/data/batchexecute?rpcids=otAQ7b...` | Parses `wrb.fr` / `otAQ7b` array for live models (`modeId`, display title, `item[17]` `modeCategory`). |
| 4. Streaming Chat | `POST https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription` | Headers: `Origin`, `Referer`, `Content-Type: application/json`, `Accept: application/json`, `X-Framework-XSRF-Token`, `x-goog-ext-525001261-bin` (base64 protobuf with `bl`, locale, `mode_category_num`, `thinking_level_num`, `mode_id`). Body: `{ querySignature, variables: { input: { request: { query: { text, isZeroStatePrompt: false }, isAgentChat: false, requestedModeId, requestedModeCategory, requestedThinkingLevel, identifiers: { conversationId, parentRequestId, parentResponseId }, clientTurnId } }, turnConnections: [], sidebarConnections: [], isAgentDirectMessage: false } }`. |

## Dependency Graph
```
Phase 1: Foundation & Protocol Layer
  Task 1: Protocol Config & Live Sync (gemini-web-protocol.ts, gemini-web-sync.ts)
  Task 2: DNR Origin/Referer Rule (manifest.ts, dnr-gemini.ts)   [independent of Task 1]
     └──► Task 3: BG3 HTTP Streamer & Frame Parser (gemini-web-stream.ts)  [depends on Tasks 1 & 2]
               │
               ▼
Phase 2: Background Wiring, Skill Shaping & Auto-Changeset Detection
  Task 4: Background Transport Router + Tab Fallback (background/index.ts, claude-msg.ts)
     └──► Task 5: Skill-Shaped Prompt, Workspace Guard & Auto-Changeset Wiring (claude-msg.ts, prompts.ts, sidebar/tabs.tsx)
               │
               ▼
Phase 3: Self-Healing & UI
  ├── Task 6: Passive persistedQueryId Sniffer (content/gemini-sniffer.ts)
  ├── Task 7: Live Model & Transport Selector UI (storage.ts, sidebar/Sidebar.tsx, sidebar/i18n.ts, lib/claude-gen.ts, manifest.ts)
  └── Task 8: Golden-Frame Fixtures & Maintenance Guide (tests/fixtures/, docs/REVERSING.md)
```

## Phased Task Index
Full step-by-step checklists, acceptance criteria, and verification commands are tracked in [gemini-web-streaming-todo.md](./gemini-web-streaming-todo.md).

### Phase 1: Foundation & Protocol Layer
- [ ] **Task 1:** Protocol config module & live session/model sync (`otAQ7b`, `WIZ_global_data`, `xsrfToken`)
- [ ] **Task 2:** MV3 `declarativeNetRequestWithHostAccess` same-origin header rule (`tabIds: [-1]`) for `BardChatUi`
- [ ] **Task 3:** BG3 HTTP streaming client (`executeSubscription`) & incremental frame parser
- [ ] **Checkpoint 1:** Phase 1 unit tests pass; Firefox bundle builds (`npm run build:firefox`) and lints (`npm run lint:ext`) cleanly

### Phase 2: Background Wiring, Skill Shaping & Auto-Changeset Detection
- [ ] **Task 4:** Wire BG3 HTTP streaming into `src/background/index.ts` (`storage.session` state + `sessionKey` `decideTurn`) with `gemini-driver.ts` fallback
- [ ] **Task 5:** Skill-shaped output framing, Workspace-extension guard & auto-changeset detection (`Build` / `Ask`)
- [ ] **Checkpoint 2:** End-to-end mocked stream -> skill-shaped JSON -> `extractChangesetJson` -> `stage` works; full `vitest`, `build:firefox`, and `web-ext lint` pass

### Phase 3: Self-Healing Protocol Updates & Sidebar Model Picker
- [ ] **Task 6:** Passive `persistedQueryId` auto-capture sniffer on `gemini.google.com`
- [ ] **Task 7:** Live model selector (`4 Carbon` / `4 Neon` / `4 Hydrogen`) & transport mode (`http` / `tab`) in settings & sidebar
- [ ] **Task 8:** Golden-frame regression fixtures & protocol maintenance runbook (`docs/REVERSING.md`)
- [ ] **Checkpoint 3:** All 8 tasks verified on Firefox 142+ (`vitest`, `build:firefox`, `web-ext lint`); follow-up Chrome build/verification pass

## Risks & Mitigations
- **Google changes `persistedQueryId` or JSON frame indices:** Isolate all protocol constants and frame extractors in `src/lib/gemini-web-protocol.ts`, add Task 6 passive auto-capture from live `gemini.google.com` visits, and automatically fall back to `gemini-driver.ts` on parse/protocol failures.
- **MV3 background suspension (between turns and during streams):** Both Firefox MV3 event pages (`background.scripts`) and Chrome MV3 service workers terminate after ~30s idle between turns; persisting `appSessions`, `sessionTurn`, and cached XSRF/page config in `browser.storage.session` prevents losing `conversationId` and primed schema state. During an active stream, reading `fetch().body.getReader()` keeps the worker alive, and `AbortController` cleans up on disconnect/timeout.
- **Store review for `declarativeNetRequestWithHostAccess`:** Scope the session rule strictly to `urlFilter: "https://gemini.google.com/_/BardChatUi/*"` and `tabIds: [-1]` (`tabs.TAB_ID_NONE`, extension background requests only) so it never touches web tab browsing traffic and avoids extra install permission warnings (since `https://gemini.google.com/*` is already in `host_permissions`). Fine for self-hosted unlisted Firefox (`update_url`) and unpacked Chrome.
- **Google Workspace extension hijacking coding prompts:** Mitigated in Task 5 by adding an explicit no-Workspace-extension directive in session prompts (and noting in UI tips to disable Workspace apps at `gemini.google.com/apps` if needed).

## Resolved Decisions
1. **No Gemini Gems (`geminiGemUrl` removed):** Gemini Web session mode uses plain `STANDARD_WEB_CHAT` (`https://gemini.google.com/app`) paired with the extension's built-in/uploaded skills (`src/lib/skills.ts`) instead of Gems; legacy `geminiGemUrl` settings are ignored on read and removed from the UI.
2. **Preview-only staging (no auto-apply):** Valid changeset JSON detected from Gemini Web streams is staged into the sidebar preview box only and never applied until the user clicks **Apply**.
3. **Firefox 142+ MV3 first:** Build, lint (`web-ext lint`), and live-verify the Firefox MV3 extension first; keep shared APIs (`declarativeNetRequestWithHostAccess`, `browser.storage.session`) Chrome MV3-compatible and run Chrome verification as a follow-up pass once Firefox is green.
