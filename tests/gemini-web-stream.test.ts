import { describe, it, expect, vi } from "vitest";
import fixtures from "./fixtures/gemini-bg3-frames.json";
import {
  extractFrameSnapshot,
  GeminiStreamError,
  GraphQLArrayStreamParser,
  streamGeminiWeb,
} from "../src/lib/gemini-web-stream";

function chunkStream(chunks: string[], delayMs = 0): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      for (const c of chunks) {
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
        controller.enqueue(enc.encode(c));
      }
      controller.close();
    },
  });
}

function makeFrame(opts: {
  text?: string;
  phase?: string;
  conversationId?: string;
  requestId?: string;
  responseId?: string;
  thoughts?: string[];
  error?: Record<string, unknown>;
}) {
  return {
    ...(opts.error ? { error: opts.error } : {}),
    data: {
      generate: {
        phase: opts.phase ?? "IN_PROGRESS",
        conversationId: opts.conversationId ?? "",
        requestId: opts.requestId ?? "",
        turn: {
          currentTurnIdentifiers: {
            conversationId: opts.conversationId ?? "",
            requestId: opts.requestId ?? "",
            responseId: opts.responseId ?? "",
          },
          response: {
            selectedResponseId: opts.responseId ?? "rc_1",
            modelResponses: [
              {
                responseId: opts.responseId ?? "rc_1",
                markdownResponse: opts.text ?? "",
                ...(opts.thoughts ? { thoughts: opts.thoughts } : {}),
              },
            ],
          },
        },
      },
    },
  };
}

describe("GraphQLArrayStreamParser", () => {
  it("parses split XSSI prefix, nested braces inside strings, and multi-chunk JSON objects", () => {
    const parser = new GraphQLArrayStreamParser();
    const f1 = JSON.stringify({ data: { text: 'hello } "world"' }, id: 1 });
    const f2 = JSON.stringify({ data: { text: "second" }, id: 2 });
    const full = `)]}'\n[${f1},${f2}]`;

    // Split across arbitrary boundaries including inside )]}' and inside strings
    const cuts = [full.slice(0, 3), full.slice(3, 18), full.slice(18, f1.length + 10), full.slice(f1.length + 10)];
    const out = cuts.flatMap((c) => parser.push(c));
    expect(out).toEqual([
      { data: { text: 'hello } "world"' }, id: 1 },
      { data: { text: "second" }, id: 2 },
    ]);
  });

  it("extracts AST text when markdownResponse is absent", () => {
    const snap = extractFrameSnapshot({
      data: {
        generate: {
          phase: "COMPLETED",
          turn: {
            response: {
              selectedParsedResponse: {
                constrainedChildren: [{ displayText: "Hello" }, { text: "World" }],
              },
            },
          },
        },
      },
    });
    expect(snap.text).toBe("Hello\nWorld");
  });
});

describe("streamGeminiWeb", () => {
  const session = { bl: "boq_bl", rpcPrefix: "/_/BardChatUi", xsrfToken: "xsrf_initial" };

  it("streams incremental deltas via ReadableStream before completion and returns final metadata", async () => {
    const f1 = JSON.stringify(makeFrame({ text: "Hel", conversationId: "c_1", requestId: "r_1", responseId: "rc_1" }));
    const f2 = JSON.stringify(
      makeFrame({
        text: "Hello world",
        phase: "COMPLETED",
        conversationId: "c_1",
        requestId: "r_1",
        responseId: "rc_1",
        thoughts: ["step 1"],
      }),
    );

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(chunkStream([")]}'\n", `[${f1},`, `${f2}]`], 5), { status: 200 }),
    );
    const deltas: string[] = [];

    const res = await streamGeminiWeb({
      prompt: "hi",
      session,
      onDelta: (t) => deltas.push(t),
      fetchImpl: mockFetch as any,
    });

    expect(deltas).toEqual(["Hel", "Hello world"]);
    expect(res).toEqual({
      text: "Hello world",
      thoughts: ["step 1"],
      conversationId: "c_1",
      requestId: "r_1",
      responseId: "rc_1",
      modelAttributionName: "",
    });
  });

  it("refreshes XSRF token once and retries when executeSubscription returns HTTP 400 XSRF error", async () => {
    const okFrame = JSON.stringify(
      makeFrame({ text: "Recovered", phase: "COMPLETED", conversationId: "c_2", requestId: "r_2", responseId: "rc_2" }),
    );
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("XsrfException: expired", { status: 400 }))
      .mockResolvedValueOnce(new Response("xsrf_fresh", { status: 200 }))
      .mockResolvedValueOnce(new Response(`[${okFrame}]`, { status: 200 }));
    const onXsrfRefreshed = vi.fn();

    const res = await streamGeminiWeb({
      prompt: "retry me",
      session,
      onXsrfRefreshed,
      fetchImpl: mockFetch as any,
    });

    expect(onXsrfRefreshed).toHaveBeenCalledWith("xsrf_fresh");
    expect(res.text).toBe("Recovered");
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("maps 1061 and 401 errors to GeminiStreamError with needsLogin=true", async () => {
    const err1061 = JSON.stringify(
      makeFrame({
        phase: "FAILED",
        error: { code: 1061, message: "Unauthenticated" },
      }),
    );
    const fetch1061 = vi.fn().mockResolvedValue(new Response(`[${err1061}]`, { status: 200 }));
    await expect(
      streamGeminiWeb({ prompt: "hi", session, fetchImpl: fetch1061 as any }),
    ).rejects.toMatchObject({ name: "GeminiStreamError", code: "auth", needsLogin: true });

    const fetch401 = vi.fn().mockResolvedValue(new Response("unauthorized", { status: 401 }));
    await expect(
      streamGeminiWeb({ prompt: "hi", session, fetchImpl: fetch401 as any }),
    ).rejects.toMatchObject({ name: "GeminiStreamError", code: "auth", needsLogin: true });
  });

  it("aborts cleanly via AbortSignal and fails fast on idle timeout", async () => {
    const controller = new AbortController();
    const hangingFetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    const abortPromise = streamGeminiWeb({
      prompt: "cancel",
      session,
      signal: controller.signal,
      fetchImpl: hangingFetch as any,
    });
    controller.abort();
    await expect(abortPromise).rejects.toThrow(GeminiStreamError);
    await expect(abortPromise).rejects.toMatchObject({ code: "abort" });

    const timeoutPromise = streamGeminiWeb({
      prompt: "slow",
      session,
      timeoutMs: 25,
      fetchImpl: hangingFetch as any,
    });
    await expect(timeoutPromise).rejects.toMatchObject({ code: "timeout" });
  });

  it("replays golden BG3 fixtures for standard streaming, multi-candidate thoughts, AST, 1061, and 429", async () => {
    const [f1, f2] = fixtures.standardStream.map((f) => JSON.stringify(f));
    const streamFetch = vi.fn().mockResolvedValue(
      new Response(chunkStream([")]}'\n[", `${f1},`, `${f2}]`], 2), { status: 200 }),
    );
    const deltas: string[] = [];
    const res = await streamGeminiWeb({
      prompt: "build",
      session,
      onDelta: (t) => deltas.push(t),
      fetchImpl: streamFetch as any,
    });
    expect(deltas).toHaveLength(2);
    expect(res.conversationId).toBe("c_fixture_001");
    expect(res.modelAttributionName).toBe("Gemini 4 Neon");
    expect(res.text).toContain('"op":"set_column"');

    const multi = extractFrameSnapshot(fixtures.thinkingAndMultiCandidate as Record<string, unknown>);
    expect(multi.responseId).toBe("rc_b");
    expect(multi.text).toBe("Selected candidate answer");
    expect(multi.thoughts).toEqual(["Checking schema", "Validating [Orders].[Total] column type"]);

    const ast = extractFrameSnapshot(fixtures.astOnly as Record<string, unknown>);
    expect(ast.text).toBe("Line 1\nLine 2");

    const fetch1061 = vi.fn().mockResolvedValue(
      new Response(`[${JSON.stringify(fixtures.error1061)}]`, { status: 200 }),
    );
    await expect(
      streamGeminiWeb({ prompt: "hi", session, fetchImpl: fetch1061 as any }),
    ).rejects.toMatchObject({ code: "auth", needsLogin: true });

    const fetch429 = vi.fn().mockResolvedValue(
      new Response(`[${JSON.stringify(fixtures.errorRateLimit)}]`, { status: 200 }),
    );
    await expect(
      streamGeminiWeb({ prompt: "hi", session, fetchImpl: fetch429 as any }),
    ).rejects.toMatchObject({ code: "protocol", message: "RESOURCE_EXHAUSTED: Quota exceeded" });
  });
});
