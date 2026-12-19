import { t } from "../i18n";
import type { Progress } from "../lib/progress";
import type { Locale } from "../types";
import { el } from "./dom";

/** "Run all methods" progress in the comparison matrix, with a cancel button. */
export function buildProgressPanel(p: Progress, locale: Locale, nameOf: (id: string) => string, onCancel: () => void): HTMLElement {
  const bar = el("progress", { class: "run-progress" });
  bar.max = p.total;
  bar.value = p.done;
  const cancel = el("button", {
    class: "btn small",
    text: t(locale, p.cancelling ? "cancelling" : "cancel"),
    on: { click: () => onCancel() },
  });
  cancel.disabled = p.cancelling;
  return el("div", { class: "progress-panel" }, [
    bar,
    el("span", { class: "small", text: t(locale, "progressText", { done: p.done, total: p.total }) }),
    el("span", { class: "muted small progress-current", text: p.current ? t(locale, "progressCurrent", { name: nameOf(p.current) }) : "" }),
    el("div", { class: "spacer" }),
    cancel,
  ]);
}
