// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { buildMethodPicker } from "../ui/methodPicker";
import { meta, ok } from "./fixtures";

const methods = [meta("zscore", "Zスコア法", "Z-Score"), meta("mad", "MAD法"), meta("lof", "LOF"), meta("custom", "独自")];

function picker(over: Partial<Parameters<typeof buildMethodPicker>[0]> = {}) {
  const handlers = { onChoose: vi.fn(), onRun: vi.fn() };
  const root = buildMethodPicker({ methods, results: { mad: ok("mad") }, active: "lof", locale: "ja", busy: false, canRun: true, ...over }, handlers);
  return { root, handlers, select: root.querySelector("select") as HTMLSelectElement, run: root.querySelector("button") as HTMLButtonElement };
}

describe("buildMethodPicker", () => {
  it("lists every method grouped by family, marking the ones already run", () => {
    const { select } = picker();
    const groups = [...select.querySelectorAll("optgroup")].map((g) => g.label);
    expect(groups).toEqual(["統計系", "アンサンブル・近傍系", "その他"]);
    const labels = [...select.querySelectorAll("option")].map((o) => o.textContent);
    expect(labels).toEqual(["Zスコア法", "MAD法 ✓", "LOF", "独自"]);
    expect(select.value).toBe("lof");
  });

  it("reports the chosen method and runs it with the run button", () => {
    const { select, run, handlers } = picker();
    select.value = "mad";
    select.dispatchEvent(new Event("change"));
    expect(handlers.onChoose).toHaveBeenCalledWith("mad");
    expect(run.textContent).toBe("▶ 実行");
    run.click();
    expect(handlers.onRun).toHaveBeenCalledOnce();
  });

  it("disables running while busy or without data", () => {
    expect(picker({ busy: true }).run.disabled).toBe(true);
    expect(picker({ canRun: false }).run.disabled).toBe(true);
    expect(picker().run.disabled).toBe(false);
  });
});
