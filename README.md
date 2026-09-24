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

Install from **[addons.mozilla.org](https://addons.mozilla.org/en-US/firefox/addon/appsheet-copilot/)**.
Requires Firefox 142 or newer. Updates install automatically.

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
| **Claude (claude.ai)** | Sign in (claude.ai session) | A claude.ai account. No API key. |
| | API key (Anthropic) | An API key from [console.anthropic.com](https://console.anthropic.com). |
| **Google Gemini** | Sign in (gemini.google.com Gem) | A Google account and a Gem you create. No API key. |
| | API key (Generative Language) | A key from [Google AI Studio](https://aistudio.google.com/app/apikey). |
| **DeepSeek** | API key | A key from the [DeepSeek platform](https://platform.deepseek.com/). |

API keys are stored only in your browser. **Base URL** is optional; point DeepSeek at
a local OpenAI-compatible server to use your own model, e.g. Ollama
`http://localhost:11434/v1` or LM Studio `http://localhost:1234/v1`.

### Using claude.ai or a Gemini Gem (no API key)

In these modes the add-on types your request into your own logged-in claude.ai or
Gemini tab and reads the answer back, so it uses your existing subscription.

**One-time setup**

- **Claude:** choose *Sign in (claude.ai session)*, click **Sign in to claude.ai**, log
  in, then click **Refresh** until it shows **✓ Signed in**.
  If you've installed the [AppSheet Architect skill](https://github.com/t4nk3rchu/appsheet-architect)
  on claude.ai, tick *"I have the AppSheet Architect skill installed"* and enter its
  name — requests then use the skill instead of re-sending the instructions.
- **Gemini:** create a Gem at [gemini.google.com](https://gemini.google.com) and paste
  the contents of [`instruction.md`](./instruction.md) into its instructions (the add-on
  doesn't send them, so the Gem must know the format). Then choose
  *Sign in (gemini.google.com Gem)*, paste the Gem's link (`https://gemini.google.com/gem/…`)
  into **Gem URL**, and click **Open gemini.google.com** to check you're signed in.

**Link each app once**

A **Link** button appears in the sidebar header. With an AppSheet app open, click it:
the add-on starts a conversation for that app and sends it the app's structure.
The app's name then shows under the header with a **✓**. The tools stay locked
until the app is linked.

Each app keeps its own conversation. Switch to another app's editor tab and the
add-on follows automatically; press **Link** again only for an app you haven't linked
yet (or after restarting Firefox).

**While you work**

- Keep the claude.ai / Gemini tab open, and don't type in it while the add-on is
  waiting for an answer. The add-on reuses an open tab rather than opening new ones.
- These conversations appear in your claude.ai / Gemini history like any other chat.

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
- **What leaves your browser:** only when you use an AI tool, your request plus the
  open app's structure (table and column names, types, formulas) go to the provider
  you chose — or into your own claude.ai / Gemini chat in sign-in mode.

## Troubleshooting

- **"Open the AppSheet editor tab first"** — make the AppSheet editor the active tab
  and wait for it to finish loading. After installing or updating the add-on, reload
  the AppSheet tab once.
- **Status says "Not signed in" / the claude.ai or Gemini tab doesn't respond** —
  reload that tab (tabs opened before the add-on was installed or updated can't be
  reached), make sure you're logged in, then click **Refresh**.
- **Buttons are greyed out with "Add your API key in Settings first"** — in API-key
  mode, enter your key in **⚙**. In claude.ai / Gemini sign-in mode it means this app
  isn't linked yet: click **Link** in the header.
- **"Couldn't read the AI's JSON"** — click **Generate** again, or fix the JSON in the
  box by hand; the change list updates as you type.

## Building from source

See [`DEVELOPMENT.md`](./DEVELOPMENT.md).

## License

MIT — see [`LICENSE`](./LICENSE).
