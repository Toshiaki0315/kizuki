import { api } from "./api";
import { t, localized } from "./i18n";
import {
  effectiveThresholds,
  evaluateResult,
  isStale,
  pickDefaultSample,
  scoreResult,
  suggestThreshold,
  type EvaluationSetting,
  type SuggestedThreshold,
  type ThresholdOverrides,
} from "./lib/derive";
import { crossEvaluate, datasetName, defaultCrossDatasets, type CrossReport, type DatasetRun } from "./lib/crossEval";
import { formatDelay, truthSegments, type DetectLevel } from "./lib/evaluation";
import { splitTabLabel } from "./lib/format";
import { hasUnsavedWork, leaveChoice, markWork, type WorkMark } from "./lib/unsaved";
import { recoveryAction, recoveryChoice, recoverySummary } from "./lib/recovery";
import { applyEvent, startProgress, type Progress } from "./lib/progress";
import { buildProject, candidatePaths, defaultProjectName, matchesSeries, parseProject, type ProjectFile, type TrainMode } from "./lib/project";
import { groupMethods } from "./lib/groups";
import { menuAction } from "./lib/menuActions";
import { coerceParam } from "./lib/params";
import { labelSegments, mergeSegments } from "./lib/segments";
import { createStore } from "./lib/store";
import { MIN_VIEW_POINTS, panView, sameView, zoomView, type ViewRange } from "./lib/viewRange";
import { defaultReportName, describeLevel, describeTruth, htmlReport, pointsCsv, summaryCsv, type ReportInput, type ReportKind } from "./lib/report";
import { adjustTrainPercents, percentToRatio, startToRatio, suggestedPercents, trainIndices, type TrainPercents } from "./lib/train";
import type { Locale, MethodMetadata, MethodResult, MethodResultOk, PythonStatus, SampleFile, Series, Thresholds } from "./types";
import { createScoreChart, createSignalChart, type ScoreChart, type ScoreOverlay, type SignalChart, type ViewSync } from "./ui/charts";
import { clear, el } from "./ui/dom";
import { buildGuideTab, revealCard } from "./ui/guide";
import { buildCrossPanel } from "./ui/crossPanel";
import { buildMatrixTable } from "./ui/matrix";
import { buildMethodPicker } from "./ui/methodPicker";
import { buildSourceBar, type DataSource } from "./ui/sourceBar";
import { buildExportPanel } from "./ui/exportPanel";
import { buildProgressPanel } from "./ui/progressPanel";
import { buildProjectPanel } from "./ui/projectPanel";
import { buildTruthPanel, type TruthPanel } from "./ui/truthPanel";
import { buildSettingsDialog } from "./ui/settingsDialog";
import { buildThresholdPanel, type ThresholdPanel } from "./ui/thresholdPanel";
import { loadLocale, saveLocale } from "./lib/prefs";
import { buildSetupPanel } from "./ui/setupGuide";

type Tab = "signal" | "matrix" | "cross" | "guide";

const DEFAULT_TRAIN: TrainPercents = { start: 0, end: 30 };

interface AppState {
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
  /** Every method run on each chosen dataset (not saved in projects). */
  crossRuns: DatasetRun[] | null;
  /** Chosen datasets without a ground truth column. */
  crossNoTruth: string[];
  /** The evaluation across datasets is running (its progress shows in its own tab). */
  crossRunning: boolean;
  tab: Tab;
  settingsOpen: boolean;
  busy: string | null;
  error: string | null;
  info: string | null;
  python: PythonStatus | null;
}


const store = createStore<AppState>({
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
  crossRuns: null,
  crossNoTruth: [],
  crossRunning: false,
  tab: "signal",
  settingsOpen: false,
  busy: null,
  error: null,
  info: null,
  python: null,
});

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const ratio = (s: AppState) => percentToRatio(s.train.end);
const startRatio = (s: AppState) => startToRatio(s.train.start);
const metasById = (s: AppState) => Object.fromEntries(s.methods.map((m) => [m.id, m]));

/** Method ids in display order (grouped by family). */
const methodOrder = (s: AppState) => groupMethods(s.methods).flatMap((g) => g.items.map((m) => m.id));

/** Results of the methods run so far, in display order. */
function orderedResults(s: AppState): MethodResult[] {
  return methodOrder(s)
    .filter((id) => s.results[id])
    .map((id) => s.results[id]);
}

/** Method shown first in the signal tab: Z-score, else the first one. */
const defaultMethod = (methods: MethodMetadata[]) => methods.find((m) => m.id === "zscore")?.id ?? methods[0]?.id ?? null;

function activeResult(s: AppState): MethodResultOk | null {
  const r = s.active ? s.results[s.active] : undefined;
  return r?.status === "ok" ? r : null;
}

/** The ground truth the methods are evaluated against: the CSV's labels, else the user's onset. */
function evaluationSetting(s: AppState): EvaluationSetting | null {
  const timestamps = s.series?.timestamps ?? null;
  const gt = s.series?.ground_truth;
  if (gt) return { truth: { kind: "labels", labels: gt.labels, column: gt.column }, level: s.evalLevel, timestamps };
  if (s.truthOnset !== null && s.series) return { truth: { kind: "onset", index: s.truthOnset }, level: s.evalLevel, timestamps };
  return null;
}

/** Where the onset starts when switched on: the change found on loading, else the middle. */
function defaultOnset(series: Series | null): number {
  const n = series?.n_samples ?? 0;
  return series?.train_range?.change_index ?? Math.floor(n / 2);
}

async function withBusy(message: string, task: () => Promise<void>): Promise<void> {
  store.set({ busy: message, error: null, info: null });
  try {
    await task();
  } catch (e) {
    store.set({ error: String(e) });
  } finally {
    store.set({ busy: null });
  }
}

// --- actions ----------------------------------------------------------------

async function loadCsv(path: string): Promise<void> {
  await withBusy(t(store.get().locale, "loadingData"), async () => {
    const series = await api.loadSeries(path);
    store.set({ csvPath: path, series, results: {}, overrides: {}, view: null, truthOnset: null, ...suggestedTrain(series) });
    markSaved();
  });
}

// --- unsaved work -------------------------------------------------------------

/** The work as it was last loaded, saved or opened; anything different is unsaved. */
let savedWork: WorkMark | null = null;
/** What Rust was last told, so that closing the window or quitting asks first (leave.rs). */
let reportedUnsaved = false;

function markSaved(): void {
  savedWork = markWork(store.get());
  syncUnsaved(store.get());
}

function syncUnsaved(s: AppState): void {
  const unsaved = hasUnsavedWork(savedWork, s);
  if (unsaved === reportedUnsaved) return;
  reportedUnsaved = unsaved;
  void api.setUnsaved(unsaved).catch(() => undefined);
}

// --- recovery of unsaved work ---------------------------------------------------

/** The work last written to the recovery file (null: no file of ours). */
let recoveryWritten: WorkMark | null = null;
let recoveryTimer: ReturnType<typeof setTimeout> | null = null;
/** Not before the work left by the last run has been offered back: it must not be overwritten. */
let recoveryReady = false;
/** At most one write per this many ms while the work keeps changing. */
const RECOVERY_DELAY_MS = 1500;

/** Keep the recovery file in step with the unsaved work (see src/lib/recovery.ts). */
function syncRecovery(s: AppState): void {
  if (!recoveryReady) return;
  const action = recoveryAction(recoveryWritten, hasUnsavedWork(savedWork, s), s);
  if (action === "clear") {
    void dropRecovery();
  } else if (action === "write" && !recoveryTimer) {
    recoveryTimer = setTimeout(writeRecovery, RECOVERY_DELAY_MS);
  }
}

function writeRecovery(): void {
  recoveryTimer = null;
  const s = store.get();
  const project = projectOf(s);
  if (!project || !hasUnsavedWork(savedWork, s)) return;
  recoveryWritten = markWork(s);
  void api.saveRecovery(JSON.stringify(project)).catch(() => undefined);
}

/** The work was saved, discarded or is being left on purpose: nothing to offer next time. */
async function dropRecovery(): Promise<void> {
  if (recoveryTimer) clearTimeout(recoveryTimer);
  recoveryTimer = null;
  recoveryWritten = null;
  await api.clearRecovery().catch(() => undefined);
}

/** On launch: offer back the work the last run left unsaved (it ended without asking). */
async function offerRecovery(): Promise<void> {
  const text = await api.readRecovery().catch(() => null);
  if (!text) {
    recoveryReady = true;
    return;
  }
  const L = store.get().locale;
  let project: ProjectFile;
  try {
    project = parseProject(text);
  } catch (e) {
    store.set({ error: t(L, "recoverFailed", { reason: e instanceof Error ? e.message : String(e) }) });
    await dropRecovery();
    recoveryReady = true;
    return;
  }
  const labels = { restore: t(L, "recoverRestore"), discard: t(L, "recoverDiscard") };
  const answer = await api.askRecover(t(L, "recoverMessage", recoverySummary(project, L)), t(L, "recoverTitle"), labels).catch(() => null);
  if (recoveryChoice(answer, labels) === "restore") {
    // Compared with the freshly loaded sample, the restored work counts as unsaved until it is saved.
    const before = markWork(store.get());
    await withBusy(t(L, "recovering"), async () => {
      await applyProject(project, t(L, "recovered"));
      savedWork = before;
      // The file holds this very work: saving it now removes the file, a change rewrites it.
      recoveryWritten = markWork(store.get());
      syncUnsaved(store.get());
    });
  } else {
    await dropRecovery();
  }
  recoveryReady = true;
  syncRecovery(store.get());
}

/**
 * Before the work is replaced (another CSV or project) or the app closes: if it is unsaved, ask
 * whether to save it first. True to go on; false when the user cancelled (or the save did not happen).
 */
async function confirmLeave(): Promise<boolean> {
  const s = store.get();
  if (!hasUnsavedWork(savedWork, s)) return true;
  const L = s.locale;
  const labels = { save: t(L, "unsavedSave"), discard: t(L, "unsavedDiscard"), cancel: t(L, "unsavedCancel") };
  const answer = await api.askUnsaved(t(L, "unsavedMessage"), t(L, "unsavedTitle"), labels).catch(() => "Cancel");
  const choice = leaveChoice(answer, labels);
  if (choice === "save") return saveProject();
  return choice === "discard";
}

async function chooseSample(path: string): Promise<void> {
  if (await confirmLeave()) {
    await loadCsv(path);
    return;
  }
  ui.sampleSelect.value = store.get().csvPath ?? "";
}

function suggestedTrain(series: Series | null): Pick<AppState, "train" | "trainMode"> {
  const r = series?.train_range;
  return r ? { train: suggestedPercents(r), trainMode: r.mode } : { train: DEFAULT_TRAIN, trainMode: "default" };
}

function setTrain(edit: Partial<TrainPercents>): void {
  const s = store.get();
  const train = adjustTrainPercents(s.train, edit);
  if (train.start !== s.train.start || train.end !== s.train.end) store.set({ train, trainMode: "manual" });
}

async function openCsv(): Promise<void> {
  const s = store.get();
  if (s.busy || !s.python?.ready || s.source !== "csv") return;
  const path = await api.pickCsv().catch((e) => {
    store.set({ error: String(e) });
    return null;
  });
  if (path && (await confirmLeave())) await loadCsv(path);
}

function chooseSource(source: DataSource): void {
  const L = store.get().locale;
  store.set({ source, info: source === "csv" ? null : t(L, "sourceNotReady") });
}

function onMenu(id: unknown): void {
  const action = menuAction(id);
  if (action?.kind === "open") void openCsv();
  else if (action?.kind === "openProject") void openProject();
  else if (action?.kind === "saveProject") void saveProject();
  else if (action?.kind === "settings") store.set({ settingsOpen: true });
  else if (action?.kind === "export") void exportReport(action.report);
}

function setView(view: ViewRange | null): void {
  if (!sameView(view, store.get().view)) store.set({ view });
}

const viewSync: ViewSync = { get: () => store.get().view, set: setView };

function zoomBy(factor: number): void {
  const s = store.get();
  if (s.series) setView(zoomView(s.view, s.series.n_samples, factor));
}

function panBy(fraction: number): void {
  const s = store.get();
  if (s.series) setView(panView(s.view, s.series.n_samples, fraction));
}

async function runCompare(ids: string[]): Promise<void> {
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

const paramsFor = (s: AppState, ids: string[]) => Object.fromEntries(ids.filter((id) => s.params[id]).map((id) => [id, s.params[id]]));

/**
 * Comparison matrix: run every method on the same data and training range, one after another.
 * Each result shows up as soon as it is ready, and the run can be cancelled.
 */
async function runAll(): Promise<void> {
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

const crossSelection = (s: AppState) => s.crossSelected ?? defaultCrossDatasets(s.samples);

/** Dataset being evaluated now, shown in the progress panel. */
let crossDataset = "";

/**
 * Evaluation across datasets: run every method on each chosen dataset, with the training range
 * suggested for that dataset, one dataset after another. The open CSV and its results stay as they are.
 */
async function runCrossEval(): Promise<void> {
  const s = store.get();
  const ids = methodOrder(s);
  const paths = crossSelection(s);
  if (s.busy || ids.length === 0 || paths.length < 2) return;
  const L = s.locale;
  store.set({ busy: t(L, "crossRunning"), error: null, info: null, progress: startProgress(paths.length * ids.length), crossRuns: null, crossRunning: true });
  const runs: DatasetRun[] = [];
  const noTruth: string[] = [];
  let cancelled = false;
  try {
    for (const [k, path] of paths.entries()) {
      crossDataset = datasetName(fileName(path));
      const offset = k * ids.length;
      const series = await api.loadSeries(path);
      const gt = series.ground_truth;
      if (!gt) {
        noTruth.push(crossDataset);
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
      runs.push({ path, name: crossDataset, gt: { kind: "labels", labels: gt.labels, column: gt.column }, train: trainIndices(series.n_samples, train), results });
    }
    store.set(cancelled ? { info: t(L, "crossCancelled") } : { crossRuns: runs, crossNoTruth: noTruth });
  } catch (e) {
    store.set({ error: String(e) });
  } finally {
    store.set({ busy: null, progress: null, crossRunning: false });
  }
}

function toggleCrossDataset(path: string, on: boolean): void {
  const s = store.get();
  const current = crossSelection(s).filter((p) => p !== path);
  // Keep the order of the sample list.
  const chosen = new Set(on ? [...current, path] : current);
  store.set({ crossSelected: s.samples.map((x) => x.path).filter((p) => chosen.has(p)) });
}

function cancelRun(): void {
  const p = store.get().progress;
  if (!p || p.cancelling) return;
  store.set({ progress: { ...p, cancelling: true } });
  api.cancelCompare().catch((e) => store.set({ error: String(e) }));
}

/** Signal tab: run the chosen method. */
function runActive(): Promise<void> {
  const { active } = store.get();
  return active ? runCompare([active]) : Promise.resolve();
}

function setThreshold(id: string, which: keyof Thresholds, value: number): void {
  const s = store.get();
  const r = s.results[id];
  if (r?.status !== "ok" || !Number.isFinite(value)) return;
  const cur = { ...effectiveThresholds(r, s.overrides), [which]: value };
  // Keep warning <= anomaly by moving the other threshold along.
  if (cur.warning_threshold > cur.anomaly_threshold) {
    if (which === "warning_threshold") cur.anomaly_threshold = value;
    else cur.warning_threshold = value;
  }
  store.set({ overrides: { ...s.overrides, [id]: cur } });
}

function resetThresholds(id: string): void {
  const { [id]: _removed, ...rest } = store.get().overrides;
  store.set({ overrides: rest });
}

function updateParams(id: string, inputs: HTMLInputElement[]): void {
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

async function exportReport(kind: ReportKind): Promise<void> {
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

/** The work as a project file; null without data. */
function projectOf(s: AppState): ProjectFile | null {
  if (!s.csvPath || !s.series) return null;
  return buildProject({
    csvPath: s.csvPath,
    series: s.series,
    train: s.train,
    trainMode: s.trainMode,
    truthOnset: s.truthOnset,
    evalLevel: s.evalLevel,
    active: s.active,
    params: s.params,
    overrides: s.overrides,
    results: s.results,
    savedAt: new Date(),
  });
}

/** Save the work as a project; true once it is written. */
async function saveProject(): Promise<boolean> {
  const s = store.get();
  if (!s.csvPath || !s.series || s.busy) return false;
  const L = s.locale;
  try {
    const path = await api.pickProjectSavePath(defaultProjectName(s.csvPath), t(L, "projectFilter"));
    if (!path) return false;
    await api.saveProject(path, JSON.stringify(projectOf(s)));
    // What was written is what was read at the start: later edits stay unsaved.
    savedWork = markWork(s);
    store.set({ info: t(L, "saved", { path }), error: null });
    return true;
  } catch (e) {
    store.set({ error: String(e) });
    return false;
  }
}

async function openProject(): Promise<void> {
  const s = store.get();
  if (s.busy || !s.python?.ready) return;
  const L = s.locale;
  const path = await api.pickProject(t(L, "projectFilter")).catch((e) => {
    store.set({ error: String(e) });
    return null;
  });
  if (!path || !(await confirmLeave())) return;
  await withBusy(t(L, "loadingProject"), async () => {
    const text = await api.readProject(path);
    let project;
    try {
      project = parseProject(text);
    } catch (e) {
      throw new Error(t(L, "projectInvalid", { reason: e instanceof Error ? e.message : String(e) }));
    }
    await applyProject(project, t(L, "projectOpened", { name: fileName(path) }));
    markSaved();
  });
}

/** Bring back the work of a project: read its CSV again and restore the settings and results. */
async function applyProject(project: ProjectFile, opened: string): Promise<void> {
  const L = store.get().locale;
  let loaded: { csvPath: string; series: Series } | null = null;
  for (const candidate of candidatePaths(project, store.get().samples)) {
    try {
      loaded = { csvPath: candidate, series: await api.loadSeries(candidate) };
      break;
    } catch {
      // Not there (or unreadable): try the next place.
    }
  }
  if (!loaded) throw new Error(t(L, "projectCsvMissing", { path: project.data.path }));
  const { series } = loaded;
  const fits = matchesSeries(project, series);
  const onset = project.truth.onset;
  const known = (id: string | null) => !!id && store.get().methods.some((m) => m.id === id);
  store.set({
    ...loaded,
    source: "csv",
    view: null,
    train: { start: project.train.start, end: project.train.end },
    trainMode: project.train.mode,
    truthOnset: onset !== null && onset < series.n_samples ? onset : null,
    evalLevel: project.eval_level,
    params: project.params,
    results: fits ? project.results : {},
    overrides: fits ? project.overrides : {},
    active: known(project.active) ? project.active : store.get().active,
    info: fits ? opened : t(L, "projectDataChanged"),
  });
}

// --- layout -------------------------------------------------------------------

const root = document.getElementById("app") as HTMLElement;

const ui = {
  sampleSelect: el("select", { class: "sample-select" }),
  sampleMeta: el("span", { class: "pill" }),
  sourceHost: el("div", { class: "source-host" }),
  settingsBtn: el("button", { class: "btn icon-btn", text: "⚙\uFE0E" }),
  exportHost: el("div", { class: "export-host" }),
  truthHost: el("div", { class: "truth-host" }),
  projectHost: el("div", { class: "project-host" }),
  dialogHost: el("div", { class: "dialog-host" }),
  sidebarTitle: el("h2", { class: "sidebar-title" }),
  trainTitle: el("div", { class: "train-title" }),
  trainSub: el("div", { class: "muted small" }),
  trainValue: el("span", { class: "train-value" }),
  trainBadge: el("span", { class: "train-badge" }),
  trainNote: el("div", { class: "muted small" }),
  trainStartLabel: el("label", { class: "small train-label" }),
  trainStartNumber: el("input", { class: "num", attrs: { type: "number", min: "0", max: "94", step: "1" } }),
  trainStartSlider: el("input", { class: "slider green", attrs: { type: "range", min: "0", max: "99", step: "1" } }),
  trainEndLabel: el("label", { class: "small train-label" }),
  trainEndNumber: el("input", { class: "num", attrs: { type: "number", min: "5", max: "99", step: "1" } }),
  trainEndSlider: el("input", { class: "slider green", attrs: { type: "range", min: "0", max: "99", step: "1" } }),
  trainReason: el("div", { class: "muted small train-reason" }),
  trainReset: el("button", { class: "btn small" }),
  tabs: el("div", { class: "tabs" }),
  banner: el("div", { class: "banner hidden" }),
  infoBanner: el("div", { class: "banner info hidden" }),
  setupHost: el("div", { class: "setup-host hidden" }),
  busy: el("div", { class: "busy hidden" }),
  signalTab: el("section", { class: "tab-body" }),
  matrixTab: el("section", { class: "tab-body" }),
  crossTab: el("section", { class: "tab-body" }),
  guideTab: el("section", { class: "tab-body" }),
  signalTitle: el("h3", { class: "chart-title" }),
  zoomBar: el("div", { class: "zoom-bar" }),
  zoomIn: el("button", { class: "btn small", text: "＋" }),
  zoomOut: el("button", { class: "btn small", text: "－" }),
  panLeft: el("button", { class: "btn small", text: "◀" }),
  panRight: el("button", { class: "btn small", text: "▶" }),
  zoomReset: el("button", { class: "btn small" }),
  viewText: el("span", { class: "small view-text" }),
  zoomHint: el("span", { class: "muted small" }),
  legend: el("div", { class: "legend" }),
  signalChart: el("div", { class: "chart" }),
  scoreHeader: el("div", { class: "chart-header" }),
  scoreChart: el("div", { class: "chart" }),
  stale: el("div", { class: "notice hidden" }),
  thresholdHost: el("div", { class: "threshold-host" }),
};

function buildLayout(): void {
  ui.sampleSelect.addEventListener("change", () => void chooseSample(ui.sampleSelect.value));
  ui.settingsBtn.addEventListener("click", () => store.set({ settingsOpen: true }));
  const value = (ev: Event) => Number((ev.target as HTMLInputElement).value);
  const onStart = (ev: Event) => setTrain({ start: value(ev) });
  const onEnd = (ev: Event) => setTrain({ end: value(ev) });
  ui.trainStartSlider.addEventListener("input", onStart);
  ui.trainStartNumber.addEventListener("change", onStart);
  ui.trainEndSlider.addEventListener("input", onEnd);
  ui.trainEndNumber.addEventListener("change", onEnd);
  ui.trainReset.addEventListener("click", () => store.set(suggestedTrain(store.get().series)));
  ui.zoomIn.addEventListener("click", () => zoomBy(0.5));
  ui.zoomOut.addEventListener("click", () => zoomBy(2));
  ui.panLeft.addEventListener("click", () => panBy(-0.5));
  ui.panRight.addEventListener("click", () => panBy(0.5));
  ui.zoomReset.addEventListener("click", () => setView(null));
  ui.zoomBar.append(ui.zoomIn, ui.zoomOut, ui.panLeft, ui.panRight, ui.zoomReset, ui.viewText, el("div", { class: "spacer" }), ui.zoomHint);

  const header = el("header", { class: "topbar" }, [
    el("div", { class: "topbar-main" }, [
      el("div", { class: "row" }, [
        ui.sourceHost,
        el("div", { class: "sample-box" }, [ui.sampleSelect, ui.sampleMeta]),
        el("div", { class: "spacer" }),
        ui.settingsBtn,
      ]),
    ]),
  ]);

  const sidebar = el("aside", { class: "sidebar" }, [
    ui.sidebarTitle,
    el("div", { class: "card train-card" }, [
      ui.trainTitle,
      ui.trainSub,
      el("div", { class: "row train-value-row" }, [ui.trainValue, ui.trainBadge]),
      ui.trainNote,
      el("div", { class: "row" }, [ui.trainStartLabel, ui.trainStartNumber, el("span", { text: "%" })]),
      ui.trainStartSlider,
      el("div", { class: "row" }, [ui.trainEndLabel, ui.trainEndNumber, el("span", { text: "%" })]),
      ui.trainEndSlider,
      ui.trainReason,
      ui.trainReset,
    ]),
    ui.truthHost,
    ui.thresholdHost,
    ui.exportHost,
    ui.projectHost,
  ]);

  ui.signalTab.append(
    el("div", { class: "card" }, [
      el("div", { class: "chart-header" }, [ui.signalTitle, ui.legend]),
      ui.zoomBar,
      ui.signalChart,
      ui.scoreHeader,
      ui.stale,
      ui.scoreChart,
    ]),
  );

  const main = el("main", { class: "content" }, [ui.tabs, ui.banner, ui.infoBanner, ui.setupHost, ui.signalTab, ui.matrixTab, ui.crossTab, ui.guideTab]);
  root.append(header, el("div", { class: "body" }, [sidebar, main]), ui.busy, ui.dialogHost);
}

// --- rendering ----------------------------------------------------------------

let signalChart: SignalChart | null = null;
let scoreChart: ScoreChart | null = null;
const signalOverlay = {
  trainStart: 0,
  trainEnd: 0,
  trainLabel: "",
  segments: [] as ReturnType<typeof labelSegments>,
  truth: [] as ReturnType<typeof truthSegments>,
  truthLabel: "",
};
const scoreOverlay: ScoreOverlay = {
  trainStart: 0,
  trainEnd: 0,
  trainLabel: "",
  segments: [],
  truth: [],
  truthLabel: "",
  thresholds: { warning_threshold: 0, anomaly_threshold: 0 },
  warningLabel: (v) => v,
  anomalyLabel: (v) => v,
};
const memo = new Map<string, unknown[]>();

/** True when any dependency changed since the last call with this key (shallow identity check). */
function changed(key: string, deps: unknown[]): boolean {
  const prev = memo.get(key);
  memo.set(key, deps);
  return !prev || prev.length !== deps.length || prev.some((d, i) => d !== deps[i]);
}

function renderHeader(s: AppState): void {
  const L = s.locale;
  if (changed("samples", [s.samples, s.csvPath, L])) {
    clear(ui.sampleSelect);
    const inList = s.samples.some((x) => x.path === s.csvPath);
    for (const sample of s.samples) {
      ui.sampleSelect.append(el("option", { text: `${t(L, "sampleLabel")}: ${sample.file_name}`, attrs: { value: sample.path } }));
    }
    if (s.csvPath && !inList) {
      ui.sampleSelect.append(el("option", { text: `${t(L, "fileLabel")}: ${fileName(s.csvPath)}`, attrs: { value: s.csvPath } }));
    }
    if (s.csvPath) ui.sampleSelect.value = s.csvPath;
  }
  ui.sampleMeta.textContent = s.series ? `${t(L, "rows", { n: s.series.n_samples.toLocaleString("en-US") })} · ${t(L, "unsupervisedData")}` : "";
  const ready = !!s.python?.ready;
  if (changed("sources", [s.source, L, !!s.busy, ready])) {
    clear(ui.sourceHost);
    ui.sourceHost.append(buildSourceBar({ source: s.source, locale: L, busy: !!s.busy, ready }, { onSource: chooseSource, onOpen: () => void openCsv() }));
  }
  ui.sampleSelect.disabled = s.source !== "csv" || !!s.busy;
  const canExport = !s.busy && !!s.series && orderedResults(s).length > 0;
  const canSave = !s.busy && !!s.series;
  if (changed("exportMenuEnabled", [canExport])) void api.setMenuEnabled("export", canExport).catch(() => undefined);
  if (changed("projectMenuEnabled", [canSave])) void api.setMenuEnabled("project", canSave).catch(() => undefined);
  const canOpen = !s.busy && ready;
  if (changed("projectPanel", [canOpen, canSave, L])) {
    clear(ui.projectHost);
    ui.projectHost.append(buildProjectPanel({ locale: L, canOpen, canSave }, { onOpen: () => void openProject(), onSave: () => void saveProject() }));
  }
  if (changed("exportPanel", [canExport, L])) {
    clear(ui.exportHost);
    ui.exportHost.append(buildExportPanel({ locale: L, enabled: canExport }, { onExport: (kind) => void exportReport(kind) }));
  }
  ui.settingsBtn.title = t(L, "settings");
  ui.settingsBtn.setAttribute("aria-label", t(L, "settings"));
  renderSettings(s);
}

function setLocale(locale: Locale): void {
  saveLocale(locale);
  store.set({ locale });
}

function renderSettings(s: AppState): void {
  if (!changed("settings", [s.settingsOpen, s.locale])) return;
  clear(ui.dialogHost);
  if (!s.settingsOpen) return;
  const dialog = buildSettingsDialog({ locale: s.locale }, { onLocale: setLocale, onClose: () => store.set({ settingsOpen: false }) });
  ui.dialogHost.append(dialog);
  dialog.focus();
}

function renderSidebar(s: AppState): void {
  const L = s.locale;
  ui.sidebarTitle.textContent = t(L, "sidebarTitle");
  renderTrainCard(s);
  renderTruthPanel(s);
}

let truthPanel: TruthPanel | null = null;

function renderTruthPanel(s: AppState): void {
  const n = s.series?.n_samples ?? 0;
  const csvTruth = s.series?.ground_truth ?? null;
  const { end: trainEnd } = trainRange(s);
  if (changed("truthPanel", [s.locale, s.series, s.truthOnset === null, s.evalLevel])) {
    truthPanel = buildTruthPanel(
      { locale: s.locale, n, timestamps: s.series?.timestamps ?? null, csvTruth, onset: s.truthOnset, defaultOnset: defaultOnset(s.series), level: s.evalLevel, trainEnd },
      { onOnset: (truthOnset) => store.set({ truthOnset }), onLevel: (evalLevel) => store.set({ evalLevel }) },
    );
    clear(ui.truthHost);
    ui.truthHost.append(truthPanel.root);
  }
  truthPanel?.update(s.truthOnset, trainEnd);
}

const MODE_KEY = { auto: "trainModeAuto", default: "trainModeDefault", manual: "trainModeManual" } as const;

function trainRange(s: AppState): { start: number; end: number } {
  const n = s.series?.n_samples ?? 0;
  return n ? trainIndices(n, s.train) : { start: 0, end: 0 };
}

function renderTrainCard(s: AppState): void {
  const L = s.locale;
  const { start, end } = trainRange(s);
  const fmt = (v: number) => v.toLocaleString("en-US");
  ui.trainTitle.textContent = `▭ ${t(L, "trainRange")}`;
  ui.trainSub.textContent = t(L, "trainRangeSub");
  ui.trainValue.textContent = t(L, "trainRangeValue", { start: s.train.start, end: s.train.end, a: fmt(start), b: fmt(end) });
  ui.trainBadge.textContent = t(L, MODE_KEY[s.trainMode]);
  ui.trainBadge.className = `train-badge ${s.trainMode}`;
  ui.trainNote.textContent = t(L, "trainRangeNote");
  ui.trainStartLabel.textContent = t(L, "trainStart");
  ui.trainEndLabel.textContent = t(L, "trainEnd");
  ui.trainStartSlider.value = String(s.train.start);
  ui.trainEndSlider.value = String(s.train.end);
  if (document.activeElement !== ui.trainStartNumber) ui.trainStartNumber.value = String(s.train.start);
  if (document.activeElement !== ui.trainEndNumber) ui.trainEndNumber.value = String(s.train.end);
  const suggestion = s.series?.train_range;
  const manual = s.trainMode === "manual";
  const suggested = suggestion && manual ? `${t(L, "trainSuggested", { start: suggestion.start_percent, end: suggestion.end_percent })}\n` : "";
  ui.trainReason.textContent = suggestion ? `${suggested}${localized(suggestion.reason, L)}` : "";
  ui.trainReason.classList.toggle("hidden", !suggestion);
  ui.trainBadge.title = suggestion ? localized(suggestion.reason, L) : "";
  ui.trainReset.textContent = t(L, "trainResetAuto");
  ui.trainReset.classList.toggle("hidden", !manual || !s.series);
}

function renderTabs(s: AppState): void {
  if (changed("tabs", [s.tab, s.locale])) {
    clear(ui.tabs);
    const tabs: Array<[Tab, "tabSignal" | "tabMatrix" | "tabCross" | "tabGuide"]> = [
      ["signal", "tabSignal"],
      ["matrix", "tabMatrix"],
      ["cross", "tabCross"],
      ["guide", "tabGuide"],
    ];
    for (const [tab, key] of tabs) {
      const { main, sub } = splitTabLabel(t(s.locale, key));
      ui.tabs.append(
        el("button", { class: `tab${s.tab === tab ? " active" : ""}`, title: sub ? `${main} ${sub}` : "", on: { click: () => store.set({ tab }) } }, [
          main,
          sub ? el("span", { class: "tab-sub", text: ` ${sub}` }) : null,
        ]),
      );
    }
  }
  const needsSetup = s.python !== null && !s.python.ready;
  ui.signalTab.classList.toggle("hidden", needsSetup || s.tab !== "signal");
  ui.matrixTab.classList.toggle("hidden", needsSetup || s.tab !== "matrix");
  ui.crossTab.classList.toggle("hidden", needsSetup || s.tab !== "cross");
  ui.guideTab.classList.toggle("hidden", needsSetup || s.tab !== "guide");
  ui.setupHost.classList.toggle("hidden", !needsSetup);
  if (changed("setup", [s.python, s.locale])) {
    clear(ui.setupHost);
    if (needsSetup && s.python) {
      ui.setupHost.append(buildSetupPanel(s.python, s.locale, { onRetry: () => void boot(), onCopy: copyText }));
    }
  }
}

function renderStatus(s: AppState): void {
  ui.busy.classList.toggle("hidden", !s.busy);
  ui.busy.textContent = s.busy ?? "";
  ui.banner.classList.toggle("hidden", !s.error);
  ui.infoBanner.classList.toggle("hidden", !s.info);
  if (changed("infoBanner", [s.info, s.locale])) {
    clear(ui.infoBanner);
    if (s.info) {
      ui.infoBanner.append(
        el("span", { text: s.info }),
        el("button", { class: "btn small", text: t(s.locale, "close"), on: { click: () => store.set({ info: null }) } }),
      );
    }
  }
  if (changed("banner", [s.error, s.locale])) {
    clear(ui.banner);
    if (s.error) {
      ui.banner.append(
        el("span", { text: s.error }),
        el("button", { class: "btn small", text: t(s.locale, "close"), on: { click: () => store.set({ error: null }) } }),
      );
    }
  }
}

function renderSignal(s: AppState): void {
  const L = s.locale;
  const series = s.series;
  const n = series?.n_samples ?? 0;
  const train = trainRange(s);
  ui.signalTitle.textContent = series && s.csvPath ? t(L, "sensorData", { name: fileName(s.csvPath).replace(/\.csv$/i, ""), n: n.toLocaleString("en-US") }) : "";
  if (changed("legend", [L])) {
    clear(ui.legend);
    ui.legend.append(
      el("span", { class: "chip normal", text: t(L, "legendNormal") }),
      el("span", { class: "chip warning", text: t(L, "legendWarning") }),
      el("span", { class: "chip anomaly", text: t(L, "legendAnomaly") }),
    );
  }

  const r = activeResult(s);
  const evaluation = r ? evaluateResult(r, s.overrides) : null;
  signalOverlay.trainStart = train.start;
  signalOverlay.trainEnd = train.end;
  signalOverlay.trainLabel = t(L, "trainingBand", {
    a: train.start.toLocaleString("en-US"),
    b: train.end.toLocaleString("en-US"),
    pct: s.train.end - s.train.start,
    mode: t(L, MODE_KEY[s.trainMode]),
  });
  // Merge nearby flags so the background shows regions instead of thin stripes.
  const maxGap = Math.max(3, Math.round(n * 0.003));
  signalOverlay.segments = evaluation ? mergeSegments(labelSegments(evaluation.labels), maxGap) : [];
  const setting = evaluationSetting(s);
  const truth = setting ? truthSegments(setting.truth, n) : [];
  signalOverlay.truth = scoreOverlay.truth = truth;
  signalOverlay.truthLabel = scoreOverlay.truthLabel = t(L, "truthMarker");

  if (changed("signalChart", [series, L])) {
    signalChart?.destroy();
    signalChart = null;
    clear(ui.signalChart);
    if (series) {
      signalChart = createSignalChart(ui.signalChart, series, signalOverlay, {
        time: t(L, "legendTime"),
        warning: t(L, "legendWarning"),
        anomaly: t(L, "legendAnomaly"),
      }, viewSync);
      memo.delete("signalLabels");
    }
  }
  if (signalChart && changed("signalLabels", [r, s.overrides[s.active ?? ""]])) {
    signalChart.setLabels(evaluation?.labels ?? null);
  }
  signalChart?.redraw();
  renderScore(s, r);
}

function renderScore(s: AppState, r: MethodResultOk | null): void {
  const L = s.locale;
  if (changed("scoreHeader", [s.results, s.methods, s.active, s.busy, s.csvPath, L])) {
    clear(ui.scoreHeader);
    const picker = buildMethodPicker(
      { methods: s.methods, results: s.results, active: s.active, locale: L, busy: !!s.busy, canRun: !!s.csvPath },
      { onChoose: (id) => store.set({ active: id }), onRun: () => void runActive() },
    );
    ui.scoreHeader.append(el("h3", { class: "chart-title", text: t(L, "scoreTitle") }), picker);
  }
  const stale = !!r && isStale(r, ratio(s), startRatio(s));
  ui.stale.classList.toggle("hidden", !stale);
  ui.stale.textContent = t(L, "staleNotice");

  if (r) {
    scoreOverlay.thresholds = effectiveThresholds(r, s.overrides);
    scoreOverlay.trainStart = r.train_start_index ?? 0;
    scoreOverlay.trainEnd = r.train_end_index;
    scoreOverlay.warningLabel = (v) => t(L, "warningLine", { v });
    scoreOverlay.anomalyLabel = (v) => t(L, "anomalyLine", { v });
  }
  const failed = s.active ? s.results[s.active] : undefined;
  const failure = failed?.status === "error" ? failed.error : null;
  if (changed("scoreChart", [r, failure, L])) {
    scoreChart?.destroy();
    scoreChart = null;
    clear(ui.scoreChart);
    if (r) scoreChart = createScoreChart(ui.scoreChart, r.scores, s.series?.timestamps ?? null, scoreOverlay, viewSync);
    else if (failure) ui.scoreChart.append(el("div", { class: "placeholder error-cell", text: `${t(L, "statusError")}: ${failure}` }));
    else ui.scoreChart.append(el("div", { class: "placeholder", text: t(L, "scorePlaceholder") }));
  } else if (scoreChart && changed("scoreThr", [scoreOverlay.thresholds])) {
    scoreChart.redraw();
  } else if (scoreChart && changed("scoreTruth", [s.truthOnset, s.series])) {
    scoreChart.repaint();
  }
  renderThresholdPanel(s, r);
  renderZoomBar(s);
}

function renderZoomBar(s: AppState): void {
  const L = s.locale;
  const n = s.series?.n_samples ?? 0;
  ui.zoomBar.classList.toggle("hidden", !s.series);
  if (changed("view", [s.view, signalChart, scoreChart])) {
    signalChart?.setView(s.view);
    scoreChart?.setView(s.view);
  }
  const fmt = (v: number) => Math.round(v).toLocaleString("en-US");
  ui.viewText.textContent = s.view
    ? t(L, "viewRange", { a: fmt(s.view.min), b: fmt(s.view.max), pct: Math.max(1, Math.round(((s.view.max - s.view.min) / Math.max(n - 1, 1)) * 100)) })
    : t(L, "viewAll", { n: n.toLocaleString("en-US") });
  ui.zoomIn.title = t(L, "zoomIn");
  ui.zoomOut.title = t(L, "zoomOut");
  ui.panLeft.title = t(L, "panLeft");
  ui.panRight.title = t(L, "panRight");
  ui.zoomReset.textContent = t(L, "zoomReset");
  ui.zoomHint.textContent = t(L, "zoomHint");
  const narrowest = !!s.view && s.view.max - s.view.min <= MIN_VIEW_POINTS + 1e-6;
  ui.zoomIn.disabled = !n || narrowest;
  for (const b of [ui.zoomOut, ui.panLeft, ui.panRight, ui.zoomReset]) b.disabled = !s.view;
  ui.panLeft.disabled ||= !!s.view && s.view.min <= 0;
  ui.panRight.disabled ||= !!s.view && s.view.max >= n - 1;
}

let thresholdPanel: ThresholdPanel | null = null;

function renderThresholdPanel(s: AppState, r: MethodResultOk | null): void {
  const L = s.locale;
  if (changed("thresholdPanel", [r, L, s.methods])) {
    const meta = r ? metasById(s)[r.method_id] : undefined;
    thresholdPanel = buildThresholdPanel(
      { result: r, methodName: r ? localized(meta?.name ?? r.name, L) : null, locale: L },
      {
        onThreshold: (which, value) => r && setThreshold(r.method_id, which, value),
        onReset: () => r && resetThresholds(r.method_id),
        onUpdateParams: (inputs) => r && updateParams(r.method_id, inputs),
      },
    );
    clear(ui.thresholdHost);
    ui.thresholdHost.append(thresholdPanel.root);
  }
  if (!r || !thresholdPanel) return;
  const setting = evaluationSetting(s);
  thresholdPanel.update(
    effectiveThresholds(r, s.overrides),
    evaluateResult(r, s.overrides).counts,
    evaluationText(s, r),
    setting && cachedSuggestion(r, setting),
  );
}

/**
 * The best-fit threshold does not depend on the thresholds shown, only on the scores, the ground
 * truth and what counts as a detection: keep it while those stay the same (it sorts every score).
 */
let suggestionMemo: { key: unknown[]; value: SuggestedThreshold | null } | null = null;
function cachedSuggestion(r: MethodResultOk, setting: EvaluationSetting): SuggestedThreshold | null {
  const { truth, level } = setting;
  const key = [r, level, truth.kind, truth.kind === "onset" ? truth.index : truth.labels];
  if (!suggestionMemo || key.some((k, i) => k !== suggestionMemo?.key[i])) {
    suggestionMemo = { key, value: suggestThreshold(r, setting) };
  }
  return suggestionMemo.value;
}

/** One line on how the shown method does against the ground truth; null without one. */
function evaluationText(s: AppState, r: MethodResultOk): string | null {
  const setting = evaluationSetting(s);
  if (!setting) return null;
  const L = s.locale;
  const score = scoreResult(r, s.overrides, setting);
  if (score.events === 0) return null;
  const fa = score.falseAlarms.toLocaleString("en-US");
  if (score.meanDelay === null) return t(L, "evalSummaryMissed", { fa });
  const delay = formatDelay(score.meanDelay, score.delayStarts[0] ?? 0, setting.timestamps, L);
  return t(L, "evalSummary", { delay, fa, f1: score.f1 === null ? "—" : score.f1.toFixed(2) });
}

function renderMatrix(s: AppState): void {
  const deps = [s.results, s.overrides, s.active, s.methods, s.locale, s.train, s.busy, s.csvPath, s.progress, s.truthOnset, s.evalLevel, s.series];
  if (s.tab !== "matrix" || !changed("matrix", deps)) return;
  const L = s.locale;
  const results = orderedResults(s);
  const runAllBtn = el("button", {
    class: "btn primary",
    text: `▶ ${t(L, "runAll", { n: s.methods.length })}`,
    on: { click: () => void runAll() },
  });
  runAllBtn.disabled = !!s.busy || !s.csvPath || s.methods.length === 0;
  const exportBtn = el("button", { class: "btn", text: t(L, "exportHtmlButton"), on: { click: () => void exportReport("html") } });
  exportBtn.disabled = !!s.busy || results.length === 0;
  const evaluation = evaluationSetting(s);
  const nameOf = (id: string) => localized(metasById(s)[id]?.name ?? { ja: id, en: id }, L);
  clear(ui.matrixTab);
  ui.matrixTab.append(
    el("div", { class: "card" }, [
      el("div", { class: "panel-head" }, [
        el("div", { class: "panel-title", text: t(L, "matrixTitle") }),
        el("div", { class: "row" }, [runAllBtn, exportBtn]),
      ]),
      s.progress && !s.crossRunning ? buildProgressPanel(s.progress, L, nameOf, cancelRun) : null,
      evaluation && results.length
        ? el("p", { class: "muted small eval-note", text: t(L, "matrixEvalNote", { truth: describeTruth(evaluation, L), level: describeLevel(evaluation, L) }) })
        : null,
      results.length
        ? buildMatrixTable({
            results,
            metas: metasById(s),
            overrides: s.overrides,
            trainRatio: ratio(s),
            trainStartRatio: startRatio(s),
            active: s.active,
            locale: L,
            onSelect: (id) => store.set({ active: id, tab: "signal" }),
            evaluation,
          })
        : el("p", { class: "muted", text: t(L, "matrixEmpty") }),
    ]),
  );
}

let crossReport: { runs: DatasetRun[] | null; ids: string; level: DetectLevel; report: CrossReport | null } | null = null;

/** The report for the current runs, methods and detection level (worked out again only when they change). */
function currentCrossReport(s: AppState): CrossReport | null {
  const ids = methodOrder(s);
  const key = ids.join(",");
  if (!crossReport || crossReport.runs !== s.crossRuns || crossReport.ids !== key || crossReport.level !== s.evalLevel) {
    const report = s.crossRuns ? crossEvaluate(s.crossRuns, ids, s.evalLevel) : null;
    if (report) report.skipped.unshift(...s.crossNoTruth);
    crossReport = { runs: s.crossRuns, ids: key, level: s.evalLevel, report };
  }
  return crossReport.report;
}

function renderCross(s: AppState): void {
  const deps = [s.samples, s.crossSelected, s.crossRuns, s.methods, s.locale, s.busy, s.progress, s.crossRunning, s.evalLevel, s.python];
  if (s.tab !== "cross" || !changed("cross", deps)) return;
  const L = s.locale;
  const nameOf = (id: string) => localized(metasById(s)[id]?.name ?? { ja: id, en: id }, L);
  const progressName = (id: string) => t(L, "crossProgress", { dataset: crossDataset, method: nameOf(id) });
  clear(ui.crossTab);
  ui.crossTab.append(
    buildCrossPanel({
      samples: s.samples,
      selected: crossSelection(s),
      locale: L,
      busy: !!s.busy,
      canRun: s.methods.length > 0 && s.python?.ready !== false,
      levelText: t(L, s.evalLevel === "anomaly" ? "evalLevelAnomaly" : "evalLevelWarning"),
      progress: s.crossRunning && s.progress ? buildProgressPanel(s.progress, L, progressName, cancelRun) : null,
      report: currentCrossReport(s),
      nameOf,
      onToggle: toggleCrossDataset,
      onRun: () => void runCrossEval(),
    }),
  );
}

function renderGuideTab(s: AppState): void {
  const open = s.tab === "guide";
  // Opening the tab (or choosing another method meanwhile) brings the method of the signal tab into view.
  const reveal = changed("guideReveal", [open, s.active]) && open;
  if (open && changed("guideTab", [s.methods, s.locale, s.active])) {
    clear(ui.guideTab);
    ui.guideTab.append(buildGuideTab(s.methods, s.locale, s.active));
  }
  if (!reveal) return;
  const card = ui.guideTab.querySelector<HTMLElement>(".method-card.current");
  if (card) requestAnimationFrame(() => revealCard(card, false));
}

function render(s: AppState): void {
  renderHeader(s);
  renderSidebar(s);
  renderTabs(s);
  renderStatus(s);
  renderSignal(s);
  renderMatrix(s);
  renderCross(s);
  renderGuideTab(s);
}

function copyText(text: string): void {
  navigator.clipboard
    .writeText(text)
    .then(() => store.set({ info: t(store.get().locale, "copied") }))
    .catch((e) => store.set({ error: String(e) }));
}

/** Check Python first: without it nothing else can load, and the user needs setup instructions. */
async function boot(): Promise<void> {
  await withBusy(t(store.get().locale, "checkingPython"), async () => {
    store.set({ python: await api.pythonStatus() });
  });
  if (store.get().python?.ready) await loadInitialData();
}

export async function startApp(): Promise<void> {
  buildLayout();
  void api.onMenu(onMenu).catch(() => undefined);
  void api
    .onLeaveRequested(async (request) => {
      if (!(await confirmLeave())) return;
      // Saved or discarded on purpose: nothing to offer back on the next launch.
      await dropRecovery();
      await api.leave(request);
    })
    .catch(() => undefined);
  store.subscribe(render);
  store.subscribe(syncUnsaved);
  store.subscribe(syncRecovery);
  render(store.get());
  await boot();
}

async function loadInitialData(): Promise<void> {
  await withBusy(t(store.get().locale, "loadingData"), async () => {
    const [samples, methods] = await Promise.all([api.listSamples(), api.listMethods()]);
    store.set({ samples, methods, active: store.get().active ?? defaultMethod(methods) });
  });
  const first = pickDefaultSample(store.get().samples);
  if (first) await loadCsv(first.path);
  await offerRecovery();
}
