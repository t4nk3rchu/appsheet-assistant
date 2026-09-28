// src/lib/edit-box.ts — pure JSON-editing helpers for the Build box text.
// No build/apply logic lives here (see src/lib/build-box.ts for that): these
// only read or rewrite the {"changes": [...]} the box holds, for the board's
// per-row Remove button and "Retry failed only" (src/sidebar/tabs.tsx).

/** Tolerant read of the raw `changes` array — same tolerance as build-box's
 *  checkBox (fenced code blocks / surrounding prose), independent of schema
 *  validation. Returns null when the box's JSON can't be parsed at all, so
 *  callers can hide row actions that require rewriting it. An empty/blank
 *  box parses to an empty list (nothing to remove, but not an error). */
export function parseRawChanges(text: string): any[] | null {
  if (!text.trim()) return [];
  let raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
  if (a >= 0 && b > a) raw = raw.slice(a, b + 1);
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.changes) ? parsed.changes : [];
  } catch {
    return null;
  }
}

/** Pretty-printed `{"changes": [...]}` box text for a list of change objects. */
export function changesetText(changes: unknown[]): string {
  return JSON.stringify({ changes }, null, 2);
}

/** Box text with the change at `index` (0-based) removed. Returns the
 *  original text unchanged when the box can't be parsed — the Remove button
 *  isn't shown in that case, but this stays safe either way. */
export function removeChangeAt(text: string, index: number): string {
  const changes = parseRawChanges(text);
  if (!changes) return text;
  return changesetText(changes.filter((_, i) => i !== index));
}

/** Box text holding only the given 0-based indices, in the order given —
 *  used by "Retry failed only" to build a changeset of just the failed
 *  rows, then run it through the normal build path. */
export function changesetFromIndices(changes: unknown[], indices: number[]): string {
  return changesetText(indices.map((i) => changes[i]).filter((c) => c !== undefined));
}
