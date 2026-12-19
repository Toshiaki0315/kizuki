import { describe, expect, it } from "vitest";
import { minMaxDownsample } from "../lib/downsample";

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
