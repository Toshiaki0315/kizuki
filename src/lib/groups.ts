import type { LocalizedText } from "../types";

export interface MethodGroup {
  key: string;
  label: LocalizedText;
  methodIds: string[];
}

/** Display groups from the GUI design (docs/design/gui-mockup.jpg); independent of METADATA.category. */
export const METHOD_GROUPS: MethodGroup[] = [
  { key: "statistical", label: { ja: "統計系", en: "Statistical" }, methodIds: ["zscore", "mad", "iqr"] },
  {
    key: "timeseries",
    label: { ja: "時系列・周波数系", en: "Time Series / Frequency" },
    methodIds: ["ewma_residual", "cusum", "spectral_residual"],
  },
  {
    key: "linear",
    label: { ja: "線形・距離系", en: "Linear / Distance" },
    methodIds: ["pca", "mahalanobis", "mcd", "one_class_svm", "sgd_ocsvm"],
  },
  {
    key: "ensemble",
    label: { ja: "アンサンブル・近傍系", en: "Ensemble / Proximity" },
    methodIds: ["isolation_forest", "lof", "knn", "kmeans_dist"],
  },
  {
    key: "probabilistic",
    label: { ja: "確率・ニューラル系", en: "Probabilistic / Neural" },
    methodIds: ["gmm", "kde", "ecod", "hbos", "mlp_autoencoder"],
  },
];

const OTHER: LocalizedText = { ja: "その他", en: "Other" };

export interface GroupedMethods<T> {
  key: string;
  label: LocalizedText;
  items: T[];
}

export function groupMethods<T extends { id: string }>(methods: ReadonlyArray<T>): GroupedMethods<T>[] {
  const byId = new Map(methods.map((m) => [m.id, m]));
  const known = new Set(METHOD_GROUPS.flatMap((g) => g.methodIds));
  const groups: GroupedMethods<T>[] = METHOD_GROUPS.map((g) => ({
    key: g.key,
    label: g.label,
    items: g.methodIds.flatMap((id) => (byId.has(id) ? [byId.get(id) as T] : [])),
  }));
  groups.push({ key: "other", label: OTHER, items: methods.filter((m) => !known.has(m.id)) });
  return groups.filter((g) => g.items.length > 0);
}
