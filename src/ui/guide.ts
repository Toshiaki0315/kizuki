import { t, localized } from "../i18n";
import { groupMethods } from "../lib/groups";
import type { Locale, MethodMetadata } from "../types";
import { el } from "./dom";

function section(locale: Locale, key: "overview" | "algorithm", text: string): HTMLElement {
  return el("p", {}, [el("strong", { text: `【${t(locale, key)}】` }), text]);
}

function list(cls: string, title: string, items: string[]): HTMLElement {
  return el("div", { class: cls }, [el("strong", { text: `【${title}】` }), el("ul", {}, items.map((i) => el("li", { text: i })))]);
}

/** Educational explanation of one method (overview, algorithm, pros, cons). */
export function buildMethodCard(m: MethodMetadata, locale: Locale): HTMLElement {
  return el("article", { class: "method-card" }, [
    el("h3", { text: localized(m.name, locale) }),
    el("div", { class: "tag", text: localized(m.highlight, locale) }),
    section(locale, "overview", localized(m.summary, locale)),
    section(locale, "algorithm", localized(m.algorithm, locale)),
    list("pros", t(locale, "pros"), m.pros[locale]),
    list("cons", t(locale, "cons"), m.cons[locale]),
  ]);
}

export function buildGuideTab(methods: MethodMetadata[], locale: Locale): HTMLElement {
  return el(
    "div",
    { class: "guide-grid" },
    groupMethods(methods).flatMap((g) => [
      el("h2", { class: "guide-group", text: localized(g.label, locale) }),
      el("div", { class: "card-grid" }, g.items.map((m) => buildMethodCard(m, locale))),
    ]),
  );
}
