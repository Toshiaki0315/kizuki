import { api } from "./api";
import { t, localized } from "./i18n";
import {
  DEFAULT_SELECTION,
  effectiveThresholds,
  evaluateResult,
  isStale,
  pickDefaultSample,
  sliderRange,
  type ThresholdOverrides,
} from "./lib/derive";
import { formatNumber } from "./lib/format";
import { groupMethods } from "./lib/groups";
import { coerceParam, formatParam } from "./lib/params";
import { labelSegments, mergeSegments } from "./lib/segments";
import { createStore } from "./lib/store";
import { MIN_VIEW_POINTS, panView, sameView, zoomView, type ViewRange } from "./lib/viewRange";
import { defaultReportName, htmlReport, pointsCsv, summaryCsv, type ReportInput, type ReportKind } from "./lib/report";
import { adjustTrainPercents, percentToRatio, startToRatio, suggestedPercents, trainIndices, type TrainPercents } from "./lib/train";
import type { Locale, MethodMetadata, MethodResult, MethodResultOk, PythonStatus, SampleFile, Series, Thresholds } from "./types";
import { createScoreChart, createSignalChart, type ScoreChart, type ScoreOverlay, type SignalChart, type ViewSync } from "./ui/charts";
import { clear, el } from "./ui/dom";
import { buildGuideTab, buildMethodCard } from "./ui/guide";
import { buildMatrixTable } from "./ui/matrix";
import { methodListTitle, renderMethodList } from "./ui/methodList";
import { buildSetupPanel } from "./ui/setupGuide";
import { buildSummaryTable } from "./ui/summary";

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
  train: TrainPercents;
  trainMode: TrainMode;
  /** x range shown in both charts; null = the whole series. */
  view: ViewRange | null;
  selected: string[];
  results: Record<string, MethodResult>;
  params: Record<string, Record<string, unknown>>;
  active: string | null;
  overrides: ThresholdOverrides;
  tab: Tab;
  busy: string | null;
  error: string | null;
  info: string | null;
  python: PythonStatus | null;
}

const SUMMARY_LIMIT = 5;

const store = createStore<AppState>({
  locale: "ja",
  samples: [],
  methods: [],
  csvPath: null,
  series: null,
  train: DEFAULT_TRAIN,
  trainMode: "default",
  view: null,
  selected: DEFAULT_SELECTION,
  results: {},
  params: {},
  active: null,
  overrides: {},
  tab: "signal",
  busy: null,
  error: null,
  info: null,
  python: null,
});

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const ratio = (s: AppState) => percentToRatio(s.train.end);
const startRatio = (s: AppState) => startToRatio(s.train.start);
const metasById = (s: AppState) => Object.fromEntries(s.methods.map((m) => [m.id, m]));

/** Ran results of the selected methods, in sidebar order. */
function orderedResults(s: AppState): MethodResult[] {
  return groupMethods(s.methods)
    .flatMap((g) => g.items)
    .filter((m) => s.selected.includes(m.id) && s.results[m.id])
    .map((m) => s.results[m.id]);
}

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
    const firstOk = out.results.find((r) => r.status === "ok")?.method_id ?? null;
    const active = cur.active && results[cur.active]?.status === "ok" ? cur.active : firstOk;
    store.set({ results, overrides, active });
  });
}

function compareAll(): Promise<void> {
  const s = store.get();
  const order = groupMethods(s.methods).flatMap((g) => g.items.map((m) => m.id));
  return runCompare(order.filter((id) => s.selected.includes(id)));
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
  openBtn: el("button", { class: "btn" }),
  sourceTabs: el("div", { class: "segmented" }),
  compareBtn: el("button", { class: "btn primary" }),
  exportMenu: el("details", { class: "export-menu" }),
  settingsBtn: el("button", { class: "btn", attrs: { disabled: "" } }),
  langJa: el("button", { class: "lang", text: "日本語" }),
  langEn: el("button", { class: "lang", text: "EN" }),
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
  methodsTitle: el("div", { class: "panel-title" }),
  methodList: el("div", { class: "method-list" }),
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
  thresholdPanel: el("div", { class: "threshold-panel" }),
  guidePanel: el("div", { class: "card guide-panel" }),
  summaryPanel: el("div", { class: "card summary-panel" }),
};

function buildLayout(): void {
  ui.sampleSelect.addEventListener("change", () => void loadCsv(ui.sampleSelect.value));
  ui.openBtn.addEventListener("click", async () => {
    const path = await api.pickCsv().catch((e) => {
      store.set({ error: String(e) });
      return null;
    });
    if (path) await loadCsv(path);
  });
  ui.compareBtn.addEventListener("click", () => void compareAll());
  ui.langJa.addEventListener("click", () => store.set({ locale: "ja" }));
  ui.langEn.addEventListener("click", () => store.set({ locale: "en" }));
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
        el("div", { class: "sample-box" }, [ui.sampleSelect, ui.sampleMeta]),
        ui.openBtn,
        el("div", { class: "spacer" }),
        el("div", { class: "lang-toggle" }, [ui.langJa, ui.langEn]),
      ]),
      el("div", { class: "row" }, [ui.sourceTabs, el("div", { class: "spacer" }), ui.compareBtn, ui.exportMenu, ui.settingsBtn]),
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
    el("div", { class: "card methods-card" }, [ui.methodsTitle, ui.methodList]),
  ]);

  ui.signalTab.append(
    el("div", { class: "card" }, [
      el("div", { class: "chart-header" }, [ui.signalTitle, ui.legend]),
      ui.zoomBar,
      ui.signalChart,
      ui.scoreHeader,
      ui.stale,
      ui.scoreChart,
      ui.thresholdPanel,
    ]),
    el("div", { class: "bottom-grid" }, [ui.guidePanel, ui.summaryPanel]),
  );

  const main = el("main", { class: "content" }, [ui.tabs, ui.banner, ui.infoBanner, ui.setupHost, ui.signalTab, ui.matrixTab, ui.guideTab]);
  root.append(header, el("div", { class: "body" }, [sidebar, main]), ui.busy);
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
  ui.openBtn.textContent = t(L, "openFile");
  if (changed("sources", [L])) {
    clear(ui.sourceTabs);
    ui.sourceTabs.append(
      el("button", { class: "seg active", text: `✓ ${t(L, "sourceCsv")}` }),
      el("button", { class: "seg", text: t(L, "sourceDb"), title: t(L, "comingSoon"), attrs: { disabled: "" } }),
      el("button", { class: "seg", text: t(L, "sourceRealtime"), title: t(L, "comingSoon"), attrs: { disabled: "" } }),
    );
  }
  ui.compareBtn.textContent = t(L, "compareAll");
  ui.compareBtn.disabled = !!s.busy || !s.csvPath || s.selected.length === 0;
  const canExport = !s.busy && !!s.series && orderedResults(s).length > 0;
  ui.exportMenu.classList.toggle("disabled", !canExport);
  if (!canExport) ui.exportMenu.open = false;
  if (changed("exportMenu", [L])) {
    clear(ui.exportMenu);
    const item = (kind: ReportKind, key: "exportSummary" | "exportPoints" | "exportHtml") =>
      el("button", {
        class: "menu-item",
        text: t(L, key),
        on: {
          click: () => {
            ui.exportMenu.open = false;
            void exportReport(kind);
          },
        },
      });
    ui.exportMenu.append(
      el("summary", { class: "btn", text: t(L, "export") }),
      el("div", { class: "menu" }, [item("html", "exportHtml"), item("summary", "exportSummary"), item("points", "exportPoints")]),
    );
  }
  ui.settingsBtn.textContent = t(L, "settings");
  ui.settingsBtn.title = t(L, "comingSoon");
  ui.langJa.classList.toggle("active", L === "ja");
  ui.langEn.classList.toggle("active", L === "en");
}

function renderSidebar(s: AppState): void {
  const L = s.locale;
  ui.sidebarTitle.textContent = t(L, "sidebarTitle");
  renderTrainCard(s);
  ui.methodsTitle.textContent = methodListTitle(s.methods.length, L);
  if (changed("methodList", [s.methods, s.selected, s.active, L])) {
    renderMethodList(
      ui.methodList,
      { methods: s.methods, selected: s.selected, active: s.active, locale: L },
      {
        onToggle: (id, checked) => {
          const sel = store.get().selected.filter((x) => x !== id);
          store.set({ selected: checked ? [...sel, id] : sel });
        },
      },
    );
  }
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
  if (changed("scoreHeader", [s.results, s.selected, s.active, L])) {
    clear(ui.scoreHeader);
    const ok = orderedResults(s).filter((x): x is MethodResultOk => x.status === "ok");
    const select = el("select", { class: "method-select", on: { change: (ev) => store.set({ active: (ev.target as HTMLSelectElement).value }) } });
    for (const x of ok) select.append(el("option", { text: localized(metasById(s)[x.method_id]?.name ?? x.name, L), attrs: { value: x.method_id } }));
    if (s.active) select.value = s.active;
    ui.scoreHeader.append(el("h3", { class: "chart-title", text: t(L, "scoreTitle") }), ok.length ? select : el("span"));
  }
  const stale = orderedResults(s).some((x) => isStale(x, ratio(s), startRatio(s)));
  ui.stale.classList.toggle("hidden", !stale);
  ui.stale.textContent = t(L, "staleNotice");

  if (r) {
    scoreOverlay.thresholds = effectiveThresholds(r, s.overrides);
    scoreOverlay.trainStart = r.train_start_index ?? 0;
    scoreOverlay.trainEnd = r.train_end_index;
    scoreOverlay.warningLabel = (v) => t(L, "warningLine", { v });
    scoreOverlay.anomalyLabel = (v) => t(L, "anomalyLine", { v });
  }
  if (changed("scoreChart", [r, L])) {
    scoreChart?.destroy();
    scoreChart = null;
    clear(ui.scoreChart);
    if (r) scoreChart = createScoreChart(ui.scoreChart, r.scores, s.series?.timestamps ?? null, scoreOverlay, viewSync);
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

function thresholdControl(
  s: AppState,
  r: MethodResultOk,
  which: keyof Thresholds,
  labelKey: "warningThreshold" | "anomalyThreshold",
): { root: HTMLElement; update(thr: Thresholds, count: number): void } {
  const L = s.locale;
  const id = r.method_id;
  const number = el("input", { class: "num wide", attrs: { type: "number", step: "any" } });
  const slider = el("input", { class: `slider ${which === "warning_threshold" ? "orange" : "red"}`, attrs: { type: "range" } });
  const count = el("span", { class: "muted small" });
  const auto = el("span", { class: "muted small", text: t(L, "autoValue", { v: formatNumber(r.auto_thresholds[which]) }) });
  slider.addEventListener("input", () => setThreshold(id, which, Number(slider.value)));
  number.addEventListener("change", () => setThreshold(id, which, Number(number.value)));
  const total = r.scores.length.toLocaleString("en-US");
  return {
    root: el("div", { class: "thr-control" }, [el("label", { text: t(L, labelKey) }), number, slider, count, auto]),
    update(thr, n) {
      const range = sliderRange(r, thr);
      slider.min = String(range.min);
      slider.max = String(range.max);
      slider.step = String(range.step);
      slider.value = String(thr[which]);
      if (document.activeElement !== number) number.value = formatNumber(thr[which]).replace(/,/g, "");
      count.textContent = t(L, "detected", { n: n.toLocaleString("en-US"), total });
    },
  };
}

let thresholdControls: Array<{ which: "warning" | "anomaly"; update(thr: Thresholds, count: number): void }> = [];

function renderThresholdPanel(s: AppState, r: MethodResultOk | null): void {
  const L = s.locale;
  if (changed("thresholdPanel", [r, L])) {
    clear(ui.thresholdPanel);
    thresholdControls = [];
    ui.thresholdPanel.classList.toggle("hidden", !r);
    if (!r) return;
    const warning = thresholdControl(s, r, "warning_threshold", "warningThreshold");
    const anomaly = thresholdControl(s, r, "anomaly_threshold", "anomalyThreshold");
    thresholdControls = [
      { which: "warning", update: warning.update },
      { which: "anomaly", update: anomaly.update },
    ];
    const paramInputs = Object.entries(r.params).map(([name, value]) =>
      el("input", { class: "num param", attrs: { name, value: formatParam(value), title: name } }),
    );
    const params = el("div", { class: "params" }, [
      el("span", { class: "muted small", text: `${t(L, "hyperparams")}:` }),
      ...paramInputs.flatMap((input) => [el("label", { class: "small", text: input.name }), input]),
      el("button", { class: "btn small", text: t(L, "update"), on: { click: () => updateParams(r.method_id, paramInputs) } }),
      el("button", { class: "btn small ghost", text: t(L, "resetThresholds"), on: { click: () => resetThresholds(r.method_id) } }),
    ]);
    ui.thresholdPanel.append(el("div", { class: "panel-title", text: t(L, "thresholdPanel") }), el("div", { class: "thr-row" }, [warning.root, anomaly.root]), params);
  }
  if (!r) return;
  const thr = effectiveThresholds(r, s.overrides);
  const { counts } = evaluateResult(r, s.overrides);
  for (const c of thresholdControls) c.update(thr, c.which === "warning" ? counts.warning : counts.anomaly);
}

function renderBottom(s: AppState): void {
  const L = s.locale;
  const metas = metasById(s);
  if (changed("guidePanel", [s.active, s.methods, L])) {
    clear(ui.guidePanel);
    const m = s.active ? metas[s.active] : undefined;
    ui.guidePanel.classList.toggle("hidden", !m);
    if (m) {
      ui.guidePanel.append(el("div", { class: "panel-title", text: `📄 ${t(L, "guideTitle", { name: localized(m.name, L) })}` }), buildMethodCard(m, L));
    }
  }
  if (changed("summary", [s.results, s.selected, s.overrides, s.active, s.methods, L])) {
    clear(ui.summaryPanel);
    const results = orderedResults(s);
    const header = el("div", { class: "panel-head" }, [
      el("div", { class: "panel-title", text: `📊 ${t(L, "summaryTitle", { n: SUMMARY_LIMIT })}` }),
      results.length > SUMMARY_LIMIT
        ? el("button", { class: "link", text: t(L, "showAll"), on: { click: () => store.set({ tab: "matrix" }) } })
        : null,
    ]);
    ui.summaryPanel.append(
      header,
      results.length
        ? buildSummaryTable({ results, metas, overrides: s.overrides, active: s.active, locale: L, limit: SUMMARY_LIMIT, onSelect: (id) => store.set({ active: id }) })
        : el("p", { class: "muted", text: t(L, "noResults") }),
    );
  }
}

function renderMatrix(s: AppState): void {
  if (s.tab !== "matrix" || !changed("matrix", [s.results, s.selected, s.overrides, s.active, s.methods, s.locale, s.train])) return;
  const L = s.locale;
  const results = orderedResults(s);
  clear(ui.matrixTab);
  ui.matrixTab.append(
    el("div", { class: "card" }, [
      el("div", { class: "panel-title", text: t(L, "matrixTitle") }),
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
        : el("p", { class: "muted", text: t(L, "noResults") }),
    ]),
  );
}

function renderGuideTab(s: AppState): void {
  if (s.tab !== "guide" || !changed("guideTab", [s.methods, s.locale])) return;
  clear(ui.guideTab);
  ui.guideTab.append(buildGuideTab(s.methods, s.locale));
}

function render(s: AppState): void {
  renderHeader(s);
  renderSidebar(s);
  renderTabs(s);
  renderStatus(s);
  renderSignal(s);
  renderBottom(s);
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
  store.subscribe(render);
  render(store.get());
  await boot();
}

async function loadInitialData(): Promise<void> {
  await withBusy(t(store.get().locale, "loadingData"), async () => {
    const [samples, methods] = await Promise.all([api.listSamples(), api.listMethods()]);
    store.set({ samples, methods });
  });
  const first = pickDefaultSample(store.get().samples);
  if (first) await loadCsv(first.path);
}
