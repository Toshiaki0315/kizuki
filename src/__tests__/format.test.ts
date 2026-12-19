import { describe, expect, it } from "vitest";
import { formatCount, formatMs, formatNumber, splitTabLabel } from "../lib/format";

describe("format", () => {
  it("formats counts with the locale's unit", () => {
    expect(formatCount(1942, "ja")).toBe("1,942件");
    expect(formatCount(1942, "en")).toBe("1,942");
  });

  it("formats durations", () => {
    expect(formatMs(112.44)).toBe("112.4 ms");
    expect(formatMs(1140.2)).toBe("1,140.2 ms");
  });

  it("formats threshold values compactly", () => {
    expect(formatNumber(0.72)).toBe("0.720");
    expect(formatNumber(2345.678)).toBe("2,345.68");
    expect(formatNumber(-36.37427)).toBe("-36.374");
  });
});

describe("splitTabLabel", () => {
  it("separates the English name in parentheses, which narrow windows leave out", () => {
    expect(splitTabLabel("波形・スコア分析 (Signal & Score Analysis)")).toEqual({ main: "波形・スコア分析", sub: "(Signal & Score Analysis)" });
    expect(splitTabLabel("Comparison Matrix")).toEqual({ main: "Comparison Matrix", sub: null });
  });
});
