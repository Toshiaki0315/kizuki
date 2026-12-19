// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { buildGuideTab, buildMethodCard } from "../ui/guide";
import { meta } from "./fixtures";

describe("buildMethodCard", () => {
  it("shows overview, algorithm, pros and cons in the chosen language", () => {
    const card = buildMethodCard(meta("zscore", "Zスコア法", "Z-Score"), "ja");
    expect(card.textContent).toContain("Zスコア法の概要");
    expect(card.textContent).toContain("Zスコア法の仕組み");
    expect([...card.querySelectorAll(".pros li")].map((li) => li.textContent)).toEqual(["速い", "簡単"]);
    expect([...card.querySelectorAll(".cons li")].map((li) => li.textContent)).toEqual(["正規分布を仮定"]);
    expect(buildMethodCard(meta("zscore", "Zスコア法", "Z-Score"), "en").textContent).toContain("Fast");
  });

  it("escapes text instead of injecting HTML", () => {
    const m = meta("x", "<img src=x onerror=alert(1)>");
    const card = buildMethodCard(m, "ja");
    expect(card.querySelector("img")).toBeNull();
  });
});

describe("buildGuideTab", () => {
  const methods = [meta("zscore", "Zスコア法", "Z-Score"), meta("mad", "MAD法"), meta("lof", "LOF")];

  it("always shows every method", () => {
    const tab = buildGuideTab(methods, "ja", null);
    expect(tab.querySelectorAll(".method-card")).toHaveLength(3);
    expect(tab.querySelector(".method-card.current")).toBeNull();
    expect(tab.querySelector(".guide-jump")).toBeNull();
  });

  it("highlights the method chosen in the signal tab and jumps to it", () => {
    const tab = buildGuideTab(methods, "ja", "lof");
    const current = tab.querySelectorAll<HTMLElement>(".method-card.current");
    expect(current).toHaveLength(1);
    expect(current[0].dataset.method).toBe("lof");
    expect(current[0].querySelector(".current-badge")?.textContent).toBe("▶ 波形・スコア分析で選択中");

    const scrolled = vi.fn();
    current[0].scrollIntoView = scrolled;
    const jump = tab.querySelector<HTMLButtonElement>(".guide-jump button") as HTMLButtonElement;
    expect(tab.querySelector(".guide-jump")?.textContent).toContain("LOF");
    jump.click();
    expect(scrolled).toHaveBeenCalledOnce();
  });
});
