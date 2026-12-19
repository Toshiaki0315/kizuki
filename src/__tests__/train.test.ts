import { describe, expect, it } from "vitest";
import {
  MIN_TRAIN_GAP,
  adjustTrainPercents,
  percentToRatio,
  startToRatio,
  suggestedPercents,
  trainIndices,
  trainSplitIndex,
  trainStartIndex,
} from "../lib/train";
import type { TrainRangeSuggestion } from "../types";

describe("trainSplitIndex", () => {
  it("mirrors methods.base.train_split_index", () => {
    expect(trainSplitIndex(10000, 0.3)).toBe(3000);
    expect(trainSplitIndex(20, 0.1)).toBe(10);
    expect(trainSplitIndex(50, 0.999)).toBe(49);
  });
});

describe("trainStartIndex", () => {
  it("mirrors methods.base.train_start_index", () => {
    expect(trainStartIndex(1000, 0.2, 500)).toBe(200);
    expect(trainStartIndex(1000, 0.495, 500)).toBe(490);
    expect(trainStartIndex(1000, -0.5, 500)).toBe(0);
  });
});

describe("percentToRatio / startToRatio", () => {
  it("clamps the UI percentage to the open interval the CLI accepts", () => {
    expect(percentToRatio(30)).toBeCloseTo(0.3);
    expect(percentToRatio(0)).toBeCloseTo(0.01);
    expect(percentToRatio(100)).toBeCloseTo(0.99);
    expect(percentToRatio(Number.NaN)).toBeCloseTo(0.3);
  });

  it("allows the start to be 0", () => {
    expect(startToRatio(0)).toBe(0);
    expect(startToRatio(12)).toBeCloseTo(0.12);
    expect(startToRatio(-3)).toBe(0);
    expect(startToRatio(Number.NaN)).toBe(0);
  });
});

describe("trainIndices", () => {
  it("turns the percents into the engine's sample indices", () => {
    expect(trainIndices(10000, { start: 5, end: 31 })).toEqual({ start: 500, end: 3100 });
    expect(trainIndices(10000, { start: 0, end: 30 })).toEqual({ start: 0, end: 3000 });
  });
});

describe("adjustTrainPercents", () => {
  const range = { start: 5, end: 30 };

  it("applies an edit that keeps a valid range", () => {
    expect(adjustTrainPercents(range, { end: 40 })).toEqual({ start: 5, end: 40 });
    expect(adjustTrainPercents(range, { start: 10 })).toEqual({ start: 10, end: 30 });
  });

  it("pushes the other end to keep the minimum gap", () => {
    expect(adjustTrainPercents(range, { start: 28 })).toEqual({ start: 28, end: 28 + MIN_TRAIN_GAP });
    expect(adjustTrainPercents(range, { end: 7 })).toEqual({ start: 7 - MIN_TRAIN_GAP, end: 7 });
  });

  it("clamps to the allowed limits", () => {
    expect(adjustTrainPercents(range, { end: 150 })).toEqual({ start: 5, end: 99 });
    expect(adjustTrainPercents(range, { start: 99 })).toEqual({ start: 99 - MIN_TRAIN_GAP, end: 99 });
    expect(adjustTrainPercents(range, { end: 2 })).toEqual({ start: 0, end: MIN_TRAIN_GAP });
    expect(adjustTrainPercents(range, { start: Number.NaN })).toEqual(range);
  });
});

describe("suggestedPercents", () => {
  it("reads the engine's suggestion", () => {
    const s: TrainRangeSuggestion = {
      start_index: 500, end_index: 3100, start_percent: 5, end_percent: 31, mode: "auto",
      change_index: 3200, warmup_detected: true, reason: { ja: "j", en: "e" },
    };
    expect(suggestedPercents(s)).toEqual({ start: 5, end: 31 });
  });
});
