import type { Locale } from "../types";

const LOCALE_KEY = "kizuki.locale";

/** UI language chosen in the settings dialog; Japanese until the user picks another. */
export function loadLocale(): Locale {
  try {
    return globalThis.localStorage?.getItem(LOCALE_KEY) === "en" ? "en" : "ja";
  } catch {
    return "ja";
  }
}

export function saveLocale(locale: Locale): void {
  try {
    globalThis.localStorage?.setItem(LOCALE_KEY, locale);
  } catch {
    // Storage can be unavailable; the choice then lasts until the app quits.
  }
}

const CROSS_KEY = "kizuki.crossDatasets";

/** CSV files the user added to the evaluation across datasets (paths), kept between launches. */
export function loadCrossExtra(): string[] {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(CROSS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string" && p !== "") : [];
  } catch {
    return [];
  }
}

export function saveCrossExtra(paths: string[]): void {
  try {
    globalThis.localStorage?.setItem(CROSS_KEY, JSON.stringify(paths));
  } catch {
    // As with the language: remembered until the app quits.
  }
}
