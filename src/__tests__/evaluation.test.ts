import { describe, expect, it } from "vitest";
import {
  durationMs,
  formatDelay,
  scoreDetection,
  truthMask,
  truthSegments,
  type GroundTruth,
} from "../lib/evaluation";
import type { Label } from "../types";

const L = (s: string): Label[] => [...s].map((c) => (c === "A" ? "anomaly" : c === "W" ? "warning" : "normal"));
const noTrain = { start: 0, end: 0 };

describe("truthMask / truthSegments", () => {
  it("an onset marks every point from it on as anomalous", () => {
    expect(truthMask({ kind: "onset", index: 3 }, 5)).toEqual([false, false, false, true, true]);
  });

  it("label columns are used as they are", () => {
    expect(truthMask({ kind: "labels", labels: [0, 1, 1, 0, 1] }, 5)).toEqual([false, true, true, false, true]);
  });

  it("segments are the runs of anomalous points [start, end)", () => {
    expect(truthSegments({ kind: "labels", labels: [0, 1, 1, 0, 1] }, 5)).toEqual([
      { start: 1, end: 3 },
      { start: 4, end: 5 },
    ]);
    expect(truthSegments({ kind: "onset", index: 2 }, 4)).toEqual([{ start: 2, end: 4 }]);
  });

  it("an onset outside the series gives no anomalous point", () => {
    expect(truthSegments({ kind: "onset", index: 9 }, 4)).toEqual([]);
  });
});

describe("scoreDetection", () => {
  const onset: GroundTruth = { kind: "onset", index: 5 };

  it("measures the delay from the onset to the first flag", () => {
    const s = scoreDetection(L("......NNWA"), onset, noTrain, "warning");
    expect(s.events).toBe(1);
    expect(s.detectedEvents).toBe(1);
    expect(s.delays).toEqual([3]);
    expect(s.meanDelay).toBe(3);
  });

  it("the anomaly level ignores warnings", () => {
    const s = scoreDetection(L(".....NNWAA"), onset, noTrain, "anomaly");
    expect(s.delays).toEqual([3]);
    expect(s.truePositives).toBe(2);
  });

  it("an event without any flag is missed", () => {
    const s = scoreDetection(L("W........."), onset, noTrain, "anomaly");
    expect(s.detectedEvents).toBe(0);
    expect(s.meanDelay).toBeNull();
    expect(s.recall).toBe(0);
  });

  it("counts flags before the onset as false alarms, outside the training range only", () => {
    const s = scoreDetection(L("WW.A.AAAAA"), onset, { start: 0, end: 2 }, "warning");
    expect(s.normalPoints).toBe(3);
    expect(s.falseAlarms).toBe(1);
    expect(s.falseAlarmRate).toBeCloseTo(1 / 3);
  });

  it("computes point-wise precision, recall and F1", () => {
    // truth: points 5..9 anomalous; flags at 3 (false), 6, 7 (true)
    const s = scoreDetection(L("...A..AA.."), onset, noTrain, "anomaly");
    expect(s.truePositives).toBe(2);
    expect(s.precision).toBeCloseTo(2 / 3);
    expect(s.recall).toBeCloseTo(2 / 5);
    expect(s.f1).toBeCloseTo((2 * (2 / 3) * (2 / 5)) / (2 / 3 + 2 / 5));
  });

  it("precision is undefined when nothing is flagged", () => {
    const s = scoreDetection(L(".........."), onset, noTrain, "warning");
    expect(s.precision).toBeNull();
    expect(s.f1).toBeNull();
  });

  it("evaluates every event of a label column separately", () => {
    const gt: GroundTruth = { kind: "labels", labels: [0, 1, 1, 1, 0, 0, 1, 1, 0, 0] };
    const s = scoreDetection(L("..A.....W."), gt, noTrain, "warning");
    expect(s.events).toBe(2);
    expect(s.detectedEvents).toBe(1);
    expect(s.delays).toEqual([1]);
  });

  it("leaves the part of an event inside the training range out", () => {
    const gt: GroundTruth = { kind: "labels", labels: [1, 1, 1, 1, 0, 0] };
    const s = scoreDetection(L("AA..A."), gt, { start: 0, end: 2 }, "anomaly");
    expect(s.events).toBe(1);
    expect(s.delays).toEqual([]);
    expect(s.detectedEvents).toBe(0);
    expect(s.falseAlarms).toBe(1);
  });
});

describe("delays as time", () => {
  const ts = ["2026-12-01 00:00:00", "2026-12-01 00:00:10", "2026-12-01 00:01:10", "2026-12-01 02:01:10"];

  it("measures the time between two points when the timestamps parse", () => {
    expect(durationMs(ts, 0, 2)).toBe(70_000);
    expect(durationMs(null, 0, 2)).toBeNull();
    expect(durationMs(["a", "b"], 0, 1)).toBeNull();
  });

  it("shows points, and the time when it is known", () => {
    expect(formatDelay(2, 0, ts, "ja")).toBe("+2点 (1分10秒)");
    expect(formatDelay(3, 0, ts, "en")).toBe("+3 pts (2h 1m)");
    expect(formatDelay(5, 0, null, "en")).toBe("+5 pts");
    expect(formatDelay(0, 1, ts, "ja")).toBe("+0点 (0秒)");
  });
});
