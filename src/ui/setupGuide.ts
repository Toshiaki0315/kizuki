import { t } from "../i18n";
import type { Locale, PythonStatus } from "../types";
import { el } from "./dom";

export interface SetupActions {
  onRetry: () => void;
  onCopy: (command: string) => void;
}

/** Explains how to create the Python environment when the scripts cannot run yet. */
export function buildSetupPanel(status: PythonStatus, locale: Locale, actions: SetupActions): HTMLElement {
  const L = locale;
  const command = el("code", { class: "setup-command", text: status.setup_command });
  return el("section", { class: "setup-panel" }, [
    el("h2", { text: t(L, "setupTitle") }),
    el("p", { text: t(L, "setupIntro") }),
    el("p", { class: "setup-reason", text: `${t(L, "setupReason")}: ${status.message ?? ""}` }),
    el("ol", {}, [
      el("li", { text: t(L, "setupStep1") }),
      el("li", {}, [
        el("div", { text: t(L, "setupStep2") }),
        el("div", { class: "setup-command-row" }, [
          command,
          el("button", { class: "btn small", text: t(L, "copy"), on: { click: () => actions.onCopy(status.setup_command) } }),
        ]),
      ]),
      el("li", { text: t(L, "setupStep3") }),
    ]),
    el("button", { class: "btn primary", text: t(L, "checkAgain"), on: { click: actions.onRetry } }),
    el("p", { class: "setup-note", text: t(L, "setupNote") }),
  ]);
}
