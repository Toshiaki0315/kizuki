// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { CrossReport } from "../lib/crossEval";
import { buildCrossPanel, type CrossPanelInput } from "../ui/crossPanel";

const samples = [
  { path: "/a.csv", file_name: "ファン-振動(正解付き).csv", machine: "ファン", kind: "振動(正解付き)" },
  { path: "/b.csv", file_name: "ポンプ-圧力(正解付き).csv", machine: "ポンプ", kind: "圧力(正解付き)" },
  { path: "/c.csv", file_name: "ロボ-電流.csv", machine: "ロボ", kind: "電流" },
];

const run = (name: string) => ({ path: `/${name}`, name, gt: { kind: "onset" as const, index: 5 }, train: { start: 0, end: 3 }, results: {} });

const report: CrossReport = {
  runs: [run("ファン-振動"), run("ポンプ-圧力")],
  skipped: ["ロボ-電流"],
  rows: [
    {
      methodId: "zscore",
      cells: [{ autoF1: 0.9, bestF1: 0.95, transferF1: 0.9 }, { autoF1: 0.8, bestF1: 0.9, transferF1: 0.7 }],
      meanAuto: 0.85, minAuto: 0.8, spread: 0.1, meanBest: 0.925, meanTransfer: 0.8, verdict: "stable",
    },
    {
      methodId: "lof",
      cells: [{ autoF1: 0.7, bestF1: 0.8, transferF1: 0.2 }, null],
      meanAuto: 0.7, minAuto: 0.7, spread: 0, meanBest: 0.8, meanTransfer: 0.2, verdict: null,
    },
  ],
  summary: { datasets: 2, meanAuto: 0.78, meanBest: 0.86, meanTransfer: 0.5 },
};

function input(over: Partial<CrossPanelInput> = {}): CrossPanelInput {
  return {
    samples,
    selected: ["/a.csv", "/b.csv"],
    locale: "ja",
    busy: false,
    canRun: true,
    levelText: "予兆以上",
    progress: null,
    report: null,
    nameOf: (id) => ({ zscore: "Zスコア法", lof: "LOF" })[id] ?? id,
    onToggle: vi.fn(),
    onRun: vi.fn(),
    ...over,
  };
}

const boxes = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLInputElement>(".cross-datasets input[type=checkbox]")];
const runButton = (panel: HTMLElement) => panel.querySelector<HTMLButtonElement>(".cross-run")!;

describe("buildCrossPanel", () => {
  it("lists every sample with the chosen ones ticked and reports toggles", () => {
    const props = input();
    const panel = buildCrossPanel(props);
    expect(boxes(panel).map((b) => b.checked)).toEqual([true, true, false]);
    expect(panel.querySelector(".cross-datasets")?.textContent).toContain("ロボ-電流");
    boxes(panel)[2].checked = true;
    boxes(panel)[2].dispatchEvent(new Event("change"));
    expect(props.onToggle).toHaveBeenCalledWith("/c.csv", true);
  });

  it("runs only with two datasets or more, and not while busy", () => {
    const props = input();
    runButton(buildCrossPanel(props)).click();
    expect(props.onRun).toHaveBeenCalledOnce();
    expect(runButton(buildCrossPanel(input({ selected: ["/a.csv"] }))).disabled).toBe(true);
    expect(runButton(buildCrossPanel(input({ busy: true }))).disabled).toBe(true);
    expect(runButton(buildCrossPanel(input({ canRun: false }))).disabled).toBe(true);
    expect(buildCrossPanel(input({ selected: ["/a.csv"] })).textContent).toContain("2 つ以上");
  });

  it("shows the progress panel while running", () => {
    const progress = document.createElement("div");
    progress.className = "progress-panel";
    expect(buildCrossPanel(input({ progress })).querySelector(".progress-panel")).toBe(progress);
  });

  it("shows a hint before the first run", () => {
    const panel = buildCrossPanel(input());
    expect(panel.querySelector("table")).toBeNull();
    expect(panel.querySelector(".cross-empty")).not.toBeNull();
  });

  it("tabulates F1 per dataset, the spread and the verdict for each method", () => {
    const panel = buildCrossPanel(input({ report }));
    const head = [...panel.querySelectorAll("thead th")].map((th) => th.textContent);
    expect(head.slice(1, 3)).toEqual(["ファン-振動", "ポンプ-圧力"]);
    const rows = [...panel.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
    expect(rows[0]).toEqual(["Zスコア法", "0.90", "0.80", "0.85", "0.80", "0.10", "安定", "0.93", "0.80"]);
    expect(rows[1]).toEqual(["LOF", "0.70", "—", "0.70", "0.70", "0.00", "—", "0.80", "0.20"]);
    const cell = panel.querySelector<HTMLTableCellElement>("tbody td.f1-hi");
    expect(cell?.textContent).toBe("0.90");
    expect(panel.querySelector("tbody td.f1-mid")?.textContent).toBe("0.70");
  });

  it("explains the overfitting gap and names the datasets left out", () => {
    const text = buildCrossPanel(input({ report })).textContent ?? "";
    expect(text).toContain("0.86");
    expect(text).toContain("0.50");
    expect(text).toContain("0.78");
    expect(text).toContain("ロボ-電流");
  });

  it("speaks English too", () => {
    const panel = buildCrossPanel(input({ locale: "en", report }));
    expect(panel.textContent).toContain("Stable");
    expect(panel.textContent).toContain("Run on the chosen datasets");
  });
});
