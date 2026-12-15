import browser from "webextension-polyfill";
import { getSettings } from "../lib/storage";
import { getProvider, anthropic } from "../lib/providers";
import type { Table } from "../lib/tables";
import { buildSessionMessage, decideTurn, hashSchema, hashText, type ClaudeTurnState } from "../lib/claude-msg";
import { ensureGeminiDnrRule, syncGeminiCookieDnrRule } from "./dnr-gemini";
import { GEMINI_PROTOCOL_OVERRIDE_KEY, resolveProtocolOverrides } from "../lib/gemini-web-protocol";
import { syncGeminiSession, type GeminiModelInfo } from "../lib/gemini-web-sync";
import { GeminiStreamError, streamGeminiWeb } from "../lib/gemini-web-stream";

interface AppSession {
  tabId?: number;
  chatUrl?: string;
  conversationId?: string;
  parentRequestId?: string;
  parentResponseId?: string;
}

interface CachedSync {
  at: string;
  bl: string;
  fSid: string;
  rpcPrefix: string;
  xsrfToken: string;
  models: GeminiModelInfo[];
  syncedAt: number;
  cookieStoreId?: string;
}

interface BgState {
  appSessions: Record<string, AppSession>;
  activeKey: string | null;
  sessionTurn: ClaudeTurnState | null;
  cachedSync: CachedSync | null;
}

const SESSION_STATE_KEY = "geminiWebBgState";
const PERSISTED_SESSIONS_KEY = "geminiWebAppSessions";
const SYNC_TTL_MS = 10 * 60_000;
const GEMINI_APP_URL = "https://gemini.google.com/app";
const GEMINI_HOST_GLOB = "https://gemini.google.com/*";

// In-memory fallback when browser.storage is unavailable (e.g. partial mocks).
let memState: BgState = { appSessions: {}, activeKey: null, sessionTurn: null, cachedSync: null };

interface StorageAreaLike {
  get?: (k: string) => Promise<Record<string, unknown>>;
  set?: (v: Record<string, unknown>) => Promise<void>;
}

function getStorageArea(area: "local" | "session"): StorageAreaLike | undefined {
  return (browser.storage as unknown as Record<string, StorageAreaLike | undefined> | undefined)?.[area];
}

async function loadBgState(): Promise<BgState> {
  const ls = getStorageArea("local");
  const ss = getStorageArea("session");
  let next: BgState = { ...memState, appSessions: { ...memState.appSessions } };

  // Load durable per-app conversation IDs & turn state from storage.local (falls back to storage.session).
  const durableArea = ls?.get ? ls : ss;
  if (durableArea?.get) {
    try {
      const storageKey = ls?.get ? PERSISTED_SESSIONS_KEY : SESSION_STATE_KEY;
      const got = await durableArea.get(storageKey);
      const raw = got?.[storageKey] as Partial<BgState> | undefined;
      if (raw && typeof raw === "object") {
        next.appSessions = raw.appSessions && typeof raw.appSessions === "object" ? raw.appSessions : {};
        next.activeKey = typeof raw.activeKey === "string" ? raw.activeKey : null;
        next.sessionTurn = raw.sessionTurn && typeof raw.sessionTurn === "object" ? raw.sessionTurn : null;
      } else {
        next.appSessions = {};
        next.activeKey = null;
        next.sessionTurn = null;
      }
    } catch {
      // keep in-memory fallback
    }
  }

  if (ss?.get) {
    try {
      const got = await ss.get(SESSION_STATE_KEY);
      const raw = got?.[SESSION_STATE_KEY] as Partial<BgState> | undefined;
      next.cachedSync = raw?.cachedSync && typeof raw.cachedSync === "object" ? raw.cachedSync : null;
    } catch {
      // keep in-memory fallback
    }
  }

  memState = next;
  return memState;
}

async function saveBgState(state: BgState): Promise<void> {
  memState = state;
  const ls = getStorageArea("local");
  const ss = getStorageArea("session");

  // Strip ephemeral tabIds from durable storage.local (they are invalid after browser restart).
  const durableSessions: Record<string, AppSession> = {};
  for (const [k, v] of Object.entries(state.appSessions)) {
    const { tabId: _tabId, ...rest } = v;
    durableSessions[k] = rest;
  }
  const durablePayload = {
    appSessions: durableSessions,
    activeKey: state.activeKey,
    sessionTurn: state.sessionTurn,
  };

  if (ls?.set) {
    try {
      await ls.set({ [PERSISTED_SESSIONS_KEY]: durablePayload });
    } catch {
      // ignore storage write failures
    }
  }
  if (ss?.set) {
    try {
      await ss.set({
        [SESSION_STATE_KEY]: ls?.set ? { cachedSync: state.cachedSync } : state,
      });
    } catch {
      // ignore storage write failures
    }
  }
}

interface Connector {
  provider: "gemini";
  hostGlob: string;
  driveMsg: string;
  statusMsg: string;
  newChatUrl: string;
  isConvoUrl: (u: string) => boolean;
}

function connectorFor(_provider: string): Connector {
  return {
    provider: "gemini",
    hostGlob: GEMINI_HOST_GLOB,
    driveMsg: "gemini-drive",
    statusMsg: "gemini-status",
    newChatUrl: GEMINI_APP_URL,
    isConvoUrl: (u) => /\/app\/[^/?#]+/.test(u),
  };
}

const keyFor = (provider: string, appId: string) => `${provider}:${appId}`;

// Install the scoped BardChatUi DNR Origin/Referer rule on background startup.
ensureGeminiDnrRule().catch(() => {});

// Toolbar icon toggles the assistant.
// Firefox: sidebar_action — toggle it on action click (a user gesture).
// Chrome: side_panel — tell Chrome to open the panel when the action is clicked.
const anyBrowser = browser as any;
if (anyBrowser.sidebarAction?.toggle) {
  browser.action.onClicked.addListener(() => {
    anyBrowser.sidebarAction.toggle();
  });
}
const chromeApi = (globalThis as any).chrome;
if (chromeApi?.sidePanel?.setPanelBehavior) {
  chromeApi.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

// Chrome MV3: content-script/sidebar fetches don't get the host_permissions
// CORS bypass — only the background worker does — so provider network calls are
// routed through here. Callers only send { system, prompt }; API keys and
// settings never leave the background.
browser.runtime.onMessage.addListener((message: unknown) => {
  const msg = message as any;
  if (!msg || msg.__hoc !== "run-completion") return undefined;
  return runCompletion(msg.system, msg.prompt);
});

async function runCompletion(system: string, prompt: string): Promise<{ text: string } | { error: string }> {
  try {
    const settings = await getSettings();
    if (settings.provider === "claude") {
      const text = await anthropic.complete({ system, prompt, apiKey: settings.apiKeys.claude ?? "", baseUrl: settings.baseUrls.claude });
      return { text };
    }
    const provider = getProvider(settings.provider);
    const apiKey = settings.apiKeys[settings.provider] ?? "";
    const baseUrl = settings.baseUrls[settings.provider];
    const text = await provider.complete({ system, prompt, apiKey, baseUrl });
    return { text };
  } catch (e: any) {
    return { error: String(e?.message ?? e) };
  }
}

/** Wait up to 15s for a tab to finish loading. */
function waitForTabLoad(tabId: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onUpdated = (id: number, info: browser.Tabs.OnUpdatedChangeInfoType) => {
      if (id === tabId && info.status === "complete") {
        browser.tabs.onUpdated.removeListener(onUpdated);
        clearTimeout(timer);
        resolve();
      }
    };
    const timer = setTimeout(() => {
      browser.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("chat tab did not finish loading"));
    }, 15000);
    browser.tabs.onUpdated.addListener(onUpdated);
  });
}

async function activeCookieStoreId(): Promise<string | undefined> {
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    const storeId = (tabs[0] as { cookieStoreId?: unknown } | undefined)?.cookieStoreId;
    return typeof storeId === "string" && storeId ? storeId : undefined;
  } catch {
    return undefined;
  }
}

async function createTabInStore(
  url: string,
  active: boolean,
  cookieStoreId?: string,
): Promise<browser.Tabs.Tab> {
  if (cookieStoreId) {
    try {
      return await browser.tabs.create({ url, active, cookieStoreId } as any);
    } catch {
      // Fallback when browser/mock rejects cookieStoreId
    }
  }
  return browser.tabs.create({ url, active });
}

function queryTabsInStore(url: string, cookieStoreId?: string): Promise<browser.Tabs.Tab[]> {
  return browser.tabs.query((cookieStoreId ? { url, cookieStoreId } : { url }) as any);
}

/** Find or create a tab for a specific app's conversation (tab fallback). */
async function ensureSessionTabForApp(
  conn: Connector,
  appId: string,
  state: BgState,
  cookieStoreId?: string,
): Promise<number> {
  const key = keyFor(conn.provider, appId);
  const session = state.appSessions[key] ?? (state.appSessions[key] = {});
  if (state.activeKey !== key) {
    state.sessionTurn = null;
    state.activeKey = key;
  }
  const dest = session.chatUrl ?? conn.newChatUrl;
  const onDest = (u: string) => session.chatUrl
    ? u.startsWith(session.chatUrl)
    : u.startsWith(conn.newChatUrl.split("?")[0]) && !conn.isConvoUrl(u);

  let tab = session.tabId != null ? await browser.tabs.get(session.tabId).catch(() => null) : null;
  if (tab && !(tab.url ?? "").startsWith(conn.hostGlob.slice(0, -1))) tab = null;
  if (tab && cookieStoreId && (tab as { cookieStoreId?: string }).cookieStoreId !== cookieStoreId) tab = null;
  if (!tab && session.chatUrl) tab = (await queryTabsInStore(`${session.chatUrl}*`, cookieStoreId))[0] ?? null;
  if (!tab) tab = (await queryTabsInStore(conn.hostGlob, cookieStoreId))[0] ?? null;

  let tabId: number;
  if (tab?.id != null) {
    tabId = tab.id;
    if (!onDest(tab.url ?? "")) {
      await browser.tabs.update(tabId, { url: dest });
      await waitForTabLoad(tabId);
      if (!session.chatUrl) state.sessionTurn = null;
    }
  } else {
    const created = await createTabInStore(dest, false, cookieStoreId);
    if (created.id == null) throw new Error(`Could not open a ${conn.provider} tab.`);
    await waitForTabLoad(created.id);
    tabId = created.id;
    state.sessionTurn = null;
  }
  session.tabId = tabId;
  return tabId;
}

/** Find any tab on the connector's host (generic tab fallback when no app is active). */
async function ensureSessionTab(conn: Connector, state: BgState, cookieStoreId?: string): Promise<number> {
  if (state.activeKey?.startsWith(`${conn.provider}:`)) {
    return ensureSessionTabForApp(conn, state.activeKey.slice(conn.provider.length + 1), state, cookieStoreId);
  }
  const tabs = await queryTabsInStore(conn.hostGlob, cookieStoreId);
  if (tabs[0]?.id != null) return tabs[0].id;
  state.sessionTurn = null;
  const created = await createTabInStore(conn.newChatUrl, false, cookieStoreId);
  if (created.id == null) throw new Error(`Could not open a ${conn.provider} tab.`);
  await waitForTabLoad(created.id);
  return created.id;
}

async function getOrSyncSession(
  state: BgState,
  cookieStoreId?: string,
  forceRefresh = false,
): Promise<CachedSync | null> {
  if (
    !forceRefresh &&
    state.cachedSync &&
    state.cachedSync.cookieStoreId === cookieStoreId &&
    Date.now() - state.cachedSync.syncedAt < SYNC_TTL_MS
  ) {
    return state.cachedSync;
  }
  const synced = await syncGeminiSession();
  if (!synced.signedIn) {
    state.cachedSync = null;
    await saveBgState(state);
    return null;
  }
  state.cachedSync = {
    at: synced.at,
    bl: synced.bl,
    fSid: synced.fSid,
    rpcPrefix: synced.rpcPrefix,
    xsrfToken: synced.xsrfToken,
    models: synced.models,
    syncedAt: Date.now(),
    cookieStoreId,
  };
  await saveBgState(state);
  return state.cachedSync;
}

async function getQuerySignatureOverride(): Promise<string> {
  try {
    const got = await (browser.storage as any)?.local?.get?.(GEMINI_PROTOCOL_OVERRIDE_KEY);
    return resolveProtocolOverrides(got?.[GEMINI_PROTOCOL_OVERRIDE_KEY]).querySignature;
  } catch {
    return resolveProtocolOverrides(null).querySignature;
  }
}

function resolveModelSelection(
  sync: CachedSync,
  settings: any,
): { modeId?: string; modeCategory?: string; thinkingLevel?: string } {
  const modelPref = String(settings?.geminiWebModel ?? "auto-best").trim();
  const thinkingLevel = settings?.geminiWebEffort ? String(settings.geminiWebEffort) : undefined;
  if (!modelPref || modelPref === "auto-best") {
    return { modeCategory: "MODE_CATEGORY_AUTO", thinkingLevel };
  }
  const matched = sync.models.find(
    (m) => m.id === modelPref || m.displayName.toLowerCase() === modelPref.toLowerCase(),
  );
  if (matched) {
    return {
      modeId: matched.id,
      modeCategory: matched.modeCategory || "MODE_CATEGORY_AUTO",
      thinkingLevel,
    };
  }
  return { modeId: modelPref, modeCategory: "MODE_CATEGORY_AUTO", thinkingLevel };
}

// Content-script → runtime.sendMessage goes to the background but may not reach
// extension pages (sidebar) directly in MV3. Relay *-stream deltas so the
// sidebar's onMessage listener receives them.
browser.runtime.onMessage.addListener((message: unknown) => {
  const msg = message as any;
  if (typeof msg?.__hoc !== "string" || !msg.__hoc.endsWith("-stream") || msg.__relayed) return undefined;
  browser.runtime.sendMessage({ ...msg, __relayed: true }).catch(() => {});
  return undefined;
});

browser.tabs.onRemoved.addListener((tabId) => {
  loadBgState().then((state) => {
    let changed = false;
    for (const key of Object.keys(state.appSessions)) {
      if (state.appSessions[key].tabId === tabId) {
        delete state.appSessions[key].tabId;
        changed = true;
      }
    }
    if (changed) saveBgState(state);
  }).catch(() => {});
});

// Session-mode generation for ALL tools. Uses BG3 HTTP streaming by default and
// falls back to gemini-driver.ts on protocol/http errors before deltas emit.
browser.runtime.onMessage.addListener((message: unknown) => {
  const msg = message as any;
  if (!msg || msg.__hoc !== "session-generate") return undefined;
  return runSessionGenerate(msg);
});

async function runSessionGenerate(msg: {
  provider: string; system: string; prompt: string; schemaText: string; tables: Table[];
  needsSchema: boolean; streamId?: string;
}): Promise<{ text: string } | { error: string } | { needsLogin: true }> {
  const state = await loadBgState();
  try {
    const settings = await getSettings();
    const transport = (settings as any).geminiSessionTransport as string | undefined;
    const schemaHash = msg.needsSchema ? hashSchema(msg.tables) : (state.sessionTurn?.schemaHash ?? "noschema");
    const sysHash = hashText(msg.system);

    const storeId = await activeCookieStoreId();

    if (transport !== "tab") {
      await ensureGeminiDnrRule();
      await syncGeminiCookieDnrRule(storeId);
      const sync = await getOrSyncSession(state, storeId);
      if (!sync) return { needsLogin: true };

      const sessionStoreKey = state.activeKey ?? "__default__";
      const appSess = state.appSessions[sessionStoreKey];
      const convSessionKey = appSess?.conversationId
        ? `http:${appSess.conversationId}`
        : `http:new:${sessionStoreKey}`;
      const { systemSent, schemaChanged, next } = decideTurn(state.sessionTurn, schemaHash, convSessionKey, sysHash);
      const promptText = buildSessionMessage({
        system: msg.system,
        systemSent,
        prompt: msg.prompt,
        schemaText: msg.schemaText,
        needsSchema: msg.needsSchema,
        schemaChanged,
        workspaceGuard: true,
      });
      const { modeId, modeCategory, thinkingLevel } = resolveModelSelection(sync, settings);
      const querySignature = await getQuerySignatureOverride();

      try {
        const res = await streamGeminiWeb({
          prompt: promptText,
          session: { bl: sync.bl, rpcPrefix: sync.rpcPrefix, xsrfToken: sync.xsrfToken },
          querySignature,
          modeId,
          modeCategory,
          thinkingLevel,
          conversationId: appSess?.conversationId,
          parentRequestId: appSess?.parentRequestId,
          parentResponseId: appSess?.parentResponseId,
          onDelta: msg.streamId
            ? (text) => {
                browser.runtime
                  .sendMessage({ __hoc: "gemini-stream", streamId: msg.streamId, text, __relayed: true })
                  .catch(() => {});
              }
            : undefined,
          onXsrfRefreshed: (tok) => {
            if (state.cachedSync) state.cachedSync.xsrfToken = tok;
          },
        });

        const finalConvId = res.conversationId || appSess?.conversationId;
        state.appSessions[sessionStoreKey] = {
          ...(appSess ?? {}),
          conversationId: finalConvId,
          parentRequestId: res.requestId || appSess?.parentRequestId,
          parentResponseId: res.responseId || appSess?.parentResponseId,
        };
        state.sessionTurn = {
          ...next,
          sessionKey: finalConvId ? `http:${finalConvId}` : convSessionKey,
        };
        await saveBgState(state);
        return { text: res.text };
      } catch (err: unknown) {
        if (err instanceof GeminiStreamError) {
          if (err.needsLogin) {
            state.cachedSync = null;
            await saveBgState(state);
            return { needsLogin: true };
          }
          if (err.code === "abort") return { error: err.message };
          if (transport === "http" || err.emittedDelta || (err.code !== "protocol" && err.code !== "http")) {
            return { error: err.message };
          }
        }
        if (transport === "http") {
          return { error: err instanceof Error ? err.message : String(err) };
        }
        // Fall back to gemini-driver.ts on protocol/http failure before deltas emit.
      }
    }

    const conn = connectorFor(msg.provider);
    const tabId = await ensureSessionTab(conn, state, storeId);
    const { systemSent, schemaChanged, next } = decideTurn(state.sessionTurn, schemaHash, `tab:${tabId}`, sysHash);
    const text = buildSessionMessage({
      system: msg.system,
      systemSent,
      prompt: msg.prompt,
      schemaText: msg.schemaText,
      needsSchema: msg.needsSchema,
      schemaChanged,
      workspaceGuard: true,
    });
    const res: any = await browser.tabs.sendMessage(tabId, {
      __hoc: conn.driveMsg,
      text,
      expectJson: false,
      streamId: msg.streamId,
    });
    if (res?.needsLogin) return { needsLogin: true };
    if (res?.error) return { error: res.error };
    state.sessionTurn = next;
    await saveBgState(state);
    return { text: res.text ?? "" };
  } catch (e: any) {
    return { error: String(e?.message ?? e) };
  }
}

// Prime a specific AppSheet app: bind a dedicated HTTP conversation (or tab
// fallback) and send the schema with app context.
browser.runtime.onMessage.addListener((message: unknown) => {
  const msg = message as any;
  if (!msg || msg.__hoc !== "session-prime-app") return undefined;
  return runSessionPrimeApp(msg);
});

async function runSessionPrimeApp(msg: {
  provider: string; appId: string; appName: string; schemaText: string; tables: Table[];
}): Promise<{ ok: true } | { error: string } | { needsLogin: true }> {
  const state = await loadBgState();
  try {
    const { provider, appId, appName, schemaText } = msg;
    const settings = await getSettings();
    const transport = (settings as any).geminiSessionTransport as string | undefined;
    const key = keyFor(provider, appId);
    if (state.activeKey !== key) {
      state.sessionTurn = null;
      state.activeKey = key;
    }
    const text = `AppSheet app: ${appName} (ID: ${appId})\n\nHere is the current app schema — use it for changesets and answers that follow:\n\n${schemaText}`;

    const storeId = await activeCookieStoreId();

    if (transport !== "tab") {
      await ensureGeminiDnrRule();
      await syncGeminiCookieDnrRule(storeId);
      const sync = await getOrSyncSession(state, storeId);
      if (!sync) return { needsLogin: true };
      const prev = state.appSessions[key];
      const { modeId, modeCategory, thinkingLevel } = resolveModelSelection(sync, settings);
      const querySignature = await getQuerySignatureOverride();

      try {
        const res = await streamGeminiWeb({
          prompt: text,
          session: { bl: sync.bl, rpcPrefix: sync.rpcPrefix, xsrfToken: sync.xsrfToken },
          querySignature,
          modeId,
          modeCategory,
          thinkingLevel,
          conversationId: prev?.conversationId,
          parentRequestId: prev?.parentRequestId,
          parentResponseId: prev?.parentResponseId,
          onXsrfRefreshed: (tok) => {
            if (state.cachedSync) state.cachedSync.xsrfToken = tok;
          },
        });
        const convId = res.conversationId || prev?.conversationId;
        state.appSessions[key] = {
          ...(prev ?? {}),
          conversationId: convId,
          parentRequestId: res.requestId || prev?.parentRequestId,
          parentResponseId: res.responseId || prev?.parentResponseId,
        };
        state.sessionTurn = {
          sent: [],
          schemaHash: hashSchema(msg.tables),
          sessionKey: convId ? `http:${convId}` : `http:new:${key}`,
        };
        await saveBgState(state);
        return { ok: true };
      } catch (err: unknown) {
        if (err instanceof GeminiStreamError) {
          if (err.needsLogin) {
            state.cachedSync = null;
            await saveBgState(state);
            return { needsLogin: true };
          }
          if (err.code === "abort") return { error: err.message };
          if (transport === "http" || (err.code !== "protocol" && err.code !== "http")) return { error: err.message };
        }
        if (transport === "http") return { error: err instanceof Error ? err.message : String(err) };
      }
    }

    const conn = connectorFor(provider);
    const tabId = await ensureSessionTabForApp(conn, appId, state, storeId);
    const res: any = await browser.tabs.sendMessage(tabId, { __hoc: conn.driveMsg, text, expectJson: false });
    if (res?.needsLogin) return { needsLogin: true };
    if (res?.error) return { error: res.error };

    let tab = await browser.tabs.get(tabId).catch(() => null);
    if (!tab?.url || !conn.isConvoUrl(tab.url)) {
      await new Promise<void>((r) => setTimeout(r, 600));
      tab = await browser.tabs.get(tabId).catch(() => null);
    }
    if (tab?.url && conn.isConvoUrl(tab.url)) {
      state.appSessions[key] = { ...(state.appSessions[key] ?? {}), chatUrl: tab.url, tabId };
    }
    state.sessionTurn = { sent: [], schemaHash: hashSchema(msg.tables), sessionKey: `tab:${tabId}` };
    await saveBgState(state);
    return { ok: true };
  } catch (e: any) {
    return { error: String(e?.message ?? e) };
  }
}

// Switch the active app without re-priming (sidebar detected an app change).
// Returns hasSession=true when a stored conversation exists for this app.
browser.runtime.onMessage.addListener((message: unknown) => {
  const msg = message as any;
  if (!msg || msg.__hoc !== "session-switch-app") return undefined;
  return (async () => {
    const state = await loadBgState();
    const key = keyFor(msg.provider, msg.appId);
    const sess = state.appSessions[key];
    const hasSession = Boolean(sess?.conversationId || sess?.chatUrl);
    if (state.activeKey !== key) {
      state.sessionTurn = null;
      state.activeKey = key;
      await saveBgState(state);
    }
    return { ok: true, hasSession };
  })();
});

// Reset the stored conversation for an app (e.g. user clicked "New chat").
browser.runtime.onMessage.addListener((message: unknown) => {
  const msg = message as any;
  if (!msg || msg.__hoc !== "session-reset-app") return undefined;
  return (async () => {
    const state = await loadBgState();
    const key = msg.appId ? keyFor(msg.provider || "gemini", msg.appId) : "__default__";
    delete state.appSessions[key];
    if (state.activeKey === key || !msg.appId) state.sessionTurn = null;
    await saveBgState(state);
    return { ok: true };
  })();
});

// Sign-in + status for session mode (settings UI). Carries the provider.
browser.runtime.onMessage.addListener((message: unknown) => {
  const msg = message as any;
  if (msg?.__hoc === "session-signin") return sessionSignin(msg.provider);
  if (msg?.__hoc === "session-status") return sessionStatus(msg.provider);
  return undefined;
});

/** Open (or focus) gemini.google.com/app in the active Space/container. */
async function sessionSignin(provider: string): Promise<{ ok: true }> {
  const conn = connectorFor(provider);
  const targetStore = await activeCookieStoreId();
  const tabs = await queryTabsInStore(conn.hostGlob, targetStore);
  if (tabs[0]?.id != null) await browser.tabs.update(tabs[0].id, { active: true });
  else await createTabInStore(conn.newChatUrl, true, targetStore);
  return { ok: true };
}

/** Report whether the user is signed in (via HTTP sync unless tab-only, falling back to tab probe). */
async function sessionStatus(
  provider: string,
): Promise<{ signedIn: boolean; hasTab: boolean; models?: GeminiModelInfo[] }> {
  const state = await loadBgState();
  const settings = await getSettings();
  const transport = (settings as any).geminiSessionTransport as string | undefined;
  const storeId = await activeCookieStoreId();

  if (transport !== "tab") {
    try {
      await ensureGeminiDnrRule();
      await syncGeminiCookieDnrRule(storeId);
      const synced = await syncGeminiSession();
      if (synced.signedIn) {
        state.cachedSync = {
          at: synced.at,
          bl: synced.bl,
          fSid: synced.fSid,
          rpcPrefix: synced.rpcPrefix,
          xsrfToken: synced.xsrfToken,
          models: synced.models,
          syncedAt: Date.now(),
          cookieStoreId: storeId,
        };
        await saveBgState(state);
        return { signedIn: true, hasTab: false, models: synced.models };
      }
    } catch {
      // fall back to probing an existing tab
    }
  }

  const conn = connectorFor(provider);
  const tabs = await queryTabsInStore(conn.hostGlob, storeId);
  const id = tabs[0]?.id;
  if (id == null) return { signedIn: false, hasTab: false };
  try {
    const res: any = await browser.tabs.sendMessage(id, { __hoc: conn.statusMsg });
    return { signedIn: !!res?.signedIn, hasTab: true };
  } catch {
    return { signedIn: false, hasTab: true };
  }
}
