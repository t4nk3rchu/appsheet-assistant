// tests/edit-box.test.ts — pure JSON-editing helpers for the Build box text:
// per-row Remove (src/sidebar/tabs.tsx Board) and "Retry failed only".
import { describe, it, expect } from "vitest";
import { parseRawChanges, changesetText, removeChangeAt, changesetFromIndices } from "../src/lib/edit-box";

const two = JSON.stringify({ changes: [{ op: "set_column", column: "a" }, { op: "set_column", column: "b" }] });

describe("parseRawChanges", () => {
  it("empty box: an empty list, not an error", () => {
    expect(parseRawChanges("  ")).toEqual([]);
  });
  it("reads the changes array, tolerating ```json fences and prose", () => {
    expect(parseRawChanges("Here:\n```json\n" + two + "\n```")).toEqual([
      { op: "set_column", column: "a" }, { op: "set_column", column: "b" },
    ]);
  });
  it("unparsable JSON returns null", () => {
    expect(parseRawChanges("{ nope")).toBeNull();
  });
  it("valid JSON with no changes array is an empty list, not null", () => {
    expect(parseRawChanges("{}")).toEqual([]);
  });
});

describe("changesetText", () => {
  it("pretty-prints a {\"changes\": [...]} box", () => {
    expect(changesetText([{ op: "set_column" }])).toBe(JSON.stringify({ changes: [{ op: "set_column" }] }, null, 2));
  });
});

describe("removeChangeAt", () => {
  it("drops the change at the given index, keeps the rest in order", () => {
    const out = removeChangeAt(two, 0);
    expect(JSON.parse(out).changes).toEqual([{ op: "set_column", column: "b" }]);
  });
  it("removing the only change leaves an empty changes array", () => {
    const one = JSON.stringify({ changes: [{ op: "set_column", column: "a" }] });
    expect(JSON.parse(removeChangeAt(one, 0)).changes).toEqual([]);
  });
  it("unparsable box text is returned unchanged", () => {
    expect(removeChangeAt("{ nope", 0)).toBe("{ nope");
  });
});

describe("changesetFromIndices", () => {
  it("keeps only the given indices, in the order given", () => {
    const changes = [{ op: "a" }, { op: "b" }, { op: "c" }];
    const out = changesetFromIndices(changes, [2, 0]);
    expect(JSON.parse(out).changes).toEqual([{ op: "c" }, { op: "a" }]);
  });
  it("skips out-of-range indices", () => {
    const changes = [{ op: "a" }];
    expect(JSON.parse(changesetFromIndices(changes, [0, 5])).changes).toEqual([{ op: "a" }]);
  });
});
