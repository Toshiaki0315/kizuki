import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Series, TrainRangeSuggestion } from "../types";
import { failed, meta, ok } from "./fixtures";

type StateModule = typeof import("../state");
let m: StateModule;

beforeEach(async () => {
  vi.resetModules();
  m = await import("../state");
});

const range = (over: Partial<TrainRangeSuggestion>): TrainRangeSuggestion => ({
  start_index: 10,
  end_index: 40,
  start_percent: 10,
  end_percent: 40,
  mode: "auto",
  change_index: null,
  warmup_detected: false,
  reason: { ja: "", en: "" },
  ...over,
});

const series = (over: Partial<Series> = {}): Series => ({ n_samples: 100, feature_columns: ["value"], timestamps: null, values: [[]], ...over });

describe("selectors", () => {
  it("list the results in the order the methods are shown, and pick the active one", () => {
    const s = { ...m.store.get(), methods: [meta("zscore"), meta("iqr")], results: { iqr: ok("iqr"), zscore: ok("zscore") }, active: "iqr" };
    expect(m.orderedResults(s).map((r) => r.method_id)).toEqual(m.methodOrder(s).filter((id) => id in s.results));
    expect(m.activeResult(s)?.method_id).toBe("iqr");
    expect(m.activeResult({ ...s, active: null })).toBeNull();
  });

  it("give the parameters a failed method ran with, and nothing for one that worked", () => {
    const s = { ...m.store.get(), methods: [meta("zscore"), meta("iqr")], results: { zscore: ok("zscore"), iqr: failed("iqr") }, params: { iqr: { k: -1 } } };
    expect(m.failedParams({ ...s, active: "iqr" })).toEqual({ eps: 1e-6, k: -1 });
    expect(m.failedParams({ ...s, active: "zscore" })).toBeNull();
    expect(m.failedParams({ ...s, active: null })).toBeNull();
    expect(Object.keys(m.metasById(s))).toEqual(["zscore", "iqr"]);
  });

  it("show Z-score first, else the first method", () => {
    expect(m.defaultMethod([meta("iqr"), meta("zscore")])).toBe("zscore");
    expect(m.defaultMethod([meta("iqr")])).toBe("iqr");
    expect(m.defaultMethod([])).toBeNull();
  });

  it("evaluate against the CSV's labels first, else the user's onset", () => {
    const s = m.store.get();
    const labeled = series({ ground_truth: { column: "label", labels: [0, 1] } });
    expect(m.evaluationSetting({ ...s, series: labeled, truthOnset: 5 })?.truth).toEqual({ kind: "labels", labels: [0, 1], column: "label" });
    expect(m.evaluationSetting({ ...s, series: series(), truthOnset: 5 })?.truth).toEqual({ kind: "onset", index: 5 });
    expect(m.evaluationSetting({ ...s, series: series(), truthOnset: null })).toBeNull();
  });

  it("start the onset at the change found on loading, else the middle", () => {
    const change = series({ train_range: range({ change_index: 70 }) });
    expect(m.defaultOnset(change)).toBe(70);
    expect(m.defaultOnset(series())).toBe(50);
    expect(m.defaultOnset(null)).toBe(0);
  });

  it("use the suggested training range, else the default", () => {
    expect(m.suggestedTrain(null)).toEqual({ train: m.DEFAULT_TRAIN, trainMode: "default" });
    const suggested = series({ train_range: range({}) });
    expect(m.suggestedTrain(suggested)).toEqual({ train: { start: 10, end: 40 }, trainMode: "auto" });
  });

  it("send only the parameters that were set, and evaluate the labeled samples unless chosen", () => {
    const s = { ...m.store.get(), params: { zscore: { eps: 1 } } };
    expect(m.paramsFor(s, ["zscore", "iqr"])).toEqual({ zscore: { eps: 1 } });
    const samples = [
      { path: "/a.csv", file_name: "a(正解付き).csv", machine: "a", kind: "x" },
      { path: "/b.csv", file_name: "b.csv", machine: "b", kind: "x" },
    ];
    expect(m.crossSelection({ ...s, samples, crossSelected: null })).toEqual(["/a.csv"]);
    // CSV files the user added come after the samples, and are chosen until unticked.
    const extra = [{ path: "/mine/x.csv", file_name: "x.csv", machine: "", kind: "" }];
    expect(m.crossDatasets({ ...s, samples, crossExtra: extra }).map((d) => d.path)).toEqual(["/a.csv", "/b.csv", "/mine/x.csv"]);
    expect(m.crossSelection({ ...s, samples, crossExtra: extra, crossSelected: null })).toEqual(["/a.csv", "/mine/x.csv"]);
    // A sample added again is listed once.
    expect(m.crossDatasets({ ...s, samples, crossExtra: [samples[1]] })).toHaveLength(2);
    expect(m.crossSelection({ ...s, samples, crossSelected: ["/b.csv"] })).toEqual(["/b.csv"]);
    expect(m.fileName("/x/y/z.csv")).toBe("z.csv");
  });
});

describe("withBusy", () => {
  it("shows the busy message while working, and the error if it fails", async () => {
    let during: string | null = null;
    await m.withBusy("作業中", async () => {
      during = m.store.get().busy;
    });
    expect(during).toBe("作業中");
    expect(m.store.get().busy).toBeNull();
    await m.withBusy("作業中", () => Promise.reject(new Error("boom")));
    expect(m.store.get()).toMatchObject({ busy: null, error: "Error: boom" });
  });
});
