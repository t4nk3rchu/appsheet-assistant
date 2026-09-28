// src/sidebar/tabs.tsx — the five tool panels. Each builds a prompt and runs
// it through the shared completion flow; only Build (the board) touches the
// live app (and only via an explicit Build now, after backing up the schema).
import { useState, useRef, useEffect } from "react";
import type { Dict } from "./i18n";
import { useCompletion, ResultCard, ContextFields, MessageBar, errorMsg, mapError, TermHelp, type Msg } from "./kit";
import { Markdown } from "./Markdown";
import { runGen } from "../lib/claude-gen";
import { getTables, applyTypes, type Table } from "../lib/appsheet";
import { type FillResult, type Issue } from "../lib/changeset";
import { describeChange } from "../lib/describe-change";
import type { JargonKey } from "../lib/jargon";
import { checkBox, buildRefusal, type LastBuild } from "../lib/build-box";
import { parseRawChanges, removeChangeAt, changesetFromIndices } from "../lib/edit-box";
import { getRecentPrompts, addRecentPrompt } from "../lib/storage";
import {
  changesetPrompt, formulaPrompt, explainPrompt, fixPrompt, typesPrompt, askPrompt,
  type Ctx, type Lang, type ChatTurn,
} from "../lib/prompts";
import type { Skill } from "../lib/skills";

interface TabProps {
  t: Dict;
  lang: Lang;
  hasKey: boolean;
  tables: Table[];
  instructions?: string; // user's persistent Build App conventions
  skills?: Skill[]; // user-uploaded skills the AI auto-triggers by description
  provider?: string; // selected provider
  // AskAI — lifted state so history survives tab switches
  chatMsgs?: ChatTurn[];
  setChatMsgs?: (msgs: ChatTurn[]) => void;
  // Build board — lifted state so the Build now button and the coding agent share it
  box?: { text: string; setText: (t: string) => void; tables: Table[]; setTables: (t: Table[]) => void };
  lastBuild?: LastBuild | null;
  building?: boolean;
  onBuild?: () => Promise<void>;
  staged?: boolean;
  clearStaged?: () => void;
  agentMode?: boolean;
  linkStatus?: "connected" | "waiting";
}

const emptyCtx: Ctx = { table: "", column: "", usedAs: "" };

// Fills "{key}" placeholders in a translated template string — same tiny
// helper describe-change.ts uses, kept local here to avoid exporting it
// across a module boundary for one-line templates (aria-labels, chip text).
const fillTpl = (tpl: string, vals: Record<string, string | number>): string =>
  Object.entries(vals).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), tpl);

/* ---------- board helpers ---------- */

// Per-character flip: a full status-text change gives every character a new
// React key, so the CSS mount animation (see .flap-char in ui.css) replays —
// no JS timers. prefers-reduced-motion turns the animation off in CSS. The
// word plate (background/color/radius) lives on .flap-word so the letters
// read as one word; only the individual glyphs flip.
function FlapWord({ text, className = "" }: { text: string; className?: string }) {
  return (
    <span className={`flap-word ${className}`} role="text" aria-label={text}>
      {[...text].map((ch, i) => (
        <span key={`${text}-${i}`} className="flap-char" aria-hidden="true">{ch === " " ? " " : ch}</span>
      ))}
    </span>
  );
}

interface BoardRow {
  key: string; n: number; change: string; where: string; status: string;
  kind: "queued" | "problem" | "ok" | "warn" | "err"; detail?: string; jargon?: JargonKey[];
}

// Mirrors the CSS breakpoint at which .board-col-where hides itself (see
// ui.css) so the NOT SAVED row's colSpan always matches the columns that are
// actually visible, instead of a number baked in ahead of time.
const WHERE_DROP_QUERY = "(max-width: 340px)";

function useWhereDropped(): boolean {
  const [dropped, setDropped] = useState(
    () => typeof window !== "undefined" && window.matchMedia(WHERE_DROP_QUERY).matches
  );
  useEffect(() => {
    const mq = window.matchMedia(WHERE_DROP_QUERY);
    const onChange = () => setDropped(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return dropped;
}

function Board({ t, rows, notSaved, onRemove, onEdit }: {
  t: Dict; rows: BoardRow[]; notSaved: boolean;
  // Row actions — only offered for the pre-build queue (see BuildApp): a
  // built board (after a Build now/again) never gets these.
  onRemove?: (n: number) => void; onEdit?: (n: number) => void;
}) {
  const editable = !!(onRemove || onEdit);
  const whereDropped = useWhereDropped();
  // #, Change, Status always show; Where drops at the narrow breakpoint;
  // Actions only exists while rows are editable (pre-build).
  const visibleCols = (whereDropped ? 3 : 4) + (editable ? 1 : 0);
  if (!rows.length) {
    return (
      <table className="board board-ghost" aria-label={t.tab_build}>
        <thead>
          <tr>
            <th scope="col">{t.board_col_num}</th>
            <th scope="col">{t.board_col_change}</th>
            <th scope="col">{t.board_col_where}</th>
            <th scope="col">{t.board_col_status}</th>
          </tr>
        </thead>
        <tbody>
          {[0, 1, 2].map((i) => (
            <tr key={i} className="board-row-ghost">
              <td>{i + 1}</td><td /><td /><td />
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  return (
    <table className="board" aria-label={t.tab_build}>
      <thead>
        <tr>
          <th scope="col">{t.board_col_num}</th>
          <th scope="col">{t.board_col_change}</th>
          <th scope="col" className="board-col-where">{t.board_col_where}</th>
          <th scope="col">{t.board_col_status}</th>
          {editable && (
            <th scope="col" className="board-col-actions">
              <span className="sr-only">{t.board_col_actions}</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className={`board-row board-row-${r.kind}`}>
            <td>{r.n}</td>
            <td className="board-change" title={r.change}>
              <span className="board-change-text">{r.change}</span>
              {!!r.jargon?.length && (
                <span className="board-jargon" role="group" aria-label={t.jargon_usedAs_label}>
                  {r.jargon.map((k) => <TermHelp key={k} term={k} t={t} />)}
                </span>
              )}
            </td>
            <td className="board-col-where" title={r.where}>{r.where}</td>
            <td title={r.detail}>
              <FlapWord text={r.status} className={`is-${r.kind}`} />
              {r.detail && <span className="board-detail">{r.detail}</span>}
            </td>
            {editable && (
              <td className="board-actions"><span className="board-actions-inner">
                {onEdit && (
                  <button type="button" className="board-btn" onClick={() => onEdit(r.n)} title={t.build_edit}
                    aria-label={fillTpl(t.build_editLabel, { n: r.n, desc: r.change })}>
                    <span aria-hidden="true">✎</span>
                  </button>
                )}
                {onRemove && (
                  <button type="button" className="board-btn board-btn-remove" onClick={() => onRemove(r.n)}
                    aria-label={fillTpl(t.build_removeLabel, { n: r.n, desc: r.change })}>
                    <span aria-hidden="true">✕</span>
                  </button>
                )}
              </span></td>
            )}
          </tr>
        ))}
      </tbody>
      {notSaved && (
        <tfoot>
          <tr>
            <td colSpan={visibleCols} className="board-notsaved">{t.build_saveReminder}</td>
          </tr>
        </tfoot>
      )}
    </table>
  );
}

/* ---------- Build ----------
   AI returns a STRICT-JSON changeset → validate against the live tables → the
   board fills with the plan → "Build now" drives the editor (autofill engine)
   → the user clicks Save in the editor. Backup is taken before any write. */
export function BuildApp({ t, lang, hasKey, tables, instructions, skills, box, lastBuild, building, onBuild, staged, clearStaged, agentMode, linkStatus }: TabProps) {
  const [ask, setAsk] = useState("");
  const [askFocused, setAskFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [showJson, setShowJson] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [pendingRetry, setPendingRetry] = useState(false);
  const askRef = useRef<HTMLTextAreaElement>(null);
  const chips = [t.build_chip1, t.build_chip2, t.build_chip3];
  const text = box!.text;
  const useTables = box!.tables.length ? box!.tables : tables;
  const { parseErr, parseErrDetail, validation } = checkBox(text, useTables);
  const edit = (v: string) => { box!.setText(v); clearStaged?.(); };

  useEffect(() => { getRecentPrompts().then(setRecent).catch(() => {}); }, []);

  // Command bar: one line, grows to at most 3 lines while typing (CSS caps
  // max-height; this just keeps the textarea's own height in sync so it
  // doesn't scroll internally before it needs to).
  useEffect(() => {
    const el = askRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [ask]);

  async function generate() {
    setErr(null); setBusy(true);
    try {
      const live = await getTables().catch(() => [] as Table[]);
      const use = live.length ? live : tables;
      box!.setTables(use);
      if (!use.length) { setErr(new Error("Open the AppSheet editor tab first — it isn't ready.")); return; }
      const { system, prompt } = changesetPrompt(ask, lang, instructions, skills);
      let raw = (await runGen(system, prompt, { needsSchema: true, tables: use })).trim()
        .replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
      const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
      if (a >= 0 && b > a) raw = raw.slice(a, b + 1);
      let pretty = raw;
      try { pretty = JSON.stringify(JSON.parse(raw), null, 2); } catch { /* leave raw for the user to fix */ }
      edit(pretty);
      setRecent(await addRecentPrompt(ask));
    } catch (e: any) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  async function build() {
    setErr(null);
    try { await onBuild!(); } catch (e: any) { setErr(e); }
  }

  // ---- board rows ----
  const rawChanges = parseRawChanges(text) ?? [];
  const issuesByIndex = new Map<number, Issue[]>();
  (validation?.issues ?? []).forEach((iss) => {
    if (iss.index < 0) return;
    issuesByIndex.set(iss.index, [...(issuesByIndex.get(iss.index) ?? []), iss]);
  });
  let rows: BoardRow[] = [];
  let notSaved = false;
  let failedIndices: number[] = [];
  if (lastBuild) {
    // The board always lists the user's own change, never the autofill
    // engine's internal label — map each result back to its change by index
    // (results only display while the box still holds the built changeset,
    // so validation.normalized[] still lines up 1:1 with lastBuild.results).
    const normalized = validation?.normalized ?? [];
    rows = lastBuild.results.map((r: FillResult) => {
      const desc = describeChange(normalized[r.index], t);
      return {
        key: `r${r.index}`,
        n: r.index + 1,
        change: desc.change,
        where: desc.where,
        status: r.level === "ok" ? t.board_status_done : r.level === "warn" ? t.board_status_warning : t.board_status_failed,
        kind: r.level === "ok" ? "ok" : r.level === "warn" ? "warn" : "err",
        detail: r.detail,
        jargon: desc.jargon,
      };
    });
    notSaved = rows.length > 0;
    failedIndices = lastBuild.results.filter((r) => r.level === "error").map((r) => r.index);
  } else if (building) {
    const n = validation?.normalized.length ?? rawChanges.length;
    rows = [{ key: "building", n: 1, change: `${t.board_status_building} ${n}`, where: "—", status: t.board_status_building, kind: "queued" }];
  } else if (rawChanges.length) {
    rows = rawChanges.map((ch, i) => {
      const errs = (issuesByIndex.get(i) ?? []).filter((x) => x.level === "error");
      const problem = errs[0]?.msg;
      const desc = describeChange(ch, t);
      return {
        key: `c${i}`,
        n: i + 1,
        change: desc.change,
        where: desc.where,
        status: problem ? `${t.board_status_problem}: ${problem}` : t.board_status_queued,
        kind: problem ? "problem" : "queued",
        jargon: desc.jargon,
      };
    });
  }
  const n = validation?.normalized.length ?? 0;
  const refusal = !building && !lastBuild && !parseErr && text.trim() ? buildRefusal(text, { parseErr, validation }) : null;
  const actionLabel = building ? t.build_applying : lastBuild ? t.build_buildAgain : `${t.build_apply} (${n})`;
  const actionDisabled = building || (!lastBuild && (n === 0 || !!refusal));
  const canRetryFailed = !!lastBuild && !building && failedIndices.length > 0;
  const showChips = !agentMode && (askFocused || !ask.trim());

  // Row edits — go through the same box the AI fills, never a separate path:
  // Remove rewrites the box's JSON without that entry; Edit seeds the request
  // box with the change's own description and focuses it. Neither is offered
  // once the board shows a built result (see Board's `editable`).
  const canEditRows = !lastBuild && !building;
  const removeRow = canEditRows ? (rowN: number) => edit(removeChangeAt(text, rowN - 1)) : undefined;
  const editRow = canEditRows && !agentMode
    ? (rowN: number) => {
        const r = rows.find((x) => x.n === rowN);
        setAsk(fillTpl(t.build_editPrefix, { desc: r?.change ?? "" }));
        clearStaged?.();
        askRef.current?.focus();
      }
    : undefined;

  // "Retry failed only": stage a changeset of just the failed rows into the
  // same box, then run the same build path once the box has actually picked
  // up that text (the effect below) — no separate build logic.
  function retryFailedOnly() {
    const normalized = validation?.normalized ?? [];
    edit(changesetFromIndices(normalized, failedIndices));
    setPendingRetry(true);
  }
  useEffect(() => {
    if (!pendingRetry) return;
    setPendingRetry(false);
    build();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, pendingRetry]);

  return (
    <>
      <h2 className="tooltitle">{t.tab_build}</h2>
      <MessageBar t={t} msgs={[
        errorMsg(err, t),
        parseErr && { kind: "error", text: t.build_parseErr, detail: parseErrDetail },
        !agentMode && !hasKey && { kind: "warn", text: t.needKey },
        agentMode && (linkStatus === "connected"
          ? { kind: "ok", text: t.agent_connected }
          : { kind: "info", text: t.agent_waiting }),
        staged && { kind: "info", text: t.build_staged },
        !staged && !lastBuild && { kind: "info", text: t.build_safetyInfo },
        !lastBuild && !!refusal && { kind: "warn", text: mapError(new Error(refusal), t).main },
      ]} />
      {!agentMode && (
        <div className="build-cmdwrap">
          <div className="build-cmd">
            <label className="sr-only" htmlFor="build-ask">{t.build_ph}</label>
            <textarea
              id="build-ask"
              ref={askRef}
              value={ask}
              onChange={(e) => setAsk(e.target.value)}
              onFocus={() => setAskFocused(true)}
              onBlur={() => setAskFocused(false)}
              onKeyDown={(e) => { if (e.ctrlKey && e.key === "Enter" && !busy && ask.trim() && hasKey) generate(); }}
              placeholder={t.build_ph}
              rows={1}
            />
            <button className="btn btn-primary build-cmd-btn" disabled={busy || !ask.trim() || !hasKey} onClick={generate}>
              {busy ? t.generating : t.generate}
            </button>
          </div>
          <span className="hint">{t.build_ctrlHint}</span>
          {showChips && (
            <div className="chips chips-scroll" role="group" aria-label={t.build_recent} onMouseDown={(e) => e.preventDefault()}>
              {recent.slice(0, 2).map((p) => (
                <button key={`r-${p}`} className="chip chip-recent" onClick={() => setAsk(p)} title={p}>
                  <span className="chip-tag">{t.build_recentTag}</span>{p}
                </button>
              ))}
              {chips.slice(0, 3).map((ch) => <button key={ch} className="chip" onClick={() => setAsk(ch)}>{ch}</button>)}
            </div>
          )}
        </div>
      )}

      <div className="build-scroll">
        <Board t={t} rows={rows} notSaved={notSaved} onRemove={removeRow} onEdit={editRow} />
        {rows.length === 0 && !building && <p className="hint">{t.board_empty}</p>}
        {!lastBuild && validation && n === 0 && rawChanges.length === 0 && text.trim() && (
          <p className="hint">{t.build_noChanges}</p>
        )}
        <div className="field">
          <button type="button" className="btn btn-ghost" aria-expanded={showJson} onClick={() => setShowJson((v) => !v)}>
            {showJson ? t.build_json_hide : t.build_json_show}
          </button>
          {showJson && (
            <>
              <label htmlFor="build-json">{t.build_json}</label>
              <textarea id="build-json" className="code" value={text} rows={12}
                placeholder={agentMode ? t.build_agentEmpty : t.build_json_ph}
                onChange={(e) => edit(e.target.value)} />
              {!agentMode && <span className="hint">{t.build_json_hint}</span>}
            </>
          )}
        </div>
      </div>

      <div className="build-actionbar">
        {canRetryFailed && (
          <button className="btn" disabled={building} onClick={retryFailedOnly}>
            {t.build_retryFailed}
          </button>
        )}
        <button className="btn btn-primary" disabled={actionDisabled} onClick={build}>
          {actionLabel}
        </button>
      </div>
    </>
  );
}

/* ---------- Expression (Formula / Explain / Fix as modes) ---------- */
type ExprMode = "write" | "explain" | "fix";

export function Expression({ t, lang, hasKey, tables }: TabProps) {
  const [mode, setMode] = useState<ExprMode>("write");
  // Write
  const [desc, setDesc] = useState("");
  const [cur, setCur] = useState("");
  // Explain
  const [expr, setExpr] = useState("");
  // Fix
  const [fixExpr, setFixExpr] = useState("");
  const [fixErrMsg, setFixErrMsg] = useState("");
  const [intended, setIntended] = useState("");
  const [ctx, setCtx] = useState<Ctx>(emptyCtx);
  const c = useCompletion();

  const go = () => {
    if (mode === "write") {
      const { system, prompt } = formulaPrompt(desc, cur, ctx, lang);
      c.run(() => runGen(system, prompt, { needsSchema: true, tables }));
    } else if (mode === "explain") {
      const { system, prompt } = explainPrompt(expr, ctx, lang);
      c.run(() => runGen(system, prompt, { needsSchema: true, tables }));
    } else {
      const { system, prompt } = fixPrompt(fixExpr, fixErrMsg, intended, ctx, lang);
      c.run(() => runGen(system, prompt, { needsSchema: true, tables }));
    }
  };
  const ready = mode === "write" ? !!desc.trim() : mode === "explain" ? !!expr.trim() : !!fixExpr.trim();
  const btnLabel = mode === "write" ? t.formula_btn : mode === "explain" ? t.explain_btn : t.fix_btn;

  return (
    <>
      <h2 className="tooltitle">{t.tab_expression}</h2>
      <MessageBar t={t} msgs={[errorMsg(c.err, t), !hasKey && { kind: "warn", text: t.needKey }]} />
      <div className="seg seg-fill" role="group" aria-label={t.tab_expression}>
        <button className={mode === "write" ? "on" : ""} onClick={() => setMode("write")}>{t.expr_mode_write}</button>
        <button className={mode === "explain" ? "on" : ""} onClick={() => setMode("explain")}>{t.expr_mode_explain}</button>
        <button className={mode === "fix" ? "on" : ""} onClick={() => setMode("fix")}>{t.expr_mode_fix}</button>
      </div>

      {mode === "write" && (
        <>
          <div className="field">
            <label htmlFor="expr-desc">{t.formula_desc}</label>
            <textarea id="expr-desc" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={t.formula_desc_ph} rows={3} />
          </div>
          <div className="field">
            <label htmlFor="expr-cur">{t.formula_current}</label>
            <textarea id="expr-cur" className="code" value={cur} onChange={(e) => setCur(e.target.value)} placeholder={t.formula_current_ph} rows={2} />
          </div>
        </>
      )}
      {mode === "explain" && (
        <div className="field">
          <label htmlFor="expr-explain">{t.explain_expr}</label>
          <textarea id="expr-explain" className="code" value={expr} onChange={(e) => setExpr(e.target.value)} placeholder={t.explain_ph} rows={4} />
        </div>
      )}
      {mode === "fix" && (
        <>
          <div className="field">
            <label htmlFor="expr-fix">{t.fix_expr}</label>
            <textarea id="expr-fix" className="code" value={fixExpr} onChange={(e) => setFixExpr(e.target.value)} rows={3} />
          </div>
          <div className="field">
            <label htmlFor="expr-fixerr">{t.fix_err}</label>
            <input id="expr-fixerr" type="text" value={fixErrMsg} onChange={(e) => setFixErrMsg(e.target.value)} placeholder={t.fix_err_ph} />
          </div>
          <div className="field">
            <label htmlFor="expr-intended">{t.fix_intended}</label>
            <input id="expr-intended" type="text" value={intended} onChange={(e) => setIntended(e.target.value)} placeholder={t.fix_intended_ph} />
          </div>
        </>
      )}

      <ContextFields ctx={ctx} set={setCtx} t={t} tables={tables} />
      <div className="row">
        <button className="btn btn-primary" disabled={c.busy || !ready || !hasKey} onClick={go}>
          {c.busy ? t.generating : btnLabel}
        </button>
      </div>
      <ResultCard title={t.result} text={c.out} t={t} />
    </>
  );
}

/* ---------- Set Type ---------- */
export function SetType({ t, lang, hasKey, tables }: TabProps) {
  const [table, setTable] = useState("");
  const [cols, setCols] = useState("");
  const [applying, setApplying] = useState(false);
  const [applyResult, setApplyResult] = useState<Msg | null>(null);
  const [applyErr, setApplyErr] = useState<unknown>(null);
  const c = useCompletion();
  const go = () => { const { system, prompt } = typesPrompt(table, cols, lang); c.run(() => runGen(system, prompt, { needsSchema: false, tables })); };
  function fillFrom(name: string) {
    setTable(name);
    setApplyResult(null); setApplyErr(null);
    const tb = tables.find((x) => x.name === name);
    // Prefill "name : CurrentType" — this textarea is the editable source of
    // truth for Apply: edit a type here, then Apply writes it to the editor.
    if (tb) setCols(tb.columns.map((c) => `${c.name} : ${c.type}`).join("\n"));
  }
  // Parse "column : Type" lines into the pairs the engine expects.
  const parsed = cols
    .split("\n")
    .map((l) => { const i = l.indexOf(":"); return i < 0 ? null : { column: l.slice(0, i).trim(), type: l.slice(i + 1).trim() }; })
    .filter((x): x is { column: string; type: string } => !!x && !!x.column && !!x.type);

  async function apply() {
    if (!table || !parsed.length) return;
    setApplying(true);
    setApplyResult(null); setApplyErr(null);
    try {
      const r = await applyTypes(table, parsed);
      const text = t.types_applyResult
        .replace("{applied}", String(r?.applied ?? 0))
        .replace("{skipped}", String(r?.skipped ?? 0))
        .replace("{failed}", String(r?.failed ?? 0));
      setApplyResult({ kind: r?.failed ? "warn" : "ok", text });
    } catch (e: any) {
      setApplyErr(e);
    } finally {
      setApplying(false);
    }
  }

  return (
    <>
      <h2 className="tooltitle">{t.tab_types}</h2>
      <MessageBar t={t} msgs={[
        errorMsg(c.err, t),
        errorMsg(applyErr, t),
        !hasKey && { kind: "warn", text: t.needKey },
        applyResult,
      ]} />
      <div className="field">
        <label htmlFor="types-table">{t.types_table}</label>
        {tables.length ? (
          <select id="types-table" value={table} onChange={(e) => fillFrom(e.target.value)}>
            <option value="">{t.types_fill}</option>
            {tables.map((tb) => <option key={tb.name} value={tb.name}>{tb.name}</option>)}
          </select>
        ) : (
          <input id="types-table" type="text" value={table} onChange={(e) => setTable(e.target.value)} />
        )}
      </div>
      <div className="field">
        <label htmlFor="types-cols">{t.types_cols}</label>
        <textarea id="types-cols" className="code" value={cols} onChange={(e) => setCols(e.target.value)} placeholder={t.types_cols_ph} rows={6} />
      </div>
      <div className="row">
        <button className="btn btn-primary" disabled={c.busy || !cols.trim() || !hasKey} onClick={go}>
          {c.busy ? t.generating : t.types_btn}
        </button>
        <button className="btn" disabled={applying || !table || !parsed.length} onClick={apply}>
          {applying ? t.types_applying : t.types_apply}
        </button>
      </div>
      <p className="hint">{t.types_applyHint}</p>
      <ResultCard title={t.result} text={c.out} t={t} />
    </>
  );
}

/* ---------- Ask (chat) ---------- */
export function AskAI({ t, lang, hasKey, chatMsgs, setChatMsgs }: TabProps) {
  // Fall back to local state when the parent doesn't lift state (e.g. tests/About).
  const [localMsgs, setLocalMsgs] = useState<ChatTurn[]>([]);
  const msgs = chatMsgs ?? localMsgs;
  const setMsgs = setChatMsgs ?? setLocalMsgs;

  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [streaming, setStreaming] = useState(""); // live partial reply (session mode)
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [msgs, busy, streaming]);

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    const history = [...msgs, { role: "user", text } as ChatTurn];
    setMsgs(history);
    setInput("");
    setBusy(true);
    setStreaming("");
    // Track the last streamed chunk: driver sends full accumulated text each tick,
    // so the last value == the complete reply even if lastAssistantText() selector fails.
    let lastStream = "";
    try {
      const { system, prompt } = askPrompt(history, lang);
      const answer = await runGen(system, prompt, {
        needsSchema: false,
        onStream: (p) => { lastStream = p; setStreaming(p); },
      });
      setMsgs([...history, { role: "assistant", text: answer || lastStream }]);
    } catch (e: any) {
      setMsgs([...history, { role: "assistant", text: mapError(e, t).main }]);
    } finally {
      setBusy(false);
      setStreaming("");
    }
  }

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
      <h2 className="tooltitle sr-only">{t.tab_ask}</h2>
      <div className="chat">
        {msgs.length === 0 && <div className="empty">{t.ask_empty}</div>}
        {msgs.map((m, i) => m.role === "user"
          ? <div key={i} className="msg user">{m.text}</div>
          : <div key={i} className="msg ai"><Markdown text={m.text} /></div>)}
        {busy && <div className="msg ai">{streaming ? <Markdown text={streaming} /> : t.generating}</div>}
        <div ref={endRef} />
      </div>
      <div className="chatbar">
        <label className="sr-only" htmlFor="ask-input">{t.ask_ph}</label>
        <textarea
          id="ask-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder={t.ask_ph}
          rows={1}
        />
        <button className="btn btn-primary" disabled={busy || !input.trim() || !hasKey} onClick={send}>{t.ask_send}</button>
      </div>
    </div>
  );
}

/* ---------- About ---------- */
export function About({ t }: TabProps) {
  return (
    <div className="about">
      <h2 className="tooltitle">{t.tab_contact}</h2>
      <p>{t.about_lead}</p>
      <p>{t.about_credit}</p>
      <p>
        <a href="https://chromewebstore.google.com/search/Assistant%20for%20AppSheet" target="_blank" rel="noreferrer noopener">
          {t.about_original} ↗
        </a>
      </p>
      <p className="hint">{t.about_license}</p>
    </div>
  );
}
