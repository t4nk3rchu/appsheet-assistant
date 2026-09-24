import { describe, it, expect, vi, beforeEach } from "vitest";

const sendMessage = vi.fn().mockResolvedValue(undefined);
const query = vi.fn().mockResolvedValue([{ id: 42 }]);
const create = vi.fn();
const get = vi.fn();
const update = vi.fn();
const toggle = vi.fn();
let onActionClicked: () => void;
const onMessageListeners: Array<(msg: any) => any> = [];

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
    runtime: { onMessage: { addListener: (fn: any) => onMessageListeners.push(fn) } },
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

describe("background Gemini Gem Link (session-prime-app)", () => {
  const GEM = "https://gemini.google.com/gem/G1?usp=sharing";
  let tabs: Record<number, { id: number; url: string }>;
  const prime = (appId: string) =>
    dispatchMessage({ __hoc: "session-prime-app", provider: "gemini", appId, appName: appId, schemaText: "S", tables: [] });

  beforeEach(async () => {
    vi.clearAllMocks();
    getSettings.mockResolvedValue({ provider: "gemini", geminiAuthMode: "session", geminiGemUrl: GEM, apiKeys: {}, baseUrls: {} });
    tabs = { 7: { id: 7, url: "https://gemini.google.com/gem/G1/convoA" } }; // showing ANOTHER app's conversation
    get.mockImplementation(async (id: number) => tabs[id]);
    query.mockImplementation(async ({ url }: { url: string }) =>
      Object.values(tabs).filter((t) => t.url.startsWith(url.replace(/\*$/, ""))));
    await import("../src/background/index");
  });

  it("navigates a tab showing another app's conversation to the Gem before sending", async () => {
    update.mockImplementation(async (id: number, { url }: { url: string }) => { tabs[id].url = url; });
    sendMessage.mockImplementation(async () => { tabs[7].url = "https://gemini.google.com/gem/G1/convoB"; return { text: "ok" }; });
    const res = await prime("appB");
    expect(update).toHaveBeenCalledWith(7, { url: GEM });
    expect(res).toEqual({ ok: true });
  });

  it("errors, without sending, when signed-out Gemini redirects the Gem to plain chat", async () => {
    update.mockImplementation(async (id: number) => { tabs[id].url = "https://gemini.google.com/app"; });
    const res = await prime("appC");
    expect(sendMessage).not.toHaveBeenCalled();
    expect(res.error).toMatch(/Couldn't open your Gem/);
  });
});
