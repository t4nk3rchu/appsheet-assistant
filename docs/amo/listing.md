# AMO listing — AppSheet Copilot 1.4.0

## Summary (≤ 250 characters)

An AI assistant beside the AppSheet editor. Describe a column, view, action or bot; review the plan; the add-on builds it in the editor. Nothing is saved until you click Save in AppSheet. Works with Claude Code, Gemini or your own API key.

## Description

AppSheet Copilot is a sidebar for the AppSheet editor in Firefox. Describe the change you want in plain words, English or Vietnamese, and it turns that into a plan you can read before anything happens:

• Review the plan on a board: one row per change (what changes, where, status), checked against your live app. Remove or edit rows you don't want.
• Build now: the add-on fills in the AppSheet editor for you, step by step. Each row shows Done, Warning or Failed with the reason, and failed rows can be retried on their own.
• Nothing is saved automatically. Your app only changes when you click Save in AppSheet, and you can discard everything there instead.

What it can build: columns (type, App formula, Valid If, Show / Editable / Require, Enum and Ref settings), virtual columns, table security filters, all 11 view types including dashboards and charts, slices, actions, format rules, and bots (data-change or scheduled, with email, notification, webhook or data-action steps). It edits app structure only, never your data, and keeps a local backup of the app definition before every build.

Also in the sidebar:
• Expression: write, explain or fix AppSheet expressions, using your app's real table and column names.
• Types: suggest column types and apply them in the editor.
• Ask: questions about AppSheet (syntax, slices, security filters, automation…).
• Short definitions for AppSheet terms such as Valid_if, Show_if and Security filter.

Choose your AI:
• Coding agent (MCP): use Claude Code or Antigravity on your own subscription. Install the appsheet-architect plugin; the agent reads your app, stages changes on the board, and can run Build now after asking your permission.
• Gemini with your Google account, through a Gem.
• Your own API key for Google Gemini, DeepSeek or Claude (Anthropic). Local OpenAI-compatible servers (Ollama, LM Studio) work too.

English and Vietnamese interface, light and dark themes, full keyboard support. Firefox 142 or newer.

Independent, open-source project (MIT), not affiliated with Google or AppSheet. Originally a port of "Assistant for AppSheet" by Hoadata.
Source and setup guide: https://github.com/t4nk3rchu/appsheet-assistant

## Release notes — 1.4.1

• Fixed: on the plan board, the edit and remove buttons no longer overlap the status; change descriptions wrap to two lines so they're readable.
• Removed a duplicate safety note under the board.

## Release notes — 1.4.0

• New: Coding agent (MCP) mode — connect Claude Code or Antigravity through the appsheet-architect plugin. The agent can read your app, stage a plan and build it (it asks first); the sidebar shows the plan for review.
• Changed: Claude now works with an Anthropic API key or through Claude Code. The claude.ai sign-in mode was removed.
• Redesigned sidebar: the plan is a board of changes with clear statuses, a pinned Build button, and one message area for errors and status.
• Changes are described in plain language; remove or edit a planned change; retry only the changes that failed.
• Formula, Explain and Fix are now one Expression tab. Recent requests are remembered. Ctrl+Enter generates.
• Clearer, translated error messages; short help for AppSheet terms.
• Accessibility: visible keyboard focus, labelled controls, better dark-mode contrast.
• The Options page now points to the sidebar, where all settings live.

## Notes to reviewer / data disclosure

What leaves the browser, and only when the user uses an AI feature:
• The user's request and the open app's structure: table and column names, column types, formulas and expressions, Enum/EnumList value lists (for some columns these values are taken from the app's own data), and in coding-agent mode the names of existing views, slices, actions, format rules and bots.
• Destination is the provider the user chose: generativelanguage.googleapis.com (Gemini API), api.deepseek.com, api.anthropic.com, a local server the user configures; or the user's own Gemini chat on gemini.google.com (Gem mode); or, in coding-agent mode, a helper program on the user's own computer (WebSocket on 127.0.0.1:47813, which accepts only this add-on's pages) that passes it to the user's coding agent.
• API keys are stored only in the browser's extension storage. The add-on has no server of its own and collects no analytics or usage data.

Permissions:
• www.appsheet.com — read the open app's structure and fill in the editor when the user clicks Build now.
• generativelanguage.googleapis.com, api.deepseek.com, api.anthropic.com — the AI providers, used only when selected.
• gemini.google.com — Gem mode (types the request into the user's own Gemini tab).
• storage — settings, API keys, recent requests and local backups.
Removed in 1.4.0: claude.ai.

Extension-page CSP is set to `script-src 'self';` (without `upgrade-insecure-requests`) so the sidebar's `ws://127.0.0.1` connection to the local helper isn't rewritten to `wss://`.

Source code is uploaded with each version; build steps: `npm install`, then `npm run build:firefox` (output in `dist/`). See DEVELOPMENT.md.
