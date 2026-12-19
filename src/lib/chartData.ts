import type { Label } from "../types";

export function indexAxis(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

/** Values of points with the given label (null elsewhere), drawn as markers on the signal chart. */
export function markerSeries(values: ReadonlyArray<number>, labels: ReadonlyArray<Label> | null, kind: Label): Array<number | null> {
  return values.map((v, i) => (labels && labels[i] === kind ? v : null));
}
