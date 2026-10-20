# AppSheet Copilot

A Firefox add-on that puts an AI assistant next to the **AppSheet editor**. Describe
what you want — a column, a view, an action, a bot — and it proposes the changes,
shows you the list, and clicks through the editor to build them for you. Nothing is
saved until you press **Save** in AppSheet yourself.

It can also write, explain and fix AppSheet expressions, suggest column types, and
answer AppSheet questions.

> Originally a port of *Assistant for AppSheet* by Hoadata —
> https://www.hocappsheet.online. This is an independent, from-scratch rebuild,
> licensed under the MIT License (see [`LICENSE`](./LICENSE)).

## Install

Download **`appsheet-copilot-<version>.xpi`** from the
[latest release](https://github.com/t4nk3rchu/appsheet-assistant/releases/latest) and open
it in Firefox (click the file, or drag it onto a Firefox window), then click **Add**.
Requires Firefox 142 or newer. The file is signed by Mozilla, so it stays installed and
Firefox checks this repository for updates on its own.

Already installed it from addons.mozilla.org? Open the new `.xpi` the same way; it replaces
the old copy and keeps your settings.

Open the assistant with the **toolbar icon** or **Alt+A**. It opens as a sidebar.

## Quick start

1. Open your app in the AppSheet editor (`appsheet.com`).
2. Open the sidebar (toolbar icon or **Alt+A**).
3. Click **⚙** and pick an AI provider — see [Choose an AI provider](#choose-an-ai-provider).
4. On the **Build** tab, describe what you want, e.g.
   *"Add a Status column (Enum: New, Doing, Done) to Tasks and a view grouped by Status."*
5. Click **Generate**. The AI's changes appear as editable JSON with a plain-language
   list underneath. Problems (e.g. a table name that doesn't exist) are flagged.
6. Click **Build now**. The add-on fills in the editor for you, step by step. Don't
   click around the editor while it works.
7. Review the result in AppSheet, then click **Save** in the editor to keep it — or
   discard the changes there.

## Choose an AI provider

Click **⚙** in the sidebar header, then pick a **Provider**.

| Provider | Sign-in option | What you need |
|---|---|---|
| **Claude (API)** | API key | A key from [console.anthropic.com](https://console.anthropic.com). |
| **Coding agent (MCP)** | — | Claude Code or Antigravity, with the appsheet-architect plugin. |
| **Google Gemini** | Sign in (gemini.google.com Gem) | A Google account and a Gem you create. No API key. |
| | API key (Generative Language) | A key from [Google AI Studio](https://aistudio.google.com/app/apikey). |
| **DeepSeek** | API key | A key from the [DeepSeek platform](https://platform.deepseek.com/). |

API keys are stored only in your browser. **Base URL** is optional; point DeepSeek at
a local OpenAI-compatible server to use your own model, e.g. Ollama
`http://localhost:11434/v1` or LM Studio `http://localhost:1234/v1`.

### Using a Gemini Gem (no API key)

In this mode the add-on types your request into your own logged-in Gemini tab and
reads the answer back, so it uses your existing subscription.

**One-time setup**

Choose *Sign in (gemini.google.com Gem)* and click **Open gemini.google.com** to check
you're signed in. **Gem URL** is optional: leave it empty to use plain Gemini, or paste
a Gem's link (`https://gemini.google.com/gem/…`) to work inside that Gem.

The add-on sends the tool's instructions the first time you use it in a conversation,
so the Gem needs no special setup.

**Link each app once**

A **Link** button appears in the sidebar header. With an AppSheet app open, click it:
the add-on starts a conversation for that app and sends it the app's structure.
The app's name then shows under the header with a **✓**. The tools stay locked
until the app is linked.

Each app keeps its own conversation. Switch to another app's editor tab and the
add-on follows automatically; press **Link** again only for an app you haven't linked
yet (or after restarting Firefox).

**While you work**

- Keep the Gemini tab open, and don't type in it while the add-on is waiting for an
  answer. The add-on reuses an open tab rather than opening new ones.
- These conversations appear in your Gemini history like any other chat.

## Use with a coding agent (Claude Code / Antigravity)

The **Coding agent (MCP)** provider lets Claude Code or Antigravity read your open
app and build changes directly, through a small local helper — no API key, no
tab-driving. In this mode the sidebar shows only **Build** and **About**: formulas,
explanations, fixes and questions happen in the agent's chat.

**Setup**

1. Install the [appsheet-architect](https://github.com/t4nk3rchu/appsheet-architect)
   plugin in your coding agent (requires Node.js 18+):

   ```
   /plugin marketplace add t4nk3rchu/appsheet-architect
   /plugin install appsheet-architect@appsheet-architect
   ```

   For Antigravity, see the plugin's README ("Install in Antigravity").

2. In the sidebar, click **⚙** and set **Provider** to **Coding agent (MCP)**.
3. Keep the sidebar open on the app you want to work on, and start (or keep open) a
   Claude Code session with the plugin loaded.

**Use it**

Ask your coding agent things like:

- *"Look at my open AppSheet app and suggest a Status column for Tasks."*
- *"Add a Status column (Enum: New, Doing, Done) to Tasks, a view grouped by Status,
  and build it."*

The agent reads the app through `appsheet_get_app`, stages changes into the Build tab
with `appsheet_stage_changeset`, and can run them with `appsheet_build` — the same
Build now step as generating from the sidebar. `appsheet_build` asks your permission
each time. To keep confirming every build, don't choose "always allow" for it.

## The tools

| Tab | What it does |
|---|---|
| **Build** | Describe a change → review → **Build now** applies it in the editor. |
| **Formula** | Describe what an expression should do (or paste one to improve) → get the expression. |
| **Explain** | Paste an expression → plain-language explanation. |
| **Fix** | Paste a broken expression and its error → corrected expression. |
| **Ask AI** | Chat about AppSheet: syntax, slices, security filters, automation… |
| **Types** | List column names → suggested types → **Apply to editor** sets them in the column grid. |

Formula, Explain and Fix have an optional **Context** section: pick the table and
column you're working on (read live from the editor) so the AI uses real names.

**Settings** (⚙) also has:

- **Build App conventions** — house rules the AI follows on every Build, e.g.
  *"Always add a confirmation to delete actions."*
- **Skills** — upload `.md` / `.skill` files or a `.zip` package; the AI applies the
  ones that match your request.
- **VI / EN** (header) — interface and answer language. **☾ / ☀** — dark mode.

## What Build can change

Supported changes:

- **Columns** — type, App formula, Valid If, Show/Editable/Require/Reset, Enum/EnumList
  (incl. base type Ref) and type-specific properties; add virtual columns.
- **Table settings** — security filter, allowed updates.
- **Views** — all 11 view types, including dashboards, charts, table column show/hide,
  sort and group.
- **Slices** — row filter condition.
- **Actions** — all action types, including grouped actions, set-column-value and
  navigation.
- **Format rules.**
- **Bots / Automation** — data-change or scheduled events, with email, notification,
  webhook or data-action steps.

Running the same request twice doesn't create duplicates: views, actions, slices and
format rules with the same name are updated in place; existing virtual columns and
bots are skipped.

The JSON format is documented in [`instruction.md`](./instruction.md) if you want to
write or edit changes by hand in the Build tab.

## Safety and privacy

- **Nothing is saved automatically.** Changes stay unsaved in the editor until you
  press **Save** in AppSheet.
- **Structure only.** It edits app configuration, never your rows or data.
- **Backup first.** Before building, a copy of the app's configuration is kept in
  your browser's local storage (last 5).
- **Every build is confirmed** — by you clicking **Build now**, or by approving your
  coding agent's `appsheet_build` request.
- **What leaves your browser:** only when you use an AI tool, your request plus the
  open app's structure (table and column names, types, formulas) go to the provider
  you chose — or into your own Gemini chat in sign-in mode. In Coding agent mode, the
  app's structure goes from the sidebar to the helper on your own PC (127.0.0.1) and
  on to your coding agent.

## Troubleshooting

- **"Open the AppSheet editor tab first"** — make the AppSheet editor the active tab
  and wait for it to finish loading. After installing or updating the add-on, reload
  the AppSheet tab once.
- **Status says "Not signed in" / the Gemini tab doesn't respond** — reload that tab
  (tabs opened before the add-on was installed or updated can't be reached), make sure
  you're logged in, then click **Refresh**.
- **"Add your API key in Settings first"** — enter your key in **⚙**.
- **"Press Link in the header…"** — you're in Gemini sign-in mode and this app isn't
  linked yet; click **Link**.
- **"Couldn't open your Gem"** — Gems need a signed-in Google account. Sign in to
  Google in the same Firefox window the add-on runs in (not just another browser or
  profile), with an account that can open the Gem, then press **Link** again.
- **"Couldn't read the AI's JSON"** — click **Generate** again, or fix the JSON in the
  box by hand; the change list updates as you type.
- **"Waiting for your coding agent"** — start a Claude Code session with the
  appsheet-architect plugin installed (the desktop app's `/mcp` list may not show
  plugin servers — if Claude can call `appsheet_get_app`, it's loaded). Each session
  starts its own helper; the first one binds the port and relays for the rest, so
  any open session can reach the tools — you don't need to reopen a specific one.
- **"Port 47813 is held by another program or an older AppSheet helper"** — exactly
  that: after updating the plugin, close all your Claude Code sessions so no old
  helper keeps holding the port, then start a new one.

## Building from source

See [`DEVELOPMENT.md`](./DEVELOPMENT.md).

## License

MIT — see [`LICENSE`](./LICENSE).
