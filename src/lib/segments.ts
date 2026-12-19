import type { Label } from "../types";

export interface Segment {
  start: number;
  end: number;
  label: Exclude<Label, "normal">;
}

/** Contiguous runs of warning/anomaly labels, with inclusive start and end indices. */
export function labelSegments(labels: ReadonlyArray<Label>): Segment[] {
  const segments: Segment[] = [];
  labels.forEach((label, i) => {
    if (label === "normal") return;
    const last = segments[segments.length - 1];
    if (last && last.label === label && last.end === i - 1) {
      last.end = i;
    } else {
      segments.push({ start: i, end: i, label });
    }
  });
  return segments;
}

/** Join segments with at most `maxGap` normal points between them; anomaly wins over warning. */
export function mergeSegments(segments: ReadonlyArray<Segment>, maxGap: number): Segment[] {
  const merged: Segment[] = [];
  for (const s of segments) {
    const last = merged[merged.length - 1];
    if (last && s.start - last.end - 1 <= maxGap) {
      last.end = Math.max(last.end, s.end);
      if (s.label === "anomaly") last.label = "anomaly";
    } else {
      merged.push({ ...s });
    }
  }
  return merged;
}
