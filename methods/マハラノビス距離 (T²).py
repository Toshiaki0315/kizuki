"""Kizuki unsupervised anomaly detection method: mahalanobis."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class MahalanobisDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="mahalanobis",
        category="linear",
        name_ja='マハラノビス距離 (T²)',
        name_en='Mahalanobis Distance (Hotelling T²)',
        summary_ja='変数間の相関を考慮して正常分布からの距離を測る多変量解析の基本手法。',
        summary_en='Multivariate distance accounting for feature correlations.',
        algorithm_ja='特徴量ごとに標準化したうえで、学習データの平均ベクトルと共分散行列の逆行列を用い、(x-μ)ᵀ Σ⁻¹ (x-μ) を計算します。',
        algorithm_en='Standardizes each feature, then computes the Mahalanobis distance using a regularized covariance matrix.',
        pros_ja=['多変量センサの相関崩れを検知できる', '統計的根拠が明確'],
        pros_en=['Detects correlation breakdown across sensors', 'Strong statistical foundation'],
        cons_ja=['正規分布を仮定している', '次元数が多いと共分散が不安定になる'],
        cons_en=['Assumes multivariate Gaussian data', 'Unstable covariance in high dimensions'],
        highlight_ja='相関を考慮した距離',
        highlight_en='Correlation-aware distance',
        default_params={'reg': 0.0001},
    )

    def fit(self, X_train: np.ndarray):
        from sklearn.preprocessing import StandardScaler
        # On standardized values `reg` weighs every feature alike, whatever its unit.
        self.scaler_ = StandardScaler().fit(X_train)
        cov = np.cov(self.scaler_.transform(X_train), rowvar=False)
        cov = np.atleast_2d(cov) + np.eye(X_train.shape[1]) * float(self.params["reg"])
        self.inv_cov_ = np.linalg.inv(cov)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        diff = self.scaler_.transform(X)
        return np.sqrt(np.maximum(0.0, np.einsum("ij,jk,ik->i", diff, self.inv_cov_, diff)))

