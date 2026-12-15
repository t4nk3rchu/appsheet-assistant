// src/background/dnr-gemini.ts — Scoped MV3 declarativeNetRequest session rules
// for background fetches to gemini.google.com (Origin/Referer + optional container Cookie).
import browser from "webextension-polyfill";
import { GEMINI_ORIGIN } from "../lib/gemini-web-protocol";

export const GEMINI_DNR_RULE_ID = 52501;
export const GEMINI_DNR_URL_FILTER = `${GEMINI_ORIGIN}/_/BardChatUi/*`;
export const GEMINI_DNR_COOKIE_RULE_ID = 52502;
export const GEMINI_DNR_COOKIE_URL_FILTER = `${GEMINI_ORIGIN}/*`;

export interface DnrApiLike {
  updateSessionRules?: (opts: {
    removeRuleIds?: number[];
    addRules?: Array<Record<string, unknown>>;
  }) => Promise<void> | void;
}

export interface CookiesApiLike {
  getAll?: (details: { url: string; storeId?: string }) => Promise<Array<{ name: string; value: string }>>;
}

function resolveDnrApi(dnrApi?: DnrApiLike): DnrApiLike | undefined {
  return (
    dnrApi ??
    ((browser as unknown as { declarativeNetRequest?: DnrApiLike }).declarativeNetRequest ??
      (globalThis as unknown as { chrome?: { declarativeNetRequest?: DnrApiLike } }).chrome
        ?.declarativeNetRequest)
  );
}

/**
 * Register a session-only header rewrite rule for background/extension non-tab
 * requests (`tabIds: [-1]`, i.e. `tabs.TAB_ID_NONE`) to Gemini BardChatUi RPCs.
 * Never uses `initiatorDomains: [runtimeId]` because Firefox's `runtime.id` is
 * the Gecko addon ID rather than the `moz-extension://<uuid>` host.
 */
export async function ensureGeminiDnrRule(dnrApi?: DnrApiLike): Promise<boolean> {
  const dnr = resolveDnrApi(dnrApi);
  if (!dnr?.updateSessionRules) {
    console.warn("[dnr-gemini] declarativeNetRequest.updateSessionRules unavailable");
    return false;
  }

  try {
    await dnr.updateSessionRules({
      removeRuleIds: [GEMINI_DNR_RULE_ID],
      addRules: [
        {
          id: GEMINI_DNR_RULE_ID,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [
              { header: "Origin", operation: "set", value: GEMINI_ORIGIN },
              { header: "Referer", operation: "set", value: `${GEMINI_ORIGIN}/` },
            ],
          },
          condition: {
            urlFilter: GEMINI_DNR_URL_FILTER,
            // TAB_ID_NONE (-1) restricts the rule strictly to non-tab extension
            // background requests without touching any open web tab traffic.
            tabIds: [-1],
            resourceTypes: ["xmlhttprequest", "other"],
          },
        },
      ],
    });
    return true;
  } catch (err) {
    console.warn("[dnr-gemini] Failed to install session DNR rule:", err);
    return false;
  }
}

/**
 * Scope background `fetch` requests (`tabIds: [-1]`) to a specific Firefox/Zen
 * container's Gemini cookies via DNR `Cookie` header injection.
 * When `cookieStoreId` is absent or `"firefox-default"`, removes the override
 * so the browser's default cookie jar is used directly.
 */
export async function syncGeminiCookieDnrRule(
  cookieStoreId?: string,
  deps?: { dnrApi?: DnrApiLike; cookiesApi?: CookiesApiLike },
): Promise<boolean> {
  const dnr = resolveDnrApi(deps?.dnrApi);
  if (!dnr?.updateSessionRules) return false;

  if (!cookieStoreId || cookieStoreId === "firefox-default") {
    try {
      await dnr.updateSessionRules({ removeRuleIds: [GEMINI_DNR_COOKIE_RULE_ID] });
      return true;
    } catch (err) {
      console.warn("[dnr-gemini] Failed to clear cookie DNR rule:", err);
      return false;
    }
  }

  const cookiesApi =
    deps?.cookiesApi ?? (browser.cookies as unknown as CookiesApiLike | undefined);
  if (!cookiesApi?.getAll) return false;

  try {
    const cookies = await cookiesApi.getAll({ url: `${GEMINI_ORIGIN}/`, storeId: cookieStoreId });
    const headerValue = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const requestHeader = headerValue
      ? { header: "Cookie", operation: "set", value: headerValue }
      : { header: "Cookie", operation: "remove" };

    await dnr.updateSessionRules({
      removeRuleIds: [GEMINI_DNR_COOKIE_RULE_ID],
      addRules: [
        {
          id: GEMINI_DNR_COOKIE_RULE_ID,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [requestHeader],
          },
          condition: {
            urlFilter: GEMINI_DNR_COOKIE_URL_FILTER,
            tabIds: [-1],
            resourceTypes: ["xmlhttprequest", "other"],
          },
        },
      ],
    });
    return true;
  } catch (err) {
    console.warn("[dnr-gemini] Failed to sync container cookie DNR rule:", err);
    return false;
  }
}
