import { t, localized } from "../i18n";
import { evaluateResult, type ThresholdOverrides } from "../lib/derive";
import { formatCount, formatMs } from "../lib/format";
import type { Locale, MethodMetadata, MethodResult } from "../types";
import { el } from "./dom";

export interface SummaryInput {
  results: MethodResult[];
  metas: Record<string, MethodMetadata>;
  overrides: ThresholdOverrides;
  active: string | null;
  locale: Locale;
  limit: number;
  onSelect(id: string): void;
}

export function methodName(r: MethodResult, metas: Record<string, MethodMetadata>, locale: Locale): string {
  return localized(metas[r.method_id]?.name ?? r.name, locale);
}

export function buildSummaryTable(input: SummaryInput): HTMLTableElement {
  const { results, metas, overrides, active, locale, limit, onSelect } = input;
  const head = ["colMethod", "colWarning", "colAnomaly", "colFit", "colScore", "colHighlight"] as const;
  const rows = results.slice(0, limit).map((r) => {
    const name = methodName(r, metas, locale);
    const cells =
      r.status === "ok"
        ? (() => {
            const { counts } = evaluateResult(r, overrides);
            const highlight = metas[r.method_id] ? localized(metas[r.method_id].highlight, locale) : "";
            return [
              name,
              formatCount(counts.warning, locale),
              formatCount(counts.anomaly, locale),
              formatMs(r.metrics.fit_ms),
              formatMs(r.metrics.score_ms),
              highlight,
            ].map((text) => el("td", { text }));
          })()
        : [el("td", { text: name }), el("td", { class: "error-cell", text: `${t(locale, "statusError")}: ${r.error}`, attrs: { colspan: "5" } })];
    return el(
      "tr",
      { class: r.method_id === active ? "active" : "", on: { click: () => onSelect(r.method_id) } },
      cells,
    );
  });
  return el("table", { class: "data-table" }, [
    el("thead", {}, [el("tr", {}, head.map((k) => el("th", { text: t(locale, k) })))]),
    el("tbody", {}, rows),
  ]);
}
