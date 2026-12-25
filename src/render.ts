import { api } from "./api";
import { t, localized } from "./i18n";
import { effectiveThresholds, evaluateResult, isStale, scoreResult, suggestThreshold, type EvaluationSetting, type SuggestedThreshold } from "./lib/derive";
import { crossEvaluate, crossThresholds, type CrossReport, type DatasetRun } from "./lib/crossEval";
import { formatDelay, truthSegments, type DetectLevel } from "./lib/evaluation";
import { splitTabLabel } from "./lib/format";
import { labelSegments, mergeSegments } from "./lib/segments";
import { MIN_VIEW_POINTS } from "./lib/viewRange";
import { describeLevel, describeTruth } from "./lib/report";
import { trainIndices } from "./lib/train";
import type { Locale, MethodResultOk } from "./types";
import { createScoreChart, createSignalChart, type ScoreChart, type ScoreOverlay, type SignalChart } from "./ui/charts";
import { clear, el, enteredNumber } from "./ui/dom";
import { buildGuideTab, revealCard } from "./ui/guide";
import { buildCrossPanel } from "./ui/crossPanel";
import { buildMatrixTable } from "./ui/matrix";
import { buildMethodPicker } from "./ui/methodPicker";
import { buildSourceBar } from "./ui/sourceBar";
import { buildExportPanel } from "./ui/exportPanel";
import { buildProgressPanel } from "./ui/progressPanel";
import { buildProjectPanel } from "./ui/projectPanel";
import { buildTruthPanel, type TruthPanel } from "./ui/truthPanel";
import { buildSettingsDialog } from "./ui/settingsDialog";
import { buildThresholdPanel, type ThresholdPanel } from "./ui/thresholdPanel";
import { saveLocale } from "./lib/prefs";
import { buildSetupPanel } from "./ui/setupGuide";

import {
  type AppState,
  type Tab,
  activeResult,
  crossDatasets,
  crossSelection,
  defaultOnset,
  evaluationSetting,
  failedParams,
  fileName,
  metasById,
  methodOrder,
  orderedResults,
  ratio,
  startRatio,
  store,
  suggestedTrain,
} from "./state";
import { boot, openProject, saveProject } from "./work";
import {
  addCrossDataset,
  applyThresholds,
  cancelRun,
  chooseSample,
  chooseSource,
  crossDataset,
  exportReport,
  openCsv,
  panBy,
  removeCrossDataset,
  resetThresholds,
  runActive,
  runAll,
  runCrossEval,
  setThreshold,
  setTrain,
  setView,
  toggleCrossDataset,
  updateParams,
  viewSync,
  zoomBy,
} from "./actions";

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

export function buildLayout(): void {
  ui.sampleSelect.addEventListener("change", () => {
    void chooseSample(ui.sampleSelect.value).then((opened) => {
      if (!opened) ui.sampleSelect.value = store.get().csvPath ?? "";
    });
  });
  ui.settingsBtn.addEventListener("click", () => store.set({ settingsOpen: true }));
  const onTrain = (which: "start" | "end") => (ev: Event) => {
    const input = ev.target as HTMLInputElement;
    const value = enteredNumber(input);
    if (value === null) input.value = String(store.get().train[which]);
    else setTrain({ [which]: value });
  };
  const onStart = onTrain("start");
  const onEnd = onTrain("end");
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
      {
        locale: s.locale,
        n,
        timestamps: s.series?.timestamps ?? null,
        csvTruth,
        onset: s.truthOnset,
        defaultOnset: defaultOnset(s.series),
        level: s.evalLevel,
        trainEnd,
      },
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
  ui.signalTitle.textContent =
    series && s.csvPath ? t(L, "sensorData", { name: fileName(s.csvPath).replace(/\.csv$/i, ""), n: n.toLocaleString("en-US") }) : "";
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
      signalChart = createSignalChart(
        ui.signalChart,
        series,
        signalOverlay,
        {
          time: t(L, "legendTime"),
          warning: t(L, "legendWarning"),
          anomaly: t(L, "legendAnomaly"),
        },
        viewSync,
      );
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
  const failed = failedParams(s);
  // Rebuilt for new parameters only after a failure: a result carries its own.
  if (changed("thresholdPanel", [r, L, s.methods, failed && s.results[s.active ?? ""], failed && s.params])) {
    const id = r || failed ? s.active : null;
    const name = id ? (metasById(s)[id]?.name ?? s.results[id]?.name) : undefined;
    thresholdPanel = buildThresholdPanel(
      { result: r, methodName: name ? localized(name, L) : null, locale: L, failedParams: failed },
      {
        onThreshold: (which, value) => r && setThreshold(r.method_id, which, value),
        onReset: () => r && resetThresholds(r.method_id),
        onUpdateParams: (inputs) => id && updateParams(id, inputs),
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
  if (score.meanDelay === null) return t(L, "evalSummaryMissed", { fa, alarms: score.falseAlarmEvents });
  const delay = formatDelay(score.meanDelay, score.delayStarts[0] ?? 0, setting.timestamps, L);
  const f = (v: number | null) => (v === null ? "—" : v.toFixed(2));
  return t(L, "evalSummary", { delay, fa, alarms: score.falseAlarmEvents, f1: f(score.f1), ef1: f(score.eventF1) });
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
      el("div", { class: "panel-head" }, [el("div", { class: "panel-title", text: t(L, "matrixTitle") }), el("div", { class: "row" }, [runAllBtn, exportBtn])]),
      s.progress && !s.crossRunning ? buildProgressPanel(s.progress, L, nameOf, cancelRun) : null,
      evaluation && results.length
        ? el("p", {
            class: "muted small eval-note",
            text: t(L, "matrixEvalNote", { truth: describeTruth(evaluation, L), level: describeLevel(evaluation, L) }),
          })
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
    if (report) report.skipped.unshift(...s.crossSkipped);
    crossReport = { runs: s.crossRuns, ids: key, level: s.evalLevel, report };
  }
  return crossReport.report;
}

function renderCross(s: AppState): void {
  const deps = [s.samples, s.crossExtra, s.crossSelected, s.crossRuns, s.methods, s.locale, s.busy, s.progress, s.crossRunning, s.evalLevel, s.python, s.results, s.csvPath];
  if (s.tab !== "cross" || !changed("cross", deps)) return;
  const L = s.locale;
  const nameOf = (id: string) => localized(metasById(s)[id]?.name ?? { ja: id, en: id }, L);
  const progressName = (id: string) => t(L, "crossProgress", { dataset: crossDataset, method: nameOf(id) });
  const report = currentCrossReport(s);
  const which = s.evalLevel === "warning" ? "warning_threshold" : "anomaly_threshold";
  const thresholds = () => (report ? crossThresholds(report, s.results, s.csvPath, s.evalLevel) : {});
  const apply = s.csvPath
    ? { fileName: fileName(s.csvPath), methods: Object.keys(thresholds()).length, included: !!report?.runs.some((r) => r.path === s.csvPath) }
    : null;
  clear(ui.crossTab);
  ui.crossTab.append(
    buildCrossPanel({
      samples: crossDatasets(s),
      added: s.crossExtra.map((d) => d.path),
      selected: crossSelection(s),
      locale: L,
      busy: !!s.busy,
      canRun: s.methods.length > 0 && s.python?.ready !== false,
      levelText: t(L, s.evalLevel === "anomaly" ? "evalLevelAnomaly" : "evalLevelWarning"),
      progress: s.crossRunning && s.progress ? buildProgressPanel(s.progress, L, progressName, cancelRun) : null,
      report,
      apply,
      onApply: () => applyThresholds(thresholds(), which),
      nameOf,
      onToggle: toggleCrossDataset,
      onRun: () => void runCrossEval(),
      onAdd: () => void addCrossDataset(),
      onRemove: removeCrossDataset,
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

export function render(s: AppState): void {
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
