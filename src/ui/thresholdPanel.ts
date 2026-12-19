import { t } from "../i18n";
import { sliderRange } from "../lib/derive";
import { formatNumber } from "../lib/format";
import { formatParam } from "../lib/params";
import type { Locale, MethodResultOk, Thresholds } from "../types";
import { el } from "./dom";

export interface ThresholdPanelState {
  /** Result whose scores are shown; null until a method has been run (the panel is then disabled). */
  result: MethodResultOk | null;
  methodName: string | null;
  locale: Locale;
}

export interface ThresholdPanelHandlers {
  onThreshold(which: keyof Thresholds, value: number): void;
  onReset(): void;
  onUpdateParams(inputs: HTMLInputElement[]): void;
}

export interface ThresholdPanel {
  root: HTMLElement;
  /** Refresh the values, detection counts and (when a ground truth is set) the evaluation line. */
  update(thr: Thresholds, counts: { warning: number; anomaly: number }, evaluation?: string | null): void;
}

interface Control {
  root: HTMLElement;
  update(thr: Thresholds, count: number): void;
}

function control(state: ThresholdPanelState, which: keyof Thresholds, handlers: ThresholdPanelHandlers): Control {
  const { result: r, locale: L } = state;
  const number = el("input", { class: "num wide", attrs: { type: "number", step: "any" } });
  const slider = el("input", { class: `slider ${which === "warning_threshold" ? "orange" : "red"}`, attrs: { type: "range" } });
  const count = el("span", { class: "muted small" });
  const auto = el("span", { class: "muted small", text: r ? t(L, "autoValue", { v: formatNumber(r.auto_thresholds[which]) }) : "" });
  number.disabled = slider.disabled = !r;
  slider.addEventListener("input", () => handlers.onThreshold(which, Number(slider.value)));
  number.addEventListener("change", () => handlers.onThreshold(which, Number(number.value)));
  const label = t(L, which === "warning_threshold" ? "warningThreshold" : "anomalyThreshold");
  const total = r ? r.scores.length.toLocaleString("en-US") : "";
  return {
    root: el("div", { class: "thr-control" }, [
      el("label", { text: label }),
      el("div", { class: "thr-inputs" }, [number, slider]),
      el("div", { class: "thr-notes" }, [count, auto]),
    ]),
    update(thr, n) {
      if (!r) return;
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

/** Sidebar card: tune the warning/anomaly thresholds and the parameters of the method whose scores are shown. */
export function buildThresholdPanel(state: ThresholdPanelState, handlers: ThresholdPanelHandlers): ThresholdPanel {
  const { result: r, locale: L } = state;
  const warning = control(state, "warning_threshold", handlers);
  const anomaly = control(state, "anomaly_threshold", handlers);
  const params = Object.entries(r?.params ?? {}).map(([name, value]) =>
    el("input", { class: "num param", attrs: { name, value: formatParam(value), title: name } }),
  );
  const update = el("button", { class: "btn small", text: t(L, "update"), on: { click: () => handlers.onUpdateParams(params) } });
  const reset = el("button", { class: "btn small ghost", text: t(L, "resetThresholds"), on: { click: () => handlers.onReset() } });
  update.disabled = reset.disabled = !r;
  const evalLine = el("div", { class: "small thr-eval hidden" });
  const root = el("div", { class: `card threshold-card${r ? "" : " disabled"}` }, [
    el("div", { class: "panel-title", text: t(L, "thresholdPanel") }),
    el("div", { class: "muted small", text: r ? t(L, "thresholdTarget", { name: state.methodName ?? r.method_id }) : t(L, "thresholdDisabled") }),
    warning.root,
    anomaly.root,
    evalLine,
    el("div", { class: "params" }, [
      el("div", { class: "muted small", text: t(L, "hyperparams") }),
      ...params.map((input) => el("label", { class: "param-row small" }, [el("span", { text: input.name }), input])),
    ]),
    el("div", { class: "row" }, [update, reset]),
  ]);
  return {
    root,
    update(thr, counts, evaluation) {
      warning.update(thr, counts.warning);
      anomaly.update(thr, counts.anomaly);
      evalLine.textContent = evaluation ?? "";
      evalLine.classList.toggle("hidden", !evaluation);
    },
  };
}
