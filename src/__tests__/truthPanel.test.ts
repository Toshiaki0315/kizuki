// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { buildTruthPanel, type TruthPanelState } from "../ui/truthPanel";

const base: TruthPanelState = {
  locale: "ja",
  n: 1000,
  timestamps: null,
  csvTruth: null,
  onset: null,
  defaultOnset: 600,
  level: "warning",
  trainEnd: 300,
};

const handlers = () => ({ onOnset: vi.fn(), onLevel: vi.fn() });

describe("buildTruthPanel", () => {
  it("is off until the onset is enabled, which starts at the suggested point", () => {
    const h = handlers();
    const panel = buildTruthPanel(base, h);
    const check = panel.root.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    expect(check.checked).toBe(false);
    expect(panel.root.querySelector<HTMLInputElement>("input[type=number]")!.disabled).toBe(true);
    check.checked = true;
    check.dispatchEvent(new Event("change"));
    expect(h.onOnset).toHaveBeenCalledWith(600);
  });

  it("turning it off clears the onset", () => {
    const h = handlers();
    const panel = buildTruthPanel({ ...base, onset: 700 }, h);
    const check = panel.root.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    check.checked = false;
    check.dispatchEvent(new Event("change"));
    expect(h.onOnset).toHaveBeenCalledWith(null);
  });

  it("edits the onset with the number field and the slider, kept inside the data", () => {
    const h = handlers();
    const panel = buildTruthPanel({ ...base, onset: 700 }, h);
    const number = panel.root.querySelector<HTMLInputElement>("input[type=number]")!;
    number.value = "5000";
    number.dispatchEvent(new Event("change"));
    expect(h.onOnset).toHaveBeenLastCalledWith(999);
    const slider = panel.root.querySelector<HTMLInputElement>("input[type=range]")!;
    slider.value = "420";
    slider.dispatchEvent(new Event("input"));
    expect(h.onOnset).toHaveBeenLastCalledWith(420);
  });

  it("puts the onset back when the field is emptied, instead of taking it as 0", () => {
    const h = handlers();
    const panel = buildTruthPanel({ ...base, onset: 700 }, h);
    const number = panel.root.querySelector<HTMLInputElement>("input[type=number]")!;
    number.value = "";
    number.dispatchEvent(new Event("change"));
    expect(h.onOnset).not.toHaveBeenCalled();
    expect(number.value).toBe("700");
  });

  it("shows the onset as a point, a percentage and a time, and warns inside the training range", () => {
    const panel = buildTruthPanel({ ...base, onset: 700, timestamps: Array.from({ length: 1000 }, (_, i) => `t${i}`) }, handlers());
    expect(panel.root.textContent).toContain("700点目 (70.0%)");
    expect(panel.root.textContent).toContain("t700");
    expect(panel.root.querySelector(".truth-warning")!.classList.contains("hidden")).toBe(true);
    panel.update(200, 300);
    expect(panel.root.textContent).toContain("200点目 (20.0%)");
    expect(panel.root.querySelector(".truth-warning")!.classList.contains("hidden")).toBe(false);
  });

  it("uses the CSV label column when there is one, without the onset controls", () => {
    const labels = [0, 0, 1, 1, 0, 1];
    const panel = buildTruthPanel({ ...base, n: 6, csvTruth: { column: "label", labels } }, handlers());
    expect(panel.root.textContent).toContain("「label」");
    expect(panel.root.textContent).toContain("異常区間 2個・3点");
    expect(panel.root.querySelector("input[type=checkbox]")).toBeNull();
    expect(panel.root.querySelector<HTMLSelectElement>("select")!.disabled).toBe(false);
  });

  it("chooses what counts as a detection", () => {
    const h = handlers();
    const panel = buildTruthPanel({ ...base, onset: 700 }, h);
    const select = panel.root.querySelector<HTMLSelectElement>("select")!;
    expect([...select.options].map((o) => o.textContent)).toEqual(["予兆以上", "異常のみ"]);
    select.value = "anomaly";
    select.dispatchEvent(new Event("change"));
    expect(h.onLevel).toHaveBeenCalledWith("anomaly");
  });

  it("is disabled without data", () => {
    const panel = buildTruthPanel({ ...base, n: 0 }, handlers());
    expect(panel.root.classList.contains("disabled")).toBe(true);
    expect(panel.root.querySelector<HTMLInputElement>("input[type=checkbox]")!.disabled).toBe(true);
  });
});
