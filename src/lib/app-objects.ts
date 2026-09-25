// src/lib/app-objects.ts — names of the app's existing views, slices, actions,
// format rules and bots, read from currentApp().appTemplate (always loaded; the
// currentApp().cached* lists stay empty until the user opens those pages). Pure,
// so it's unit-tested; the MAIN-world bridge feeds it currentApp().
export interface AppObjects {
  views: { name: string; type?: string; table?: string }[];
  slices: { name: string; table?: string }[];
  actions: { name: string; table?: string; type?: string }[];
  formatRules: { name: string; table?: string }[];
  bots: { name: string }[];
}

export const EMPTY_OBJECTS: AppObjects = { views: [], slices: [], actions: [], formatRules: [], bots: [] };

// Where views live — confirmed on the live editor 2026-09-25: Presentation.Controls (Name / Action = view type / TableOrFolderName).
const VIEWS = (t: any) => t?.Presentation?.Controls;
const VIEW_TYPE = "Action";
const VIEW_TABLE = "TableOrFolderName";

const userTable = (t: unknown) => !(typeof t === "string" && t.startsWith("_"));

const named = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x.Name === "string" && x.Name) : []);

export function extractAppObjects(app: any): AppObjects {
  const t = app?.appTemplate;
  return {
    views: named(VIEWS(t))
      .filter((v) => userTable(v[VIEW_TABLE]))
      .map((v) => ({ name: v.Name, type: v[VIEW_TYPE] ?? undefined, table: v[VIEW_TABLE] ?? undefined })),
    slices: named(t?.AppData?.TableSlices)
      .filter((s) => userTable(s.SourceTable))
      .map((s) => ({ name: s.Name, table: s.SourceTable ?? undefined })),
    actions: named(t?.AppData?.DataActions)
      .filter((a) => userTable(a.Table))
      .map((a) => ({ name: a.Name, table: a.Table ?? undefined, type: a.ActionType ?? undefined })),
    formatRules: named(t?.Presentation?.FormatRules)
      .filter((r) => userTable(r.TableOrSlice))
      .map((r) => ({ name: r.Name, table: r.TableOrSlice ?? undefined })),
    bots: named(t?.Behavior?.AppBots).map((b) => ({ name: b.Name })),
  };
}
