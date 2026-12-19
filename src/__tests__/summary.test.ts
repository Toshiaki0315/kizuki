// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { buildSummaryTable } from "../ui/summary";
import { failed, meta, ok } from "./fixtures";

const metas = { zscore: meta("zscore", "Zスコア法", "Z-Score"), mad: meta("mad"), lof: meta("lof") };

describe("buildSummaryTable", () => {
  it("shows counts after threshold overrides, timings and the highlight", () => {
    const table = buildSummaryTable({
      results: [ok("zscore"), failed("mad")],
      metas,
      overrides: { zscore: { warning_threshold: 0.5, anomaly_threshold: 10 } },
      active: "zscore",
      locale: "ja",
      limit: 5,
      onSelect: vi.fn(),
    });
    const rows = [...table.querySelectorAll("tbody tr")];
    expect(rows).toHaveLength(2);
    const cells = [...rows[0].querySelectorAll("td")].map((td) => td.textContent);
    expect(cells).toEqual(["Zスコア法", "4件", "0件", "12.3 ms", "1.2 ms", "高速"]);
    expect(rows[0].classList.contains("active")).toBe(true);
    expect(rows[1].textContent).toContain("エラー");
  });

  it("limits rows and lets the user pick the active method", () => {
    const onSelect = vi.fn();
    const table = buildSummaryTable({
      results: [ok("zscore"), ok("mad"), ok("lof")],
      metas,
      overrides: {},
      active: null,
      locale: "en",
      limit: 2,
      onSelect,
    });
    const rows = table.querySelectorAll<HTMLTableRowElement>("tbody tr");
    expect(rows).toHaveLength(2);
    rows[1].click();
    expect(onSelect).toHaveBeenCalledWith("mad");
  });
});
