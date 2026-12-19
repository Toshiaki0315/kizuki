/** Same split as methods.base.train_split_index. */
export function trainSplitIndex(nSamples: number, trainRatio: number): number {
  return Math.max(10, Math.min(nSamples - 1, Math.floor(nSamples * trainRatio)));
}

/** Convert the UI percentage to a ratio inside (0, 1), which the CLI requires. */
export function percentToRatio(percent: number): number {
  if (!Number.isFinite(percent)) return 0.3;
  return Math.min(99, Math.max(1, percent)) / 100;
}
