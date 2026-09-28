# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary: **public AppSheet builders who install the add-on from addons.mozilla.org** —
people building or maintaining Google AppSheet apps in Firefox, from experienced
builders to people still learning AppSheet's own concepts (Valid_if, Show_if,
slices, security filters, bots). They work with the AppSheet editor open in the same
window and the add-on as a sidebar beside it. Vietnamese and English speakers (the UI
is bilingual; Vietnamese is the default language). The original authoring team
(Gimasys) is one of many users, not the design target.

Job: turn "I want this column / view / action / bot" into correctly configured
AppSheet structure without clicking through the editor by hand — and understand,
write or fix AppSheet expressions along the way.

## Product Purpose

AppSheet Copilot is a Firefox add-on that sits next to the AppSheet editor. A user
describes a change; an AI proposes it as a validated changeset; the user reviews the
plain-language plan; the add-on drives the editor to apply it; the user saves in
AppSheet. It also writes, explains and fixes expressions, suggests column types, and
answers AppSheet questions.

Success: the user gets the structural change they meant, applied correctly, with
full confidence that nothing in their app changed without their review — and faster
than doing it by hand.

## Positioning

It applies **structural** changes (columns, views, actions, slices, format rules,
bots) that the AppSheet API cannot, by operating the real editor — and it never
saves on the user's behalf. It works with the user's choice of AI: Gemini, DeepSeek
or Claude by API key, a Gemini Gem through the user's own Google session, or a coding
agent (Claude Code, Antigravity) connected over a local MCP helper.

## Operating Context

- Firefox sidebar (~300–480 px wide, full height) beside the AppSheet editor tab;
  opened from the toolbar icon or Alt+A. An options page exists in Firefox's add-on
  settings.
- Build loop: request → generate changeset → review change list (validated against
  the live app) → Build now → the editor fills in step by step → user clicks Save in
  AppSheet (or discards there).
- Coding-agent mode: the agent reads the app, stages a changeset into the Build tab
  and can run Build now after the agent's own permission prompt; the sidebar then
  shows only Build and About.
- Gemini Gem mode: each AppSheet app is linked once to its own Gem conversation
  (Link button).

## Capabilities and Constraints

- Firefox only (142+); Chrome is not a target.
- Edits app **structure only**, never row data. A backup of the app definition is
  kept locally before every build.
- Nothing auto-saves; the user's Save in AppSheet is the final step, always.
- Two languages (EN / VI) for all UI copy; AppSheet's own English field names stay
  untranslated.
- Light and dark themes.
- AI output quality varies by provider; the UI must handle unparseable or invalid
  changesets and failed builds gracefully.

## Brand Commitments

- Name: **AppSheet Copilot** (the add-on name must not contain "Firefox" or
  "Mozilla" — AMO rule). Icon: magic wand and sparkles on an AppSheet-green rounded
  square (`public/icons/`).
- Independent project, not affiliated with Google/AppSheet; originally a port of
  "Assistant for AppSheet" by Hoadata; MIT licensed. These attributions stay.

## Evidence on Hand

- Public AMO listing (`appsheet-copilot`), GitHub repo `t4nk3rchu/appsheet-assistant`.
- No testimonials, case studies, usage metrics or reviews exist yet — do not invent
  any.

## Product Principles

1. **Nothing changes without you.** When speed and safety conflict, safety wins:
   every checkpoint (review the plan, Build now, Save in AppSheet) stays, and the UI
   always makes clear what has and hasn't been applied or saved.
2. **Show the plan in plain language.** The user reviews what will happen, not raw
   JSON — JSON stays available for those who want it.
3. **Speak AppSheet.** Use AppSheet's own names and the live app's real tables and
   columns; never make the user retype what the editor already knows.
4. **Useful to a newcomer, fast for an expert.** Public users range from first-time
   to daily builders; explain without slowing the experienced.
5. **Bilingual by default.** Every message — including errors — works in Vietnamese
   and English.

## Accessibility & Inclusion

Target: **WCAG 2.2 AA** — full keyboard operation with visible focus, accessible
names for every control (including icon buttons), labels programmatically tied to
fields, status never conveyed by colour alone, AA contrast in both themes.
