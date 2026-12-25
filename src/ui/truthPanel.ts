import { t } from "../i18n";
import { truthSegments, type DetectLevel } from "../lib/evaluation";
import type { Locale } from "../types";
import { el, enteredNumber } from "./dom";

export interface TruthPanelState {
  locale: Locale;
  /** Data points; 0 when no data is loaded (the panel is then disabled). */
  n: number;
  timestamps: string[] | null;
  /** The CSV's own label column; when present it is used instead of an onset. */
  csvTruth: { column: string; labels: number[] } | null;
  /** Point from which the data counts as anomalous; null when not set. */
  onset: number | null;
  /** Where the onset starts when it is switched on (the change found when the CSV was loaded). */
  defaultOnset: number;
  level: DetectLevel;
  /** End of the normal training range (index), to warn about an onset inside it. */
  trainEnd: number;
}

export interface TruthPanelHandlers {
  onOnset(index: number | null): void;
  onLevel(level: DetectLevel): void;
}

export interface TruthPanel {
  root: HTMLElement;
  /** Refresh the onset value without rebuilding (keeps a slider drag going). */
  update(onset: number | null, trainEnd: number): void;
}

/** Sidebar card: the ground truth the methods are evaluated against (optional). */
export function buildTruthPanel(state: TruthPanelState, handlers: TruthPanelHandlers): TruthPanel {
  const { locale: L, n, csvTruth } = state;
  const clampIndex = (v: number) => Math.min(Math.max(Math.round(v), 0), Math.max(n - 1, 0));
  const enabled = state.onset !== null || csvTruth !== null;

  const level = el("select", { class: "truth-level" }, [
    el("option", { text: t(L, "evalLevelWarning"), attrs: { value: "warning" } }),
    el("option", { text: t(L, "evalLevelAnomaly"), attrs: { value: "anomaly" } }),
  ]);
  level.value = state.level;
  level.disabled = !n || !enabled;
  level.addEventListener("change", () => handlers.onLevel(level.value === "anomaly" ? "anomaly" : "warning"));

  const valueText = el("div", { class: "small truth-value" });
  const warning = el("div", { class: "small truth-warning hidden", text: t(L, "truthInTrain") });
  let controls: HTMLElement[];
  let update: TruthPanel["update"] = () => undefined;

  if (csvTruth) {
    const segments = truthSegments({ kind: "labels", labels: csvTruth.labels }, csvTruth.labels.length);
    const points = csvTruth.labels.filter((v) => v === 1).length;
    controls = [
      el("div", { class: "small truth-csv", text: t(L, "truthFromCsv", { column: csvTruth.column, events: segments.length, points: points.toLocaleString("en-US") }) }),
    ];
  } else {
    const check = el("input", { attrs: { type: "checkbox" } });
    check.checked = state.onset !== null;
    check.disabled = !n;
    check.addEventListener("change", () => handlers.onOnset(check.checked ? clampIndex(state.defaultOnset) : null));
    const max = String(Math.max(n - 1, 0));
    const number = el("input", { class: "num wide", attrs: { type: "number", min: "0", max, step: "1" } });
    const slider = el("input", { class: "slider purple", attrs: { type: "range", min: "0", max, step: "1" } });
    number.disabled = slider.disabled = !n || state.onset === null;
    let shown = "";
    number.addEventListener("change", () => {
      const value = enteredNumber(number);
      if (value === null) number.value = shown;
      else handlers.onOnset(clampIndex(value));
    });
    slider.addEventListener("input", () => handlers.onOnset(clampIndex(Number(slider.value))));
    controls = [
      el("label", { class: "row small truth-enable" }, [check, el("span", { text: t(L, "truthEnable") })]),
      el("div", { class: "row" }, [el("label", { class: "small train-label", text: t(L, "truthOnset") }), number]),
      slider,
      valueText,
      warning,
    ];
    update = (onset, trainEnd) => {
      warning.classList.toggle("hidden", onset === null || onset >= trainEnd);
      if (onset === null) {
        valueText.textContent = "";
        return;
      }
      slider.value = String(onset);
      shown = String(onset);
      if (document.activeElement !== number) number.value = shown;
      const pct = n > 0 ? ((onset / n) * 100).toFixed(1) : "0";
      const time = state.timestamps?.[onset];
      valueText.textContent = `${t(L, "truthOnsetValue", { i: onset.toLocaleString("en-US"), pct })}${time ? ` · ${time}` : ""}`;
    };
  }

  const root = el("div", { class: `card truth-card${n ? "" : " disabled"}` }, [
    el("div", { class: "panel-title", text: `◎ ${t(L, "truthTitle")}` }),
    el("div", { class: "muted small", text: t(L, "truthSub") }),
    ...controls,
    el("div", { class: "row" }, [el("label", { class: "small train-label", text: t(L, "evalLevel") }), level]),
    el("div", { class: "muted small", text: t(L, "truthNote") }),
  ]);
  update(state.onset, state.trainEnd);
  return { root, update };
}
