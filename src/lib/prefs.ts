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
