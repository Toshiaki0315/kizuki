// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// uPlot draws on a canvas, which the test DOM lacks: replace it with a stand-in that keeps the
// options and data it was given, maps values to pixels linearly and records every canvas call.
const fake = vi.hoisted(() => {
  type Call = { name: string; args: unknown[] };
  type Hook = (u: FakePlot, key?: string) => void;
  type Opts = {
    scales: { y: { range: (u: unknown, min: number, max: number) => [number, number] } };
    series: Array<{ label?: string; value?: (u: unknown, v: number | null) => string }>;
    hooks: { draw?: Hook[]; drawClear?: Hook[]; setScale?: Hook[] };
  };

  function recordingContext() {
    const calls: Call[] = [];
    const state: Record<string, unknown> = {};
    return new Proxy(state, {
      get(target, key: string) {
        if (key === "calls") return calls;
        if (key === "measureText") return (text: string) => ({ width: text.length * 6 });
        if (key in target) return target[key];
        return (...args: unknown[]) => calls.push({ name: key, args });
      },
      set(target, key: string, value) {
        target[key] = value;
        calls.push({ name: `=${key}`, args: [value] });
        return true;
      },
    }) as unknown as { calls: Call[] } & Record<string, unknown>;
  }

  class FakePlot {
    static instances: FakePlot[] = [];
    ctx = recordingContext();
    bbox = { left: 0, top: 0, width: 1000, height: 100 };
    over = document.createElement("div");
    scales = { x: { min: 0, max: 0 } as { min?: number; max?: number } };
    sizes: Array<{ width: number; height: number }> = [];
    redraws = 0;
    resets: boolean[] = [];
    destroyed = false;
    constructor(
      public opts: Opts,
      public data: unknown[],
      public container: HTMLElement,
    ) {
      FakePlot.instances.push(this);
    }
    yRange(): [number, number] {
      return this.opts.scales.y.range(this, 0, 0);
    }
    valToPos(v: number, axis: "x" | "y") {
      if (axis === "x") {
        const { min = 0, max = 1 } = this.scales.x;
        return this.bbox.left + ((v - min) / (max - min)) * this.bbox.width;
      }
      const [lo, hi] = this.yRange();
      return this.bbox.top + this.bbox.height - ((v - lo) / (hi - lo)) * this.bbox.height;
    }
    setScale(key: string, s: { min: number; max: number }) {
      this.scales.x = { ...s };
      for (const hook of this.opts.hooks.setScale ?? []) hook(this, key);
    }
    setData(data: unknown[], reset = true) {
      this.data = data;
      this.resets.push(reset);
    }
    redraw() {
      this.redraws++;
    }
    setSize(size: { width: number; height: number }) {
      this.sizes.push(size);
    }
    destroy() {
      this.destroyed = true;
    }
    /** Run the draw hooks the way uPlot does after painting the series. */
    paint() {
      this.ctx.calls.length = 0;
      for (const hook of this.opts.hooks.drawClear ?? []) hook(this);
      for (const hook of this.opts.hooks.draw ?? []) hook(this);
      return this.ctx.calls;
    }
  }
  return { FakePlot };
});

vi.mock("uplot", () => ({ default: fake.FakePlot }));

import { COLORS, FULL_DETAIL_POINTS, createScoreChart, createSignalChart, type Overlay, type ScoreOverlay, type ViewSync } from "../ui/charts";
import type { Series } from "../types";
import type { ViewRange } from "../lib/viewRange";

const { FakePlot } = fake;
type Call = { name: string; args: unknown[] };

const observers: Array<{ callback: () => void; disconnected: boolean }> = [];
class FakeResizeObserver {
  entry: { callback: () => void; disconnected: boolean };
  constructor(callback: () => void) {
    this.entry = { callback, disconnected: false };
    observers.push(this.entry);
  }
  observe() {}
  disconnect() {
    this.entry.disconnected = true;
  }
}

function makeSync(initial: ViewRange | null = null) {
  let view = initial;
  const set = vi.fn((v: ViewRange | null) => {
    view = v;
  });
  const sync: ViewSync = { get: () => view, set };
  return { sync, set };
}

function overlay(extra: Partial<Overlay> = {}): Overlay {
  return { trainStart: 0, trainEnd: 30, trainLabel: "正常学習範囲", segments: [], truth: [], truthLabel: "異常開始 (正解)", ...extra };
}

const series: Series = {
  n_samples: 101,
  feature_columns: ["a", "b"],
  timestamps: Array.from({ length: 101 }, (_, i) => `t${i}`),
  values: [Array.from({ length: 101 }, (_, i) => i), Array.from({ length: 101 }, () => 5)],
};
const labels = { time: "時刻", warning: "予兆", anomaly: "異常" };

const named = (calls: Call[], name: string) => calls.filter((c) => c.name === name);
const texts = (calls: Call[]) => named(calls, "fillText").map((c) => c.args[0]);

let container: HTMLElement;
beforeEach(() => {
  FakePlot.instances.length = 0;
  observers.length = 0;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: 640, configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

function signalChart(o = overlay(), sync = makeSync().sync) {
  const chart = createSignalChart(container, series, o, labels, sync);
  return { chart, plot: FakePlot.instances[0] };
}

describe("linked view", () => {
  it("shows the whole series at first without reporting it as the user's change", () => {
    const { sync, set } = makeSync();
    const { plot } = signalChart(overlay(), sync);
    expect(plot.scales.x).toEqual({ min: 0, max: 100 });
    expect(plot.over.style.cursor).toBe("");
    expect(set).not.toHaveBeenCalled();
  });

  it("opens at the shared view when the charts are already zoomed in", () => {
    const { plot } = signalChart(overlay(), makeSync({ min: 20, max: 40 }).sync);
    expect(plot.scales.x).toEqual({ min: 20, max: 40 });
    expect(plot.over.style.cursor).toBe("grab");
  });

  it("reports x scale changes made inside the chart, clamped to the data", () => {
    const { sync, set } = makeSync();
    const { plot } = signalChart(overlay(), sync);
    plot.setScale("x", { min: -5, max: 50 });
    expect(set).toHaveBeenLastCalledWith({ min: 0, max: 50 });
    plot.setScale("y", { min: 0, max: 1 });
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("follows the other chart through setView without echoing it back", () => {
    const { sync, set } = makeSync();
    const { chart, plot } = signalChart(overlay(), sync);
    chart.setView({ min: 10, max: 30 });
    expect(plot.scales.x).toEqual({ min: 10, max: 30 });
    chart.setView(null);
    expect(plot.scales.x).toEqual({ min: 0, max: 100 });
    expect(set).not.toHaveBeenCalled();
  });

  it("moves the zoomed view while the plot is dragged, then stops at mouseup", () => {
    const { sync, set } = makeSync({ min: 20, max: 40 });
    const { plot } = signalChart(overlay(), sync);
    Object.defineProperty(plot.over, "clientWidth", { value: 200 });
    plot.over.dispatchEvent(new MouseEvent("mousedown", { button: 0, clientX: 500 }));
    expect(plot.over.style.cursor).toBe("grabbing");
    // Dragging left by half the plot width moves the view right by half its width.
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 400 }));
    expect(set).toHaveBeenLastCalledWith({ min: 30, max: 50 });
    window.dispatchEvent(new MouseEvent("mouseup"));
    expect(plot.over.style.cursor).toBe("grab");
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 0 }));
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("does not drag when the whole series is shown or with another mouse button", () => {
    const whole = makeSync();
    signalChart(overlay(), whole.sync).plot.over.dispatchEvent(new MouseEvent("mousedown", { button: 0, clientX: 5 }));
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 0 }));
    expect(whole.set).not.toHaveBeenCalled();

    FakePlot.instances.length = 0;
    const zoomed = makeSync({ min: 20, max: 40 });
    const { plot } = signalChart(overlay(), zoomed.sync);
    plot.over.dispatchEvent(new MouseEvent("mousedown", { button: 2, clientX: 5 }));
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 0 }));
    expect(zoomed.set).not.toHaveBeenCalled();
    window.dispatchEvent(new MouseEvent("mouseup"));
  });
});

describe("createSignalChart", () => {
  it("plots every feature plus empty warning and anomaly markers", () => {
    const { plot } = signalChart();
    expect(plot.data).toHaveLength(5);
    expect(plot.data[3]).toEqual(Array(101).fill(null));
    expect(plot.opts.series.map((s) => s.label)).toEqual(["時刻", "a", "b", "予兆", "異常"]);
  });

  it("marks labelled points on the first feature", () => {
    const { chart, plot } = signalChart();
    const marks = Array<"normal" | "warning" | "anomaly">(101).fill("normal");
    marks[3] = "warning";
    marks[4] = "anomaly";
    chart.setLabels(marks);
    expect((plot.data[3] as unknown[])[3]).toBe(3);
    expect((plot.data[4] as unknown[])[4]).toBe(4);
    expect(plot.resets.at(-1)).toBe(false);
  });

  it("shows the timestamp of the point under the cursor", () => {
    const value = signalChart().plot.opts.series[0].value!;
    expect(value(null, 7)).toBe("t7");
    expect(value(null, null)).toBe("");
  });

  it("keeps the y range fixed over the whole series", () => {
    const [lo, hi] = signalChart().plot.yRange();
    expect(lo).toBeCloseTo(-5);
    expect(hi).toBeCloseTo(105);
  });

  it("draws the training range as a labelled band between two edges", () => {
    const calls = signalChart().plot.paint();
    // x scale 0..100 over 1000px: points 0..30 map to 0..300px.
    expect(named(calls, "fillRect")[0].args).toEqual([0, 0, 300, 100]);
    expect(named(calls, "moveTo").map((c) => c.args[0])).toEqual([0, 300]);
    expect(texts(calls)).toEqual(["正常学習範囲"]);
  });

  it("keeps the training label inside the plot when the band is narrow or at an edge", () => {
    const label = "正常学習範囲: 0〜3,100点 (31%・自動推定)";
    const half = (label.length * 6) / 2 + 4; // the test context measures 6px a character
    const at = (trainStart: number, trainEnd: number) => {
      FakePlot.instances.length = 0;
      createSignalChart(container, series, overlay({ trainStart, trainEnd, trainLabel: label }), labels, makeSync().sync);
      return named(FakePlot.instances[0].paint(), "fillText")[0].args[1] as number;
    };
    // Centred on the band while it fits...
    expect(at(30, 60)).toBe(450);
    // ...moved right so it does not run over the y axis at the left...
    expect(at(0, 2)).toBe(half);
    // ...and left at the right edge of the plot.
    expect(at(98, 100)).toBe(1000 - half);
  });

  it("colours warning and anomaly periods behind the data", () => {
    const o = overlay({
      segments: [
        { start: 10, end: 12, label: "warning" },
        { start: 50, end: 50, label: "anomaly" },
      ],
    });
    const calls = signalChart(o).plot.paint();
    const fills = named(calls, "=fillStyle").map((c) => c.args[0]);
    expect(fills.slice(0, 2)).toEqual([COLORS.warningBand, COLORS.anomalyBand]);
    expect(named(calls, "fillRect")[0].args).toEqual([95, 0, 30, 100]);
  });

  it("marks where the anomaly starts with a strip, a dashed line and a label", () => {
    const calls = signalChart(overlay({ truth: [{ start: 60, end: 101 }] })).plot.paint();
    const strip = named(calls, "fillRect").at(-1)!.args;
    expect(strip[0]).toBeCloseTo(595);
    expect(strip[3]).toBe(4);
    expect(named(calls, "setLineDash")[0].args).toEqual([[5, 4]]);
    expect(texts(calls)).toContain("異常開始 (正解)");
  });

  it("draws nothing for the ground truth when none is set or it is out of view", () => {
    const none = signalChart().plot.paint();
    expect(named(none, "setLineDash")).toHaveLength(0);

    FakePlot.instances.length = 0;
    const { chart, plot } = signalChart(overlay({ truth: [{ start: 80, end: 90 }] }));
    chart.setView({ min: 0, max: 40 });
    const calls = plot.paint();
    expect(named(calls, "setLineDash")).toHaveLength(0);
    expect(texts(calls)).not.toContain("異常開始 (正解)");
  });

  it("keeps the strip but not the line or label when the period starts left of the view", () => {
    const { chart, plot } = signalChart(overlay({ truth: [{ start: 10, end: 90 }] }));
    chart.setView({ min: 40, max: 60 });
    const calls = plot.paint();
    expect(named(calls, "fillRect").at(-1)!.args[0]).toBe(0);
    expect(named(calls, "setLineDash")).toHaveLength(0);
    expect(texts(calls)).not.toContain("異常開始 (正解)");
  });

  it("follows the container width and stops watching it when destroyed", () => {
    const { chart, plot } = signalChart();
    observers[0].callback();
    expect(plot.sizes).toEqual([{ width: 640, height: 230 }]);
    chart.redraw();
    expect(plot.redraws).toBe(1);
    chart.destroy();
    expect(observers[0].disconnected).toBe(true);
    expect(plot.destroyed).toBe(true);
  });
});

describe("createScoreChart", () => {
  const scores = Array.from({ length: 101 }, (_, i) => i / 100);
  function scoreOverlay(extra: Partial<ScoreOverlay> = {}): ScoreOverlay {
    return {
      ...overlay(),
      thresholds: { warning_threshold: 0.5, anomaly_threshold: 0.8 },
      warningLabel: (v) => `予兆 ${v}`,
      anomalyLabel: (v) => `異常 ${v}`,
      ...extra,
    };
  }
  function scoreChart(o = scoreOverlay(), sync = makeSync().sync, values: Array<number | null> = scores) {
    const chart = createScoreChart(container, values, null, o, sync);
    return { chart, plot: FakePlot.instances[0] };
  }

  it("keeps both thresholds inside the y range even above every score", () => {
    const o = scoreOverlay();
    const { plot } = scoreChart(o);
    o.thresholds = { warning_threshold: 1.5, anomaly_threshold: 3 };
    expect(plot.yRange()[1]).toBeGreaterThan(3);
  });

  it("draws the anomaly threshold label above its line and the warning one below", () => {
    const calls = scoreChart().plot.paint();
    expect(texts(calls)).toEqual(["異常 0.800", "予兆 0.500"]);
    const baselines = named(calls, "=textBaseline").map((c) => c.args[0]);
    expect(baselines).toEqual(["bottom", "top"]);
    // No training-range or ground-truth label on the score chart.
    expect(texts(calls)).not.toContain("正常学習範囲");
  });

  it("skips a threshold line that lies outside the plot", () => {
    const o = scoreOverlay();
    const { plot } = scoreChart(o);
    plot.yRange = () => [0, 0.6];
    expect(texts(plot.paint())).toEqual(["予兆 0.500"]);
  });

  it("recomputes the y range on redraw and returns to the shared view without reporting it", () => {
    const { sync, set } = makeSync({ min: 10, max: 20 });
    const { chart, plot } = scoreChart(scoreOverlay(), sync);
    chart.redraw();
    expect(plot.resets.at(-1)).toBe(true);
    expect(plot.scales.x).toEqual({ min: 10, max: 20 });
    expect(set).not.toHaveBeenCalled();
    chart.repaint();
    expect(plot.redraws).toBe(1);
  });

  it("paints once even when every score is missing", () => {
    const { plot } = scoreChart(scoreOverlay(), makeSync().sync, [null, null, null]);
    expect(plot.redraws).toBe(1);
  });

  it("shows the index when the CSV has no timestamps", () => {
    const value = scoreChart().plot.opts.series[0].value!;
    expect(value(null, 12)).toBe("12");
    expect(value(null, null)).toBe("");
  });

  it("stops watching the container when destroyed", () => {
    const { chart, plot } = scoreChart();
    observers[0].callback();
    expect(plot.sizes).toEqual([{ width: 640, height: 200 }]);
    chart.destroy();
    expect(observers[0].disconnected).toBe(true);
    expect(plot.destroyed).toBe(true);
  });
});

describe("long series", () => {
  const n = FULL_DETAIL_POINTS + 10_001;
  const values = Array.from({ length: n }, (_, i) => Math.sin(i / 50));
  values[45_000] = 9; // a spike that thinning must keep
  const long: Series = { n_samples: n, feature_columns: ["v"], timestamps: null, values: [values] };
  const xs = (plot: InstanceType<typeof FakePlot>) => plot.data[0] as number[];

  it("draws only about a few points per pixel of the whole series, keeping spikes", () => {
    createSignalChart(container, long, overlay(), labels, makeSync().sync);
    const plot = FakePlot.instances[0];
    expect(xs(plot).length).toBeLessThan(5 * 640);
    expect(xs(plot)).toContain(45_000);
    expect(xs(plot)[0]).toBe(0);
    expect(xs(plot).at(-1)).toBe(n - 1);
    // Each series is picked at the same samples.
    expect((plot.data[1] as number[])[xs(plot).indexOf(45_000)]).toBe(9);
  });

  it("draws every point of a narrow view, and thins again when zoomed out", () => {
    const chart = createSignalChart(container, long, overlay(), labels, makeSync().sync);
    const plot = FakePlot.instances[0];
    chart.setView({ min: 40_000, max: 41_000 });
    expect(xs(plot)[0]).toBe(39_999);
    expect(xs(plot)).toHaveLength(1003);
    expect(plot.scales.x).toEqual({ min: 40_000, max: 41_000 });
    chart.setView(null);
    expect(xs(plot).length).toBeLessThan(5 * 640);
  });

  it("keeps every warning and anomaly marker when thinned", () => {
    const chart = createSignalChart(container, long, overlay(), labels, makeSync().sync);
    const plot = FakePlot.instances[0];
    const marks = Array<"normal" | "warning" | "anomaly">(n).fill("normal");
    marks[30_001] = "anomaly";
    marks[50_003] = "warning";
    chart.setLabels(marks);
    // One feature: [x, value, warning markers, anomaly markers].
    expect((plot.data[2] as Array<number | null>)[xs(plot).indexOf(50_003)]).toBe(values[50_003]);
    expect((plot.data[3] as Array<number | null>)[xs(plot).indexOf(30_001)]).toBe(values[30_001]);
    expect((plot.data[3] as Array<number | null>).filter((v) => v !== null)).toHaveLength(1);
  });

  it("thins the score chart the same way and keeps the view on redraw", () => {
    const scores = values.map((v) => Math.abs(v));
    const { sync } = makeSync({ min: 1_000, max: 1_500 });
    const chart = createScoreChart(container, scores, null, {
      ...overlay(),
      thresholds: { warning_threshold: 0.5, anomaly_threshold: 0.8 },
      warningLabel: (v) => v,
      anomalyLabel: (v) => v,
    }, sync);
    const plot = FakePlot.instances[0];
    expect(xs(plot)).toHaveLength(503);
    chart.setView(null);
    expect(xs(plot)).toContain(45_000);
    sync.set({ min: 2_000, max: 2_100 });
    chart.redraw();
    expect(xs(plot)).toHaveLength(103);
    expect(plot.scales.x).toEqual({ min: 2_000, max: 2_100 });
  });
});
