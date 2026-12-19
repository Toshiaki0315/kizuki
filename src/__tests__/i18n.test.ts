import { describe, expect, it } from "vitest";
import ja from "../i18n/ja.json";
import en from "../i18n/en.json";
import { localized, t } from "../i18n";

const dictionaries = { ja, en } as const;

describe("i18n dictionaries", () => {
  it("define the same keys in ja and en", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ja).sort());
  });

  it.each(Object.entries(dictionaries))("%s has no empty labels", (_locale, dict) => {
    for (const [key, value] of Object.entries(dict)) {
      expect(value.trim(), key).not.toBe("");
    }
  });
});

describe("t", () => {
  it("looks up the locale and fills {placeholders}", () => {
    expect(t("ja", "runAll", { n: 20 })).toBe("すべての手法を実行 (20手法)");
    expect(t("en", "runAll", { n: 20 })).toBe("Run all methods (20)");
  });

  it("picks localized metadata text", () => {
    expect(localized({ ja: "統計系", en: "Statistical" }, "en")).toBe("Statistical");
  });
});
