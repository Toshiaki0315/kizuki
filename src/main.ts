import ja from "./i18n/ja.json";
import en from "./i18n/en.json";
import type { Locale } from "./types";

const locale: Locale = "ja";
const dict = locale === "ja" ? ja : en;

const root = document.getElementById("app");
if (root) {
  root.innerHTML = `
    <main style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 24px;">
      <h1>${dict.appTitle}</h1>
      <p>Starter scaffold ready. Ask Claude Code to implement Phase 1 & Phase 2 from <code>TASKS.md</code>.</p>
    </main>
  `;
}
