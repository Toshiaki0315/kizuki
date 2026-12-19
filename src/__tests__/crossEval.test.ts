import { describe, expect, it } from "vitest";
import { crossEvaluate, datasetName, defaultCrossDatasets, f1At, fromRelative, relativePosition, type DatasetRun } from "../lib/crossEval";
import type { MethodResultOk } from "../types";
import { failed, ok } from "./fixtures";

/** 20 points: training [0, 6), anomalous from `onset` on. */
const N = 20;
const truthFrom = (onset: number) => ({ kind: "labels" as const, labels: Array.from({ length: N }, (_, i) => (i >= onset ? 1 : 0)) });

/** A result whose training scores have median `p50` and whose auto thresholds are `w` / `a`. */
function result(id: string, scores: number[], p50 = 0, w = 1, a = 2): MethodResultOk {
  const r = ok(id, scores);
  return {
    ...r,
    auto_thresholds: { warning_threshold: w, anomaly_threshold: a },
    score_stats: { ...r.score_stats, train: { ...r.score_stats.train, p50 } },
  };
}

const run = (name: string, onset: number, results: MethodResultOk[] | Record<string, never> = {}): DatasetRun => ({
  path: `/s/${name}.csv`,
  name,
  gt: truthFrom(onset),
  train: { start: 0, end: 6 },
  results: Object.fromEntries((Array.isArray(results) ? results : []).map((r) => [r.method_id, r])),
});

/** Scores that are 0 before `onset` and `high` from it on. */
const step = (onset: number, high: number) => Array.from({ length: N }, (_, i) => (i >= onset ? high : 0));

describe("defaultCrossDatasets", () => {
  it("picks the samples that come with a ground truth column", () => {
    const samples = [
      { path: "/a.csv", file_name: "ファン-振動(正解付き).csv", machine: "ファン", kind: "振動(正解付き)" },
      { path: "/b.csv", file_name: "ポンプ-温度.csv", machine: "ポンプ", kind: "温度" },
      { path: "/c.csv", file_name: "fan-vibration(labeled).csv", machine: "fan", kind: "vibration(labeled)" },
    ];
    expect(defaultCrossDatasets(samples)).toEqual(["/a.csv", "/c.csv"]);
  });
});

describe("f1At", () => {
  it("scores the points at or above the threshold outside the training range", () => {
    const gt = truthFrom(10);
    expect(f1At(step(10, 5), gt, { start: 0, end: 6 }, 5)).toBe(1);
    // Nothing flagged: no detection at all counts as F1 0, not as missing.
    expect(f1At(step(10, 5), gt, { start: 0, end: 6 }, 6)).toBe(0);
    // Everything flagged: 10 of 14 evaluated points are anomalous.
    expect(f1At(step(10, 5), gt, { start: 0, end: 6 }, -1)).toBeCloseTo((2 * 10) / (10 + 14));
  });
});

describe("relative thresholds", () => {
  it("measure a threshold from the training median in steps of the auto threshold", () => {
    const r = result("z", step(10, 5), 1, 2, 3);
    expect(relativePosition(5, r, "anomaly")).toBe(2); // (5 - 1) / (3 - 1)
    expect(relativePosition(1.5, r, "warning")).toBe(0.5); // (1.5 - 1) / (2 - 1)
    expect(fromRelative(2, result("z", [], 10, 15, 20), "anomaly")).toBe(30);
  });

  it("are undefined when the auto threshold sits on the training median", () => {
    const flat = result("z", [], 2, 2, 2);
    expect(relativePosition(3, flat, "anomaly")).toBeNull();
    expect(fromRelative(1, flat, "anomaly")).toBeNull();
  });
});

describe("crossEvaluate", () => {
  it("scores each method on each dataset with its auto threshold and finds the stable ones", () => {
    const runs = [
      run("A", 10, [result("good", step(10, 5)), result("picky", step(10, 5))]),
      run("B", 12, [result("good", step(12, 5)), result("picky", step(12, 1.5))]),
    ];
    const report = crossEvaluate(runs, ["good", "picky"], "anomaly");
    const [good, picky] = report.rows;
    expect(good.methodId).toBe("good");
    expect(good.cells.map((c) => c?.autoF1)).toEqual([1, 1]);
    expect(good.meanAuto).toBe(1);
    expect(good.spread).toBe(0);
    expect(good.verdict).toBe("stable");
    // On B the anomalies only reach 1.5, below the auto threshold 2: missed.
    expect(picky.cells.map((c) => c?.autoF1)).toEqual([1, 0]);
    expect(picky.minAuto).toBe(0);
    expect(picky.verdict).toBe("dataDependent");
  });

  it("calls a method weak when it is poor everywhere, and sorts the best first", () => {
    const runs = [
      run("A", 10, [result("weak", step(10, 0.5)), result("good", step(10, 5))]),
      run("B", 12, [result("weak", step(12, 0.5)), result("good", step(12, 5))]),
    ];
    const report = crossEvaluate(runs, ["weak", "good"], "anomaly");
    expect(report.rows.map((r) => r.methodId)).toEqual(["good", "weak"]);
    expect(report.rows[1].verdict).toBe("weak");
  });

  it("calls a method weak when it is below 0.5 everywhere, however steady, but not when it is good somewhere", () => {
    // A: 3 of 10 anomalies above the auto threshold -> F1 6/13; B: 2 of 8 -> F1 4/10.
    const some = (onset: number, hits: number) => step(onset, 0.5).map((v, i) => (i >= onset && i < onset + hits ? 5 : v));
    const steadyLow = crossEvaluate([run("A", 10, [result("m", some(10, 3))]), run("B", 12, [result("m", some(12, 2))])], ["m"], "anomaly");
    expect(steadyLow.rows[0].spread).toBeLessThan(0.2);
    expect(steadyLow.rows[0].verdict).toBe("weak");
    const oneGood = crossEvaluate([run("A", 10, [result("m", some(10, 10))]), run("B", 12, [result("m", some(12, 2))])], ["m"], "anomaly");
    expect(oneGood.rows[0].verdict).toBe("dataDependent");
  });

  it("shows that a threshold tuned on one dataset does worse on another", () => {
    // A: anomalies at 4, normal points up to 0 -> tuned between them (2 = 1.0 x auto).
    // B: normal points reach 3 after training: A's tuned rule (2) now raises false alarms.
    const bScores = step(12, 4).map((v, i) => (i >= 6 && i < 12 ? 3 : v));
    const runs = [run("A", 10, [result("m", step(10, 4))]), run("B", 12, [result("m", bScores)])];
    const [row] = crossEvaluate(runs, ["m"], "anomaly").rows;
    const [a, b] = row.cells;
    expect(a?.bestF1).toBe(1);
    expect(b?.bestF1).toBe(1); // B tuned on B: 3.5 separates them
    // A's rule on B flags all 14 points: 8 hits, 6 false alarms.
    expect(b?.transferF1).toBeCloseTo((2 * 8) / (8 + 14));
    expect(a?.transferF1).toBe(1); // B's stricter rule (3.5) still separates A
    expect(row.meanBest).toBe(1);
    expect(row.meanTransfer).toBeLessThan(1);
  });

  it("summarises tuned, transferred and auto F1 over every method", () => {
    const bScores = step(12, 4).map((v, i) => (i >= 6 && i < 12 ? 3 : v));
    const runs = [
      run("A", 10, [result("m", step(10, 4)), result("n", step(10, 5))]),
      run("B", 12, [result("m", bScores), result("n", step(12, 5))]),
    ];
    const { summary } = crossEvaluate(runs, ["m", "n"], "anomaly");
    expect(summary.datasets).toBe(2);
    expect(summary.meanBest).toBe(1);
    expect(summary.meanTransfer).toBeGreaterThan(0.5);
    expect(summary.meanTransfer).toBeLessThan(1);
    expect(summary.meanAuto).not.toBeNull();
  });

  it("leaves out failed methods and datasets without anomalies to find", () => {
    const runs = [
      run("A", 10, [result("m", step(10, 5))]),
      { ...run("B", 12), results: { m: failed("m") } },
      run("C", N, [result("m", step(N, 5))]), // nothing anomalous outside training
    ];
    const report = crossEvaluate(runs, ["m", "missing"], "anomaly");
    expect(report.skipped).toEqual(["C"]);
    expect(report.runs.map((r) => r.name)).toEqual(["A", "B"]);
    const [m, missing] = report.rows;
    expect(m.cells[1]).toBeNull();
    expect(m.meanAuto).toBe(1);
    // One dataset is not enough to tell stable from data dependent, nor to transfer a threshold.
    expect(m.verdict).toBeNull();
    expect(m.cells[0]?.transferF1).toBeNull();
    expect(missing.meanAuto).toBeNull();
    expect(missing.verdict).toBeNull();
  });

  it("uses the warning threshold when warnings count as detections", () => {
    const runs = [run("A", 10, [result("m", step(10, 1.5))]), run("B", 12, [result("m", step(12, 1.5))])];
    expect(crossEvaluate(runs, ["m"], "anomaly").rows[0].meanAuto).toBe(0);
    expect(crossEvaluate(runs, ["m"], "warning").rows[0].meanAuto).toBe(1);
  });
});

describe("datasetName", () => {
  it("drops the extension and the ground truth mark", () => {
    expect(datasetName("冷却ファン-軸受振動(正解付き).csv")).toBe("冷却ファン-軸受振動");
    expect(datasetName("fan-vibration (labeled).CSV")).toBe("fan-vibration");
    expect(datasetName("ポンプ-温度.csv")).toBe("ポンプ-温度");
  });
});
