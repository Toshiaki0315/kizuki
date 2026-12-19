// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type uPlot from "uplot";
import { linkView, type ViewSync } from "../ui/charts";
import type { ViewRange } from "../lib/viewRange";

/** Minimal stand-in for a uPlot chart: setScale fires the hook like uPlot does. */
function fakeChart(link: ReturnType<typeof linkView>) {
  const over = document.createElement("div");
  Object.defineProperty(over, "clientWidth", { value: 1000 });
  const chart = {
    over,
    scales: { x: { min: 0, max: 1000 } },
    setScale(key: string, r: { min: number; max: number }) {
      chart.scales.x = { ...r };
      link.hook(chart as unknown as uPlot, key);
    },
    posToVal: (px: number) => px,
  };
  link.attach(chart as unknown as uPlot);
  return chart;
}

/** happy-dom's WheelEvent drops ctrlKey/offsetX, so set the fields WebKit provides directly. */
function wheel(init: { deltaX?: number; deltaY?: number; ctrlKey?: boolean; offsetX?: number }): Event {
  const e = new Event("wheel", { cancelable: true });
  const { deltaX = 0, deltaY = 0, ctrlKey = false, offsetX = 500 } = init;
  Object.assign(e, { deltaX, deltaY, ctrlKey, metaKey: false, offsetX });
  return e;
}

function shared(initial: ViewRange | null = null) {
  const reported: Array<ViewRange | null> = [];
  let view = initial;
  const sync: ViewSync = {
    get: () => view,
    set: (v) => {
      reported.push(v);
      view = v;
    },
  };
  return { sync, reported };
}

describe("linkView", () => {
  it("reports a zoom made in the chart (drag or double-click)", () => {
    const { sync, reported } = shared();
    const chart = fakeChart(linkView(1001, sync));
    chart.setScale("x", { min: 100, max: 300 });
    chart.setScale("x", { min: 0, max: 1000 });
    expect(reported).toEqual([{ min: 100, max: 300 }, null]);
  });

  it("applies the shared view without echoing it back", () => {
    const { sync, reported } = shared({ min: 10, max: 60 });
    const link = linkView(1001, sync);
    const chart = fakeChart(link);
    expect(chart.scales.x).toEqual({ min: 10, max: 60 });
    link.apply({ min: 200, max: 400 });
    link.quietly(() => chart.setScale("x", { min: 0, max: 1000 }));
    expect(reported).toEqual([]);
  });

  it("zooms around the pointer on pinch or ⌘+scroll and pans on horizontal swipes", () => {
    const { sync, reported } = shared();
    const chart = fakeChart(linkView(1001, sync));
    chart.over.dispatchEvent(wheel({ deltaY: -10, ctrlKey: true, offsetX: 100 }));
    expect(reported).toHaveLength(1);
    const zoomed = reported[0] as ViewRange;
    expect(zoomed.max - zoomed.min).toBeCloseTo(800);
    expect(zoomed.min).toBeCloseTo(20); // the point under the pointer (x=100) stays put
    chart.over.dispatchEvent(wheel({ deltaX: 100 }));
    const panned = reported[1] as ViewRange;
    expect(panned.min).toBeGreaterThan(zoomed.min);
    chart.over.dispatchEvent(wheel({ deltaY: 30 }));
    expect(reported).toHaveLength(2);
  });
});
