// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { buildSourceBar, type SourceBarState } from "../ui/sourceBar";

function bar(over: Partial<SourceBarState> = {}) {
  const handlers = { onSource: vi.fn(), onOpen: vi.fn() };
  const root = buildSourceBar({ source: "csv", locale: "ja", busy: false, ready: true, ...over }, handlers);
  return { root, handlers, select: root.querySelector("select") as HTMLSelectElement, open: root.querySelector("button") as HTMLButtonElement };
}

describe("buildSourceBar", () => {
  it("lists the three data sources, all selectable", () => {
    const { select } = bar();
    expect([...select.options].map((o) => o.value)).toEqual(["csv", "db", "realtime"]);
    expect([...select.options].some((o) => o.disabled)).toBe(false);
    expect(select.value).toBe("csv");
  });

  it("puts the open-CSV button right after the selector, enabled only for CSV", () => {
    const { root, open } = bar();
    expect(root.lastElementChild).toBe(open);
    expect(open.textContent).toBe("CSVを開く…");
    expect(open.disabled).toBe(false);
    expect(bar({ source: "db" }).open.disabled).toBe(true);
    expect(bar({ source: "realtime" }).open.disabled).toBe(true);
  });

  it("disables opening while busy or before Python is ready", () => {
    expect(bar({ busy: true }).open.disabled).toBe(true);
    expect(bar({ ready: false }).open.disabled).toBe(true);
  });

  it("reports a source change and the open click", () => {
    const { select, open, handlers } = bar();
    select.value = "db";
    select.dispatchEvent(new Event("change"));
    expect(handlers.onSource).toHaveBeenCalledWith("db");
    open.click();
    expect(handlers.onOpen).toHaveBeenCalledOnce();
  });
});
