// src/sidebar/kit.tsx — small shared hooks + presentational pieces used across
// the tool tabs.
import { useState } from "react";
import type { Dict } from "./i18n";
import type { Ctx } from "../lib/prompts";
import type { Table } from "../lib/appsheet";
import { JARGON, USED_AS_JARGON, type JargonKey } from "../lib/jargon";

// AppSheet field slots an expression can fill — where the formula goes.
// These are AppSheet's own technical names, kept untranslated.
export const USED_AS = [
  "App formula", "Initial value", "Valid_if", "Show_if",
  "Editable_if", "Required_if", "Security filter",
];

/** Runs an async text-producing task and tracks busy/error/output for a tab. */
export function useCompletion() {
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function run(task: () => Promise<string>) {
    setBusy(true);
    setErr("");
    setOut("");
    try {
      setOut(await task());
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  }
  return { out, busy, err, run, setOut, setErr };
}

export function CopyBtn({ text, t }: { text: string; t: Dict }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="copybtn"
      aria-label={done ? t.copied : t.copy}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        } catch {
          /* clipboard blocked — ignore */
        }
      }}
    >
      {done ? t.copied : t.copy}
    </button>
  );
}

export function ResultCard({ title, text, t }: { title: string; text: string; t: Dict }) {
  if (!text) return null;
  return (
    <div className="card">
      <div className="card-head">
        <span className="dot" aria-hidden="true" />
        <span className="ttl">{title}</span>
        <CopyBtn text={text} t={t} />
      </div>
      <pre>{text}</pre>
    </div>
  );
}

export function ContextFields({ ctx, set, t, tables }: { ctx: Ctx; set: (c: Ctx) => void; t: Dict; tables: Table[] }) {
  const cols = tables.find((tb) => tb.name === ctx.table)?.columns ?? [];
  return (
    <details className="ctx" open>
      <summary>{t.ctx} · <span className="hint" style={{ display: "inline" }}>{t.ctx_live}</span></summary>
      <div className="ctxgrid">
        <div className="field">
          <label htmlFor="ctx-table">{t.ctx_table}</label>
          <select id="ctx-table" value={ctx.table ?? ""} onChange={(e) => set({ ...ctx, table: e.target.value, column: "" })}>
            <option value="">{t.ctx_pick}</option>
            {tables.map((tb) => <option key={tb.name} value={tb.name}>{tb.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ctx-column">{t.ctx_column}</label>
          <select id="ctx-column" value={ctx.column ?? ""} disabled={!cols.length} onChange={(e) => set({ ...ctx, column: e.target.value })}>
            <option value="">{t.ctx_pick}</option>
            {cols.map((c) => <option key={c.name} value={c.name}>{c.name} · {c.type}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ctx-usedas">{t.ctx_usedAs} <UsedAsHelp t={t} /></label>
          <select id="ctx-usedas" value={ctx.usedAs ?? ""} onChange={(e) => set({ ...ctx, usedAs: e.target.value })}>
            <option value="">{t.ctx_pick}</option>
            {USED_AS.map((u) => <option key={u} value={u}>{u}</option>)}
            <option value="Other">{t.ctx_other}</option>
          </select>
        </div>
      </div>
    </details>
  );
}

/* ---------- jargon help ----------
   Short, translated one-line definitions for AppSheet's own terms (see
   src/lib/jargon.ts), reachable by mouse hover AND keyboard focus, always
   present for assistive tech (aria-describedby; only visually hidden via
   opacity, never `display`/`visibility`, so it's still announced). The
   AppSheet name itself is never translated — only the definition is. */
export function TermHelp({ term, t }: { term: JargonKey; t: Dict }) {
  const info = JARGON[term];
  const tipId = `jargon-${term}`;
  return (
    <span className="term-help">
      <button type="button" className="term-help-btn" aria-describedby={tipId}>
        {info.name} <span aria-hidden="true">ⓘ</span>
      </button>
      <span role="tooltip" id={tipId} className="term-help-tip">{t[info.defKey]}</span>
    </span>
  );
}

/** One glossary trigger next to the "Used as" field, covering every term that
 *  field's options name (App formula, Initial value, Valid_if, Show_if,
 *  Editable_if, Required_if, Security filter) — a single <select>'s <option>s
 *  can't each carry their own hover/focus trigger. */
export function UsedAsHelp({ t }: { t: Dict }) {
  const tipId = "usedas-help-tip";
  return (
    <span className="term-help usedas-help">
      <button type="button" className="term-help-btn" aria-describedby={tipId} aria-label={t.jargon_usedAs_label}>
        <span aria-hidden="true">ⓘ</span>
      </button>
      <span role="tooltip" id={tipId} className="term-help-tip usedas-tip">
        <dl>
          {USED_AS_JARGON.map((k) => (
            <div key={k}><dt>{JARGON[k].name}</dt><dd>{t[JARGON[k].defKey]}</dd></div>
          ))}
        </dl>
      </span>
    </span>
  );
}

/* ---------- message bar ----------
   The one place a panel shows messages: directly under its heading, one board
   row per message, errors first. Each row carries its kind as a word (never
   colour alone); errors are announced immediately, the rest politely. */
export type MsgKind = "error" | "warn" | "ok" | "info";
export interface Msg { kind: MsgKind; text: string; detail?: string }
const MSG_ORDER: MsgKind[] = ["error", "warn", "ok", "info"];

export function MessageBar({ msgs, t }: { msgs: (Msg | null | false | undefined | "")[]; t: Dict }) {
  const list = (msgs.filter(Boolean) as Msg[]).sort((a, b) => MSG_ORDER.indexOf(a.kind) - MSG_ORDER.indexOf(b.kind));
  return (
    <div className="msgbar" aria-live="polite">
      {list.map((m, i) => (
        <div key={i} className={`msg-row is-${m.kind}`} role={m.kind === "error" ? "alert" : undefined}>
          <span className="msg-kind">{t[`msg_${m.kind}`]}</span>
          <span className="msg-text">
            {m.text}
            {m.detail && <span className="msg-detail">{m.detail}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

/** An error (thrown or string) as a translated message-bar row, or null. */
export function errorMsg(err: unknown, t: Dict): Msg | null {
  if (!err) return null;
  const { main, detail } = mapError(err, t);
  return { kind: "error", text: main, detail };
}

/* ---------- shared status element ----------
   One visual pattern for Link / Gemini sign-in / agent connection: a coloured
   dot plus a word that always states the condition (never colour alone). */
export type StatusKind = "ok" | "err" | "pending" | "idle";
export function StatusLine({ text, kind, title }: { text: string; kind: StatusKind; title?: string }) {
  return (
    <span className={`statusline is-${kind}`} title={title}>
      <span className="statusline-dot" aria-hidden="true" />
      {text}
    </span>
  );
}

/* ---------- error mapping ----------
   lib/* throws plain English Error messages (bridge/editor code, not UI-aware).
   Map the ones we know to translated copy; anything else gets a translated
   generic line plus the raw detail (smaller, for support/debugging). */
const KNOWN_ERRORS: Record<string, keyof Dict> = {
  "Open the AppSheet editor as the active Firefox tab, then try again.": "err_editor_not_open",
  "The Build box is empty — stage a changeset first.": "err_build_empty",
  "The Build box doesn't hold valid JSON.": "err_build_invalid_json",
  "The changeset has no applicable changes.": "err_build_no_changes",
  "A build is already running.": "err_build_running",
  "Open the AppSheet editor tab first — it isn't ready.": "build_editorNotReady",
};

export function mapError(raw: unknown, t: Dict): { main: string; detail?: string } {
  const msg = String((raw as any)?.message ?? raw ?? "");
  const key = KNOWN_ERRORS[msg];
  if (key) return { main: t[key] };
  if (/^The changeset has \d+ error/.test(msg)) return { main: t.err_build_errors, detail: msg };
  return { main: t.err_generic, detail: msg };
}
