import { describe, it, expect } from "vitest";
import { extractAppObjects, EMPTY_OBJECTS } from "../src/lib/app-objects";

const app = {
  appTemplate: {
    Presentation: {
      Controls: [{ Name: "Tasks_Deck", Action: "deck", TableOrFolderName: "Tasks" }],
      FormatRules: [{ Name: "Overdue", TableOrSlice: "Tasks" }],
    },
    AppData: {
      TableSlices: [{ Name: "Open tasks", SourceTable: "Tasks" }],
      DataActions: [{ Name: "Mark done", Table: "Tasks", ActionType: "SET_COLUMN_VALUE" }, { Name: "Compose Email (useremail)", Table: "_Per User Settings", ActionType: "EMAIL" }, { Name: null }],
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
  it("drops views, slices, actions, and format rules whose table starts with _", () => {
    const appWithSystemTables = {
      appTemplate: {
        Presentation: {
          Controls: [
            { Name: "Tasks_Deck", Action: "deck", TableOrFolderName: "Tasks" },
            { Name: "Settings_Form", Action: "form", TableOrFolderName: "_Per User Settings" },
          ],
          FormatRules: [
            { Name: "Overdue", TableOrSlice: "Tasks" },
            { Name: "System_Rule", TableOrSlice: "_System" },
          ],
        },
        AppData: {
          TableSlices: [
            { Name: "Open tasks", SourceTable: "Tasks" },
            { Name: "System slice", SourceTable: "_Per User Settings" },
          ],
          DataActions: [{ Name: "Mark done", Table: "Tasks", ActionType: "SET_COLUMN_VALUE" }],
        },
        Behavior: { AppBots: [{ Name: "Notify owner" }] },
      },
    };
    expect(extractAppObjects(appWithSystemTables)).toEqual({
      views: [{ name: "Tasks_Deck", type: "deck", table: "Tasks" }],
      slices: [{ name: "Open tasks", table: "Tasks" }],
      actions: [{ name: "Mark done", table: "Tasks", type: "SET_COLUMN_VALUE" }],
      formatRules: [{ name: "Overdue", table: "Tasks" }],
      bots: [{ name: "Notify owner" }],
    });
  });
});
