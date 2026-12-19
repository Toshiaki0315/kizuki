import { api } from "./api";
import { saveCrossExtra } from "./lib/prefs";
import { t } from "./i18n";
import { effectiveThresholds, type ThresholdOverrides } from "./lib/derive";
import { datasetName, type DatasetRun } from "./lib/crossEval";
import { applyEvent, startProgress, type Progress } from "./lib/progress";
import { menuAction } from "./lib/menuActions";
import { coerceParam } from "./lib/params";
import { panView, sameView, zoomView, type ViewRange } from "./lib/viewRange";
import { defaultReportName, htmlReport, pointsCsv, summaryCsv, type ReportInput, type ReportKind } from "./lib/report";
import { adjustTrainPercents, percentToRatio, startToRatio, suggestedPercents, trainIndices, type TrainPercents } from "./lib/train";
import type { MethodResult, Thresholds } from "./types";
import { type ViewSync } from "./ui/charts";
import { type DataSource } from "./ui/sourceBar";

import {
  DEFAULT_TRAIN,
  crossDatasets,
  crossSelection,
  extraDataset,
  evaluationSetting,
  fileName,
  metasById,
  methodOrder,
  orderedResults,
  paramsFor,
  ratio,
  startRatio,
  store,
  withBusy,
  type AppState,
} from "./state";
import { confirmLeave, loadCsv, openProject, saveProject } from "./work";

/** Open another sample unless the user cancels keeping the work; false when cancelled. */
export async function chooseSample(path: string): Promise<boolean> {
  if (!(await confirmLeave())) return false;
  await loadCsv(path);
  return true;
}

export function setTrain(edit: Partial<TrainPercents>): void {
  const s = store.get();
  const train = adjustTrainPercents(s.train, edit);
  if (train.start !== s.train.start || train.end !== s.train.end) store.set({ train, trainMode: "manual" });
}

export async function openCsv(): Promise<void> {
  const s = store.get();
  if (s.busy || !s.python?.ready || s.source !== "csv") return;
  const path = await api.pickCsv().catch((e) => {
    store.set({ error: String(e) });
    return null;
  });
  if (path && (await confirmLeave())) await loadCsv(path);
}

export function chooseSource(source: DataSource): void {
  const L = store.get().locale;
  store.set({ source, info: source === "csv" ? null : t(L, "sourceNotReady") });
}

export function onMenu(id: unknown): void {
  const action = menuAction(id);
  if (action?.kind === "open") void openCsv();
  else if (action?.kind === "openProject") void openProject();
  else if (action?.kind === "saveProject") void saveProject();
  else if (action?.kind === "settings") store.set({ settingsOpen: true });
  else if (action?.kind === "export") void exportReport(action.report);
}

export function setView(view: ViewRange | null): void {
  if (!sameView(view, store.get().view)) store.set({ view });
}

export const viewSync: ViewSync = { get: () => store.get().view, set: setView };

export function zoomBy(factor: number): void {
  const s = store.get();
  if (s.series) setView(zoomView(s.view, s.series.n_samples, factor));
}

export function panBy(fraction: number): void {
  const s = store.get();
  if (s.series) setView(panView(s.view, s.series.n_samples, fraction));
}

export async function runCompare(ids: string[]): Promise<void> {
  const s = store.get();
  if (!s.csvPath || ids.length === 0) return;
  await withBusy(t(s.locale, "running", { n: ids.length }), async () => {
    const out = await api.compare(s.csvPath as string, ids, ratio(s), paramsFor(s, ids), startRatio(s));
    const cur = store.get();
    const results = { ...cur.results, ...Object.fromEntries(out.results.map((r) => [r.method_id, r])) };
    const overrides = Object.fromEntries(Object.entries(cur.overrides).filter(([id]) => !ids.includes(id)));
    store.set({ results, overrides, active: cur.active ?? ids[0] });
  });
}

/**
 * Comparison matrix: run every method on the same data and training range, one after another.
 * Each result shows up as soon as it is ready, and the run can be cancelled.
 */
export async function runAll(): Promise<void> {
  const s = store.get();
  const ids = methodOrder(s);
  if (!s.csvPath || ids.length === 0 || s.busy) return;
  const L = s.locale;
  const results = Object.fromEntries(Object.entries(s.results).filter(([id]) => !ids.includes(id)));
  const overrides = Object.fromEntries(Object.entries(s.overrides).filter(([id]) => !ids.includes(id)));
  store.set({ busy: t(L, "running", { n: ids.length }), error: null, info: null, progress: startProgress(ids.length), results, overrides });
  try {
    const out = await api.compareStream(s.csvPath, ids, ratio(s), paramsFor(s, ids), startRatio(s), (e) => {
      const cur = store.get();
      const progress = cur.progress ? applyEvent(cur.progress, e) : null;
      if (e.type === "start") return store.set({ progress });
      store.set({ progress, results: { ...cur.results, [e.method_id]: e.result }, active: cur.active ?? e.method_id });
    });
    if ("cancelled" in out) {
      store.set({ info: t(L, "cancelled", { done: store.get().progress?.done ?? 0, total: ids.length }) });
    }
  } catch (e) {
    store.set({ error: String(e) });
  } finally {
    store.set({ busy: null, progress: null });
  }
}

/** Dataset being evaluated now, shown in the progress panel. */
export let crossDataset = "";

/**
 * Evaluation across datasets: run every method on each chosen dataset, with the training range
 * suggested for that dataset, one dataset after another. The open CSV and its results stay as they are.
 */
export async function runCrossEval(): Promise<void> {
  const s = store.get();
  const ids = methodOrder(s);
  const paths = crossSelection(s);
  if (s.busy || ids.length === 0 || paths.length < 2) return;
  const L = s.locale;
  store.set({ busy: t(L, "crossRunning"), error: null, info: null, progress: startProgress(paths.length * ids.length), crossRuns: null, crossRunning: true });
  const runs: DatasetRun[] = [];
  const skipped: string[] = [];
  let cancelled = false;
  try {
    for (const [k, path] of paths.entries()) {
      crossDataset = datasetName(fileName(path));
      const offset = k * ids.length;
      // A file that is gone or cannot be read is left out, like one without a ground truth.
      const series = await api.loadSeries(path).catch(() => null);
      const gt = series?.ground_truth;
      if (!series || !gt) {
        skipped.push(crossDataset);
        store.set({ progress: { ...(store.get().progress as Progress), done: offset + ids.length } });
        continue;
      }
      const train = series.train_range ? suggestedPercents(series.train_range) : DEFAULT_TRAIN;
      const results: Record<string, MethodResult> = {};
      const out = await api.compareStream(path, ids, percentToRatio(train.end), paramsFor(s, ids), startToRatio(train.start), (e) => {
        const cur = store.get().progress;
        if (!cur) return;
        if (e.type === "start") return store.set({ progress: { ...cur, current: e.method_id } });
        results[e.method_id] = e.result;
        store.set({ progress: { ...cur, done: offset + e.index + 1, current: null } });
      });
      if ("cancelled" in out) {
        cancelled = true;
        break;
      }
      runs.push({
        path,
        name: crossDataset,
        gt: { kind: "labels", labels: gt.labels, column: gt.column },
        train: trainIndices(series.n_samples, train),
        results,
      });
    }
    store.set(cancelled ? { info: t(L, "crossCancelled") } : { crossRuns: runs, crossSkipped: skipped });
  } catch (e) {
    store.set({ error: String(e) });
  } finally {
    store.set({ busy: null, progress: null, crossRunning: false });
  }
}

export function toggleCrossDataset(path: string, on: boolean): void {
  const s = store.get();
  const current = crossSelection(s).filter((p) => p !== path);
  // Keep the order of the sample list.
  const chosen = new Set(on ? [...current, path] : current);
  store.set({ crossSelected: crossDatasets(s).map((x) => x.path).filter((p) => chosen.has(p)) });
}

/** Add one of the user's own CSV files to the evaluation across datasets (chosen, and remembered). */
export async function addCrossDataset(): Promise<void> {
  if (store.get().busy) return;
  const path = await api.pickCsv().catch((e) => {
    store.set({ error: String(e) });
    return null;
  });
  if (!path) return;
  const s = store.get();
  if (!crossDatasets(s).some((d) => d.path === path)) {
    const crossExtra = [...s.crossExtra, extraDataset(path)];
    store.set({ crossExtra });
    saveCrossExtra(crossExtra.map((d) => d.path));
  }
  toggleCrossDataset(path, true);
}

/** Take an added CSV file off the list (the file itself is left alone). */
export function removeCrossDataset(path: string): void {
  const s = store.get();
  const crossExtra = s.crossExtra.filter((d) => d.path !== path);
  const crossSelected = crossSelection(s).filter((p) => p !== path);
  store.set({ crossExtra, crossSelected });
  saveCrossExtra(crossExtra.map((d) => d.path));
}

export function cancelRun(): void {
  const p = store.get().progress;
  if (!p || p.cancelling) return;
  store.set({ progress: { ...p, cancelling: true } });
  api.cancelCompare().catch((e) => store.set({ error: String(e) }));
}

/** Signal tab: run the chosen method. */
export function runActive(): Promise<void> {
  const { active } = store.get();
  return active ? runCompare([active]) : Promise.resolve();
}

/** The overrides with one threshold of `id` set; null when `id` has no scores or `value` is not a number. */
function withThreshold(s: AppState, overrides: ThresholdOverrides, id: string, which: keyof Thresholds, value: number): ThresholdOverrides | null {
  const r = s.results[id];
  if (r?.status !== "ok" || !Number.isFinite(value)) return null;
  const cur = { ...effectiveThresholds(r, overrides), [which]: value };
  // Keep warning <= anomaly by moving the other threshold along.
  if (cur.warning_threshold > cur.anomaly_threshold) {
    if (which === "warning_threshold") cur.anomaly_threshold = value;
    else cur.warning_threshold = value;
  }
  return { ...overrides, [id]: cur };
}

export function setThreshold(id: string, which: keyof Thresholds, value: number): void {
  const s = store.get();
  const overrides = withThreshold(s, s.overrides, id, which, value);
  if (overrides) store.set({ overrides });
}

/** Set one threshold of several methods at once (the positions chosen across datasets). */
export function applyThresholds(values: Readonly<Record<string, number>>, which: keyof Thresholds): void {
  const s = store.get();
  let overrides = s.overrides;
  let n = 0;
  for (const [id, value] of Object.entries(values)) {
    const next = withThreshold(s, overrides, id, which, value);
    if (next) [overrides, n] = [next, n + 1];
  }
  store.set({ overrides, info: t(s.locale, "crossApplied", { n }) });
}

export function resetThresholds(id: string): void {
  const { [id]: _removed, ...rest } = store.get().overrides;
  store.set({ overrides: rest });
}

export function updateParams(id: string, inputs: HTMLInputElement[]): void {
  const s = store.get();
  const defaults = s.methods.find((m) => m.id === id)?.default_params ?? {};
  const params: Record<string, unknown> = {};
  for (const input of inputs) {
    const name = input.name;
    try {
      params[name] = coerceParam(defaults[name], input.value);
    } catch {
      store.set({ error: t(s.locale, "invalidParam", { name, value: input.value }) });
      return;
    }
  }
  store.set({ params: { ...s.params, [id]: params } });
  void runCompare([id]);
}

export async function exportReport(kind: ReportKind): Promise<void> {
  const s = store.get();
  const results = orderedResults(s);
  if (!s.csvPath || !s.series || results.length === 0) return;
  const now = new Date();
  const input: ReportInput = {
    locale: s.locale,
    csvPath: s.csvPath,
    series: s.series,
    trainRatio: ratio(s),
    trainStartRatio: startRatio(s),
    results,
    metas: metasById(s),
    overrides: s.overrides,
    generatedAt: now,
    evaluation: evaluationSetting(s),
  };
  const build = { summary: summaryCsv, points: pointsCsv, html: htmlReport }[kind];
  try {
    const path = await api.pickSavePath(defaultReportName(s.csvPath, kind, now), kind === "html" ? "html" : "csv");
    if (!path) return;
    await api.saveReport(path, build(input));
    store.set({ info: t(s.locale, "saved", { path }), error: null });
  } catch (e) {
    store.set({ error: String(e) });
  }
}
