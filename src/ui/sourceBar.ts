import { t } from "../i18n";
import type { Locale } from "../types";
import { el } from "./dom";

export type DataSource = "csv" | "db" | "realtime";

export interface SourceBarState {
  source: DataSource;
  locale: Locale;
  busy: boolean;
  /** False until the Python environment is ready. */
  ready: boolean;
}

export interface SourceBarHandlers {
  onSource(source: DataSource): void;
  onOpen(): void;
}

const SOURCES: Array<[DataSource, "sourceCsv" | "sourceDb" | "sourceRealtime"]> = [
  ["csv", "sourceCsv"],
  ["db", "sourceDb"],
  ["realtime", "sourceRealtime"],
];

/** "Data source" selector followed by the open-CSV button, which only CSV loading enables. */
export function buildSourceBar(state: SourceBarState, handlers: SourceBarHandlers): HTMLElement {
  const L = state.locale;
  const select = el("select", {
    class: "source-select",
    on: { change: (ev) => handlers.onSource((ev.target as HTMLSelectElement).value as DataSource) },
  });
  for (const [value, key] of SOURCES) {
    const planned = value === "csv" ? "" : ` — ${t(L, "comingSoon")}`;
    select.append(el("option", { text: `${t(L, key)}${planned}`, attrs: { value } }));
  }
  select.value = state.source;
  const open = el("button", { class: "btn", text: t(L, "openFile"), on: { click: () => handlers.onOpen() } });
  open.disabled = state.source !== "csv" || state.busy || !state.ready;
  return el("div", { class: "source-box" }, [el("label", { class: "muted small", text: t(L, "sourceLabel") }), select, open]);
}
