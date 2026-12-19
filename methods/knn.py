"""Kizuki unsupervised anomaly detection method: knn."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class KnnDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="knn",
        category="proximity",
        name_ja='k近傍距離法 (kNN)',
        name_en='k-Nearest Neighbors Distance',
        summary_ja='学習データ中の最も近い k 個の正常点までの平均距離で異常を判定。',
        summary_en='Uses average distance to the k nearest normal points as anomaly score.',
        algorithm_ja='正常データから離れている点ほど近傍距離が大きくなる原理をそのまま利用します。',
        algorithm_en='Computes mean Euclidean distance to the k nearest training samples.',
        pros_ja=['非常にシンプルで直感的', '分布形状を仮定しない'],
        pros_en=['Simple and intuitive', 'Makes no distributional assumptions'],
        cons_ja=['推論時に学習データとの距離計算が必要', 'ノイズ混入に弱い'],
        cons_en=['Inference requires distance computation', 'Sensitive to noisy training data'],
        highlight_ja='直感的な距離ベース',
        highlight_en='Intuitive distance-based',
        default_params={'n_neighbors': 15},
    )

    def fit(self, X_train: np.ndarray):
        from sklearn.preprocessing import StandardScaler
        from sklearn.neighbors import NearestNeighbors
        self.scaler_ = StandardScaler().fit(X_train)
        Xs = self.scaler_.transform(X_train)
        k = min(int(self.params["n_neighbors"]), max(1, len(Xs)))
        self.nn_ = NearestNeighbors(n_neighbors=k).fit(Xs)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        Xs = self.scaler_.transform(X)
        dists, _ = self.nn_.kneighbors(Xs)
        return np.mean(dists, axis=1)

