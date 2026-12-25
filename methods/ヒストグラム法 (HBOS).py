"""Kizuki unsupervised anomaly detection method: hbos."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class HbosDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="hbos",
        category="proximity",
        name_ja='ヒストグラム法 (HBOS)',
        name_en='Histogram-based Outlier Score (HBOS)',
        summary_ja='特徴量ごとにヒストグラムを作り、出現頻度が低い点を高速に検知。',
        summary_en='Fast histogram-based density estimation scoring rare bins higher.',
        algorithm_ja='各特徴量の学習分布ヒストグラムを構築し、各データ点が属するビンの負の対数確率を合計します。学習範囲の端からビン幅の半分を超えて外れた値は、出現したことのない値として扱います。',
        algorithm_en='Sums negative log bin densities across independent feature histograms. Values more than half a bin outside the training range count as never seen.',
        pros_ja=['極めて高速で数百万点にも対応可能', '実装・理解が簡単'],
        pros_en=['Extremely fast and scalable', 'Easy to implement and explain'],
        cons_ja=['特徴量間の相関を無視する', 'ビン幅に結果が左右される'],
        cons_en=['Assumes feature independence', 'Sensitive to bin count'],
        highlight_ja='超高速なヒストグラム法',
        highlight_en='Very fast histogram-based',
        default_params={'n_bins': 20, 'eps': 1e-06},
    )

    def fit(self, X_train: np.ndarray):
        self.hists_ = []
        n_bins = int(self.params["n_bins"])
        eps = float(self.params["eps"])
        for j in range(X_train.shape[1]):
            counts, edges = np.histogram(X_train[:, j], bins=n_bins, density=True)
            self.hists_.append((counts + eps, edges))
        self.unseen_density_ = eps
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        total = np.zeros(len(X), dtype=float)
        for j, (counts, edges) in enumerate(self.hists_):
            idx = np.clip(np.digitize(X[:, j], edges) - 1, 0, len(counts) - 1)
            margin = (edges[1] - edges[0]) / 2
            outside = (X[:, j] < edges[0] - margin) | (X[:, j] > edges[-1] + margin)
            total += -np.log(np.where(outside, self.unseen_density_, counts[idx]))
        return total

