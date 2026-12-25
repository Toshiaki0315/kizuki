import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRunning, SAMPLES, SETUP_COMMAND } from "./backend";
import { expect, openApp, test } from "./fixtures";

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
  // F1 by period sits next to the point-wise F1, explained on hover, and never below it here:
  // the period is one long degradation, found by every method that flags it at all.
  const head = await app.locator("table.matrix thead th").allTextContents();
  const [f1Col, periodCol] = [head.indexOf("F1"), head.indexOf("区間 F1")];
  expect(periodCol).toBe(f1Col + 1);
  await expect(app.locator("table.matrix thead th").nth(periodCol)).toHaveAttribute("title", /どこかで検知/);
  const column = async (c: number) => (await app.locator(`table.matrix tbody tr td:nth-child(${c + 1})`).allTextContents()).map(Number);
  const [pointF1, periodF1] = [await column(f1Col), await column(periodCol)];
  expect(periodF1.every((v, i) => v >= pointF1[i])).toBe(true);
  expect(periodF1.some((v, i) => v > pointF1[i])).toBe(true);
  await expect(app.locator(".eval-note")).toContainText("点目以降を異常");
  // False alarms as alarms: a run of false alarm points rings once, so never more than the points.
  const [pointsCol, runsCol] = [head.indexOf("誤検知"), head.indexOf("誤報の回数")];
  expect(runsCol).toBe(pointsCol + 1);
  await expect(app.locator("table.matrix thead th").nth(runsCol)).toHaveAttribute("title", /1回/);
  const count = async (c: number) => (await app.locator(`table.matrix tbody tr td:nth-child(${c + 1})`).allTextContents()).map((v) => Number(v.replace(/[^\d]/g, "")));
  const [points, runs] = [await count(pointsCol), await count(runsCol)];
  expect(runs.every((v, i) => v <= points[i] && (v > 0) === (points[i] > 0))).toBe(true);
  expect(runs.some((v, i) => v < points[i])).toBe(true);

  // The signal tab shows the same evaluation for the chosen method.
  await app.locator("table.matrix tbody tr").first().click();
  await expect(app.locator(".thr-eval")).toContainText("評価:");
  await expect(app.locator(".thr-eval")).toContainText("区間 F1");
  await expect(app.locator(".thr-eval")).toContainText("回)");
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
  const suggest = app.locator(".thr-suggest-point");
  await expect(suggest).toContainText("正解に合わせた参考値: 予兆閾値");
  const promised = (await suggest.textContent())?.match(/F1 (\d\.\d\d)/)?.[1];
  await suggest.locator("button").click();
  await expect(suggest.locator("button")).toHaveText("適用中");
  await expect(app.locator(".thr-eval")).toContainText(`・F1 ${promised}`);
  await app.locator('button:has-text("自動値に戻す")').click();
  await expect(suggest.locator("button")).toHaveText("この値にする");

  // The same by period F1, with its own button.
  const byPeriod = app.locator(".thr-suggest-event");
  await expect(byPeriod).toContainText("区間 F1 で選ぶと: 予兆閾値");
  const periodPromised = (await byPeriod.textContent())?.match(/区間 F1 (\d\.\d\d)/)?.[1];
  await byPeriod.locator("button").click();
  await expect(byPeriod.locator("button")).toHaveText("適用中");
  await expect(app.locator(".thr-eval")).toContainText(`区間 F1 ${periodPromised}`);
});

test("every method is evaluated across the labeled samples, with the overfitting gap", async ({ app }) => {
  test.setTimeout(180_000);
  const before = await app.locator(".sample-select").inputValue();
  // A result on the open data, to apply the chosen positions to later.
  await app.locator(".method-picker button").click();
  const warning = app.locator(".thr-control").first().locator("input[type=number]");
  await expect(warning).toBeEnabled();
  const autoWarning = await warning.inputValue();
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
  // The honest way: a rule chosen on the other datasets only (leave one out), tried on each.
  await expect(app.locator(".cross-table thead th").nth(-2)).toHaveText("他のデータで決めた値");
  await expect(app.locator(".cross-table thead th").last()).toHaveText("決めた位置");
  await expect(app.locator(".cross-table tbody tr td:last-child").first()).toHaveText(/^×\d+\.\d\d$/);
  const honest = (await app.locator(".cross-heldout").textContent()) ?? "";
  expect(honest).toContain("一つ抜き交差検証");
  const [heldOut] = [...honest.matchAll(/(\d\.\d\d)/g)].map((m) => Number(m[1]));
  expect(heldOut).toBeLessThanOrEqual(best);

  // The chosen positions become the open data's thresholds (it is not one of the datasets).
  const apply = app.locator(".cross-apply");
  await expect(apply).toContainText("CNCフライス盤-振動.csv");
  await expect(apply).not.toContainText("除いて");
  await apply.locator("button").click();
  await expect(app.locator(".banner.info")).toContainText("1 手法のしきい値");
  await app.locator(tab("波形・スコア分析")).click();
  await expect(warning).not.toHaveValue(autoWarning);
  await app.locator(tab("データセット横断評価")).click();

  // Fewer than two datasets cannot be compared; the open CSV was left alone.
  const checked = app.locator(".cross-datasets input:checked");
  // Each change redraws the list, so click rather than uncheck (which checks the old element).
  while ((await checked.count()) > 1) await checked.first().click();
  await expect(checked).toHaveCount(1);
  await expect(app.locator(".cross-run")).toBeDisabled();
  expect(await app.locator(".sample-select").inputValue()).toBe(before);
});

test("your own labeled CSV can be added to the evaluation across datasets, and taken off again", async ({ app, backend }) => {
  test.setTimeout(180_000);
  const mine = join(backend.outDir, "自社ライン-振動.csv");
  copyFileSync(join(SAMPLES, "冷却ファン-軸受振動(正解付き).csv"), mine);
  await app.locator('.tabs .tab:has-text("データセット横断評価")').click();
  const list = app.locator(".cross-datasets");
  // Keep one sample, then add the file: it is chosen at once.
  const checked = list.locator("input:checked");
  while ((await checked.count()) > 1) await checked.first().click();
  backend.nextOpen = mine;
  await list.locator(".cross-add").click();
  const added = list.locator(".cross-dataset.added");
  await expect(added).toHaveText(/自社ライン-振動/);
  await expect(added.locator("input")).toBeChecked();
  await expect(checked).toHaveCount(2);

  await app.locator(".cross-run").click();
  await expect(app.locator(".cross-table tbody tr")).toHaveCount(20, { timeout: 150_000 });
  await expect(app.locator(".cross-table thead th").nth(2)).toHaveText("自社ライン-振動");

  // Remembered on the next launch; taken off, it stays off.
  await app.reload();
  await app.locator('.tabs .tab:has-text("データセット横断評価")').click();
  await expect(added).toHaveCount(1);
  await added.locator(".cross-remove").click();
  await expect(added).toHaveCount(0);
  await app.reload();
  await app.locator('.tabs .tab:has-text("データセット横断評価")').click();
  await expect(app.locator(".cross-datasets .cross-dataset")).toHaveCount(33);
  expect(existsSync(mine)).toBe(true);
});

test("the evaluation across datasets can be cancelled, and stops Python", async ({ app, backend }) => {
  backend.streamDelayMs = 300;
  await app.locator('.tabs .tab:has-text("データセット横断評価")').click();
  await app.locator(".cross-run").click();
  const progress = app.locator(".tab-body:not(.hidden) .progress-panel");
  await expect(progress).toContainText(/[1-9]\d* \/ 60 手法 完了/);
  // The dataset being evaluated is named with the method.
  await expect(progress.locator(".progress-current")).toContainText(/実行中: .+-.+: .+/);
  await progress.locator('button:has-text("中止")').click();
  await expect(app.locator(".banner.info")).toContainText("データセット横断評価を中止しました");
  await expect(progress).toBeHidden();
  await expect(app.locator(".cross-table")).toHaveCount(0);
  await expect(app.locator(".cross-run")).toBeEnabled();
  // Every Python run started for it has ended.
  expect(backend.streamPids.length).toBeGreaterThan(0);
  await expect.poll(() => backend.streamPids.filter(isRunning)).toEqual([]);
  // The comparison matrix does not show the run as its own.
  await app.locator('.tabs .tab:has-text("手法比較マトリクス")').click();
  await expect(app.locator(".progress-panel")).toHaveCount(0);
});

test("without the Python environment, the setup steps are shown until it is ready", async ({ page, backend }) => {
  // Record what is copied: reading the real clipboard needs a permission WebKit cannot grant.
  await page.addInitScript(() => {
    const copied: string[] = [];
    Object.assign(window, { __copied: copied });
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => void copied.push(text) } });
  });
  backend.pythonMissing = "python-env が見つかりません";
  await openApp(page, backend);
  const setup = page.locator(".setup-panel");
  await expect(setup).toBeVisible();
  await expect(setup.locator(".setup-reason")).toContainText("python-env が見つかりません");
  await expect(setup.locator(".setup-command")).toHaveText(SETUP_COMMAND);
  // Nothing else is shown or loaded meanwhile.
  await expect(page.locator(".tab-body:not(.hidden)")).toHaveCount(0);
  await setup.locator('button:has-text("コピー")').click();
  await expect(page.locator(".banner.info")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual([SETUP_COMMAND]);

  // Still missing: the panel stays. Once set up, "check again" loads the app.
  expect(backend.pythonChecks).toBe(1);
  await setup.locator('button:has-text("再確認")').click();
  await expect.poll(() => backend.pythonChecks).toBe(2);
  await expect(setup).toBeVisible();
  backend.pythonMissing = null;
  await setup.locator('button:has-text("再確認")').click();
  await expect(setup).toBeHidden();
  await expect(page.locator(".train-badge")).toHaveText("自動推定");
  await expect(page.locator(".sample-select")).toHaveValue(/CNCフライス盤-振動\.csv$/);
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

test("work left unsaved when the app ends without asking is offered back on the next launch", async ({ app, backend }) => {
  const threshold = app.locator(".threshold-card");
  // A fresh start with nothing left over asks nothing and writes nothing.
  expect(backend.messages).toEqual([]);
  expect(backend.recovery).toBeNull();

  // Unsaved work is written to the recovery file shortly after it changes.
  await app.locator(".method-picker button").click();
  await expect(threshold).not.toHaveClass(/disabled/);
  await expect.poll(() => backend.recovery, { timeout: 10_000 }).not.toBeNull();
  // The settings and the result are kept apart: moving a threshold rewrites only the settings.
  await expect.poll(() => backend.recovery?.results.zscore).toBeDefined();
  expect(JSON.parse(backend.recovery!.results.zscore).status).toBe("ok");
  expect(JSON.parse(backend.recovery!.work).recovery_results).toEqual(["zscore"]);
  const written = backend.recoveryWrites.length;
  await app.locator(".threshold-card input.num").first().fill("2.5");
  await app.locator(".threshold-card input.num").first().press("Enter");
  await expect.poll(() => backend.recoveryWrites.length, { timeout: 10_000 }).toBeGreaterThan(written);
  expect(backend.recoveryWrites.slice(written).map((w) => w.part)).toEqual(["work"]);

  // macOS ends the app without asking (Dock → Quit): on the next launch it is offered back.
  backend.nextMessage = "復元する";
  await app.reload();
  await expect.poll(() => backend.messages.at(-1) ?? "").toContain("保存しないまま終了した作業があります (CNCフライス盤-振動.csv、");
  await expect(app.locator(".banner.info")).toContainText("前回の作業を復元しました");
  await expect(threshold).not.toHaveClass(/disabled/);
  await expect(app.locator(".method-select option:checked")).toHaveText(/✓$/);
  // Restored, it is still unsaved, and still kept for recovery.
  await expect.poll(() => backend.unsaved).toBe(true);
  expect(backend.recovery).not.toBeNull();

  // Saving it as a project removes the recovery file.
  backend.nextSave = join(backend.outDir, "restored.kizuki");
  await app.locator('button:has-text("プロジェクトを保存…")').click();
  await expect(app.locator(".banner.info")).toContainText("保存しました");
  await expect.poll(() => backend.recovery).toBeNull();

  // "Don't restore" discards it: the app starts as usual.
  await app.locator(".train-card input[type=number]").first().fill("4");
  await app.locator(".train-card input[type=number]").first().press("Enter");
  await expect.poll(() => backend.recovery, { timeout: 10_000 }).not.toBeNull();
  backend.nextMessage = "復元しない";
  await app.reload();
  await expect.poll(() => backend.messages.filter((m) => m.includes("保存しないまま")).length).toBe(2);
  await expect.poll(() => backend.recovery).toBeNull();
  await expect(app.locator(".train-badge")).toHaveText("自動推定");
  await expect(threshold).toHaveClass(/disabled/);
});

test("left work whose CSV is away is kept until it can be restored", async ({ app, backend }) => {
  await app.locator(".method-picker button").click();
  await expect.poll(() => backend.recovery?.results.zscore, { timeout: 10_000 }).toBeDefined();
  // The CSV was on a drive that is not connected on the next launch.
  const work = JSON.parse(backend.recoveryWork!);
  work.data = { ...work.data, path: "/Volumes/usb/away.csv", file_name: "away.csv" };
  backend.recoveryWork = JSON.stringify(work);
  const left = backend.recovery;
  backend.nextMessage = "復元する";
  await app.reload();
  await expect(app.locator(".banner").first()).toContainText("/Volumes/usb/away.csv");
  await expect(app.locator(".banner").first()).toContainText("次の起動時");
  // Neither new work nor quitting touches it.
  await app.locator(".method-picker button").click();
  await expect(app.locator(".threshold-card")).not.toHaveClass(/disabled/);
  await app.waitForTimeout(2_000);
  expect(backend.recovery).toEqual(left);
  backend.nextMessage = "保存しない";
  await backend.requestLeave(app, "quit");
  await expect.poll(() => backend.left).toEqual(["quit"]);
  expect(backend.recovery).toEqual(left);
});

test("an emptied number field gets its value back", async ({ app }) => {
  const start = app.locator(".train-card input[type=number]").first();
  await start.fill("4");
  await start.press("Enter");
  await expect(app.locator(".train-badge")).toHaveText("手動");
  await start.fill("");
  await start.press("Enter");
  await expect(start).toHaveValue("4");
});

test("a method that failed on a wrong parameter can be corrected in place", async ({ app }) => {
  const update = app.locator('.threshold-card button:has-text("再計算")');
  const neighbors = app.locator('.param[name="n_neighbors"]');
  await app.locator(".method-select").selectOption("knn");
  await app.locator(".method-picker button").click();
  await expect(neighbors).toBeVisible();
  const usual = await neighbors.inputValue();
  await neighbors.fill("0");
  await update.click();
  await expect(app.locator(".chart .error-cell")).toContainText("n_neighbors");
  await expect(neighbors).toHaveValue("0");
  await neighbors.fill(usual);
  await update.click();
  await expect(app.locator(".chart .error-cell")).toHaveCount(0);
  await expect(app.locator(".thr-control input[type=number]").first()).toBeEnabled();
  await expect(neighbors).toHaveValue(usual);
});

test("quitting during a run can still save what is done", async ({ app, backend }) => {
  backend.streamDelayMs = 1_000;
  await app.locator(tab("手法比較マトリクス")).click();
  await app.locator(runAllButton).click();
  await expect(app.locator(".data-table.matrix tbody tr").first()).toBeVisible();
  backend.nextMessage = "保存…";
  backend.nextSave = join(backend.outDir, "half.kizuki");
  await backend.requestLeave(app, "quit");
  await expect.poll(() => backend.left).toEqual(["quit"]);
  const saved = JSON.parse(readFileSync(backend.nextSave, "utf8"));
  expect(Object.keys(saved.results).length).toBeGreaterThan(0);
  expect(saved.data.fingerprint).toMatch(/^[0-9a-f]{16}$/);
});

test("a project does not bring back results of a CSV whose values changed", async ({ app, backend }) => {
  const csv = join(backend.outDir, "line.csv");
  const write = (shift: number) => writeFileSync(csv, `value\n${Array.from({ length: 200 }, (_, i) => Math.sin(i) + shift).join("\n")}\n`);
  write(0);
  backend.nextOpen = csv;
  await app.locator('button:has-text("CSVを開く…")').click();
  await expect(app.locator(".chart-title").first()).toContainText("line");
  await app.locator(".method-picker button").click();
  await expect(app.locator(".threshold-card")).not.toHaveClass(/disabled/);
  const project = join(backend.outDir, "line.kizuki");
  backend.nextSave = project;
  await app.locator('button:has-text("プロジェクトを保存…")').click();
  await expect(app.locator(".banner.info")).toContainText("保存しました");
  // Overwritten with as many rows, but other values.
  write(1);
  backend.nextOpen = project;
  await app.locator('button:has-text("プロジェクトを開く…")').click();
  await expect(app.locator(".banner.info")).toContainText("保存時と違う");
  await expect(app.locator(".threshold-card")).toHaveClass(/disabled/);
});

test("quitting with Don't Save leaves nothing to restore", async ({ app, backend }) => {
  await app.locator(".method-picker button").click();
  await expect.poll(() => backend.recovery, { timeout: 10_000 }).not.toBeNull();
  backend.nextMessage = "保存しない";
  await backend.requestLeave(app, "quit");
  await expect.poll(() => backend.left).toEqual(["quit"]);
  expect(backend.recovery).toBeNull();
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
