import { describe, expect, it } from "vitest";
import { recoveryAction, recoveryChoice, recoverySummary } from "../lib/recovery";
import { buildProject } from "../lib/project";
import { markWork, type Work } from "../lib/unsaved";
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

describe("recoveryAction", () => {
  it("writes unsaved work, once for each change", () => {
    const w = work({ results: { zscore: ok("zscore") } });
    expect(recoveryAction(null, true, w)).toBe("write");
    expect(recoveryAction(markWork(w), true, w)).toBe("none");
    expect(recoveryAction(markWork(w), true, { ...w, train: { start: 0, end: 40 } })).toBe("write");
    // A new run replaces the results object: that is a change too.
    expect(recoveryAction(markWork(w), true, { ...w, results: { zscore: ok("zscore") } })).toBe("write");
  });

  it("removes the file once the work is saved or replaced, and only if one was written", () => {
    const w = work();
    expect(recoveryAction(markWork(w), false, w)).toBe("clear");
    expect(recoveryAction(null, false, w)).toBe("none");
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
    const project = buildProject({
      csvPath: "/s/冷却ファン-軸受振動(正解付き).csv",
      series: { n_samples: 5, feature_columns: ["value"], timestamps: null, values: [[0, 1, 2, 3, 4]] },
      train: { start: 0, end: 30 },
      trainMode: "manual",
      truthOnset: null,
      evalLevel: "warning",
      active: null,
      params: {},
      overrides: {},
      results: {},
      savedAt: new Date(2026, 11, 20, 9, 5),
    });
    expect(recoverySummary(project, "ja")).toEqual({ name: "冷却ファン-軸受振動(正解付き).csv", time: "2026/12/20 9:05" });
    expect(recoverySummary(project, "en").time).toBe("12/20/2026, 9:05 AM");
    expect(recoverySummary({ ...project, saved_at: "garbage" }, "ja").time).toBe("—");
  });
});
