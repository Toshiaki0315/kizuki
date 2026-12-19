import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";

import { fixedYRange, indexAxis, markerSeries } from "../lib/chartData";
import { drawIndices } from "../lib/downsample";
import type { Span } from "../lib/evaluation";
import { formatNumber } from "../lib/format";
import type { Segment } from "../lib/segments";
import { normalizeView, panView, type ViewRange } from "../lib/viewRange";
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
  truth: "#c084fc",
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
  /** Ground-truth anomalous periods (evaluation); empty when none is set. */
  truth: Span[];
  truthLabel: string;
}

/** Ground truth: a strip along the top of each anomalous period and a dashed line where it starts. */
function drawTruth(u: uPlot, overlay: Overlay, withLabel: boolean): void {
  if (overlay.truth.length === 0) return;
  const { ctx, bbox } = u;
  const dpr = devicePixelRatio;
  const right = bbox.left + bbox.width;
  ctx.save();
  ctx.fillStyle = COLORS.truth;
  ctx.strokeStyle = COLORS.truth;
  ctx.lineWidth = 1.5 * dpr;
  for (const span of overlay.truth) {
    const x0 = u.valToPos(span.start - 0.5, "x", true);
    const x1 = u.valToPos(span.end - 0.5, "x", true);
    if (x1 < bbox.left || x0 > right) continue;
    const a = Math.max(x0, bbox.left);
    ctx.globalAlpha = 0.85;
    ctx.fillRect(a, bbox.top, Math.max(Math.min(x1, right) - a, dpr), 4 * dpr);
    ctx.globalAlpha = 1;
    if (x0 >= bbox.left) {
      ctx.setLineDash([5 * dpr, 4 * dpr]);
      ctx.beginPath();
      ctx.moveTo(x0, bbox.top);
      ctx.lineTo(x0, bbox.top + bbox.height);
      ctx.stroke();
    }
  }
  const x = u.valToPos(overlay.truth[0].start - 0.5, "x", true);
  if (withLabel && x >= bbox.left && x <= right) {
    ctx.setLineDash([]);
    ctx.font = `${12 * dpr}px -apple-system, sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(overlay.truthLabel, x + 6 * dpr, bbox.top + 8 * dpr);
  }
  ctx.restore();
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
    // Centred on the band, but never over the axes: a narrow band at an edge would push it out.
    const half = ctx.measureText(overlay.trainLabel).width / 2 + 4 * devicePixelRatio;
    const centre = Math.min(Math.max((x0 + x1) / 2, bbox.left + half), bbox.left + bbox.width - half);
    ctx.fillText(overlay.trainLabel, centre, bbox.top + 16 * devicePixelRatio);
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

/** The x range shared by both charts: read the current one and report changes made in a chart. */
export interface ViewSync {
  get(): ViewRange | null;
  set(view: ViewRange | null): void;
}

/**
 * Keeps a chart's x scale in step with the shared view.
 * Zooming is left to the toolbar buttons; while zoomed in, dragging the plot moves the view.
 * `apply` moves this chart to the shared view without reporting it back.
 */
export function linkView(n: number, sync: ViewSync) {
  let applying = false;
  let chart: uPlot | null = null;
  /** Run a chart update whose scale changes must not be reported as the user's. */
  const quietly = (update: () => void) => {
    applying = true;
    try {
      update();
    } finally {
      applying = false;
    }
  };
  const apply = (view: ViewRange | null) => {
    if (!chart) return;
    chart.over.style.cursor = view ? "grab" : "";
    quietly(() => chart?.setScale("x", view ?? { min: 0, max: Math.max(n - 1, 1) }));
  };
  const onScale = (u: uPlot, key: string) => {
    if (key !== "x" || applying || !chart) return;
    sync.set(normalizeView({ min: u.scales.x.min ?? 0, max: u.scales.x.max ?? n - 1 }, n));
  };
  const onMouseDown = (e: MouseEvent) => {
    const from = sync.get();
    if (!chart || !from || e.button !== 0) return;
    e.preventDefault();
    const over = chart.over;
    const startX = e.clientX;
    over.style.cursor = "grabbing";
    const move = (ev: MouseEvent) => sync.set(panView(from, n, (startX - ev.clientX) / Math.max(over.clientWidth, 1)));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      over.style.cursor = sync.get() ? "grab" : "";
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  return {
    hook: onScale,
    attach(u: uPlot) {
      chart = u;
      u.over.addEventListener("mousedown", onMouseDown);
      apply(sync.get());
    },
    apply,
    quietly,
  };
}

/**
 * Above this many samples the charts draw only what the view needs: about one bucket per pixel
 * of the visible range, keeping each bucket's extremes and flagged points (see drawIndices).
 * Shorter series are drawn in full, as before.
 */
export const FULL_DETAIL_POINTS = 50_000;

/** Samples to draw for `view`, or null when the whole series is drawn in full. */
function thinnedIndices(
  n: number,
  series: ReadonlyArray<ReadonlyArray<number | null>>,
  view: ViewRange | null,
  container: HTMLElement,
  flagged: ReadonlyArray<(i: number) => boolean> = [],
): number[] | null {
  if (n <= FULL_DETAIL_POINTS) return null;
  const [from, to] = view ? [view.min, view.max] : [0, n - 1];
  return drawIndices(series, from, to, Math.max(container.clientWidth, 200), flagged);
}

const pick = <T>(values: ReadonlyArray<T>, idx: ReadonlyArray<number>): T[] => idx.map((i) => values[i]);

/** uPlot cursor options: no drag-to-zoom and no double-click reset (the toolbar does both). */
const CURSOR: uPlot.Cursor = {
  drag: { x: false, y: false, setScale: false },
  bind: { dblclick: () => null },
};

function observeWidth(container: HTMLElement, chart: uPlot, height: number): ResizeObserver {
  const ro = new ResizeObserver(() => chart.setSize({ width: Math.max(container.clientWidth, 200), height }));
  ro.observe(container);
  return ro;
}

export interface SignalChart {
  setLabels(labels: Label[] | null): void;
  setView(view: ViewRange | null): void;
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
  sync: ViewSync,
  height = 230,
): SignalChart {
  const n = series.n_samples;
  const link = linkView(n, sync);
  const first = series.values[0];
  const ts = series.timestamps;
  let marks: Label[] | null = null;
  let view = sync.get();
  const build = (): uPlot.AlignedData => {
    const labels = marks;
    const flagged = labels ? [(i: number) => labels[i] === "warning", (i: number) => labels[i] === "anomaly"] : [];
    const idx = thinnedIndices(n, series.values, view, container, flagged);
    if (!idx) {
      return [indexAxis(n), ...series.values, markerSeries(first, labels, "warning"), markerSeries(first, labels, "anomaly")] as uPlot.AlignedData;
    }
    const firstPicked = pick(first, idx);
    const labelsPicked = labels ? pick(labels, idx) : null;
    return [
      idx,
      ...series.values.map((v) => pick(v, idx)),
      markerSeries(firstPicked, labelsPicked, "warning"),
      markerSeries(firstPicked, labelsPicked, "anomaly"),
    ] as uPlot.AlignedData;
  };

  const marker = (label: string, color: string): uPlot.Series => ({
    label,
    stroke: color,
    fill: color,
    paths: () => null,
    points: { show: true, size: 4, stroke: color, fill: color },
  });

  // Fixed over the whole series: zooming and moving change only the x axis.
  const yRange = fixedYRange(series.values, [], 0.05);
  const opts: uPlot.Options = {
    width: Math.max(container.clientWidth, 200),
    height,
    scales: { x: { time: false }, y: { range: () => yRange } },
    axes: [{ ...AXIS }, { ...AXIS, size: 60 }],
    cursor: CURSOR,
    series: [
      { label: labels.time, value: (_u, v) => (v == null ? "" : (ts?.[v] ?? String(v))) },
      ...series.feature_columns.map((c, i) => ({ label: c, stroke: COLORS.signal[i % COLORS.signal.length], width: 1 })),
      marker(labels.warning, COLORS.warning),
      marker(labels.anomaly, COLORS.anomaly),
    ],
    hooks: {
      drawClear: [(u) => drawSegments(u, overlay.segments)],
      draw: [(u) => drawTrainBand(u, overlay, true), (u) => drawTruth(u, overlay, true)],
      setScale: [link.hook],
    },
  };
  const chart = new uPlot(opts, build(), container);
  link.attach(chart);
  const ro = observeWidth(container, chart, height);
  return {
    setLabels: (labels) => {
      marks = labels;
      chart.setData(build(), false);
    },
    setView: (next) => {
      view = next;
      if (n > FULL_DETAIL_POINTS) chart.setData(build(), false);
      link.apply(next);
    },
    redraw: () => chart.redraw(false, false),
    destroy: () => {
      ro.disconnect();
      chart.destroy();
    },
  };
}

export interface ScoreChart {
  redraw(): void;
  /** Repaint the overlays only (cheaper than `redraw`, which also recomputes the y range). */
  repaint(): void;
  setView(view: ViewRange | null): void;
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
  sync: ViewSync,
  height = 200,
): ScoreChart {
  const n = scores.length;
  const link = linkView(n, sync);
  const finite = scores.filter((s): s is number => s !== null);
  let view = sync.get();
  const build = (): uPlot.AlignedData => {
    const idx = thinnedIndices(n, [scores], view, container);
    return (idx ? [idx, pick(scores, idx)] : [indexAxis(n), scores]) as uPlot.AlignedData;
  };
  const scoreSpan = fixedYRange([scores], [], 0);
  const opts: uPlot.Options = {
    width: Math.max(container.clientWidth, 200),
    height,
    scales: {
      x: { time: false },
      y: {
        // Covers all scores (not just the visible part, so zooming and moving keep the y axis)
        // and both threshold lines, even when they lie outside the score range.
        range: () => {
          const { warning_threshold: w, anomaly_threshold: a } = overlay.thresholds;
          return fixedYRange([scoreSpan], [w, a], 0.08);
        },
      },
    },
    axes: [{ ...AXIS }, { ...AXIS, size: 60 }],
    cursor: CURSOR,
    legend: { show: false },
    series: [
      { value: (_u, v) => (v == null ? "" : (timestamps?.[v] ?? String(v))) },
      { label: "score", stroke: COLORS.score, width: 1 },
    ],
    hooks: {
      draw: [
        (u) => {
          drawTrainBand(u, overlay, false);
          drawTruth(u, overlay, false);
          const { warning_threshold: w, anomaly_threshold: a } = overlay.thresholds;
          drawThreshold(u, a, COLORS.anomaly, overlay.anomalyLabel(formatNumber(a)), "above");
          drawThreshold(u, w, COLORS.warning, overlay.warningLabel(formatNumber(w)), "below");
        },
      ],
      setScale: [link.hook],
    },
  };
  const chart = new uPlot(opts, build(), container);
  link.attach(chart);
  if (finite.length === 0) chart.redraw();
  const ro = observeWidth(container, chart, height);
  return {
    // Threshold changes move the y-range too, so recompute scales (which resets x) and restore the view.
    redraw: () => {
      view = sync.get();
      link.quietly(() => chart.setData(build(), true));
      link.apply(view);
    },
    repaint: () => chart.redraw(false, false),
    setView: (next) => {
      view = next;
      if (n > FULL_DETAIL_POINTS) chart.setData(build(), false);
      link.apply(next);
    },
    destroy: () => {
      ro.disconnect();
      chart.destroy();
    },
  };
}
