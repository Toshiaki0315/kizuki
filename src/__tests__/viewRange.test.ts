import { describe, expect, it } from "vitest";
import { MIN_VIEW_POINTS, normalizeView, panView, sameView, zoomView } from "../lib/viewRange";

const N = 1001; // x runs 0..1000

describe("normalizeView", () => {
  it("treats the whole series (or more) as no zoom", () => {
    expect(normalizeView({ min: 0, max: 1000 }, N)).toBeNull();
    expect(normalizeView({ min: -5, max: 2000 }, N)).toBeNull();
    expect(normalizeView(null, N)).toBeNull();
  });

  it("clamps a partial view into the data", () => {
    expect(normalizeView({ min: -10, max: 300 }, N)).toEqual({ min: 0, max: 300 });
    expect(normalizeView({ min: 900, max: 1200 }, N)).toEqual({ min: 900, max: 1000 });
  });

  it("ignores empty or invalid views", () => {
    expect(normalizeView({ min: 5, max: 5 }, N)).toBeNull();
    expect(normalizeView({ min: Number.NaN, max: 5 }, N)).toBeNull();
    expect(normalizeView({ min: 0, max: 10 }, 1)).toBeNull();
  });
});

describe("zoomView", () => {
  it("zooms in around the centre of the current view", () => {
    expect(zoomView(null, N, 0.5)).toEqual({ min: 250, max: 750 });
    expect(zoomView({ min: 200, max: 600 }, N, 0.5)).toEqual({ min: 300, max: 500 });
  });

  it("keeps the point under the cursor in place", () => {
    expect(zoomView(null, N, 0.5, 100)).toEqual({ min: 50, max: 550 });
  });

  it("zooms out up to the whole series and stays inside the data", () => {
    expect(zoomView({ min: 0, max: 200 }, N, 2)).toEqual({ min: 0, max: 400 });
    expect(zoomView({ min: 300, max: 700 }, N, 4)).toBeNull();
  });

  it("never zooms in below the minimum number of points", () => {
    const v = zoomView({ min: 500, max: 510 }, N, 0.1);
    expect(v && v.max - v.min).toBe(MIN_VIEW_POINTS);
  });
});

describe("panView", () => {
  it("moves the view by a fraction of its width without leaving the data", () => {
    expect(panView({ min: 200, max: 400 }, N, 0.5)).toEqual({ min: 300, max: 500 });
    expect(panView({ min: 100, max: 300 }, N, -1)).toEqual({ min: 0, max: 200 });
    expect(panView({ min: 800, max: 950 }, N, 1)).toEqual({ min: 850, max: 1000 });
  });

  it("does nothing when the whole series is shown", () => {
    expect(panView(null, N, 0.5)).toBeNull();
  });
});

describe("sameView", () => {
  it("compares views with a small tolerance", () => {
    expect(sameView(null, null)).toBe(true);
    expect(sameView({ min: 1, max: 2 }, { min: 1 + 1e-9, max: 2 })).toBe(true);
    expect(sameView({ min: 1, max: 2 }, null)).toBe(false);
    expect(sameView({ min: 1, max: 2 }, { min: 1, max: 3 })).toBe(false);
  });
});
