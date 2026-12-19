import { describe, expect, it } from "vitest";
import {
  bestEventF1Threshold,
  bestF1Threshold,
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

  it("scores by period too: a period flagged anywhere counts as found, false alarms still count point by point", () => {
    // A slow degradation from 4 on, flagged only near its end: point-wise recall is low ...
    const gt: GroundTruth = { kind: "onset", index: 4 };
    const late = scoreDetection(L("NNNNNNNNAA"), gt, noTrain, "anomaly");
    expect(late.recall).toBeCloseTo(2 / 6);
    expect(late.f1).toBeCloseTo(0.5);
    // ... but the period was found, without a false alarm.
    expect(late.eventRecall).toBe(1);
    expect(late.eventF1).toBe(1);
    // A false alarm lowers it through the (point-wise) precision: 2 of 3 flags hit.
    const alarm = scoreDetection(L("NANNNNNNAA"), gt, noTrain, "anomaly");
    expect(alarm.eventF1).toBeCloseTo((2 * (2 / 3) * 1) / (2 / 3 + 1));
    // Two periods, one found.
    const two = scoreDetection(L("NAANNNAANN"), { kind: "labels", labels: [0, 1, 1, 0, 0, 0, 0, 0, 1, 1] }, noTrain, "anomaly");
    expect(two.eventRecall).toBe(0.5);
    expect(two.eventF1).toBeCloseTo((2 * 0.5 * 0.5) / (0.5 + 0.5));
  });

  it("counts false alarms as alarms too: each run of flags on normal points rings once", () => {
    // Normal until 8: flags at 1-3 (one alarm of 3 points) and 5 (another); 8-9 are hits.
    const s = scoreDetection(L("NAAANANNAA"), { kind: "onset", index: 8 }, noTrain, "anomaly");
    expect(s.falseAlarms).toBe(4);
    expect(s.falseAlarmEvents).toBe(2);
    // A run that goes on into the anomaly is a late detection, not a false alarm to the end.
    expect(scoreDetection(L("NNNAAA"), { kind: "onset", index: 4 }, noTrain, "anomaly").falseAlarmEvents).toBe(1);
    // The training range is left out and splits runs.
    expect(scoreDetection(L("AAAAAANNNN"), { kind: "onset", index: 9 }, { start: 2, end: 4 }, "anomaly").falseAlarmEvents).toBe(2);
    // Warnings count when warnings are detections.
    expect(scoreDetection(L("NWNWNNNN"), { kind: "onset", index: 7 }, noTrain, "warning").falseAlarmEvents).toBe(2);
    expect(scoreDetection(L("NNNNNNAA"), { kind: "onset", index: 6 }, noTrain, "anomaly").falseAlarmEvents).toBe(0);
  });

  it("has no period score without a period, and 0 when nothing is flagged", () => {
    expect(scoreDetection(L("NNAA"), { kind: "labels", labels: [0, 0, 0, 0] }, noTrain, "anomaly")).toMatchObject({ eventRecall: null, eventF1: null });
    expect(scoreDetection(L("NNNN"), { kind: "onset", index: 2 }, noTrain, "anomaly")).toMatchObject({ eventRecall: 0, eventF1: 0 });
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

describe("bestF1Threshold", () => {
  const onset = (index: number): GroundTruth => ({ kind: "onset", index });

  it("finds the threshold that separates the anomalous points best, between two scores", () => {
    // Points 4.. are anomalous; 0.9 at point 3 is a normal spike, 0.8 at point 5 a weak anomaly.
    const scores = [0.1, 0.2, 0.3, 0.9, 1.0, 0.8, 1.2, 1.1];
    const best = bestF1Threshold(scores, onset(4), noTrain)!;
    // Flag >= 0.8: 4 of 4 anomalies and 1 false alarm (F1 8/9); >= 1.0: 3 of 4 and none (F1 6/7).
    expect(best.f1).toBeCloseTo(8 / 9);
    expect(best.threshold).toBeCloseTo(0.55); // halfway between 0.8 and the next lower score, 0.3
    expect(best.precision).toBeCloseTo(0.8);
    expect(best.recall).toBe(1);
  });

  it("agrees with scoreDetection when the threshold is applied", () => {
    const scores = [0.1, 0.5, 0.2, 0.7, 0.4, 0.9, 0.6, 0.3];
    const gt: GroundTruth = { kind: "labels", labels: [0, 1, 0, 1, 0, 1, 1, 0] };
    const best = bestF1Threshold(scores, gt, noTrain)!;
    const labels = scores.map((s): Label => (s >= best.threshold ? "warning" : "normal"));
    expect(scoreDetection(labels, gt, noTrain, "warning").f1).toBeCloseTo(best.f1);
  });

  it("prefers the higher threshold (fewer false alarms) when two give the same F1", () => {
    // >= 0.5 flags both anomalies and both normal points; >= 1 flags one anomaly only: both F1 2/3.
    const best = bestF1Threshold([0.5, 0.5, 1, 0.5], { kind: "labels", labels: [0, 0, 1, 1] }, noTrain)!;
    expect(best.threshold).toBeCloseTo(0.75);
    expect(best.f1).toBeCloseTo(2 / 3);
  });

  it("leaves out the training range and points without a score, but counts missed anomalies", () => {
    // The training range holds the highest normal score; the null anomaly can never be found.
    const scores = [5, 0.1, 0.2, 1, null, 1];
    const best = bestF1Threshold(scores, onset(3), { start: 0, end: 1 })!;
    expect(best.threshold).toBeCloseTo(0.6);
    expect(best.recall).toBeCloseTo(2 / 3);
    expect(best.precision).toBe(1);
  });

  it("uses the lowest score itself when every point has to be flagged", () => {
    const best = bestF1Threshold([2, 3], onset(0), noTrain)!;
    expect(best.threshold).toBe(2);
    expect(best.f1).toBe(1);
  });

  it("has nothing to suggest without anomalies or scores to separate them", () => {
    expect(bestF1Threshold([1, 2, 3], onset(3), noTrain)).toBeNull();
    expect(bestF1Threshold([null, null], onset(1), noTrain)).toBeNull();
    expect(bestF1Threshold([1, 2, 3, 4], onset(2), { start: 0, end: 4 })).toBeNull();
  });
});

describe("bestEventF1Threshold", () => {
  const onset = (index: number): GroundTruth => ({ kind: "onset", index });

  it("finds the threshold with the best period F1: one flag per period is enough", () => {
    // The same data as above: point-wise F1 wants >= 0.8, but one flag finds the whole period.
    const best = bestEventF1Threshold([0.1, 0.2, 0.3, 0.9, 1.0, 0.8, 1.2, 1.1], onset(4), noTrain)!;
    expect(best.threshold).toBeCloseTo(1.15);
    expect(best.f1).toBe(1);
    expect(best.precision).toBe(1);
    expect(best.recall).toBe(1);
  });

  it("agrees with scoreDetection when the threshold is applied", () => {
    const scores = [0.3, 0.9, 0.1, 0.2, 0.8, 0.4, 0.7, 0.5, 0.6, 0.2];
    const gt: GroundTruth = { kind: "labels", labels: [0, 1, 1, 0, 0, 1, 1, 0, 1, 0] };
    const best = bestEventF1Threshold(scores, gt, noTrain)!;
    const labels = scores.map((s): Label => (s >= best.threshold ? "anomaly" : "normal"));
    const scored = scoreDetection(labels, gt, noTrain, "anomaly");
    expect(scored.eventF1).toBeCloseTo(best.f1);
    expect(scored.eventRecall).toBeCloseTo(best.recall);
    // No other threshold does better.
    for (const t of [...new Set(scores)]) {
      const l = scores.map((s): Label => (s >= t ? "anomaly" : "normal"));
      expect(scoreDetection(l, gt, noTrain, "anomaly").eventF1!).toBeLessThanOrEqual(best.f1 + 1e-12);
    }
  });

  it("leaves the training range out and has nothing to suggest without a period", () => {
    // The part of the period inside the training range does not count.
    const best = bestEventF1Threshold([0, 9, 1, 2, 5], { kind: "labels", labels: [0, 1, 0, 0, 1] }, { start: 0, end: 2 })!;
    expect(best.threshold).toBeCloseTo(3.5);
    expect(bestEventF1Threshold([1, 2, 3], onset(3), noTrain)).toBeNull();
    expect(bestEventF1Threshold([null, null], onset(1), noTrain)).toBeNull();
  });
});
