// src/lib/jargon.ts — canonical AppSheet term names + the i18n key holding
// each one's one-line definition. Shared by the Context "Used as" glossary
// and the Build board's per-row jargon triggers (src/sidebar/kit.tsx).
// The AppSheet name itself stays in English in every language — only the
// definition text is translated (see i18n.ts jargon_* keys).
import type { Dict } from "../sidebar/i18n";

export type JargonKey =
  | "validIf" | "showIf" | "editableIf" | "requireIf" | "securityFilter"
  | "appFormula" | "initialValue" | "slice" | "formatRule" | "virtualColumn" | "bot";

export const JARGON: Record<JargonKey, { name: string; defKey: keyof Dict }> = {
  validIf: { name: "Valid_if", defKey: "jargon_validIf" },
  showIf: { name: "Show_if", defKey: "jargon_showIf" },
  editableIf: { name: "Editable_if", defKey: "jargon_editableIf" },
  requireIf: { name: "Required_if", defKey: "jargon_requireIf" },
  securityFilter: { name: "Security filter", defKey: "jargon_securityFilter" },
  appFormula: { name: "App formula", defKey: "jargon_appFormula" },
  initialValue: { name: "Initial value", defKey: "jargon_initialValue" },
  slice: { name: "Slice", defKey: "jargon_slice" },
  formatRule: { name: "Format rule", defKey: "jargon_formatRule" },
  virtualColumn: { name: "Virtual column", defKey: "jargon_virtualColumn" },
  bot: { name: "Bot", defKey: "jargon_bot" },
};

/** The subset of terms that can be picked in the Expression "Used as" field
 *  (src/sidebar/kit.tsx USED_AS), in that field's own order. */
export const USED_AS_JARGON: JargonKey[] = [
  "appFormula", "initialValue", "validIf", "showIf", "editableIf", "requireIf", "securityFilter",
];
