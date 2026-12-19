// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { buildExportPanel } from "../ui/exportPanel";

describe("buildExportPanel", () => {
  it("offers the three report formats", () => {
    const onExport = vi.fn();
    const root = buildExportPanel({ locale: "ja", enabled: true }, { onExport });
    const buttons = [...root.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["HTMLレポート", "サマリーCSV (手法ごと)", "時系列CSV (全データ点)"]);
    buttons[1].click();
    expect(onExport).toHaveBeenCalledWith("summary");
  });

  it("is disabled until there are results, with a hint", () => {
    const root = buildExportPanel({ locale: "ja", enabled: false }, { onExport: vi.fn() });
    expect([...root.querySelectorAll("button")].every((b) => b.disabled)).toBe(true);
    expect(root.querySelector(".muted")?.textContent).toContain("実行");
  });
});
