import ja from "./i18n/ja.json";
import en from "./i18n/en.json";
import type { Locale, LocalizedText } from "./types";

export type MessageKey = keyof typeof ja;

const dictionaries: Record<Locale, Record<MessageKey, string>> = { ja, en };

export function t(locale: Locale, key: MessageKey, vars: Record<string, string | number> = {}): string {
  return dictionaries[locale][key].replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

export function localized(text: LocalizedText, locale: Locale): string {
  return text[locale];
}
