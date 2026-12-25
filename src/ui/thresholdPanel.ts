import { t } from "../i18n";
import { sliderRange, type SuggestedThreshold } from "../lib/derive";
import { formatNumber } from "../lib/format";
import { formatParam } from "../lib/params";
import type { Locale, MethodResultOk, Thresholds } from "../types";
import { el, enteredNumber } from "./dom";

export interface ThresholdPanelState {
  /** Result whose scores are shown; null until a method has been run (the panel is then disabled). */
  result: MethodResultOk | null;
  methodName: string | null;
  locale: Locale;
  /** The parameters of a method that failed: there are no scores, but these can be corrected. */
  failedParams?: Record<string, unknown> | null;
}

export interface ThresholdPanelHandlers {
  onThreshold(which: keyof Thresholds, value: number): void;
  onReset(): void;
  onUpdateParams(inputs: HTMLInputElement[]): void;
}

export interface ThresholdPanel {
  root: HTMLElement;
  /**
   * Refresh the values, detection counts and, when a ground truth is set, the evaluation line
   * and the threshold that fits it best.
   */
  update(
    thr: Thresholds,
    counts: { warning: number; anomaly: number },
    evaluation?: string | null,
    suggestion?: SuggestedThreshold | null,
  ): void;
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
  let shown = "";
  number.addEventListener("change", () => {
    const value = enteredNumber(number);
    if (value === null) number.value = shown;
    else handlers.onThreshold(which, value);
  });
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
      shown = formatNumber(thr[which]).replace(/,/g, "");
      if (document.activeElement !== number) number.value = shown;
      count.textContent = t(L, "detected", { n: n.toLocaleString("en-US"), total });
    },
  };
}

interface SuggestionBox {
  root: HTMLElement;
  update(thr: Thresholds, suggestion: SuggestedThreshold | null | undefined): void;
}

interface Offer {
  root: HTMLElement;
  update(thr: Thresholds, which: keyof Thresholds, offer: { value: number; f1: number } | null | undefined): void;
}

/** One suggested value with a button to use it; the button says so once it is in use. */
function offer(L: Locale, handlers: ThresholdPanelHandlers, line: (name: string, value: string, f1: string) => string, cls: string): Offer {
  let current: { which: keyof Thresholds; value: number } | null = null;
  const text = el("span");
  const apply = el("button", {
    class: "btn small",
    on: { click: () => current && handlers.onThreshold(current.which, current.value) },
  });
  apply.disabled = true;
  const root = el("div", { class: `row ${cls}` }, [text, apply]);
  return {
    root,
    update(thr, which, o) {
      current = o ? { which, value: o.value } : null;
      root.classList.toggle("hidden", !o);
      if (!o) return;
      const name = t(L, which === "warning_threshold" ? "suggestWarning" : "suggestAnomaly");
      text.textContent = line(name, formatNumber(o.value), o.f1.toFixed(2));
      const applied = Math.abs(thr[which] - o.value) <= 1e-9 * Math.max(1, Math.abs(o.value));
      apply.disabled = applied;
      apply.textContent = t(L, applied ? "suggestApplied" : "suggestApply");
    },
  };
}

/**
 * "Best fit to the ground truth" by point-wise F1 and by period F1, each with a button to use it,
 * and a reminder that both are overfitted.
 */
function suggestionBox(L: Locale, handlers: ThresholdPanelHandlers): SuggestionBox {
  const point = offer(L, handlers, (name, value, f1) => t(L, "suggestThreshold", { name, value, f1 }), "thr-suggest-point");
  const period = offer(L, handlers, (name, value, f1) => t(L, "suggestEventThreshold", { name, value, f1 }), "thr-suggest-event");
  const root = el("div", { class: "small thr-suggest hidden" }, [point.root, period.root, el("div", { class: "muted", text: t(L, "suggestOverfit") })]);
  return {
    root,
    update(thr, suggestion) {
      root.classList.toggle("hidden", !suggestion);
      if (!suggestion) return;
      point.update(thr, suggestion.which, suggestion);
      period.update(thr, suggestion.which, suggestion.byEvent);
    },
  };
}

/** Sidebar card: tune the warning/anomaly thresholds and the parameters of the method whose scores are shown. */
export function buildThresholdPanel(state: ThresholdPanelState, handlers: ThresholdPanelHandlers): ThresholdPanel {
  const { result: r, locale: L } = state;
  const warning = control(state, "warning_threshold", handlers);
  const anomaly = control(state, "anomaly_threshold", handlers);
  const values = r?.params ?? state.failedParams;
  const params = Object.entries(values ?? {}).map(([name, value]) =>
    el("input", { class: "num param", attrs: { name, value: formatParam(value), title: name } }),
  );
  const update = el("button", { class: "btn small", text: t(L, "update"), on: { click: () => handlers.onUpdateParams(params) } });
  const reset = el("button", { class: "btn small ghost", text: t(L, "resetThresholds"), on: { click: () => handlers.onReset() } });
  update.disabled = !values;
  reset.disabled = !r;
  const evalLine = el("div", { class: "small thr-eval hidden" });
  const suggest = suggestionBox(L, handlers);
  const root = el("div", { class: `card threshold-card${values ? "" : " disabled"}` }, [
    el("div", { class: "panel-title", text: t(L, "thresholdPanel") }),
    el("div", { class: "muted small", text: values ? t(L, "thresholdTarget", { name: state.methodName ?? r?.method_id ?? "" }) : t(L, "thresholdDisabled") }),
    warning.root,
    anomaly.root,
    evalLine,
    suggest.root,
    el("div", { class: "params" }, [
      el("div", { class: "muted small", text: t(L, "hyperparams") }),
      ...params.map((input) => el("label", { class: "param-row small" }, [el("span", { text: input.name }), input])),
    ]),
    el("div", { class: "row" }, [update, reset]),
  ]);
  return {
    root,
    update(thr, counts, evaluation, suggestion) {
      warning.update(thr, counts.warning);
      anomaly.update(thr, counts.anomaly);
      evalLine.textContent = evaluation ?? "";
      evalLine.classList.toggle("hidden", !evaluation);
      suggest.update(thr, suggestion);
    },
  };
}
