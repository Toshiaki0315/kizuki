import { t } from "../i18n";
import type { ReportKind } from "../lib/report";
import type { Locale } from "../types";
import { el } from "./dom";

const REPORTS: Array<[ReportKind, "exportHtml" | "exportSummary" | "exportPoints"]> = [
  ["html", "exportHtml"],
  ["summary", "exportSummary"],
  ["points", "exportPoints"],
];

/** Sidebar card with the report exports; disabled until there are results. */
export function buildExportPanel(state: { locale: Locale; enabled: boolean }, handlers: { onExport(kind: ReportKind): void }): HTMLElement {
  const L = state.locale;
  const buttons = REPORTS.map(([kind, key]) => {
    const b = el("button", { class: "btn export-btn", text: t(L, key), on: { click: () => handlers.onExport(kind) } });
    b.disabled = !state.enabled;
    return b;
  });
  return el("div", { class: "card export-card" }, [
    el("div", { class: "panel-title", text: `⤓ ${t(L, "export")}` }),
    ...buttons,
    state.enabled ? null : el("div", { class: "muted small", text: t(L, "exportHint") }),
  ]);
}
