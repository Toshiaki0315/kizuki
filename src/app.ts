import { api } from "./api";
import { t, localized } from "./i18n";
import {
  effectiveThresholds,
  evaluateResult,
  isStale,
  pickDefaultSample,
  type ThresholdOverrides,
} from "./lib/derive";
import { groupMethods } from "./lib/groups";
import { menuAction } from "./lib/menuActions";
import { coerceParam } from "./lib/params";
import { labelSegments, mergeSegments } from "./lib/segments";
import { createStore } from "./lib/store";
import { MIN_VIEW_POINTS, panView, sameView, zoomView, type ViewRange } from "./lib/viewRange";
import { defaultReportName, htmlReport, pointsCsv, summaryCsv, type ReportInput, type ReportKind } from "./lib/report";
import { adjustTrainPercents, percentToRatio, startToRatio, suggestedPercents, trainIndices, type TrainPercents } from "./lib/train";
import type { Locale, MethodMetadata, MethodResult, MethodResultOk, PythonStatus, SampleFile, Series, Thresholds } from "./types";
import { createScoreChart, createSignalChart, type ScoreChart, type ScoreOverlay, type SignalChart, type ViewSync } from "./ui/charts";
import { clear, el } from "./ui/dom";
import { buildGuideTab, revealCard } from "./ui/guide";
import { buildMatrixTable } from "./ui/matrix";
import { buildMethodPicker } from "./ui/methodPicker";
import { buildSourceBar, type DataSource } from "./ui/sourceBar";
import { buildExportPanel } from "./ui/exportPanel";
import { buildSettingsDialog } from "./ui/settingsDialog";
import { buildThresholdPanel, type ThresholdPanel } from "./ui/thresholdPanel";
import { loadLocale, saveLocale } from "./lib/prefs";
import { buildSetupPanel } from "./ui/setupGuide";

type Tab = "signal" | "matrix" | "guide";
/** auto/default: as suggested by the engine on CSV load; manual: edited by the user. */
type TrainMode = "auto" | "default" | "manual";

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
  trainMode: TrainMode;
  /** x range shown in both charts; null = the whole series. */
  view: ViewRange | null;
  results: Record<string, MethodResult>;
  params: Record<string, Record<string, unknown>>;
  active: string | null;
  overrides: ThresholdOverrides;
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
    store.set({ csvPath: path, series, results: {}, overrides: {}, view: null, ...suggestedTrain(series) });
  });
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
  if (path) await loadCsv(path);
}

function chooseSource(source: DataSource): void {
  const L = store.get().locale;
  store.set({ source, info: source === "csv" ? null : t(L, "sourceNotReady") });
}

function onMenu(id: unknown): void {
  const action = menuAction(id);
  if (action?.kind === "open") void openCsv();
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
    const params = Object.fromEntries(ids.filter((id) => s.params[id]).map((id) => [id, s.params[id]]));
    const out = await api.compare(s.csvPath as string, ids, ratio(s), params, startRatio(s));
    const cur = store.get();
    const results = { ...cur.results, ...Object.fromEntries(out.results.map((r) => [r.method_id, r])) };
    const overrides = Object.fromEntries(Object.entries(cur.overrides).filter(([id]) => !ids.includes(id)));
    store.set({ results, overrides, active: cur.active ?? ids[0] });
  });
}

/** Comparison matrix: run every method on the same data and training range. */
function runAll(): Promise<void> {
  return runCompare(methodOrder(store.get()));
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

// --- layout -------------------------------------------------------------------

const root = document.getElementById("app") as HTMLElement;

const ui = {
  sampleSelect: el("select", { class: "sample-select" }),
  sampleMeta: el("span", { class: "pill" }),
  sourceHost: el("div", { class: "source-host" }),
  settingsBtn: el("button", { class: "btn icon-btn", text: "⚙\uFE0E" }),
  exportHost: el("div", { class: "export-host" }),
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
  ui.sampleSelect.addEventListener("change", () => void loadCsv(ui.sampleSelect.value));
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
    ui.thresholdHost,
    ui.exportHost,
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

  const main = el("main", { class: "content" }, [ui.tabs, ui.banner, ui.infoBanner, ui.setupHost, ui.signalTab, ui.matrixTab, ui.guideTab]);
  root.append(header, el("div", { class: "body" }, [sidebar, main]), ui.busy, ui.dialogHost);
}

// --- rendering ----------------------------------------------------------------

let signalChart: SignalChart | null = null;
let scoreChart: ScoreChart | null = null;
const signalOverlay = { trainStart: 0, trainEnd: 0, trainLabel: "", segments: [] as ReturnType<typeof labelSegments> };
const scoreOverlay: ScoreOverlay = {
  trainStart: 0,
  trainEnd: 0,
  trainLabel: "",
  segments: [],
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
  if (changed("exportMenuEnabled", [canExport])) void api.setExportMenuEnabled(canExport).catch(() => undefined);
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
    const tabs: Array<[Tab, "tabSignal" | "tabMatrix" | "tabGuide"]> = [
      ["signal", "tabSignal"],
      ["matrix", "tabMatrix"],
      ["guide", "tabGuide"],
    ];
    for (const [tab, key] of tabs) {
      ui.tabs.append(
        el("button", { class: `tab${s.tab === tab ? " active" : ""}`, text: t(s.locale, key), on: { click: () => store.set({ tab }) } }),
      );
    }
  }
  const needsSetup = s.python !== null && !s.python.ready;
  ui.signalTab.classList.toggle("hidden", needsSetup || s.tab !== "signal");
  ui.matrixTab.classList.toggle("hidden", needsSetup || s.tab !== "matrix");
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
  thresholdPanel.update(effectiveThresholds(r, s.overrides), evaluateResult(r, s.overrides).counts);
}

function renderMatrix(s: AppState): void {
  const deps = [s.results, s.overrides, s.active, s.methods, s.locale, s.train, s.busy, s.csvPath];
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
  clear(ui.matrixTab);
  ui.matrixTab.append(
    el("div", { class: "card" }, [
      el("div", { class: "panel-head" }, [
        el("div", { class: "panel-title", text: t(L, "matrixTitle") }),
        el("div", { class: "row" }, [runAllBtn, exportBtn]),
      ]),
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
          })
        : el("p", { class: "muted", text: t(L, "matrixEmpty") }),
    ]),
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
  store.subscribe(render);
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
}
