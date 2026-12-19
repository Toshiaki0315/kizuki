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
    const [update, reset] = buttons(panel.root);
    update.click();
    expect(h.onUpdateParams).toHaveBeenCalledWith([param]);
    reset.click();
    expect(h.onReset).toHaveBeenCalledOnce();
    expect(panel.root.textContent).toContain("検知数: 1点 / 5");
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
});
