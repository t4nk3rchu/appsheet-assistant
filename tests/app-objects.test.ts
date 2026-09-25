import { describe, it, expect } from "vitest";
import { extractAppObjects, EMPTY_OBJECTS } from "../src/lib/app-objects";

const app = {
  appTemplate: {
    Presentation: {
      Views: [{ Name: "Tasks_Deck", ViewType: "deck", Table: "Tasks" }], // VIEWS_FIXTURE
      FormatRules: [{ Name: "Overdue", TableOrSlice: "Tasks" }],
    },
    AppData: {
      TableSlices: [{ Name: "Open tasks", SourceTable: "Tasks" }],
      DataActions: [{ Name: "Mark done", Table: "Tasks", ActionType: "SET_COLUMN_VALUE" }, { Name: null }],
    },
    Behavior: { AppBots: [{ Name: "Notify owner" }] },
  },
};

describe("extractAppObjects", () => {
  it("reads every list from the app definition", () => {
    expect(extractAppObjects(app)).toEqual({
      views: [{ name: "Tasks_Deck", type: "deck", table: "Tasks" }],
      slices: [{ name: "Open tasks", table: "Tasks" }],
      actions: [{ name: "Mark done", table: "Tasks", type: "SET_COLUMN_VALUE" }],
      formatRules: [{ name: "Overdue", table: "Tasks" }],
      bots: [{ name: "Notify owner" }],
    });
  });
  it("missing sections give empty lists, never throw", () => {
    expect(extractAppObjects(null)).toEqual(EMPTY_OBJECTS);
    expect(extractAppObjects({ appTemplate: {} })).toEqual(EMPTY_OBJECTS);
  });
});
