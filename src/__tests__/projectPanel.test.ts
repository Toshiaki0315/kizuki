// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { buildProjectPanel } from "../ui/projectPanel";

describe("buildProjectPanel", () => {
  it("opens and saves projects", () => {
    const onOpen = vi.fn();
    const onSave = vi.fn();
    const root = buildProjectPanel({ locale: "ja", canOpen: true, canSave: true }, { onOpen, onSave });
    const [open, save] = [...root.querySelectorAll("button")];
    expect(open.textContent).toBe("プロジェクトを開く…");
    expect(save.textContent).toBe("プロジェクトを保存…");
    open.click();
    save.click();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("can only save once data is loaded", () => {
    const root = buildProjectPanel({ locale: "en", canOpen: true, canSave: false }, { onOpen: vi.fn(), onSave: vi.fn() });
    const [open, save] = [...root.querySelectorAll("button")];
    expect(open.disabled).toBe(false);
    expect(save.disabled).toBe(true);
    expect(root.textContent).toContain(".kizuki");
  });
});
