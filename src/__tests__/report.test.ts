import { describe, expect, it } from "vitest";
import {
  buildReportRows,
  defaultReportName,
  htmlReport,
  pointsCsv,
  summaryCsv,
  svgSparkline,
  toCsv,
  type ReportInput,
} from "../lib/report";
import type { Series } from "../types";
import { failed, meta, ok } from "./fixtures";

const series: Series = {
  n_samples: 5,
  feature_columns: ["value"],
  timestamps: ["t0", "t1", "t2", "t3", "t4"],
  values: [[10, 11, 12, 13, 14]],
};

function input(overrides: ReportInput["overrides"] = {}, trainRatio = 0.3): ReportInput {
  return {
    locale: "ja",
    csvPath: "/data/CNCフライス盤-振動.csv",
    series,
    trainRatio,
    results: [ok("zscore"), failed("lof")],
    metas: { zscore: meta("zscore", "Zスコア法", "Z-Score") },
    overrides,
    generatedAt: new Date(2026, 11, 19, 17, 5),
  };
}

describe("toCsv", () => {
  it("quotes fields containing commas, quotes or newlines and leaves others as is", () => {
    expect(toCsv([["a", 'b"c', "d,e"], [1, null, "x\ny"]])).toBe('a,"b""c","d,e"\r\n1,,"x\ny"\r\n');
  });
});

describe("buildReportRows", () => {
  it("uses the thresholds currently applied in the GUI", () => {
    const [row] = buildReportRows(input({ zscore: { warning_threshold: 0.5, anomaly_threshold: 10 } }));
    expect(row.name).toBe("Zスコア法");
    expect(row.group).toBe("統計系");
    expect(row.counts).toEqual({ normal: 1, warning: 4, anomaly: 0 });
    expect(row.applied).toEqual({ warning_threshold: 0.5, anomaly_threshold: 10 });
    expect(row.adjusted).toBe(true);
    expect(row.status).toBe("完了");
  });

  it("marks results trained from another start as stale", () => {
    expect(buildReportRows({ ...input(), trainStartRatio: 0.1 })[0].status).toBe("要再学習");
  });

  it("marks stale and failed results", () => {
    const rows = buildReportRows(input({}, 0.5));
    expect(rows[0].status).toBe("要再学習");
    expect(rows[1].status).toBe("エラー");
    expect(rows[1].error).toBe("boom");
  });
});

describe("summaryCsv", () => {
  it("starts with a BOM so Excel reads UTF-8, then one row per method", () => {
    const csv = summaryCsv(input());
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0].split(",")[0]).toBe("手法名");
    expect(lines[1]).toContain("Zスコア法,zscore,統計系,完了,1,2,2,20.0,40.0");
    expect(lines[2]).toContain("lof");
    expect(lines[2]).toContain("boom");
  });
});

describe("pointsCsv", () => {
  it("lists every point with raw values and each method's score and label", () => {
    const csv = pointsCsv(input({ zscore: { warning_threshold: 0.5, anomaly_threshold: 10 } }));
    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines[0]).toBe("index,timestamp,value,zscore_score,zscore_label");
    expect(lines).toHaveLength(6);
    expect(lines[1]).toBe("0,t0,10,0,normal");
    expect(lines[5]).toBe("4,t4,14,4,warning");
  });

  it("omits the timestamp column when the CSV has none", () => {
    const csv = pointsCsv({ ...input(), series: { ...series, timestamps: null } });
    expect(csv.slice(1).split("\r\n")[0]).toBe("index,value,zscore_score,zscore_label");
  });
});

describe("svgSparkline", () => {
  it("draws a polyline and optional threshold lines", () => {
    const svg = svgSparkline([0, 1, null, 3], { width: 100, height: 20, trainEnd: 1, thresholds: { warning_threshold: 1, anomaly_threshold: 2 } });
    expect(svg).toMatch(/^<svg /);
    expect(svg).toContain("<polyline");
    expect((svg.match(/<line /g) ?? []).length).toBe(2);
    expect(svg).toContain("<rect");
  });

  it("shades the training range from its start", () => {
    const svg = svgSparkline([0, 1, 2, 3, 4], { width: 100, height: 20, trainStart: 1, trainEnd: 3 });
    expect(svg).toContain('<rect x="25.0" y="0" width="50.0"');
  });
});

describe("htmlReport", () => {
  it("is a standalone document with the summary table, charts and explanations", () => {
    const html = htmlReport(input());
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain("CNCフライス盤-振動.csv");
    expect(html).toContain("2026-12-19 17:05");
    expect(html).toContain("<table");
    expect(html).toContain("Zスコア法の概要");
    expect((html.match(/<svg /g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(html).toContain("boom");
  });

  it("states the training range with its start and end", () => {
    const long: Series = { ...series, n_samples: 1000, timestamps: null, values: [Array.from({ length: 1000 }, (_, i) => i)] };
    const html = htmlReport({ ...input(), series: long, trainStartRatio: 0.05, trainRatio: 0.31 });
    expect(html).toContain("5% 〜 31% (50〜310点)");
  });

  it("escapes text from data and metadata", () => {
    const evil = { ...input(), csvPath: "/x/<script>alert(1)</script>.csv" };
    expect(htmlReport(evil)).not.toContain("<script>alert");
  });
});

describe("defaultReportName", () => {
  it("combines the data file name, kind and timestamp", () => {
    const d = new Date(2026, 11, 19, 17, 5);
    expect(defaultReportName("/d/CNCフライス盤-振動.csv", "html", d)).toBe("kizuki-report_CNCフライス盤-振動_20261219-1705.html");
    expect(defaultReportName("/d/a.csv", "summary", d)).toBe("kizuki-summary_a_20261219-1705.csv");
    expect(defaultReportName("/d/a.csv", "points", d)).toBe("kizuki-points_a_20261219-1705.csv");
  });
});

describe("reports with a ground truth", () => {
  // zscore fixture: training [0, 2), labels . . W A A; anomalous from point 3.
  const withTruth = (): ReportInput => ({
    ...input(),
    evaluation: { truth: { kind: "onset", index: 3 }, level: "warning", timestamps: series.timestamps },
  });

  it("adds the evaluation to the summary CSV", () => {
    const [head, zscore, lof] = summaryCsv(withTruth()).replace("\uFEFF", "").trim().split("\r\n").map((l) => l.split(","));
    const at = (name: string) => head.indexOf(name);
    expect(at("検知遅れ")).toBeGreaterThan(0);
    expect(zscore[at("検知遅れ")]).toBe("0");
    expect(zscore[at("誤検知")]).toBe("1");
    expect(zscore[at("誤報の回数")]).toBe("1");
    expect(at("誤報の回数")).toBe(at("誤検知") + 1);
    expect(zscore[at("誤検知率 (%)")]).toBe("100.0");
    expect(zscore[at("検知した異常区間")]).toBe("1 / 1");
    expect(zscore[at("F1")]).toBe("0.800");
    expect(zscore[at("区間 F1")]).toBe("0.800");
    expect(at("区間 F1")).toBe(at("F1") + 1);
    expect(lof[at("F1")]).toBe("");
  });

  it("leaves the evaluation columns out without a ground truth", () => {
    expect(summaryCsv(input())).not.toContain("検知遅れ");
  });

  it("states the ground truth in the HTML report and shows the delay", () => {
    const html = htmlReport(withTruth());
    expect(html).toContain("評価の条件");
    expect(html).toContain("3点目以降を異常");
    expect(html).toContain("予兆以上");
    expect(html).toContain("<th>検知遅れ</th>");
  });

  it("adds the ground truth to the time-series CSV", () => {
    const [head, ...rows] = pointsCsv(withTruth()).replace("\uFEFF", "").trim().split("\r\n").map((l) => l.split(","));
    const at = head.indexOf("truth");
    expect(at).toBeGreaterThan(0);
    expect(rows.map((r) => r[at])).toEqual(["0", "0", "0", "1", "1"]);
  });
});
