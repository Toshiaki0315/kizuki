"""Kizuki unsupervised anomaly detection method: kmeans_dist."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class KmeansDistDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="kmeans_dist",
        category="proximity",
        name_ja='k-means クラスタ距離',
        name_en='k-Means Centroid Distance',
        summary_ja='正常状態を複数クラスタで表現し、最も近い中心点からの距離を異常スコア化。',
        summary_en='Models normal operating modes with k-means clusters and scores distance to nearest center.',
        algorithm_ja='運転モードが複数ある機器でも、各モードの中心からの距離で異常を判定できます。',
        algorithm_en='Fits k-means on normal data and scores minimum Euclidean distance to cluster centers.',
        pros_ja=['複数運転モードの機器に強い', '計算が高速で解釈しやすい'],
        pros_en=['Great for multi-mode machines', 'Fast and easy to interpret'],
        cons_ja=['クラスタ数 k を決める必要がある', '球状でないクラスタに弱い'],
        cons_en=['Requires choosing cluster count k', 'Assumes roughly spherical clusters'],
        highlight_ja='複数の運転モードに対応',
        highlight_en='Handles multiple operating modes',
        default_params={'n_clusters': 3, 'random_state': 42},
    )

    def fit(self, X_train: np.ndarray):
        from sklearn.preprocessing import StandardScaler
        from sklearn.cluster import KMeans
        self.scaler_ = StandardScaler().fit(X_train)
        Xs = self.scaler_.transform(X_train)
        k = min(int(self.params["n_clusters"]), max(1, len(Xs)))
        self.model_ = KMeans(n_clusters=k, n_init="auto", random_state=int(self.params["random_state"])).fit(Xs)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        Xs = self.scaler_.transform(X)
        dists = self.model_.transform(Xs)
        return np.min(dists, axis=1)

