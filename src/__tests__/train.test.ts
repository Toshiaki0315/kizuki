import { describe, expect, it } from "vitest";
import { percentToRatio, trainSplitIndex } from "../lib/train";

describe("trainSplitIndex", () => {
  it("mirrors methods.base.train_split_index", () => {
    expect(trainSplitIndex(10000, 0.3)).toBe(3000);
    expect(trainSplitIndex(20, 0.1)).toBe(10);
    expect(trainSplitIndex(50, 0.999)).toBe(49);
  });
});

describe("percentToRatio", () => {
  it("clamps the UI percentage to the open interval the CLI accepts", () => {
    expect(percentToRatio(30)).toBeCloseTo(0.3);
    expect(percentToRatio(0)).toBeCloseTo(0.01);
    expect(percentToRatio(100)).toBeCloseTo(0.99);
    expect(percentToRatio(Number.NaN)).toBeCloseTo(0.3);
  });
});
