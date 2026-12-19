export type Locale = "ja" | "en";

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
  default_params: Record<string, unknown>;
}

export interface DetectionResult {
  method_id: string;
  train_ratio: number;
  train_end_index: number;
  auto_thresholds: {
    warning_threshold: number;
    anomaly_threshold: number;
  };
  applied_thresholds: {
    warning_threshold: number;
    anomaly_threshold: number;
  };
  metrics: {
    fit_ms: number;
    score_ms: number;
    normal_count: number;
    warning_count: number;
    anomaly_count: number;
  };
  scores: number[];
  labels: Array<"normal" | "warning" | "anomaly">;
}
