import { t } from "../i18n";
import type { Locale } from "../types";
import { el } from "./dom";

export interface SettingsHandlers {
  onLocale(locale: Locale): void;
  onClose(): void;
}

const LANGUAGES: Array<[Locale, string]> = [
  ["ja", "日本語"],
  ["en", "English"],
];

/** Modal settings dialog (currently the UI language). Closes on the button, Escape or a click outside. */
export function buildSettingsDialog(state: { locale: Locale }, handlers: SettingsHandlers): HTMLElement {
  const L = state.locale;
  const choices = LANGUAGES.map(([value, label]) => {
    const radio = el("input", {
      attrs: { type: "radio", name: "kizuki-locale", value },
      on: { change: () => handlers.onLocale(value) },
    });
    radio.checked = value === L;
    return el("label", { class: "radio" }, [radio, el("span", { text: label })]);
  });
  const panel = el("div", { class: "dialog", attrs: { role: "dialog", "aria-modal": "true", "aria-labelledby": "settings-title" } }, [
    el("h2", { text: t(L, "settingsTitle"), attrs: { id: "settings-title" } }),
    el("fieldset", { class: "setting" }, [el("legend", { text: t(L, "language") }), ...choices]),
    el("div", { class: "dialog-actions" }, [el("button", { class: "btn primary", text: t(L, "close"), on: { click: () => handlers.onClose() } })]),
  ]);
  const overlay = el("div", { class: "dialog-backdrop", attrs: { tabindex: "-1" } }, [panel]);
  overlay.addEventListener("click", (ev) => {
    if (ev.target === overlay) handlers.onClose();
  });
  overlay.addEventListener("keydown", (ev) => {
    if ((ev as KeyboardEvent).key === "Escape") handlers.onClose();
  });
  return overlay;
}
