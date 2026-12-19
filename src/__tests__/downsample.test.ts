import { describe, expect, it } from "vitest";
import { drawIndices, minMaxDownsample } from "../lib/downsample";

describe("minMaxDownsample", () => {
  it("returns the input when it already fits", () => {
    expect(minMaxDownsample([1, 2, 3], 10)).toEqual({ x: [0, 1, 2], y: [1, 2, 3] });
  });

  it("keeps each bucket's min and max so spikes survive", () => {
    const ys = Array.from({ length: 100 }, (_, i) => (i === 57 ? 99 : 0));
    const { x, y } = minMaxDownsample(ys, 10);
    expect(y.length).toBeLessThanOrEqual(20);
    expect(Math.max(...y)).toBe(99);
    expect(x[y.indexOf(99)]).toBe(57);
    expect([...x]).toEqual([...x].sort((a, b) => a - b));
  });

  it("skips null scores", () => {
    const { y } = minMaxDownsample([null, null, 5, null], 1);
    expect(y).toEqual([5]);
  });
});

describe("drawIndices", () => {
  const range = (n: number) => Array.from({ length: n }, (_, i) => i);

  it("draws every point of the range when it fits the budget, with one neighbour on each side", () => {
    expect(drawIndices([range(100)], 10, 20, 10)).toEqual(range(13).map((i) => i + 9));
    expect(drawIndices([range(100)], 0, 99, 100)).toEqual(range(100));
  });

  it("keeps the lowest and highest point of every series in each bucket, and both ends", () => {
    const a = range(10_000).map(() => 0);
    const b = range(10_000).map(() => 0);
    a[1234] = 50; // a spike in one series
    b[8765] = -50; // a dip in the other
    const idx = drawIndices([a, b], 0, 9999, 100);
    expect(idx.length).toBeLessThan(500);
    expect(idx).toContain(1234);
    expect(idx).toContain(8765);
    expect(idx[0]).toBe(0);
    expect(idx.at(-1)).toBe(9999);
    expect([...idx].sort((x, y) => x - y)).toEqual(idx);
    expect(new Set(idx).size).toBe(idx.length);
  });

  it("keeps the first flagged point of each kind in every bucket, so no marker disappears", () => {
    const flat = range(10_000).map(() => 1);
    const warn = (i: number) => i >= 5000 && i < 5003;
    const anomaly = (i: number) => i === 7777;
    const idx = drawIndices([flat], 0, 9999, 50, [warn, anomaly]);
    expect(idx).toContain(5000);
    expect(idx).toContain(7777);
  });

  it("only looks at the visible part, and skips missing values", () => {
    const v: Array<number | null> = range(10_000).map((i) => (i % 2 ? null : i % 1000));
    const idx = drawIndices([v], 2000, 2999, 10);
    expect(idx[0]).toBe(1999);
    expect(idx.at(-1)).toBe(3000);
    expect(idx.filter((i) => i > 2000 && i < 2999).every((i) => v[i] !== null)).toBe(true);
  });
});
