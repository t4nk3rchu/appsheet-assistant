import { describe, it, expect } from "vitest";
import {
  extractChangesetJson,
  hashSchema,
  decideTurn,
  buildSessionMessage,
  GEMINI_WEB_WORKSPACE_GUARD,
} from "../src/lib/claude-msg";

describe("extractChangesetJson", () => {
  it("returns clean JSON unchanged", () => {
    expect(extractChangesetJson('{"changes":[]}')).toBe('{"changes":[]}');
  });
  it("strips ```json fences", () => {
    expect(extractChangesetJson('```json\n{"changes":[]}\n```')).toBe('{"changes":[]}');
  });
  it("pulls the object out of surrounding prose", () => {
    expect(extractChangesetJson('Sure! Here you go:\n{"changes":[{"op":"x"}]}\nHope that helps'))
      .toBe('{"changes":[{"op":"x"}]}');
  });
  it("ignores braces inside thinking preamble or trailing prose", () => {
    const reply =
      'Thinking: {check schema [Status]} first.\n```json\n{"changes":[{"op":"set_column","table":"T","column":"C"}]}\n```\nDone {enjoy}!';
    expect(extractChangesetJson(reply)).toBe('{"changes":[{"op":"set_column","table":"T","column":"C"}]}');
  });
  it("extracts valid changeset object even when unfenced prose contains {braces}", () => {
    const reply = 'Note {not json} before {"changes":[{"op":"add_view","name":"V"}]} and {after}';
    expect(extractChangesetJson(reply)).toBe('{"changes":[{"op":"add_view","name":"V"}]}');
  });
  it("returns null when there is no object", () => {
    expect(extractChangesetJson("no json here")).toBeNull();
  });
});

describe("hashSchema", () => {
  const a = [{ name: "T", columns: [{ name: "c", type: "Text" }] }] as any;
  const b = [{ name: "T", columns: [{ name: "c", type: "Number" }] }] as any;
  it("is stable for the same input", () => {
    expect(hashSchema(a)).toBe(hashSchema(a));
  });
  it("changes when a column type changes", () => {
    expect(hashSchema(a)).not.toBe(hashSchema(b));
  });
});

describe("decideTurn", () => {
  it("first turn: instructions not sent yet, schema counts as changed", () => {
    const r = decideTurn(null, "h1", "http:c1", "build");
    expect(r.systemSent).toBe(false);
    expect(r.schemaChanged).toBe(true);
    expect(r.next).toEqual({ sent: ["build"], schemaHash: "h1", sessionKey: "http:c1" });
  });
  it("same tool again, same schema: nothing to re-send", () => {
    const r = decideTurn({ sent: ["build"], schemaHash: "h1", sessionKey: "http:c1" }, "h1", "http:c1", "build");
    expect(r.systemSent).toBe(true);
    expect(r.schemaChanged).toBe(false);
  });
  it("after Link (schema sent, no instructions): Build's instructions are still sent", () => {
    const r = decideTurn({ sent: [], schemaHash: "h1", sessionKey: "http:c1" }, "h1", "http:c1", "build");
    expect(r.systemSent).toBe(false);
    expect(r.schemaChanged).toBe(false);
  });
  it("a different tool in the same conversation: its own instructions are sent", () => {
    const r = decideTurn({ sent: ["build"], schemaHash: "h1", sessionKey: "http:c1" }, "h1", "http:c1", "types");
    expect(r.systemSent).toBe(false);
    expect(r.next.sent).toEqual(["build", "types"]);
  });
  it("changed schema: schema re-sent, instructions not", () => {
    const r = decideTurn({ sent: ["build"], schemaHash: "h1", sessionKey: "http:c1" }, "h2", "http:c1", "build");
    expect(r.systemSent).toBe(true);
    expect(r.schemaChanged).toBe(true);
    expect(r.next.schemaHash).toBe("h2");
  });
  it("a different sessionKey is a different conversation: everything re-sent", () => {
    const r = decideTurn({ sent: ["build"], schemaHash: "h1", sessionKey: "http:c1" }, "h1", "http:c2", "build");
    expect(r.systemSent).toBe(false);
    expect(r.schemaChanged).toBe(true);
    expect(r.next).toEqual({ sent: ["build"], schemaHash: "h1", sessionKey: "http:c2" });
  });
});

describe("buildSessionMessage", () => {
  const base = { system: "SPEC+RULES", prompt: "add a bot", schemaText: "SCHEMA", needsSchema: true };
  it("first use: instructions + schema + prompt", () => {
    expect(buildSessionMessage({ ...base, systemSent: false, schemaChanged: true })).toBe("SPEC+RULES\n\nSCHEMA\n\nadd a bot");
  });
  it("later turn, unchanged schema: just the prompt", () => {
    expect(buildSessionMessage({ ...base, systemSent: true, schemaChanged: false })).toBe("add a bot");
  });
  it("needsSchema false: never includes schema even when changed (e.g. Ask AI)", () => {
    expect(buildSessionMessage({ ...base, needsSchema: false, systemSent: true, schemaChanged: true })).toBe("add a bot");
  });
  it("workspaceGuard: included once on first turn and omitted on follow-up turns", () => {
    const first = buildSessionMessage({ ...base, systemSent: false, schemaChanged: true, workspaceGuard: true });
    expect(first).toContain(GEMINI_WEB_WORKSPACE_GUARD);
    expect(first).toBe(`SPEC+RULES\n\n${GEMINI_WEB_WORKSPACE_GUARD}\n\nSCHEMA\n\nadd a bot`);

    const followUp = buildSessionMessage({ ...base, systemSent: true, schemaChanged: false, workspaceGuard: true });
    expect(followUp).toBe("add a bot");
  });
});
