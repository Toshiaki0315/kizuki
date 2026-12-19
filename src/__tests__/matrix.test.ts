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

  it("adds F1 by period, which credits a late but sure detection", () => {
    // "late" flags only the last point of the period from 3: point-wise F1 0.67, but the period was found.
    const table = buildMatrixTable({
      ...base,
      results: [ok("zscore"), ok("late", [0, 0, 0, 0, 4])],
      evaluation: { truth: { kind: "onset", index: 3 }, level: "warning", timestamps: null },
    });
    const head = [...table.querySelectorAll("th")];
    const col = head.findIndex((th) => th.textContent === "区間 F1");
    expect(col).toBe(head.findIndex((th) => th.textContent === "F1") + 1);
    expect(head[col].getAttribute("title")).toContain("どこかで検知");
    const cell = (i: number, c: number) => table.querySelectorAll("tbody tr")[i].querySelectorAll("td")[c];
    expect([cell(0, col - 1).textContent, cell(0, col).textContent]).toEqual(["0.80", "0.80"]);
    expect([cell(1, col - 1).textContent, cell(1, col).textContent]).toEqual(["0.67", "1.00"]);
    expect(cell(0, col - 1).classList.contains("best")).toBe(true);
    expect(cell(1, col).classList.contains("best")).toBe(true);
  });

  it("counts false alarms as alarms, next to the false alarm points", () => {
    const table = buildMatrixTable({
      ...base,
      results: [ok("zscore"), ok("late", [0, 0, 0, 0, 4]), ok("noisy", [0, 0, 4, 0, 4])],
      evaluation: { truth: { kind: "onset", index: 3 }, level: "warning", timestamps: null },
    });
    const head = [...table.querySelectorAll("th")];
    const col = head.findIndex((th) => th.textContent === "誤報の回数");
    expect(col).toBe(head.findIndex((th) => th.textContent === "誤検知") + 1);
    expect(head[col].getAttribute("title")).toContain("1回");
    const cells = [...table.querySelectorAll("tbody tr")].map((tr) => tr.querySelectorAll("td")[col]);
    expect(cells.map((c) => c.textContent)).toEqual(["1回", "0回", "1回"]);
    expect(cells.map((c) => c.classList.contains("best"))).toEqual([false, true, false]);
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
