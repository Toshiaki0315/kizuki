// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { buildMethodCard } from "../ui/guide";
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
