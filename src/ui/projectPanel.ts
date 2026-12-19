import { t } from "../i18n";
import type { Locale } from "../types";
import { el } from "./dom";

/** Sidebar card to save the current work as a .kizuki project and open it again. */
export function buildProjectPanel(
  state: { locale: Locale; canOpen: boolean; canSave: boolean },
  handlers: { onOpen(): void; onSave(): void },
): HTMLElement {
  const L = state.locale;
  const open = el("button", { class: "btn export-btn", text: t(L, "projectOpen"), on: { click: () => handlers.onOpen() } });
  const save = el("button", { class: "btn export-btn", text: t(L, "projectSave"), on: { click: () => handlers.onSave() } });
  open.disabled = !state.canOpen;
  save.disabled = !state.canSave;
  return el("div", { class: "card export-card project-card" }, [
    el("div", { class: "panel-title", text: `▤ ${t(L, "project")}` }),
    open,
    save,
    el("div", { class: "muted small", text: t(L, "projectHint") }),
  ]);
}
