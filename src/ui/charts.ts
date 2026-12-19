import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";

import { indexAxis, markerSeries } from "../lib/chartData";
import { formatNumber } from "../lib/format";
import type { Segment } from "../lib/segments";
import type { Label, Series, Thresholds } from "../types";

export const COLORS = {
  signal: ["#4ea1ff", "#a78bfa", "#2dd4bf", "#f472b6"],
  score: "#4ea1ff",
  train: "rgba(63, 185, 80, 0.16)",
  trainEdge: "#3fb950",
  warning: "#f0a33a",
  anomaly: "#ef4444",
  warningBand: "rgba(240, 163, 58, 0.16)",
  anomalyBand: "rgba(239, 68, 68, 0.16)",
  axis: "#9aa0a6",
  grid: "#2f3237",
};

const AXIS = { stroke: COLORS.axis, grid: { stroke: COLORS.grid, width: 1 }, ticks: { stroke: COLORS.grid, width: 1 } };

/** Shared, mutable overlay state read by the draw hooks; call chart.redraw() after changing it. */
export interface Overlay {
  trainStart: number;
  trainEnd: number;
  trainLabel: string;
  segments: Segment[];
}

function drawTrainBand(u: uPlot, overlay: Overlay, withLabel: boolean): void {
  const { ctx, bbox } = u;
  const x0 = u.valToPos(overlay.trainStart, "x", true);
  const x1 = u.valToPos(overlay.trainEnd, "x", true);
  ctx.save();
  ctx.fillStyle = COLORS.train;
  ctx.fillRect(x0, bbox.top, x1 - x0, bbox.height);
  ctx.strokeStyle = COLORS.trainEdge;
  ctx.lineWidth = 2 * devicePixelRatio;
  for (const x of [x0, x1]) {
    ctx.beginPath();
    ctx.moveTo(x, bbox.top);
    ctx.lineTo(x, bbox.top + bbox.height);
    ctx.stroke();
  }
  if (withLabel) {
    ctx.fillStyle = COLORS.trainEdge;
    ctx.font = `${12 * devicePixelRatio}px -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(overlay.trainLabel, (x0 + x1) / 2, bbox.top + 16 * devicePixelRatio);
  }
  ctx.restore();
}

function drawSegments(u: uPlot, segments: Segment[]): void {
  const { ctx, bbox } = u;
  ctx.save();
  for (const s of segments) {
    const x0 = u.valToPos(s.start - 0.5, "x", true);
    const x1 = u.valToPos(s.end + 0.5, "x", true);
    ctx.fillStyle = s.label === "anomaly" ? COLORS.anomalyBand : COLORS.warningBand;
    ctx.fillRect(x0, bbox.top, Math.max(x1 - x0, devicePixelRatio), bbox.height);
  }
  ctx.restore();
}

function observeWidth(container: HTMLElement, chart: uPlot, height: number): ResizeObserver {
  const ro = new ResizeObserver(() => chart.setSize({ width: Math.max(container.clientWidth, 200), height }));
  ro.observe(container);
  return ro;
}

export interface SignalChart {
  setLabels(labels: Label[] | null): void;
  redraw(): void;
  destroy(): void;
}

export interface SignalLabels {
  time: string;
  warning: string;
  anomaly: string;
}

export function createSignalChart(
  container: HTMLElement,
  series: Series,
  overlay: Overlay,
  labels: SignalLabels,
  height = 230,
): SignalChart {
  const x = indexAxis(series.n_samples);
  const first = series.values[0];
  const ts = series.timestamps;
  const build = (labels: Label[] | null): uPlot.AlignedData => [
    x,
    ...series.values,
    markerSeries(first, labels, "warning"),
    markerSeries(first, labels, "anomaly"),
  ] as uPlot.AlignedData;

  const marker = (label: string, color: string): uPlot.Series => ({
    label,
    stroke: color,
    fill: color,
    paths: () => null,
    points: { show: true, size: 4, stroke: color, fill: color },
  });

  const opts: uPlot.Options = {
    width: Math.max(container.clientWidth, 200),
    height,
    scales: { x: { time: false } },
    axes: [{ ...AXIS }, { ...AXIS, size: 60 }],
    cursor: { drag: { x: true, y: false } },
    series: [
      { label: labels.time, value: (_u, v) => (v == null ? "" : (ts?.[v] ?? String(v))) },
      ...series.feature_columns.map((c, i) => ({ label: c, stroke: COLORS.signal[i % COLORS.signal.length], width: 1 })),
      marker(labels.warning, COLORS.warning),
      marker(labels.anomaly, COLORS.anomaly),
    ],
    hooks: {
      drawClear: [(u) => drawSegments(u, overlay.segments)],
      draw: [(u) => drawTrainBand(u, overlay, true)],
    },
  };
  const chart = new uPlot(opts, build(null), container);
  const ro = observeWidth(container, chart, height);
  return {
    setLabels: (labels) => chart.setData(build(labels), false),
    redraw: () => chart.redraw(false, false),
    destroy: () => {
      ro.disconnect();
      chart.destroy();
    },
  };
}

export interface ScoreChart {
  redraw(): void;
  destroy(): void;
}

export interface ScoreOverlay extends Overlay {
  thresholds: Thresholds;
  warningLabel: (v: string) => string;
  anomalyLabel: (v: string) => string;
}

/** Dashed threshold line; the label goes above or below it so the two labels never overlap. */
function drawThreshold(u: uPlot, value: number, color: string, text: string, place: "above" | "below"): void {
  const { ctx, bbox } = u;
  const y = u.valToPos(value, "y", true);
  if (y < bbox.top || y > bbox.top + bbox.height) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5 * devicePixelRatio;
  ctx.setLineDash([6 * devicePixelRatio, 4 * devicePixelRatio]);
  ctx.beginPath();
  ctx.moveTo(bbox.left, y);
  ctx.lineTo(bbox.left + bbox.width, y);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.font = `${12 * devicePixelRatio}px -apple-system, sans-serif`;
  // uPlot leaves textAlign "right" after drawing the y axis; reset it so the label starts inside the plot.
  ctx.textAlign = "left";
  ctx.textBaseline = place === "above" ? "bottom" : "top";
  const offset = (place === "above" ? -4 : 4) * devicePixelRatio;
  const x = bbox.left + 8 * devicePixelRatio;
  const ty = y + offset;
  // Dark backing box keeps the label readable where it crosses the score line.
  const pad = 3 * devicePixelRatio;
  const h = 15 * devicePixelRatio;
  const w = ctx.measureText(text).width;
  ctx.fillStyle = "rgba(27, 28, 31, 0.85)";
  ctx.fillRect(x - pad, place === "above" ? ty - h - pad / 2 : ty - pad / 2, w + 2 * pad, h + pad);
  ctx.fillStyle = color;
  ctx.fillText(text, x, ty);
  ctx.restore();
}

export function createScoreChart(
  container: HTMLElement,
  scores: Array<number | null>,
  timestamps: string[] | null,
  overlay: ScoreOverlay,
  height = 200,
): ScoreChart {
  const finite = scores.filter((s): s is number => s !== null);
  const opts: uPlot.Options = {
    width: Math.max(container.clientWidth, 200),
    height,
    scales: {
      x: { time: false },
      y: {
        // Keep both threshold lines visible even when they lie outside the score range.
        range: (_u, min, max) => {
          const lo = Math.min(min, overlay.thresholds.warning_threshold);
          const hi = Math.max(max, overlay.thresholds.anomaly_threshold);
          const pad = (hi - lo || 1) * 0.08;
          return [lo - pad, hi + pad];
        },
      },
    },
    axes: [{ ...AXIS }, { ...AXIS, size: 60 }],
    cursor: { drag: { x: true, y: false } },
    legend: { show: false },
    series: [
      { value: (_u, v) => (v == null ? "" : (timestamps?.[v] ?? String(v))) },
      { label: "score", stroke: COLORS.score, width: 1 },
    ],
    hooks: {
      draw: [
        (u) => {
          drawTrainBand(u, overlay, false);
          const { warning_threshold: w, anomaly_threshold: a } = overlay.thresholds;
          drawThreshold(u, a, COLORS.anomaly, overlay.anomalyLabel(formatNumber(a)), "above");
          drawThreshold(u, w, COLORS.warning, overlay.warningLabel(formatNumber(w)), "below");
        },
      ],
    },
  };
  const data = [indexAxis(scores.length), scores] as uPlot.AlignedData;
  const chart = new uPlot(opts, data, container);
  if (finite.length === 0) chart.redraw();
  const ro = observeWidth(container, chart, height);
  return {
    // Threshold changes move the y-range too, so recompute scales instead of a plain repaint.
    redraw: () => chart.setData(data, true),
    destroy: () => {
      ro.disconnect();
      chart.destroy();
    },
  };
}
