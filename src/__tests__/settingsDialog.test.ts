// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { buildSettingsDialog } from "../ui/settingsDialog";

function dialog(locale: "ja" | "en" = "ja") {
  const handlers = { onLocale: vi.fn(), onClose: vi.fn() };
  const root = buildSettingsDialog({ locale }, handlers);
  document.body.append(root);
  return { root, handlers };
}

describe("buildSettingsDialog", () => {
  it("is a modal titled 設定 with the language choice", () => {
    const { root } = dialog();
    expect(root.querySelector("[role=dialog]")?.getAttribute("aria-modal")).toBe("true");
    expect(root.querySelector("h2")?.textContent).toBe("設定");
    const radios = [...root.querySelectorAll<HTMLInputElement>("input[type=radio]")];
    expect(radios.map((r) => r.value)).toEqual(["ja", "en"]);
    expect(radios.find((r) => r.checked)?.value).toBe("ja");
    root.remove();
  });

  it("switches the language when another one is chosen", () => {
    const { root, handlers } = dialog();
    const en = root.querySelector<HTMLInputElement>("input[value=en]") as HTMLInputElement;
    en.checked = true;
    en.dispatchEvent(new Event("change"));
    expect(handlers.onLocale).toHaveBeenCalledWith("en");
    root.remove();
  });

  it("closes with the close button, Escape or a click outside the panel", () => {
    const { root, handlers } = dialog("en");
    expect(root.querySelector("h2")?.textContent).toBe("Settings");
    (root.querySelector(".dialog-actions button") as HTMLButtonElement).click();
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    root.dispatchEvent(new MouseEvent("click"));
    (root.querySelector(".dialog") as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(handlers.onClose).toHaveBeenCalledTimes(3);
    root.remove();
  });
});
