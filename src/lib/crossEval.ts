import type { Label, MethodResult, MethodResultOk, SampleFile } from "../types";
import { bestF1Threshold, scoreDetection, truthMask, type DetectLevel, type GroundTruth, type Span } from "./evaluation";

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
  /** Null with fewer than two datasets to compare. */
  verdict: Verdict | null;
}

export interface CrossReport {
  runs: DatasetRun[];
  /** Datasets with no anomalous point outside the training range: nothing to evaluate. */
  skipped: string[];
  rows: CrossRow[];
  summary: { datasets: number; meanAuto: number | null; meanBest: number | null; meanTransfer: number | null };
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

const mean = (xs: ReadonlyArray<number>) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const present = <T>(xs: ReadonlyArray<T | null>): T[] => xs.filter((x): x is T => x !== null);

function hasAnomalies(run: DatasetRun): boolean {
  const n = run.gt.kind === "labels" ? run.gt.labels.length : run.gt.index + 1;
  return truthMask(run.gt, n).some((on, i) => on && (i < run.train.start || i >= run.train.end));
}

function verdictOf(autoF1s: ReadonlyArray<number>): Verdict | null {
  if (autoF1s.length < 2) return null;
  // Checked first: being equally poor everywhere is not what "stable" should mean.
  if (Math.max(...autoF1s) < WEAK_F1) return "weak";
  return Math.max(...autoF1s) - Math.min(...autoF1s) <= STABLE_SPREAD ? "stable" : "dataDependent";
}

function rowFor(methodId: string, runs: ReadonlyArray<DatasetRun>, level: DetectLevel): CrossRow {
  const results = runs.map((run) => {
    const r = run.results[methodId];
    return r?.status === "ok" ? r : null;
  });
  const tuned = results.map((r, k) => {
    const best = r ? bestF1Threshold(r.scores, runs[k].gt, runs[k].train) : null;
    return best && r ? { f1: best.f1, position: relativePosition(best.threshold, r, level) } : null;
  });
  const cells = results.map((r, k): DatasetCell | null => {
    if (!r) return null;
    const { gt, train } = runs[k];
    const carried = tuned.flatMap((other, j) => {
      const threshold = j !== k && other?.position != null ? fromRelative(other.position, r, level) : null;
      return threshold === null ? [] : [f1At(r.scores, gt, train, threshold)];
    });
    return { autoF1: f1At(r.scores, gt, train, autoThreshold(r, level)), bestF1: tuned[k]?.f1 ?? null, transferF1: mean(carried) };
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
    verdict: verdictOf(autoF1s),
  };
}

export function crossEvaluate(allRuns: ReadonlyArray<DatasetRun>, methodIds: ReadonlyArray<string>, level: DetectLevel): CrossReport {
  const runs = allRuns.filter(hasAnomalies);
  const skipped = allRuns.filter((r) => !runs.includes(r)).map((r) => r.name);
  const rows = methodIds
    .map((id) => rowFor(id, runs, level))
    .sort((a, b) => (b.meanAuto ?? -1) - (a.meanAuto ?? -1));
  // Over the methods that have both, so the tuned and carried-over means compare like with like.
  const paired = rows.filter((r) => r.meanBest !== null && r.meanTransfer !== null);
  return {
    runs,
    skipped,
    rows,
    summary: {
      datasets: runs.length,
      meanAuto: mean(present(rows.map((r) => r.meanAuto))),
      meanBest: mean(paired.map((r) => r.meanBest as number)),
      meanTransfer: mean(paired.map((r) => r.meanTransfer as number)),
    },
  };
}

/** Column name for a dataset: the CSV's name without ".csv" and the "(正解付き)" / "(labeled)" mark. */
export function datasetName(fileName: string): string {
  return fileName.replace(/\.csv$/i, "").replace(/\s*\((正解付き|labeled)\)\s*$/i, "");
}
