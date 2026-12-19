import { localized, t } from "../i18n";
import { effectiveThresholds, evaluateResult, isStale, type ThresholdOverrides } from "../lib/derive";
import { minMaxDownsample } from "../lib/downsample";
import { formatCount, formatMs, formatNumber } from "../lib/format";
import type { Locale, MethodMetadata, MethodResult, MethodResultOk } from "../types";
import { COLORS } from "./charts";
import { el } from "./dom";

function methodName(r: MethodResult, metas: Record<string, MethodMetadata>, locale: Locale): string {
  return localized(metas[r.method_id]?.name ?? r.name, locale);
}

const SPARK_W = 180;
const SPARK_H = 36;

function sparkline(r: MethodResultOk, overrides: ThresholdOverrides): HTMLCanvasElement {
  const canvas = el("canvas", { class: "sparkline" });
  const dpr = globalThis.devicePixelRatio || 1;
  canvas.width = SPARK_W * dpr;
  canvas.height = SPARK_H * dpr;
  canvas.style.width = `${SPARK_W}px`;
  canvas.style.height = `${SPARK_H}px`;
  const ctx = canvas.getContext?.("2d");
  if (!ctx) return canvas;
  const { x, y } = minMaxDownsample(r.scores, SPARK_W);
  const thr = effectiveThresholds(r, overrides);
  const lo = Math.min(r.score_stats.all.min, thr.warning_threshold);
  const hi = Math.max(r.score_stats.all.max, thr.anomaly_threshold);
  const sx = (i: number) => (i / Math.max(r.scores.length - 1, 1)) * canvas.width;
  const sy = (v: number) => canvas.height - ((v - lo) / (hi - lo || 1)) * (canvas.height - 2 * dpr) - dpr;
  ctx.fillStyle = COLORS.train;
  const x0 = sx(r.train_start_index ?? 0);
  ctx.fillRect(x0, 0, sx(r.train_end_index) - x0, canvas.height);
  ctx.strokeStyle = COLORS.anomaly;
  ctx.setLineDash([3 * dpr, 2 * dpr]);
  ctx.beginPath();
  ctx.moveTo(0, sy(thr.anomaly_threshold));
  ctx.lineTo(canvas.width, sy(thr.anomaly_threshold));
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = COLORS.score;
  ctx.lineWidth = dpr;
  ctx.beginPath();
  x.forEach((xi, k) => (k === 0 ? ctx.moveTo(sx(xi), sy(y[k])) : ctx.lineTo(sx(xi), sy(y[k]))));
  ctx.stroke();
  return canvas;
}

export interface MatrixInput {
  results: MethodResult[];
  metas: Record<string, MethodMetadata>;
  overrides: ThresholdOverrides;
  trainRatio: number;
  trainStartRatio?: number;
  active: string | null;
  locale: Locale;
  onSelect(id: string): void;
}

export function buildMatrixTable(input: MatrixInput): HTMLTableElement {
  const { results, metas, overrides, trainRatio, trainStartRatio = 0, active, locale, onSelect } = input;
  const head = [
    "colMethod", "colStatus", "colSeries", "colWarning", "colAnomaly", "colFit", "colScore", "colThresholds", "colTrainP99", "colAllMax",
  ] as const;
  const rows = results.map((r) => {
    const name = el("td", { text: methodName(r, metas, locale) });
    if (r.status === "error") {
      return el("tr", {}, [name, el("td", { class: "error-cell", text: `${t(locale, "statusError")}: ${r.error}`, attrs: { colspan: "9" } })]);
    }
    const { counts } = evaluateResult(r, overrides);
    const status = isStale(r, trainRatio, trainStartRatio) ? t(locale, "statusStale") : t(locale, "statusOk");
    const auto = r.auto_thresholds;
    return el("tr", { class: r.method_id === active ? "active" : "", on: { click: () => onSelect(r.method_id) } }, [
      name,
      el("td", { text: status }),
      el("td", {}, [sparkline(r, overrides)]),
      el("td", { text: formatCount(counts.warning, locale) }),
      el("td", { text: formatCount(counts.anomaly, locale) }),
      el("td", { text: formatMs(r.metrics.fit_ms) }),
      el("td", { text: formatMs(r.metrics.score_ms) }),
      el("td", { text: `${formatNumber(auto.warning_threshold)} / ${formatNumber(auto.anomaly_threshold)}` }),
      el("td", { text: formatNumber(r.score_stats.train.p99) }),
      el("td", { text: formatNumber(r.score_stats.all.max) }),
    ]);
  });
  return el("table", { class: "data-table matrix" }, [
    el("thead", {}, [el("tr", {}, head.map((k) => el("th", { text: t(locale, k) })))]),
    el("tbody", {}, rows),
  ]);
}
