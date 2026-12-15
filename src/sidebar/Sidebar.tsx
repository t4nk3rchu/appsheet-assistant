// src/sidebar/Sidebar.tsx — sidebar shell: header (brand, language, theme,
// settings), the tool tab strip, the active tool, and a footer. Owns the
// settings/theme/language state and shares it down to the tabs.
import { useCallback, useEffect, useRef, useState } from "react";
import browser from "webextension-polyfill";
import {
  getSettings, saveSettings, getSkills, saveSkills,
  getChatHistory, saveChatHistory, clearChatHistory,
  type Settings,
} from "../lib/storage";
import { parseSkill, parseSkillZip, type Skill } from "../lib/skills";
import { getTables, getSchema, applyChangeset, editorReady, getAppObjects, type Table } from "../lib/appsheet";
import { primeApp, isSessionMode } from "../lib/claude-gen";
import { DEFAULT_FALLBACK_MODELS, type GeminiModelInfo } from "../lib/gemini-web-sync";
import { PROVIDERS } from "../lib/providers";
import { checkBox, buildRefusal, type LastBuild } from "../lib/build-box";
import { connectAgentLink, handleCall, type LinkStatus, type AgentDeps } from "../lib/agent-link";
import type { FillResult } from "../lib/changeset";
import { dict } from "./i18n";
import type { Dict } from "./i18n";
import { StatusLine } from "./kit";
import { visibleTabIds } from "./tab-rules";
import { BuildApp, Expression, AskAI, SetType, About } from "./tabs";

const TABS = [
  { id: "build", label: "tab_build", C: BuildApp },
  { id: "expression", label: "tab_expression", C: Expression },
  { id: "types", label: "tab_types", C: SetType },
  { id: "ask", label: "tab_ask", C: AskAI },
  { id: "contact", label: "tab_contact", C: About },
] as const;

function useSettings(): [Settings | null, (p: Partial<Settings>) => void] {
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => { getSettings().then(setS); }, []);
  const patch = (p: Partial<Settings>) => {
    setS((prev) => (prev ? { ...prev, ...p } : prev));
    saveSettings(p);
  };
  return [s, patch];
}

// Gemini auth: session (gemini.google.com live cookies + HTTP streaming) or
// Generative Language API key.
function GeminiAuthFields({ s, patch, t }: { s: Settings; patch: (p: Partial<Settings>) => void; t: Dict }) {
  const [status, setStatus] = useState<"unknown" | "in" | "out" | "checking">("unknown");
  const [models, setModels] = useState<GeminiModelInfo[]>(DEFAULT_FALLBACK_MODELS);
  const check = useCallback(async () => {
    setStatus("checking");
    try {
      const res: any = await browser.runtime.sendMessage({ __hoc: "session-status", provider: "gemini" });
      setStatus(res?.signedIn ? "in" : "out");
      if (Array.isArray(res?.models) && res.models.length) setModels(res.models);
    } catch {
      setStatus("unknown");
    }
  }, []);
  useEffect(() => { if (s.geminiAuthMode === "session") check(); }, [s.geminiAuthMode, check]);
  const signin = async () => {
    await browser.runtime.sendMessage({ __hoc: "session-signin", provider: "gemini" });
    setTimeout(check, 1500);
  };
  const statusText = status === "in" ? t.set_status_in : status === "out" ? t.set_status_out
    : status === "checking" ? t.set_status_checking : t.set_status_unknown;
  const statusKind = status === "in" ? "ok" : status === "out" ? "err" : status === "checking" ? "pending" : "idle";
  const modelChoices = models.some((m) => m.id === "auto-best")
    ? models
    : [DEFAULT_FALLBACK_MODELS[0], ...models];
  return (
    <>
      <div className="field">
        <label htmlFor="set-geminiMode">{t.set_geminiMode}</label>
        <select id="set-geminiMode" value={s.geminiAuthMode} onChange={(e) => patch({ geminiAuthMode: e.target.value as any })}>
          <option value="session">{t.set_geminiMode_session}</option>
          <option value="api">{t.set_geminiMode_api}</option>
        </select>
      </div>
      {s.geminiAuthMode === "session" ? (
        <>
          <div className="field">
            <label htmlFor="set-geminiModel">{t.set_geminiModel}</label>
            <select id="set-geminiModel" value={s.geminiWebModel} onChange={(e) => patch({ geminiWebModel: e.target.value })}>
              {modelChoices.map((m) => (
                <option key={m.id} value={m.id}>{m.displayName || m.id}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="set-geminiEffort">{t.set_geminiEffort}</label>
            <select id="set-geminiEffort" value={s.geminiWebEffort} onChange={(e) => patch({ geminiWebEffort: e.target.value as any })}>
              <option value="auto">Auto</option>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="max">Max</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="set-geminiTransport">{t.set_geminiTransport}</label>
            <select id="set-geminiTransport" value={s.geminiSessionTransport} onChange={(e) => patch({ geminiSessionTransport: e.target.value as any })}>
              <option value="auto">{t.set_geminiTransport_auto}</option>
              <option value="http">{t.set_geminiTransport_http}</option>
              <option value="tab">{t.set_geminiTransport_tab}</option>
            </select>
          </div>
          <div className="field">
            <div className="row" style={{ gap: 6, alignItems: "center" }}>
              <button className="btn" onClick={signin}>{t.set_geminiSignin_btn}</button>
              <button className="btn" onClick={check} disabled={status === "checking"}>{t.set_status_check}</button>
              <StatusLine kind={statusKind} text={statusText} />
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="field">
            <label htmlFor="set-apiKey-gemini">{t.set_apiKey}</label>
            <input id="set-apiKey-gemini" type="password" value={s.apiKeys.gemini ?? ""}
              onChange={(e) => patch({ apiKeys: { ...s.apiKeys, gemini: e.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor="set-baseUrl-gemini">{t.set_baseUrl}</label>
            <input id="set-baseUrl-gemini" type="text" value={s.baseUrls.gemini ?? ""}
              onChange={(e) => patch({ baseUrls: { ...s.baseUrls, gemini: e.target.value } })} />
          </div>
        </>
      )}
    </>
  );
}

function SettingsPanel({ s, patch, t, skills, onAddSkills, onRemoveSkill }: {
  s: Settings; patch: (p: Partial<Settings>) => void; t: Dict;
  skills: Skill[]; onAddSkills: (ns: Skill[]) => void; onRemoveSkill: (i: number) => void;
}) {
  return (
    <>
      <h2 className="tooltitle">{t.settings}</h2>
      <div className="field">
        <label htmlFor="set-provider">{t.set_provider}</label>
        <select id="set-provider" value={s.provider} onChange={(e) => patch({ provider: e.target.value as any })}>
          {Object.values(PROVIDERS).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          <option value="claude">Claude (API)</option>
          <option value="agent">{t.set_provider_agent}</option>
        </select>
      </div>
      {s.provider === "agent" ? (
        <p className="hint">{t.set_agent_hint}</p>
      ) : s.provider === "gemini" ? (
        <GeminiAuthFields s={s} patch={patch} t={t} />
      ) : (
        <>
          <div className="field">
            <label htmlFor="set-apiKey">{t.set_apiKey}</label>
            <input id="set-apiKey" type="password" value={s.apiKeys[s.provider] ?? ""}
              onChange={(e) => patch({ apiKeys: { ...s.apiKeys, [s.provider]: e.target.value } })} />
          </div>
          <div className="field">
            <label htmlFor="set-baseUrl">{t.set_baseUrl}</label>
            <input id="set-baseUrl" type="text" value={s.baseUrls[s.provider] ?? ""}
              onChange={(e) => patch({ baseUrls: { ...s.baseUrls, [s.provider]: e.target.value } })} />
          </div>
        </>
      )}
      {/* Dark mode lives in the header toggle only. Coding-agent mode: conventions
          and skills come from the agent's plugin skill, so they're hidden here. */}
      {s.provider !== "agent" && (<>
      <div className="field">
        <label htmlFor="set-instructions">{t.set_instructions}</label>
        <textarea id="set-instructions" rows={6} value={s.buildInstructions} placeholder={t.set_instructions_ph}
          onChange={(e) => patch({ buildInstructions: e.target.value })} />
        <span className="hint">{t.set_instructions_hint}</span>
      </div>
      <div className="field">
        <label htmlFor="set-skills">{t.set_skills}</label>
        <span className="hint">{t.set_skills_hint}</span>
        <input id="set-skills" type="file" accept=".skill,.md,.markdown,.txt,.zip" multiple
          onChange={async (e) => {
            const files = Array.from(e.target.files || []);
            const parsed = await Promise.all(
              files.map(async (f) =>
                /\.zip$/i.test(f.name) ? parseSkillZip(f.name, await f.arrayBuffer()) : parseSkill(f.name, await f.text()),
              ),
            );
            if (parsed.length) onAddSkills(parsed);
            e.currentTarget.value = "";
          }} />
        {skills.length > 0 && (
          <ul className="skilllist">
            {skills.map((sk, i) => (
              <li key={i}>
                <div>
                  <strong>{sk.name}</strong>
                  <div className="hint">{sk.description || t.set_skills_nodesc}</div>
                </div>
                <button className="iconbtn" aria-label={`${t.set_skills_remove}: ${sk.name}`} title={t.set_skills_remove} onClick={() => onRemoveSkill(i)}>✕</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      </>)}
    </>
  );
}

export function Sidebar() {
  const [s, patch] = useSettings();
  const [active, setActive] = useState<(typeof TABS)[number]["id"]>("build");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tables, setTables] = useState<Table[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  // Per-app Gemini session state.
  const [appId, setAppId] = useState<string | null>(null);
  const [appName, setAppName] = useState<string | null>(null);
  const [schemaState, setSchemaState] = useState<"idle" | "checking" | "ok" | "err">("idle");
  const [schemaErr, setSchemaErr] = useState("");
  const lastAppIdRef = useRef<string | null>(null);
  const sessionCheckedForRef = useRef<string | null>(null);
  // Lifted Ask AI chat history (persisted per app in browser.storage.local).
  const [chatMsgs, setChatMsgs] = useState<import("../lib/prompts").ChatTurn[]>([]);
  const chatAppKey = appId || "__default__";
  useEffect(() => {
    let activeLoad = true;
    getChatHistory(chatAppKey)
      .then((hist) => { if (activeLoad) setChatMsgs(hist); })
      .catch(() => {});
    return () => { activeLoad = false; };
  }, [chatAppKey]);
  const updateChatMsgs = useCallback((next: import("../lib/prompts").ChatTurn[]) => {
    setChatMsgs(next);
    saveChatHistory(chatAppKey, next).catch(() => {});
  }, [chatAppKey]);

  const resetSession = useCallback(async () => {
    if (!s) return;
    await browser.runtime.sendMessage({ __hoc: "session-reset-app", provider: s.provider, appId }).catch(() => {});
    await clearChatHistory(chatAppKey).catch(() => {});
    setChatMsgs([]);
    sessionCheckedForRef.current = null;
    setSchemaState("idle");
  }, [s, appId, chatAppKey]);

  // Build box state lives here so the Build now button and the coding agent share it.
  const [buildText, setBuildText] = useState("");
  const [buildTables, setBuildTables] = useState<Table[]>([]);
  const [lastBuild, setLastBuild] = useState<LastBuild | null>(null);
  const [building, setBuilding] = useState(false);
  const [staged, setStaged] = useState(false);
  const [builtText, setBuiltText] = useState("");
  const live = useRef({ buildText, buildTables, lastBuild, building });
  live.current = { buildText, buildTables, lastBuild, building };
  const buildLock = useRef(false);

  const runBuild = useCallback(async (by: "user" | "agent"): Promise<FillResult[]> => {
    if (buildLock.current) throw new Error("A build is already running.");
    buildLock.current = true;
    setBuilding(true);
    try {
      const text = live.current.buildText;
      const fresh = await getTables().catch(() => [] as Table[]);
      const check = checkBox(text, fresh.length ? fresh : live.current.buildTables);
      const refusal = buildRefusal(text, check);
      if (refusal) throw new Error(refusal);
      if (!(await editorReady())) throw new Error("Open the AppSheet editor as the active Firefox tab, then try again.");
      const results = await applyChangeset(check.validation!.normalized, Date.now());
      const appId = (await getSchema().catch(() => null))?.appId ?? null;
      setLastBuild({ appId, by, at: Date.now(), results });
      setStaged(false);
      setBuiltText(text);
      return results;
    } finally {
      buildLock.current = false;
      setBuilding(false);
    }
  }, []);

  const [linkStatus, setLinkStatus] = useState<LinkStatus>("waiting");
  const agent = s?.provider === "agent";
  useEffect(() => {
    if (!agent) return;
    const deps: AgentDeps = {
      getApp: () => getSchema().then(({ appId, appName }) => ({ appId, appName })),
      getTables,
      getAppObjects,
      stage: (text, tbls) => {
        setBuildText(text); setBuildTables(tbls); setStaged(true);
        setSettingsOpen(false); setActive("build");
        return checkBox(text, tbls);
      },
      runBuild: () => runBuild("agent"),
      lastBuild: () => live.current.lastBuild,
    };
    return connectAgentLink({
      version: browser.runtime.getManifest().version,
      onStatus: setLinkStatus,
      onCall: (tool, args) => handleCall(tool, args, deps),
    });
  }, [agent, runBuild]);

  useEffect(() => { getSkills().then(setSkills).catch(() => setSkills([])); }, []);
  const addSkills = (ns: Skill[]) => { setSkills((cur) => { const next = [...cur, ...ns]; saveSkills(next); return next; }); };
  const removeSkill = (i: number) => { setSkills((cur) => { const next = cur.filter((_, k) => k !== i); saveSkills(next); return next; }); };

  useEffect(() => {
    if (s) document.documentElement.dataset.theme = s.darkMode ? "dark" : "light";
  }, [s?.darkMode]);

  // Read tables and detect app changes on focus/visibility.
  const refreshTables = useCallback(() => {
    getTables().then(setTables).catch(() => {});
    if (!s || !isSessionMode(s)) sessionCheckedForRef.current = null;
    getSchema().then(({ appId: newId, appName: newName }) => {
      if (!newId) return;
      if (newId !== lastAppIdRef.current) {
        lastAppIdRef.current = newId;
        setAppId(newId);
        setAppName(newName);
      }
      if (s && isSessionMode(s) && sessionCheckedForRef.current !== newId) {
        sessionCheckedForRef.current = newId;
        browser.runtime.sendMessage({ __hoc: "session-switch-app", provider: s.provider, appId: newId })
          .then((res: any) => setSchemaState(res?.hasSession ? "ok" : "idle"))
          .catch(() => setSchemaState("idle"));
      }
    }).catch(() => {});
  }, [s?.provider, s?.geminiAuthMode]);

  useEffect(() => {
    refreshTables();
    const onVis = () => { if (document.visibilityState === "visible") refreshTables(); };
    const onTabUpdated = (_: number, info: browser.Tabs.OnUpdatedChangeInfoType) => {
      if (info.status === "complete") refreshTables();
    };
    window.addEventListener("focus", refreshTables);
    document.addEventListener("visibilitychange", onVis);
    browser.tabs.onActivated.addListener(refreshTables);
    browser.tabs.onUpdated.addListener(onTabUpdated);
    return () => {
      window.removeEventListener("focus", refreshTables);
      document.removeEventListener("visibilitychange", onVis);
      browser.tabs.onActivated.removeListener(refreshTables);
      browser.tabs.onUpdated.removeListener(onTabUpdated);
    };
  }, [refreshTables]);

  // Link this app to Gemini: find/create a dedicated conversation, send schema.
  const checkSchema = useCallback(async () => {
    setSchemaState("checking");
    setSchemaErr("");
    try {
      const [live, schema] = await Promise.all([
        getTables().catch(() => [] as Table[]),
        getSchema().catch(() => ({ appId: null, appName: null, appTemplate: null })),
      ]);
      if (live.length) setTables(live);
      if (schema.appId) {
        lastAppIdRef.current = schema.appId;
        setAppId(schema.appId);
        setAppName(schema.appName);
      }
      if (s && isSessionMode(s)) {
        if (!live.length || !schema.appId) throw new Error("Open the AppSheet editor first.");
        // Only prime if no existing session — avoids opening a new tab unnecessarily.
        const switchRes: any = await browser.runtime.sendMessage({
          __hoc: "session-switch-app", provider: s.provider, appId: schema.appId!,
        }).catch(() => null);
        if (!switchRes?.hasSession) {
          await primeApp(s.provider, schema.appId!, schema.appName ?? schema.appId!, live);
        }
        sessionCheckedForRef.current = schema.appId!;
      }
      setSchemaState("ok");
    } catch (e: any) {
      setSchemaErr(String(e?.message ?? e));
      setSchemaState("err");
    }
  }, [s]);

  if (!s) return null;
  const isSession = isSessionMode(s);
  // Sign-in modes need no key — what's missing there is Link, so the tabs'
  // "needKey" notice says that instead.
  const t = isSession ? { ...dict(s.lang), needKey: dict(s.lang).needSchema } : dict(s.lang);
  const activeId = visibleTabIds(s.provider).includes(active) ? active : "build";
  const hasKey = agent ? true : isSession ? schemaState === "ok" : !!s.apiKeys[s.provider]?.trim();
  const Active = TABS.find((x) => x.id === activeId)!.C;
  const showChat = activeId === "ask" && !settingsOpen;

  const schemaKind = schemaState === "ok" ? "ok" : schemaState === "err" ? "err" : schemaState === "checking" ? "pending" : "idle";
  const schemaText = schemaState === "ok" ? t.hdr_linked : schemaState === "checking" ? t.set_status_checking : t.hdr_not_linked;

  return (
    <div className="app">
      <header className="hdr">
        <span className="mark" aria-hidden="true"><i /><i /><i /><i /></span>
        <span className="brand">{t.appName}</span>
        <div className="seg" role="group" aria-label={t.language}>
          <button className={s.lang === "vi" ? "on" : ""} onClick={() => patch({ lang: "vi" })}>VI</button>
          <button className={s.lang === "en" ? "on" : ""} onClick={() => patch({ lang: "en" })}>EN</button>
        </div>
        {isSession && (
          <button
            className="schema-btn"
            title={schemaState === "err" ? schemaErr : t.hdr_schema_title}
            disabled={schemaState === "checking"}
            onClick={checkSchema}
          >
            {t.hdr_schema} · <StatusLine kind={schemaKind} text={schemaText} />
          </button>
        )}
        <button className="iconbtn" aria-label={t.theme} title={t.theme} onClick={() => patch({ darkMode: !s.darkMode })}>
          <span aria-hidden="true">{s.darkMode ? "☀" : "☾"}</span>
        </button>
        <button className="iconbtn" aria-label={t.settings} title={t.settings} aria-pressed={settingsOpen}
          onClick={() => setSettingsOpen((o) => !o)}><span aria-hidden="true">⚙</span></button>
      </header>

      {isSession && schemaState === "err" ? (
        <div className="app-strip err">{schemaErr}</div>
      ) : isSession && appName && (
        <div className="app-strip" title={appId ?? ""}>
          <span className="app-strip-name">{appName}</span>
          {schemaState === "ok" && (
            <button type="button" className="app-strip-reset" title={t.hdr_newChat_title} onClick={resetSession}>
              {t.hdr_newChat}
            </button>
          )}
        </div>
      )}

      <nav className="tabs" aria-label={t.settings}>
        {TABS.filter((x) => visibleTabIds(s.provider).includes(x.id)).map((tab) => (
          <button
            key={tab.id}
            className={`tab ${!settingsOpen && activeId === tab.id ? "active" : ""}`}
            aria-current={!settingsOpen && activeId === tab.id ? "page" : undefined}
            onClick={() => { setSettingsOpen(false); setActive(tab.id); refreshTables(); }}
          >
            {t[tab.label]}
          </button>
        ))}
      </nav>

      {settingsOpen ? (
        <main className="body"><SettingsPanel s={s} patch={patch} t={t} skills={skills} onAddSkills={addSkills} onRemoveSkill={removeSkill} /></main>
      ) : showChat ? (
        <AskAI t={t} lang={s.lang} hasKey={hasKey} tables={tables} chatMsgs={chatMsgs} setChatMsgs={updateChatMsgs} />
      ) : (
        <main className={`body ${activeId === "build" ? "body-build" : ""}`}><Active t={t} lang={s.lang} hasKey={hasKey} tables={tables} instructions={s.buildInstructions} skills={skills}
          box={{ text: buildText, setText: setBuildText, tables: buildTables, setTables: setBuildTables }}
          lastBuild={builtText === buildText ? lastBuild : null} building={building} staged={staged} clearStaged={() => setStaged(false)}
          onBuild={async () => { await runBuild("user"); }} agentMode={agent} linkStatus={linkStatus} /></main>
      )}

      <footer className="footer">{t.footer}</footer>
    </div>
  );
}
