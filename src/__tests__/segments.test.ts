import { describe, expect, it } from "vitest";
import { labelSegments, mergeSegments } from "../lib/segments";

describe("labelSegments", () => {
  it("merges consecutive non-normal labels into inclusive ranges", () => {
    const labels = ["normal", "warning", "warning", "anomaly", "normal", "anomaly"] as const;
    expect(labelSegments([...labels])).toEqual([
      { start: 1, end: 2, label: "warning" },
      { start: 3, end: 3, label: "anomaly" },
      { start: 5, end: 5, label: "anomaly" },
    ]);
  });

  it("returns nothing for all-normal data", () => {
    expect(labelSegments(["normal", "normal"])).toEqual([]);
  });
});

describe("mergeSegments", () => {
  it("joins segments separated by small gaps and keeps the most severe label", () => {
    const merged = mergeSegments(
      [
        { start: 0, end: 1, label: "warning" },
        { start: 3, end: 4, label: "anomaly" },
        { start: 20, end: 21, label: "warning" },
      ],
      2,
    );
    expect(merged).toEqual([
      { start: 0, end: 4, label: "anomaly" },
      { start: 20, end: 21, label: "warning" },
    ]);
  });

  it("returns segments unchanged when gaps are larger than allowed", () => {
    const segs = [{ start: 0, end: 0, label: "warning" as const }, { start: 5, end: 5, label: "anomaly" as const }];
    expect(mergeSegments(segs, 1)).toEqual(segs);
  });
});
