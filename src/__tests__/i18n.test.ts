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
    expect(t("ja", "selectedCount", { total: 20, n: 9 })).toBe("20手法中 9手法 選択中");
    expect(t("en", "selectedCount", { total: 20, n: 9 })).toBe("9 of 20 methods selected");
  });

  it("picks localized metadata text", () => {
    expect(localized({ ja: "統計系", en: "Statistical" }, "en")).toBe("Statistical");
  });
});
