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

/** Scroll a card to the middle of its scrolling tab. */
export function revealCard(card: HTMLElement, smooth = true): void {
  card.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
}

/**
 * All methods, grouped by family. The method chosen in the signal tab (`active`) is highlighted,
 * and a bar at the top jumps to it.
 */
export function buildGuideTab(methods: MethodMetadata[], locale: Locale, active: string | null): HTMLElement {
  let current: HTMLElement | null = null;
  const groups = groupMethods(methods).flatMap((g) => [
    el("h2", { class: "guide-group", text: localized(g.label, locale) }),
    el(
      "div",
      { class: "card-grid" },
      g.items.map((m) => {
        const card = buildMethodCard(m, locale);
        card.dataset.method = m.id;
        if (m.id === active) {
          card.classList.add("current");
          card.prepend(el("div", { class: "current-badge", text: `▶ ${t(locale, "guideCurrent")}` }));
          current = card;
        }
        return card;
      }),
    ),
  ]);
  const target = current as HTMLElement | null;
  const activeMeta = methods.find((m) => m.id === active);
  const jump =
    target && activeMeta
      ? el("div", { class: "guide-jump" }, [
          el("span", { text: `${t(locale, "guideCurrent")}: ` }),
          el("strong", { text: localized(activeMeta.name, locale) }),
          el("button", { class: "btn small", text: t(locale, "guideJump"), on: { click: () => revealCard(target) } }),
        ])
      : null;
  return el("div", { class: "guide-grid" }, [jump, ...groups]);
}
