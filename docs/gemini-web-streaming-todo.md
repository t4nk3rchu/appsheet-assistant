# Task Breakdown: Direct Gemini Web Streaming & Skill-Shaped Preview Staging (Firefox-First)

Companion plan: [gemini-web-streaming-plan.md](./gemini-web-streaming-plan.md)

> **Target order:** Implement and verify **Firefox 142+ MV3 first** (`npm run build:firefox`, `npm run lint:ext`). Keep APIs Chrome MV3-compatible; Chrome build/verification is deferred until Firefox is verified end-to-end.

---

## Phase 1: Foundation & Protocol Layer

### Task 1: Protocol config module & live session/model sync

**Description:** Create `src/lib/gemini-web-protocol.ts` (centralizing drift-prone constants such as default `rpcPrefix`, `persistedQueryId`, `x-goog-ext-525001261-bin` protobuf encoder, and `executeSubscription` payload builder) and `src/lib/gemini-web-sync.ts` (fetching `WIZ_global_data` from `GET /app`, `X-Framework-XSRF-Token` from `POST /graphql/xsrfToken`, and live account models from `batchexecute` `otAQ7b`).

**Acceptance criteria:**
- [ ] `syncGeminiSession()` parses `SNlM0e`, `cfb2h` (`bl`), `FdrFJe` (`f.sid`), and `rpcPrefix` from `https://gemini.google.com/app` HTML and returns `{ signedIn: false }` cleanly when logged out.
- [ ] `fetchGraphqlXsrf()` and `fetchLiveModels()` retrieve the XSRF token and parse `otAQ7b` models (`id`, `displayName`, `modeCategory`, `modeId`) with fallback defaults if `otAQ7b` is empty.
- [ ] Protobuf header helper `buildExt525001261Bin()` encodes `bl`, locale, `modeCategoryNum`, `thinkingLevelNum`, and optional `modeId` matching `agx_cli.py` without external dependencies.

**Verification:**
- [ ] Tests pass: `npx vitest run tests/gemini-web-sync.test.ts` (mocked HTML, XSRF, and `otAQ7b` responses + logged-out state)
- [ ] Build succeeds: `npm run build:firefox`
- [ ] Manual check: Verify `syncGeminiSession()` parses `SNlM0e` and `otAQ7b` models in the Firefox background devtools console when signed into `gemini.google.com`.

**Dependencies:** None

**Files likely touched:**
- `src/lib/gemini-web-protocol.ts` (new)
- `src/lib/gemini-web-sync.ts` (new)
- `tests/gemini-web-sync.test.ts` (new)

**Estimated scope:** Medium (3 files)

---

### Task 2: MV3 `declarativeNetRequestWithHostAccess` same-origin header rule

**Description:** Add `declarativeNetRequestWithHostAccess` permission in `src/manifest.ts` (no extra install permission warning since `https://gemini.google.com/*` is already in `host_permissions`) and a small background setup module `src/background/dnr-gemini.ts` that calls `declarativeNetRequest.updateSessionRules` to install a session rule rewriting `Origin: https://gemini.google.com` and `Referer: https://gemini.google.com/` strictly for background/extension non-tab requests (`tabIds: [-1]`) to `https://gemini.google.com/_/BardChatUi/*`. Do **not** use `initiatorDomains: [runtimeId]` because in Firefox `browser.runtime.id` is the Gecko addon ID (`appsheet-copilot@t4nk3rchu.github.io`), not the `moz-extension://<uuid>` host.

**Acceptance criteria:**
- [ ] `src/manifest.ts` outputs valid Firefox 142+ (and Chrome) MV3 manifests containing `declarativeNetRequestWithHostAccess` without breaking existing `host_permissions` or `web_accessible_resources`.
- [ ] `ensureGeminiDnrRule()` idempotently registers a single session rule scoped to `urlFilter: "https://gemini.google.com/_/BardChatUi/*"` and `tabIds: [-1]` (`tabs.TAB_ID_NONE` — no web-tab or third-party header rewrites).
- [ ] Works gracefully (logs warning, does not crash extension startup) if `declarativeNetRequest` is unavailable in unit-test or restricted environments.

**Verification:**
- [ ] Tests pass: `npx vitest run tests/manifest.test.ts tests/dnr-gemini.test.ts`
- [ ] Build succeeds: `npm run build:firefox`
- [ ] Lint passes: `npm run lint:ext`

**Dependencies:** None

**Files likely touched:**
- `src/manifest.ts`
- `src/background/dnr-gemini.ts` (new)
- `tests/manifest.test.ts`
- `tests/dnr-gemini.test.ts` (new)

**Estimated scope:** Medium (4 files)

---

### Task 3: BG3 HTTP streaming client & incremental frame parser

**Description:** Implement `src/lib/gemini-web-stream.ts` to execute `POST /_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription` via `fetch(..., { credentials: "include" })` with `STANDARD_WEB_CHAT` (`isAgentChat: false`), incrementally parse streamed BG3 JSON chunks via `ReadableStream`, emit cumulative answer text deltas via `onDelta(partialText)`, handle one automatic XSRF refresh retry on HTTP `400`, and return final `{ text, thoughts, conversationId, requestId, responseId }`.

**Acceptance criteria:**
- [ ] Streams incremental text updates to `onDelta` as chunks arrive over `ReadableStream` without waiting for response completion.
- [ ] Automatically refreshes XSRF token once and retries if `executeSubscription` returns HTTP `400`; surfaces `{ needsLogin: true }` on `1061`/unauthenticated responses.
- [ ] Supports cancellation via `AbortSignal` and configurable timeout (default 120s) so stalled streams fail fast cleanly.

**Verification:**
- [ ] Tests pass: `npx vitest run tests/gemini-web-stream.test.ts` (multi-chunk SSE/JSON framing, 400 XSRF retry, timeout/abort, and `1061` error mapping)
- [ ] Build succeeds: `npm run build:firefox`
- [ ] Manual check: Run a single test turn in Firefox background devtools against `gemini.google.com` and confirm chunks arrive live before completion.

**Dependencies:** Task 1, Task 2

**Files likely touched:**
- `src/lib/gemini-web-stream.ts` (new)
- `tests/gemini-web-stream.test.ts` (new)

**Estimated scope:** Medium (2 files)

---

### Checkpoint: After Tasks 1–3
- [ ] `npm test` passes (including all new Phase 1 unit tests)
- [ ] `npm run build:firefox` and `npm run lint:ext` succeed without TypeScript/Vite/web-ext errors
- [ ] Review live `executeSubscription` stream test in Firefox before wiring into `src/background/index.ts`

---

## Phase 2: Background Wiring, Skill Shaping & Auto-Changeset Detection

### Task 4: Wire BG3 HTTP streaming into `src/background/index.ts` with `gemini-driver.ts` fallback

**Description:** Update `src/background/index.ts` so `session-generate`, `session-prime-app`, `session-switch-app`, and `session-status` use the tabless BG3 HTTP client (`gemini-web-sync.ts` + `gemini-web-stream.ts`) by default when `geminiAuthMode === "session"`. Persist per-app `appSessions` (`conversationId`, `parentRequestId`, `parentResponseId`, fallback `chatUrl`/`tabId`), `sessionTurn`, and cached XSRF/session metadata in `browser.storage.session` so MV3 event-page / service-worker suspension between turns does not drop active conversations. Update `ClaudeTurnState` and `decideTurn()` in `src/lib/claude-msg.ts` from `tabId: number` to `sessionKey: string` (`conversationId` in HTTP mode, `tab:${tabId}` in tab fallback mode). Emit `{ __hoc: "gemini-stream", streamId, text }` deltas. Remove `geminiGemUrl` / `mustStayOn` Gem routing (replacing the legacy Gem-routing tests in `tests/background.test.ts`) so tab fallback (`ensureSessionTab` + `gemini-driver.ts`) always targets `https://gemini.google.com/app` when HTTP fails with a protocol/parse error before user-visible deltas are emitted.

**Acceptance criteria:**
- [ ] `session-generate` streams deltas to the sidebar via `{ __hoc: "gemini-stream", streamId, text, __relayed: true }` with zero `gemini.google.com` tabs open.
- [ ] `session-prime-app` creates/binds a per-app `conversationId` via HTTP (persisted in `browser.storage.session` across background idle restarts) and `session-switch-app` reports `hasSession: true` when returning to that app.
- [ ] `decideTurn()` in `src/lib/claude-msg.ts` tracks `sessionKey: string` so switching apps or starting a fresh HTTP conversation resets `systemSent` / `schemaChanged` without requiring a `tabId`.
- [ ] Automatic fallback to `gemini-driver.ts` (`https://gemini.google.com/app`) triggers only on protocol/schema errors before user-visible deltas are emitted (never on `needsLogin` or `AbortError`), keeping the existing `runGen` contract untouched.

**Verification:**
- [ ] Tests pass: `npx vitest run tests/background.test.ts tests/claude-msg.test.ts`
- [ ] Build succeeds: `npm run build:firefox`
- [ ] Manual check: Open sidebar on an AppSheet editor tab in Firefox with no Gemini tab open; run **Ask AI** to observe live streaming and **Build App** to observe preview staging.

**Dependencies:** Task 1, Task 2, Task 3

**Files likely touched:**
- `src/background/index.ts`
- `src/lib/claude-msg.ts`
- `tests/background.test.ts`
- `tests/claude-msg.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 5: Skill-shaped output prompt, Workspace-extension guard & preview-only changeset detection

**Description:** Update `src/lib/claude-msg.ts` and `src/lib/prompts.ts` (`changesetPrompt` / `buildSessionMessage`) so session-mode prompts (which include user skills from `src/lib/skills.ts` and AppSheet changeset schemas) append a concise guard forbidding Gemini Web from invoking built-in Google Workspace/Gmail/Drive extensions and enforcing strict raw JSON changeset framing. Upgrade `extractChangesetJson` (`src/lib/claude-msg.ts`) to scan fenced blocks / balanced braces with `JSON.parse` validation instead of naive `indexOf("{")..lastIndexOf("}")`, and wire `BuildApp.generate()` in `src/sidebar/tabs.tsx` to call `extractChangesetJson` so detected changesets stage into the preview box only (never auto-applying until the user clicks **Apply**).

**Acceptance criteria:**
- [ ] `changesetPrompt()` / `buildSessionMessage()` includes the non-Workspace directive only once per conversation (`!systemSent`) without bloating follow-up turns.
- [ ] `extractChangesetJson()` extracts valid changeset JSON even when Gemini Web wraps output in prose containing braces, markdown fences, or thinking preamble.
- [ ] `BuildApp.generate()` in `src/sidebar/tabs.tsx` uses `extractChangesetJson()`, staging returned changeset JSON from Gemini Web into the preview box only and waiting for the user to press **Apply**.

**Verification:**
- [ ] Tests pass: `npx vitest run tests/claude-msg.test.ts tests/skills.test.ts tests/changeset.test.ts`
- [ ] Build succeeds: `npm run build:firefox`
- [ ] Manual check: Load an AppSheet skill, run a Build prompt in Gemini Web session mode, and confirm the extension stages the changeset preview without Workspace errors or auto-applying.

**Dependencies:** Task 4

**Files likely touched:**
- `src/lib/claude-msg.ts`
- `src/lib/prompts.ts`
- `src/sidebar/tabs.tsx`
- `tests/claude-msg.test.ts`

**Estimated scope:** Medium (4 files)

---

### Checkpoint: After Tasks 4–5
- [ ] `npm test` passes across the entire suite
- [ ] `npm run build:firefox; if ($?) { npm run lint:ext }` passes cleanly
- [ ] End-to-end flow verified in Firefox: AppSheet editor -> Skill-shaped prompt -> Tabless Gemini Web stream -> Auto-detected changeset staged in preview (applied only on user click)
- [ ] Review with human before adding Phase 3 polish

---

## Phase 3: Self-Healing Protocol Updates & Sidebar Model Picker

### Task 6: Passive `persistedQueryId` self-healing capture on `gemini.google.com`

**Description:** Add a lightweight `MAIN`-world sniffer (`src/content/gemini-sniffer.ts`) registered on `https://gemini.google.com/*` that observes outgoing `fetch` calls to `_/BardChatUi/graphql/*/executeSubscription`, extracts any updated `querySignature` / `persistedQueryId` and `rpcPrefix`, and forwards them via `window.postMessage` -> `gemini-driver.ts` -> `browser.storage.local`. `gemini-web-protocol.ts` prefers cached values over bundled defaults.

**Acceptance criteria:**
- [ ] Visiting `gemini.google.com` and sending one message automatically updates cached `persistedQueryId` in `browser.storage.local` if Google rotated the hash.
- [ ] Sniffer touches only URL + `querySignature` key on `executeSubscription` requests (never captures prompts, cookies, or unrelated traffic).
- [ ] Invalid/corrupt cached values are ignored in favor of bundled defaults in `gemini-web-protocol.ts`.

**Verification:**
- [ ] Tests pass: `npx vitest run tests/gemini-web-protocol.test.ts`
- [ ] Build succeeds: `npm run build:firefox`
- [ ] Manual check: Clear cached signature, open `gemini.google.com`, send one message, and verify `browser.storage.local` caches the live `querySignature`.

**Dependencies:** Task 1, Task 4

**Files likely touched:**
- `src/content/gemini-sniffer.ts` (new)
- `src/content/gemini-driver.ts`
- `src/lib/gemini-web-protocol.ts`
- `src/manifest.ts`
- `tests/gemini-web-protocol.test.ts` (new)

**Estimated scope:** Medium (5 files)

---

### Task 7: Live model selector, transport mode (`http` / `tab`) & Gem URL removal

**Description:** Extend `Settings` in `src/lib/storage.ts` with `geminiWebModel` (default `"auto-best"`), `geminiWebEffort` (`"auto" | "low" | "medium" | "high" | "max"`), and `geminiSessionTransport` (`"auto" | "http" | "tab"`), strip legacy `geminiGemUrl` on read (matching the existing `1.4.0` cleanup pattern in `getSettings()`), remove the Gem URL input from `src/sidebar/Sidebar.tsx`, clean up Gem copy/labels in `src/sidebar/i18n.ts`, `src/lib/claude-gen.ts` (`signInMsg`), and `src/manifest.ts` (AMO disclosure comment), and expose live models synced from `otAQ7b` in the sidebar so the user can switch between `4 Carbon`, `4 Neon`, `4 Hydrogen`, or `Tab fallback`.

**Acceptance criteria:**
- [ ] `getSettings()` safely defaults new fields and ignores any leftover `geminiGemUrl` from older versions without breaking stored settings.
- [ ] Settings/sidebar UI removes the Gem URL field and stale Gem copy, displays live synced Gemini Web models (or fallback labels before first sync), and persists selection across restarts.
- [ ] Changing transport mode to `"tab"` forces `gemini-driver.ts`, while `"auto"` uses HTTP streaming with tab fallback.

**Verification:**
- [ ] Tests pass: `npx vitest run tests/storage.test.ts`
- [ ] Build succeeds: `npm run build:firefox`
- [ ] Manual check: Switch between `4 Neon` and `4 Carbon` in the Firefox sidebar and confirm `requestedModeId` changes in background requests.

**Dependencies:** Task 1, Task 4

**Files likely touched:**
- `src/lib/storage.ts`
- `src/sidebar/Sidebar.tsx`
- `src/sidebar/i18n.ts`
- `src/lib/claude-gen.ts`
- `src/manifest.ts`
- `tests/storage.test.ts`

**Estimated scope:** Medium (6 files)

---

### Task 8: Golden-frame regression fixtures & protocol maintenance runbook

**Description:** Add anonymized real BG3 response frame fixtures (`tests/fixtures/gemini-bg3-frames.json`) covering standard text, thinking blocks, multi-candidate frames, and `1061`/rate-limit errors, wire them into `tests/gemini-web-stream.test.ts`, and document the 5-minute protocol update checklist in `docs/REVERSING.md` (how to verify `persistedQueryId`, `otAQ7b` indices, and frame extractor paths when Google deploys breaking changes).

**Acceptance criteria:**
- [ ] Regression suite parses real captured BG3 frames including streamed delta concatenation and `conversationId` extraction.
- [ ] `docs/REVERSING.md` includes a clear checklist for updating `src/lib/gemini-web-protocol.ts` and verifying with `vitest`.
- [ ] No sensitive tokens, cookies, or personal emails exist in any fixture file.

**Verification:**
- [ ] Tests pass: `npm test`
- [ ] Build succeeds: `npm run build:firefox`
- [ ] Lint passes: `npm run lint:ext`

**Dependencies:** Task 3, Task 6

**Files likely touched:**
- `tests/fixtures/gemini-bg3-frames.json` (new)
- `tests/gemini-web-stream.test.ts`
- `docs/REVERSING.md`

**Estimated scope:** Small (3 files)

---

### Checkpoint: Complete
- [ ] Full test suite (`npm test`) passes with zero skipped tests
- [ ] `npm run build:firefox` and `npm run lint:ext` succeed (`npm run build:chrome` passes sanity build for follow-up Chrome verification)
- [ ] All acceptance criteria met across Phases 1–3
- [ ] Ready for release / human verification in Firefox 142+ (and follow-up Chrome verification)
