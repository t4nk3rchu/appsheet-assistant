import { describe, it, expect, vi } from "vitest";
import {
  buildExecuteSubscriptionBody,
  buildExt525001261Bin,
  buildRpcEndpoints,
  normalizeRpcPrefix,
  stripXssiPrefix,
} from "../src/lib/gemini-web-protocol";
import {
  DEFAULT_FALLBACK_MODELS,
  fetchGraphqlXsrf,
  fetchLiveModels,
  parseOtAQ7bModels,
  parseWizGlobalData,
  syncGeminiSession,
} from "../src/lib/gemini-web-sync";

describe("gemini-web-protocol", () => {
  it("normalizes RPC prefixes and builds endpoints", () => {
    expect(normalizeRpcPrefix()).toBe("/_/BardChatUi");
    expect(normalizeRpcPrefix("/u/2/_/BardChatUi/")).toBe("/u/2/_/BardChatUi");
    expect(normalizeRpcPrefix("https://bad.example/foo")).toBe("/_/BardChatUi");

    const ep = buildRpcEndpoints("/u/1/_/BardChatUi");
    expect(ep.xsrfUrl).toBe("https://gemini.google.com/u/1/_/BardChatUi/graphql/xsrfToken");
    expect(ep.gqlSubUrl).toBe(
      "https://gemini.google.com/u/1/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription",
    );
    expect(ep.batchexecuteUrl).toBe("https://gemini.google.com/u/1/_/BardChatUi/data/batchexecute");
  });

  it("strips Google anti-XSSI prefix when present", () => {
    expect(stripXssiPrefix(")]}'\n{\"ok\":true}")).toBe('{"ok":true}');
    expect(stripXssiPrefix('[{"a":1}]')).toBe('[{"a":1}]');
  });

  it("encodes x-goog-ext-525001261-bin protobuf header without dependencies", () => {
    const b64 = buildExt525001261Bin({
      bl: "boq_test_bl",
      locale: "en-US",
      timezone: "Asia/Ho_Chi_Minh",
      modeCategoryNum: 3,
      thinkingLevelNum: 4,
      modeId: "mode_4_neon",
      requestUuid: "11111111-2222-3333-4444-555555555555",
    });

    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const ascii = new TextDecoder().decode(bytes);
    expect(bytes[0]).toBe(0x08); // field 1 varint tag
    expect(bytes[1]).toBe(0x01);
    expect(ascii).toContain("mode_4_neon");
    expect(ascii).toContain("en-US");
    expect(ascii).toContain("boq_test_bl");
    expect(ascii).toContain("Asia/Ho_Chi_Minh");
    expect(ascii).toContain("11111111-2222-3333-4444-555555555555");
    // modeCategoryNum = 3 (field 15 -> tag (15<<3)|0 = 0x78, value 0x03)
    const f15 = bytes.findIndex((b, i) => b === 0x78 && bytes[i + 1] === 0x03);
    expect(f15).toBeGreaterThan(-1);
    // thinkingLevelNum = 4 (field 16 -> tag (16<<3)|0 = 0x80 0x01, value 0x04)
    const f16 = bytes.findIndex((b, i) => b === 0x80 && bytes[i + 1] === 0x01 && bytes[i + 2] === 0x04);
    expect(f16).toBeGreaterThan(-1);
  });

  it("builds STANDARD_WEB_CHAT executeSubscription body with optional continuation identifiers", () => {
    const fresh = buildExecuteSubscriptionBody({
      prompt: "hello",
      clientTurnId: "turn-1",
      modeId: "m1",
      modeCategory: "MODE_CATEGORY_PRO",
      thinkingLevel: "THINKING_LEVEL_MEDIUM",
    });
    const reqFresh = (fresh.variables as any).input.request;
    expect(reqFresh.isAgentChat).toBe(false);
    expect(reqFresh.userSelectedFeatureMode).toBeUndefined();
    expect(reqFresh.requestedModeId).toBe("m1");
    expect(reqFresh.requestedModeCategory).toBe("MODE_CATEGORY_PRO");
    expect(reqFresh.requestedThinkingLevel).toBe("THINKING_LEVEL_MEDIUM");
    expect(reqFresh.identifiers).toEqual({});

    const cont = buildExecuteSubscriptionBody({
      prompt: "follow-up",
      clientTurnId: "turn-2",
      conversationId: "c_123",
      parentRequestId: "r_1",
      parentResponseId: "rc_1",
    });
    expect((cont.variables as any).input.request.identifiers).toEqual({
      conversationId: "c_123",
      parentRequestId: "r_1",
      parentResponseId: "rc_1",
    });
  });
});

describe("gemini-web-sync", () => {
  it("parses WIZ_global_data even with nested braces and escaped quotes", () => {
    const html = `<html><script>window.WIZ_global_data = {"SNlM0e":"at_tok","cfb2h":"bl_1","FdrFJe":"999","extra":"{braced \\"quote\\"}"};</script></html>`;
    const wiz = parseWizGlobalData(html);
    expect(wiz).toMatchObject({ SNlM0e: "at_tok", cfb2h: "bl_1", FdrFJe: "999" });
  });

  it("fetchGraphqlXsrf accepts plain text token and rejects HTML error pages", async () => {
    const okFetch = vi.fn().mockResolvedValue(new Response("xsrf_abc123\n", { status: 200 }));
    expect(await fetchGraphqlXsrf("/_/BardChatUi", okFetch as any)).toBe("xsrf_abc123");
    expect(okFetch).toHaveBeenCalledWith(
      "https://gemini.google.com/_/BardChatUi/graphql/xsrfToken",
      expect.objectContaining({ method: "GET", credentials: "include" }),
    );

    const htmlFetch = vi.fn().mockResolvedValue(new Response("<html>Error</html>", { status: 200 }));
    expect(await fetchGraphqlXsrf("/_/BardChatUi", htmlFetch as any)).toBe("");

    const failFetch = vi.fn().mockResolvedValue(new Response("bad", { status: 403 }));
    expect(await fetchGraphqlXsrf("/_/BardChatUi", failFetch as any)).toBe("");
  });

  it("parses otAQ7b models including item[17] modeCategory and falls back when empty", async () => {
    const innerItems = new Array(16).fill(null);
    const modelA = new Array(18).fill(null);
    modelA[0] = "9d8ca3786ebdfbea";
    modelA[1] = "4 Neon";
    modelA[2] = "Fast thinking";
    modelA[17] = 2; // MODE_CATEGORY_THINKING
    const modelB = new Array(18).fill(null);
    modelB[0] = "61530e79959ab139";
    modelB[1] = "4 Carbon";
    modelB[2] = "Pro reasoning";
    modelB[17] = 3; // MODE_CATEGORY_PRO
    innerItems[15] = [modelA, modelB];

    const body = `)]}'\n\n123\n${JSON.stringify([["wrb.fr", "otAQ7b", JSON.stringify(innerItems)]])}\n`;
    const models = parseOtAQ7bModels(body);
    expect(models).toEqual([
      {
        id: "9d8ca3786ebdfbea",
        displayName: "4 Neon",
        description: "Fast thinking",
        modeCategory: "MODE_CATEGORY_THINKING",
      },
      {
        id: "61530e79959ab139",
        displayName: "4 Carbon",
        description: "Pro reasoning",
        modeCategory: "MODE_CATEGORY_PRO",
      },
    ]);

    const emptyFetch = vi.fn().mockResolvedValue(new Response(")]}'\n[]", { status: 200 }));
    expect(await fetchLiveModels({ bl: "bl_1" }, emptyFetch as any)).toEqual(DEFAULT_FALLBACK_MODELS);
  });

  it("syncGeminiSession returns signedIn=true with parsed config and signedIn=false when logged out", async () => {
    const inner = new Array(16).fill(null);
    const m = new Array(18).fill(null);
    m[0] = "m_neon";
    m[1] = "4 Neon";
    m[2] = "Balanced";
    m[17] = 2;
    inner[15] = [m];

    const mockFetch = vi.fn(async (url: string) => {
      if (url === "https://gemini.google.com/app") {
        return new Response(
          `<script>window.WIZ_global_data = {"SNlM0e":"at_live","cfb2h":"bl_live","FdrFJe":"-12345","eptZe":"/u/1/_/BardChatUi/"};</script>`,
          { status: 200 },
        );
      }
      if (url === "https://gemini.google.com/u/1/_/BardChatUi/graphql/xsrfToken") {
        return new Response("xsrf_live", { status: 200 });
      }
      if (url.startsWith("https://gemini.google.com/u/1/_/BardChatUi/data/batchexecute")) {
        return new Response(`)]}'\n${JSON.stringify([["wrb.fr", "otAQ7b", JSON.stringify(inner)]])}`, {
          status: 200,
        });
      }
      return new Response("", { status: 404 });
    });

    const synced = await syncGeminiSession(mockFetch as any);
    expect(synced).toEqual({
      signedIn: true,
      at: "at_live",
      bl: "bl_live",
      fSid: "-12345",
      rpcPrefix: "/u/1/_/BardChatUi",
      xsrfToken: "xsrf_live",
      models: [
        {
          id: "m_neon",
          displayName: "4 Neon",
          description: "Balanced",
          modeCategory: "MODE_CATEGORY_THINKING",
        },
      ],
    });

    const loggedOutHtmlFetch = vi.fn().mockResolvedValue(
      new Response(`<script>window.WIZ_global_data = {"cfb2h":"bl_anon"};</script>`, { status: 200 }),
    );
    expect(await syncGeminiSession(loggedOutHtmlFetch as any)).toEqual({ signedIn: false });

    const loginRedirectFetch = vi.fn().mockResolvedValue(
      new Response(`<html><body>Sign in</body></html>`, { status: 200 }),
    );
    expect(await syncGeminiSession(loginRedirectFetch as any)).toEqual({ signedIn: false });
  });
});
