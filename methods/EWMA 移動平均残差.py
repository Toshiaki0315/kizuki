"""Kizuki unsupervised anomaly detection method: ewma_residual."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class EwmaResidualDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="ewma_residual",
        category="timeseries",
        name_ja='EWMA 移動平均残差',
        name_en='EWMA Residual',
        summary_ja='指数加重移動平均との差分から急変やドリフトを捉える時系列手法。',
        summary_en='Time-series method detecting sudden shifts and drift via EWMA residuals.',
        algorithm_ja='指数加重移動平均を逐次計算し、実測値との残差を学習時の残差標準偏差で正規化します。',
        algorithm_en='Computes an exponentially weighted moving average and scores standardized residuals.',
        pros_ja=['時系列の緩やかな変化に追従しやすい', '計算が軽くリアルタイム向き'],
        pros_en=['Tracks gradual baseline drift', 'Lightweight and streaming-friendly'],
        cons_ja=['急な異常が長く続くと平均が引っ張られる', 'alpha の調整が必要'],
        cons_en=['Sustained anomalies pull the average', 'Requires tuning smoothing factor alpha'],
        highlight_ja='時系列トレンド追従',
        highlight_en='Tracks time-series trends',
        default_params={'alpha': 0.1, 'eps': 1e-06},
    )

    def _ewma(self, X: np.ndarray, alpha: float) -> np.ndarray:
        out = np.empty_like(X, dtype=float)
        out[0] = X[0]
        for i in range(1, len(X)):
            out[i] = alpha * X[i] + (1.0 - alpha) * out[i - 1]
        return out

    def fit(self, X_train: np.ndarray):
        alpha = float(self.params["alpha"])
        smooth = self._ewma(X_train, alpha)
        self.res_std_ = np.std(X_train - smooth, axis=0) + float(self.params["eps"])
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        alpha = float(self.params["alpha"])
        smooth = self._ewma(X, alpha)
        return np.max(np.abs(X - smooth) / self.res_std_, axis=1)

