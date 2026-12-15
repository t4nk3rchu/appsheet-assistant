// src/lib/claude-msg.ts — pure helpers for the Gemini session connector. No
// DOM, no browser.* — safe to unit-test and to import from any world.
import type { Table } from "./tables";

export const GEMINI_WEB_WORKSPACE_GUARD =
  "Do not invoke Google Workspace, Gmail, Drive, Docs, or external extensions/tools. Answer directly using only the prompt and schema provided.";

function scanBalancedObjects(text: string): string[] {
  const out: string[] = [];
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (start < 0) {
      if (ch === "{") {
        start = i;
        depth = 1;
        inString = false;
        escaped = false;
      }
      continue;
    }
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        out.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return out;
}

function pickJsonObject(candidates: string[]): { changeset?: string; validObj?: string } {
  let validObj: string | undefined;
  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (Array.isArray((parsed as { changes?: unknown }).changes)) return { changeset: cand, validObj: cand };
        validObj ??= cand;
      }
    } catch {
      // ignore non-JSON braced text
    }
  }
  return { validObj };
}

/** Pull the best changeset `{…}` JSON object out of a chat reply (fences/prose stripped). */
export function extractChangesetJson(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 1. Prefer fenced code blocks first (e.g. ```json ... ```).
  let firstFenceObj: string | undefined;
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  for (const m of trimmed.matchAll(fenceRe)) {
    const inner = m[1].trim();
    const res = pickJsonObject(scanBalancedObjects(inner));
    if (res.changeset) return res.changeset;
    firstFenceObj ??= res.validObj;
  }

  // 2. Scan balanced `{...}` objects across the full reply (handles `{braces}` in prose).
  const balanced = scanBalancedObjects(trimmed);
  const fullRes = pickJsonObject(balanced);
  if (fullRes.changeset) return fullRes.changeset;
  if (firstFenceObj) return firstFenceObj;
  if (fullRes.validObj) return fullRes.validObj;
  if (balanced.length) return balanced[0];

  // 3. Fallback for malformed/unclosed JSON so the user can still inspect/fix it.
  const raw = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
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
  sessionKey: string;
}

/** Decide what this turn needs. Each tool has its own instructions (format,
 *  language, house rules), so they're tracked per instruction text: sent the
 *  first time a tool is used in the conversation, and again if they change.
 *  A different session key means a different conversation — nothing carries over. */
export function decideTurn(
  prev: ClaudeTurnState | null,
  schemaHash: string,
  sessionKey: string,
  systemHash: string,
): { systemSent: boolean; schemaChanged: boolean; next: ClaudeTurnState } {
  const same = !!prev && prev.sessionKey === sessionKey;
  const sent = same ? prev!.sent : [];
  const systemSent = sent.includes(systemHash);
  const schemaChanged = !same || prev!.schemaHash !== schemaHash;
  return { systemSent, schemaChanged, next: { sent: systemSent ? sent : [...sent, systemHash], schemaHash, sessionKey } };
}

/** Build the chat message to send in SESSION mode (Gemini), for any tool: the
 *  tool's instructions unless already sent in this conversation, the schema
 *  for schema-dependent tools when it changed, then the prompt. */
export function buildSessionMessage(args: {
  system: string;
  systemSent: boolean;
  prompt: string;
  schemaText: string;
  needsSchema: boolean;
  schemaChanged: boolean;
  workspaceGuard?: boolean;
}): string {
  const { system, systemSent, prompt, schemaText, needsSchema, schemaChanged, workspaceGuard } = args;
  const parts: string[] = [];
  if (!systemSent) {
    const sysParts: string[] = [];
    if (system.trim()) sysParts.push(system);
    if (workspaceGuard) sysParts.push(GEMINI_WEB_WORKSPACE_GUARD);
    if (sysParts.length) parts.push(sysParts.join("\n\n"));
  }
  if (needsSchema && schemaChanged) parts.push(schemaText);
  parts.push(prompt);
  return parts.join("\n\n");
}
