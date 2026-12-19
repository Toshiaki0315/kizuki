// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { buildSetupPanel } from "../ui/setupGuide";
import type { PythonStatus } from "../types";

const status: PythonStatus = {
  ready: false,
  python: "/Users/a/Library/Application Support/kizuki/python-env/bin/python",
  version: null,
  message: "Python environment not found: /x/python",
  setup_command: "bash '/Applications/Kizuki.app/Contents/Resources/scripts/setup_python.sh' '/x/python-env'",
};

describe("buildSetupPanel", () => {
  it("shows the reason and the exact setup command", () => {
    const panel = buildSetupPanel(status, "ja", { onRetry: () => {}, onCopy: () => {} });
    expect(panel.textContent).toContain("Python environment not found: /x/python");
    expect(panel.querySelector("code")?.textContent).toBe(status.setup_command);
    expect(panel.textContent).toContain("ターミナル");
  });

  it("copies the command and re-checks on demand", () => {
    const onRetry = vi.fn();
    const onCopy = vi.fn();
    const panel = buildSetupPanel(status, "en", { onRetry, onCopy });
    const buttons = [...panel.querySelectorAll("button")];
    buttons.find((b) => b.textContent === "Copy")!.click();
    buttons.find((b) => b.textContent === "Check again")!.click();
    expect(onCopy).toHaveBeenCalledWith(status.setup_command);
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("mentions the KIZUKI_PYTHON alternative", () => {
    const panel = buildSetupPanel(status, "en", { onRetry: () => {}, onCopy: () => {} });
    expect(panel.textContent).toContain("KIZUKI_PYTHON");
  });
});
