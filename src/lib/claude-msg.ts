// src/lib/claude-msg.ts — pure helpers for the claude.ai connector. No DOM, no
// browser.* — safe to unit-test and to import from any world.
import type { Table } from "./tables";

/** Pull the outermost {…} JSON object out of a chat reply (fences/prose stripped). */
export function extractChangesetJson(text: string): string | null {
  let raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  const a = raw.indexOf("{");
  const b = raw.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  return raw.slice(a, b + 1);
}

/** Stable short hash of a string (djb2), for change detection. */
export function hashText(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Stable short hash of the schema (names + types), for change detection. */
export function hashSchema(tables: Table[]): string {
  return hashText(tables
    .map((t) => `${t.name}:${t.columns.map((c) => `${c.name}/${c.type}`).join(",")}`)
    .join(";"));
}

export interface ClaudeTurnState {
  sent: string[]; // hashes of the tool instructions (system) already sent in this conversation
  schemaHash: string;
  tabId: number;
}

/** Decide what this turn needs. Each tool has its own instructions (format,
 *  language, house rules), so they're tracked per instruction text: sent the
 *  first time a tool is used in the conversation, and again if they change.
 *  A different tab id means a different conversation — nothing carries over. */
export function decideTurn(
  prev: ClaudeTurnState | null,
  schemaHash: string,
  tabId: number,
  systemHash: string,
): { systemSent: boolean; schemaChanged: boolean; next: ClaudeTurnState } {
  const same = !!prev && prev.tabId === tabId;
  const sent = same ? prev!.sent : [];
  const systemSent = sent.includes(systemHash);
  const schemaChanged = !same || prev!.schemaHash !== schemaHash;
  return { systemSent, schemaChanged, next: { sent: systemSent ? sent : [...sent, systemHash], schemaHash, tabId } };
}

/** Build the chat message to send in SESSION mode (claude.ai or Gemini), for any
 *  tool: the tool's instructions unless already sent in this conversation, the
 *  schema for schema-dependent tools when it changed, then the prompt —
 *  prefixed with `/<skillName> ` when a claude.ai account skill is used. */
export function buildSessionMessage(args: {
  skillName: string; // "" = no slash command
  system: string;
  systemSent: boolean;
  prompt: string;
  schemaText: string;
  needsSchema: boolean;
  schemaChanged: boolean;
}): string {
  const { skillName, system, systemSent, prompt, schemaText, needsSchema, schemaChanged } = args;
  const parts: string[] = [];
  if (!systemSent && system.trim()) parts.push(system);
  if (needsSchema && schemaChanged) parts.push(schemaText);
  parts.push((skillName ? `/${skillName} ` : "") + prompt);
  return parts.join("\n\n");
}
