"""Kizuki unsupervised anomaly detection method: ecod."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class EcodDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="ecod",
        category="probabilistic",
        name_ja='ECOD (経験累積分布法)',
        name_en='Empirical Cumulative Distribution (ECOD)',
        summary_ja='ハイパーパラメータ不要で高速な近年定番の確率的異常検知手法。',
        summary_en='Parameter-free fast anomaly detector based on empirical CDF tails.',
        algorithm_ja='各特徴量の経験累積分布関数 (ECDF) の左右裾確率を算出し、その最小確率の負の対数をスコアとします。',
        algorithm_en='Computes left/right tail probabilities from empirical CDFs and aggregates negative log tail probabilities.',
        pros_ja=['ハイパーパラメータ調整がほぼ不要', '高速でスケーラブル'],
        pros_en=['Virtually hyperparameter-free', 'Fast and scalable'],
        cons_ja=['特徴量間の依存関係を直接モデル化しない', '非常に鋭い局所異常を見逃す場合がある'],
        cons_en=['Does not model feature dependence', 'Can miss fine local anomalies'],
        highlight_ja='パラメータ調整がほぼ不要',
        highlight_en='Almost parameter-free',
        default_params={'eps': 1e-06},
    )

    def fit(self, X_train: np.ndarray):
        self.sorted_cols_ = [np.sort(X_train[:, j]) for j in range(X_train.shape[1])]
        self.n_ = float(len(X_train))
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        eps = float(self.params["eps"])
        scores = np.zeros(len(X), dtype=float)
        for j, col in enumerate(self.sorted_cols_):
            # Shares of the training values at most, and at least, as large as each point.
            left_p = np.clip(np.searchsorted(col, X[:, j], side="right") / self.n_, eps, 1.0)
            right_p = np.clip(1.0 - np.searchsorted(col, X[:, j], side="left") / self.n_, eps, 1.0)
            tail = np.minimum(left_p, right_p)
            scores += -np.log(tail)
        return scores

