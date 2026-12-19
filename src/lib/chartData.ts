import type { Label } from "../types";

export function indexAxis(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

/** Values of points with the given label (null elsewhere), drawn as markers on the signal chart. */
export function markerSeries(values: ReadonlyArray<number>, labels: ReadonlyArray<Label> | null, kind: Label): Array<number | null> {
  return values.map((v, i) => (labels && labels[i] === kind ? v : null));
}

/**
 * y range over every value of every series (plus `extra`, e.g. thresholds), padded by `pad` of the span.
 * The charts keep it while zooming or moving, so the y axis never jumps.
 */
export function fixedYRange(
  series: ReadonlyArray<ReadonlyArray<number | null>>,
  extra: ReadonlyArray<number>,
  pad: number,
): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  const take = (v: number | null) => {
    if (v === null || !Number.isFinite(v)) return;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  };
  for (const values of series) for (const v of values) take(v);
  for (const v of extra) take(v);
  if (lo > hi) lo = hi = 0;
  const margin = (hi - lo || 1) * pad;
  return [lo - margin, hi + margin];
}
