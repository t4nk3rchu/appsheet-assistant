import browser from "webextension-polyfill";
import type { Backup } from "./backup";
import type { ChatTurn } from "./prompts";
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
  // Gemini auth mode: "session" uses the browser's logged-in gemini.google.com
  // session (BG3 HTTP streaming with tab fallback); "api" uses apiKeys.gemini.
  geminiAuthMode: "session" | "api";
  // Preferred Gemini Web model id (or "auto-best") synced from otAQ7b.
  geminiWebModel: string;
  // Thinking effort for Gemini Web ("auto" | "low" | "medium" | "high" | "max").
  geminiWebEffort: "auto" | "low" | "medium" | "high" | "max";
  // Transport for Gemini Web session mode ("auto" = HTTP + tab fallback).
  geminiSessionTransport: "auto" | "http" | "tab";
}

const DEFAULTS: Settings = {
  provider: "gemini",
  apiKeys: {},
  baseUrls: {},
  darkMode: false,
  lang: "vi",
  buildInstructions: "",
  geminiAuthMode: "api",
  geminiWebModel: "auto-best",
  geminiWebEffort: "auto",
  geminiSessionTransport: "auto",
};
const S_KEY = "settings";
const B_KEY = "backups";
const SK_KEY = "skills";
const RP_KEY = "recentPrompts";
const CHAT_KEY = "chatHistory";
const RECENT_PROMPTS_MAX = 5;
const CHAT_MSGS_MAX = 50;
const CHAT_APPS_MAX = 20;

export async function getSettings(): Promise<Settings> {
  const got = (await browser.storage.local.get(S_KEY)) as any;
  // Removed in 1.4.0 (claude.ai session mode) and 1.5 (geminiGemUrl) — ignore leftovers.
  const { claudeAuthMode, claudeSkillSource, claudeSkillName, geminiGemUrl, ...stored } = got[S_KEY] ?? {};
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

/** Per-app Ask AI chat history stored in local storage (capped per app and total apps). */
export async function getChatHistory(appKey: string): Promise<ChatTurn[]> {
  const got = (await browser.storage.local.get(CHAT_KEY)) as any;
  const map = got[CHAT_KEY];
  return map && Array.isArray(map[appKey]) ? map[appKey] : [];
}

export async function saveChatHistory(appKey: string, msgs: ChatTurn[]): Promise<void> {
  const got = (await browser.storage.local.get(CHAT_KEY)) as any;
  const prev = (got[CHAT_KEY] && typeof got[CHAT_KEY] === "object" ? got[CHAT_KEY] : {}) as Record<string, ChatTurn[]>;
  const { [appKey]: _old, ...rest } = prev;
  const trimmed = msgs.slice(-CHAT_MSGS_MAX);
  const entries = [...Object.entries(rest), [appKey, trimmed]].slice(-CHAT_APPS_MAX);
  await browser.storage.local.set({ [CHAT_KEY]: Object.fromEntries(entries) });
}

export async function clearChatHistory(appKey: string): Promise<void> {
  const got = (await browser.storage.local.get(CHAT_KEY)) as any;
  const prev = got[CHAT_KEY];
  if (!prev || typeof prev !== "object" || !(appKey in prev)) return;
  const { [appKey]: _removed, ...rest } = prev as Record<string, ChatTurn[]>;
  await browser.storage.local.set({ [CHAT_KEY]: rest });
}
