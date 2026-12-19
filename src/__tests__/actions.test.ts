// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamEvent } from "../lib/progress";
import type { MethodResult, Series } from "../types";
import { failed, meta, ok } from "./fixtures";

const api = vi.hoisted(() => ({
  loadSeries: vi.fn(),
  pickCsv: vi.fn(),
  compare: vi.fn(),
  compareStream: vi.fn(),
  cancelCompare: vi.fn(),
  pickSavePath: vi.fn(),
  saveReport: vi.fn(),
  setUnsaved: vi.fn(),
  askUnsaved: vi.fn(),
  pickProject: vi.fn(),
  pickProjectSavePath: vi.fn(),
  saveProject: vi.fn(),
  readProject: vi.fn(),
}));
vi.mock("../api", () => ({ api }));
const prefs = vi.hoisted(() => ({ loadCrossExtra: vi.fn(() => []), saveCrossExtra: vi.fn(), loadLocale: vi.fn(() => "ja"), saveLocale: vi.fn() }));
vi.mock("../lib/prefs", () => prefs);

type State = typeof import("../state");
type Actions = typeof import("../actions");
let state: State;
let actions: Actions;

const CSV = "/s/a.csv";
const series = (over: Partial<Series> = {}): Series => ({ n_samples: 5, feature_columns: ["value"], timestamps: null, values: [[0, 1, 2, 3, 4]], ...over });
const labeled = series({ ground_truth: { column: "label", labels: [0, 0, 0, 1, 1] } });
const get = () => state.store.get();
const set = (patch: Partial<ReturnType<State["store"]["get"]>>) => state.store.set(patch);

/** compareStream that reports these results one by one, then ends as `end`. */
function streams(results: MethodResult[], end: object = { results }) {
  api.compareStream.mockImplementation(async (_p: string, ids: string[], _r: number, _params: unknown, _s: number, onEvent: (e: StreamEvent) => void) => {
    for (const [index, result] of results.entries()) {
      onEvent({ type: "start", method_id: result.method_id, index, total: ids.length });
      onEvent({ type: "result", method_id: result.method_id, index, total: ids.length, result });
    }
    return end;
  });
}

beforeEach(async () => {
  vi.resetModules();
  for (const fn of Object.values(api)) fn.mockReset().mockResolvedValue(undefined);
  state = await import("../state");
  actions = await import("../actions");
  const work = await import("../work");
  set({
    python: { ready: true } as never,
    methods: [meta("zscore"), meta("iqr")],
    samples: [
      { path: "/s/a(正解付き).csv", file_name: "a(正解付き).csv", machine: "a", kind: "x" },
      { path: "/s/b.csv", file_name: "b.csv", machine: "b", kind: "x" },
      { path: "/s/c(正解付き).csv", file_name: "c(正解付き).csv", machine: "c", kind: "x" },
    ],
    csvPath: CSV,
    series: series(),
  });
  work.markSaved();
});

describe("training range and thresholds", () => {
  it("a moved training range becomes manual; the same one changes nothing", () => {
    const before = get();
    actions.setTrain({ start: before.train.start });
    expect(get()).toBe(before);
    actions.setTrain({ end: 50 });
    expect(get()).toMatchObject({ train: { start: 0, end: 50 }, trainMode: "manual" });
  });

  it("keeps the warning threshold at or below the anomaly threshold", () => {
    set({ results: { zscore: ok("zscore"), iqr: failed("iqr") } });
    actions.setThreshold("zscore", "warning_threshold", 5);
    expect(get().overrides.zscore).toEqual({ warning_threshold: 5, anomaly_threshold: 5 });
    actions.setThreshold("zscore", "anomaly_threshold", 1);
    expect(get().overrides.zscore).toEqual({ warning_threshold: 1, anomaly_threshold: 1 });
    // Not a number, or a method without scores: ignored.
    actions.setThreshold("zscore", "anomaly_threshold", NaN);
    actions.setThreshold("iqr", "anomaly_threshold", 1);
    expect(Object.keys(get().overrides)).toEqual(["zscore"]);
    actions.resetThresholds("zscore");
    expect(get().overrides).toEqual({});
  });

  it("applies thresholds to several methods at once and says how many", () => {
    set({ results: { zscore: ok("zscore"), iqr: failed("iqr") }, tab: "cross" });
    actions.applyThresholds({ zscore: 2.5, iqr: 1 }, "anomaly_threshold");
    expect(get().overrides).toEqual({ zscore: { warning_threshold: 2, anomaly_threshold: 2.5 } });
    expect(get().info).toContain("1 手法");
    // The warning threshold moves the anomaly threshold along when it passes it.
    actions.applyThresholds({ zscore: 4 }, "warning_threshold");
    expect(get().overrides.zscore).toEqual({ warning_threshold: 4, anomaly_threshold: 4 });
  });
});

describe("view", () => {
  it("zooms and pans within the data, and shows everything again", () => {
    set({ series: series({ n_samples: 1000 }) });
    actions.zoomBy(0.5);
    const zoomed = get().view!;
    expect(zoomed.max - zoomed.min).toBeLessThan(1000);
    actions.panBy(0.5);
    expect(get().view!.min).toBeGreaterThan(zoomed.min);
    actions.viewSync.set(null);
    expect(actions.viewSync.get()).toBeNull();
  });
});

describe("running methods", () => {
  it("runs one method, replacing its result and its threshold edits", async () => {
    set({ results: { iqr: ok("iqr") }, overrides: { zscore: { warning_threshold: 1, anomaly_threshold: 2 }, iqr: { warning_threshold: 1, anomaly_threshold: 2 } }, active: null });
    api.compare.mockResolvedValue({ results: [ok("zscore")] });
    await actions.runCompare(["zscore"]);
    expect(api.compare).toHaveBeenCalledWith(CSV, ["zscore"], 0.3, {}, 0);
    expect(Object.keys(get().results).sort()).toEqual(["iqr", "zscore"]);
    expect(Object.keys(get().overrides)).toEqual(["iqr"]);
    expect(get().active).toBe("zscore");
  });

  it("runs the chosen method, and nothing without one", async () => {
    api.compare.mockResolvedValue({ results: [ok("iqr")] });
    set({ active: null });
    await actions.runActive();
    expect(api.compare).not.toHaveBeenCalled();
    set({ active: "iqr" });
    await actions.runActive();
    expect(api.compare.mock.calls[0][1]).toEqual(["iqr"]);
  });

  it("runs again with new parameters, and reports one that is not valid", async () => {
    api.compare.mockResolvedValue({ results: [ok("zscore")] });
    const input = (name: string, value: string) => Object.assign(document.createElement("input"), { name, value });
    actions.updateParams("zscore", [input("eps", "abc")]);
    expect(get().error).toContain("eps");
    expect(api.compare).not.toHaveBeenCalled();
    actions.updateParams("zscore", [input("eps", "0.5")]);
    expect(get().params).toEqual({ zscore: { eps: 0.5 } });
    await vi.waitFor(() => expect(api.compare.mock.calls[0][3]).toEqual({ zscore: { eps: 0.5 } }));
  });

  it("runs every method, showing each result as it comes", async () => {
    streams([ok("zscore"), ok("iqr")]);
    const seen: number[] = [];
    state.store.subscribe((s) => s.progress && seen.push(s.progress.done));
    await actions.runAll();
    expect(Object.keys(get().results)).toEqual(["zscore", "iqr"]);
    expect(seen).toContain(1);
    expect(get()).toMatchObject({ busy: null, progress: null, info: null });
  });

  it("says how far a cancelled run got, and reports a failed one", async () => {
    streams([ok("zscore")], { cancelled: true });
    await actions.runAll();
    expect(get().info).toContain("1");
    api.compareStream.mockRejectedValue(new Error("engine died"));
    await actions.runAll();
    expect(get()).toMatchObject({ error: "Error: engine died", busy: null, progress: null });
  });

  it("asks the engine to stop once", () => {
    actions.cancelRun(); // nothing running
    set({ progress: { total: 2, done: 0, current: null, cancelling: false } });
    actions.cancelRun();
    actions.cancelRun();
    expect(api.cancelCompare).toHaveBeenCalledTimes(1);
    expect(get().progress?.cancelling).toBe(true);
  });
});

describe("evaluation across datasets", () => {
  it("keeps the chosen datasets in the order of the sample list", () => {
    actions.toggleCrossDataset("/s/b.csv", true);
    expect(get().crossSelected).toEqual(["/s/a(正解付き).csv", "/s/b.csv", "/s/c(正解付き).csv"]);
    actions.toggleCrossDataset("/s/a(正解付き).csv", false);
    expect(get().crossSelected).toEqual(["/s/b.csv", "/s/c(正解付き).csv"]);
  });

  it("runs every method on each dataset with a ground truth, leaving the open data as it is", async () => {
    actions.toggleCrossDataset("/s/b.csv", true);
    api.loadSeries.mockImplementation(async (path: string) => (path === "/s/b.csv" ? series() : labeled));
    streams([ok("zscore"), ok("iqr")]);
    await actions.runCrossEval();
    expect(get().crossRuns?.map((r) => r.name)).toEqual(["a", "c"]);
    expect(get().crossSkipped).toEqual(["b"]);
    expect(get()).toMatchObject({ csvPath: CSV, results: {}, crossRunning: false, busy: null });
  });

  it("adds the user's own CSV files, chosen, and remembers them; removing one forgets it", async () => {
    api.pickCsv.mockResolvedValueOnce("/mine/x(正解付き).csv").mockResolvedValueOnce("/s/b.csv").mockResolvedValueOnce(null);
    await actions.addCrossDataset();
    expect(get().crossExtra).toEqual([{ path: "/mine/x(正解付き).csv", file_name: "x(正解付き).csv", machine: "", kind: "" }]);
    expect(get().crossSelected).toEqual(["/s/a(正解付き).csv", "/s/c(正解付き).csv", "/mine/x(正解付き).csv"]);
    expect(prefs.saveCrossExtra).toHaveBeenLastCalledWith(["/mine/x(正解付き).csv"]);
    // A sample that is already listed is just chosen.
    await actions.addCrossDataset();
    expect(get().crossExtra).toHaveLength(1);
    expect(get().crossSelected).toContain("/s/b.csv");
    await actions.addCrossDataset(); // cancelled
    expect(get().crossExtra).toHaveLength(1);

    actions.removeCrossDataset("/mine/x(正解付き).csv");
    expect(get().crossExtra).toEqual([]);
    expect(get().crossSelected).not.toContain("/mine/x(正解付き).csv");
    expect(prefs.saveCrossExtra).toHaveBeenLastCalledWith([]);
  });

  it("skips a dataset that cannot be read and evaluates the rest", async () => {
    set({ crossExtra: [{ path: "/gone.csv", file_name: "gone.csv", machine: "", kind: "" }] });
    actions.toggleCrossDataset("/gone.csv", true);
    api.loadSeries.mockImplementation(async (path: string) => {
      if (path === "/gone.csv") throw new Error("not found");
      return labeled;
    });
    streams([ok("zscore"), ok("iqr")]);
    await actions.runCrossEval();
    expect(get().crossRuns?.map((r) => r.name)).toEqual(["a", "c"]);
    expect(get().crossSkipped).toEqual(["gone"]);
    expect(get().error).toBeNull();
  });

  it("stops when cancelled, without a partial report", async () => {
    api.loadSeries.mockResolvedValue(labeled);
    streams([ok("zscore")], { cancelled: true });
    await actions.runCrossEval();
    expect(get().crossRuns).toBeNull();
    expect(get().info).toContain("中止");
  });
});

describe("files and menus", () => {
  it("exports a report where the user chooses", async () => {
    await actions.exportReport("summary"); // nothing run yet
    expect(api.pickSavePath).not.toHaveBeenCalled();
    set({ results: { zscore: ok("zscore") } });
    api.pickSavePath.mockResolvedValueOnce(null);
    await actions.exportReport("summary");
    expect(api.saveReport).not.toHaveBeenCalled();
    api.pickSavePath.mockResolvedValueOnce("/out/r.html");
    await actions.exportReport("html");
    expect(api.saveReport.mock.calls[0][0]).toBe("/out/r.html");
    expect(api.saveReport.mock.calls[0][1]).toContain("<html");
    api.pickSavePath.mockResolvedValueOnce("/out/r.csv");
    api.saveReport.mockRejectedValueOnce(new Error("read-only"));
    await actions.exportReport("points");
    expect(get().error).toContain("read-only");
  });

  it("opens another CSV or sample unless the user keeps the unsaved work", async () => {
    api.loadSeries.mockResolvedValue(series({ n_samples: 7 }));
    api.pickCsv.mockResolvedValue("/s/new.csv");
    await actions.openCsv();
    expect(get().csvPath).toBe("/s/new.csv");
    set({ results: { zscore: ok("zscore") } });
    api.askUnsaved.mockResolvedValue("キャンセル");
    await expect(actions.chooseSample("/s/b.csv")).resolves.toBe(false);
    expect(get().csvPath).toBe("/s/new.csv");
    api.askUnsaved.mockResolvedValue("保存しない");
    await expect(actions.chooseSample("/s/b.csv")).resolves.toBe(true);
    expect(get().csvPath).toBe("/s/b.csv");
  });

  it("reports a failed file dialog, and opens nothing while busy or for other sources", async () => {
    api.pickCsv.mockRejectedValue(new Error("no dialog"));
    await actions.openCsv();
    expect(get().error).toContain("no dialog");
    actions.chooseSource("db");
    expect(get().info).not.toBeNull();
    await actions.openCsv();
    expect(api.pickCsv).toHaveBeenCalledTimes(1);
    actions.chooseSource("csv");
    expect(get().info).toBeNull();
  });

  it("does what the File menu asks", async () => {
    actions.onMenu("open-settings");
    expect(get().settingsOpen).toBe(true);
    api.pickCsv.mockResolvedValue(null);
    actions.onMenu("open-csv");
    api.pickProject.mockResolvedValue(null);
    actions.onMenu("open-project");
    actions.onMenu("save-project");
    actions.onMenu("export-html");
    actions.onMenu("unknown");
    await vi.waitFor(() => expect(api.pickProjectSavePath).toHaveBeenCalled());
    expect(api.pickCsv).toHaveBeenCalled();
    expect(api.pickProject).toHaveBeenCalled();
  });
});
