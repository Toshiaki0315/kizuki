import { t, type MessageKey } from "../i18n";
import type { CrossReport, CrossRow, Verdict } from "../lib/crossEval";
import type { Locale, SampleFile } from "../types";
import { el } from "./dom";

export interface CrossPanelInput {
  /** The datasets offered: the samples, then the user's own CSV files. */
  samples: ReadonlyArray<SampleFile>;
  /** Paths of the CSV files the user added (they can be taken off the list). */
  added: ReadonlyArray<string>;
  /** Paths of the chosen datasets. */
  selected: ReadonlyArray<string>;
  locale: Locale;
  busy: boolean;
  /** The Python engine is ready and there are methods to run. */
  canRun: boolean;
  /** What counts as a detection, as worded in the sidebar. */
  levelText: string;
  progress: HTMLElement | null;
  report: CrossReport | null;
  nameOf: (methodId: string) => string;
  onToggle: (path: string, on: boolean) => void;
  onRun: () => void;
  onAdd: () => void;
  onRemove: (path: string) => void;
  /**
   * The open data, to apply the chosen positions to: its file name, how many methods have results
   * there and whether it is one of the datasets. Null without open data.
   */
  apply: { fileName: string; methods: number; included: boolean } | null;
  onApply: () => void;
}

const VERDICT_KEY: Record<Verdict, MessageKey> = {
  stable: "verdictStable",
  dataDependent: "verdictDataDependent",
  weak: "verdictWeak",
};

const fmt = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toFixed(2));

/** Colour an F1 cell by how good it is. */
const f1Class = (v: number | null | undefined) => (v === null || v === undefined ? "" : v >= 0.8 ? "f1-hi" : v >= 0.5 ? "f1-mid" : "f1-lo");

const sampleLabel = (s: SampleFile) => s.file_name.replace(/\.csv$/i, "");

function datasetList(input: CrossPanelInput): HTMLElement {
  const items = input.samples.map((s) => {
    const box = el("input", { attrs: { type: "checkbox" } });
    box.checked = input.selected.includes(s.path);
    box.disabled = input.busy;
    box.addEventListener("change", () => input.onToggle(s.path, box.checked));
    if (!input.added.includes(s.path)) return el("label", { class: "cross-dataset" }, [box, el("span", { text: sampleLabel(s) })]);
    const remove = el("button", { class: "cross-remove", text: "×", attrs: { title: t(input.locale, "crossRemove"), "aria-label": t(input.locale, "crossRemove") } });
    remove.disabled = input.busy;
    remove.addEventListener("click", (ev) => {
      ev.preventDefault();
      input.onRemove(s.path);
    });
    return el("label", { class: "cross-dataset added", attrs: { title: s.path } }, [box, el("span", { text: sampleLabel(s) }), remove]);
  });
  const add = el("button", { class: "btn small cross-add", text: t(input.locale, "crossAdd"), on: { click: () => input.onAdd() } });
  add.disabled = input.busy;
  return el("fieldset", { class: "cross-datasets" }, [el("legend", { text: t(input.locale, "crossDatasets") }), ...items, add]);
}

function tableRow(row: CrossRow, input: CrossPanelInput): HTMLTableRowElement {
  const L = input.locale;
  const td = (v: number | null | undefined, colour = true) => el("td", { class: colour ? f1Class(v) : "", text: fmt(v) });
  return el("tr", {}, [
    el("td", { text: input.nameOf(row.methodId) }),
    ...row.cells.map((c) => td(c?.autoF1)),
    td(row.meanAuto),
    td(row.minAuto),
    td(row.spread, false),
    el("td", { class: row.verdict ? `verdict-${row.verdict}` : "", text: row.verdict ? t(L, VERDICT_KEY[row.verdict]) : "—" }),
    td(row.meanBest),
    td(row.meanTransfer),
    td(row.meanHeldOut),
    el("td", { text: row.rule === null ? "—" : `×${row.rule.toFixed(2).replace("-", "−")}` }),
  ]);
}

function reportView(report: CrossReport, input: CrossPanelInput): HTMLElement[] {
  const L = input.locale;
  const head = [
    t(L, "colMethod"),
    ...report.runs.map((r) => r.name),
    t(L, "crossColMean"),
    t(L, "crossColMin"),
    t(L, "crossColSpread"),
    t(L, "crossColVerdict"),
    t(L, "crossColTuned"),
    t(L, "crossColTransfer"),
    t(L, "crossColHeldOut"),
    t(L, "crossColRule"),
  ];
  const { meanBest, meanTransfer, meanAuto, meanHeldOut } = report.summary;
  const parts: Array<HTMLElement | null> = [
    el("p", { class: "muted small eval-note", text: t(L, "crossNote", { level: input.levelText }) }),
    el("div", { class: "cross-scroll" }, [
      el("table", { class: "data-table cross-table" }, [
        el("thead", {}, [el("tr", {}, head.map((h) => el("th", { text: h })))]),
        el("tbody", {}, report.rows.map((row) => tableRow(row, input))),
      ]),
    ]),
    meanBest !== null && meanTransfer !== null
      ? el("p", { class: "cross-overfit", text: t(L, "crossOverfit", { best: fmt(meanBest), transfer: fmt(meanTransfer), auto: fmt(meanAuto) }) })
      : null,
    meanBest !== null && meanHeldOut !== null
      ? el("p", { class: "cross-heldout", text: t(L, "crossHeldOut", { heldOut: fmt(meanHeldOut), best: fmt(meanBest) }) })
      : null,
    applyBox(input),
    report.skipped.length ? el("p", { class: "muted small", text: t(L, "crossSkipped", { names: report.skipped.join(", ") }) }) : null,
  ];
  return parts.filter((n): n is HTMLElement => n !== null);
}

/** Apply the positions chosen across datasets to the open data's results. */
function applyBox(input: CrossPanelInput): HTMLElement | null {
  const target = input.apply;
  if (!target) return null;
  const L = input.locale;
  const button = el("button", { class: "btn small", text: t(L, "crossApply"), on: { click: () => input.onApply() } });
  button.disabled = input.busy || target.methods === 0;
  const notes = [
    t(L, "crossApplyIntro", { file: target.fileName }),
    target.included ? t(L, "crossApplyIncluded") : null,
    target.methods === 0 ? t(L, "crossApplyNone") : null,
  ].filter((n): n is string => n !== null);
  return el("div", { class: "row small cross-apply" }, [el("span", { text: notes.join(" ") }), button]);
}

/** "Across datasets" tab: choose labeled datasets, run every method on each, compare F1. */
export function buildCrossPanel(input: CrossPanelInput): HTMLElement {
  const L = input.locale;
  const enough = input.selected.length >= 2;
  const run = el("button", { class: "btn primary cross-run", text: `▶ ${t(L, "crossRun")}`, on: { click: () => input.onRun() } });
  run.disabled = input.busy || !input.canRun || !enough;
  return el("div", { class: "card" }, [
    el("div", { class: "panel-head" }, [el("div", { class: "panel-title", text: t(L, "crossTitle") }), run]),
    el("p", { class: "muted small", text: t(L, "crossIntro") }),
    datasetList(input),
    enough ? null : el("p", { class: "muted small", text: t(L, "crossNeedTwo") }),
    input.progress,
    ...(input.report ? reportView(input.report, input) : [el("p", { class: "muted cross-empty", text: t(L, "crossEmpty") })]),
  ]);
}
