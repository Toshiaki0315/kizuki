import { describe, expect, it } from "vitest";
import { menuAction } from "../lib/menuActions";

describe("menuAction", () => {
  it("maps the File menu ids sent by the Rust side", () => {
    expect(menuAction("open-csv")).toEqual({ kind: "open" });
    expect(menuAction("open-settings")).toEqual({ kind: "settings" });
    expect(menuAction("export-html")).toEqual({ kind: "export", report: "html" });
    expect(menuAction("export-summary")).toEqual({ kind: "export", report: "summary" });
    expect(menuAction("export-points")).toEqual({ kind: "export", report: "points" });
    expect(menuAction("open-project")).toEqual({ kind: "openProject" });
    expect(menuAction("save-project")).toEqual({ kind: "saveProject" });
  });

  it("ignores anything else", () => {
    expect(menuAction("quit")).toBeNull();
    expect(menuAction(42)).toBeNull();
  });
});
