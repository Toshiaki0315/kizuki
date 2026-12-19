import type { Locale } from "../types";

const int = new Intl.NumberFormat("en-US");

export function formatCount(n: number, locale: Locale): string {
  return locale === "ja" ? `${int.format(n)}件` : int.format(n);
}

export function formatMs(ms: number): string {
  return `${new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(ms)} ms`;
}

/** Thresholds and scores: three decimals for small values, two for large ones. */
export function formatNumber(v: number): string {
  const digits = Math.abs(v) >= 1000 ? 2 : 3;
  return new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
}
