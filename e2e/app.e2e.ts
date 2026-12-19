import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures";

const tab = (name: string) => `.tabs .tab:has-text("${name}")`;

/** Option value of a sample. macOS may return file names decomposed (NFD), so compare them normalized. */
async function sampleValue(app: import("@playwright/test").Page, fileName: string): Promise<string> {
  const values = await app.locator(".sample-select option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  const value = values.find((v) => v.normalize("NFC").endsWith(`/${fileName.normalize("NFC")}`));
  if (!value) throw new Error(`sample not found: ${fileName}`);
  return value;
}
const runAllButton = 'button:has-text("すべての手法を実行")';

test("loads the default sample and runs one method", async ({ app }) => {
  await expect(app.locator(".sample-select")).toHaveValue(/CNCフライス盤-振動\.csv$/);
  await expect(app.locator(".threshold-card")).toHaveClass(/disabled/);
  await expect(app.locator(".method-select")).toHaveValue("zscore");

  await app.locator(".method-picker button").click();
  await expect(app.locator(".threshold-card")).not.toHaveClass(/disabled/);
  await expect(app.locator(".method-select option:checked")).toHaveText(/✓$/);
  await expect(app.locator(".threshold-card")).toContainText("検知数");
  // Exports become available once there are results.
  await expect(app.locator('.export-card button:has-text("HTMLレポート")')).toBeEnabled();
});

test("thresholds change the detections without retraining, and can be reset", async ({ app }) => {
  await app.locator(".method-picker button").click();
  const warning = app.locator(".thr-control").first();
  const count = warning.locator(".thr-notes span").first();
  await expect(count).toContainText("検知数");
  const before = await count.textContent();
  const number = warning.locator("input[type=number]");
  await number.fill(String(Number(await number.inputValue()) * 3));
  await number.press("Enter");
  await expect(count).not.toHaveText(before ?? "");
  await app.locator('button:has-text("自動値に戻す")').click();
  await expect(count).toHaveText(before ?? "");
});

test("zoom buttons and dragging move both charts without resetting", async ({ app }) => {
  await app.locator(".method-picker button").click();
  const view = app.locator(".view-text");
  await expect(view).toContainText("全体");
  await app.locator('.zoom-bar button:has-text("＋")').click();
  await expect(view).toContainText("50%");
  const zoomed = await view.textContent();

  const plot = app.locator(".chart .u-over").first();
  const box = (await plot.boundingBox())!;
  await app.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  await app.mouse.down();
  await app.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2, { steps: 5 });
  await app.mouse.up();
  await expect(view).not.toHaveText(zoomed ?? "");
  await expect(view).toContainText("50%"); // moved, still zoomed in

  await app.locator('.zoom-bar button:has-text("全体表示")').click();
  await expect(view).toContainText("全体");
});

test("only the tab content scrolls; the tabs stay in view", async ({ app }) => {
  await app.locator(tab("教育・手法解説")).click();
  const body = app.locator(".tab-body:visible");
  await expect(body.locator(".method-card").first()).toBeVisible();
  const before = (await app.locator(".tabs").boundingBox())!.y;
  await body.evaluate((el) => (el.scrollTop = el.scrollHeight));
  expect((await app.locator(".tabs").boundingBox())!.y).toBe(before);
  await expect(body.locator(".method-card.current")).toContainText("Zスコア法");
});

test("running all methods shows progress and can be cancelled", async ({ app, backend }) => {
  backend.streamDelayMs = 400; // slow enough to cancel half way on any machine
  await app.locator(tab("手法比較マトリクス")).click();
  await app.locator(runAllButton).click();
  const progress = app.locator(".progress-panel");
  await expect(progress).toBeVisible();
  await expect(progress).toContainText(/[1-9]\d* \/ 20 手法 完了/);
  await progress.locator('button:has-text("中止")').click();
  await expect(app.locator(".banner.info")).toContainText("中止しました");
  await expect(progress).toBeHidden();
  const rows = await app.locator("table.matrix tbody tr").count();
  expect(rows).toBeGreaterThan(0);
  expect(rows).toBeLessThan(20);
  await expect(app.locator(runAllButton)).toBeEnabled();
});

test("all methods are compared and evaluated against a ground truth", async ({ app }) => {
  await app.locator(".truth-card input[type=checkbox]").check();
  await expect(app.locator(".truth-card .truth-value")).toContainText("点目");
  await app.locator(tab("手法比較マトリクス")).click();
  await app.locator(runAllButton).click();
  await expect(app.locator("table.matrix tbody tr")).toHaveCount(20, { timeout: 90_000 });
  await expect(app.locator(".busy")).toBeHidden({ timeout: 90_000 });
  await expect(app.locator("table.matrix thead")).toContainText("検知遅れ");
  await expect(app.locator("table.matrix td.best").first()).toBeVisible();
  await expect(app.locator(".eval-note")).toContainText("点目以降を異常");

  // The signal tab shows the same evaluation for the chosen method.
  await app.locator("table.matrix tbody tr").first().click();
  await expect(app.locator(".thr-eval")).toContainText("評価:");
});

test("a sample with a label column is evaluated against it without setting anything", async ({ app }) => {
  await app.locator(".sample-select").selectOption(await sampleValue(app, "搬送ロボット-モーター電流(正解付き).csv"));
  await expect(app.locator(".truth-card .truth-csv")).toContainText("「label」を使っています (異常区間 4個・230点)");
  await expect(app.locator(".truth-card input[type=checkbox]")).toHaveCount(0);
  // The label column is the ground truth only, not a second feature.
  await expect(app.locator(".chart").first()).not.toContainText("label");

  await app.locator(".method-picker button").click();
  await expect(app.locator(".thr-eval")).toContainText("評価:");
  await expect(app.locator(".thr-eval")).toContainText("F1");

  // The best-fit threshold, once applied, gives the F1 it promised.
  const suggest = app.locator(".thr-suggest");
  await expect(suggest).toContainText("正解に合わせた参考値: 予兆閾値");
  const promised = (await suggest.textContent())?.match(/F1 (\d\.\d\d)/)?.[1];
  await suggest.locator('button:has-text("この値にする")').click();
  await expect(suggest.locator("button")).toHaveText("適用中");
  await expect(app.locator(".thr-eval")).toContainText(`F1 ${promised}`);
  await app.locator('button:has-text("自動値に戻す")').click();
  await expect(suggest.locator("button")).toHaveText("この値にする");
});

test("every method is evaluated across the labeled samples, with the overfitting gap", async ({ app }) => {
  test.setTimeout(180_000);
  const before = await app.locator(".sample-select").inputValue();
  await app.locator('.tabs .tab:has-text("データセット横断評価")').click();
  // The three samples with a label column are chosen to start with.
  await expect(app.locator(".cross-datasets label:has(input:checked)")).toHaveCount(3);
  await expect(app.locator(".cross-datasets label:has(input:checked)").first()).toContainText("正解付き");

  await app.locator(".cross-run").click();
  await expect(app.locator(".cross-table tbody tr")).toHaveCount(20, { timeout: 150_000 });
  await expect(app.locator(".busy")).toBeHidden();
  const head = await app.locator(".cross-table thead th").allTextContents();
  expect(head.slice(1, 4).sort()).toEqual(["冷却ファン-軸受振動", "搬送ロボット-モーター電流", "油圧ユニット-作動油圧"]);
  // Sorted by mean F1, every row has a verdict, and the tuned threshold is optimistic.
  const means = (await app.locator(".cross-table tbody tr td:nth-child(5)").allTextContents()).map(Number);
  expect(means).toEqual([...means].sort((x, y) => y - x));
  await expect(app.locator(".cross-table tbody tr td:nth-child(8):text-is('—')")).toHaveCount(0);
  const note = (await app.locator(".cross-overfit").textContent()) ?? "";
  const [best, transfer] = [...note.matchAll(/(\d\.\d\d)/g)].map((m) => Number(m[1]));
  expect(best).toBeGreaterThan(transfer);

  // Fewer than two datasets cannot be compared; the open CSV was left alone.
  const checked = app.locator(".cross-datasets input:checked");
  // Each change redraws the list, so click rather than uncheck (which checks the old element).
  while ((await checked.count()) > 1) await checked.first().click();
  await expect(checked).toHaveCount(1);
  await expect(app.locator(".cross-run")).toBeDisabled();
  expect(await app.locator(".sample-select").inputValue()).toBe(before);
});

test("a project saves the work and opens it again", async ({ app, backend }) => {
  // Manual training range, a ground truth and one result.
  await app.locator(".train-card input[type=number]").first().fill("3");
  await app.locator(".train-card input[type=number]").first().press("Enter");
  await expect(app.locator(".train-badge")).toHaveText("手動");
  await app.locator(".truth-card input[type=checkbox]").check();
  await app.locator(".method-picker button").click();
  await expect(app.locator(".threshold-card")).not.toHaveClass(/disabled/);

  const projectPath = join(backend.outDir, "work.kizuki");
  backend.nextSave = projectPath;
  await app.locator('button:has-text("プロジェクトを保存…")').click();
  await expect(app.locator(".banner.info")).toContainText("保存しました");
  const saved = JSON.parse(readFileSync(projectPath, "utf8"));
  expect(saved.format).toBe("kizuki-project");
  expect(saved.train).toMatchObject({ start: 3, mode: "manual" });
  expect(saved.results.zscore.status).toBe("ok");

  // Switch to other data, then reopen the project.
  await app.locator(".sample-select").selectOption(await sampleValue(app, "プレス機-荷重.csv"));
  await expect(app.locator(".train-badge")).not.toHaveText("手動");
  backend.nextOpen = projectPath;
  await backend.menu(app, "open-project");
  await expect(app.locator(".banner.info")).toContainText("プロジェクトを開きました");
  await expect(app.locator(".sample-select")).toHaveValue(/CNCフライス盤-振動\.csv$/);
  await expect(app.locator(".train-badge")).toHaveText("手動");
  await expect(app.locator(".train-card input[type=number]").first()).toHaveValue("3");
  await expect(app.locator(".truth-card input[type=checkbox]")).toBeChecked();
  await expect(app.locator(".threshold-card")).not.toHaveClass(/disabled/);
  await expect(app.locator(".thr-eval")).toContainText("評価:");
});

test("unsaved work is kept unless the user chooses otherwise", async ({ app, backend }) => {
  const select = app.locator(".sample-select");
  const other = await sampleValue(app, "プレス機-荷重.csv");
  // Nothing done yet: another sample opens without asking.
  await select.selectOption(other);
  await expect(select).toHaveValue(other);
  await expect(app.locator(".busy")).toBeHidden();
  expect(backend.messages).toHaveLength(0);

  await app.locator(".method-picker button").click();
  await expect(app.locator(".method-select option:checked")).toHaveText(/✓$/);
  await expect.poll(() => backend.unsaved).toBe(true);

  // Cancel: the dialog is shown, and the sample and its result stay.
  backend.nextMessage = "キャンセル";
  await select.selectOption(await sampleValue(app, "CNCフライス盤-振動.csv"));
  await expect.poll(() => backend.messages.length).toBe(1);
  expect(backend.messages[0]).toContain("保存されていません");
  await expect(select).toHaveValue(other);
  await expect(app.locator(".method-select option:checked")).toHaveText(/✓$/);

  // Save: the project is written first, then the other sample opens and nothing is unsaved.
  backend.nextMessage = "保存…";
  backend.nextSave = join(backend.outDir, "kept.kizuki");
  await select.selectOption(await sampleValue(app, "CNCフライス盤-振動.csv"));
  await expect(select).toHaveValue(/CNCフライス盤-振動\.csv$/);
  expect(existsSync(backend.nextSave)).toBe(true);
  await expect.poll(() => backend.unsaved).toBe(false);

  // Close the window with a change: "Don't Save" lets the close through.
  await app.locator(".method-picker button").click();
  await expect.poll(() => backend.unsaved).toBe(true);
  backend.nextMessage = "キャンセル";
  await backend.requestLeave(app, "close");
  await expect.poll(() => backend.messages.length).toBe(3);
  expect(backend.left).toEqual([]);
  backend.nextMessage = "保存しない";
  await backend.requestLeave(app, "quit");
  await expect.poll(() => backend.left).toEqual(["quit"]);
});

test("a broken project file is reported, not loaded", async ({ app, backend }) => {
  const bad = join(backend.outDir, "bad.kizuki");
  (await import("node:fs")).writeFileSync(bad, "{not json");
  backend.nextOpen = bad;
  await backend.menu(app, "open-project");
  await expect(app.locator(".banner:not(.info)")).toContainText("プロジェクトファイルを開けません");
  await expect(app.locator(".sample-select")).toHaveValue(/CNCフライス盤-振動\.csv$/);
});

test("reports are written with the ground truth evaluation", async ({ app, backend }) => {
  await app.locator(".truth-card input[type=checkbox]").check();
  await app.locator(".method-picker button").click();
  await expect(app.locator(".threshold-card")).not.toHaveClass(/disabled/);
  const html = join(backend.outDir, "report.html");
  backend.nextSave = html;
  await app.locator('.export-card button:has-text("HTMLレポート")').click();
  await expect(app.locator(".banner.info")).toContainText("保存しました");
  expect(existsSync(html)).toBe(true);
  const text = readFileSync(html, "utf8");
  expect(text).toContain("<!DOCTYPE html>");
  expect(text).toContain("評価の条件");
});

test("the language is switched in the settings dialog and kept", async ({ app }) => {
  await app.locator(".icon-btn").click();
  await app.locator('.dialog label:has-text("English")').click();
  await app.locator('.dialog button:has-text("Close")').click();
  await expect(app.locator(".tabs")).toContainText("Comparison Matrix");
  await app.reload();
  await expect(app.locator(".train-badge")).toHaveText(/Auto/i);
});
