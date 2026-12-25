import { type EvaluationSetting, type ThresholdOverrides } from "./lib/derive";
import { defaultCrossDatasets, type DatasetRun } from "./lib/crossEval";
import { type DetectLevel } from "./lib/evaluation";
import { type Progress } from "./lib/progress";
import { type TrainMode } from "./lib/project";
import { groupMethods } from "./lib/groups";
import { createStore } from "./lib/store";
import { type ViewRange } from "./lib/viewRange";
import { percentToRatio, startToRatio, suggestedPercents, type TrainPercents } from "./lib/train";
import type { Locale, MethodMetadata, MethodResult, MethodResultOk, PythonStatus, SampleFile, Series } from "./types";
import { type DataSource } from "./ui/sourceBar";
import { loadCrossExtra, loadLocale } from "./lib/prefs";

export type Tab = "signal" | "matrix" | "cross" | "guide";

export const DEFAULT_TRAIN: TrainPercents = { start: 0, end: 30 };

export interface AppState {
  locale: Locale;
  samples: SampleFile[];
  methods: MethodMetadata[];
  csvPath: string | null;
  series: Series | null;
  /** Only "csv" works for now; the others are planned. */
  source: DataSource;
  train: TrainPercents;
  /** auto/default: as suggested by the engine on CSV load; manual: edited by the user. */
  trainMode: TrainMode;
  /** x range shown in both charts; null = the whole series. */
  view: ViewRange | null;
  results: Record<string, MethodResult>;
  params: Record<string, Record<string, unknown>>;
  active: string | null;
  overrides: ThresholdOverrides;
  /** Ground truth set by the user: anomalous from this point on (ignored when the CSV has labels). */
  truthOnset: number | null;
  evalLevel: DetectLevel;
  /** "Run all methods" (or the evaluation across datasets) in progress. */
  progress: Progress | null;
  /** Datasets chosen for the evaluation across datasets; null = the labeled samples. */
  crossSelected: string[] | null;
  /** CSV files the user added to the evaluation across datasets (after the samples). */
  crossExtra: SampleFile[];
  /** Every method run on each chosen dataset (not saved in projects). */
  crossRuns: DatasetRun[] | null;
  /** Chosen datasets without a ground truth column. */
  crossSkipped: string[];
  /** The evaluation across datasets is running (its progress shows in its own tab). */
  crossRunning: boolean;
  tab: Tab;
  settingsOpen: boolean;
  busy: string | null;
  error: string | null;
  info: string | null;
  python: PythonStatus | null;
}

export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export const store = createStore<AppState>({
  locale: loadLocale(),
  samples: [],
  methods: [],
  csvPath: null,
  series: null,
  source: "csv",
  train: DEFAULT_TRAIN,
  trainMode: "default",
  view: null,
  results: {},
  params: {},
  active: null,
  overrides: {},
  truthOnset: null,
  evalLevel: "warning",
  progress: null,
  crossSelected: null,
  crossExtra: loadCrossExtra().map(extraDataset),
  crossRuns: null,
  crossSkipped: [],
  crossRunning: false,
  tab: "signal",
  settingsOpen: false,
  busy: null,
  error: null,
  info: null,
  python: null,
});

export const ratio = (s: AppState) => percentToRatio(s.train.end);
export const startRatio = (s: AppState) => startToRatio(s.train.start);
export const metasById = (s: AppState) => Object.fromEntries(s.methods.map((m) => [m.id, m]));

/** Method ids in display order (grouped by family). */
export const methodOrder = (s: AppState) => groupMethods(s.methods).flatMap((g) => g.items.map((m) => m.id));

/** Results of the methods run so far, in display order. */
export function orderedResults(s: AppState): MethodResult[] {
  return methodOrder(s)
    .filter((id) => s.results[id])
    .map((id) => s.results[id]);
}

/** Method shown first in the signal tab: Z-score, else the first one. */
export const defaultMethod = (methods: MethodMetadata[]) => methods.find((m) => m.id === "zscore")?.id ?? methods[0]?.id ?? null;

export function activeResult(s: AppState): MethodResultOk | null {
  const r = s.active ? s.results[s.active] : undefined;
  return r?.status === "ok" ? r : null;
}

/** The parameters a failed method ran with, so that a wrong one can be corrected; null unless it failed. */
export function failedParams(s: AppState): Record<string, unknown> | null {
  const id = s.active;
  if (!id || s.results[id]?.status !== "error") return null;
  return { ...s.methods.find((m) => m.id === id)?.default_params, ...s.params[id] };
}

/** The ground truth the methods are evaluated against: the CSV's labels, else the user's onset. */
export function evaluationSetting(s: AppState): EvaluationSetting | null {
  const timestamps = s.series?.timestamps ?? null;
  const gt = s.series?.ground_truth;
  if (gt) return { truth: { kind: "labels", labels: gt.labels, column: gt.column }, level: s.evalLevel, timestamps };
  if (s.truthOnset !== null && s.series) return { truth: { kind: "onset", index: s.truthOnset }, level: s.evalLevel, timestamps };
  return null;
}

/** Where the onset starts when switched on: the change found on loading, else the middle. */
export function defaultOnset(series: Series | null): number {
  const n = series?.n_samples ?? 0;
  return series?.train_range?.change_index ?? Math.floor(n / 2);
}

export async function withBusy(message: string, task: () => Promise<void>): Promise<void> {
  store.set({ busy: message, error: null, info: null });
  try {
    await task();
  } catch (e) {
    store.set({ error: String(e) });
  } finally {
    store.set({ busy: null });
  }
}

export function suggestedTrain(series: Series | null): Pick<AppState, "train" | "trainMode"> {
  const r = series?.train_range;
  return r ? { train: suggestedPercents(r), trainMode: r.mode } : { train: DEFAULT_TRAIN, trainMode: "default" };
}

/** The parameters set for these methods (the others run with their defaults). */
export const paramsFor = (s: AppState, ids: string[]) => Object.fromEntries(ids.filter((id) => s.params[id]).map((id) => [id, s.params[id]]));

/** Datasets of the evaluation across datasets: the chosen ones, else the labeled samples. */
export const crossSelection = (s: AppState) => s.crossSelected ?? [...defaultCrossDatasets(s.samples), ...s.crossExtra.map((d) => d.path)];

/** Datasets offered for the evaluation across datasets: the samples, then the user's own CSV files. */
export function crossDatasets(s: AppState): SampleFile[] {
  const samples = new Set(s.samples.map((d) => d.path));
  return [...s.samples, ...s.crossExtra.filter((d) => !samples.has(d.path))];
}

/** A CSV file added by the user, listed like a sample. */
export function extraDataset(path: string): SampleFile {
  return { path, file_name: fileName(path), machine: "", kind: "" };
}
