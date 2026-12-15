import { describe, it, expect, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import {
  ensureGeminiDnrRule,
  GEMINI_DNR_COOKIE_RULE_ID,
  GEMINI_DNR_COOKIE_URL_FILTER,
  GEMINI_DNR_RULE_ID,
  GEMINI_DNR_URL_FILTER,
  syncGeminiCookieDnrRule,
} from "../src/background/dnr-gemini";

describe("ensureGeminiDnrRule", () => {
  it("registers an idempotent session rule scoped to BardChatUi and tabIds [-1]", async () => {
    const updateSessionRules = vi.fn().mockResolvedValue(undefined);
    const ok = await ensureGeminiDnrRule({ updateSessionRules });

    expect(ok).toBe(true);
    expect(updateSessionRules).toHaveBeenCalledTimes(1);
    const arg = updateSessionRules.mock.calls[0][0];
    expect(arg.removeRuleIds).toEqual([GEMINI_DNR_RULE_ID]);
    expect(arg.addRules).toHaveLength(1);
    const rule = arg.addRules[0];
    expect(rule.id).toBe(GEMINI_DNR_RULE_ID);
    expect(rule.condition).toEqual({
      urlFilter: GEMINI_DNR_URL_FILTER,
      tabIds: [-1],
      resourceTypes: ["xmlhttprequest", "other"],
    });
    expect(rule.condition.initiatorDomains).toBeUndefined();
    expect(rule.action.requestHeaders).toEqual([
      { header: "Origin", operation: "set", value: "https://gemini.google.com" },
      { header: "Referer", operation: "set", value: "https://gemini.google.com/" },
    ]);
  });

  it("warns and returns false gracefully when declarativeNetRequest is unavailable or throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await ensureGeminiDnrRule({})).toBe(false);
      expect(
        await ensureGeminiDnrRule({
          updateSessionRules: vi.fn().mockRejectedValue(new Error("blocked")),
        }),
      ).toBe(false);
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });
});

describe("syncGeminiCookieDnrRule", () => {
  it("sets container Cookie header on tabIds [-1] when container has Gemini cookies", async () => {
    const updateSessionRules = vi.fn().mockResolvedValue(undefined);
    const getAll = vi.fn().mockResolvedValue([
      { name: "__Secure-1PSID", value: "sid123" },
      { name: "NID", value: "nid456" },
    ]);

    const ok = await syncGeminiCookieDnrRule("firefox-container-2", {
      dnrApi: { updateSessionRules },
      cookiesApi: { getAll },
    });

    expect(ok).toBe(true);
    expect(getAll).toHaveBeenCalledWith({
      url: "https://gemini.google.com/",
      storeId: "firefox-container-2",
    });
    expect(updateSessionRules).toHaveBeenCalledWith({
      removeRuleIds: [GEMINI_DNR_COOKIE_RULE_ID],
      addRules: [
        {
          id: GEMINI_DNR_COOKIE_RULE_ID,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [{ header: "Cookie", operation: "set", value: "__Secure-1PSID=sid123; NID=nid456" }],
          },
          condition: {
            urlFilter: GEMINI_DNR_COOKIE_URL_FILTER,
            tabIds: [-1],
            resourceTypes: ["xmlhttprequest", "other"],
          },
        },
      ],
    });
  });

  it("removes Cookie header in a logged-out container to prevent default-container cookie bleed", async () => {
    const updateSessionRules = vi.fn().mockResolvedValue(undefined);
    const getAll = vi.fn().mockResolvedValue([]);

    const ok = await syncGeminiCookieDnrRule("firefox-container-3", {
      dnrApi: { updateSessionRules },
      cookiesApi: { getAll },
    });

    expect(ok).toBe(true);
    expect(updateSessionRules).toHaveBeenCalledWith({
      removeRuleIds: [GEMINI_DNR_COOKIE_RULE_ID],
      addRules: [
        expect.objectContaining({
          id: GEMINI_DNR_COOKIE_RULE_ID,
          action: {
            type: "modifyHeaders",
            requestHeaders: [{ header: "Cookie", operation: "remove" }],
          },
        }),
      ],
    });
  });

  it("clears the cookie DNR rule when using firefox-default or undefined", async () => {
    const updateSessionRules = vi.fn().mockResolvedValue(undefined);
    expect(await syncGeminiCookieDnrRule("firefox-default", { dnrApi: { updateSessionRules } })).toBe(true);
    expect(await syncGeminiCookieDnrRule(undefined, { dnrApi: { updateSessionRules } })).toBe(true);
    expect(updateSessionRules).toHaveBeenNthCalledWith(1, { removeRuleIds: [GEMINI_DNR_COOKIE_RULE_ID] });
    expect(updateSessionRules).toHaveBeenNthCalledWith(2, { removeRuleIds: [GEMINI_DNR_COOKIE_RULE_ID] });
  });
});
