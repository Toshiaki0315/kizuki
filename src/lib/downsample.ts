export interface XY {
  x: number[];
  y: number[];
}

/** Keep each bucket's min and max (in index order) so short spikes stay visible in sparklines. */
export function minMaxDownsample(values: ReadonlyArray<number | null>, buckets: number): XY {
  const x: number[] = [];
  const y: number[] = [];
  if (values.length <= buckets * 2) {
    values.forEach((v, i) => {
      if (v !== null) {
        x.push(i);
        y.push(v);
      }
    });
    return { x, y };
  }
  const size = values.length / buckets;
  for (let b = 0; b < buckets; b++) {
    let lo = -1;
    let hi = -1;
    for (let i = Math.floor(b * size); i < Math.floor((b + 1) * size); i++) {
      const v = values[i];
      if (v === null) continue;
      if (lo < 0 || v < (values[lo] as number)) lo = i;
      if (hi < 0 || v > (values[hi] as number)) hi = i;
    }
    for (const i of lo === hi ? [lo] : [Math.min(lo, hi), Math.max(lo, hi)]) {
      if (i >= 0) {
        x.push(i);
        y.push(values[i] as number);
      }
    }
  }
  return { x, y };
}

/**
 * Sample indices to draw for the visible samples [from, to], plus one neighbour on each side so
 * the lines reach the edges. When that is more than about four points per bucket, each of
 * `buckets` buckets (about one per pixel) keeps only the lowest and highest point of every
 * series and the first point each `flagged` test accepts, so spikes and markers stay visible.
 * Returned in index order, without repeats.
 */
export function drawIndices(
  series: ReadonlyArray<ReadonlyArray<number | null>>,
  from: number,
  to: number,
  buckets: number,
  flagged: ReadonlyArray<(i: number) => boolean> = [],
): number[] {
  const n = series[0]?.length ?? 0;
  const lo = Math.max(0, Math.floor(from) - 1);
  const hi = Math.min(n - 1, Math.ceil(to) + 1);
  const count = hi - lo + 1;
  if (count <= 0) return [];
  if (count <= buckets * 4) return Array.from({ length: count }, (_, k) => lo + k);

  const out: number[] = [lo];
  const size = count / buckets;
  for (let b = 0; b < buckets; b++) {
    const start = lo + Math.floor(b * size);
    const end = Math.min(hi + 1, lo + Math.floor((b + 1) * size));
    const keep = new Set<number>();
    for (const values of series) {
      let min = -1;
      let max = -1;
      for (let i = start; i < end; i++) {
        const v = values[i];
        if (v === null || v === undefined) continue;
        if (min < 0 || v < (values[min] as number)) min = i;
        if (max < 0 || v > (values[max] as number)) max = i;
      }
      if (min >= 0) keep.add(min).add(max);
    }
    for (const test of flagged) {
      for (let i = start; i < end; i++) {
        if (test(i)) {
          keep.add(i);
          break;
        }
      }
    }
    out.push(...[...keep].sort((x, y) => x - y));
  }
  out.push(hi);
  return out.filter((i, k) => k === 0 || i > out[k - 1]);
}
