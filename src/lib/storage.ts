import browser from "webextension-polyfill";
import type { Backup } from "./backup";
import type { Skill } from "./skills";

export interface Settings {
  provider: "gemini" | "deepseek" | "claude" | "agent";
  apiKeys: Record<string, string>;
  baseUrls: Record<string, string>;
  darkMode: boolean;
  lang: "vi" | "en";
  // Persistent app conventions / guidance the AI reads before every Build App
  // generation (naming rules, preferred patterns, house style, …).
  buildInstructions: string;
  // Gemini auth mode: "session" drives the logged-in gemini.google.com tab inside
  // a Gem (geminiGemUrl); "api" uses the Generative Language API with apiKeys.gemini.
  geminiAuthMode: "session" | "api";
  // The Gem to drive in session mode (share link or /gem/<id> URL). The Gem holds
  // the AppSheet instructions, so nothing is injected — each app gets its own
  // conversation under this Gem.
  geminiGemUrl: string;
}

const DEFAULTS: Settings = { provider: "gemini", apiKeys: {}, baseUrls: {}, darkMode: false, lang: "vi", buildInstructions: "", geminiAuthMode: "api", geminiGemUrl: "" };
const S_KEY = "settings";
const B_KEY = "backups";
const SK_KEY = "skills";
const RP_KEY = "recentPrompts";
const RECENT_PROMPTS_MAX = 5;

export async function getSettings(): Promise<Settings> {
  const got = (await browser.storage.local.get(S_KEY)) as any;
  // Removed in 1.4.0 (claude.ai session mode) — ignore leftovers from older versions.
  const { claudeAuthMode, claudeSkillSource, claudeSkillName, ...stored } = got[S_KEY] ?? {};
  return { ...DEFAULTS, ...stored };
}
export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const next = { ...(await getSettings()), ...patch };
  await browser.storage.local.set({ [S_KEY]: next });
}
export async function listBackups(): Promise<Backup[]> {
  const got = (await browser.storage.local.get(B_KEY)) as any;
  return got[B_KEY] ?? [];
}
export async function saveBackup(b: Backup): Promise<void> {
  const all = await listBackups();
  // ponytail: cap at 5. Each backup is a full appTemplate (~MB); this read-all +
  // write-all runs off the Apply critical path (see applyChangeset), and 5 keeps
  // the background write small. Bump if more history is needed.
  await browser.storage.local.set({ [B_KEY]: [b, ...all].slice(0, 5) });
}
export async function getSkills(): Promise<Skill[]> {
  const got = (await browser.storage.local.get(SK_KEY)) as any;
  return got[SK_KEY] ?? [];
}
export async function saveSkills(skills: Skill[]): Promise<void> {
  await browser.storage.local.set({ [SK_KEY]: skills });
}

/** Last few Build App prompts (most recent first), shown as reusable chips. */
export async function getRecentPrompts(): Promise<string[]> {
  const got = (await browser.storage.local.get(RP_KEY)) as any;
  return got[RP_KEY] ?? [];
}
export async function addRecentPrompt(text: string): Promise<string[]> {
  const trimmed = text.trim();
  const cur = await getRecentPrompts();
  const next = trimmed ? [trimmed, ...cur.filter((p) => p !== trimmed)].slice(0, RECENT_PROMPTS_MAX) : cur;
  await browser.storage.local.set({ [RP_KEY]: next });
  return next;
}
