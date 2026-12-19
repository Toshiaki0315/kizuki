import type { TrainRangeSuggestion } from "../types";

/** Training range as whole percents of the series: [start, end). */
export interface TrainPercents {
  start: number;
  end: number;
}

/** Smallest training range the GUI allows, in percent. */
export const MIN_TRAIN_GAP = 5;

/** Same split as methods.base.train_split_index. */
export function trainSplitIndex(nSamples: number, trainRatio: number): number {
  return Math.max(10, Math.min(nSamples - 1, Math.floor(nSamples * trainRatio)));
}

/** Same as methods.base.train_start_index: keeps at least 10 training points. */
export function trainStartIndex(nSamples: number, startRatio: number, endIndex: number): number {
  return Math.max(0, Math.min(Math.floor(nSamples * startRatio), endIndex - 10));
}

/** Convert the UI end percentage to a ratio inside (0, 1), which the CLI requires. */
export function percentToRatio(percent: number): number {
  if (!Number.isFinite(percent)) return 0.3;
  return Math.min(99, Math.max(1, percent)) / 100;
}

/** Convert the UI start percentage to a ratio in [0, 1). */
export function startToRatio(percent: number): number {
  if (!Number.isFinite(percent)) return 0;
  return Math.min(98, Math.max(0, percent)) / 100;
}

export function trainIndices(nSamples: number, p: TrainPercents): { start: number; end: number } {
  const end = trainSplitIndex(nSamples, percentToRatio(p.end));
  return { start: trainStartIndex(nSamples, startToRatio(p.start), end), end };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Apply a start or end edit, keeping 0 <= start, end <= 99 and end - start >= MIN_TRAIN_GAP. */
export function adjustTrainPercents(current: TrainPercents, edit: Partial<TrainPercents>): TrainPercents {
  if (edit.start !== undefined && Number.isFinite(edit.start)) {
    const start = clamp(edit.start, 0, 99 - MIN_TRAIN_GAP);
    return { start, end: Math.max(current.end, start + MIN_TRAIN_GAP) };
  }
  if (edit.end !== undefined && Number.isFinite(edit.end)) {
    const end = clamp(edit.end, MIN_TRAIN_GAP, 99);
    return { start: Math.min(current.start, end - MIN_TRAIN_GAP), end };
  }
  return current;
}

export function suggestedPercents(s: TrainRangeSuggestion): TrainPercents {
  return { start: s.start_percent, end: s.end_percent };
}
