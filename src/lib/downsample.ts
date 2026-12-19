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
