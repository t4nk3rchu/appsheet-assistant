// src/lib/agent-link.ts — the sidebar end of the coding-agent (MCP) connection.
// handleCall() answers the helper's four tools (pure: everything it touches is
// injected, so it's unit-tested). connectAgentLink() is the WebSocket client that
// keeps the sidebar connected to the local helper while agent mode is on.
import { summarize, type FillResult } from "./changeset";
import type { Table } from "./tables";
import { EMPTY_OBJECTS, type AppObjects } from "./app-objects";
import type { BoxCheck, LastBuild } from "./build-box";

export const AGENT_PORT = 47813;
export type LinkStatus = "connected" | "waiting";

export interface AgentDeps {
  getApp(): Promise<{ appId: string | null; appName: string | null }>;
  getTables(): Promise<Table[]>;
  getAppObjects(): Promise<AppObjects>;
  /** Replace the Build box with `text`, mark it staged, show the Build tab; return its check. */
  stage(text: string, tables: Table[]): BoxCheck;
  /** Build now, as the agent. Throws with the refusal reason. */
  runBuild(): Promise<FillResult[]>;
  lastBuild(): LastBuild | null;
}

const EDITOR_NOT_OPEN = "Open the AppSheet editor as the active Firefox tab, then try again.";
const APP_CHANGED = "The open app changed — call appsheet_get_app again.";
const NOT_SAVED = "Not saved — the user must click Save in the AppSheet editor to keep these changes.";

async function requireApp(appId: unknown, d: AgentDeps): Promise<{ appId: string; appName: string | null }> {
  if (typeof appId !== "string" || !appId) throw new Error("`appId` is required — get it from appsheet_get_app.");
  const app = await d.getApp();
  if (!app.appId) throw new Error(EDITOR_NOT_OPEN);
  if (app.appId !== appId) throw new Error(APP_CHANGED);
  return { appId: app.appId, appName: app.appName };
}

export async function handleCall(tool: string, args: any, d: AgentDeps): Promise<unknown> {
  switch (tool) {
    case "appsheet_get_app": {
      const [app, tables, objects] = await Promise.all([
        d.getApp(),
        d.getTables().catch(() => [] as Table[]),
        d.getAppObjects().catch(() => EMPTY_OBJECTS),
      ]);
      if (!app.appId || !tables.length) throw new Error(EDITOR_NOT_OPEN);
      return { ...app, tables, ...objects };
    }
    case "appsheet_stage_changeset": {
      const app = await requireApp(args?.appId, d);
      if (!Array.isArray(args?.changes)) throw new Error("`changes` must be an array of changeset operations.");
      const tables = await d.getTables();
      const { validation } = d.stage(JSON.stringify({ changes: args.changes }, null, 2), tables);
      const normalized = validation?.normalized ?? [];
      return {
        appName: app.appName,
        changeCount: normalized.length,
        plan: normalized.map(summarize),
        issues: (validation?.issues ?? []).map(({ index, level, msg }) => ({ index, level, msg })),
      };
    }
    case "appsheet_build": {
      await requireApp(args?.appId, d);
      const results = await d.runBuild();
      return {
        results: results.map(({ label, level, detail }) => (detail ? { label, level, detail } : { label, level })),
        saved: false,
        note: NOT_SAVED,
      };
    }
    case "appsheet_get_build_result": {
      const lb = d.lastBuild();
      return lb ? { status: "built", ...lb } : { status: "none" };
    }
    default:
      throw new Error(`Unknown tool: ${tool}`);
  }
}

/** Keep a WebSocket to the local helper open (retry every 3 s). Returns stop(). */
export function connectAgentLink(opts: {
  version: string;
  onStatus: (s: LinkStatus) => void;
  onCall: (tool: string, args: any) => Promise<unknown>;
  url?: string;
}): () => void {
  const url = opts.url ?? `ws://127.0.0.1:${AGENT_PORT}`;
  let ws: WebSocket | null = null;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const open = () => {
    if (stopped) return;
    ws = new WebSocket(url);
    let busy = false;
    ws.onopen = () => {
      ws?.send(JSON.stringify({ type: "hello", addonVersion: opts.version }));
      opts.onStatus("connected");
    };
    ws.onmessage = async (e) => {
      let m: any;
      try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m?.type !== "call") return;
      const reply = (body: object) => ws?.send(JSON.stringify({ type: "result", id: m.id, ...body }));
      if (busy) { reply({ ok: false, error: "The sidebar is busy with another request." }); return; }
      busy = true;
      try { reply({ ok: true, result: await opts.onCall(m.tool, m.args ?? {}) }); }
      catch (err: any) { reply({ ok: false, error: String(err?.message ?? err) }); }
      finally { busy = false; }
    };
    ws.onclose = () => {
      opts.onStatus("waiting");
      if (!stopped) retry = setTimeout(open, 3000);
    };
    ws.onerror = () => { /* onclose follows and schedules the retry */ };
  };

  open();
  return () => { stopped = true; clearTimeout(retry); ws?.close(); };
}
