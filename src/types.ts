export type Locale = "ja" | "en";
export type Label = "normal" | "warning" | "anomaly";

export interface LocalizedText {
  ja: string;
  en: string;
}

export interface MethodMetadata {
  id: string;
  category: string;
  name: LocalizedText;
  summary: LocalizedText;
  algorithm: LocalizedText;
  pros: { ja: string[]; en: string[] };
  cons: { ja: string[]; en: string[] };
  highlight: LocalizedText;
  default_params: Record<string, unknown>;
}

export interface Thresholds {
  warning_threshold: number;
  anomaly_threshold: number;
}

export interface ScoreStats {
  min: number;
  max: number;
  mean: number;
  std: number;
  p50: number;
  p95: number;
  p99: number;
}

export interface MethodMetrics {
  fit_ms: number;
  score_ms: number;
  normal_count: number;
  warning_count: number;
  anomaly_count: number;
}

interface MethodResultBase {
  method_id: string;
  name: LocalizedText;
  category: string;
}

export interface MethodResultOk extends MethodResultBase {
  status: "ok";
  train_ratio: number;
  train_end_index: number;
  train_start_ratio: number;
  train_start_index: number;
  params: Record<string, unknown>;
  auto_thresholds: Thresholds;
  applied_thresholds: Thresholds;
  metrics: MethodMetrics;
  score_stats: { train: ScoreStats; all: ScoreStats };
  scores: Array<number | null>;
  /**
   * Per-point labels with the applied thresholds. The GUI asks the engine to leave them out and
   * works them out from the scores and the thresholds shown (`evaluateResult`).
   */
  labels?: Label[];
}

export interface MethodResultError extends MethodResultBase {
  status: "error";
  error: string;
}

export type MethodResult = MethodResultOk | MethodResultError;

export interface ComparisonResult {
  n_samples: number;
  n_features: number;
  train_ratio: number;
  train_end_index: number;
  train_start_ratio: number;
  train_start_index: number;
  feature_columns: string[];
  results: MethodResult[];
}

export interface Series {
  n_samples: number;
  feature_columns: string[];
  timestamps: string[] | null;
  values: number[][];
  /** Suggested normal training range; older engines may omit it. */
  train_range?: TrainRangeSuggestion;
  /** 0/1 labels from the CSV's label column (used only to evaluate methods); null or missing when there is none. */
  ground_truth?: { column: string; labels: number[] } | null;
  /** Stands for the sensor values, to tell later whether they are still the same. */
  fingerprint?: string;
}

export interface SampleFile {
  path: string;
  file_name: string;
  machine: string;
  kind: string;
}

/** Whether the user's Python environment can run the bundled scripts (Rust `python_status`). */
export interface PythonStatus {
  ready: boolean;
  python: string;
  version: string | null;
  message: string | null;
  setup_command: string;
}

/** Normal training range suggested by methods/train_range.py when a CSV is loaded. */
export interface TrainRangeSuggestion {
  start_index: number;
  end_index: number;
  start_percent: number;
  end_percent: number;
  mode: "auto" | "default";
  change_index: number | null;
  warmup_detected: boolean;
  reason: LocalizedText;
}
