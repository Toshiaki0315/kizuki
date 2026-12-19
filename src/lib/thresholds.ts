import type { Label } from "../types";

export interface Evaluation {
  labels: Label[];
  counts: Record<Label, number>;
}

/** Re-classify scores without retraining (same rule as methods.base.evaluate_thresholds). */
export function evaluate(scores: ReadonlyArray<number | null>, warning: number, anomaly: number): Evaluation {
  const counts: Record<Label, number> = { normal: 0, warning: 0, anomaly: 0 };
  const labels = scores.map((s): Label => {
    const label: Label = s === null ? "normal" : s >= anomaly ? "anomaly" : s >= warning ? "warning" : "normal";
    counts[label] += 1;
    return label;
  });
  return { labels, counts };
}
