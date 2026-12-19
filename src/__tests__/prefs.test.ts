// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadCrossExtra, loadLocale, saveCrossExtra, saveLocale } from "../lib/prefs";

/** Node 25's own (unconfigured) localStorage global hides happy-dom's, so use an in-memory one. */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

describe("locale preference", () => {
  beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));

  it("defaults to Japanese and remembers the choice", () => {
    expect(loadLocale()).toBe("ja");
    saveLocale("en");
    expect(loadLocale()).toBe("en");
  });

  it("ignores unknown stored values", () => {
    localStorage.setItem("kizuki.locale", "fr");
    expect(loadLocale()).toBe("ja");
  });

  it("falls back to Japanese when storage is unavailable", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(loadLocale()).toBe("ja");
    expect(() => saveLocale("en")).not.toThrow();
  });
});

describe("CSV files added to the evaluation across datasets", () => {
  beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));

  it("are remembered by path", () => {
    expect(loadCrossExtra()).toEqual([]);
    saveCrossExtra(["/data/a.csv", "/data/b.csv"]);
    expect(loadCrossExtra()).toEqual(["/data/a.csv", "/data/b.csv"]);
  });

  it("ignore anything stored that is not a list of paths", () => {
    for (const bad of ["{", "{}", "[1]", '"x"']) {
      localStorage.setItem("kizuki.crossDatasets", bad);
      expect(loadCrossExtra()).toEqual([]);
    }
    localStorage.setItem("kizuki.crossDatasets", '["/a.csv", 3, ""]');
    expect(loadCrossExtra()).toEqual(["/a.csv"]);
  });

  it("are not remembered when storage is unavailable", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(loadCrossExtra()).toEqual([]);
    expect(() => saveCrossExtra(["/a.csv"])).not.toThrow();
  });
});
