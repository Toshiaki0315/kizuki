import type { Label, MethodResult, MethodResultOk, SampleFile } from "../types";
import { scoreDetection, type DetectLevel, type GroundTruth, type Span, type ThresholdSuggestion } from "./evaluation";

/**
 * Evaluation across several labeled datasets: every method runs on each dataset with that
 * dataset's suggested training range, and is scored against its ground truth. It shows which
 * methods work everywhere and which only on some data, and what tuning a threshold on one
 * dataset is worth on another (overfitting).
 */

/** One dataset after all methods ran on it. */
export interface DatasetRun {
  path: string;
  name: string;
  gt: GroundTruth;
  train: Span;
  results: Record<string, MethodResult>;
}

export interface DatasetCell {
  /** F1 with the auto threshold (worked out from the training range only). */
  autoF1: number;
  /** Best F1 with a threshold tuned on this dataset's own ground truth (optimistic). */
  bestF1: number | null;
  /** Mean F1 here when the threshold tuned on each other dataset is carried over. */
  transferF1: number | null;
  /**
   * F1 here with the rule chosen on all the other datasets together, without this one's ground
   * truth (leave-one-out): what to expect from the method on new data.
   */
  heldOutF1: number | null;
  /** The threshold position chosen on the other datasets (that gave `heldOutF1`). */
  heldOutRule: number | null;
}

/** stable: about as good on every dataset; dataDependent: good on some only; weak: poor on all. */
export type Verdict = "stable" | "dataDependent" | "weak";

export interface CrossRow {
  methodId: string;
  /** One per dataset of the report; null when the method failed or did not run there. */
  cells: Array<DatasetCell | null>;
  meanAuto: number | null;
  minAuto: number | null;
  /** Best minus worst auto F1. */
  spread: number | null;
  meanBest: number | null;
  meanTransfer: number | null;
  meanHeldOut: number | null;
  /** The threshold position chosen on all the datasets together: the one to use on new data. */
  rule: number | null;
  /** Null with fewer than two datasets to compare. */
  verdict: Verdict | null;
}

export interface CrossReport {
  runs: DatasetRun[];
  /** Datasets with no anomalous point outside the training range: nothing to evaluate. */
  skipped: string[];
  rows: CrossRow[];
  summary: { datasets: number; meanAuto: number | null; meanBest: number | null; meanTransfer: number | null; meanHeldOut: number | null };
}

/** Below this auto F1 on every dataset is weak; a spread up to STABLE_SPREAD is stable. */
export const WEAK_F1 = 0.5;
export const STABLE_SPREAD = 0.2;

/** The bundled samples that carry a ground truth column ("(正解付き)" / "(labeled)" in the name). */
export function defaultCrossDatasets(samples: ReadonlyArray<SampleFile>): string[] {
  return samples.filter((s) => /正解付き|labeled/i.test(s.file_name)).map((s) => s.path);
}

/** Point-wise F1 outside the training range when scores at or above `threshold` are flagged. */
export function f1At(scores: ReadonlyArray<number | null>, gt: GroundTruth, train: Span, threshold: number): number {
  const labels = scores.map((s): Label => (s !== null && s >= threshold ? "anomaly" : "normal"));
  // Nothing flagged leaves precision undefined: as a detector that is simply F1 0.
  return scoreDetection(labels, gt, train, "anomaly").f1 ?? 0;
}

/** F1 at any threshold of one method on one dataset, from its scores sorted once. */
export interface F1Curve {
  /** f1At at this threshold. */
  at(threshold: number): number;
  /** bestF1Threshold of these scores. */
  best(): ThresholdSuggestion | null;
  /** Scores of the evaluated points, ascending (where a rule can change what is flagged). */
  scores: Float64Array;
}

/** Per point: 1 anomalous, 0 normal, 2 not evaluated (in the training range). Worked out once per dataset. */
type Truth = Uint8Array;
const SKIP = 2;

function truthOf(gt: GroundTruth, train: Span, n: number): Truth {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const on = gt.kind === "onset" ? i >= gt.index : gt.labels[i] === 1;
    out[i] = i >= train.start && i < train.end ? SKIP : on ? 1 : 0;
  }
  return out;
}

/** How many of the ascending `xs` are at or above `t`. */
function countAtLeast(xs: Float64Array, t: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] >= t) hi = mid;
    else lo = mid + 1;
  }
  return xs.length - lo;
}

/** Two ascending arrays as one. */
function mergeSorted(a: Float64Array, b: Float64Array): Float64Array {
  const out = new Float64Array(a.length + b.length);
  let i = 0;
  let j = 0;
  for (let k = 0; k < out.length; k++) out[k] = j >= b.length || (i < a.length && a[i] <= b[j]) ? a[i++] : b[j++];
  return out;
}

function curveOf(scores: ReadonlyArray<number | null>, truth: Truth): F1Curve | null {
  const hits: number[] = [];
  const misses: number[] = [];
  let positives = 0;
  for (let i = 0; i < scores.length; i++) {
    const t = truth[i];
    if (t === SKIP) continue;
    if (t === 1) positives += 1;
    const score = scores[i];
    if (score === null || Number.isNaN(score)) continue; // never flagged
    (t === 1 ? hits : misses).push(score);
  }
  if (positives === 0) return null;
  const pos = Float64Array.from(hits).sort();
  const neg = Float64Array.from(misses).sort();
  const all = mergeSorted(pos, neg);
  const f1 = (tp: number, fp: number) => (tp === 0 ? 0 : (2 * tp) / (tp + fp + positives));
  return {
    at: (threshold) => {
      const tp = countAtLeast(pos, threshold);
      return f1(tp, countAtLeast(neg, threshold));
    },
    best: () => bestOf(pos, neg, positives),
    scores: all,
  };
}

/** bestF1Threshold over the sorted scores: walk down the distinct finite scores, flagging more each step. */
function bestOf(pos: Float64Array, neg: Float64Array, positives: number): ThresholdSuggestion | null {
  let i = pos.length - 1;
  let j = neg.length - 1;
  while (i >= 0 && !Number.isFinite(pos[i])) i--;
  while (j >= 0 && !Number.isFinite(neg[j])) j--;
  const floor = (xs: Float64Array) => {
    let k = 0;
    while (k < xs.length && !Number.isFinite(xs[k])) k++;
    return k;
  };
  const [posLo, negLo] = [floor(pos), floor(neg)];
  let tp = 0;
  let fp = 0;
  let best: { score: number; below: number | undefined; tp: number; fp: number; f1: number } | null = null;
  while (i >= posLo || j >= negLo) {
    const score = Math.max(i >= posLo ? pos[i] : -Infinity, j >= negLo ? neg[j] : -Infinity);
    while (i >= posLo && pos[i] === score) (tp += 1), i--;
    while (j >= negLo && neg[j] === score) (fp += 1), j--;
    const f1 = (2 * tp) / (tp + fp + positives);
    if (tp > 0 && (!best || f1 > best.f1)) {
      const next = Math.max(i >= posLo ? pos[i] : -Infinity, j >= negLo ? neg[j] : -Infinity);
      best = { score, below: next === -Infinity ? undefined : next, tp, fp, f1 };
    }
  }
  if (!best) return null;
  return {
    threshold: best.below === undefined ? best.score : (best.score + best.below) / 2,
    f1: best.f1,
    precision: best.tp / (best.tp + best.fp),
    recall: best.tp / positives,
  };
}

/** The F1 of f1At (and the best threshold) at every threshold at once; null without an anomalous point to find. */
export function f1Curve(scores: ReadonlyArray<number | null>, gt: GroundTruth, train: Span): F1Curve | null {
  return curveOf(scores, truthOf(gt, train, scores.length));
}

const autoThreshold = (r: MethodResultOk, level: DetectLevel) =>
  level === "warning" ? r.auto_thresholds.warning_threshold : r.auto_thresholds.anomaly_threshold;

/** Span from the training median to the auto threshold: the unit thresholds are carried over in. */
function unit(r: MethodResultOk, level: DetectLevel): { base: number; span: number } | null {
  const base = r.score_stats.train.p50;
  const span = autoThreshold(r, level) - base;
  return Number.isFinite(span) && span !== 0 ? { base, span } : null;
}

/**
 * Where `threshold` sits as a multiple of the auto threshold, measured from the training median
 * (1 = the auto threshold). Scores of one method differ in scale from dataset to dataset; this
 * carries "the rule I tuned" over instead of the raw number.
 */
export function relativePosition(threshold: number, r: MethodResultOk, level: DetectLevel): number | null {
  const u = unit(r, level);
  return u ? (threshold - u.base) / u.span : null;
}

export function fromRelative(position: number, r: MethodResultOk, level: DetectLevel): number | null {
  const u = unit(r, level);
  return u ? u.base + position * u.span : null;
}

/** At most this many rules are tried when choosing one on the other datasets. */
const MAX_RULES = 4000;

/** One method on one dataset, as the leave-one-out choice needs it. */
interface Fitted {
  r: MethodResultOk;
  curve: F1Curve;
}

/** Up to `k` of the ascending `xs`, evenly by rank (all of them when there are fewer). */
function byRank(xs: Float64Array, k: number): Float64Array {
  if (xs.length <= k) return xs;
  return Float64Array.from({ length: k }, (_, i) => xs[Math.floor((i * (xs.length - 1)) / (k - 1))]);
}

/**
 * Rules worth trying: the positions where what the others flag changes (the lowest one flags
 * everything, then one between each pair of neighbours), thinned out by rank for long data.
 */
function candidateRules(others: ReadonlyArray<Fitted>, level: DetectLevel): number[] {
  const each = Math.ceil(MAX_RULES / others.length);
  const positions: number[] = [];
  for (const { r, curve } of others) {
    for (const x of byRank(curve.scores, each)) {
      const p = relativePosition(x, r, level);
      if (p !== null && Number.isFinite(p)) positions.push(p);
    }
  }
  const sorted = Float64Array.from(positions).sort();
  const rules: number[] = [];
  let last = NaN;
  for (const x of sorted) {
    if (x === last) continue;
    rules.push(rules.length === 0 ? x : (last + x) / 2);
    last = x;
  }
  return rules;
}

/**
 * The rule (a position relative to the auto threshold) with the best mean F1 over `others`;
 * of equally good ones, the nearest to the auto threshold itself.
 */
function chooseRule(others: ReadonlyArray<Fitted>, level: DetectLevel): number | null {
  let best: { rule: number; f1: number } | null = null;
  for (const rule of candidateRules(others, level)) {
    let sum = 0;
    for (const { r, curve } of others) sum += curve.at(fromRelative(rule, r, level) as number);
    const f1 = sum / others.length;
    const better = !best || f1 > best.f1 + 1e-12 || (Math.abs(f1 - best.f1) <= 1e-12 && Math.abs(rule - 1) < Math.abs(best.rule - 1));
    if (better) best = { rule, f1 };
  }
  return best?.rule ?? null;
}

/** F1 on dataset `k` with the rule chosen on every other dataset (null without others to learn from). */
function heldOut(fitted: ReadonlyArray<Fitted | null>, k: number, level: DetectLevel): { f1: number; rule: number } | null {
  const self = fitted[k];
  const others = fitted.filter((f, j): f is Fitted => j !== k && f !== null);
  if (!self || others.length === 0) return null;
  const rule = chooseRule(others, level);
  const threshold = rule === null ? null : fromRelative(rule, self.r, level);
  return threshold === null || rule === null ? null : { f1: self.curve.at(threshold), rule };
}

const mean = (xs: ReadonlyArray<number>) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const present = <T>(xs: ReadonlyArray<T | null>): T[] => xs.filter((x): x is T => x !== null);

/** The ground truth of a run, over as many points as its results have. */
function runTruth(run: DatasetRun): Truth {
  const scored = Object.values(run.results).find((r): r is MethodResultOk => r.status === "ok");
  const n = scored?.scores.length ?? (run.gt.kind === "labels" ? run.gt.labels.length : run.gt.index + 1);
  return truthOf(run.gt, run.train, n);
}

function verdictOf(autoF1s: ReadonlyArray<number>): Verdict | null {
  if (autoF1s.length < 2) return null;
  // Checked first: being equally poor everywhere is not what "stable" should mean.
  if (Math.max(...autoF1s) < WEAK_F1) return "weak";
  return Math.max(...autoF1s) - Math.min(...autoF1s) <= STABLE_SPREAD ? "stable" : "dataDependent";
}

function rowFor(methodId: string, runs: ReadonlyArray<DatasetRun>, truths: ReadonlyArray<Truth>, level: DetectLevel): CrossRow {
  // Each result's scores are sorted once; every F1 below is then a lookup, not another pass.
  const fitted = runs.map((run, k): Fitted | null => {
    const r = run.results[methodId];
    const curve = r?.status === "ok" ? curveOf(r.scores, truths[k]) : null;
    return r?.status === "ok" && curve ? { r, curve } : null;
  });
  const tuned = fitted.map((f) => {
    const best = f?.curve.best();
    return f && best ? { f1: best.f1, position: relativePosition(best.threshold, f.r, level) } : null;
  });
  // Only where a rule can be carried over: a usable auto threshold.
  const movable = fitted.map((f) => (f && unit(f.r, level) ? f : null));
  const cells = fitted.map((f, k): DatasetCell | null => {
    if (!f) return null;
    const left = heldOut(movable, k, level);
    const carried = tuned.flatMap((other, j) => {
      const threshold = j !== k && other?.position != null ? fromRelative(other.position, f.r, level) : null;
      return threshold === null ? [] : [f.curve.at(threshold)];
    });
    return {
      autoF1: f.curve.at(autoThreshold(f.r, level)),
      bestF1: tuned[k]?.f1 ?? null,
      transferF1: mean(carried),
      heldOutF1: left?.f1 ?? null,
      heldOutRule: left?.rule ?? null,
    };
  });
  const autoF1s = present(cells).map((c) => c.autoF1);
  return {
    methodId,
    cells,
    meanAuto: mean(autoF1s),
    minAuto: autoF1s.length ? Math.min(...autoF1s) : null,
    spread: autoF1s.length ? Math.max(...autoF1s) - Math.min(...autoF1s) : null,
    meanBest: mean(present(cells.map((c) => c?.bestF1 ?? null))),
    meanTransfer: mean(present(cells.map((c) => c?.transferF1 ?? null))),
    meanHeldOut: mean(present(cells.map((c) => c?.heldOutF1 ?? null))),
    rule: present(movable).length >= 2 ? chooseRule(present(movable), level) : null,
    verdict: verdictOf(autoF1s),
  };
}

export function crossEvaluate(allRuns: ReadonlyArray<DatasetRun>, methodIds: ReadonlyArray<string>, level: DetectLevel): CrossReport {
  const truths = allRuns.map(runTruth);
  // Nothing to find outside the training range: left out.
  const kept = allRuns.map((_, k) => k).filter((k) => truths[k].includes(1));
  const runs = kept.map((k) => allRuns[k]);
  const skipped = allRuns.filter((r) => !runs.includes(r)).map((r) => r.name);
  const rows = methodIds
    .map((id) => rowFor(id, runs, kept.map((k) => truths[k]), level))
    .sort((a, b) => (b.meanAuto ?? -1) - (a.meanAuto ?? -1));
  // Over the methods that have them all, so the tuned, carried-over and held-out means compare like with like.
  const paired = rows.filter((r) => r.meanBest !== null && r.meanTransfer !== null && r.meanHeldOut !== null);
  return {
    runs,
    skipped,
    rows,
    summary: {
      datasets: runs.length,
      meanAuto: mean(present(rows.map((r) => r.meanAuto))),
      meanBest: mean(paired.map((r) => r.meanBest as number)),
      meanTransfer: mean(paired.map((r) => r.meanTransfer as number)),
      meanHeldOut: mean(paired.map((r) => r.meanHeldOut as number)),
    },
  };
}

/**
 * Thresholds for the open data's results from the positions chosen across datasets, by method:
 * each method's position for new data, or, when the open data is one of the datasets, the
 * position chosen without it, so its own ground truth is not used.
 */
export function crossThresholds(
  report: CrossReport,
  results: Readonly<Record<string, MethodResult>>,
  openPath: string | null,
  level: DetectLevel,
): Record<string, number> {
  const k = report.runs.findIndex((run) => run.path === openPath);
  const out: Record<string, number> = {};
  for (const row of report.rows) {
    const r = results[row.methodId];
    const rule = k >= 0 ? (row.cells[k]?.heldOutRule ?? null) : row.rule;
    const value = r?.status === "ok" && rule !== null ? fromRelative(rule, r, level) : null;
    if (value !== null) out[row.methodId] = value;
  }
  return out;
}

/** Column name for a dataset: the CSV's name without ".csv" and the "(正解付き)" / "(labeled)" mark. */
export function datasetName(fileName: string): string {
  return fileName.replace(/\.csv$/i, "").replace(/\s*\((正解付き|labeled)\)\s*$/i, "");
}
