// src/lib/describe-change.ts — a pure, translated, plain-language description
// of one changeset op, for the Build board. Used both for the queued
// (pre-build) rows and — mapped back via validation.normalized[r.index] — for
// the board after a build, so the board always reads the user's own change
// rather than the autofill engine's internal label (see src/sidebar/tabs.tsx).
//
// Never throws: a malformed/partial change (still-being-typed JSON, or an
// unrecognized op) falls back to a best-effort line instead of blowing up the
// board render.
import type { Change } from "./changeset";
import type { Dict } from "../sidebar/i18n";
import type { JargonKey } from "./jargon";

const EXPR_FIELDS = ["appFormula", "initialValue", "suggestedValues", "validIf", "displayName"] as const;
const SWITCH_FIELDS = ["showIf", "editableIf", "requireIf", "resetIf"] as const;
const FIELD_KEYS: Record<(typeof EXPR_FIELDS)[number] | (typeof SWITCH_FIELDS)[number], keyof Dict> = {
  appFormula: "desc_field_appFormula",
  initialValue: "desc_field_initialValue",
  suggestedValues: "desc_field_suggestedValues",
  validIf: "desc_field_validIf",
  displayName: "desc_field_displayName",
  showIf: "desc_field_showIf",
  editableIf: "desc_field_editableIf",
  requireIf: "desc_field_requireIf",
  resetIf: "desc_field_resetIf",
};
// Which of the above field keys are also glossary terms (src/lib/jargon.ts).
// suggestedValues, displayName and resetIf aren't in the round-3 glossary list.
const FIELD_JARGON: Partial<Record<(typeof EXPR_FIELDS)[number] | (typeof SWITCH_FIELDS)[number], JargonKey>> = {
  appFormula: "appFormula",
  initialValue: "initialValue",
  validIf: "validIf",
  showIf: "showIf",
  editableIf: "editableIf",
  requireIf: "requireIf",
};

const fill = (tpl: string, vals: Record<string, string | number>): string =>
  Object.entries(vals).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), tpl);

/** "Set column" bits: (type → Enum, Valid if, …) — empty string when there are none.
 *  Also collects which of the present bits are glossary terms, for the
 *  board's per-row jargon-help triggers (src/sidebar/kit.tsx TermHelp). */
function columnBits(ch: any, t: Dict): { text: string; jargon: JargonKey[] } {
  const parts: string[] = [];
  const jargon: JargonKey[] = [];
  if (ch.type) parts.push(fill(t.desc_field_type_arrow, { value: ch.type }));
  for (const f of [...EXPR_FIELDS, ...SWITCH_FIELDS]) {
    if (ch[f]) {
      parts.push(t[FIELD_KEYS[f]]);
      const j = FIELD_JARGON[f];
      if (j) jargon.push(j);
    }
  }
  return { text: parts.length ? ` (${parts.join(", ")})` : "", jargon };
}

function actionTypeLabel(actionType?: string): string {
  if (!actionType) return "";
  const s = String(actionType).toLowerCase().replaceAll("_", " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

interface Described { change: string; where: string; jargon: JargonKey[] }

function describeOne(ch: any, t: Dict): Described {
  const op = ch?.op;

  if (op === "set_column") {
    const bits = columnBits(ch, t);
    return { change: fill(t.desc_change_column, { column: ch.column ?? "" }) + bits.text, where: ch.table || "—", jargon: bits.jargon };
  }
  if (op === "add_virtual_column") {
    return { change: fill(t.desc_add_vcol, { name: ch.name ?? "", type: ch.type ?? "" }), where: ch.table || "—", jargon: ["virtualColumn"] };
  }
  if (op === "set_table") {
    const bits: string[] = [];
    const jargon: JargonKey[] = [];
    if (ch.dataFilter) { bits.push(t.desc_table_field_security); jargon.push("securityFilter"); }
    if (ch.updateModeExpression) bits.push(t.desc_table_field_updates);
    return { change: t.desc_table_settings + (bits.length ? ` (${bits.join(", ")})` : ""), where: ch.table || "—", jargon };
  }
  if (op === "add_view") {
    return {
      change: fill(t.desc_add_view, { viewType: ch.viewType ?? "", name: ch.name ?? "" }),
      where: ch.table || t.desc_where_ux,
      jargon: [],
    };
  }
  if (op === "set_view") {
    return { change: fill(t.desc_edit_view, { view: ch.view ?? "" }), where: ch.table || t.desc_where_ux, jargon: [] };
  }
  if (op === "add_slice") {
    return { change: fill(t.desc_add_slice, { name: ch.name ?? "" }), where: ch.table || "—", jargon: ["slice"] };
  }
  if (op === "set_slice") {
    return { change: fill(t.desc_edit_slice, { slice: ch.slice ?? "" }), where: ch.table || ch.slice || "—", jargon: ["slice"] };
  }
  if (op === "add_action") {
    return {
      change: fill(t.desc_add_action, { name: ch.name ?? "", actionType: actionTypeLabel(ch.actionType) }),
      where: ch.table || "—",
      jargon: [],
    };
  }
  if (op === "set_action") {
    return { change: fill(t.desc_edit_action, { action: ch.action ?? "" }), where: ch.table || ch.action || "—", jargon: [] };
  }
  if (op === "add_format_rule") {
    return { change: fill(t.desc_add_rule, { name: ch.name ?? "" }), where: ch.table || "—", jargon: ["formatRule"] };
  }
  if (op === "set_format_rule") {
    return { change: fill(t.desc_edit_rule, { rule: ch.rule ?? "" }), where: ch.table || ch.rule || "—", jargon: ["formatRule"] };
  }
  if (op === "add_bot") {
    const scheduled = ch.eventType === "scheduled";
    const event = scheduled
      ? fill(t.desc_bot_event_scheduled, { freq: String(ch.frequency ?? "").toLowerCase() })
      : t.desc_bot_event_data;
    const steps = Array.isArray(ch.steps) ? ch.steps.length : 0;
    return {
      change: fill(t.desc_add_bot, { name: ch.name ?? "", event, steps }),
      where: scheduled ? t.desc_where_automation : ch.table || "—",
      jargon: ["bot"],
    };
  }

  // Unrecognized/malformed op — best-effort line, never "—" if we have any name.
  const name = ch?.name ?? ch?.column ?? ch?.view ?? ch?.slice ?? ch?.action ?? ch?.rule ?? "";
  return { change: `${op ?? "?"} ${name}`.trim(), where: ch?.table || name || "—", jargon: [] };
}

/** Short plain-language, translated sentence for one changeset op — the
 * board's "Change" + "Where" cells, plus which glossary terms (src/lib/jargon.ts)
 * it names, for the board's per-row jargon-help triggers. Pure and defensive:
 * never throws. */
export function describeChange(ch: Change | null | undefined, t: Dict): Described {
  try {
    return describeOne(ch ?? {}, t);
  } catch {
    return { change: String((ch as any)?.op ?? "?"), where: (ch as any)?.table ?? "—", jargon: [] };
  }
}
