// src/lib/gemini-web-stream.ts — BG3 HTTP streaming client for Gemini Web
// (executeSubscription) and incremental GraphQL JSON array stream parser.
import {
  buildExecuteSubscriptionBody,
  buildExt525001261Bin,
  buildRpcEndpoints,
  EFFORT_SPECS,
  MODE_CATEGORY_ENUM_TO_INT,
  resolveEffortSpec,
  stripXssiPrefix,
  TERMINAL_PHASES,
  XSRF_ERROR_TYPE_URL,
} from "./gemini-web-protocol";
import { fetchGraphqlXsrf } from "./gemini-web-sync";

export interface FrameSnapshot {
  phase: string;
  errors: Record<string, unknown>[];
  conversationId: string;
  requestId: string;
  responseId: string;
  modelAttributionName: string;
  resolvedModeCategory: string;
  text: string;
  thoughts: string[];
}

export interface GeminiWebSession {
  bl: string;
  rpcPrefix: string;
  xsrfToken: string;
}

export interface StreamGeminiWebOptions {
  prompt: string;
  session: GeminiWebSession;
  modeId?: string;
  modeCategory?: string;
  thinkingLevel?: string;
  conversationId?: string;
  parentRequestId?: string;
  parentResponseId?: string;
  querySignature?: string;
  onDelta?: (cumulativeText: string) => void;
  onXsrfRefreshed?: (newToken: string) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface GeminiStreamResult {
  text: string;
  thoughts: string[];
  conversationId: string;
  requestId: string;
  responseId: string;
  modelAttributionName: string;
}

export type GeminiStreamErrorCode = "auth" | "protocol" | "timeout" | "abort" | "http";

export class GeminiStreamError extends Error {
  readonly code: GeminiStreamErrorCode;
  readonly needsLogin?: boolean;
  readonly emittedDelta?: boolean;

  constructor(
    code: GeminiStreamErrorCode,
    message: string,
    opts?: { needsLogin?: boolean; emittedDelta?: boolean },
  ) {
    super(message);
    this.name = "GeminiStreamError";
    this.code = code;
    this.needsLogin = opts?.needsLogin;
    this.emittedDelta = opts?.emittedDelta;
  }
}

/**
 * Incremental streaming JSON array/object parser matching agx_cli.py `GraphQLArrayStreamParser`.
 * Handles optional leading anti-XSSI prefix (`)]}'\n`), outer `[...]`, comma-separated
 * JSON objects, and chunks split at arbitrary byte/character boundaries.
 */
export class GraphQLArrayStreamParser {
  private started = false;
  private done = false;
  private prefix = "";
  private itemChars: string[] = [];
  private depth = 0;
  private inString = false;
  private escaped = false;

  push(chunk: string): Record<string, unknown>[] {
    if (!chunk || this.done) return [];
    let data = chunk;
    if (!this.started) {
      this.prefix += data;
      const stripped = stripXssiPrefix(this.prefix);
      const idxArr = stripped.indexOf("[");
      const idxObj = stripped.indexOf("{");
      if (idxArr < 0 && idxObj < 0) return [];
      data =
        idxArr >= 0 && (idxObj < 0 || idxArr < idxObj)
          ? stripped.slice(idxArr + 1)
          : stripped.slice(idxObj);
      this.prefix = "";
      this.started = true;
    }

    const emitted: Record<string, unknown>[] = [];
    for (let i = 0; i < data.length; i++) {
      if (this.done) break;
      const ch = data[i];
      if (this.depth > 0) {
        this.itemChars.push(ch);
        if (this.inString) {
          if (this.escaped) this.escaped = false;
          else if (ch === "\\") this.escaped = true;
          else if (ch === '"') this.inString = false;
          continue;
        }
        if (ch === '"') {
          this.inString = true;
          continue;
        }
        if (ch === "{" || ch === "[") {
          this.depth++;
          continue;
        }
        if (ch === "}" || ch === "]") {
          this.depth--;
          if (this.depth === 0) {
            const rawItem = this.itemChars.join("");
            this.itemChars = [];
            try {
              const parsed = JSON.parse(rawItem);
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                emitted.push(parsed as Record<string, unknown>);
              }
            } catch {
              // ignore malformed frame fragment
            }
          }
        }
        continue;
      }

      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === ",") continue;
      if (ch === "]") {
        this.done = true;
        break;
      }
      if (ch === "{") {
        this.itemChars = [ch];
        this.depth = 1;
        this.inString = false;
        this.escaped = false;
      }
    }
    return emitted;
  }
}

const AST_SKIP_KEYS = new Set([
  "__typename",
  "id",
  "sourceItemId",
  "conversationId",
  "requestId",
  "responseId",
  "clientTurnId",
  "draftId",
  "resumeToken",
  "language",
  "mimeType",
  "url",
  "uri",
  "href",
]);

function extractAstText(node: unknown, parts: string[], topLevel = false): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      const before = parts.length;
      extractAstText(item, parts, false);
      if (topLevel && parts.length > before && parts[parts.length - 1] && !parts[parts.length - 1].endsWith("\n")) {
        parts.push("\n");
      }
    }
    return;
  }
  if (!node || typeof node !== "object") return;
  const obj = node as Record<string, unknown>;
  for (const key of ["markdownResponse", "markdown", "displayText", "code"]) {
    const val = obj[key];
    if (typeof val === "string" && val) {
      parts.push(val);
      return;
    }
  }
  const textVal = obj.text;
  if (typeof textVal === "string" && textVal) {
    parts.push(textVal);
    return;
  }
  if (textVal && typeof textVal === "object") {
    extractAstText(textVal, parts, false);
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (AST_SKIP_KEYS.has(k)) continue;
    if (v && typeof v === "object") extractAstText(v, parts, false);
  }
}

const THOUGHT_SKIP_KEYS = new Set([
  "__typename",
  "id",
  "statusUpdateResponses",
  "toolIconUrl",
  "thoughtHeader",
  "thoughtToolHeader",
  "toolThoughtHeader",
  "header",
  "title",
  "thoughtBody",
  "thoughtSnippet",
  "markdownResponse",
  "markdown",
  "summary",
  "modelThoughtSummary",
  "displayText",
  "text",
]);

function extractThoughtTexts(node: unknown, out: string[]): void {
  if (typeof node === "string") {
    const s = node.trim();
    if (s && !out.includes(s)) out.push(s);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) extractThoughtTexts(item, out);
    return;
  }
  if (!node || typeof node !== "object") return;
  const obj = node as Record<string, unknown>;
  for (const hKey of ["thoughtHeader", "thoughtToolHeader", "toolThoughtHeader", "header", "title"]) {
    const val = obj[hKey];
    if (typeof val === "string") {
      const hs = val.trim();
      if (hs && !out.includes(hs)) out.push(hs);
    }
  }
  for (const bKey of [
    "thoughtBody",
    "thoughtSnippet",
    "markdownResponse",
    "markdown",
    "summary",
    "modelThoughtSummary",
    "displayText",
    "text",
  ]) {
    const val = obj[bKey];
    if (typeof val === "string") {
      const bs = val.trim();
      if (bs && !out.includes(bs)) out.push(bs);
    } else if (val && typeof val === "object") {
      extractThoughtTexts(val, out);
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (!THOUGHT_SKIP_KEYS.has(k) && v && typeof v === "object") {
      extractThoughtTexts(v, out);
    }
  }
}

function pickSelectedModelResponse(resp: Record<string, unknown>): Record<string, unknown> | null {
  const list = resp.modelResponses;
  if (!Array.isArray(list) || !list.length) return null;
  const selectedId = typeof resp.selectedResponseId === "string" ? resp.selectedResponseId : "";
  if (selectedId) {
    const found = list.find(
      (item): item is Record<string, unknown> =>
        !!item && typeof item === "object" && (item as Record<string, unknown>).responseId === selectedId,
    );
    if (found) return found;
  }
  return list.find((item): item is Record<string, unknown> => !!item && typeof item === "object") ?? null;
}

function asNonEmptyStr(val: unknown): string {
  return typeof val === "string" && val ? val : "";
}

function asObj(val: unknown): Record<string, unknown> | null {
  return val && typeof val === "object" && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}

function pushErrorItem(out: Record<string, unknown>[], err: unknown): void {
  const obj = asObj(err);
  if (obj) out.push(obj);
  else if (typeof err === "string" && err.trim()) out.push({ message: err.trim() });
}

export function extractFrameSnapshot(item: Record<string, unknown>): FrameSnapshot {
  const snap: FrameSnapshot = {
    phase: "",
    errors: [],
    conversationId: "",
    requestId: "",
    responseId: "",
    modelAttributionName: "",
    resolvedModeCategory: "",
    text: "",
    thoughts: [],
  };

  if (Array.isArray(item.errors)) {
    for (const err of item.errors) pushErrorItem(snap.errors, err);
  }
  if (item.error !== undefined) pushErrorItem(snap.errors, item.error);

  const data = asObj(item.data);
  const gen = asObj(data?.generate);
  if (!gen) return snap;

  snap.phase = asNonEmptyStr(gen.phase);
  if (gen.error !== undefined) pushErrorItem(snap.errors, gen.error);

  snap.conversationId = asNonEmptyStr(gen.conversationId);
  snap.requestId = asNonEmptyStr(gen.requestId);
  const conv = asObj(gen.conversation);
  if (conv && !snap.conversationId) {
    snap.conversationId = asNonEmptyStr(conv.conversationId) || asNonEmptyStr(conv.id);
  }

  const turn = asObj(gen.turn);
  if (!turn) return snap;

  const cti = asObj(turn.currentTurnIdentifiers);
  if (cti) {
    snap.conversationId = asNonEmptyStr(cti.conversationId) || snap.conversationId;
    snap.requestId = asNonEmptyStr(cti.requestId) || snap.requestId;
    snap.responseId = asNonEmptyStr(cti.responseId) || snap.responseId;
  }
  snap.conversationId ||= asNonEmptyStr(turn.conversationId);
  snap.requestId ||= asNonEmptyStr(turn.requestId);
  snap.responseId ||= asNonEmptyStr(turn.responseId);

  const resp = asObj(turn.response) ?? turn;
  snap.responseId = asNonEmptyStr(resp.selectedResponseId) || asNonEmptyStr(resp.responseId) || snap.responseId;
  snap.modelAttributionName = asNonEmptyStr(resp.modelAttributionName).trim();
  snap.resolvedModeCategory = asNonEmptyStr(resp.resolvedModeCategory).trim();

  const chosen = pickSelectedModelResponse(resp);
  if (chosen) {
    snap.responseId ||= asNonEmptyStr(chosen.responseId);
    if (!snap.modelAttributionName) snap.modelAttributionName = asNonEmptyStr(chosen.modelAttributionName).trim();
    if (!snap.resolvedModeCategory) snap.resolvedModeCategory = asNonEmptyStr(chosen.resolvedModeCategory).trim();

    if (typeof chosen.markdownResponse === "string" && chosen.markdownResponse.trim()) {
      snap.text = chosen.markdownResponse;
    } else if (typeof chosen.textResponse === "string" && chosen.textResponse.trim()) {
      snap.text = chosen.textResponse;
    } else {
      const tr = asObj(chosen.textResponse);
      if (tr && typeof tr.text === "string" && tr.text.trim()) snap.text = tr.text;
    }

    for (const k of [
      "thinkingState",
      "thoughtSteps",
      "thoughtBlocks",
      "thoughts",
      "structuredThought",
      "structuredThoughtSteps",
    ]) {
      if (chosen[k]) extractThoughtTexts(chosen[k], snap.thoughts);
    }
  }

  for (const k of ["thinkingState", "thoughtSteps", "thoughtBlocks"]) {
    if (resp[k]) extractThoughtTexts(resp[k], snap.thoughts);
  }

  if (!snap.text) {
    const spr = asObj(resp.selectedParsedResponse);
    if (spr && Array.isArray(spr.constrainedChildren)) {
      const parts: string[] = [];
      extractAstText(spr.constrainedChildren, parts, true);
      const joined = parts.join("").trim();
      if (joined) snap.text = joined;
    }
  }

  if (Array.isArray(resp.statusUpdateResponses)) {
    for (const su of resp.statusUpdateResponses) {
      const suObj = asObj(su);
      const remy = asObj(suObj?.remyProcessingState);
      if (remy?.remyModelThoughtSummary) extractThoughtTexts(remy.remyModelThoughtSummary, snap.thoughts);
      if (typeof remy?.modelThoughtSummary === "string") extractThoughtTexts(remy.modelThoughtSummary, snap.thoughts);
    }
  }

  return snap;
}

function extractErrorCode(err: Record<string, unknown>): string {
  let code: unknown = err.code;
  if (code == null && Array.isArray(err.details)) {
    for (const detail of err.details) {
      const d = asObj(detail);
      if (!d) continue;
      const meta = asObj(d.metadata);
      if (meta?.bard_error_code != null) {
        code = meta.bard_error_code;
        break;
      }
      if (d.code != null) {
        code = d.code;
        break;
      }
    }
  }
  const ext = asObj(err.extensions);
  if (code == null && ext?.status != null) code = ext.status;
  if (code == null) return "";
  return String(code).replace(/\.0$/, "").trim().toUpperCase();
}

function isXsrfErrorObj(err: Record<string, unknown>): boolean {
  if (Array.isArray(err.details)) {
    for (const detail of err.details) {
      if (asObj(detail)?.["@type"] === XSRF_ERROR_TYPE_URL) return true;
    }
  }
  return /XsrfException|XSRF token/i.test(String(err.message ?? ""));
}

export function isXsrf400Error(
  status: number,
  bodyText: string,
  frames: Record<string, unknown>[] = [],
): boolean {
  for (const frame of frames) {
    const snap = extractFrameSnapshot(frame);
    if (snap.errors.some(isXsrfErrorObj)) return true;
  }
  if (status !== 400) return false;
  if (/XsrfException|XSRF token/i.test(bodyText)) return true;
  const cleaned = stripXssiPrefix(bodyText).trim();
  if (!cleaned) return false;
  try {
    const parsed = JSON.parse(cleaned);
    const entries = Array.isArray(parsed) ? parsed : [parsed];
    for (const entry of entries) {
      const obj = asObj(entry);
      if (!obj) continue;
      const snap = extractFrameSnapshot(obj);
      if (snap.errors.some(isXsrfErrorObj)) return true;
    }
  } catch {
    // non-JSON body
  }
  return false;
}

const AUTH_ERROR_CODES = new Set(["1061", "7", "16", "401", "403", "UNAUTHENTICATED", "PERMISSION_DENIED"]);

export function isAuthOr1061Error(
  status: number,
  bodyText: string,
  frames: Record<string, unknown>[] = [],
): boolean {
  if (status === 401 || status === 403) return true;
  const errors: Record<string, unknown>[] = [];
  for (const frame of frames) errors.push(...extractFrameSnapshot(frame).errors);
  if (!errors.length && bodyText) {
    const parser = new GraphQLArrayStreamParser();
    for (const f of parser.push(bodyText)) errors.push(...extractFrameSnapshot(f).errors);
    if (!errors.length) {
      try {
        const parsed = JSON.parse(stripXssiPrefix(bodyText));
        const list = Array.isArray(parsed) ? parsed : [parsed];
        for (const entry of list) {
          const obj = asObj(entry);
          if (obj) errors.push(...extractFrameSnapshot(obj).errors);
        }
      } catch {
        // ignore non-JSON body
      }
    }
  }
  return errors.some((e) => AUTH_ERROR_CODES.has(extractErrorCode(e)));
}

function resolveThinkingSpec(thinkingLevel?: string): readonly [string, number] {
  if (!thinkingLevel) return EFFORT_SPECS.auto;
  const upper = thinkingLevel.trim().toUpperCase();
  for (const spec of Object.values(EFFORT_SPECS)) {
    if (spec[0] === upper) return spec;
  }
  return resolveEffortSpec(thinkingLevel);
}

/**
 * Execute a Gemini Web BG3 `executeSubscription` request via `fetch` and stream
 * cumulative text deltas via `onDelta`. Automatically refreshes XSRF once on HTTP 400
 * or XSRF error frames if no user-visible delta has been emitted yet.
 */
export async function streamGeminiWeb(opts: StreamGeminiWebOptions): Promise<GeminiStreamResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const { gqlSubUrl } = buildRpcEndpoints(opts.session.rpcPrefix);
  const modeCategory = opts.modeCategory || "MODE_CATEGORY_AUTO";
  const modeCategoryNum = MODE_CATEGORY_ENUM_TO_INT[modeCategory] ?? 4;
  const [thinkingEnum, thinkingNum] = resolveThinkingSpec(opts.thinkingLevel);

  const ext525001261 = buildExt525001261Bin({
    bl: opts.session.bl,
    modeCategoryNum,
    thinkingLevelNum: thinkingNum,
    modeId: opts.modeId,
  });

  const payload = JSON.stringify(
    buildExecuteSubscriptionBody({
      prompt: opts.prompt,
      querySignature: opts.querySignature,
      modeId: opts.modeId,
      modeCategory,
      thinkingLevel: thinkingEnum,
      conversationId: opts.conversationId,
      parentRequestId: opts.parentRequestId,
      parentResponseId: opts.parentResponseId,
    }),
  );

  let xsrfToken = opts.session.xsrfToken;
  if (!xsrfToken) {
    xsrfToken = await fetchGraphqlXsrf(opts.session.rpcPrefix, fetchImpl).catch(() => "");
    if (xsrfToken) opts.onXsrfRefreshed?.(xsrfToken);
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const armTimer = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    };
    const onExtAbort = () => controller.abort();
    if (opts.signal?.aborted) {
      throw new GeminiStreamError("abort", "Gemini request aborted.");
    }
    opts.signal?.addEventListener("abort", onExtAbort, { once: true });
    armTimer();

    let emittedDelta = false;
    try {
      const res = await fetchImpl(gqlSubUrl, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Framework-XSRF-Token": xsrfToken,
          "x-goog-ext-525001261-bin": ext525001261,
        },
        body: payload,
        signal: controller.signal,
      });

      const frames: Record<string, unknown>[] = [];
      const parser = new GraphQLArrayStreamParser();
      let rawBody = "";
      let text = "";
      let thoughts: string[] = [];
      let conversationId = opts.conversationId ?? "";
      let requestId = "";
      let responseId = "";
      let modelAttributionName = "";
      let sawTerminal = false;
      const frameErrors: Record<string, unknown>[] = [];

      const applyFrame = (frame: Record<string, unknown>) => {
        frames.push(frame);
        const snap = extractFrameSnapshot(frame);
        if (snap.phase && TERMINAL_PHASES.has(snap.phase)) sawTerminal = true;
        if (snap.conversationId) conversationId = snap.conversationId;
        if (snap.requestId) requestId = snap.requestId;
        if (snap.responseId) responseId = snap.responseId;
        if (snap.modelAttributionName) modelAttributionName = snap.modelAttributionName;
        if (snap.thoughts.length) thoughts = snap.thoughts;
        if (snap.errors.length) frameErrors.push(...snap.errors);
        if (snap.text && snap.text !== text) {
          text = snap.text;
          emittedDelta = true;
          opts.onDelta?.(text);
        }
      };

      if (res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          armTimer();
          const chunk = decoder.decode(value, { stream: true });
          rawBody += chunk;
          for (const frame of parser.push(chunk)) applyFrame(frame);
        }
        const tail = decoder.decode();
        if (tail) {
          rawBody += tail;
          for (const frame of parser.push(tail)) applyFrame(frame);
        }
      } else {
        rawBody = await res.text();
        for (const frame of parser.push(rawBody)) applyFrame(frame);
      }

      if (attempt === 0 && !emittedDelta && isXsrf400Error(res.status, rawBody, frames)) {
        const refreshed = await fetchGraphqlXsrf(opts.session.rpcPrefix, fetchImpl).catch(() => "");
        if (refreshed) {
          xsrfToken = refreshed;
          opts.onXsrfRefreshed?.(refreshed);
          continue;
        }
      }

      if (isAuthOr1061Error(res.status, rawBody, frames)) {
        throw new GeminiStreamError("auth", "Not signed in to Gemini Web.", {
          needsLogin: true,
          emittedDelta,
        });
      }

      if (!res.ok) {
        throw new GeminiStreamError("http", `Gemini Web returned HTTP ${res.status}`, { emittedDelta });
      }

      if (!text && frameErrors.length) {
        const msg = String(frameErrors[0].message ?? "Gemini Web protocol error");
        throw new GeminiStreamError("protocol", msg, { emittedDelta });
      }

      if (!text && !sawTerminal && !frames.length) {
        throw new GeminiStreamError("protocol", "Empty or unparseable Gemini Web stream response.", {
          emittedDelta,
        });
      }

      return { text, thoughts, conversationId, requestId, responseId, modelAttributionName };
    } catch (err: unknown) {
      if (err instanceof GeminiStreamError) throw err;
      if (timedOut) {
        throw new GeminiStreamError("timeout", "Gemini Web stream timed out.", { emittedDelta });
      }
      if (opts.signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
        throw new GeminiStreamError("abort", "Gemini Web stream aborted.", { emittedDelta });
      }
      throw new GeminiStreamError("http", err instanceof Error ? err.message : String(err), {
        emittedDelta,
      });
    } finally {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onExtAbort);
    }
  }

  throw new GeminiStreamError("http", "Gemini Web XSRF retry exhausted.");
}
