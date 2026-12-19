import { describe, expect, it } from "vitest";
import { indexAxis, markerSeries } from "../lib/chartData";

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
