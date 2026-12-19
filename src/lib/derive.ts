import type { MethodResult, MethodResultOk, SampleFile, Thresholds } from "../types";
import { bestEventF1Threshold, bestF1Threshold, scoreDetection, type DetectionScore, type DetectLevel, type GroundTruth } from "./evaluation";
import { evaluate, type Evaluation } from "./thresholds";

export type ThresholdOverrides = Record<string, Thresholds>;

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

/** Ground truth and what counts as a detection, when the user has set one. */
export interface EvaluationSetting {
  truth: GroundTruth;
  level: DetectLevel;
  timestamps: string[] | null;
}

/** How well a result (with the thresholds shown now) finds the ground-truth anomalies. */
export function scoreResult(result: MethodResultOk, overrides: ThresholdOverrides, setting: EvaluationSetting): DetectionScore {
  const train = { start: result.train_start_index ?? 0, end: result.train_end_index };
  return scoreDetection(evaluateResult(result, overrides).labels, setting.truth, train, setting.level);
}

/** A threshold that fits the ground truth best, for the threshold that decides a detection. */
export interface SuggestedThreshold {
  which: keyof Thresholds;
  value: number;
  f1: number;
  /** The threshold with the best period F1, when the ground truth has a period outside training. */
  byEvent?: { value: number; f1: number } | null;
}

/**
 * The threshold that fits the ground truth best: the warning threshold when any flag counts as
 * a detection, the anomaly threshold when only anomalies do. Null when there is nothing to find.
 */
export function suggestThreshold(result: MethodResultOk, setting: EvaluationSetting): SuggestedThreshold | null {
  const train = { start: result.train_start_index ?? 0, end: result.train_end_index };
  const best = bestF1Threshold(result.scores, setting.truth, train);
  if (!best) return null;
  const which = setting.level === "warning" ? "warning_threshold" : "anomaly_threshold";
  const event = bestEventF1Threshold(result.scores, setting.truth, train);
  return { which, value: best.threshold, f1: best.f1, byEvent: event && { value: event.threshold, f1: event.f1 } };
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
