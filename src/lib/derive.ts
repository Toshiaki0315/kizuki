import type { MethodResult, MethodResultOk, SampleFile, Thresholds } from "../types";
import { evaluate, type Evaluation } from "./thresholds";

export type ThresholdOverrides = Record<string, Thresholds>;

/** Methods checked by default, following docs/design/gui-mockup.jpg. */
export const DEFAULT_SELECTION = [
  "zscore",
  "mad",
  "ewma_residual",
  "cusum",
  "pca",
  "mahalanobis",
  "one_class_svm",
  "isolation_forest",
  "lof",
  "gmm",
  "mlp_autoencoder",
];

const DEFAULT_SAMPLE = "CNCフライス盤-振動.csv";

export function pickDefaultSample(samples: ReadonlyArray<SampleFile>): SampleFile | undefined {
  return samples.find((s) => s.file_name === DEFAULT_SAMPLE) ?? samples[0];
}

export function effectiveThresholds(result: MethodResultOk, overrides: ThresholdOverrides): Thresholds {
  return overrides[result.method_id] ?? result.applied_thresholds;
}

export function evaluateResult(result: MethodResultOk, overrides: ThresholdOverrides): Evaluation {
  const thr = effectiveThresholds(result, overrides);
  return evaluate(result.scores, thr.warning_threshold, thr.anomaly_threshold);
}

/** A result is stale when the training range (start or end) changed after it was computed. */
export function isStale(result: MethodResult | undefined, trainRatio: number, trainStartRatio = 0): boolean {
  return (
    result?.status === "ok" &&
    (Math.abs(result.train_ratio - trainRatio) > 1e-9 || Math.abs((result.train_start_ratio ?? 0) - trainStartRatio) > 1e-9)
  );
}

export interface Range {
  min: number;
  max: number;
  step: number;
}

export function sliderRange(result: MethodResultOk, thr: Thresholds): Range {
  let min = Math.min(result.score_stats.all.min, thr.warning_threshold);
  let max = Math.max(result.score_stats.all.max, thr.anomaly_threshold);
  if (max - min < 1e-9) {
    min -= 0.5;
    max += 0.5;
  }
  return { min, max, step: (max - min) / 1000 };
}
