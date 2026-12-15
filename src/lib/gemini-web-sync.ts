// src/lib/gemini-web-sync.ts — Live session sync for Gemini Web: extracts
// WIZ_global_data from /app, GraphQL XSRF token, and live account models (otAQ7b).
import {
  buildRpcEndpoints,
  DEFAULT_BL,
  GEMINI_ORIGIN,
  MODE_CATEGORY_INT_TO_ENUM,
  normalizeRpcPrefix,
  stripXssiPrefix,
} from "./gemini-web-protocol";

export interface GeminiModelInfo {
  id: string;
  displayName: string;
  description: string;
  modeCategory: string;
}

export type GeminiSessionConfig =
  | {
      signedIn: true;
      at: string;
      bl: string;
      fSid: string;
      rpcPrefix: string;
      xsrfToken: string;
      models: GeminiModelInfo[];
    }
  | { signedIn: false };

export const DEFAULT_FALLBACK_MODELS: GeminiModelInfo[] = [
  {
    id: "auto-best",
    displayName: "Auto (Best)",
    description: "Automatic mode selection",
    modeCategory: "MODE_CATEGORY_AUTO",
  },
  {
    id: "fast",
    displayName: "Fast",
    description: "Fast responses",
    modeCategory: "MODE_CATEGORY_FAST",
  },
  {
    id: "thinking",
    displayName: "Thinking",
    description: "Reasoning mode",
    modeCategory: "MODE_CATEGORY_THINKING",
  },
  {
    id: "pro",
    displayName: "Pro",
    description: "Advanced reasoning",
    modeCategory: "MODE_CATEGORY_PRO",
  },
];

/** Extract `window.WIZ_global_data = {...}` from Gemini HTML using balanced-brace scanning. */
export function parseWizGlobalData(html: string): Record<string, unknown> | null {
  const m = html.match(/window\.WIZ_global_data\s*=\s*/);
  if (!m || m.index == null) return null;
  const start = html.indexOf("{", m.index + m[0].length);
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(html.slice(start, i + 1));
          return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Fetch GraphQL XSRF token from `/graphql/xsrfToken` (`GET`, `Accept: text/plain`). */
export async function fetchGraphqlXsrf(
  rpcPrefix?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const { xsrfUrl } = buildRpcEndpoints(rpcPrefix);
  const res = await fetchImpl(xsrfUrl, {
    method: "GET",
    credentials: "include",
    headers: { Accept: "text/plain" },
  });
  if (res.status !== 200) return "";
  const token = (await res.text()).replace(/^[\r\n ]+|[\r\n ]+$/g, "");
  if (!token || token.startsWith("<") || /[\r\n]/.test(token) || token.length > 512) {
    return "";
  }
  return token;
}

/** Parse live account models from a `batchexecute` `otAQ7b` response body. */
export function parseOtAQ7bModels(bodyText: string): GeminiModelInfo[] {
  const cleaned = stripXssiPrefix(bodyText);
  const entries: unknown[][] = [];
  for (const line of cleaned.split(/\r?\n/)) {
    const s = line.trim();
    if (!s.startsWith("[")) continue;
    try {
      const row = JSON.parse(s);
      if (Array.isArray(row)) {
        for (const entry of row) {
          if (Array.isArray(entry) && entry.length >= 3) entries.push(entry);
        }
      }
    } catch {
      // ignore non-JSON chunk lengths (batchexecute framing lines)
    }
  }

  const models: GeminiModelInfo[] = [];
  for (const entry of entries) {
    if (entry[0] !== "wrb.fr" || entry[1] !== "otAQ7b" || typeof entry[2] !== "string" || !entry[2]) {
      continue;
    }
    let data: unknown;
    try {
      data = JSON.parse(entry[2]);
    } catch {
      continue;
    }
    if (!Array.isArray(data) || data.length <= 15 || !Array.isArray(data[15])) continue;
    for (const item of data[15]) {
      if (!Array.isArray(item) || item.length < 3) continue;
      const id = String(item[0] ?? "").trim();
      if (!id) continue;
      const modeCategory =
        item.length > 17 && typeof item[17] === "number"
          ? (MODE_CATEGORY_INT_TO_ENUM[item[17]] ?? "")
          : "";
      models.push({
        id,
        displayName: String(item[1] ?? "").trim(),
        description: String(item[2] ?? "").trim(),
        modeCategory,
      });
    }
  }
  return models;
}

/** Fetch live account models from `batchexecute` (`otAQ7b`), falling back on empty/error. */
export async function fetchLiveModels(
  opts: { bl: string; fSid?: string; at?: string; rpcPrefix?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<GeminiModelInfo[]> {
  try {
    const { batchexecuteUrl } = buildRpcEndpoints(opts.rpcPrefix);
    const reqid = String((Date.now() % 900000) + 100000);
    const params = new URLSearchParams({
      rpcids: "otAQ7b",
      "source-path": "/app",
      bl: opts.bl || DEFAULT_BL,
      hl: "en-US",
      _reqid: reqid,
      rt: "c",
    });
    if (opts.fSid) params.set("f.sid", opts.fSid);

    const form = new URLSearchParams({
      "f.req": JSON.stringify([[["otAQ7b", "[]", null, "generic"]]]),
    });
    if (opts.at) form.set("at", opts.at);

    const res = await fetchImpl(`${batchexecuteUrl}?${params.toString()}`, {
      method: "POST",
      credentials: "include",
      headers: {
        "X-Same-Domain": "1",
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      },
      body: form.toString(),
    });
    if (!res.ok) return DEFAULT_FALLBACK_MODELS;
    const models = parseOtAQ7bModels(await res.text());
    return models.length ? models : DEFAULT_FALLBACK_MODELS;
  } catch {
    return DEFAULT_FALLBACK_MODELS;
  }
}

/** Sync live Gemini Web session config (`SNlM0e`, `bl`, `f.sid`, XSRF, and models). */
export async function syncGeminiSession(
  fetchImpl: typeof fetch = fetch,
): Promise<GeminiSessionConfig> {
  const res = await fetchImpl(`${GEMINI_ORIGIN}/app`, {
    method: "GET",
    credentials: "include",
  });
  if (!res.ok) return { signedIn: false };

  const html = await res.text();
  const wiz = parseWizGlobalData(html);
  const at = typeof wiz?.SNlM0e === "string" ? wiz.SNlM0e.trim() : "";
  if (!wiz || !at) return { signedIn: false };

  const bl = typeof wiz.cfb2h === "string" && wiz.cfb2h.trim() ? wiz.cfb2h.trim() : DEFAULT_BL;
  const fSid = typeof wiz.FdrFJe === "string" ? wiz.FdrFJe.trim() : "";
  const rawPrefix =
    (typeof wiz.eptZe === "string" && wiz.eptZe) ||
    (typeof wiz.Im6cmf === "string" && wiz.Im6cmf) ||
    "";
  const rpcPrefix = normalizeRpcPrefix(rawPrefix);

  const [xsrfToken, models] = await Promise.all([
    fetchGraphqlXsrf(rpcPrefix, fetchImpl).catch(() => ""),
    fetchLiveModels({ bl, fSid, at, rpcPrefix }, fetchImpl),
  ]);

  return {
    signedIn: true,
    at,
    bl,
    fSid,
    rpcPrefix,
    xsrfToken,
    models,
  };
}
