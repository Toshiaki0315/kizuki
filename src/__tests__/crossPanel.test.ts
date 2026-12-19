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
      cells: [
        { autoF1: 0.9, bestF1: 0.95, transferF1: 0.9, heldOutF1: 0.85, heldOutRule: 1.2 },
        { autoF1: 0.8, bestF1: 0.9, transferF1: 0.7, heldOutF1: 0.75, heldOutRule: 1.1 },
      ],
      meanAuto: 0.85, minAuto: 0.8, spread: 0.1, meanBest: 0.925, meanTransfer: 0.8, meanHeldOut: 0.8, rule: 1.25, verdict: "stable",
    },
    {
      methodId: "lof",
      cells: [{ autoF1: 0.7, bestF1: 0.8, transferF1: 0.2, heldOutF1: 0.3, heldOutRule: null }, null],
      meanAuto: 0.7, minAuto: 0.7, spread: 0, meanBest: 0.8, meanTransfer: 0.2, meanHeldOut: 0.3, rule: null, verdict: null,
    },
  ],
  summary: { datasets: 2, meanAuto: 0.78, meanBest: 0.86, meanTransfer: 0.5, meanHeldOut: 0.55 },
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
    added: [],
    apply: null,
    onApply: vi.fn(),
    onToggle: vi.fn(),
    onRun: vi.fn(),
    onAdd: vi.fn(),
    onRemove: vi.fn(),
    ...over,
  };
}

const boxes = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLInputElement>(".cross-datasets input[type=checkbox]")];
const runButton = (panel: HTMLElement) => panel.querySelector<HTMLButtonElement>(".cross-run")!;

describe("buildCrossPanel", () => {
  it("adds the user's own CSV files, which can be taken off the list again", () => {
    const mine = { path: "/mine/x.csv", file_name: "x.csv", machine: "", kind: "" };
    const props = input({ samples: [...samples, mine], added: [mine.path] });
    const panel = buildCrossPanel(props);
    // Only the added file has a remove button, and it names the file's folder as a tooltip.
    const remove = [...panel.querySelectorAll<HTMLButtonElement>(".cross-remove")];
    expect(remove).toHaveLength(1);
    expect(remove[0].closest(".cross-dataset")?.getAttribute("title")).toBe("/mine/x.csv");
    remove[0].click();
    expect(props.onRemove).toHaveBeenCalledWith("/mine/x.csv");
    const add = panel.querySelector<HTMLButtonElement>(".cross-add")!;
    expect(add.textContent).toContain("CSV");
    add.click();
    expect(props.onAdd).toHaveBeenCalled();
    // Not while a run is going on.
    const busy = buildCrossPanel(input({ samples: [...samples, mine], added: [mine.path], busy: true }));
    expect(busy.querySelector<HTMLButtonElement>(".cross-add")!.disabled).toBe(true);
    expect(busy.querySelector<HTMLButtonElement>(".cross-remove")!.disabled).toBe(true);
  });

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
    expect(rows[0]).toEqual(["Zスコア法", "0.90", "0.80", "0.85", "0.80", "0.10", "安定", "0.93", "0.80", "0.80", "×1.25"]);
    expect(rows[1]).toEqual(["LOF", "0.70", "—", "0.70", "0.70", "0.00", "—", "0.80", "0.20", "0.30", "—"]);
    expect(head.at(-2)).toBe("他のデータで決めた値");
    expect(head.at(-1)).toBe("決めた位置");
    const cell = panel.querySelector<HTMLTableCellElement>("tbody td.f1-hi");
    expect(cell?.textContent).toBe("0.90");
    expect(panel.querySelector("tbody td.f1-mid")?.textContent).toBe("0.70");
  });

  it("explains the overfitting gap, how to choose honestly, and names the datasets left out", () => {
    const panel = buildCrossPanel(input({ report }));
    const text = panel.textContent ?? "";
    expect(panel.querySelector(".cross-heldout")?.textContent).toContain("0.55");
    expect(panel.querySelector(".cross-heldout")?.textContent).toContain("一つ抜き");
    expect(text).toContain("0.86");
    expect(text).toContain("0.50");
    expect(text).toContain("0.78");
    expect(text).toContain("ロボ-電流");
  });

  it("applies the chosen positions to the open data's results", () => {
    const onApply = vi.fn();
    const panel = buildCrossPanel(input({ report, apply: { fileName: "ロボ-電流.csv", methods: 2, included: false }, onApply }));
    const box = panel.querySelector(".cross-apply")!;
    expect(box.textContent).toContain("ロボ-電流.csv");
    const button = box.querySelector("button")!;
    expect(button.textContent).toBe("開いているデータに適用");
    button.click();
    expect(onApply).toHaveBeenCalled();

    // The open data is one of the datasets: say its own answers are not used.
    const included = buildCrossPanel(input({ report, apply: { fileName: "ファン-振動(正解付き).csv", methods: 2, included: true } }));
    expect(included.querySelector(".cross-apply")?.textContent).toContain("除いて");

    // Nothing has run on the open data yet.
    const none = buildCrossPanel(input({ report, apply: { fileName: "ロボ-電流.csv", methods: 0, included: false } }));
    expect(none.querySelector<HTMLButtonElement>(".cross-apply button")!.disabled).toBe(true);
    expect(none.querySelector(".cross-apply")?.textContent).toContain("実行すると");
    expect(buildCrossPanel(input({ report, busy: true, apply: { fileName: "x.csv", methods: 2, included: false } })).querySelector<HTMLButtonElement>(".cross-apply button")!.disabled).toBe(true);
    // Without open data there is nothing to apply to.
    expect(buildCrossPanel(input({ report })).querySelector(".cross-apply")).toBeNull();
  });

  it("speaks English too", () => {
    const panel = buildCrossPanel(input({ locale: "en", report }));
    expect(panel.textContent).toContain("Stable");
    expect(panel.textContent).toContain("Run on the chosen datasets");
  });
});
