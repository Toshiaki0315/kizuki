import { describe, expect, it } from "vitest";
import ja from "../i18n/ja.json";
import en from "../i18n/en.json";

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
