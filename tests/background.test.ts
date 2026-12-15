import { describe, it, expect, vi, beforeEach } from "vitest";
import { GeminiStreamError } from "../src/lib/gemini-web-stream";

const sendMessage = vi.fn().mockResolvedValue(undefined);
const runtimeSendMessage = vi.fn().mockResolvedValue(undefined);
const query = vi.fn().mockResolvedValue([{ id: 42 }]);
const create = vi.fn();
const get = vi.fn();
const update = vi.fn();
const toggle = vi.fn();
let onActionClicked: () => void;
const onMessageListeners: Array<(msg: any) => any> = [];
let sessionStore: Record<string, any> = {};
let localStore: Record<string, any> = {};

/**
 * The real browser fans a message out to every registered onMessage
 * listener. Mirror that here: dispatch to all listeners and return the
 * first result that isn't undefined (undefined means "not handled").
 */
async function dispatchMessage(msg: any): Promise<any> {
  for (const listener of onMessageListeners) {
    const result = listener(msg);
    if (result !== undefined) return result;
  }
  return undefined;
}

vi.mock("webextension-polyfill", () => ({
  default: {
    action: { onClicked: { addListener: (fn: any) => (onActionClicked = fn) } },
    sidebarAction: { toggle },
    storage: {
      local: {
        get: vi.fn(async (k: string) => ({ [k]: localStore[k] })),
        set: vi.fn(async (obj: Record<string, any>) => {
          Object.assign(localStore, obj);
        }),
      },
      session: {
        get: vi.fn(async (k: string) => ({ [k]: sessionStore[k] })),
        set: vi.fn(async (obj: Record<string, any>) => {
          Object.assign(sessionStore, obj);
        }),
      },
    },
    tabs: {
      query,
      sendMessage,
      create,
      get,
      update,
      // Tabs "finish loading" immediately.
      onUpdated: { addListener: (fn: any) => fn(7, { status: "complete" }), removeListener: vi.fn() },
      onRemoved: { addListener: vi.fn() },
    },
    runtime: {
      sendMessage: runtimeSendMessage,
      onMessage: { addListener: (fn: any) => onMessageListeners.push(fn) },
    },
  },
}));

const getSettings = vi.fn();
vi.mock("../src/lib/storage", () => ({
  getSettings: () => getSettings(),
}));

const complete = vi.fn();
const getProvider = vi.fn((_id: string) => ({ complete }));
vi.mock("../src/lib/providers", () => ({
  getProvider: (id: string) => getProvider(id),
}));

const ensureGeminiDnrRule = vi.fn().mockResolvedValue(true);
const syncGeminiCookieDnrRule = vi.fn().mockResolvedValue(true);
vi.mock("../src/background/dnr-gemini", () => ({
  ensureGeminiDnrRule: () => ensureGeminiDnrRule(),
  syncGeminiCookieDnrRule: (storeId?: string) => syncGeminiCookieDnrRule(storeId),
}));

const syncGeminiSession = vi.fn();
vi.mock("../src/lib/gemini-web-sync", () => ({
  syncGeminiSession: () => syncGeminiSession(),
}));

const streamGeminiWeb = vi.fn();
vi.mock("../src/lib/gemini-web-stream", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/gemini-web-stream")>("../src/lib/gemini-web-stream");
  return {
    ...actual,
    streamGeminiWeb: (opts: any) => streamGeminiWeb(opts),
  };
});

describe("background toolbar action", () => {
  beforeEach(() => vi.clearAllMocks());
  it("toggles the sidebar on toolbar-icon click (Firefox)", async () => {
    await import("../src/background/index");
    onActionClicked();
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});

describe("background run-completion", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    getSettings.mockResolvedValue({
      provider: "deepseek",
      apiKeys: { deepseek: "sk-test" },
      baseUrls: { deepseek: "https://custom.example" },
      darkMode: false,
    });
    complete.mockResolvedValue("OUT");
    await import("../src/background/index");
  });

  it("resolves { text } from the provider, using apiKey/baseUrl from settings", async () => {
    const res = await dispatchMessage({ __hoc: "run-completion", system: "s", prompt: "p" });
    expect(getProvider).toHaveBeenCalledWith("deepseek");
    expect(complete).toHaveBeenCalledWith({
      system: "s",
      prompt: "p",
      apiKey: "sk-test",
      baseUrl: "https://custom.example",
    });
    expect(res).toEqual({ text: "OUT" });
  });

  it("resolves { error } when the provider rejects", async () => {
    complete.mockRejectedValue(new Error("boom"));
    const res = await dispatchMessage({ __hoc: "run-completion", system: "s", prompt: "p" });
    expect(res).toEqual({ error: "boom" });
  });
});

describe("background Gemini Web HTTP streaming & fallback", () => {
  const MODELS = [{ id: "m_neon", displayName: "4 Neon", description: "", modeCategory: "MODE_CATEGORY_THINKING" }];

  beforeEach(async () => {
    vi.clearAllMocks();
    sessionStore = {};
    localStore = {};
    getSettings.mockResolvedValue({
      provider: "gemini",
      geminiAuthMode: "session",
      apiKeys: {},
      baseUrls: {},
    });
    syncGeminiSession.mockResolvedValue({
      signedIn: true,
      at: "at_1",
      bl: "bl_1",
      fSid: "fsid_1",
      rpcPrefix: "/_/BardChatUi",
      xsrfToken: "xsrf_1",
      models: MODELS,
    });
    query.mockResolvedValue([]);
    await import("../src/background/index");
  });

  it("streams tabless HTTP deltas via session-generate with zero Gemini tabs open", async () => {
    streamGeminiWeb.mockImplementation(async (opts: any) => {
      opts.onDelta?.("Par");
      opts.onDelta?.("Partial done");
      return {
        text: "Partial done",
        thoughts: [],
        conversationId: "c_http_1",
        requestId: "r_1",
        responseId: "rc_1",
        modelAttributionName: "",
      };
    });

    const res = await dispatchMessage({
      __hoc: "session-generate",
      provider: "gemini",
      system: "SYS",
      prompt: "Ask something",
      schemaText: "",
      tables: [],
      needsSchema: false,
      streamId: "s_123",
    });

    expect(ensureGeminiDnrRule).toHaveBeenCalled();
    expect(syncGeminiCookieDnrRule).toHaveBeenCalled();
    expect(query).not.toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringContaining("gemini.google.com") }));
    expect(create).not.toHaveBeenCalled();
    expect(runtimeSendMessage).toHaveBeenCalledWith({
      __hoc: "gemini-stream",
      streamId: "s_123",
      text: "Par",
      __relayed: true,
    });
    expect(runtimeSendMessage).toHaveBeenCalledWith({
      __hoc: "gemini-stream",
      streamId: "s_123",
      text: "Partial done",
      __relayed: true,
    });
    expect(res).toEqual({ text: "Partial done" });
  });

  it("persists per-app conversationId in storage.local across prime, switch-app, and reset", async () => {
    streamGeminiWeb.mockResolvedValue({
      text: "Primed",
      thoughts: [],
      conversationId: "c_appA",
      requestId: "r_a1",
      responseId: "rc_a1",
      modelAttributionName: "",
    });

    const primeRes = await dispatchMessage({
      __hoc: "session-prime-app",
      provider: "gemini",
      appId: "appA",
      appName: "Orders",
      schemaText: "S",
      tables: [],
    });
    expect(primeRes).toEqual({ ok: true });
    expect(localStore.geminiWebAppSessions.appSessions["gemini:appA"]).toMatchObject({
      conversationId: "c_appA",
      parentRequestId: "r_a1",
      parentResponseId: "rc_a1",
    });

    const swB = await dispatchMessage({ __hoc: "session-switch-app", provider: "gemini", appId: "appB" });
    expect(swB).toEqual({ ok: true, hasSession: false });

    const swA = await dispatchMessage({ __hoc: "session-switch-app", provider: "gemini", appId: "appA" });
    expect(swA).toEqual({ ok: true, hasSession: true });

    const resetRes = await dispatchMessage({ __hoc: "session-reset-app", provider: "gemini", appId: "appA" });
    expect(resetRes).toEqual({ ok: true });

    const swAAfter = await dispatchMessage({ __hoc: "session-switch-app", provider: "gemini", appId: "appA" });
    expect(swAAfter).toEqual({ ok: true, hasSession: false });
  });

  it("falls back to gemini-driver.ts on protocol error before deltas, but never on needsLogin", async () => {
    streamGeminiWeb.mockRejectedValueOnce(new GeminiStreamError("protocol", "schema drifted", { emittedDelta: false }));
    query.mockImplementation(async (q: any) =>
      String(q?.url ?? "").includes("gemini.google.com")
        ? [{ id: 7, url: "https://gemini.google.com/app" }]
        : [],
    );
    sendMessage.mockResolvedValueOnce({ text: "from tab fallback" });

    const fallbackRes = await dispatchMessage({
      __hoc: "session-generate",
      provider: "gemini",
      system: "SYS",
      prompt: "hello",
      schemaText: "",
      tables: [],
      needsSchema: false,
    });
    expect(sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({ __hoc: "gemini-drive" }));
    expect(fallbackRes).toEqual({ text: "from tab fallback" });

    sendMessage.mockClear();
    streamGeminiWeb.mockRejectedValueOnce(new GeminiStreamError("auth", "1061", { needsLogin: true }));
    const authRes = await dispatchMessage({
      __hoc: "session-generate",
      provider: "gemini",
      system: "SYS",
      prompt: "hello",
      schemaText: "",
      tables: [],
      needsSchema: false,
    });
    expect(authRes).toEqual({ needsLogin: true });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("reports signedIn and live models via tabless session-status", async () => {
    const res = await dispatchMessage({ __hoc: "session-status", provider: "gemini" });
    expect(res).toEqual({ signedIn: true, hasTab: false, models: MODELS });
  });

  it("opens session-signin in active Space container for both tab and http/auto modes", async () => {
    create.mockResolvedValue({ id: 99 });
    query.mockImplementation(async (q: any) => {
      if (q.active) return [{ id: 1, cookieStoreId: "firefox-container-2" }];
      return [];
    });

    for (const transport of ["tab", "auto", "http"] as const) {
      create.mockClear();
      getSettings.mockResolvedValueOnce({
        provider: "gemini",
        geminiAuthMode: "session",
        geminiSessionTransport: transport,
        apiKeys: {},
        baseUrls: {},
      });
      await dispatchMessage({ __hoc: "session-signin", provider: "gemini" });
      expect(create).toHaveBeenCalledWith({
        url: "https://gemini.google.com/app",
        active: true,
        cookieStoreId: "firefox-container-2",
      });
    }
  });
});
