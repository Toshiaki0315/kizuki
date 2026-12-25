import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildProject } from "../lib/project";
import { recoveryResult, recoveryWork } from "../lib/recovery";
import type { MethodResult, Series } from "../types";
import { meta, ok } from "./fixtures";

const api = vi.hoisted(() => ({
  pythonStatus: vi.fn(),
  listSamples: vi.fn(),
  listMethods: vi.fn(),
  loadSeries: vi.fn(),
  setUnsaved: vi.fn(),
  saveRecoveryWork: vi.fn(),
  saveRecoveryResult: vi.fn(),
  removeRecoveryResult: vi.fn(),
  readRecovery: vi.fn(),
  clearRecovery: vi.fn(),
  askRecover: vi.fn(),
  askUnsaved: vi.fn(),
  pickProjectSavePath: vi.fn(),
  saveProject: vi.fn(),
  pickProject: vi.fn(),
  readProject: vi.fn(),
  leave: vi.fn(),
}));
vi.mock("../api", () => ({ api }));

type State = typeof import("../state");
type Work = typeof import("../work");
let state: State;
let work: Work;

const CSV = "/samples/CNC-振動.csv";
const series: Series = { n_samples: 5, feature_columns: ["value"], timestamps: null, values: [[0, 1, 2, 3, 4]] };
const samples = [{ path: CSV, file_name: "CNC-振動.csv", machine: "CNC", kind: "振動" }];

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  for (const fn of Object.values(api)) fn.mockReset().mockResolvedValue(undefined);
  api.pythonStatus.mockResolvedValue({ ready: true });
  api.listSamples.mockResolvedValue(samples);
  api.listMethods.mockResolvedValue([meta("zscore"), meta("iqr")]);
  api.loadSeries.mockResolvedValue(series);
  api.readRecovery.mockResolvedValue(null);
  state = await import("../state");
  work = await import("../work");
  // As startApp does.
  state.store.subscribe(work.syncUnsaved);
  state.store.subscribe(work.syncRecovery);
});

afterEach(() => {
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(work.RECOVERY_DELAY_MS);
const set = (patch: Partial<ReturnType<State["store"]["get"]>>) => state.store.set(patch);
const calls = (fn: (typeof api)[keyof typeof api]) => fn.mock.calls.map((c) => c[0]);

describe("boot", () => {
  it("stops at the setup instructions without Python", async () => {
    api.pythonStatus.mockResolvedValue({ ready: false });
    await work.boot();
    expect(api.listSamples).not.toHaveBeenCalled();
    expect(state.store.get().python).toEqual({ ready: false });
  });

  it("loads the samples, the methods and the default sample, then asks about left work", async () => {
    await work.boot();
    expect(state.store.get()).toMatchObject({ csvPath: CSV, series, active: "zscore", samples });
    expect(api.readRecovery).toHaveBeenCalledTimes(1);
    expect(api.askRecover).not.toHaveBeenCalled();
    expect(api.setUnsaved).not.toHaveBeenCalled();
  });
});

describe("recovery folder", () => {
  it("writes the settings on every change and a result only when its method ran", async () => {
    await work.boot();
    set({ train: { start: 0, end: 40 } });
    expect(api.saveRecoveryWork).not.toHaveBeenCalled(); // not at once: shortly after
    await settle();
    expect(api.saveRecoveryWork).toHaveBeenCalledTimes(1);
    expect(api.saveRecoveryResult).not.toHaveBeenCalled();
    expect(api.setUnsaved).toHaveBeenLastCalledWith(true);

    const z = ok("zscore");
    set({ results: { zscore: z } });
    await settle();
    expect(api.saveRecoveryResult.mock.calls).toEqual([["zscore", recoveryResult(z)]]);
    expect(JSON.parse(api.saveRecoveryWork.mock.lastCall![0]).recovery_results).toEqual(["zscore"]);

    // A threshold moved: only the settings again.
    set({ overrides: { zscore: { warning_threshold: 1, anomaly_threshold: 2 } } });
    await settle();
    expect(api.saveRecoveryResult).toHaveBeenCalledTimes(1);
    expect(api.saveRecoveryWork).toHaveBeenCalledTimes(3);

    // Many changes in a row make one write.
    for (let i = 0; i < 10; i++) set({ train: { start: 0, end: 41 + i } });
    await settle();
    expect(api.saveRecoveryWork).toHaveBeenCalledTimes(4);

    set({ results: {} });
    await settle();
    expect(calls(api.removeRecoveryResult)).toEqual(["zscore"]);
  });

  it("is removed once the work is saved", async () => {
    await work.boot();
    set({ results: { zscore: ok("zscore") } });
    await settle();
    api.pickProjectSavePath.mockResolvedValue("/out/p.kizuki");
    await expect(work.saveProject()).resolves.toBe(true);
    await settle();
    expect(api.clearRecovery).toHaveBeenCalledTimes(1);
    expect(api.setUnsaved).toHaveBeenLastCalledWith(false);
    expect(state.store.get().info).toContain("/out/p.kizuki");
  });

  it("writes nothing before the left work has been offered back", async () => {
    let answer: (v: unknown) => void = () => undefined;
    api.readRecovery.mockResolvedValue(parts([]));
    api.askRecover.mockReturnValue(new Promise((r) => (answer = r)));
    const booting = work.boot();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.askRecover).toHaveBeenCalled();
    set({ train: { start: 0, end: 45 } });
    await settle();
    expect(api.saveRecoveryWork).not.toHaveBeenCalled();
    answer("復元しない");
    await booting;
    expect(api.clearRecovery).toHaveBeenCalledTimes(1);
    // The change made meanwhile is unsaved work like any other.
    await settle();
    expect(api.saveRecoveryWork).toHaveBeenCalledTimes(1);
  });
});

/** What read_recovery gives back for a project of these results. */
function parts(results: MethodResult[], n = series.n_samples) {
  const project = buildProject({
    csvPath: CSV,
    series: { ...series, n_samples: n },
    train: { start: 10, end: 50 },
    trainMode: "manual",
    truthOnset: 3,
    evalLevel: "anomaly",
    active: "iqr",
    params: { iqr: { k: 2 } },
    overrides: {},
    results: Object.fromEntries(results.map((r) => [r.method_id, r])),
    savedAt: new Date(2026, 11, 20, 9, 5),
  });
  return { work: recoveryWork(project), results: Object.fromEntries(results.map((r) => [r.method_id, recoveryResult(r)])) };
}

describe("offering the left work back", () => {
  it("restores it on yes; it stays unsaved and is not written again until it changes", async () => {
    api.readRecovery.mockResolvedValue(parts([ok("iqr")]));
    api.askRecover.mockResolvedValue("復元する");
    await work.boot();
    expect(api.askRecover.mock.calls[0][0]).toContain("CNC-振動.csv");
    expect(state.store.get()).toMatchObject({ train: { start: 10, end: 50 }, truthOnset: 3, evalLevel: "anomaly", active: "iqr", params: { iqr: { k: 2 } } });
    expect(Object.keys(state.store.get().results)).toEqual(["iqr"]);
    expect(state.store.get().info).toContain("復元しました");
    expect(api.setUnsaved).toHaveBeenLastCalledWith(true);
    await settle();
    expect(api.saveRecoveryWork).not.toHaveBeenCalled();
    expect(api.clearRecovery).not.toHaveBeenCalled();
    set({ overrides: { iqr: { warning_threshold: 1, anomaly_threshold: 2 } } });
    await settle();
    expect(api.saveRecoveryWork).toHaveBeenCalledTimes(1);
    expect(api.saveRecoveryResult).not.toHaveBeenCalled();
  });

  it("removes it on no, and keeps the default sample", async () => {
    api.readRecovery.mockResolvedValue(parts([ok("iqr")]));
    api.askRecover.mockResolvedValue("復元しない");
    await work.boot();
    expect(api.clearRecovery).toHaveBeenCalledTimes(1);
    expect(state.store.get()).toMatchObject({ results: {}, train: { start: 0, end: 30 } });
  });

  it("reports left work that cannot be read, and removes it", async () => {
    api.readRecovery.mockResolvedValue({ work: "not json", results: {} });
    await work.boot();
    expect(api.askRecover).not.toHaveBeenCalled();
    expect(state.store.get().error).toContain("復元できませんでした");
    expect(api.clearRecovery).toHaveBeenCalledTimes(1);
  });
});

describe("left work whose CSV cannot be read now", () => {
  beforeEach(async () => {
    // The left work's CSV is on a drive that is not connected; the samples load as usual.
    const left = JSON.parse(parts([ok("iqr")]).work);
    left.data = { ...left.data, path: "/Volumes/usb/a.csv", file_name: "a.csv" };
    api.readRecovery.mockResolvedValue({ work: JSON.stringify(left), results: { iqr: recoveryResult(ok("iqr")) } });
    api.askRecover.mockResolvedValue("復元する");
    api.loadSeries.mockImplementation((path: string) => (path === CSV ? Promise.resolve(series) : Promise.reject(new Error("gone"))));
    await work.boot();
  });

  it("says why, and that the work is kept for the next launch", () => {
    expect(state.store.get().error).toContain("/Volumes/usb/a.csv");
    expect(state.store.get().error).toContain("次の起動時");
    expect(state.store.get().busy).toBeNull();
  });

  it("is not overwritten by new work", async () => {
    set({ results: { zscore: ok("zscore") } });
    await settle();
    expect(api.saveRecoveryWork).not.toHaveBeenCalled();
    expect(api.saveRecoveryResult).not.toHaveBeenCalled();
    // The new work still counts as unsaved.
    expect(api.setUnsaved).toHaveBeenLastCalledWith(true);
  });

  it("is still there after quitting or saving something else", async () => {
    set({ results: { zscore: ok("zscore") } });
    api.pickProjectSavePath.mockResolvedValue("/out/p.kizuki");
    await expect(work.saveProject()).resolves.toBe(true);
    await work.leaveIfConfirmed("quit");
    expect(calls(api.leave)).toEqual(["quit"]);
    expect(api.clearRecovery).not.toHaveBeenCalled();
  });
});

describe("leaving unsaved work", () => {
  beforeEach(async () => {
    await work.boot();
    set({ results: { zscore: ok("zscore") } });
  });

  it("goes on without asking when nothing is unsaved", async () => {
    set({ results: {} });
    await expect(work.confirmLeave()).resolves.toBe(true);
    expect(api.askUnsaved).not.toHaveBeenCalled();
  });

  it("asks, and goes on only after Don't Save or a save", async () => {
    api.askUnsaved.mockResolvedValueOnce("キャンセル").mockResolvedValueOnce("保存しない").mockResolvedValueOnce("保存…").mockResolvedValueOnce("保存…");
    await expect(work.confirmLeave()).resolves.toBe(false);
    await expect(work.confirmLeave()).resolves.toBe(true);
    // Save, but the save dialog is cancelled: stay.
    api.pickProjectSavePath.mockResolvedValueOnce(null);
    await expect(work.confirmLeave()).resolves.toBe(false);
    api.pickProjectSavePath.mockResolvedValueOnce("/out/a.kizuki");
    await expect(work.confirmLeave()).resolves.toBe(true);
    expect(calls(api.saveProject)).toEqual(["/out/a.kizuki"]);
  });

  it("saves what is there when asked to while a method is running, and then quits", async () => {
    set({ busy: "running" });
    api.askUnsaved.mockResolvedValue("保存…");
    api.pickProjectSavePath.mockResolvedValue("/out/a.kizuki");
    await work.leaveIfConfirmed("quit");
    expect(Object.keys(JSON.parse(api.saveProject.mock.calls[0][1]).results)).toEqual(["zscore"]);
    expect(calls(api.leave)).toEqual(["quit"]);
  });

  it("saving from the menu still waits for the run to end", async () => {
    set({ busy: "running" });
    await expect(work.saveProject()).resolves.toBe(false);
    expect(api.pickProjectSavePath).not.toHaveBeenCalled();
  });

  it("quits only when confirmed, removing the left work first", async () => {
    api.askUnsaved.mockResolvedValueOnce("キャンセル").mockResolvedValueOnce("保存しない");
    await work.leaveIfConfirmed("quit");
    expect(api.leave).not.toHaveBeenCalled();
    await work.leaveIfConfirmed("quit");
    expect(calls(api.leave)).toEqual(["quit"]);
    expect(api.clearRecovery.mock.invocationCallOrder[0]).toBeLessThan(api.leave.mock.invocationCallOrder[0]);
  });

  it("reports a failed save and stays", async () => {
    api.askUnsaved.mockResolvedValue("保存…");
    api.pickProjectSavePath.mockResolvedValue("/out/a.kizuki");
    api.saveProject.mockRejectedValue(new Error("disk full"));
    await expect(work.confirmLeave()).resolves.toBe(false);
    expect(state.store.get().error).toContain("disk full");
  });
});

describe("opening a project", () => {
  const projectText = (results: MethodResult[], n = series.n_samples) => {
    const p = parts(results, n);
    const project = JSON.parse(p.work);
    delete project.recovery_results;
    project.results = Object.fromEntries(Object.entries(p.results).map(([id, text]) => [id, JSON.parse(text)]));
    return JSON.stringify(project);
  };

  beforeEach(async () => {
    await work.boot();
    api.pickProject.mockResolvedValue("/out/p.kizuki");
  });

  it("restores the settings and results, and nothing is unsaved", async () => {
    api.readProject.mockResolvedValue(projectText([ok("iqr")]));
    await work.openProject();
    expect(state.store.get()).toMatchObject({ train: { start: 10, end: 50 }, active: "iqr", info: expect.stringContaining("p.kizuki") });
    expect(Object.keys(state.store.get().results)).toEqual(["iqr"]);
    await settle();
    expect(api.setUnsaved).toHaveBeenLastCalledWith(false);
    expect(api.saveRecoveryWork).not.toHaveBeenCalled();
  });

  it("keeps the settings but not the results when the data has changed", async () => {
    api.readProject.mockResolvedValue(projectText([ok("iqr")], 999));
    await work.openProject();
    expect(state.store.get()).toMatchObject({ results: {}, train: { start: 10, end: 50 } });
    expect(state.store.get().info).toContain("保存時と違う");
  });

  it("reports a broken file or a missing CSV", async () => {
    api.readProject.mockResolvedValue("{");
    await work.openProject();
    expect(state.store.get().error).toContain("not JSON");
    api.readProject.mockResolvedValue(projectText([]));
    api.loadSeries.mockRejectedValue(new Error("gone"));
    await work.openProject();
    expect(state.store.get().error).toContain(CSV);
  });

  it("does nothing when the dialog is cancelled or Python is missing", async () => {
    api.pickProject.mockResolvedValue(null);
    await work.openProject();
    set({ python: { ready: false } as never });
    api.pickProject.mockResolvedValue("/out/p.kizuki");
    await work.openProject();
    expect(api.readProject).not.toHaveBeenCalled();
  });
});
