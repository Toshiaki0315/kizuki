"""Kizuki unsupervised anomaly detection method: mcd."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class McdDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="mcd",
        category="linear",
        name_ja='ロバスト共分散 (MCD)',
        name_en='Minimum Covariance Determinant (MCD)',
        summary_ja='外れ値に強い共分散推定（EllipticEnvelope）に基づく異常検知。',
        summary_en='Robust covariance estimation via scikit-learn EllipticEnvelope.',
        algorithm_ja='学習データから外れ値の影響を抑えて共分散を推定し、マハラノビス距離でスコア化します。',
        algorithm_en='Estimates robust location and covariance ignoring outliers, scoring via Mahalanobis distance.',
        pros_ja=['学習範囲に少しノイズが混ざっても安定', '低〜中次元で高精度'],
        pros_en=['Stable even with slight noise in training range', 'Accurate in low-to-medium dimensions'],
        cons_ja=['データ量・次元数が大きいと計算が重い', '単峰性の正規分布が前提'],
        cons_en=['Computationally heavy for large/high-D data', 'Assumes unimodal Gaussian normal data'],
        highlight_ja='汚れた学習データに頑健',
        highlight_en='Robust to contaminated training data',
        default_params={'contamination': 0.01, 'random_state': 42},
    )

    def fit(self, X_train: np.ndarray):
        from sklearn.covariance import EllipticEnvelope
        self.model_ = EllipticEnvelope(
            contamination=float(self.params["contamination"]),
            random_state=int(self.params["random_state"]),
        )
        self.model_.fit(X_train)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        return -self.model_.score_samples(X)

