import { describe, it, expect } from "vitest";
import { visibleTabIds, ALL_TAB_IDS } from "../src/sidebar/tab-rules";

describe("visibleTabIds", () => {
  it("coding agent: Build + About only", () => {
    expect(visibleTabIds("agent")).toEqual(["build", "contact"]);
  });
  it("every other provider: all tabs", () => {
    for (const p of ["gemini", "deepseek", "claude"]) expect(visibleTabIds(p)).toEqual(ALL_TAB_IDS);
  });
});
