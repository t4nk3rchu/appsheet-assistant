import { describe, it, expect, vi } from "vitest";
import { handleCall, type AgentDeps } from "../src/lib/agent-link";
import { checkBox } from "../src/lib/build-box";
import { EMPTY_OBJECTS } from "../src/lib/app-objects";

const tables = [{ name: "Tasks", columns: [{ name: "status", type: "Text" }] }];
const change = { op: "set_column", table: "Tasks", column: "status", type: "Enum" };

function deps(over: Partial<AgentDeps> = {}): AgentDeps {
  return {
    getApp: async () => ({ appId: "A1", appName: "Tasks app" }),
    getTables: async () => tables,
    getAppObjects: async () => ({ ...EMPTY_OBJECTS, views: [{ name: "Tasks_Deck" }] }),
    stage: vi.fn((text: string, t: any) => checkBox(text, t)),
    runBuild: vi.fn(async () => [{ index: 0, op: "set_column", label: "Tasks.status", level: "ok" as const }]),
    lastBuild: () => null,
    ...over,
  };
}

describe("handleCall", () => {
  it("get_app returns app, tables and object names", async () => {
    const r: any = await handleCall("appsheet_get_app", {}, deps());
    expect(r).toMatchObject({ appId: "A1", appName: "Tasks app", tables, views: [{ name: "Tasks_Deck" }] });
  });
  it("get_app with no editor open is a clear error", async () => {
    await expect(handleCall("appsheet_get_app", {}, deps({ getApp: async () => ({ appId: null, appName: null }) })))
      .rejects.toThrow(/AppSheet editor/);
  });
  it("stage fills the box and returns plan + issues", async () => {
    const d = deps();
    const r: any = await handleCall("appsheet_stage_changeset", { appId: "A1", changes: [change] }, d);
    expect(d.stage).toHaveBeenCalledWith(JSON.stringify({ changes: [change] }, null, 2), tables);
    expect(r.changeCount).toBe(1);
    expect(r.plan).toHaveLength(1);
    expect(Array.isArray(r.issues)).toBe(true);
  });
  it("stage and build refuse a different app", async () => {
    await expect(handleCall("appsheet_stage_changeset", { appId: "OTHER", changes: [change] }, deps())).rejects.toThrow(/open app changed/);
    await expect(handleCall("appsheet_build", { appId: "OTHER" }, deps())).rejects.toThrow(/open app changed/);
  });
  it("stage needs a changes array", async () => {
    await expect(handleCall("appsheet_stage_changeset", { appId: "A1", changes: "x" }, deps())).rejects.toThrow(/array/);
  });
  it("build returns results and says nothing is saved", async () => {
    const r: any = await handleCall("appsheet_build", { appId: "A1" }, deps());
    expect(r.saved).toBe(false);
    expect(r.results[0]).toEqual({ label: "Tasks.status", level: "ok" });
  });
  it("build passes on the refusal reason", async () => {
    const d = deps({ runBuild: async () => { throw new Error("The Build box is empty — stage a changeset first."); } });
    await expect(handleCall("appsheet_build", { appId: "A1" }, d)).rejects.toThrow(/empty/);
  });
  it("get_build_result: none, then the last build", async () => {
    expect(await handleCall("appsheet_get_build_result", {}, deps())).toEqual({ status: "none" });
    const lb = { appId: "A1", by: "user" as const, at: 1, results: [] };
    expect(await handleCall("appsheet_get_build_result", {}, deps({ lastBuild: () => lb }))).toEqual({ status: "built", ...lb });
  });
  it("unknown tool", async () => {
    await expect(handleCall("nope", {}, deps())).rejects.toThrow(/Unknown tool/);
  });
});
