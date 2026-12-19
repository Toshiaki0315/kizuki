import { localized, t, type MessageKey } from "../i18n";
import { effectiveThresholds, evaluateResult, isStale, scoreResult, type EvaluationSetting, type ThresholdOverrides } from "../lib/derive";
import { minMaxDownsample } from "../lib/downsample";
import { formatDelay, type DetectionScore } from "../lib/evaluation";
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
  /** Adds detection delay, false alarms, detected periods and F1 columns. */
  evaluation?: EvaluationSetting | null;
}

const EVAL_HEAD = ["colDelay", "colFalseAlarms", "colFalseAlarmEvents", "colDetectedEvents", "colF1", "colEventF1"] as const;

/** Headers that need a word of explanation (shown on hover). */
const HEAD_HINT: Partial<Record<MessageKey, MessageKey>> = { colFalseAlarmEvents: "colFalseAlarmEventsHint", colEventF1: "colEventF1Hint" };

type Better = "low" | "high";

/** Value used to find the best row of each evaluation column (null: not comparable). */
const EVAL_RANK: Array<[Better, (s: DetectionScore) => number | null]> = [
  ["low", (s) => s.meanDelay],
  ["low", (s) => s.falseAlarms],
  ["low", (s) => s.falseAlarmEvents],
  ["high", (s) => (s.events ? s.detectedEvents : null)],
  ["high", (s) => s.f1],
  ["high", (s) => s.eventF1],
];

const formatTimes = (n: number, locale: Locale) => (locale === "ja" ? `${n.toLocaleString("en-US")}回` : n.toLocaleString("en-US"));

export function formatPoints(n: number, locale: Locale): string {
  const v = n.toLocaleString("en-US");
  return locale === "ja" ? `${v}点` : `${v} pts`;
}

function evalCells(s: DetectionScore, setting: EvaluationSetting, locale: Locale): HTMLTableCellElement[] {
  const missed = s.events > 0 && s.detectedEvents === 0;
  const delay =
    s.meanDelay !== null ? formatDelay(s.meanDelay, s.delayStarts[0] ?? 0, setting.timestamps, locale) : missed ? t(locale, "missed") : "—";
  return [
    el("td", { class: missed ? "missed" : "", text: delay }),
    el("td", { text: formatPoints(s.falseAlarms, locale) }),
    el("td", { text: formatTimes(s.falseAlarmEvents, locale) }),
    el("td", { class: missed ? "missed" : "", text: s.events ? `${s.detectedEvents} / ${s.events}` : "—" }),
    el("td", { text: s.f1 === null ? "—" : s.f1.toFixed(2) }),
    el("td", { text: s.eventF1 === null ? "—" : s.eventF1.toFixed(2) }),
  ];
}

/** Bold the best value of each evaluation column (ties share it); needs at least two comparable rows. */
function markBest(scored: Array<[DetectionScore, HTMLTableCellElement[]]>): void {
  EVAL_RANK.forEach(([better, value], col) => {
    const values = scored.map(([s]) => value(s)).filter((v): v is number => v !== null);
    if (values.length < 2) return;
    const best = better === "low" ? Math.min(...values) : Math.max(...values);
    for (const [s, cells] of scored) if (value(s) === best) cells[col].classList.add("best");
  });
}

function headCell(key: MessageKey, locale: Locale): HTMLTableCellElement {
  const hint = HEAD_HINT[key];
  return el("th", { text: t(locale, key), attrs: hint ? { title: t(locale, hint) } : {} });
}

export function buildMatrixTable(input: MatrixInput): HTMLTableElement {
  const { results, metas, overrides, trainRatio, trainStartRatio = 0, active, locale, onSelect, evaluation } = input;
  const head = [
    "colMethod", "colStatus", "colSeries", ...(evaluation ? EVAL_HEAD : []),
    "colWarning", "colAnomaly", "colFit", "colScore", "colThresholds", "colTrainP99", "colAllMax",
  ] as const;
  const scored: Array<[DetectionScore, HTMLTableCellElement[]]> = [];
  const rows = results.map((r) => {
    const name = el("td", { text: methodName(r, metas, locale) });
    if (r.status === "error") {
      const colspan = String(head.length - 1);
      return el("tr", {}, [name, el("td", { class: "error-cell", text: `${t(locale, "statusError")}: ${r.error}`, attrs: { colspan } })]);
    }
    let evalTds: HTMLTableCellElement[] = [];
    if (evaluation) {
      const score = scoreResult(r, overrides, evaluation);
      evalTds = evalCells(score, evaluation, locale);
      scored.push([score, evalTds]);
    }
    const { counts } = evaluateResult(r, overrides);
    const status = isStale(r, trainRatio, trainStartRatio) ? t(locale, "statusStale") : t(locale, "statusOk");
    const auto = r.auto_thresholds;
    return el("tr", { class: r.method_id === active ? "active" : "", on: { click: () => onSelect(r.method_id) } }, [
      name,
      el("td", { text: status }),
      el("td", {}, [sparkline(r, overrides)]),
      ...evalTds,
      el("td", { text: formatCount(counts.warning, locale) }),
      el("td", { text: formatCount(counts.anomaly, locale) }),
      el("td", { text: formatMs(r.metrics.fit_ms) }),
      el("td", { text: formatMs(r.metrics.score_ms) }),
      el("td", { text: `${formatNumber(auto.warning_threshold)} / ${formatNumber(auto.anomaly_threshold)}` }),
      el("td", { text: formatNumber(r.score_stats.train.p99) }),
      el("td", { text: formatNumber(r.score_stats.all.max) }),
    ]);
  });
  markBest(scored);
  return el("table", { class: "data-table matrix" }, [
    el("thead", {}, [el("tr", {}, head.map((k) => headCell(k, locale)))]),
    el("tbody", {}, rows),
  ]);
}
