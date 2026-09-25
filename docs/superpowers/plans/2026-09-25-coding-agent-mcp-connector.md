# Coding-agent (MCP) Connector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a coding agent (Claude Code first, Antigravity next) read the open AppSheet app, stage a changeset into the add-on's Build tab and run Build now, through a local MCP helper shipped in the `appsheet-architect` plugin — and remove the broken claude.ai page-driving mode.

**Architecture:** The agent starts `mcp/server.mjs` (stdio MCP). The helper also listens on `ws://127.0.0.1:47813` and accepts only `moz-extension://` origins. The add-on's sidebar, when Provider = "Coding agent (MCP)", connects to it and answers four tool calls using the existing bridge (`getSchema`, `getTables`, `applyChangeset`) plus one new bridge action (`getAppObjects`). The Build tab's validate/apply logic moves into a shared module so the button and the agent run the same code.

**Tech Stack:** Add-on: TypeScript, React 19, Vite + vite-plugin-web-extension, webextension-polyfill, Vitest. Helper: Node.js ≥ 18 ESM, `@modelcontextprotocol/sdk`, `ws`, `zod`, bundled with `esbuild`; tests with `node:test`.

**Spec:** `docs/superpowers/specs/2026-09-24-coding-agent-mcp-connector-design.md`

## Global Constraints

- Two repos: **add-on** `D:\Claude\EcoTech\appsheet-assistant` (Firefox-only product) and **plugin** `D:\Claude\EcoTech\appsheet-architect`.
- Port **47813**, host **127.0.0.1**, fixed. The `APPSHEET_COPILOT_PORT` env var exists **only** for tests/dev.
- Helper accepts a WebSocket only if `Origin` starts with `moz-extension://`; otherwise HTTP **403**.
- MCP server name **`appsheet-copilot`**. Tools: **`appsheet_get_app`**, **`appsheet_stage_changeset`**, **`appsheet_build`**, **`appsheet_get_build_result`**.
- Timeouts: **30 s** for get_app / stage / get_build_result; **10 min** for build. One request at a time.
- Provider id **`"agent"`**, label **"Coding agent (MCP)"**. In agent mode the sidebar shows tabs **build** and **contact** only.
- Never auto-save: nothing calls AppSheet's Save. Backup before every build (already inside `applyChangeset`).
- Manifest `description` ≤ **132** chars (longer breaks the build).
- Windows build: `npm run build:firefox` fails in cmd.exe; use `TARGET=firefox npx vite build` from Git Bash.
- The helper must never write to **stdout** except MCP protocol frames (log to stderr).
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Don't push or tag without the user's go-ahead.
- Add-on version for this work: **1.4.0**.

## File Structure

**Plugin repo (`appsheet-architect`)**
- `mcp/src/link.js` — one sidebar connection: request/response by id, timeouts, busy, origin rule. Pure (sockets injected).
- `mcp/src/bridge.js` — WebSocket server on 127.0.0.1 with origin check and bind-retry; hands sockets to the link.
- `mcp/src/server.js` — MCP stdio server: registers the four tools, forwards to the link.
- `mcp/server.mjs` — esbuild bundle of `server.js` (committed).
- `mcp/package.json`, `mcp/test/*.test.js` — dev deps and node:test tests.
- `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `.mcp.json` — Claude Code packaging.
- `skills/appsheet/` — the existing skill, moved (SKILL.md gains one section).

**Add-on repo (`appsheet-assistant`)**
- `src/lib/app-objects.ts` (new) — pure: views/slices/actions/format rules/bots from `currentApp()`.
- `src/lib/build-box.ts` (new) — pure: parse + validate the Build box text; build-refusal reasons; `LastBuild` type.
- `src/lib/agent-link.ts` (new) — pure `handleCall()` for the four tools + the WebSocket client `connectAgentLink()`.
- `src/sidebar/tab-rules.ts` (new) — pure: which tabs a provider shows.
- Modify: `src/content/bridge.ts`, `src/lib/messaging.ts`, `src/lib/appsheet.ts`, `src/lib/storage.ts`, `src/lib/claude-gen.ts`, `src/lib/claude-msg.ts`, `src/background/index.ts`, `src/manifest.ts`, `src/sidebar/Sidebar.tsx`, `src/sidebar/tabs.tsx`, `src/sidebar/i18n.ts`, `src/popup/App.tsx`, `src/ui.css`, `README.md`, `DEVELOPMENT.md`, `package.json`.
- Delete: `src/content/claude-driver.ts`.

---

### Task 0: Spike — go/no-go on three assumptions

Nothing here is committed except a short results note in the spec. **Stop and report to the user if (a) or (b) fails and the listed fallback doesn't work.**

**Files:**
- Create (throwaway): `%TEMP%\ws-spike\server.mjs`, `%TEMP%\ping-plugin\...`
- Modify: `docs/superpowers/specs/2026-09-24-coding-agent-mcp-connector-design.md` (append "Spike results")

- [ ] **Step 1 (a): WebSocket from the Firefox sidebar.** In a temp folder:

```bash
mkdir -p "$TEMP/ws-spike" && cd "$TEMP/ws-spike" && npm init -y >/dev/null && npm i ws >/dev/null
cat > server.mjs <<'EOF'
import { WebSocketServer } from "ws";
const wss = new WebSocketServer({ host: "127.0.0.1", port: 47813 });
wss.on("connection", (s, req) => { console.error("origin:", req.headers.origin); s.send("hello from spike"); });
console.error("listening");
EOF
node server.mjs
```

Then in Firefox: `about:debugging#/runtime/this-firefox` → AppSheet Copilot → **Inspect** → select the sidebar document in the frame picker → Console:

```js
const w = new WebSocket("ws://127.0.0.1:47813"); w.onmessage = e => console.log(e.data); w.onerror = e => console.log("error", e);
```

Expected: console logs `hello from spike`; server logs `origin: moz-extension://…`.
If it fails with a CSP / mixed-content / upgrade error: in `src/manifest.ts` (firefox branch) set
`base.content_security_policy = { extension_pages: "script-src 'self'; object-src 'self';" }`, rebuild, reload, retry. Record which case happened.

- [ ] **Step 2 (b): plugin MCP server in the desktop Code tab.** Create a one-tool plugin:

```bash
mkdir -p "$TEMP/ping-plugin/.claude-plugin" && cd "$TEMP/ping-plugin" && npm init -y >/dev/null && npm i @modelcontextprotocol/sdk zod >/dev/null
cat > .claude-plugin/plugin.json <<'EOF'
{ "name": "ping-plugin", "version": "0.0.1", "description": "spike" }
EOF
cat > .claude-plugin/marketplace.json <<'EOF'
{ "name": "ping-market", "owner": { "name": "spike" }, "plugins": [ { "name": "ping-plugin", "source": "./", "description": "spike" } ] }
EOF
cat > .mcp.json <<'EOF'
{ "mcpServers": { "ping": { "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/ping.mjs"] } } }
EOF
cat > ping.mjs <<'EOF'
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
const s = new McpServer({ name: "ping", version: "0.0.1" });
s.registerTool("ping", { description: "Returns pong" }, async () => ({ content: [{ type: "text", text: "pong" }] }));
await s.connect(new StdioServerTransport());
EOF
```

In the **desktop app's Code tab** run `/plugin marketplace add <absolute path of $TEMP/ping-plugin>` then `/plugin install ping-plugin@ping-market`, start a new session, ask "call the ping tool". Expected: `pong`. Repeat in the CLI (`claude`). Also note whether `registerTool` with no `inputSchema` calls the handler with `(extra)` only — the helper in Task 2 relies on this.
Fallback if the desktop Code tab doesn't start it: CLI-only for v1; README documents `claude mcp add appsheet-copilot -- node <path>/mcp/server.mjs` for the desktop app.

- [ ] **Step 3 (c): where views live.** In the AppSheet editor tab console (page context):

```js
(() => { const t = currentApp().appTemplate; const hits = [];
  const walk = (o, p, d) => { if (d > 5 || !o || typeof o !== "object") return;
    for (const k of Object.keys(o)) { const v = o[k];
      if (Array.isArray(v) && v[0] && typeof v[0] === "object" && ("ViewType" in v[0] || /view/i.test(k))) hits.push(p + k + " [" + v.length + "] keys=" + Object.keys(v[0]).join(","));
      walk(v, p + k + ".", d + 1); } };
  walk(t, "", 0); return hits.join("\n") || "none in appTemplate; cachedViews=" + typeof currentApp().cachedViews; })()
```

Record the exact path and the field names for the view name, view type and table. Also confirm `AppData.TableSlices[0].Name`, `AppData.DataActions[0].Name/.Table/.ActionType`, `Presentation.FormatRules[0].Name/.TableOrSlice`, `Behavior.AppBots[0].Name` are filled on the live editor.

- [ ] **Step 4: Write results into the spec** — append:

```markdown
## Spike results (YYYY-MM-DD)
- (a) sidebar WebSocket: works as-is | needed CSP override <exact value>
- (b) plugin MCP: desktop Code tab <yes/no>, CLI <yes/no>; no-inputSchema handler signature: <(extra) | (args, extra)>
- (c) views: path `<exact path>`, fields name=`<field>` type=`<field>` table=`<field>`; other lists confirmed <yes/no>
```

```bash
cd /d/Claude/EcoTech/appsheet-assistant && git add docs/superpowers/specs/2026-09-24-coding-agent-mcp-connector-design.md && git commit -m "docs(spec): coding-agent connector spike results

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 1: Helper — sidebar link (plugin repo)

**Files:**
- Create: `mcp/package.json`, `mcp/src/link.js`, `mcp/test/link.test.js`, `.gitignore` (append)

**Interfaces:**
- Produces (`mcp/src/link.js`):
  - `export const PORT = 47813`
  - `export const NO_SIDEBAR`, `BUSY`, `ANOTHER_SESSION` — message strings (below)
  - `export function isAllowedOrigin(origin: string | undefined): boolean`
  - `export class SidebarLink { attach(socket): void; get connected(): boolean; call(tool: string, args: object, timeoutMs: number): Promise<unknown> }` — `socket` is any object with `send(string)`, `close()`, `on("message"|"close", fn)` (the `ws` WebSocket shape).

- [ ] **Step 1: Create the package**

```bash
cd /d/Claude/EcoTech/appsheet-architect && mkdir -p mcp/src mcp/test
cat > mcp/package.json <<'EOF'
{
  "name": "appsheet-copilot-mcp",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test test/",
    "build": "esbuild src/server.js --bundle --platform=node --format=esm --target=node18 --outfile=server.mjs --external:bufferutil --external:utf-8-validate --banner:js=\"import{createRequire}from'module';const require=createRequire(import.meta.url);\""
  }
}
EOF
cd mcp && npm i @modelcontextprotocol/sdk ws zod && npm i -D esbuild
cd .. && printf "mcp/node_modules/\n__pycache__/\n" >> .gitignore
```

- [ ] **Step 2: Write the failing test** `mcp/test/link.test.js`

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { SidebarLink, isAllowedOrigin, NO_SIDEBAR, BUSY } from "../src/link.js";

class FakeSocket extends EventEmitter {
  sent = []; closed = false;
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.closed = true; this.emit("close"); }
  reply(msg) { this.emit("message", Buffer.from(JSON.stringify(msg))); }
}

test("origin rule: only Firefox add-on pages", () => {
  assert.equal(isAllowedOrigin("moz-extension://1234-abcd"), true);
  assert.equal(isAllowedOrigin("https://evil.example"), false);
  assert.equal(isAllowedOrigin(undefined), false);
});

test("no sidebar → clear error", async () => {
  await assert.rejects(new SidebarLink().call("appsheet_get_app", {}, 1000), { message: NO_SIDEBAR });
});

test("routes the result to the matching call", async () => {
  const link = new SidebarLink(); const s = new FakeSocket(); link.attach(s);
  const p = link.call("appsheet_get_app", {}, 1000);
  assert.deepEqual(s.sent[0], { type: "call", id: 1, tool: "appsheet_get_app", args: {} });
  s.reply({ type: "result", id: 1, ok: true, result: { appName: "X" } });
  assert.deepEqual(await p, { appName: "X" });
});

test("sidebar error becomes a rejection", async () => {
  const link = new SidebarLink(); const s = new FakeSocket(); link.attach(s);
  const p = link.call("appsheet_build", { appId: "a" }, 1000);
  s.reply({ type: "result", id: 1, ok: false, error: "The Build box is empty" });
  await assert.rejects(p, { message: "The Build box is empty" });
});

test("one request at a time", async () => {
  const link = new SidebarLink(); link.attach(new FakeSocket());
  link.call("appsheet_get_app", {}, 1000).catch(() => {});
  await assert.rejects(link.call("appsheet_get_app", {}, 1000), { message: BUSY });
});

test("times out with the wait in seconds", async () => {
  const link = new SidebarLink(); link.attach(new FakeSocket());
  await assert.rejects(link.call("appsheet_get_app", {}, 20), /didn't answer in time/);
});

test("a new sidebar replaces the old one and fails its pending call", async () => {
  const link = new SidebarLink(); const a = new FakeSocket(); link.attach(a);
  const p = link.call("appsheet_get_app", {}, 1000);
  const b = new FakeSocket(); link.attach(b);
  assert.equal(a.closed, true);
  await assert.rejects(p, /reconnected|disconnected/);
  assert.equal(link.connected, true);
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `cd mcp && npm test`
Expected: FAIL — `Cannot find module '../src/link.js'`.

- [ ] **Step 4: Implement** `mcp/src/link.js`

```js
// mcp/src/link.js — the one AppSheet Copilot sidebar connected to this helper.
// Tool calls are sent to it as {type:"call"} frames and wait for the matching
// {type:"result"}. Pure: the socket is injected (a `ws` WebSocket in production).
export const PORT = 47813;
export const NO_SIDEBAR = "Open the AppSheet Copilot sidebar in Firefox and set Provider → Coding agent (MCP).";
export const BUSY = "The sidebar is busy with another request.";
export const ANOTHER_SESSION = "Another coding-agent session has the AppSheet connection — use that session, or close it.";

// Browsers always send Origin on WebSocket upgrades and pages can't forge it,
// so this keeps web pages out. ponytail: any installed Firefox add-on passes —
// add a pairing token if that matters.
export const isAllowedOrigin = (origin) => typeof origin === "string" && origin.startsWith("moz-extension://");

export class SidebarLink {
  #socket = null;
  #nextId = 1;
  #pending = new Map(); // id → { resolve, reject, timer }

  attach(socket) {
    const old = this.#socket;
    this.#socket = socket;
    this.#failPending("The sidebar reconnected — try again.");
    if (old) old.close();
    socket.on("message", (data) => {
      let m;
      try { m = JSON.parse(String(data)); } catch { return; }
      if (m?.type !== "result") return;
      const p = this.#pending.get(m.id);
      if (!p) return;
      this.#pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.ok) p.resolve(m.result);
      else p.reject(new Error(m.error || "The sidebar reported an error."));
    });
    socket.on("close", () => {
      if (this.#socket !== socket) return; // an old, replaced sidebar
      this.#socket = null;
      this.#failPending("The sidebar disconnected.");
    });
  }

  get connected() { return this.#socket !== null; }

  call(tool, args, timeoutMs) {
    if (!this.#socket) return Promise.reject(new Error(NO_SIDEBAR));
    if (this.#pending.size) return Promise.reject(new Error(BUSY));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`The sidebar didn't answer in time (${Math.round(timeoutMs / 1000)} s).`));
      }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      this.#socket.send(JSON.stringify({ type: "call", id, tool, args }));
    });
  }

  #failPending(message) {
    for (const p of this.#pending.values()) { clearTimeout(p.timer); p.reject(new Error(message)); }
    this.#pending.clear();
  }
}
```

- [ ] **Step 5: Run tests** — `cd mcp && npm test` → Expected: 7 passing.

- [ ] **Step 6: Commit**

```bash
cd /d/Claude/EcoTech/appsheet-architect && git add .gitignore mcp/package.json mcp/package-lock.json mcp/src/link.js mcp/test/link.test.js
git commit -m "feat(mcp): sidebar link for the AppSheet Copilot helper

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Helper — WebSocket bridge + MCP server + bundle (plugin repo)

**Files:**
- Create: `mcp/src/bridge.js`, `mcp/src/server.js`, `mcp/test/bridge.test.js`, `mcp/server.mjs` (built)

**Interfaces:**
- Consumes: `SidebarLink`, `isAllowedOrigin`, `PORT`, `ANOTHER_SESSION` from Task 1.
- Produces: `export function startBridge({ port, host?, link, retryMs? }): { readonly listening: boolean; readonly port: number | undefined; close(): void }`; the MCP server `appsheet-copilot` with the four tools, each forwarding `link.call(<tool name>, args, timeout)`.

- [ ] **Step 1: Write the failing test** `mcp/test/bridge.test.js`

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { startBridge } from "../src/bridge.js";
import { SidebarLink } from "../src/link.js";

const until = async (fn, ms = 2000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error("timeout"); await sleep(10); } };
const connect = (port, origin) => new WebSocket(`ws://127.0.0.1:${port}`, { origin });

test("rejects a web page origin with 403", async () => {
  const b = startBridge({ port: 0, link: new SidebarLink() });
  await until(() => b.listening);
  const status = await new Promise((resolve) => connect(b.port, "https://evil.example").on("unexpected-response", (_req, res) => resolve(res.statusCode)));
  assert.equal(status, 403);
  b.close();
});

test("accepts a moz-extension origin and relays a call", async () => {
  const link = new SidebarLink();
  const b = startBridge({ port: 0, link });
  await until(() => b.listening);
  const ws = connect(b.port, "moz-extension://abcd");
  ws.on("message", (d) => { const m = JSON.parse(String(d)); ws.send(JSON.stringify({ type: "result", id: m.id, ok: true, result: { tool: m.tool } })); });
  await until(() => link.connected);
  assert.deepEqual(await link.call("appsheet_get_app", {}, 1000), { tool: "appsheet_get_app" });
  ws.close(); b.close();
});

test("a second helper on a busy port waits, then takes over", async () => {
  const first = startBridge({ port: 0, link: new SidebarLink() });
  await until(() => first.listening);
  const second = startBridge({ port: first.port, link: new SidebarLink(), retryMs: 50 });
  await sleep(150);
  assert.equal(second.listening, false);
  first.close();
  await until(() => second.listening);
  second.close();
});
```

- [ ] **Step 2: Run to verify it fails** — `cd mcp && npm test` → FAIL: `Cannot find module '../src/bridge.js'`.

- [ ] **Step 3: Implement** `mcp/src/bridge.js`

```js
// mcp/src/bridge.js — WebSocket server the AppSheet Copilot sidebar connects to.
// 127.0.0.1 only, Firefox add-on origins only. If the port is taken (another
// agent session's helper), keep retrying so this one takes over when it exits.
import { WebSocketServer } from "ws";
import { isAllowedOrigin } from "./link.js";

export function startBridge({ port, host = "127.0.0.1", link, retryMs = 5000 }) {
  let wss = null, listening = false, stopped = false, timer = null;
  const listen = () => {
    if (stopped) return;
    const server = new WebSocketServer({
      host, port,
      verifyClient: (info, done) => done(isAllowedOrigin(info.origin), 403),
    });
    server.on("listening", () => { wss = server; listening = true; });
    server.on("connection", (socket) => link.attach(socket));
    server.on("error", (err) => {
      listening = false;
      server.close();
      if (err.code === "EADDRINUSE" && !stopped) timer = setTimeout(listen, retryMs);
      else process.stderr.write(`appsheet-copilot bridge error: ${err.message}\n`);
    });
  };
  listen();
  return {
    get listening() { return listening; },
    get port() { return wss?.address()?.port; },
    close() { stopped = true; clearTimeout(timer); listening = false; wss?.close(); for (const c of wss?.clients ?? []) c.terminate(); },
  };
}
```

- [ ] **Step 4: Run tests** — `cd mcp && npm test` → Expected: 10 passing (7 + 3).

- [ ] **Step 5: Implement** `mcp/src/server.js` (use the handler signature Task 0 Step 2 recorded; the code below assumes no-`inputSchema` tools get `(extra)` and tools with `inputSchema` get `(args, extra)`, which is the SDK's documented behaviour)

```js
#!/usr/bin/env node
// mcp/src/server.js — MCP stdio server "appsheet-copilot". Each tool forwards to
// the AppSheet Copilot sidebar through the WebSocket bridge. Never write to stdout
// (it carries the MCP protocol) — log to stderr.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { SidebarLink, PORT, ANOTHER_SESSION } from "./link.js";
import { startBridge } from "./bridge.js";

const link = new SidebarLink();
// APPSHEET_COPILOT_PORT: test/dev override only — the add-on always uses 47813.
const bridge = startBridge({ port: Number(process.env.APPSHEET_COPILOT_PORT) || PORT, link });

const text = (value) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const fail = (message) => ({ ...text(message), isError: true });
const forward = (tool, timeoutMs) => async (args = {}) => {
  if (!bridge.listening) return fail(ANOTHER_SESSION);
  try { return text(await link.call(tool, args, timeoutMs)); }
  catch (e) { return fail(e.message); }
};
const SECONDS = 1000, MINUTES = 60 * SECONDS;

const server = new McpServer({ name: "appsheet-copilot", version: "1.0.0" });

server.registerTool("appsheet_get_app", {
  description: "Read the AppSheet app open in the user's Firefox (AppSheet Copilot sidebar): appId, appName, tables with columns/types/Enum values, and the names of existing views, slices, actions, format rules and bots. Call this first; pass its appId to the other tools.",
}, () => forward("appsheet_get_app", 30 * SECONDS)());

server.registerTool("appsheet_stage_changeset", {
  description: "Put a changeset into the AppSheet Copilot Build tab for the user to review. REPLACES whatever is in the Build box. Format: the appsheet skill's references/extension-changeset.md. Returns the plain-language plan and any validation issues — fix issues and stage again. Does not change the app.",
  inputSchema: {
    appId: z.string().describe("appId from appsheet_get_app"),
    changes: z.array(z.record(z.string(), z.unknown())).describe("The changeset's `changes` array"),
  },
}, forward("appsheet_stage_changeset", 30 * SECONDS));

server.registerTool("appsheet_build", {
  description: "Run Build now in the AppSheet Copilot sidebar: applies the changeset currently in the Build box to the open app's editor (a backup is taken first). Nothing is saved — the user must click Save in AppSheet. Only call when the user asked you to build. Refuses if the box is empty, invalid or has errors, or if a different app is open.",
  inputSchema: { appId: z.string().describe("appId from appsheet_get_app") },
}, forward("appsheet_build", 10 * MINUTES));

server.registerTool("appsheet_get_build_result", {
  description: "Get the result of the last Build now (by the user or by you): each change ok / warn / error with details, or status 'none'.",
}, () => forward("appsheet_get_build_result", 30 * SECONDS)());

await server.connect(new StdioServerTransport());
process.stderr.write("appsheet-copilot MCP helper started\n");
```

- [ ] **Step 6: Bundle and smoke-test**

```bash
cd /d/Claude/EcoTech/appsheet-architect/mcp && npm run build && ls -l server.mjs
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | APPSHEET_COPILOT_PORT=47899 timeout 5 node server.mjs
```

Expected: a `tools/list` response naming all four tools (the process then exits via `timeout`). If the protocol version is rejected, use the one the server offers in its error.

- [ ] **Step 7: Commit**

```bash
cd /d/Claude/EcoTech/appsheet-architect && git add mcp/src/bridge.js mcp/src/server.js mcp/test/bridge.test.js mcp/server.mjs mcp/package.json mcp/package-lock.json
git commit -m "feat(mcp): WebSocket bridge + appsheet-copilot MCP server (bundled)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Plugin packaging + skill section (plugin repo)

**Files:**
- Move: `SKILL.md`, `references/`, `scripts/` → `skills/appsheet/`
- Create: `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `.mcp.json`
- Modify: `skills/appsheet/SKILL.md` (append section), `README.md`

- [ ] **Step 1: Move the skill**

```bash
cd /d/Claude/EcoTech/appsheet-architect && mkdir -p skills/appsheet && git mv SKILL.md references scripts skills/appsheet/ && git status --short | head
```

- [ ] **Step 2: Manifests**

```bash
mkdir -p .claude-plugin
cat > .claude-plugin/plugin.json <<'EOF'
{
  "name": "appsheet-architect",
  "version": "1.0.0",
  "description": "AppSheet design skill plus tools to read the open AppSheet app and stage/build changes through the AppSheet Copilot Firefox add-on.",
  "author": { "name": "t4nk3rchu" },
  "repository": "https://github.com/t4nk3rchu/appsheet-architect"
}
EOF
cat > .claude-plugin/marketplace.json <<'EOF'
{
  "name": "appsheet-architect",
  "owner": { "name": "t4nk3rchu" },
  "plugins": [
    { "name": "appsheet-architect", "source": "./", "description": "AppSheet skill + AppSheet Copilot MCP tools" }
  ]
}
EOF
cat > .mcp.json <<'EOF'
{
  "mcpServers": {
    "appsheet-copilot": { "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/mcp/server.mjs"] }
  }
}
EOF
```

- [ ] **Step 3: Append the tools section to `skills/appsheet/SKILL.md`**

```markdown

## Working with the AppSheet Copilot add-on (appsheet_* tools)

When the `appsheet_get_app`, `appsheet_stage_changeset`, `appsheet_build` and
`appsheet_get_build_result` tools are available, the user has the AppSheet Copilot
Firefox add-on open on their app. Then:

1. Call `appsheet_get_app` first. Use only the table, column, view, slice, action,
   format-rule and bot names it returns — never invent names. Keep its `appId`.
2. Write the changeset exactly per `references/extension-changeset.md`.
3. Call `appsheet_stage_changeset` with `appId` and the `changes` array. If it
   reports issues, fix them and stage again.
4. Tell the user what you staged. Call `appsheet_build` only if they asked you to
   build; otherwise ask them to review it in the sidebar and click Build now.
5. After a build, read the per-change results (or `appsheet_get_build_result`),
   fix failures by staging again, and always remind the user that nothing is
   saved until they click **Save** in the AppSheet editor.

If a tool says the sidebar isn't connected, ask the user to open the AppSheet
Copilot sidebar in Firefox and set Provider → Coding agent (MCP).
```

- [ ] **Step 4: README install section** — add near the top of `README.md`:

```markdown
## Install as a Claude Code plugin (skill + AppSheet Copilot tools)

Requires Node.js 18+ on PATH and the AppSheet Copilot Firefox add-on (1.4.0+).

    /plugin marketplace add t4nk3rchu/appsheet-architect
    /plugin install appsheet-architect@appsheet-architect

In Firefox, open the AppSheet Copilot sidebar on your app and set
**Provider → Coding agent (MCP)**. Then ask Claude Code for a change.
To upload just the skill to claude.ai, zip the `skills/appsheet/` folder.
```

- [ ] **Step 5: Validate + local install test**

```bash
cd /d/Claude/EcoTech/appsheet-architect && claude plugin validate . 2>&1 | tail -5
```

Expected: no errors (if `claude plugin validate` isn't available in this version, skip). Then in Claude Code: `/plugin marketplace add D:\Claude\EcoTech\appsheet-architect`, `/plugin install appsheet-architect@appsheet-architect`, new session, `/mcp` → `appsheet-copilot` listed as connected with 4 tools. Ask "call appsheet_get_app" → expected tool error `Open the AppSheet Copilot sidebar in Firefox…` (add-on side not built yet).

- [ ] **Step 6: Commit**

```bash
git add -A .claude-plugin .mcp.json skills README.md && git commit -m "feat: package as a Claude Code plugin (skill + appsheet-copilot MCP)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Remove the claude.ai session mode (add-on)

**Files:**
- Delete: `src/content/claude-driver.ts`
- Modify: `src/manifest.ts`, `src/lib/storage.ts`, `src/lib/claude-gen.ts`, `src/lib/claude-msg.ts`, `src/background/index.ts`, `src/sidebar/Sidebar.tsx`, `src/sidebar/tabs.tsx`, `src/sidebar/i18n.ts`, `src/popup/App.tsx`
- Test: `tests/manifest.test.ts`, `tests/claude-msg.test.ts`, `tests/storage.test.ts`

**Interfaces:**
- Produces: `buildSessionMessage({ system, systemSent, prompt, schemaText, needsSchema, schemaChanged })` (no `skillName`); `Settings` without `claudeAuthMode`/`claudeSkillSource`/`claudeSkillName`; `isSessionMode(s)` true only for Gemini session; provider `"claude"` always = Anthropic API.

- [ ] **Step 1: Failing tests** — in `tests/manifest.test.ts` add to the first `describe`:

```ts
  it("no longer touches claude.ai", () => {
    const m = buildManifest("firefox") as any;
    expect(m.host_permissions).not.toContain("https://claude.ai/*");
    expect(m.content_scripts.flatMap((c: any) => c.matches)).not.toContain("https://claude.ai/*");
  });
```

In `tests/claude-msg.test.ts` replace the `describe("buildSessionMessage", …)` block with:

```ts
describe("buildSessionMessage", () => {
  const base = { system: "SPEC+RULES", prompt: "add a bot", schemaText: "SCHEMA", needsSchema: true };
  it("first use: instructions + schema + prompt", () => {
    expect(buildSessionMessage({ ...base, systemSent: false, schemaChanged: true })).toBe("SPEC+RULES\n\nSCHEMA\n\nadd a bot");
  });
  it("later turn, unchanged schema: just the prompt", () => {
    expect(buildSessionMessage({ ...base, systemSent: true, schemaChanged: false })).toBe("add a bot");
  });
  it("needsSchema false: never includes schema even when changed (e.g. Ask AI)", () => {
    expect(buildSessionMessage({ ...base, needsSchema: false, systemSent: true, schemaChanged: true })).toBe("add a bot");
  });
});
```

In `tests/storage.test.ts` add:

```ts
  it("drops the removed claude.ai settings", async () => {
    const s: any = await getSettings();
    expect(s.claudeAuthMode).toBeUndefined();
    expect(s.claudeSkillSource).toBeUndefined();
  });
```

- [ ] **Step 2: Run** `npx vitest run tests/manifest.test.ts tests/claude-msg.test.ts tests/storage.test.ts` → Expected: the three new tests FAIL.

- [ ] **Step 3: Implement**
  - `git rm src/content/claude-driver.ts`
  - `src/manifest.ts`: delete `"https://claude.ai/*",` from `host_permissions` and delete the content-script entry `{ matches: ["https://claude.ai/*"], js: ["src/content/claude-driver.ts"], run_at: "document_idle" }`.
  - `src/lib/storage.ts`: delete the `claudeSkillSource`, `claudeSkillName`, `claudeAuthMode` fields + comments from `Settings`, and from `DEFAULTS` delete `claudeSkillSource: "primer", claudeSkillName: "appsheet-architect", claudeAuthMode: "session", `. In `getSettings` strip stored leftovers:

```ts
export async function getSettings(): Promise<Settings> {
  const got = (await browser.storage.local.get(S_KEY)) as any;
  // Removed in 1.4.0 (claude.ai session mode) — ignore leftovers from older versions.
  const { claudeAuthMode, claudeSkillSource, claudeSkillName, ...stored } = got[S_KEY] ?? {};
  return { ...DEFAULTS, ...stored };
}
```

  - `src/lib/claude-gen.ts`: `isSessionMode` becomes

```ts
/** True when the provider drives a logged-in chat tab (Gemini Gem) instead of an API. */
export function isSessionMode(s: Settings): boolean {
  return s.provider === "gemini" && s.geminiAuthMode === "session";
}
```

    and in `runGen` remove `skillSource: s.claudeSkillSource, skillName: s.claudeSkillName, ` from the `session-generate` message. Update the header comment to drop Claude session mode. `signInMsg` keeps only the Gemini text:

```ts
const signInMsg = (_provider: string) =>
  "Not signed in to Google in this browser — sign in at gemini.google.com (Gems need an account), then press Link again.";
```

  - `src/lib/claude-msg.ts` `buildSessionMessage`: remove the `skillName` arg and its doc line; last line becomes `parts.push(prompt);`.
  - `src/background/index.ts`:
    - `connectorFor` returns the Gemini connector only (delete the Claude object; keep the signature `connectorFor(provider: string, s: Settings): Connector`), `Connector.provider` type becomes `"gemini"`.
    - `runCompletion`: the Claude branch becomes

```ts
    if (settings.provider === "claude") {
      const text = await anthropic.complete({ system, prompt, apiKey: settings.apiKeys.claude ?? "", baseUrl: settings.baseUrls.claude });
      return { text };
    }
```

      and delete `runSessionComplete` if it has no other caller (`grep -n runSessionComplete src/background/index.ts`).
    - `runSessionGenerate`: delete `skillSource`/`skillName` from the msg type, delete the `useSkill` line, call `buildSessionMessage({ system: msg.system, systemSent, prompt: msg.prompt, schemaText: msg.schemaText, needsSchema: msg.needsSchema, schemaChanged })`.
    - Replace the remaining `conn.provider === "gemini" ? "gemini.google.com" : "claude.ai"` with `"gemini.google.com"`.
  - `src/sidebar/Sidebar.tsx`: delete `ClaudeAuthFields`; in `SettingsPanel` change the provider option to `<option value="claude">Claude (API)</option>` and the branch to `s.provider === "gemini" ? <GeminiAuthFields …/> : (<>…generic API key + base URL fields…</>)` (the generic fields already use `s.apiKeys[s.provider]` / `s.baseUrls[s.provider]`, which covers `claude`).
  - `src/sidebar/tabs.tsx`: Generate label is always `t.generate`, hint always `t.build_hint`.
  - `src/sidebar/i18n.ts`: delete keys (EN and VI) `build_askClaude`, `build_askingClaude`, `build_claudeHint`, `set_claudeSignin`, `set_claudeMode`, `set_claudeMode_session`, `set_claudeMode_api`, `set_signin`, `set_claudeHasSkill`, `set_skillName`.
  - `src/popup/App.tsx`: option label `Claude (API)`; delete the `claudeAuthMode` select, the session sign-in paragraph and the `claudeSkillSource` block; `claude` uses the generic API-key + base-URL fields.

- [ ] **Step 4: Verify**

```bash
cd /d/Claude/EcoTech/appsheet-assistant && grep -rn "claudeAuthMode\|claudeSkill\|claude-driver\|claude\.ai" src | grep -v "^src/.*://claude.com" ; npx vitest run && npx tsc --noEmit && TARGET=firefox npx vite build >/dev/null && echo BUILD_OK
```

Expected: grep prints nothing (or only comments you then fix), all tests pass, `BUILD_OK`.

- [ ] **Step 5: Commit**

```bash
git add -A src tests && git commit -m "refactor: remove the claude.ai session mode — Claude is API-key only

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: App object names — `getAppObjects` bridge action (add-on)

**Files:**
- Create: `src/lib/app-objects.ts`, `tests/app-objects.test.ts`
- Modify: `src/lib/messaging.ts`, `src/content/bridge.ts`, `src/lib/appsheet.ts`

**Interfaces:**
- Consumes: Task 0 Step 3's recorded view path and field names.
- Produces:
  - `export interface AppObjects { views: { name: string; type?: string; table?: string }[]; slices: { name: string; table?: string }[]; actions: { name: string; table?: string; type?: string }[]; formatRules: { name: string; table?: string }[]; bots: { name: string }[] }`
  - `export const EMPTY_OBJECTS: AppObjects`
  - `export function extractAppObjects(app: any): AppObjects`
  - `lib/appsheet.ts`: `export function getAppObjects(): Promise<AppObjects>`

- [ ] **Step 1: Failing test** `tests/app-objects.test.ts` (replace `VIEWS_FIXTURE` with the path/fields Task 0 recorded — the default below matches `Presentation.Views` with `Name`/`ViewType`/`Table`)

```ts
import { describe, it, expect } from "vitest";
import { extractAppObjects, EMPTY_OBJECTS } from "../src/lib/app-objects";

const app = {
  appTemplate: {
    Presentation: {
      Views: [{ Name: "Tasks_Deck", ViewType: "deck", Table: "Tasks" }], // VIEWS_FIXTURE
      FormatRules: [{ Name: "Overdue", TableOrSlice: "Tasks" }],
    },
    AppData: {
      TableSlices: [{ Name: "Open tasks", SourceTable: "Tasks" }],
      DataActions: [{ Name: "Mark done", Table: "Tasks", ActionType: "SET_COLUMN_VALUE" }, { Name: null }],
    },
    Behavior: { AppBots: [{ Name: "Notify owner" }] },
  },
};

describe("extractAppObjects", () => {
  it("reads every list from the app definition", () => {
    expect(extractAppObjects(app)).toEqual({
      views: [{ name: "Tasks_Deck", type: "deck", table: "Tasks" }],
      slices: [{ name: "Open tasks", table: "Tasks" }],
      actions: [{ name: "Mark done", table: "Tasks", type: "SET_COLUMN_VALUE" }],
      formatRules: [{ name: "Overdue", table: "Tasks" }],
      bots: [{ name: "Notify owner" }],
    });
  });
  it("missing sections give empty lists, never throw", () => {
    expect(extractAppObjects(null)).toEqual(EMPTY_OBJECTS);
    expect(extractAppObjects({ appTemplate: {} })).toEqual(EMPTY_OBJECTS);
  });
});
```

- [ ] **Step 2: Run** `npx vitest run tests/app-objects.test.ts` → FAIL: cannot resolve `../src/lib/app-objects`.

- [ ] **Step 3: Implement** `src/lib/app-objects.ts` (set `VIEWS`, `VIEW_TYPE`, `VIEW_TABLE` to Task 0's findings)

```ts
// src/lib/app-objects.ts — names of the app's existing views, slices, actions,
// format rules and bots, read from currentApp().appTemplate (always loaded; the
// currentApp().cached* lists stay empty until the user opens those pages). Pure,
// so it's unit-tested; the MAIN-world bridge feeds it currentApp().
export interface AppObjects {
  views: { name: string; type?: string; table?: string }[];
  slices: { name: string; table?: string }[];
  actions: { name: string; table?: string; type?: string }[];
  formatRules: { name: string; table?: string }[];
  bots: { name: string }[];
}

export const EMPTY_OBJECTS: AppObjects = { views: [], slices: [], actions: [], formatRules: [], bots: [] };

// Where views live — confirmed on the live editor in the spike (Task 0 step 3).
const VIEWS = (t: any) => t?.Presentation?.Views;
const VIEW_TYPE = "ViewType";
const VIEW_TABLE = "Table";

const named = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x.Name === "string" && x.Name) : []);

export function extractAppObjects(app: any): AppObjects {
  const t = app?.appTemplate;
  return {
    views: named(VIEWS(t)).map((v) => ({ name: v.Name, type: v[VIEW_TYPE] ?? undefined, table: v[VIEW_TABLE] ?? undefined })),
    slices: named(t?.AppData?.TableSlices).map((s) => ({ name: s.Name, table: s.SourceTable ?? undefined })),
    actions: named(t?.AppData?.DataActions).map((a) => ({ name: a.Name, table: a.Table ?? undefined, type: a.ActionType ?? undefined })),
    formatRules: named(t?.Presentation?.FormatRules).map((r) => ({ name: r.Name, table: r.TableOrSlice ?? undefined })),
    bots: named(t?.Behavior?.AppBots).map((b) => ({ name: b.Name })),
  };
}
```

Note: `toEqual` treats `undefined` properties as absent, so the fixture comparison holds.

- [ ] **Step 4: Wire the bridge**
  - `src/lib/messaging.ts`: add `| "getAppObjects"` to `BridgeAction`.
  - `src/content/bridge.ts`: `import { extractAppObjects } from "../lib/app-objects";` and add `case "getAppObjects": return extractAppObjects(app());` after `case "getTables"`.
  - `src/lib/appsheet.ts`:

```ts
import type { AppObjects } from "./app-objects";
export type { AppObjects } from "./app-objects";

export async function getAppObjects(): Promise<AppObjects> {
  return callBridge<AppObjects>("getAppObjects");
}
```

- [ ] **Step 5: Verify** `npx vitest run && npx tsc --noEmit` → all pass.

- [ ] **Step 6: Commit**

```bash
git add src/lib/app-objects.ts tests/app-objects.test.ts src/lib/messaging.ts src/content/bridge.ts src/lib/appsheet.ts
git commit -m "feat: getAppObjects bridge action (existing view/slice/action/rule/bot names)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Shared Build-box logic (add-on)

**Files:**
- Create: `src/lib/build-box.ts`, `tests/build-box.test.ts`
- Modify: `src/sidebar/tabs.tsx` (BuildApp), `src/sidebar/Sidebar.tsx` (lift state)

**Interfaces:**
- Produces (`src/lib/build-box.ts`):
  - `export interface BoxCheck { parseErr: boolean; validation: ValidationResult | null }`
  - `export function checkBox(text: string, tables: Table[]): BoxCheck`
  - `export function buildRefusal(text: string, check: BoxCheck): string | null`
  - `export interface LastBuild { appId: string | null; by: "user" | "agent"; at: number; results: FillResult[] }`
- Produces (Sidebar → BuildApp props): `box: { text: string; setText(t: string): void; tables: Table[]; setTables(t: Table[]): void }`, `lastBuild: LastBuild | null`, `building: boolean`, `onBuild(): Promise<void>`, `staged: boolean`, `clearStaged(): void`, `agentMode: boolean`, `linkStatus: "connected" | "waiting"`.
- Produces (Sidebar internal, used by Task 7): `runBuild(by: "user" | "agent"): Promise<FillResult[]>` (throws with a refusal reason).

- [ ] **Step 1: Failing test** `tests/build-box.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { checkBox, buildRefusal } from "../src/lib/build-box";

const tables = [{ name: "Tasks", columns: [{ name: "status", type: "Text" }] }];
const good = JSON.stringify({ changes: [{ op: "set_column", table: "Tasks", column: "status", type: "Enum" }] });

describe("checkBox", () => {
  it("empty box: nothing to check", () => {
    expect(checkBox("  ", tables)).toEqual({ parseErr: false, validation: null });
  });
  it("strips ```json fences and prose around the object", () => {
    const r = checkBox("Here:\n```json\n" + good + "\n```", tables);
    expect(r.parseErr).toBe(false);
    expect(r.validation?.normalized.length).toBe(1);
  });
  it("invalid JSON is a parse error", () => {
    expect(checkBox("{ nope", tables).parseErr).toBe(true);
  });
});

describe("buildRefusal", () => {
  it("empty / invalid / errors / nothing applicable each get a reason", () => {
    expect(buildRefusal("", checkBox("", tables))).toMatch(/empty/);
    expect(buildRefusal("{x", checkBox("{x", tables))).toMatch(/valid JSON/);
    const bad = JSON.stringify({ changes: [{ op: "set_column", table: "Nope", column: "x" }] });
    expect(buildRefusal(bad, checkBox(bad, tables))).toMatch(/error/);
  });
  it("a clean changeset is allowed", () => {
    expect(buildRefusal(good, checkBox(good, tables))).toBeNull();
  });
});
```

- [ ] **Step 2: Run** `npx vitest run tests/build-box.test.ts` → FAIL: cannot resolve module.

- [ ] **Step 3: Implement** `src/lib/build-box.ts` (logic moved verbatim from `BuildApp.validateText`)

```ts
// src/lib/build-box.ts — the Build tab's "check the JSON box" + "may we build?"
// rules, shared by the Build now button and the coding agent's appsheet_build.
import { validateChangeset, type ValidationResult, type FillResult } from "./changeset";
import type { Table } from "./tables";

export interface BoxCheck { parseErr: boolean; validation: ValidationResult | null }

export interface LastBuild { appId: string | null; by: "user" | "agent"; at: number; results: FillResult[] }

/** Parse the box (tolerating ```json fences / surrounding prose) and validate it. */
export function checkBox(text: string, tables: Table[]): BoxCheck {
  if (!text.trim()) return { parseErr: false, validation: null };
  let raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
  if (a >= 0 && b > a) raw = raw.slice(a, b + 1);
  let parsed: any;
  try { parsed = JSON.parse(raw); } catch { return { parseErr: true, validation: null }; }
  return { parseErr: false, validation: validateChangeset(tables, parsed?.changes) };
}

/** Why a build must not run, or null when it may. */
export function buildRefusal(text: string, check: BoxCheck): string | null {
  if (!text.trim()) return "The Build box is empty — stage a changeset first.";
  if (check.parseErr || !check.validation) return "The Build box doesn't hold valid JSON.";
  const errors = check.validation.issues.filter((i) => i.level === "error").length;
  if (errors) return `The changeset has ${errors} error(s) — fix them and stage again.`;
  if (!check.validation.normalized.length) return "The changeset has no applicable changes.";
  return null;
}
```

- [ ] **Step 4: Run** `npx vitest run tests/build-box.test.ts` → PASS. (If "errors" case passes validation with only a `warn`, check `validateChangeset`'s level for an unknown table and adjust the fixture to a case it marks `error`.)

- [ ] **Step 5: Lift state into Sidebar** — in `src/sidebar/Sidebar.tsx`, add imports and state inside `Sidebar()` (after `chatMsgs`, above the `if (!s) return null;` early return):

```tsx
import { applyChangeset, editorReady } from "../lib/appsheet";
import { checkBox, buildRefusal, type LastBuild } from "../lib/build-box";
import type { FillResult } from "../lib/changeset";
```

```tsx
  // Build box state lives here so the Build now button and the coding agent share it.
  const [buildText, setBuildText] = useState("");
  const [buildTables, setBuildTables] = useState<Table[]>([]);
  const [lastBuild, setLastBuild] = useState<LastBuild | null>(null);
  const [building, setBuilding] = useState(false);
  const [staged, setStaged] = useState(false);
  const live = useRef({ buildText, buildTables, lastBuild, building });
  live.current = { buildText, buildTables, lastBuild, building };

  const runBuild = useCallback(async (by: "user" | "agent"): Promise<FillResult[]> => {
    if (live.current.building) throw new Error("A build is already running.");
    const text = live.current.buildText;
    const fresh = await getTables().catch(() => [] as Table[]);
    const check = checkBox(text, fresh.length ? fresh : live.current.buildTables);
    const refusal = buildRefusal(text, check);
    if (refusal) throw new Error(refusal);
    if (!(await editorReady())) throw new Error("Open the AppSheet editor as the active Firefox tab, then try again.");
    setBuilding(true);
    try {
      const results = await applyChangeset(check.validation!.normalized, Date.now());
      const appId = (await getSchema().catch(() => null))?.appId ?? null;
      setLastBuild({ appId, by, at: Date.now(), results });
      return results;
    } finally {
      setBuilding(false);
    }
  }, []);
```

Pass to BuildApp: replace the `<Active … />` render with

```tsx
        <main className="body"><Active t={t} lang={s.lang} hasKey={hasKey} tables={tables} instructions={s.buildInstructions} skills={skills} provider={s.provider}
          box={{ text: buildText, setText: setBuildText, tables: buildTables, setTables: setBuildTables }}
          lastBuild={lastBuild} building={building} staged={staged} clearStaged={() => setStaged(false)}
          onBuild={async () => { await runBuild("user"); }} agentMode={false} linkStatus="waiting" /></main>
```

(Task 8 replaces the two literal `agentMode`/`linkStatus` values.)

- [ ] **Step 6: Rewrite BuildApp** in `src/sidebar/tabs.tsx` to use the props. Add to `TabProps`:

```ts
  box?: { text: string; setText: (t: string) => void; tables: Table[]; setTables: (t: Table[]) => void };
  lastBuild?: LastBuild | null;
  building?: boolean;
  onBuild?: () => Promise<void>;
  staged?: boolean;
  clearStaged?: () => void;
  agentMode?: boolean;
  linkStatus?: "connected" | "waiting";
```

imports: `import { checkBox, type LastBuild } from "../lib/build-box";` and drop `applyChangeset`, `editorReady`, `validateChangeset`, `ValidationResult`, `FillResult` if now unused. Replace the whole `BuildApp` with:

```tsx
export function BuildApp({ t, lang, hasKey, tables, instructions, skills, box, lastBuild, building, onBuild, staged, clearStaged, agentMode, linkStatus }: TabProps) {
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const chips = [t.build_chip1, t.build_chip2, t.build_chip3, t.build_chip4];
  const text = box!.text;
  const useTables = box!.tables.length ? box!.tables : tables;
  const { parseErr, validation } = checkBox(text, useTables);
  const n = validation?.normalized.length ?? 0;
  const edit = (v: string) => { box!.setText(v); clearStaged?.(); };

  async function generate() {
    setErr(""); setBusy(true);
    try {
      const live = await getTables().catch(() => [] as Table[]);
      const use = live.length ? live : tables;
      box!.setTables(use);
      if (!use.length) { setErr(t.build_editorNotReady); return; }
      const { system, prompt } = changesetPrompt(ask, lang, instructions, skills);
      let raw = (await runGen(system, prompt, { needsSchema: true, tables: use })).trim()
        .replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
      const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
      if (a >= 0 && b > a) raw = raw.slice(a, b + 1);
      let pretty = raw;
      try { pretty = JSON.stringify(JSON.parse(raw), null, 2); } catch { /* leave raw for the user to fix */ }
      edit(pretty);
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  }

  async function build() {
    setErr("");
    try { await onBuild!(); } catch (e: any) { setErr(String(e?.message ?? e)); }
  }

  return (
    <>
      {agentMode ? (
        <p className={`status status-${linkStatus === "connected" ? "in" : "out"}`}>
          {linkStatus === "connected" ? t.agent_connected : t.agent_waiting}
        </p>
      ) : (
        <>
          <div className="field">
            <textarea value={ask} onChange={(e) => setAsk(e.target.value)} placeholder={t.build_ph} rows={3} />
          </div>
          <div className="chips">
            {chips.map((ch) => <button key={ch} className="chip" onClick={() => setAsk(ch)}>{ch}</button>)}
          </div>
          <div className="row">
            <button className="btn btn-primary" disabled={busy || !ask.trim() || !hasKey} onClick={generate}>
              {busy ? t.generating : t.generate}
            </button>
          </div>
          <p className="hint">{t.build_hint}</p>
          <NeedKey show={!hasKey} t={t} />
        </>
      )}
      {err && <p className="err">{err}</p>}
      {staged && <p className="banner">{t.build_staged}</p>}

      <div className="field">
        <label>{t.build_json}</label>
        <textarea className="code" value={text} rows={12} placeholder={agentMode ? t.build_agentEmpty : t.build_json_ph}
          onChange={(e) => edit(e.target.value)} />
        {!agentMode && <span className="hint">{t.build_json_hint}</span>}
      </div>
      {parseErr && <p className="err">{t.build_parseErr}</p>}

      {validation && (
        <>
          {validation.issues.length > 0 && (
            <ul className="issues">
              {validation.issues.map((iss, i) => <li key={i} className={`issue ${iss.level}`}>{iss.msg}</li>)}
            </ul>
          )}
          {n === 0 ? (
            <p className="hint">{t.build_noChanges}</p>
          ) : (
            <>
              <div className="card">
                <div className="card-head"><span className="dot" /><span className="ttl">{t.build_planTitle} · {n}</span></div>
                <pre>{validation.normalized.map(summarize).join("\n")}</pre>
              </div>
              <div className="row">
                <button className="btn btn-primary" disabled={building} onClick={build}>
                  {building ? t.build_applying : `${t.build_apply} (${n})`}
                </button>
              </div>
              <p className="hint">{t.build_applyHint}</p>
            </>
          )}
        </>
      )}

      {lastBuild && (
        <>
          <ul className="issues">
            {lastBuild.results.map((r, i) => (
              <li key={i} className={`issue ${r.level}`}>{r.label}{r.detail ? " — " + r.detail : ""}</li>
            ))}
          </ul>
          <p className="hint">{t.build_saveReminder}</p>
        </>
      )}
    </>
  );
}
```

Add the i18n keys now so it type-checks (EN / VI) in `src/sidebar/i18n.ts`:

```ts
  build_staged: "Staged by your coding agent — review, then Build now.",
  build_agentEmpty: "Ask your coding agent for a change — it will appear here to review.",
  agent_connected: "✓ Connected to your coding agent",
  agent_waiting: "Waiting for your coding agent… (keep this sidebar open)",
```

```ts
  build_staged: "Được coding agent đưa vào — kiểm tra rồi bấm Dựng ngay.",
  build_agentEmpty: "Nhờ coding agent tạo thay đổi — thay đổi sẽ hiện ở đây để bạn kiểm tra.",
  agent_connected: "✓ Đã kết nối coding agent",
  agent_waiting: "Đang chờ coding agent… (giữ sidebar này mở)",
```

and in `src/ui.css`:

```css
.banner { font-size: 12.5px; padding: 7px 9px; border-radius: var(--radius-sm); border: 1px solid var(--accent); color: var(--accent); margin: 0; }
```

- [ ] **Step 7: Verify** — `npx vitest run && npx tsc --noEmit && TARGET=firefox npx vite build >/dev/null && echo BUILD_OK`. Then load the build in Firefox (about:debugging → Reload, then hard-reload the AppSheet tab) and check: Generate → JSON fills → change list → Build now → results — same as before.

- [ ] **Step 8: Commit**

```bash
git add src/lib/build-box.ts tests/build-box.test.ts src/sidebar/tabs.tsx src/sidebar/Sidebar.tsx src/sidebar/i18n.ts src/ui.css
git commit -m "refactor(build): shared build-box logic; lift Build state into Sidebar

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: agent-link — tool handlers + WebSocket client (add-on)

**Files:**
- Create: `src/lib/agent-link.ts`, `tests/agent-link.test.ts`

**Interfaces:**
- Consumes: `AppObjects`, `EMPTY_OBJECTS` (Task 5); `BoxCheck`, `LastBuild` (Task 6); `summarize` from `src/lib/changeset.ts`; `Table`.
- Produces:
  - `export const AGENT_PORT = 47813`
  - `export type LinkStatus = "connected" | "waiting"`
  - `export interface AgentDeps { getApp(): Promise<{ appId: string | null; appName: string | null }>; getTables(): Promise<Table[]>; getAppObjects(): Promise<AppObjects>; stage(text: string, tables: Table[]): BoxCheck; runBuild(): Promise<FillResult[]>; lastBuild(): LastBuild | null }`
  - `export function handleCall(tool: string, args: any, deps: AgentDeps): Promise<unknown>`
  - `export function connectAgentLink(opts: { version: string; onStatus(s: LinkStatus): void; onCall(tool: string, args: any): Promise<unknown>; url?: string }): () => void`

- [ ] **Step 1: Failing test** `tests/agent-link.test.ts`

```ts
import { describe, it, expect, vi } from "vitest";
import { handleCall, type AgentDeps } from "../src/lib/agent-link";
import { checkBox } from "../src/lib/build-box";
import { EMPTY_OBJECTS } from "../src/lib/app-objects";

const tables = [{ name: "Tasks", columns: [{ name: "status", type: "Text" }] }];
const change = { op: "set_column", table: "Tasks", column: "status", type: "Enum" };

function deps(over: Partial<AgentDeps> = {}): AgentDeps {
  return {
    getApp: async () => ({ appId: "A1", appName: "Tasks app" }),
    getTables: async () => tables,
    getAppObjects: async () => ({ ...EMPTY_OBJECTS, views: [{ name: "Tasks_Deck" }] }),
    stage: vi.fn((text: string, t: any) => checkBox(text, t)),
    runBuild: vi.fn(async () => [{ index: 0, op: "set_column", label: "Tasks.status", level: "ok" as const }]),
    lastBuild: () => null,
    ...over,
  };
}

describe("handleCall", () => {
  it("get_app returns app, tables and object names", async () => {
    const r: any = await handleCall("appsheet_get_app", {}, deps());
    expect(r).toMatchObject({ appId: "A1", appName: "Tasks app", tables, views: [{ name: "Tasks_Deck" }] });
  });
  it("get_app with no editor open is a clear error", async () => {
    await expect(handleCall("appsheet_get_app", {}, deps({ getApp: async () => ({ appId: null, appName: null }) })))
      .rejects.toThrow(/AppSheet editor/);
  });
  it("stage fills the box and returns plan + issues", async () => {
    const d = deps();
    const r: any = await handleCall("appsheet_stage_changeset", { appId: "A1", changes: [change] }, d);
    expect(d.stage).toHaveBeenCalledWith(JSON.stringify({ changes: [change] }, null, 2), tables);
    expect(r.changeCount).toBe(1);
    expect(r.plan).toHaveLength(1);
    expect(Array.isArray(r.issues)).toBe(true);
  });
  it("stage and build refuse a different app", async () => {
    await expect(handleCall("appsheet_stage_changeset", { appId: "OTHER", changes: [change] }, deps())).rejects.toThrow(/open app changed/);
    await expect(handleCall("appsheet_build", { appId: "OTHER" }, deps())).rejects.toThrow(/open app changed/);
  });
  it("stage needs a changes array", async () => {
    await expect(handleCall("appsheet_stage_changeset", { appId: "A1", changes: "x" }, deps())).rejects.toThrow(/array/);
  });
  it("build returns results and says nothing is saved", async () => {
    const r: any = await handleCall("appsheet_build", { appId: "A1" }, deps());
    expect(r.saved).toBe(false);
    expect(r.results[0]).toEqual({ label: "Tasks.status", level: "ok" });
  });
  it("build passes on the refusal reason", async () => {
    const d = deps({ runBuild: async () => { throw new Error("The Build box is empty — stage a changeset first."); } });
    await expect(handleCall("appsheet_build", { appId: "A1" }, d)).rejects.toThrow(/empty/);
  });
  it("get_build_result: none, then the last build", async () => {
    expect(await handleCall("appsheet_get_build_result", {}, deps())).toEqual({ status: "none" });
    const lb = { appId: "A1", by: "user" as const, at: 1, results: [] };
    expect(await handleCall("appsheet_get_build_result", {}, deps({ lastBuild: () => lb }))).toEqual({ status: "built", ...lb });
  });
  it("unknown tool", async () => {
    await expect(handleCall("nope", {}, deps())).rejects.toThrow(/Unknown tool/);
  });
});
```

- [ ] **Step 2: Run** `npx vitest run tests/agent-link.test.ts` → FAIL: cannot resolve module.

- [ ] **Step 3: Implement** `src/lib/agent-link.ts`

```ts
// src/lib/agent-link.ts — the sidebar end of the coding-agent (MCP) connection.
// handleCall() answers the helper's four tools (pure: everything it touches is
// injected, so it's unit-tested). connectAgentLink() is the WebSocket client that
// keeps the sidebar connected to the local helper while agent mode is on.
import { summarize, type FillResult } from "./changeset";
import type { Table } from "./tables";
import { EMPTY_OBJECTS, type AppObjects } from "./app-objects";
import type { BoxCheck, LastBuild } from "./build-box";

export const AGENT_PORT = 47813;
export type LinkStatus = "connected" | "waiting";

export interface AgentDeps {
  getApp(): Promise<{ appId: string | null; appName: string | null }>;
  getTables(): Promise<Table[]>;
  getAppObjects(): Promise<AppObjects>;
  /** Replace the Build box with `text`, mark it staged, show the Build tab; return its check. */
  stage(text: string, tables: Table[]): BoxCheck;
  /** Build now, as the agent. Throws with the refusal reason. */
  runBuild(): Promise<FillResult[]>;
  lastBuild(): LastBuild | null;
}

const EDITOR_NOT_OPEN = "Open the AppSheet editor as the active Firefox tab, then try again.";
const APP_CHANGED = "The open app changed — call appsheet_get_app again.";
const NOT_SAVED = "Not saved — the user must click Save in the AppSheet editor to keep these changes.";

async function requireApp(appId: unknown, d: AgentDeps): Promise<{ appId: string; appName: string | null }> {
  if (typeof appId !== "string" || !appId) throw new Error("`appId` is required — get it from appsheet_get_app.");
  const app = await d.getApp();
  if (!app.appId) throw new Error(EDITOR_NOT_OPEN);
  if (app.appId !== appId) throw new Error(APP_CHANGED);
  return { appId: app.appId, appName: app.appName };
}

export async function handleCall(tool: string, args: any, d: AgentDeps): Promise<unknown> {
  switch (tool) {
    case "appsheet_get_app": {
      const [app, tables, objects] = await Promise.all([
        d.getApp(),
        d.getTables().catch(() => [] as Table[]),
        d.getAppObjects().catch(() => EMPTY_OBJECTS),
      ]);
      if (!app.appId || !tables.length) throw new Error(EDITOR_NOT_OPEN);
      return { ...app, tables, ...objects };
    }
    case "appsheet_stage_changeset": {
      const app = await requireApp(args?.appId, d);
      if (!Array.isArray(args?.changes)) throw new Error("`changes` must be an array of changeset operations.");
      const tables = await d.getTables();
      const { validation } = d.stage(JSON.stringify({ changes: args.changes }, null, 2), tables);
      const normalized = validation?.normalized ?? [];
      return {
        appName: app.appName,
        changeCount: normalized.length,
        plan: normalized.map(summarize),
        issues: (validation?.issues ?? []).map(({ index, level, msg }) => ({ index, level, msg })),
      };
    }
    case "appsheet_build": {
      await requireApp(args?.appId, d);
      const results = await d.runBuild();
      return {
        results: results.map(({ label, level, detail }) => (detail ? { label, level, detail } : { label, level })),
        saved: false,
        note: NOT_SAVED,
      };
    }
    case "appsheet_get_build_result": {
      const lb = d.lastBuild();
      return lb ? { status: "built", ...lb } : { status: "none" };
    }
    default:
      throw new Error(`Unknown tool: ${tool}`);
  }
}

/** Keep a WebSocket to the local helper open (retry every 3 s). Returns stop(). */
export function connectAgentLink(opts: {
  version: string;
  onStatus: (s: LinkStatus) => void;
  onCall: (tool: string, args: any) => Promise<unknown>;
  url?: string;
}): () => void {
  const url = opts.url ?? `ws://127.0.0.1:${AGENT_PORT}`;
  let ws: WebSocket | null = null;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let busy = false;

  const open = () => {
    if (stopped) return;
    ws = new WebSocket(url);
    ws.onopen = () => {
      ws?.send(JSON.stringify({ type: "hello", addonVersion: opts.version }));
      opts.onStatus("connected");
    };
    ws.onmessage = async (e) => {
      let m: any;
      try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m?.type !== "call") return;
      const reply = (body: object) => ws?.send(JSON.stringify({ type: "result", id: m.id, ...body }));
      if (busy) { reply({ ok: false, error: "The sidebar is busy with another request." }); return; }
      busy = true;
      try { reply({ ok: true, result: await opts.onCall(m.tool, m.args ?? {}) }); }
      catch (err: any) { reply({ ok: false, error: String(err?.message ?? err) }); }
      finally { busy = false; }
    };
    ws.onclose = () => {
      opts.onStatus("waiting");
      if (!stopped) retry = setTimeout(open, 3000);
    };
    ws.onerror = () => { /* onclose follows and schedules the retry */ };
  };

  open();
  return () => { stopped = true; clearTimeout(retry); ws?.close(); };
}
```

- [ ] **Step 4: Run** `npx vitest run tests/agent-link.test.ts` → 9 passing. Then `npx tsc --noEmit`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/agent-link.ts tests/agent-link.test.ts && git commit -m "feat: agent-link — coding-agent tool handlers + WebSocket client

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Provider "Coding agent (MCP)" in the UI (add-on)

**Files:**
- Create: `src/sidebar/tab-rules.ts`, `tests/tab-rules.test.ts`
- Modify: `src/lib/storage.ts`, `src/sidebar/Sidebar.tsx`, `src/sidebar/i18n.ts`, `src/popup/App.tsx`, `src/manifest.ts` (only if Task 0 (a) needed the CSP override)

**Interfaces:**
- Consumes: `connectAgentLink`, `handleCall`, `LinkStatus`, `AgentDeps` (Task 7); `runBuild`, `setBuildText`, `setBuildTables`, `setStaged`, `lastBuild` (Task 6); `getAppObjects` (Task 5).
- Produces: `export function visibleTabIds(provider: string): string[]`; `Settings.provider` includes `"agent"`.

- [ ] **Step 1: Failing test** `tests/tab-rules.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { visibleTabIds, ALL_TAB_IDS } from "../src/sidebar/tab-rules";

describe("visibleTabIds", () => {
  it("coding agent: Build + About only", () => {
    expect(visibleTabIds("agent")).toEqual(["build", "contact"]);
  });
  it("every other provider: all tabs", () => {
    for (const p of ["gemini", "deepseek", "claude"]) expect(visibleTabIds(p)).toEqual(ALL_TAB_IDS);
  });
});
```

- [ ] **Step 2: Run** `npx vitest run tests/tab-rules.test.ts` → FAIL.

- [ ] **Step 3: Implement** `src/sidebar/tab-rules.ts`

```ts
// src/sidebar/tab-rules.ts — which tool tabs a provider shows. With a coding
// agent the thinking happens in the agent's chat; the sidebar only reviews and
// builds, so it keeps Build (+ About).
export const ALL_TAB_IDS = ["build", "formula", "explain", "fix", "ask", "types", "contact"];

export function visibleTabIds(provider: string): string[] {
  return provider === "agent" ? ["build", "contact"] : ALL_TAB_IDS;
}
```

Run the test → PASS.

- [ ] **Step 4: Wire the Sidebar**
  - `src/lib/storage.ts`: `provider: "gemini" | "deepseek" | "claude" | "agent";`
  - `src/sidebar/i18n.ts` add (EN / VI):

```ts
  set_provider_agent: "Coding agent (MCP) — Claude Code / Antigravity",
  set_agent_hint: "Install the appsheet-architect plugin in your coding agent and keep this sidebar open on your app. The agent reads the app, stages changes in Build, and can run Build now (it asks you first). See README → Use with a coding agent.",
```

```ts
  set_provider_agent: "Coding agent (MCP) — Claude Code / Antigravity",
  set_agent_hint: "Cài plugin appsheet-architect trong coding agent và giữ sidebar này mở trên app. Agent đọc app, đưa thay đổi vào Dựng App và có thể bấm Dựng ngay (sẽ hỏi bạn trước). Xem README → Use with a coding agent.",
```

  - `src/sidebar/Sidebar.tsx`:
    - imports: `import { visibleTabIds } from "./tab-rules";`, `import { connectAgentLink, handleCall, type LinkStatus, type AgentDeps } from "../lib/agent-link";`, `import { getAppObjects } from "../lib/appsheet";` (merge with the existing `lib/appsheet` import).
    - `SettingsPanel`: add `<option value="agent">{t.set_provider_agent}</option>` to the provider select, and make the auth branch:

```tsx
      {s.provider === "agent" ? (
        <p className="hint">{t.set_agent_hint}</p>
      ) : s.provider === "gemini" ? (
        <GeminiAuthFields s={s} patch={patch} t={t} />
      ) : ( /* existing generic API key + base URL fields */ )}
```

    - In `Sidebar()`, after `runBuild` — and, like every hook here, **above** the `if (!s) return null;` early return (hooks must run in the same order every render):

```tsx
  const [linkStatus, setLinkStatus] = useState<LinkStatus>("waiting");
  const agent = s?.provider === "agent";
  useEffect(() => {
    if (!agent) return;
    const deps: AgentDeps = {
      getApp: () => getSchema().then(({ appId, appName }) => ({ appId, appName })),
      getTables,
      getAppObjects,
      stage: (text, tbls) => {
        setBuildText(text); setBuildTables(tbls); setStaged(true);
        setSettingsOpen(false); setActive("build");
        return checkBox(text, tbls);
      },
      runBuild: () => runBuild("agent"),
      lastBuild: () => live.current.lastBuild,
    };
    return connectAgentLink({
      version: browser.runtime.getManifest().version,
      onStatus: setLinkStatus,
      onCall: (tool, args) => handleCall(tool, args, deps),
    });
  }, [agent, runBuild]);
```

    - Tabs: replace `TABS.map(...)` in the nav with `TABS.filter((x) => visibleTabIds(s.provider).includes(x.id)).map(...)`, and right after `const t = …` add `const activeId = visibleTabIds(s.provider).includes(active) ? active : "build";` and use `activeId` instead of `active` for `Active`, `showChat` and the `active` class.
    - `hasKey`: `const hasKey = agent ? true : isSession ? schemaState === "ok" : !!s.apiKeys[s.provider]?.trim();`
    - BuildApp props from Task 6: `agentMode={agent} linkStatus={linkStatus}`.
  - `src/popup/App.tsx`: add `<option value="agent">Coding agent (MCP)</option>`; when `s.provider === "agent"` render only `<p style={{ fontSize: 12, opacity: 0.7 }}>Set up in the sidebar: keep it open on your app while your coding agent works.</p>` instead of the key fields.
  - `src/manifest.ts`: only if Task 0 (a) needed it, in the firefox branch add `base.content_security_policy = { extension_pages: "<value recorded in the spike>" };` and a manifest test asserting it.

- [ ] **Step 5: Verify** — `npx vitest run && npx tsc --noEmit && TARGET=firefox npx vite build >/dev/null && echo BUILD_OK`.

- [ ] **Step 6: End-to-end (manual, needs Task 3's plugin installed)**
  1. about:debugging → reload the add-on; hard-reload the AppSheet editor tab (Ctrl+Shift+R).
  2. Sidebar → ⚙ → Provider → Coding agent (MCP). Tabs show Build + About; Build shows "Waiting for your coding agent…".
  3. Start a Claude Code session → Build shows "✓ Connected to your coding agent".
  4. Ask Claude Code: "Read my AppSheet app and list its tables and views." → it calls `appsheet_get_app`; answer matches the editor.
  5. Ask: "Stage a changeset that adds an Enum Status column (New, Doing, Done) to <table> — don't build." → Build tab shows the JSON, the banner, the change list.
  6. Ask: "Build it." → Claude Code asks permission for `appsheet_build` → approve → editor changes; results shown in the sidebar and returned to Claude. Don't Save — discard in the editor.
  7. Open a second Claude Code session → its tools say "Another coding-agent session has the AppSheet connection…".
  8. Close the sidebar → tools say "Open the AppSheet Copilot sidebar…".

- [ ] **Step 7: Commit**

```bash
git add -A src tests && git commit -m "feat: Coding agent (MCP) provider — Build-only sidebar connected to the local helper

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Antigravity packaging (plugin repo)

**Files:**
- Create: Antigravity manifest + MCP config at the plugin root (names confirmed in Step 1)
- Modify: `README.md`

- [ ] **Step 1: Confirm the layout** from the current docs (`https://antigravity.google/docs/plugins` — follow the redirect) and one real install. At the time of the spec the layout was: `plugin.json` at the plugin root, `skills/<name>/SKILL.md`, and MCP servers in `mcp_config.json` at the root. Record: manifest filename + required fields, MCP config filename + JSON shape, the variable (if any) for the plugin's install directory, and the install command. If Antigravity has no plugin-root variable, the MCP config must use the absolute path the user's install lands in — document that in the README step.

- [ ] **Step 2: Add the files** using the recorded names. With the layout above (no `.claude-plugin/` conflict — Claude Code only reads `.claude-plugin/`):

```bash
cd /d/Claude/EcoTech/appsheet-architect
cat > plugin.json <<'EOF'
{ "name": "appsheet-architect", "version": "1.0.0", "description": "AppSheet design skill + AppSheet Copilot MCP tools" }
EOF
cat > mcp_config.json <<'EOF'
{ "mcpServers": { "appsheet-copilot": { "command": "node", "args": ["<plugin-root-variable-or-absolute-path>/mcp/server.mjs"] } } }
EOF
```

Replace `<plugin-root-variable-or-absolute-path>` with Step 1's finding before committing.

- [ ] **Step 3: Install in Antigravity**, open the AppSheet sidebar (Provider → Coding agent (MCP)), ask the agent to call `appsheet_get_app`. Expected: same result as Claude Code.

- [ ] **Step 4: README** — add an "Install in Antigravity" section with the recorded install command.

- [ ] **Step 5: Commit**

```bash
git add plugin.json mcp_config.json README.md && git commit -m "feat: Antigravity plugin manifest for the same skill + MCP helper

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Docs, version 1.4.0, release prep (add-on)

**Files:**
- Modify: `README.md`, `DEVELOPMENT.md`, `package.json`, `src/manifest.ts`

- [ ] **Step 1: Version + description**
  - `package.json`: `"version": "1.4.0"`.
  - `src/manifest.ts`: `version: "1.4.0"` and

```ts
    description: "AI assistant for the AppSheet editor: build columns, views and actions with Claude Code, Gemini or your own API key.",
```

    Check length: `node -e "console.log('AI assistant for the AppSheet editor: build columns, views and actions with Claude Code, Gemini or your own API key.'.length)"` → must be ≤ 132.

- [ ] **Step 2: README**
  - Provider table: replace the two "Claude (claude.ai)" rows with one row **Claude (API)** — *API key* — *A key from console.anthropic.com*; add a row **Coding agent (MCP)** — *Claude Code or Antigravity* — *The appsheet-architect plugin + Node.js*.
  - Delete the claude.ai parts of "Using claude.ai or a Gemini Gem" (keep the Gemini Gem parts; rename the heading "Using a Gemini Gem (no API key)").
  - New section **Use with a coding agent (Claude Code / Antigravity)**: install the plugin (commands from the plugin README), Provider → Coding agent (MCP), keep the sidebar open, example requests, and: *"`appsheet_build` asks your permission each time. To keep confirming every build, don't choose 'always allow' for it."*
  - "Safety and privacy": *"Every build is confirmed — by you clicking Build now, or by approving your coding agent's `appsheet_build` request."* and *"In Coding agent mode, the app's structure goes from the sidebar to the helper on your own PC (127.0.0.1) and on to your coding agent."*
  - Troubleshooting: *"Waiting for your coding agent"* → start a session with the plugin installed; check `/mcp` shows appsheet-copilot; only one session at a time holds the connection.
- [ ] **Step 3: DEVELOPMENT.md** — add a "Coding-agent connection" section: port 47813, origin rule, the four frames (`hello` / `call` / `result`), where the helper lives (`t4nk3rchu/appsheet-architect` `mcp/`), and how to test it locally (Task 8 Step 6).
- [ ] **Step 4: Verify** `npx vitest run && npx tsc --noEmit && TARGET=firefox npx vite build >/dev/null && echo BUILD_OK`.
- [ ] **Step 5: Commit**

```bash
git add README.md DEVELOPMENT.md package.json src/manifest.ts && git commit -m "docs: coding-agent (MCP) setup; v1.4.0

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 6: Release — ask the user first.** Pushing both repos and tagging `v1.4.0` publishes a GitHub Release and submits 1.4.0 to AMO. Only after an explicit yes:

```bash
cd /d/Claude/EcoTech/appsheet-architect && git push origin main
cd /d/Claude/EcoTech/appsheet-assistant && git push origin main && git tag v1.4.0 && git push origin v1.4.0
```

Remind the user to update the AMO listing's privacy/safety text by hand (local helper connection; build confirmation via the agent's prompt).
