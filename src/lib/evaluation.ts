import type { Label, Locale } from "../types";

/**
 * Ground truth for evaluating the methods: the CSV's 0/1 label column, or
 * "anomalous from this point on" (an onset the user sets in the sidebar).
 */
export type GroundTruth = { kind: "labels"; labels: ReadonlyArray<number>; column?: string } | { kind: "onset"; index: number };

/** Which judgement counts as a detection: any flag (warning or anomaly), or anomalies only. */
export type DetectLevel = "warning" | "anomaly";

/** A run of points [start, end). */
export interface Span {
  start: number;
  end: number;
}

export interface DetectionScore {
  /** Anomalous periods (outside the training range). */
  events: number;
  detectedEvents: number;
  /** Points from the start of each detected event to its first flag. */
  delays: number[];
  meanDelay: number | null;
  /** Start index of each detected event, matching `delays` (to show the delay as time). */
  delayStarts: number[];
  /** Normal points outside the training range, and how many of them were flagged. */
  normalPoints: number;
  falseAlarms: number;
  /** False alarms as an operator hears them: each run of flagged normal points rings once. */
  falseAlarmEvents: number;
  falseAlarmRate: number | null;
  truePositives: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  /** Share of the anomalous periods flagged anywhere (null without a period). */
  eventRecall: number | null;
  /**
   * F1 by period: point-wise precision with eventRecall. A slow degradation flagged only late in
   * its period counts as found, which point-wise F1 does not show; false alarms still count.
   */
  eventF1: number | null;
}

export function truthMask(gt: GroundTruth, n: number): boolean[] {
  if (gt.kind === "onset") return Array.from({ length: n }, (_, i) => i >= gt.index);
  return Array.from({ length: n }, (_, i) => gt.labels[i] === 1);
}

function spans(mask: ReadonlyArray<boolean>): Span[] {
  const out: Span[] = [];
  let start = -1;
  mask.forEach((on, i) => {
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      out.push({ start, end: i });
      start = -1;
    }
  });
  if (start >= 0) out.push({ start, end: mask.length });
  return out;
}

export function truthSegments(gt: GroundTruth, n: number): Span[] {
  return spans(truthMask(gt, n));
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
const harmonic = (a: number, b: number) => (a + b > 0 ? (2 * a * b) / (a + b) : 0);

/**
 * Score one method's labels against the ground truth. The training range is left out:
 * the model has seen it, so it says nothing about how well the method detects.
 */
export function scoreDetection(labels: ReadonlyArray<Label>, gt: GroundTruth, train: Span, level: DetectLevel): DetectionScore {
  const n = labels.length;
  const truth = truthMask(gt, n);
  const evaluated = (i: number) => i < train.start || i >= train.end;
  const flagged = (i: number) => (level === "warning" ? labels[i] !== "normal" : labels[i] === "anomaly");

  let normalPoints = 0;
  let falseAlarms = 0;
  let falseAlarmEvents = 0;
  let truePositives = 0;
  let positives = 0;
  let ringing = false;
  for (let i = 0; i < n; i++) {
    const alarm = evaluated(i) && !truth[i] && flagged(i);
    if (alarm && !ringing) falseAlarmEvents += 1;
    ringing = alarm;
    if (!evaluated(i)) continue;
    if (truth[i]) {
      positives += 1;
      if (flagged(i)) truePositives += 1;
    } else {
      normalPoints += 1;
      if (alarm) falseAlarms += 1;
    }
  }

  const events = spans(truth.map((t, i) => t && evaluated(i)));
  const delays: number[] = [];
  const delayStarts: number[] = [];
  for (const e of events) {
    for (let i = e.start; i < e.end; i++) {
      if (flagged(i)) {
        delays.push(i - e.start);
        delayStarts.push(e.start);
        break;
      }
    }
  }

  const precision = ratio(truePositives, truePositives + falseAlarms);
  const eventRecall = ratio(delays.length, events.length);
  const recall = ratio(truePositives, positives);
  const f1 = precision !== null && recall !== null && precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : null;
  return {
    events: events.length,
    detectedEvents: delays.length,
    delays,
    delayStarts,
    meanDelay: delays.length ? delays.reduce((a, b) => a + b, 0) / delays.length : null,
    normalPoints,
    falseAlarms,
    falseAlarmEvents,
    falseAlarmRate: ratio(falseAlarms, normalPoints),
    truePositives,
    precision,
    recall,
    f1: precision === 0 && recall === 0 ? 0 : f1,
    eventRecall,
    eventF1: eventRecall === null ? null : harmonic(precision ?? 0, eventRecall),
  };
}

export interface ThresholdSuggestion {
  /** Flag points whose score is at or above this value. */
  threshold: number;
  f1: number;
  precision: number;
  recall: number;
}

/**
 * The single threshold whose detections (score >= threshold) match the ground truth best, by
 * point-wise F1 outside the training range: the same points and rule as `scoreDetection`.
 * It lies halfway between two neighbouring scores, so it does not sit on a data point.
 * Ties go to the higher threshold (fewer false alarms). Null when there is nothing to find.
 */
export function bestF1Threshold(
  scores: ReadonlyArray<number | null>,
  gt: GroundTruth,
  train: Span,
): ThresholdSuggestion | null {
  const { points, positives } = evaluatedPoints(scores, truthMask(gt, scores.length), train);
  if (positives === 0) return null;
  return bestCut(points, (tp, fp) => (tp > 0 ? { f1: (2 * tp) / (tp + fp + positives), recall: tp / positives } : null));
}

/**
 * Like `bestF1Threshold`, by period F1 (`scoreDetection`'s `eventF1`): a period counts as found
 * when any of its points is flagged, false alarms still count point by point.
 */
export function bestEventF1Threshold(
  scores: ReadonlyArray<number | null>,
  gt: GroundTruth,
  train: Span,
): ThresholdSuggestion | null {
  const truth = truthMask(gt, scores.length);
  const evaluated = (i: number) => i < train.start || i >= train.end;
  const periods = spans(truth.map((t, i) => t && evaluated(i)));
  if (periods.length === 0) return null;
  // Each period is found once the threshold drops to its highest score.
  const highest = periods.map((p) => highestScore(scores, p)).sort((a, b) => b - a);
  const { points } = evaluatedPoints(scores, truth, train);
  let found = 0;
  return bestCut(points, (tp, fp, score) => {
    while (found < highest.length && highest[found] >= score) found += 1;
    if (found === 0) return null;
    const recall = found / periods.length;
    return { f1: harmonic(tp / (tp + fp), recall), recall };
  });
}

function highestScore(scores: ReadonlyArray<number | null>, span: Span): number {
  let high = -Infinity;
  for (let i = span.start; i < span.end; i++) {
    const s = scores[i];
    if (s !== null && Number.isFinite(s) && s > high) high = s;
  }
  return high;
}

/** The scored points outside the training range, highest first, and the anomalous points there. */
function evaluatedPoints(scores: ReadonlyArray<number | null>, truth: ReadonlyArray<boolean>, train: Span) {
  const points: Array<[number, boolean]> = [];
  let positives = 0;
  scores.forEach((score, i) => {
    if (i >= train.start && i < train.end) return;
    if (truth[i]) positives += 1;
    if (score !== null && Number.isFinite(score)) points.push([score, truth[i]]);
  });
  points.sort((a, b) => b[0] - a[0]);
  return { points, positives };
}

type Measure = (tp: number, fp: number, score: number) => { f1: number; recall: number } | null;

/**
 * Lower the threshold one distinct score at a time (every point with the same score is flagged
 * together) and keep the best by `measure`; ties keep the higher threshold.
 */
function bestCut(points: ReadonlyArray<[number, boolean]>, measure: Measure): ThresholdSuggestion | null {
  let tp = 0;
  let fp = 0;
  let best: { at: number; precision: number; f1: number; recall: number } | null = null;
  for (let i = 0; i < points.length; i++) {
    if (points[i][1]) tp += 1;
    else fp += 1;
    if (i + 1 < points.length && points[i + 1][0] === points[i][0]) continue;
    const m = measure(tp, fp, points[i][0]);
    if (m && (!best || m.f1 > best.f1)) best = { at: i, precision: tp / (tp + fp), ...m };
  }
  if (!best) return null;
  const score = points[best.at][0];
  const below = points[best.at + 1]?.[0];
  return { threshold: below === undefined ? score : (score + below) / 2, f1: best.f1, precision: best.precision, recall: best.recall };
}

/** Milliseconds between two points, when both timestamps parse as dates. */
export function durationMs(timestamps: ReadonlyArray<string> | null, from: number, to: number): number | null {
  if (!timestamps) return null;
  // "2026-12-01 00:00:00" -> ISO form, which every engine (WebKit included) parses.
  const parse = (s: string | undefined) => (s === undefined ? NaN : Date.parse(s.trim().replace(" ", "T")));
  const a = parse(timestamps[from]);
  const b = parse(timestamps[to]);
  return Number.isFinite(a) && Number.isFinite(b) ? b - a : null;
}

export function formatDuration(ms: number, locale: Locale): string {
  const total = Math.round(Math.abs(ms) / 1000);
  const [d, h, m, s] = [Math.floor(total / 86400), Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60];
  const u = locale === "ja" ? { d: "日", h: "時間", m: "分", s: "秒", sep: "" } : { d: "d", h: "h", m: "m", s: "s", sep: " " };
  const parts = d ? [`${d}${u.d}`, `${h}${u.h}`] : h ? [`${h}${u.h}`, `${m}${u.m}`] : m ? [`${m}${u.m}`, `${s}${u.s}`] : [`${s}${u.s}`];
  return parts.join(u.sep);
}

/** "+120点 (20分0秒)": the delay in points, with the time it spans when the timestamps tell it. */
export function formatDelay(points: number, start: number, timestamps: ReadonlyArray<string> | null, locale: Locale): string {
  const rounded = Math.round(points);
  const text = locale === "ja" ? `+${rounded.toLocaleString("en-US")}点` : `+${rounded.toLocaleString("en-US")} pts`;
  const ms = durationMs(timestamps, start, start + rounded);
  return ms === null ? text : `${text} (${formatDuration(ms, locale)})`;
}
