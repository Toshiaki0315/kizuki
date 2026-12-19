import { describe, expect, it } from "vitest";
import { METHOD_GROUPS, groupMethods } from "../lib/groups";

const ALL_IDS = [
  "cusum", "ecod", "ewma_residual", "gmm", "hbos", "iqr", "isolation_forest", "kde", "kmeans_dist", "knn",
  "lof", "mad", "mahalanobis", "mcd", "mlp_autoencoder", "one_class_svm", "pca", "sgd_ocsvm",
  "spectral_residual", "zscore",
];

describe("METHOD_GROUPS", () => {
  it("assigns every one of the 20 engine methods to exactly one group", () => {
    const assigned = METHOD_GROUPS.flatMap((g) => g.methodIds);
    expect([...assigned].sort()).toEqual(ALL_IDS);
  });

  it("follows the GUI design's five groups and places MCD and KDE", () => {
    expect(METHOD_GROUPS.map((g) => g.label.ja)).toEqual([
      "統計系", "時系列・周波数系", "線形・距離系", "アンサンブル・近傍系", "確率・ニューラル系",
    ]);
    expect(METHOD_GROUPS[2].methodIds).toContain("mcd");
    expect(METHOD_GROUPS[4].methodIds).toContain("kde");
  });
});

describe("groupMethods", () => {
  it("keeps group order and puts unknown plugin methods in an extra group", () => {
    const groups = groupMethods([{ id: "zscore" }, { id: "brand_new" }, { id: "mad" }]);
    expect(groups[0].items.map((m) => m.id)).toEqual(["zscore", "mad"]);
    const last = groups[groups.length - 1];
    expect(last.label.en).toBe("Other");
    expect(last.items.map((m) => m.id)).toEqual(["brand_new"]);
  });

  it("drops empty groups", () => {
    expect(groupMethods([{ id: "lof" }]).map((g) => g.label.en)).toEqual(["Ensemble / Proximity"]);
  });
});
