"""Kizuki unsupervised anomaly detection method: zscore."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class ZscoreDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="zscore",
        category="statistical",
        name_ja='Zスコア法',
        name_en='Z-Score',
        summary_ja='平均と標準偏差からどれだけ離れているかで異常を判定する最も基本的な統計手法。',
        summary_en='Basic statistical method measuring distance from the normal mean in units of standard deviation.',
        algorithm_ja='学習データの平均 μ と標準偏差 σ を求め、|x - μ| / σ を異常スコアとします。',
        algorithm_en='Computes mean μ and std σ on training data, scoring points by max |x - μ| / σ.',
        pros_ja=['極めて高速で解釈が容易', '少量データでも動作する'],
        pros_en=['Very fast and easy to interpret', 'Works with small datasets'],
        cons_ja=['正規分布を仮定している', '変数間の相関を考慮しない'],
        cons_en=['Assumes Gaussian distribution', 'Ignores correlations between features'],
        highlight_ja='高速・解釈容易',
        highlight_en='Fast and easy to interpret',
        default_params={'eps': 1e-06},
    )

    def fit(self, X_train: np.ndarray):
        self.mean_ = np.mean(X_train, axis=0)
        self.std_ = np.std(X_train, axis=0) + float(self.params["eps"])
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        z = np.abs((X - self.mean_) / self.std_)
        return np.max(z, axis=1)

