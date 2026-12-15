// src/content/gemini-sniffer.ts — MAIN-world passive observer on gemini.google.com.
// Captures rotated persistedQueryId (querySignature) and rpcPrefix from outgoing
// executeSubscription fetches and relays only those protocol fields to gemini-driver.ts.
import { extractProtocolFromFetch } from "../lib/gemini-web-protocol";

declare global {
  interface Window {
    __hocGeminiSnifferInstalled?: boolean;
  }
}

if (typeof window !== "undefined" && !window.__hocGeminiSnifferInstalled && typeof window.fetch === "function") {
  window.__hocGeminiSnifferInstalled = true;
  const origFetch = window.fetch.bind(window);
  window.fetch = function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    try {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      const bodyText = typeof init?.body === "string" ? init.body : undefined;
      const hint = extractProtocolFromFetch(url, bodyText);
      if (hint?.querySignature) {
        window.postMessage(
          {
            __hoc: "gemini-protocol-hint",
            querySignature: hint.querySignature,
            rpcPrefix: hint.rpcPrefix,
          },
          "https://gemini.google.com",
        );
      }
    } catch {
      // Never interfere with Gemini page fetches.
    }
    return origFetch(input, init);
  };
}
