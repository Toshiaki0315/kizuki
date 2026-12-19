// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { buildMatrixTable } from "../ui/matrix";
import { failed, meta, ok } from "./fixtures";

describe("buildMatrixTable", () => {
  it("lists every result with status, thresholds and score statistics", () => {
    const onSelect = vi.fn();
    const table = buildMatrixTable({
      results: [ok("zscore"), ok("mad", undefined, 0.5), failed("lof")],
      metas: { zscore: meta("zscore", "Zスコア法") },
      overrides: {},
      trainRatio: 0.3,
      active: "zscore",
      locale: "ja",
      onSelect,
    });
    const rows = table.querySelectorAll<HTMLTableRowElement>("tbody tr");
    expect(rows).toHaveLength(3);
    const first = [...rows[0].querySelectorAll("td")].map((td) => td.textContent);
    expect(first[0]).toBe("Zスコア法");
    expect(first[1]).toBe("完了");
    expect(first[7]).toBe("2.000 / 3.000");
    expect(rows[1].textContent).toContain("要再学習");
    expect(rows[2].textContent).toContain("エラー: boom");
    expect(rows[0].querySelector("canvas")).not.toBeNull();
    rows[1].click();
    expect(onSelect).toHaveBeenCalledWith("mad");
  });
});
