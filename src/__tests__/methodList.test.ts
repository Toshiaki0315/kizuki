// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { renderMethodList } from "../ui/methodList";
import { meta } from "./fixtures";

const methods = [meta("zscore", "Zスコア法", "Z-Score"), meta("mad"), meta("lof"), meta("custom")];

describe("renderMethodList", () => {
  it("groups methods and reflects the selection and active method", () => {
    const root = document.createElement("div");
    renderMethodList(root, { methods, selected: ["zscore", "lof"], active: "lof", locale: "ja" }, { onToggle: vi.fn() });

    const headings = [...root.querySelectorAll(".group-title")].map((h) => h.textContent);
    expect(headings).toEqual(["統計系", "アンサンブル・近傍系", "その他"]);
    const checked = [...root.querySelectorAll<HTMLInputElement>("input[type=checkbox]")]
      .filter((c) => c.checked)
      .map((c) => c.value);
    expect(checked).toEqual(["zscore", "lof"]);
    expect(root.querySelector("[data-method=lof]")?.textContent).toContain("(選択中)");
    expect(root.querySelector(".selected-count")?.textContent).toBe("4手法中 2手法 選択中");
  });

  it("reports checkbox changes", () => {
    const root = document.createElement("div");
    const onToggle = vi.fn();
    renderMethodList(root, { methods, selected: [], active: null, locale: "en" }, { onToggle });
    const box = root.querySelector<HTMLInputElement>("input[value=mad]")!;
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    expect(onToggle).toHaveBeenCalledWith("mad", true);
    expect(root.querySelector("[data-method=zscore]")?.textContent).toContain("Z-Score");
  });
});
