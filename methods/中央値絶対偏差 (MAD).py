"""Kizuki unsupervised anomaly detection method: mad."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class MadDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="mad",
        category="statistical",
        name_ja='中央値絶対偏差 (MAD)',
        name_en='Median Absolute Deviation (MAD)',
        summary_ja='外れ値に頑健な中央値ベースの統計的異常検知手法。',
        summary_en='Robust median-based statistical anomaly detection resistant to outliers.',
        algorithm_ja='中央値 m と中央値絶対偏差 MAD を算出し、修正Zスコア 0.6745 * |x - m| / MAD をスコア化します。',
        algorithm_en='Uses median m and MAD to compute the modified Z-score: 0.6745 * |x - m| / MAD.',
        pros_ja=['学習データに少し異常が混入しても影響を受けにくい', '高速で理解しやすい'],
        pros_en=['Robust to occasional outliers in training data', 'Fast and interpretable'],
        cons_ja=['多峰性分布には弱い', '時系列の順序関係は直接見ない'],
        cons_en=['Weak on multimodal distributions', 'Does not model temporal order'],
        highlight_ja='外れ値に頑健',
        highlight_en='Robust to outliers',
        default_params={'eps': 1e-06},
    )

    def fit(self, X_train: np.ndarray):
        self.median_ = np.median(X_train, axis=0)
        self.mad_ = np.median(np.abs(X_train - self.median_), axis=0) + float(self.params["eps"])
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        return np.max(0.6745 * np.abs(X - self.median_) / self.mad_, axis=1)

