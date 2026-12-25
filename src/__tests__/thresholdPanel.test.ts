// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { buildThresholdPanel } from "../ui/thresholdPanel";
import { ok } from "./fixtures";

function handlers() {
  return { onThreshold: vi.fn(), onReset: vi.fn(), onUpdateParams: vi.fn() };
}

const inputs = (root: HTMLElement) => [...root.querySelectorAll<HTMLInputElement>("input")];
const buttons = (root: HTMLElement) => [...root.querySelectorAll<HTMLButtonElement>("button")];

describe("buildThresholdPanel", () => {
  it("is shown but disabled until a method's anomaly scores are displayed", () => {
    const panel = buildThresholdPanel({ result: null, methodName: null, locale: "ja" }, handlers());
    expect(panel.root.classList.contains("disabled")).toBe(true);
    expect(panel.root.querySelector(".panel-title")?.textContent).toBe("閾値の自動算出 & 手動調整");
    expect(inputs(panel.root).length).toBeGreaterThan(0);
    expect(inputs(panel.root).every((i) => i.disabled)).toBe(true);
    expect(buttons(panel.root).every((b) => b.disabled)).toBe(true);
    expect(panel.root.textContent).toContain("「実行」");
  });

  it("lets the thresholds and parameters of the shown method be changed", () => {
    const h = handlers();
    const r = { ...ok("zscore"), params: { eps: 0.25 } };
    const panel = buildThresholdPanel({ result: r, methodName: "Zスコア法", locale: "ja" }, h);
    panel.update({ warning_threshold: 2, anomaly_threshold: 3 }, { warning: 1, anomaly: 1 });
    expect(panel.root.classList.contains("disabled")).toBe(false);
    expect(panel.root.textContent).toContain("Zスコア法");
    expect(inputs(panel.root).some((i) => i.disabled)).toBe(false);

    const [warningNumber] = inputs(panel.root);
    expect(warningNumber.value).toBe("2.000");
    warningNumber.value = "1.5";
    warningNumber.dispatchEvent(new Event("change"));
    expect(h.onThreshold).toHaveBeenCalledWith("warning_threshold", 1.5);

    const param = panel.root.querySelector<HTMLInputElement>("input[name=eps]") as HTMLInputElement;
    expect(param.value).toBe("0.25");
    const [update, reset] = buttons(panel.root).filter((b) => !b.closest(".thr-suggest"));
    update.click();
    expect(h.onUpdateParams).toHaveBeenCalledWith([param]);
    reset.click();
    expect(h.onReset).toHaveBeenCalledOnce();
    expect(panel.root.textContent).toContain("検知数: 1点 / 5");
  });

  it("puts the threshold back when the field is emptied, instead of taking it as 0", () => {
    const h = handlers();
    const panel = buildThresholdPanel({ result: ok("zscore"), methodName: "Zスコア法", locale: "ja" }, h);
    panel.update({ warning_threshold: 2, anomaly_threshold: 3 }, { warning: 1, anomaly: 1 });
    const [warningNumber] = inputs(panel.root);
    warningNumber.value = "";
    warningNumber.dispatchEvent(new Event("change"));
    expect(h.onThreshold).not.toHaveBeenCalled();
    expect(warningNumber.value).toBe("2.000");
    warningNumber.value = "0";
    warningNumber.dispatchEvent(new Event("change"));
    expect(h.onThreshold).toHaveBeenCalledWith("warning_threshold", 0);
  });

  it("lets the parameters of a failed method be corrected and run again", () => {
    const h = handlers();
    const state = { result: null, methodName: "k近傍距離法", locale: "ja" as const, failedParams: { n_neighbors: 0 } };
    const panel = buildThresholdPanel(state, h);
    expect(panel.root.classList.contains("disabled")).toBe(false);
    expect(panel.root.textContent).toContain("k近傍距離法");
    const param = panel.root.querySelector<HTMLInputElement>("input[name=n_neighbors]") as HTMLInputElement;
    expect([param.value, param.disabled]).toEqual(["0", false]);
    // There are no scores, so the thresholds stay out of reach.
    expect(inputs(panel.root).filter((i) => !i.classList.contains("param")).every((i) => i.disabled)).toBe(true);
    const [update, reset] = buttons(panel.root).filter((b) => !b.closest(".thr-suggest"));
    expect([update.disabled, reset.disabled]).toEqual([false, true]);
    update.click();
    expect(h.onUpdateParams).toHaveBeenCalledWith([param]);
  });

  it("shows the evaluation against the ground truth when there is one", () => {
    const panel = buildThresholdPanel({ result: ok("zscore"), methodName: "Zスコア法", locale: "ja" }, handlers());
    const line = panel.root.querySelector(".thr-eval") as HTMLElement;
    panel.update({ warning_threshold: 2, anomaly_threshold: 3 }, { warning: 1, anomaly: 2 });
    expect(line.classList.contains("hidden")).toBe(true);
    panel.update({ warning_threshold: 2, anomaly_threshold: 3 }, { warning: 1, anomaly: 2 }, "評価: 検知遅れ +0点");
    expect(line.classList.contains("hidden")).toBe(false);
    expect(line.textContent).toBe("評価: 検知遅れ +0点");
  });

  it("offers the threshold that fits the ground truth best, with a warning about overfitting", () => {
    const h = handlers();
    const panel = buildThresholdPanel({ result: ok("zscore"), methodName: "Zスコア法", locale: "ja" }, h);
    const box = panel.root.querySelector(".thr-suggest") as HTMLElement;
    const thr = { warning_threshold: 2, anomaly_threshold: 3 };
    panel.update(thr, { warning: 1, anomaly: 2 }, "評価", null);
    expect(box.classList.contains("hidden")).toBe(true);

    panel.update(thr, { warning: 1, anomaly: 2 }, "評価", { which: "warning_threshold", value: 1.25, f1: 0.912 });
    expect(box.classList.contains("hidden")).toBe(false);
    expect(box.textContent).toContain("予兆閾値 1.250 (F1 0.91)");
    expect(box.textContent).toContain("過学習");
    const apply = box.querySelector("button") as HTMLButtonElement;
    apply.click();
    expect(h.onThreshold).toHaveBeenCalledWith("warning_threshold", 1.25);

    // Once applied, the button says so instead of offering it again.
    panel.update({ ...thr, warning_threshold: 1.25 }, { warning: 1, anomaly: 2 }, "評価", { which: "warning_threshold", value: 1.25, f1: 0.912 });
    expect(apply.disabled).toBe(true);
    expect(apply.textContent).toBe("適用中");
  });

  it("offers the threshold with the best period F1 too, with its own button", () => {
    const h = handlers();
    const panel = buildThresholdPanel({ result: ok("zscore"), methodName: "Zスコア法", locale: "ja" }, h);
    const box = panel.root.querySelector(".thr-suggest") as HTMLElement;
    const event = box.querySelector(".thr-suggest-event") as HTMLElement;
    const thr = { warning_threshold: 2, anomaly_threshold: 3 };
    panel.update(thr, { warning: 1, anomaly: 2 }, "評価", { which: "warning_threshold", value: 1.25, f1: 0.912 });
    expect(event.classList.contains("hidden")).toBe(true);

    const suggestion = { which: "warning_threshold" as const, value: 1.25, f1: 0.912, byEvent: { value: 2.5, f1: 0.98 } };
    panel.update(thr, { warning: 1, anomaly: 2 }, "評価", suggestion);
    expect(event.classList.contains("hidden")).toBe(false);
    expect(event.textContent).toContain("区間 F1 で選ぶと: 予兆閾値 2.500 (区間 F1 0.98)");
    const [point, period] = [...box.querySelectorAll("button")] as HTMLButtonElement[];
    period.click();
    expect(h.onThreshold).toHaveBeenCalledWith("warning_threshold", 2.5);

    panel.update({ ...thr, warning_threshold: 2.5 }, { warning: 1, anomaly: 2 }, "評価", suggestion);
    expect(period.textContent).toBe("適用中");
    expect(point.textContent).toBe("この値にする");
  });

  it("names the anomaly threshold in English when anomalies alone count", () => {
    const panel = buildThresholdPanel({ result: ok("zscore"), methodName: "Z-Score", locale: "en" }, handlers());
    panel.update({ warning_threshold: 2, anomaly_threshold: 3 }, { warning: 1, anomaly: 2 }, "x", { which: "anomaly_threshold", value: 3.5, f1: 1 });
    const box = panel.root.querySelector(".thr-suggest") as HTMLElement;
    expect(box.textContent).toContain("Anomaly threshold 3.500 (F1 1.00)");
    expect((box.querySelector("button") as HTMLButtonElement).textContent).toBe("Use this value");
  });
});
