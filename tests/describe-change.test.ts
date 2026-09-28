// tests/describe-change.test.ts — the board's plain-language, translated
// per-op description, used both for the queued (pre-build) board rows and
// for mapping a built FillResult back to the user's own change (see
// src/sidebar/tabs.tsx `if (lastBuild)` branch).
import { describe, it, expect } from "vitest";
import { describeChange } from "../src/lib/describe-change";
import { dict } from "../src/sidebar/i18n";
import type { Change } from "../src/lib/changeset";

const en = dict("en");
const vi = dict("vi");

describe("describeChange", () => {
  it("set_column: names the changed fields, type shown as an arrow", () => {
    const ch: Change = { op: "set_column", table: "TICKETS", column: "status", type: "Enum", validIf: "true" };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Change column status (type → Enum, Valid if)");
    expect(r.where).toBe("TICKETS");
  });

  it("set_column: translates to Vietnamese", () => {
    const ch: Change = { op: "set_column", table: "TICKETS", column: "status", type: "Enum", validIf: "true" };
    const r = describeChange(ch, vi);
    expect(r.change).toBe("Sửa cột status (kiểu → Enum, Valid if)");
    expect(r.where).toBe("TICKETS");
  });

  it("set_column: no bits when no expr/switch fields set", () => {
    const ch: Change = { op: "set_column", table: "TICKETS", column: "id" };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Change column id");
    expect(r.where).toBe("TICKETS");
  });

  it("add_virtual_column", () => {
    const ch: Change = { op: "add_virtual_column", table: "LOGS", name: "test_summary", type: "Text" };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Add virtual column test_summary (Text)");
    expect(r.where).toBe("LOGS");
  });

  it("set_table: names which settings changed", () => {
    const ch: Change = { op: "set_table", table: "TICKETS", dataFilter: "[owner]=USEREMAIL()" };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Table settings (security filter)");
    expect(r.where).toBe("TICKETS");
  });

  it("set_table: both settings", () => {
    const ch: Change = { op: "set_table", table: "TICKETS", dataFilter: "x", updateModeExpression: "y" };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Table settings (security filter, updates formula)");
  });

  it("add_view: a table-bound view", () => {
    const ch: Change = { op: "add_view", table: "TICKETS", name: "Tickets_by_status", viewType: "deck" };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Add deck view Tickets_by_status");
    expect(r.where).toBe("TICKETS");
  });

  it("add_view: a dashboard has no table — where is UX", () => {
    const ch: Change = { op: "add_view", name: "Overview", viewType: "dashboard" };
    const r = describeChange(ch, en);
    expect(r.where).toBe("UX");
  });

  it("set_view", () => {
    const ch: Change = { op: "set_view", view: "TICKET", table: "TICKETS", groupBy: [{ column: "status" }] };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Edit view TICKET");
    expect(r.where).toBe("TICKETS");
  });

  it("add_slice", () => {
    const ch: Change = { op: "add_slice", name: "Open tickets", table: "TICKETS", rowFilter: "true" };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Add slice Open tickets");
    expect(r.where).toBe("TICKETS");
  });

  it("set_slice: falls back to the slice name when there's no table", () => {
    const ch: Change = { op: "set_slice", slice: "Open tickets" };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Edit slice Open tickets");
    expect(r.where).toBe("Open tickets"); // never "—" — the slice itself is the target
  });

  it("add_action", () => {
    const ch: Change = { op: "add_action", table: "TICKETS", name: "Mark done", actionType: "SET_COLUMN_VALUE" };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Add action Mark done (Set column value)");
    expect(r.where).toBe("TICKETS");
  });

  it("set_action: falls back to the action name when there's no table", () => {
    const ch: Change = { op: "set_action", action: "Mark done" };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Edit action Mark done");
    expect(r.where).toBe("Mark done");
  });

  it("add_format_rule", () => {
    const ch: Change = { op: "add_format_rule", table: "TICKETS", name: "Overdue" };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Add format rule Overdue");
    expect(r.where).toBe("TICKETS");
  });

  it("set_format_rule: falls back to the rule name when there's no table", () => {
    const ch: Change = { op: "set_format_rule", rule: "Overdue" };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Edit format rule Overdue");
    expect(r.where).toBe("Overdue");
  });

  it("add_bot: data-change event", () => {
    const ch: Change = {
      op: "add_bot", name: "Notify owner", table: "TICKETS", eventType: "data_change",
      steps: [{ task: "email" }, { task: "notification" }],
    };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Add bot Notify owner (data change), 2 steps");
    expect(r.where).toBe("TICKETS");
  });

  it("add_bot: scheduled event — where is Automation", () => {
    const ch: Change = {
      op: "add_bot", name: "Notify owner", eventType: "scheduled", frequency: "Daily",
      steps: [{ task: "email" }],
    };
    const r = describeChange(ch, en);
    expect(r.change).toBe("Add bot Notify owner (scheduled daily), 1 steps");
    expect(r.where).toBe("Automation");
  });

  it("never returns an em dash for 'where' when the change has a target", () => {
    const ops: Change[] = [
      { op: "set_column", table: "T", column: "c" },
      { op: "add_virtual_column", table: "T", name: "v", type: "Text" },
      { op: "set_table", table: "T" },
      { op: "add_view", table: "T", name: "V", viewType: "deck" },
      { op: "set_view", view: "V" },
      { op: "add_slice", name: "S", table: "T" },
      { op: "set_slice", slice: "S" },
      { op: "add_action", table: "T", name: "A", actionType: "EDIT_RECORD" },
      { op: "set_action", action: "A" },
      { op: "add_format_rule", table: "T", name: "R" },
      { op: "set_format_rule", rule: "R" },
      { op: "add_bot", name: "B", table: "T", steps: [{ task: "email" }] },
    ];
    for (const ch of ops) expect(describeChange(ch, en).where).not.toBe("—");
  });

  it("is pure and never throws on a malformed/unknown change", () => {
    expect(() => describeChange({} as any, en)).not.toThrow();
    expect(() => describeChange({ op: "not_a_real_op" } as any, en)).not.toThrow();
    expect(() => describeChange(null as any, en)).not.toThrow();
  });

  // ---- jargon tags (src/lib/jargon.ts) — which glossary terms a change
  // names, for the board's per-row jargon-help triggers (src/sidebar/kit.tsx).
  describe("jargon", () => {
    it("set_column: tags each present expr/switch field that's in the glossary", () => {
      const ch: Change = { op: "set_column", table: "T", column: "c", validIf: "true", showIf: "true" };
      expect(describeChange(ch, en).jargon.sort()).toEqual(["showIf", "validIf"]);
    });
    it("set_column: suggestedValues/displayName/resetIf aren't glossary terms", () => {
      const ch: Change = { op: "set_column", table: "T", column: "c", suggestedValues: "x", displayName: "y", resetIf: "true" } as any;
      expect(describeChange(ch, en).jargon).toEqual([]);
    });
    it("set_table: dataFilter tags securityFilter", () => {
      const ch: Change = { op: "set_table", table: "T", dataFilter: "x" };
      expect(describeChange(ch, en).jargon).toEqual(["securityFilter"]);
    });
    it("add_virtual_column / add_slice / add_format_rule / add_bot each tag their own term", () => {
      expect(describeChange({ op: "add_virtual_column", table: "T", name: "v", type: "Text" }, en).jargon).toEqual(["virtualColumn"]);
      expect(describeChange({ op: "add_slice", name: "S", table: "T" }, en).jargon).toEqual(["slice"]);
      expect(describeChange({ op: "add_format_rule", table: "T", name: "R" }, en).jargon).toEqual(["formatRule"]);
      expect(describeChange({ op: "add_bot", name: "B", table: "T", steps: [] }, en).jargon).toEqual(["bot"]);
    });
    it("an op with no glossary terms tags nothing", () => {
      expect(describeChange({ op: "add_view", name: "V", viewType: "deck" }, en).jargon).toEqual([]);
    });
  });
});
