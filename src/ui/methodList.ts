import { t, localized } from "../i18n";
import { groupMethods } from "../lib/groups";
import type { Locale, MethodMetadata } from "../types";
import { clear, el } from "./dom";

export interface MethodListState {
  methods: MethodMetadata[];
  selected: string[];
  active: string | null;
  locale: Locale;
}

export interface MethodListHandlers {
  onToggle(id: string, checked: boolean): void;
}

export function methodListTitle(count: number, locale: Locale): string {
  return `☷ ${count ? t(locale, "methodsTitle", { n: count }) : t(locale, "methodsTitleEmpty")}`;
}

export function renderMethodList(root: HTMLElement, state: MethodListState, handlers: MethodListHandlers): void {
  const { methods, selected, active, locale } = state;
  clear(root);
  if (methods.length === 0) {
    root.append(el("div", { class: "method-empty", text: t(locale, "methodsEmpty") }));
    return;
  }
  for (const group of groupMethods(methods)) {
    root.append(el("div", { class: "group-title", text: localized(group.label, locale) }));
    for (const m of group.items) {
      const box = el("input", {
        attrs: { type: "checkbox", value: m.id },
        on: { change: (ev) => handlers.onToggle(m.id, (ev.target as HTMLInputElement).checked) },
      });
      box.checked = selected.includes(m.id);
      const label = el("label", { class: `method-item${m.id === active ? " active" : ""}`, attrs: { "data-method": m.id } }, [
        box,
        el("span", { text: localized(m.name, locale) }),
        m.id === active ? el("span", { class: "active-mark", text: ` ${t(locale, "activeMark")}` }) : null,
      ]);
      root.append(label);
    }
  }
  root.append(
    el("div", { class: "selected-count", text: t(locale, "selectedCount", { total: methods.length, n: methods.filter((m) => selected.includes(m.id)).length }) }),
  );
}
