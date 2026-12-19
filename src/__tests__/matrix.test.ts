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
    const shifted = buildMatrixTable({
      results: [ok("zscore")], metas: {}, overrides: {}, trainRatio: 0.3, trainStartRatio: 0.1, active: null, locale: "ja", onSelect,
    });
    expect(shifted.textContent).toContain("要再学習");
    rows[1].click();
    expect(onSelect).toHaveBeenCalledWith("mad");
  });
});

describe("buildMatrixTable with ground truth", () => {
  // fixtures: 5 points, training [0, 2); scores 0..4 with thresholds 2 / 3 -> labels . . W A A
  const base = {
    metas: {},
    overrides: {},
    trainRatio: 0.3,
    active: null,
    locale: "ja" as const,
    onSelect: vi.fn(),
  };

  it("adds the evaluation columns and marks the best value of each", () => {
    const late = ok("late", [0, 0, 0, 0, 4]);
    const table = buildMatrixTable({
      ...base,
      results: [ok("zscore"), late],
      evaluation: { truth: { kind: "onset", index: 3 }, level: "warning", timestamps: null },
    });
    const head = [...table.querySelectorAll("th")].map((th) => th.textContent);
    expect(head).toContain("検知遅れ");
    expect(head).toContain("誤検知");
    expect(head).toContain("F1");
    const rows = table.querySelectorAll("tbody tr");
    const cells = (i: number) => [...rows[i].querySelectorAll("td")];
    const col = (name: string) => head.indexOf(name);
    expect(cells(0)[col("検知遅れ")].textContent).toBe("+0点");
    expect(cells(0)[col("誤検知")].textContent).toBe("1点");
    expect(cells(1)[col("検知遅れ")].textContent).toBe("+1点");
    expect(cells(1)[col("誤検知")].textContent).toBe("0点");
    expect(cells(0)[col("検知遅れ")].classList.contains("best")).toBe(true);
    expect(cells(1)[col("誤検知")].classList.contains("best")).toBe(true);
  });

  it("shows a missed event", () => {
    const table = buildMatrixTable({
      ...base,
      results: [ok("flat", [0, 0, 0, 0, 0])],
      evaluation: { truth: { kind: "onset", index: 3 }, level: "anomaly", timestamps: null },
    });
    expect(table.textContent).toContain("見逃し");
  });

  it("has no evaluation columns without ground truth", () => {
    const table = buildMatrixTable({ ...base, results: [ok("zscore")] });
    expect(table.textContent).not.toContain("検知遅れ");
  });
});
