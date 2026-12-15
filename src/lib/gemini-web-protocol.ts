// src/lib/gemini-web-protocol.ts — Gemini Web BG3 GraphQL & batchexecute wire
// constants, protobuf header encoder, and executeSubscription payload builders.
// Pure module (no browser.* or DOM dependencies) for unit testing and reuse.

export const GEMINI_ORIGIN = "https://gemini.google.com";
export const DEFAULT_RPC_PREFIX = "/_/BardChatUi";
export const DEFAULT_BL = "boq_gemini-web-uiserver_20261120.16_p0";
export const DEFAULT_GQL_SUB_SIGNATURE = "2//jkyLeqbh5nmFyM/1TSaWdaQv9jYNtCq858xN60Xi+M=";
export const GEMINI_PROTOCOL_OVERRIDE_KEY = "geminiWebProtocolOverrides";
export const CLIENT_CAPABILITIES_IDS = [4, 33, 22, 6, 16, 19, 20, 38] as const;

export interface GeminiProtocolOverrides {
  querySignature?: string;
  rpcPrefix?: string;
  updatedAt?: number;
}

export function isValidQuerySignature(sig: unknown): sig is string {
  return typeof sig === "string" && /^[A-Za-z0-9+/=_-]{16,128}$/.test(sig);
}

/** Resolve cached protocol overrides, ignoring invalid or corrupt values in favor of defaults. */
export function resolveProtocolOverrides(raw: unknown): {
  querySignature: string;
  rpcPrefix: string;
} {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as GeminiProtocolOverrides) : {};
  return {
    querySignature: isValidQuerySignature(obj.querySignature) ? obj.querySignature : DEFAULT_GQL_SUB_SIGNATURE,
    rpcPrefix:
      typeof obj.rpcPrefix === "string" && obj.rpcPrefix.includes("/_/BardChatUi")
        ? normalizeRpcPrefix(obj.rpcPrefix)
        : DEFAULT_RPC_PREFIX,
  };
}

/** Extract only rpcPrefix + querySignature from outgoing executeSubscription fetches (never prompts/cookies). */
export function extractProtocolFromFetch(
  url: string,
  bodyText?: string,
): { querySignature?: string; rpcPrefix?: string } | null {
  const m = String(url ?? "").match(
    /^https:\/\/gemini\.google\.com(\/(?:u\/\d+\/)?_\/BardChatUi)\/graphql\/[^?#]+\/executeSubscription(?:[?#]|$)/,
  );
  if (!m) return null;
  const rpcPrefix = normalizeRpcPrefix(m[1]);
  let querySignature: string | undefined;
  if (typeof bodyText === "string" && bodyText.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(bodyText) as { querySignature?: unknown };
      if (isValidQuerySignature(parsed?.querySignature)) {
        querySignature = parsed.querySignature;
      }
    } catch {
      // ignore non-JSON bodies
    }
  }
  return querySignature ? { querySignature, rpcPrefix } : { rpcPrefix };
}

export const TERMINAL_PHASES = new Set([
  "COMPLETED",
  "FAILED",
  "STOPPED",
  "HANDED_OFF",
  "REQUIRES_CLIENT_ACTION",
]);

export const XSRF_ERROR_TYPE_URL = "type.googleapis.com/fava.request.XsrfData";

export const MODE_CATEGORY_ENUM_TO_INT: Record<string, number> = {
  MODE_CATEGORY_UNSPECIFIED: 0,
  MODE_CATEGORY_FAST: 1,
  MODE_CATEGORY_THINKING: 2,
  MODE_CATEGORY_PRO: 3,
  MODE_CATEGORY_AUTO: 4,
  MODE_CATEGORY_FAST_DYNAMIC_THINKING: 5,
  MODE_CATEGORY_FLASH_LITE: 6,
  MODE_CATEGORY_FLASH_PLUS: 7,
  MODE_CATEGORY_ULTRA: 8,
};

export const MODE_CATEGORY_INT_TO_ENUM: Record<number, string> = Object.fromEntries(
  Object.entries(MODE_CATEGORY_ENUM_TO_INT).map(([k, v]) => [v, k]),
);

export const EFFORT_SPECS: Record<string, readonly [string, number]> = {
  auto: ["THINKING_LEVEL_UNSPECIFIED", 0],
  unspecified: ["THINKING_LEVEL_UNSPECIFIED", 0],
  low: ["THINKING_LEVEL_STANDARD", 1],
  standard: ["THINKING_LEVEL_STANDARD", 1],
  medium: ["THINKING_LEVEL_MEDIUM", 4],
  high: ["THINKING_LEVEL_EXTENDED", 2],
  extended: ["THINKING_LEVEL_EXTENDED", 2],
  max: ["THINKING_LEVEL_DEEP_THINK", 3],
  xhigh: ["THINKING_LEVEL_DEEP_THINK", 3],
  deep: ["THINKING_LEVEL_DEEP_THINK", 3],
  "deep-think": ["THINKING_LEVEL_DEEP_THINK", 3],
};

/** Normalize WIZ RPC prefix (e.g. "/_/BardChatUi" or "/u/1/_/BardChatUi"). */
export function normalizeRpcPrefix(raw?: string): string {
  const cleaned = (raw ?? "").trim().replace(/\/+$/, "");
  const idx = cleaned.indexOf("/_/BardChatUi");
  if (!cleaned.startsWith("/") || idx < 0) return DEFAULT_RPC_PREFIX;
  return `${cleaned.slice(0, idx)}/_/BardChatUi`;
}

/** Build BG3 HTTP endpoints for a normalized RPC prefix. */
export function buildRpcEndpoints(rpcPrefix?: string): {
  xsrfUrl: string;
  gqlSubUrl: string;
  batchexecuteUrl: string;
} {
  const prefix = normalizeRpcPrefix(rpcPrefix);
  return {
    xsrfUrl: `${GEMINI_ORIGIN}${prefix}/graphql/xsrfToken`,
    gqlSubUrl: `${GEMINI_ORIGIN}${prefix}/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription`,
    batchexecuteUrl: `${GEMINI_ORIGIN}${prefix}/data/batchexecute`,
  };
}

/** Strip Google's optional anti-XSSI prefix (`)]}'\n`) from JSON/batchexecute bodies. */
export function stripXssiPrefix(text: string): string {
  const cleaned = text.trimStart();
  if (!cleaned.startsWith(")]}'")) return cleaned;
  const nl = cleaned.indexOf("\n");
  return nl >= 0 ? cleaned.slice(nl + 1) : "";
}

const textEncoder = new TextEncoder();

export function encodeVarint(value: number): Uint8Array {
  let v = Math.max(0, Math.floor(value));
  const out: number[] = [];
  while (true) {
    const byte = v & 0x7f;
    v = Math.floor(v / 128);
    if (v > 0) {
      out.push(byte | 0x80);
    } else {
      out.push(byte);
      return new Uint8Array(out);
    }
  }
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/** Encode a protobuf varint field. */
export function pv(fieldNum: number, value: number): Uint8Array {
  return concatBytes([encodeVarint((fieldNum << 3) | 0), encodeVarint(value)]);
}

/** Encode a protobuf length-delimited byte field. */
export function pb(fieldNum: number, data: Uint8Array): Uint8Array {
  return concatBytes([encodeVarint((fieldNum << 3) | 2), encodeVarint(data.length), data]);
}

/** Encode a protobuf UTF-8 string field. */
export function ps(fieldNum: number, text: string): Uint8Array {
  return pb(fieldNum, textEncoder.encode(text));
}

/** Encode a protobuf packed repeated varint field. */
export function pp(fieldNum: number, values: readonly number[]): Uint8Array {
  return pb(fieldNum, concatBytes(values.map((v) => encodeVarint(v))));
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export interface Ext525001261Options {
  bl: string;
  locale?: string;
  timezone?: string;
  modeCategoryNum?: number;
  thinkingLevelNum?: number;
  modeId?: string;
  routingVariantId?: string;
  requestUuid?: string;
}

/** Build base64-encoded `x-goog-ext-525001261-bin` protobuf header matching agx_cli.py. */
export function buildExt525001261Bin(opts: Ext525001261Options): string {
  const locale = (opts.locale || "en-US").trim();
  let tz = (opts.timezone || "").trim();
  if (!tz) {
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      tz = "UTC";
    }
  }
  const uuid = opts.requestUuid || crypto.randomUUID();
  const modeCategoryNum = opts.modeCategoryNum ?? 1;
  const thinkingLevelNum = opts.thinkingLevelNum ?? 0;

  const chunks: Uint8Array[] = [pv(1, 1)];
  if (opts.modeId) chunks.push(ps(5, opts.modeId));
  chunks.push(ps(7, locale));
  chunks.push(pp(9, CLIENT_CAPABILITIES_IDS));
  if (modeCategoryNum > 0) chunks.push(pv(15, modeCategoryNum));
  if (thinkingLevelNum > 0) chunks.push(pv(16, thinkingLevelNum));
  chunks.push(ps(17, uuid));
  chunks.push(pb(18, ps(1, opts.bl || DEFAULT_BL)));
  if (opts.routingVariantId) chunks.push(ps(26, opts.routingVariantId));
  chunks.push(ps(28, tz));
  return bytesToBase64(concatBytes(chunks));
}

export interface ExecuteSubscriptionBodyOptions {
  prompt: string;
  clientTurnId?: string;
  querySignature?: string;
  modeId?: string;
  modeCategory?: string;
  thinkingLevel?: string;
  conversationId?: string;
  parentRequestId?: string;
  parentResponseId?: string;
}

/** Resolve an effort key ("auto", "low", "medium", "high", "max") to [enum, protoNum]. */
export function resolveEffortSpec(effort?: string): readonly [string, number] {
  const key = (effort ?? "auto").trim().toLowerCase().replace(/[\s_]+/g, "-");
  return EFFORT_SPECS[key] ?? EFFORT_SPECS.auto;
}

/** Build the STANDARD_WEB_CHAT (`isAgentChat: false`) executeSubscription GraphQL payload. */
export function buildExecuteSubscriptionBody(opts: ExecuteSubscriptionBodyOptions): {
  querySignature: string;
  variables: Record<string, unknown>;
} {
  const clientTurnId = opts.clientTurnId || crypto.randomUUID();
  const identifiers: Record<string, string> = {};
  if (opts.conversationId) {
    identifiers.conversationId = opts.conversationId;
    if (opts.parentRequestId && opts.parentResponseId) {
      identifiers.parentRequestId = opts.parentRequestId;
      identifiers.parentResponseId = opts.parentResponseId;
    }
  }

  const request: Record<string, unknown> = {
    query: { text: opts.prompt, isZeroStatePrompt: false },
    enableTokenStreaming: true,
    disableQuiz: false,
    clientCapabilities: ["AST", "MULTI_MODE_PICKER"],
    isAgentChat: false,
    clientTurnId,
    identifiers,
  };

  if (opts.modeId) request.requestedModeId = opts.modeId;
  if (opts.modeCategory && opts.modeCategory !== "MODE_CATEGORY_UNSPECIFIED") {
    request.requestedModeCategory = opts.modeCategory;
  }
  if (opts.thinkingLevel && opts.thinkingLevel !== "THINKING_LEVEL_UNSPECIFIED") {
    request.requestedThinkingLevel = opts.thinkingLevel;
  }

  return {
    querySignature: opts.querySignature || DEFAULT_GQL_SUB_SIGNATURE,
    variables: {
      input: { request, clientTurnId },
      turnConnections: [],
      sidebarConnections: [],
      isAgentDirectMessage: false,
    },
  };
}
