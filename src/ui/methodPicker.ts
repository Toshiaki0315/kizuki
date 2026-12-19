import { t, localized } from "../i18n";
import { groupMethods } from "../lib/groups";
import type { Locale, MethodMetadata, MethodResult } from "../types";
import { el } from "./dom";

export interface MethodPickerState {
  methods: MethodMetadata[];
  results: Record<string, MethodResult>;
  active: string | null;
  locale: Locale;
  busy: boolean;
  /** False until a CSV is loaded. */
  canRun: boolean;
}

export interface MethodPickerHandlers {
  onChoose(id: string): void;
  onRun(): void;
}

/** Signal tab: choose one method (grouped by family, ✓ = already run) and run it. */
export function buildMethodPicker(state: MethodPickerState, handlers: MethodPickerHandlers): HTMLElement {
  const { methods, results, active, locale: L } = state;
  const select = el("select", {
    class: "method-select",
    on: { change: (ev) => handlers.onChoose((ev.target as HTMLSelectElement).value) },
  });
  for (const group of groupMethods(methods)) {
    const options = group.items.map((m) => {
      const ran = results[m.id]?.status === "ok" ? " ✓" : "";
      return el("option", { text: `${localized(m.name, L)}${ran}`, attrs: { value: m.id } });
    });
    const optgroup = el("optgroup", {}, options);
    optgroup.label = localized(group.label, L);
    select.append(optgroup);
  }
  if (active) select.value = active;
  const run = el("button", { class: "btn primary small", text: `▶ ${t(L, "runMethod")}`, on: { click: () => handlers.onRun() } });
  run.disabled = state.busy || !state.canRun || !active;
  return el("div", { class: "method-picker" }, [el("label", { class: "muted small", text: t(L, "methodLabel") }), select, run]);
}
