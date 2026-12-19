import { describe, expect, it } from "vitest";
import { hasUnsavedWork, leaveChoice, markWork, type Work } from "../lib/unsaved";
import { ok } from "./fixtures";

function work(extra: Partial<Work> = {}): Work {
  return {
    csvPath: "/data/a.csv",
    train: { start: 0, end: 30 },
    truthOnset: null,
    evalLevel: "warning",
    params: {},
    overrides: {},
    results: {},
    ...extra,
  };
}

describe("hasUnsavedWork", () => {
  it("is false right after loading, saving or opening (the mark is taken then)", () => {
    const w = work();
    expect(hasUnsavedWork(markWork(w), w)).toBe(false);
  });

  it("is false with no data loaded or no mark yet", () => {
    expect(hasUnsavedWork(null, work())).toBe(false);
    const empty = work({ csvPath: null });
    expect(hasUnsavedWork(markWork(work()), empty)).toBe(false);
  });

  it("notices every setting a project saves", () => {
    const base = work();
    const mark = markWork(base);
    expect(hasUnsavedWork(mark, { ...base, train: { start: 0, end: 40 } })).toBe(true);
    expect(hasUnsavedWork(mark, { ...base, truthOnset: 500 })).toBe(true);
    expect(hasUnsavedWork(mark, { ...base, evalLevel: "anomaly" })).toBe(true);
    expect(hasUnsavedWork(mark, { ...base, params: { zscore: { eps: 1 } } })).toBe(true);
    expect(hasUnsavedWork(mark, { ...base, overrides: { zscore: { warning_threshold: 1, anomaly_threshold: 2 } } })).toBe(true);
    expect(hasUnsavedWork(mark, { ...base, csvPath: "/data/b.csv" })).toBe(true);
  });

  it("notices new results, but not a copy of the same settings", () => {
    const base = work({ overrides: { zscore: { warning_threshold: 1, anomaly_threshold: 2 } } });
    const mark = markWork(base);
    expect(hasUnsavedWork(mark, { ...base, results: { zscore: ok("zscore") } })).toBe(true);
    expect(hasUnsavedWork(mark, { ...base, overrides: { zscore: { warning_threshold: 1, anomaly_threshold: 2 } } })).toBe(false);
    // A cancelled run that finished nothing leaves the results empty, as they were.
    expect(hasUnsavedWork(mark, { ...base, results: {} })).toBe(false);
  });

  it("goes back to saved when a change is undone by hand", () => {
    const base = work({ results: { zscore: ok("zscore") } });
    const mark = markWork(base);
    expect(hasUnsavedWork(mark, { ...base, truthOnset: 10 })).toBe(true);
    expect(hasUnsavedWork(mark, { ...base, truthOnset: null })).toBe(false);
  });
});

describe("leaveChoice", () => {
  const labels = { save: "保存…", discard: "保存しない", cancel: "キャンセル" };

  it("reads the clicked button from its label or the standard answers", () => {
    expect(leaveChoice("保存…", labels)).toBe("save");
    expect(leaveChoice("Yes", labels)).toBe("save");
    expect(leaveChoice("保存しない", labels)).toBe("discard");
    expect(leaveChoice("No", labels)).toBe("discard");
  });

  it("treats anything else, such as closing the dialog, as cancel", () => {
    expect(leaveChoice("キャンセル", labels)).toBe("cancel");
    expect(leaveChoice("Cancel", labels)).toBe("cancel");
    expect(leaveChoice(undefined, labels)).toBe("cancel");
  });
});
