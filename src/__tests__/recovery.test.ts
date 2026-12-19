import { describe, expect, it } from "vitest";
import { assembleRecovery, recoveryChoice, recoveryPlan, recoverySummary, recoveryWork, written } from "../lib/recovery";
import { buildProject, type ProjectFile } from "../lib/project";
import type { Work } from "../lib/unsaved";
import { ok } from "./fixtures";

const work = (over: Partial<Work> = {}): Work => ({
  csvPath: "/s/a.csv",
  train: { start: 0, end: 30 },
  truthOnset: null,
  evalLevel: "warning",
  params: {},
  overrides: {},
  results: {},
  ...over,
});

describe("recoveryPlan", () => {
  it("writes a run's result once, and only the settings when only they change", () => {
    const z = ok("zscore");
    const w = work({ results: { zscore: z } });
    expect(recoveryPlan(null, true, w)).toEqual({ kind: "write", results: ["zscore"], removed: [] });
    expect(recoveryPlan(written(w), true, w)).toEqual({ kind: "none" });
    // A threshold moved: the settings are rewritten, the result is not.
    const moved = { ...w, overrides: { zscore: { warning_threshold: 1, anomaly_threshold: 2 } } };
    expect(recoveryPlan(written(w), true, moved)).toEqual({ kind: "write", results: [], removed: [] });
    expect(recoveryPlan(written(w), true, { ...w, train: { start: 0, end: 40 } })).toEqual({ kind: "write", results: [], removed: [] });
  });

  it("writes only the methods that ran again, and drops the ones that are gone", () => {
    const before = work({ results: { zscore: ok("zscore"), iqr: ok("iqr") } });
    // Another run replaces the results object but keeps the methods it did not run.
    const after = { ...before, results: { zscore: before.results.zscore, mad: ok("mad") } };
    expect(recoveryPlan(written(before), true, after)).toEqual({ kind: "write", results: ["mad"], removed: ["iqr"] });
  });

  it("removes everything once the work is saved or replaced, and only if something was written", () => {
    const w = work();
    expect(recoveryPlan(written(w), false, w)).toEqual({ kind: "clear" });
    expect(recoveryPlan(null, false, w)).toEqual({ kind: "none" });
  });
});

const project = (results: ProjectFile["results"] = {}): ProjectFile =>
  buildProject({
    csvPath: "/s/冷却ファン-軸受振動(正解付き).csv",
    series: { n_samples: 5, feature_columns: ["value"], timestamps: null, values: [[0, 1, 2, 3, 4]] },
    train: { start: 0, end: 30 },
    trainMode: "manual",
    truthOnset: 3,
    evalLevel: "warning",
    active: "zscore",
    params: { zscore: { eps: 0.1 } },
    overrides: {},
    results,
    savedAt: new Date(2026, 11, 20, 9, 5),
  });

describe("recoveryWork and assembleRecovery", () => {
  it("keep the settings small and put the project back together from its parts", () => {
    const full = project({ zscore: ok("zscore"), iqr: ok("iqr") });
    const text = recoveryWork(full);
    // The settings name the results but do not hold them.
    expect(text).not.toContain('"scores"');
    expect(JSON.parse(text).recovery_results).toEqual(["zscore", "iqr"]);
    const parts = { zscore: JSON.stringify(full.results.zscore), iqr: JSON.stringify(full.results.iqr) };
    expect(assembleRecovery({ work: text, results: parts })).toEqual(full);
  });

  it("use only the results the settings name, and skip any that cannot be read", () => {
    const full = project({ zscore: ok("zscore"), iqr: ok("iqr") });
    const got = assembleRecovery({
      work: recoveryWork(full),
      // A stale file from an earlier run, and a result cut short by a crash.
      results: { zscore: JSON.stringify(full.results.zscore), iqr: '{"method_id":"iq', mad: JSON.stringify(ok("mad")) },
    });
    expect(Object.keys(got.results)).toEqual(["zscore"]);
  });

  it("refuse settings that are not a project", () => {
    expect(() => assembleRecovery({ work: "{}", results: {} })).toThrow();
    expect(() => assembleRecovery({ work: "not json", results: {} })).toThrow();
  });
});

describe("recoveryChoice", () => {
  const labels = { restore: "復元する", discard: "復元しない" };

  it("restores only on an explicit yes", () => {
    expect(recoveryChoice("復元する", labels)).toBe("restore");
    expect(recoveryChoice("Ok", labels)).toBe("restore");
    expect(recoveryChoice("復元しない", labels)).toBe("discard");
    expect(recoveryChoice("Cancel", labels)).toBe("discard");
    expect(recoveryChoice(null, labels)).toBe("discard");
  });
});

describe("recoverySummary", () => {
  it("names the data and when the work was last kept, in the user's language", () => {
    const p = project();
    expect(recoverySummary(p, "ja")).toEqual({ name: "冷却ファン-軸受振動(正解付き).csv", time: "2026/12/20 9:05" });
    expect(recoverySummary(p, "en").time).toBe("12/20/2026, 9:05 AM");
    expect(recoverySummary({ ...p, saved_at: "garbage" }, "ja").time).toBe("—");
  });
});
