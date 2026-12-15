import { describe, it, expect } from "vitest";
import {
  DEFAULT_GQL_SUB_SIGNATURE,
  DEFAULT_RPC_PREFIX,
  extractProtocolFromFetch,
  isValidQuerySignature,
  resolveProtocolOverrides,
} from "../src/lib/gemini-web-protocol";

describe("gemini-web-protocol self-healing helpers", () => {
  it("validates querySignature strings", () => {
    expect(isValidQuerySignature(DEFAULT_GQL_SUB_SIGNATURE)).toBe(true);
    expect(isValidQuerySignature("abc123_DEF456-ghij==")).toBe(true);
    expect(isValidQuerySignature("short")).toBe(false);
    expect(isValidQuerySignature("bad spaces!@#")).toBe(false);
    expect(isValidQuerySignature(null)).toBe(false);
  });

  it("prefers valid cached overrides and ignores corrupt values", () => {
    expect(
      resolveProtocolOverrides({
        querySignature: "newSig1234567890abcdef==",
        rpcPrefix: "/u/1/_/BardChatUi",
      }),
    ).toEqual({
      querySignature: "newSig1234567890abcdef==",
      rpcPrefix: "/u/1/_/BardChatUi",
    });

    expect(
      resolveProtocolOverrides({
        querySignature: "bad!",
        rpcPrefix: "https://evil.example/foo",
      }),
    ).toEqual({
      querySignature: DEFAULT_GQL_SUB_SIGNATURE,
      rpcPrefix: DEFAULT_RPC_PREFIX,
    });
  });

  it("extracts only querySignature and rpcPrefix from executeSubscription requests", () => {
    const body = JSON.stringify({
      querySignature: "rotatedSig1234567890abcd=",
      variables: { input: { request: { query: { text: "secret prompt" } } } },
    });
    const res = extractProtocolFromFetch(
      "https://gemini.google.com/u/2/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription",
      body,
    );
    expect(res).toEqual({
      querySignature: "rotatedSig1234567890abcd=",
      rpcPrefix: "/u/2/_/BardChatUi",
    });
    expect(JSON.stringify(res)).not.toContain("secret prompt");

    expect(
      extractProtocolFromFetch("https://gemini.google.com/_/BardChatUi/data/batchexecute", body),
    ).toBeNull();
  });
});
