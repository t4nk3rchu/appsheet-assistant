// tests/storage.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";
const store: any = {};
vi.mock("webextension-polyfill", () => ({
  default: {
    storage: { local: {
      get: async (k: string) => ({ [k]: store[k] }),
      set: async (o: any) => Object.assign(store, o),
    } },
  },
}));
import { getSettings, saveSettings, getChatHistory, saveChatHistory, clearChatHistory } from "../src/lib/storage";

describe("storage settings", () => {
  beforeEach(() => { for (const k in store) delete store[k]; });
  it("returns defaults when empty", async () => {
    const s = await getSettings();
    expect(s.provider).toBe("gemini");
    expect(s.darkMode).toBe(false);
    expect(s.apiKeys).toEqual({});
    expect(s.geminiWebModel).toBe("auto-best");
    expect(s.geminiWebEffort).toBe("auto");
    expect(s.geminiSessionTransport).toBe("auto");
  });
  it("merges a patch on save", async () => {
    await saveSettings({ provider: "deepseek", apiKeys: { deepseek: "sk-x" } });
    const s = await getSettings();
    expect(s.provider).toBe("deepseek");
    expect(s.apiKeys.deepseek).toBe("sk-x");
    expect(s.darkMode).toBe(false); // untouched default preserved
  });
  it("drops removed claude.ai and legacy geminiGemUrl settings", async () => {
    store.settings = { claudeAuthMode: "session", geminiGemUrl: "https://gemini.google.com/gem/old" };
    const s: any = await getSettings();
    expect(s.claudeAuthMode).toBeUndefined();
    expect(s.claudeSkillSource).toBeUndefined();
    expect(s.geminiGemUrl).toBeUndefined();
  });
});

describe("storage chat history", () => {
  beforeEach(() => { for (const k in store) delete store[k]; });
  it("saves, reads, caps at 50 messages, and clears per-app chat history", async () => {
    const turns = Array.from({ length: 60 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      text: `msg-${i}`,
    }));
    await saveChatHistory("app1", turns);
    const loaded = await getChatHistory("app1");
    expect(loaded).toHaveLength(50);
    expect(loaded[0].text).toBe("msg-10");
    expect(loaded[49].text).toBe("msg-59");

    await clearChatHistory("app1");
    expect(await getChatHistory("app1")).toEqual([]);
  });
});
