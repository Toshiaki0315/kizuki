import { describe, expect, it } from "vitest";
import { fixedYRange, indexAxis, markerSeries } from "../lib/chartData";

describe("markerSeries", () => {
  it("keeps values only where the label matches", () => {
    expect(markerSeries([5, 6, 7, 8], ["normal", "warning", "anomaly", "warning"], "warning")).toEqual([null, 6, null, 8]);
  });

  it("returns all nulls when there are no labels yet", () => {
    expect(markerSeries([1, 2], null, "anomaly")).toEqual([null, null]);
  });
});

describe("indexAxis", () => {
  it("builds the x values 0..n-1", () => {
    expect(indexAxis(3)).toEqual([0, 1, 2]);
  });
});

describe("fixedYRange", () => {
  it("spans every value of every series, not just the visible part, with padding", () => {
    expect(fixedYRange([[0, 5], [10, null]], [], 0.1)).toEqual([-1, 11]);
  });

  it("includes extra values such as thresholds", () => {
    expect(fixedYRange([[1, 2]], [5], 0)).toEqual([1, 5]);
  });

  it("gives a usable range for flat or empty data", () => {
    expect(fixedYRange([[3, 3]], [], 0.1)).toEqual([2.9, 3.1]);
    expect(fixedYRange([[null, Number.NaN]], [], 0.1)).toEqual([-0.1, 0.1]);
  });
});
