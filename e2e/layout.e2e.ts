// Layout checks at the smallest window size (tauri.conf.json minWidth x minHeight), in both
// languages and on every tab: what would otherwise be looked at by hand on a small Mac screen.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { ROOT } from "./backend";
import { expect, openApp, test } from "./fixtures";

const window = JSON.parse(readFileSync(join(ROOT, "src-tauri", "tauri.conf.json"), "utf8")).app.windows[0];
const MIN = { width: window.minWidth as number, height: window.minHeight as number };

/**
 * What is wrong with the layout as shown now:
 * - the page itself scrolls sideways;
 * - a button, tab or badge wraps onto a second line, or its text is cut off;
 * - a control sticks out of the window (unless it is inside a box that scrolls sideways).
 * Text cut off on purpose (`text-overflow: ellipsis`) is fine.
 */
function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) problems.push(`page scrolls sideways (${doc.scrollWidth} > ${doc.clientWidth})`);

    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    const name = (el: Element) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")} "${(el.textContent ?? "").trim().slice(0, 30)}"`;
    const scrollsSideways = (el: Element) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if ((o === "auto" || o === "scroll") && p !== document.body && p !== doc) return true;
      }
      return false;
    };

    for (const el of document.querySelectorAll("button, .tab, .badge, .train-badge, label, select")) {
      if (!visible(el)) continue;
      const style = getComputedStyle(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top / 4)));
      const isButton = el.matches("button, .tab, .badge, .train-badge");
      if (isButton && lines.size > 1) problems.push(`wraps: ${name(el)}`);
      if (isButton && style.textOverflow !== "ellipsis" && el.scrollWidth > el.clientWidth + 1) problems.push(`text cut off: ${name(el)}`);
      const r = el.getBoundingClientRect();
      if ((r.right > innerWidth + 1 || r.left < -1) && !scrollsSideways(el)) problems.push(`outside the window: ${name(el)}`);
    }
    return problems;
  });
}

const tab = (label: RegExp) => `.tabs .tab >> text=${label.source}`;

/** All the screens of the app at the smallest size, with results and a ground truth shown. */
async function checkEveryScreen(page: Page, locale: "ja" | "en"): Promise<void> {
  await page.setViewportSize(MIN);
  const L = locale === "ja"
    ? { labeled: "冷却ファン-軸受振動(正解付き).csv", signal: /波形/, matrix: /手法比較/, cross: /データセット横断/, guide: /手法解説/, runAll: /すべての手法/ }
    : { labeled: "冷却ファン-軸受振動(正解付き).csv", signal: /Signal/, matrix: /Comparison/, cross: /Across/, guide: /Guide/, runAll: /Run all/ };

  // The tabs share one line.
  const tops = await page.locator(".tabs .tab").evaluateAll((tabs) => tabs.map((t) => Math.round(t.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);

  // Signal tab with a ground truth, one result and the threshold suggestion.
  const option = await page.locator(".sample-select option", { hasText: L.labeled }).getAttribute("value");
  await page.locator(".sample-select").selectOption(option!);
  await expect(page.locator(".busy")).toBeHidden();
  await page.locator(".method-picker button").click();
  await expect(page.locator(".thr-suggest")).toBeVisible();
  await expect(page.locator(".busy")).toBeHidden();
  expect(await layoutProblems(page), "signal tab").toEqual([]);

  await page.locator(tab(L.matrix)).click();
  await page.locator("button", { hasText: L.runAll }).click();
  await expect(page.locator("table.matrix tbody tr")).toHaveCount(20, { timeout: 120_000 });
  await expect(page.locator(".busy")).toBeHidden({ timeout: 120_000 });
  expect(await layoutProblems(page), "matrix tab").toEqual([]);

  await page.locator(tab(L.cross)).click();
  await page.locator(".cross-run").click();
  await expect(page.locator(".cross-table tbody tr")).toHaveCount(20, { timeout: 120_000 });
  await expect(page.locator(".busy")).toBeHidden();
  expect(await layoutProblems(page), "cross tab").toEqual([]);

  await page.locator(tab(L.guide)).click();
  expect(await layoutProblems(page), "guide tab").toEqual([]);

  await page.locator(".icon-btn").click();
  await expect(page.locator("[role=dialog]")).toBeVisible();
  expect(await layoutProblems(page), "settings dialog").toEqual([]);
}

test("the smallest window shows every screen without clipping (Japanese)", async ({ app }) => {
  test.setTimeout(300_000);
  await checkEveryScreen(app, "ja");
});

test("the smallest window shows every screen without clipping (English)", async ({ page, backend }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => localStorage.setItem("kizuki.locale", "en"));
  await openApp(page, backend);
  await expect(page.locator(".train-badge")).not.toBeEmpty();
  await expect(page.locator(".busy")).toBeHidden();
  await checkEveryScreen(page, "en");
});

test("the layout check notices a clipped button", async ({ app }) => {
  // Guards the check itself: a button forced narrower than its text must be reported.
  await app.setViewportSize(MIN);
  await app.locator(".method-picker button").evaluate((b) => {
    b.setAttribute("style", "width: 30px; white-space: normal");
  });
  expect((await layoutProblems(app)).some((p) => p.startsWith("wraps:"))).toBe(true);
});

test.describe("on a Retina screen", () => {
  test.use({ deviceScaleFactor: 2 });

  test("charts and sparklines are drawn at the screen's full resolution", async ({ app }) => {
    await app.locator(".method-picker button").click();
    await expect(app.locator(".threshold-card")).not.toHaveClass(/disabled/);
    const charts = await app.locator(".chart canvas").evaluateAll((cs) =>
      (cs as HTMLCanvasElement[]).map((c) => ({ px: c.width, css: c.getBoundingClientRect().width })),
    );
    expect(charts.length).toBeGreaterThanOrEqual(2);
    for (const c of charts) expect(Math.abs(c.px - 2 * c.css)).toBeLessThanOrEqual(2);

    await app.locator(".tabs .tab", { hasText: "手法比較マトリクス" }).click();
    const spark = await app.locator("canvas.sparkline").first().evaluate((c: HTMLCanvasElement) => ({
      px: c.width,
      css: c.getBoundingClientRect().width,
    }));
    expect(spark.px).toBe(2 * spark.css);
  });
});

