"""Kizuki unsupervised anomaly detection method: lof."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class LofDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="lof",
        category="proximity",
        name_ja='局所外れ値因子 (LOF)',
        name_en='Local Outlier Factor (LOF)',
        summary_ja='近傍データとの局所的な密度差を比較して異常を検知する手法。',
        summary_en='Compares local density of a sample with its k nearest neighbors.',
        algorithm_ja='周囲の点より密度が著しく低い点を外れ値として高スコアにします（novelty=True）。',
        algorithm_en='Scores points with lower local density than neighbors using novelty detection mode.',
        pros_ja=['密度の異なる複数の正常クラスタに対応', '局所異常に強い'],
        pros_en=['Handles clusters with varying densities', 'Strong on local anomalies'],
        cons_ja=['大規模データでは近傍探索が重い', '高次元では精度が落ちやすい'],
        cons_en=['Slow neighbor search on large data', 'Degrades in very high dimensions'],
        highlight_ja='局所密度の変化に強い',
        highlight_en='Sensitive to local density',
        default_params={'n_neighbors': 20, 'contamination': 0.01},
    )

    def fit(self, X_train: np.ndarray):
        from sklearn.preprocessing import StandardScaler
        from sklearn.neighbors import LocalOutlierFactor
        self.scaler_ = StandardScaler().fit(X_train)
        Xs = self.scaler_.transform(X_train)
        n_nb = min(int(self.params["n_neighbors"]), max(2, len(Xs) - 1))
        self.model_ = LocalOutlierFactor(
            n_neighbors=n_nb,
            contamination=float(self.params["contamination"]),
            novelty=True,
        ).fit(Xs)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        Xs = self.scaler_.transform(X)
        return -self.model_.score_samples(Xs)

