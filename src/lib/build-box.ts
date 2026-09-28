// src/lib/build-box.ts — the Build tab's "check the JSON box" + "may we build?"
// rules, shared by the Build now button and the coding agent's appsheet_build.
import { validateChangeset, type ValidationResult, type FillResult } from "./changeset";
import type { Table } from "./tables";

export interface BoxCheck { parseErr: boolean; parseErrDetail?: string; validation: ValidationResult | null }

export interface LastBuild { appId: string | null; by: "user" | "agent"; at: number; results: FillResult[] }

/** Parse the box (tolerating ```json fences / surrounding prose) and validate it.
 *  On a parse failure, parseErrDetail carries JSON.parse's own message (why/where
 *  it gave up) for the message bar's detail line — see src/sidebar/tabs.tsx. */
export function checkBox(text: string, tables: Table[]): BoxCheck {
  if (!text.trim()) return { parseErr: false, validation: null };
  let raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
  if (a >= 0 && b > a) raw = raw.slice(a, b + 1);
  let parsed: any;
  try { parsed = JSON.parse(raw); } catch (e: any) {
    return { parseErr: true, parseErrDetail: String(e?.message ?? e), validation: null };
  }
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
