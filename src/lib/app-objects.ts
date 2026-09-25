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

// Where views live — NOT yet confirmed on the live editor (spike pending); if
// appsheet_get_app returns views: [] for an app that has views, fix this path.
const VIEWS = (t: any) => t?.Presentation?.Views;
const VIEW_TYPE = "ViewType";
const VIEW_TABLE = "Table";

const named = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x.Name === "string" && x.Name) : []);

export function extractAppObjects(app: any): AppObjects {
  const t = app?.appTemplate;
  return {
    views: named(VIEWS(t)).map((v) => ({ name: v.Name, type: v[VIEW_TYPE] ?? undefined, table: v[VIEW_TABLE] ?? undefined })),
    slices: named(t?.AppData?.TableSlices).map((s) => ({ name: s.Name, table: s.SourceTable ?? undefined })),
    actions: named(t?.AppData?.DataActions).map((a) => ({ name: a.Name, table: a.Table ?? undefined, type: a.ActionType ?? undefined })),
    formatRules: named(t?.Presentation?.FormatRules).map((r) => ({ name: r.Name, table: r.TableOrSlice ?? undefined })),
    bots: named(t?.Behavior?.AppBots).map((b) => ({ name: b.Name })),
  };
}
