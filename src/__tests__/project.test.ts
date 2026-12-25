import { describe, expect, it } from "vitest";
import {
  PROJECT_EXTENSION,
  buildProject,
  candidatePaths,
  defaultProjectName,
  matchesSeries,
  parseProject,
  type ProjectInput,
} from "../lib/project";
import type { SampleFile, Series } from "../types";
import { failed, ok } from "./fixtures";

const series: Series = {
  n_samples: 5,
  feature_columns: ["value"],
  timestamps: null,
  values: [[1, 2, 3, 4, 5]],
};

const input: ProjectInput = {
  csvPath: "/data/press.csv",
  series,
  train: { start: 5, end: 30 },
  trainMode: "manual",
  truthOnset: 3,
  evalLevel: "anomaly",
  active: "zscore",
  params: { zscore: { eps: 0.1 } },
  overrides: { zscore: { warning_threshold: 1, anomaly_threshold: 2 } },
  results: { zscore: ok("zscore"), lof: failed("lof") },
  savedAt: new Date("2026-12-19T10:00:00Z"),
};

describe("project files", () => {
  it("round-trips everything needed to restore the session", () => {
    const text = JSON.stringify(buildProject(input));
    const p = parseProject(text);
    expect(p.format).toBe("kizuki-project");
    expect(p.version).toBe(2);
    expect(p.saved_at).toBe("2026-12-19T10:00:00.000Z");
    expect(p.data).toEqual({ path: "/data/press.csv", file_name: "press.csv", n_samples: 5, feature_columns: ["value"] });
    expect(p.train).toEqual({ start: 5, end: 30, mode: "manual" });
    expect(p.truth).toEqual({ onset: 3 });
    expect(p.eval_level).toBe("anomaly");
    expect(p.active).toBe("zscore");
    expect(p.params).toEqual(input.params);
    expect(p.overrides).toEqual(input.overrides);
    expect(Object.keys(p.results)).toEqual(["zscore", "lof"]);
    const { labels: _labels, ...withoutLabels } = ok("zscore");
    expect(p.results.zscore).toEqual(withoutLabels);
  });

  it("does not store the sensor values themselves (the CSV is read again)", () => {
    expect(JSON.stringify(buildProject(input))).not.toContain('"values"');
  });

  it("leaves out the per-point labels, which the GUI works out from the scores", () => {
    // Labels are about half of a large project (1M points x 20 methods would not fit otherwise).
    const text = JSON.stringify(buildProject(input));
    expect(text).not.toContain('"labels"');
    const r = parseProject(text).results.zscore;
    expect(r.status === "ok" ? r.scores : null).toEqual(ok("zscore").scores);
  });

  it("still opens version 1 files, which kept the labels", () => {
    const v1 = { ...buildProject(input), version: 1, results: { zscore: { ...ok("zscore"), labels: ["anomaly", "normal", "normal", "normal", "normal"] } } };
    const r = parseProject(JSON.stringify(v1)).results.zscore;
    expect(r.status === "ok" ? r.labels : null).toEqual(["anomaly", "normal", "normal", "normal", "normal"]);
  });

  it.each([
    ["not json", "{"],
    ["another kind of file", JSON.stringify({ format: "something" })],
    ["a newer version", JSON.stringify({ ...buildProject(input), version: 99 })],
    ["no data path", JSON.stringify({ ...buildProject(input), data: {} })],
  ])("rejects %s", (_name, text) => {
    expect(() => parseProject(text)).toThrow();
  });

  it("falls back to safe defaults for missing or odd optional fields", () => {
    const raw = buildProject(input) as unknown as Record<string, unknown>;
    const p = parseProject(
      JSON.stringify({ ...raw, train: { start: "x", end: 200, mode: "weird" }, truth: null, eval_level: "?", results: { a: 1 }, params: [] }),
    );
    expect(p.train).toEqual({ start: 0, end: 99, mode: "manual" });
    expect(p.truth).toEqual({ onset: null });
    expect(p.eval_level).toBe("warning");
    expect(p.results).toEqual({});
    expect(p.params).toEqual({});
  });

  it("drops results that do not belong to their key", () => {
    const raw = buildProject(input) as unknown as Record<string, unknown>;
    const p = parseProject(JSON.stringify({ ...raw, results: { mad: ok("zscore") } }));
    expect(p.results).toEqual({});
  });

  it("knows whether the CSV still has the same shape", () => {
    const p = parseProject(JSON.stringify(buildProject(input)));
    expect(matchesSeries(p, series)).toBe(true);
    expect(matchesSeries(p, { ...series, n_samples: 6 })).toBe(false);
    expect(matchesSeries(p, { ...series, feature_columns: ["other"] })).toBe(false);
  });

  it("does not take the results of other values of the same shape", () => {
    const p = parseProject(JSON.stringify(buildProject({ ...input, series: { ...series, fingerprint: "aa" } })));
    expect(p.data.fingerprint).toBe("aa");
    expect(matchesSeries(p, { ...series, fingerprint: "aa" })).toBe(true);
    expect(matchesSeries(p, { ...series, fingerprint: "bb" })).toBe(false);
    // Saved before there were fingerprints: only the shape can be compared.
    expect(matchesSeries(parseProject(JSON.stringify(buildProject(input))), { ...series, fingerprint: "bb" })).toBe(true);
  });

  it("looks for the CSV where it was, then among the samples with the same name", () => {
    const p = parseProject(JSON.stringify(buildProject(input)));
    const samples: SampleFile[] = [{ path: "/app/samples/press.csv", file_name: "press.csv", machine: "m", kind: "k" }];
    expect(candidatePaths(p, samples)).toEqual(["/data/press.csv", "/app/samples/press.csv"]);
    expect(candidatePaths(p, [])).toEqual(["/data/press.csv"]);
    const same = { ...samples[0], path: "/data/press.csv" };
    expect(candidatePaths(p, [same])).toEqual(["/data/press.csv"]);
  });

  it("matches sample names whatever their Unicode form (macOS may store them decomposed)", () => {
    const p = parseProject(JSON.stringify(buildProject({ ...input, csvPath: "/old/プレス機-荷重.csv" })));
    const nfd = "プレス機-荷重.csv".normalize("NFD");
    const samples: SampleFile[] = [{ path: `/app/${nfd}`, file_name: nfd, machine: "m", kind: "k" }];
    expect(candidatePaths(p, samples)).toEqual(["/old/プレス機-荷重.csv", `/app/${nfd}`]);
  });

  it("names the file after the CSV", () => {
    expect(PROJECT_EXTENSION).toBe("kizuki");
    expect(defaultProjectName("/x/プレス機-荷重.csv")).toBe("プレス機-荷重.kizuki");
  });
});
