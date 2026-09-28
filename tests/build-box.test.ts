import { describe, it, expect } from "vitest";
import { checkBox, buildRefusal } from "../src/lib/build-box";

const tables = [{ name: "Tasks", columns: [{ name: "status", type: "Text" }] }];
const good = JSON.stringify({ changes: [{ op: "set_column", table: "Tasks", column: "status", type: "Enum" }] });

describe("checkBox", () => {
  it("empty box: nothing to check", () => {
    expect(checkBox("  ", tables)).toEqual({ parseErr: false, validation: null });
  });
  it("strips ```json fences and prose around the object", () => {
    const r = checkBox("Here:\n```json\n" + good + "\n```", tables);
    expect(r.parseErr).toBe(false);
    expect(r.validation?.normalized.length).toBe(1);
  });
  it("invalid JSON is a parse error", () => {
    expect(checkBox("{ nope", tables).parseErr).toBe(true);
  });
  it("a parse error carries JSON.parse's own why/where message", () => {
    const r = checkBox("{ nope", tables);
    expect(r.parseErrDetail).toBeTruthy();
    expect(typeof r.parseErrDetail).toBe("string");
  });
});

describe("buildRefusal", () => {
  it("empty / invalid / errors / nothing applicable each get a reason", () => {
    expect(buildRefusal("", checkBox("", tables))).toMatch(/empty/);
    expect(buildRefusal("{x", checkBox("{x", tables))).toMatch(/valid JSON/);
    const bad = JSON.stringify({ changes: [{ op: "set_column", table: "Nope", column: "x" }] });
    expect(buildRefusal(bad, checkBox(bad, tables))).toMatch(/error/);
  });
  it("a clean changeset is allowed", () => {
    expect(buildRefusal(good, checkBox(good, tables))).toBeNull();
  });
});
