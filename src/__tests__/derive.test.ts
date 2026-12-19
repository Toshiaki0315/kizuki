import { describe, expect, it } from "vitest";
import {
  effectiveThresholds,
  evaluateResult,
  isStale,
  pickDefaultSample,
  sliderRange,
  suggestThreshold,
} from "../lib/derive";
import type { MethodResultOk, SampleFile } from "../types";

function result(overrides: Partial<MethodResultOk> = {}): MethodResultOk {
  return {
    method_id: "zscore",
    name: { ja: "Zスコア法", en: "Z-Score" },
    category: "statistical",
    status: "ok",
    train_ratio: 0.3,
    train_end_index: 3,
    train_start_ratio: 0,
    train_start_index: 0,
    params: {},
    auto_thresholds: { warning_threshold: 2, anomaly_threshold: 3 },
    applied_thresholds: { warning_threshold: 2, anomaly_threshold: 3 },
    metrics: { fit_ms: 1, score_ms: 1, normal_count: 3, warning_count: 1, anomaly_count: 1 },
    score_stats: {
      train: { min: 0, max: 1, mean: 0.5, std: 0.1, p50: 0.5, p95: 0.9, p99: 1 },
      all: { min: 0, max: 4, mean: 1, std: 1, p50: 1, p95: 3, p99: 4 },
    },
    scores: [0, 1, 1, 2.5, 4],
    labels: ["normal", "normal", "normal", "warning", "anomaly"],
    ...overrides,
  };
}

describe("effectiveThresholds / evaluateResult", () => {
  it("uses the engine's thresholds until the user overrides them", () => {
    const r = result();
    expect(effectiveThresholds(r, {})).toEqual(r.applied_thresholds);
    const overrides = { zscore: { warning_threshold: 0.5, anomaly_threshold: 10 } };
    expect(effectiveThresholds(r, overrides).anomaly_threshold).toBe(10);
    expect(evaluateResult(r, overrides).counts).toEqual({ normal: 1, warning: 4, anomaly: 0 });
  });
});

describe("isStale", () => {
  it("flags results computed with another training range", () => {
    expect(isStale(result(), 0.3)).toBe(false);
    expect(isStale(result(), 0.4)).toBe(true);
  });

  it("also compares the start of the range", () => {
    expect(isStale(result({ train_start_ratio: 0.05 }), 0.3, 0.05)).toBe(false);
    expect(isStale(result(), 0.3, 0.05)).toBe(true);
  });

  it("never flags missing or failed results", () => {
    expect(isStale(undefined, 0.4)).toBe(false);
  });
});

describe("sliderRange", () => {
  it("spans the score range and always contains the thresholds", () => {
    const r = sliderRange(result(), { warning_threshold: -1, anomaly_threshold: 9 });
    expect(r.min).toBeLessThanOrEqual(-1);
    expect(r.max).toBeGreaterThanOrEqual(9);
    expect(r.step).toBeGreaterThan(0);
  });

  it("handles constant scores", () => {
    const flat = result({ score_stats: { ...result().score_stats, all: { ...result().score_stats.all, min: 1, max: 1 } } });
    const r = sliderRange(flat, { warning_threshold: 1, anomaly_threshold: 1 });
    expect(r.max).toBeGreaterThan(r.min);
  });
});

describe("defaults", () => {
  it("prefers the sample shown in the design, else the first one", () => {
    const s = (file_name: string): SampleFile => ({ path: `/s/${file_name}`, file_name, machine: "", kind: "" });
    expect(pickDefaultSample([s("A-1.csv"), s("CNCフライス盤-振動.csv")])?.file_name).toBe("CNCフライス盤-振動.csv");
    expect(pickDefaultSample([s("A-1.csv")])?.file_name).toBe("A-1.csv");
    expect(pickDefaultSample([])).toBeUndefined();
  });
});

describe("suggestThreshold", () => {
  const setting = (level: "warning" | "anomaly") => ({ truth: { kind: "onset" as const, index: 3 }, level, timestamps: null });

  it("suggests the threshold that decides a detection: the warning one, or the anomaly one", () => {
    const r = result({ scores: [0, 1, 1, 2.5, 4], train_end_index: 2 });
    expect(suggestThreshold(r, setting("warning"))).toMatchObject({ which: "warning_threshold", f1: 1 });
    expect(suggestThreshold(r, setting("anomaly"))).toMatchObject({ which: "anomaly_threshold", f1: 1 });
    expect(suggestThreshold(r, setting("warning"))!.value).toBeCloseTo(1.75);
  });

  it("also suggests the threshold with the best period F1", () => {
    // One flag finds the period (points 3-4), so the period F1 prefers flagging 4 alone.
    const r = result({ scores: [0, 1, 1, 2.5, 4], train_end_index: 2 });
    const byEvent = suggestThreshold(r, setting("anomaly"))!.byEvent!;
    expect(byEvent.value).toBeCloseTo(3.25);
    expect(byEvent.f1).toBe(1);
  });

  it("has nothing to suggest when no anomaly lies outside the training range", () => {
    expect(suggestThreshold(result({ train_end_index: 5 }), setting("warning"))).toBeNull();
  });
});
