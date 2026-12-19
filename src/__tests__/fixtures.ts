import type { MethodMetadata, MethodResultError, MethodResultOk } from "../types";

export function meta(id: string, ja = id, en = id): MethodMetadata {
  return {
    id,
    category: "statistical",
    name: { ja, en },
    summary: { ja: `${ja}の概要`, en: `${en} summary` },
    algorithm: { ja: `${ja}の仕組み`, en: `${en} algorithm` },
    pros: { ja: ["速い", "簡単"], en: ["Fast", "Simple"] },
    cons: { ja: ["正規分布を仮定"], en: ["Assumes Gaussian"] },
    highlight: { ja: "高速", en: "Fast" },
    default_params: { eps: 1e-6 },
  };
}

export function ok(id: string, scores: number[] = [0, 1, 2, 3, 4], ratio = 0.3): MethodResultOk {
  return {
    method_id: id,
    name: { ja: `${id}-ja`, en: `${id}-en` },
    category: "statistical",
    status: "ok",
    train_ratio: ratio,
    train_end_index: 2,
    train_start_ratio: 0,
    train_start_index: 0,
    params: { eps: 1e-6 },
    auto_thresholds: { warning_threshold: 2, anomaly_threshold: 3 },
    applied_thresholds: { warning_threshold: 2, anomaly_threshold: 3 },
    metrics: { fit_ms: 12.34, score_ms: 1.2, normal_count: 2, warning_count: 1, anomaly_count: 2 },
    score_stats: {
      train: { min: 0, max: 1, mean: 0.5, std: 0.5, p50: 0.5, p95: 1, p99: 1 },
      all: { min: 0, max: 4, mean: 2, std: 1.4, p50: 2, p95: 4, p99: 4 },
    },
    scores,
    labels: ["normal", "normal", "warning", "anomaly", "anomaly"],
  };
}

export function failed(id: string): MethodResultError {
  return { method_id: id, name: { ja: `${id}-ja`, en: `${id}-en` }, category: "x", status: "error", error: "boom" };
}
