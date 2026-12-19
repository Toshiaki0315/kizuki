// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { buildProgressPanel } from "../ui/progressPanel";

describe("buildProgressPanel", () => {
  it("shows how many methods are done and which one runs", () => {
    const root = buildProgressPanel({ total: 20, done: 3, current: "lof", cancelling: false }, "ja", (id) => `名前:${id}`, vi.fn());
    const bar = root.querySelector("progress")!;
    expect(bar.max).toBe(20);
    expect(bar.value).toBe(3);
    expect(root.textContent).toContain("3 / 20 手法 完了");
    expect(root.textContent).toContain("実行中: 名前:lof");
  });

  it("cancels once", () => {
    const onCancel = vi.fn();
    const root = buildProgressPanel({ total: 2, done: 0, current: null, cancelling: false }, "en", (id) => id, onCancel);
    const button = root.querySelector("button")!;
    expect(button.textContent).toBe("Cancel");
    button.click();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("disables the button while cancelling", () => {
    const root = buildProgressPanel({ total: 2, done: 1, current: "mad", cancelling: true }, "ja", (id) => id, vi.fn());
    const button = root.querySelector("button")!;
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe("中止しています…");
  });
});
