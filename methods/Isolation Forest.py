"""Kizuki unsupervised anomaly detection method: isolation_forest."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class IsolationForestDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="isolation_forest",
        category="ensemble",
        name_ja='Isolation Forest',
        name_en='Isolation Forest',
        summary_ja='データをランダムに分割して「孤立しやすさ」から異常を見つける定番アンサンブル手法。',
        summary_en='Tree-based ensemble isolating anomalies via random feature splits.',
        algorithm_ja='異常値は少ない分割回数で孤立するという性質を利用し、平均パス長が短いほど高スコアとします。',
        algorithm_en='Measures average path length in random isolation trees; shorter paths yield higher anomaly scores.',
        pros_ja=['分布仮定が不要で実運用で非常に強い', '計算が高速で大量データ向き'],
        pros_en=['Distribution-free and strong baseline in practice', 'Fast and scales well'],
        cons_ja=['局所的な密度変化に弱い場合がある', '乱数シードで結果がわずかに揺れる'],
        cons_en=['Can miss local density anomalies', 'Slightly sensitive to random seed'],
        highlight_ja='高速・多変量対応',
        highlight_en='Fast and multivariate',
        default_params={'n_estimators': 100, 'contamination': 0.01, 'random_state': 42},
    )

    def fit(self, X_train: np.ndarray):
        from sklearn.ensemble import IsolationForest
        self.model_ = IsolationForest(
            n_estimators=int(self.params["n_estimators"]),
            contamination=float(self.params["contamination"]),
            random_state=int(self.params["random_state"]),
        ).fit(X_train)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        return -self.model_.score_samples(X)

