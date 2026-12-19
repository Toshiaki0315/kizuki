"""Kizuki unsupervised anomaly detection method: iqr."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class IqrDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="iqr",
        category="statistical",
        name_ja='四分位範囲法 (IQR)',
        name_en='Interquartile Range (IQR)',
        summary_ja='箱ひげ図でおなじみの第1・第3四分位数を用いた直感的な異常検知手法。',
        summary_en='Intuitive boxplot-based method using the 25th and 75th percentiles.',
        algorithm_ja='Q1, Q3, IQR=Q3-Q1 を求め、四分位範囲の外側へどれだけ飛び出しているかをスコア化します。',
        algorithm_en='Measures how far each sample lies outside [Q1, Q3] normalized by IQR.',
        pros_ja=['非正規分布でも比較的扱いやすい', '初心者への説明に最適'],
        pros_en=['Handles skewed distributions better than Z-score', 'Great for teaching beginners'],
        cons_ja=['多変量の相関を捉えにくい', '急激なサイクル変化に弱い'],
        cons_en=['Ignores multivariate correlations', 'Weak against cyclical regime shifts'],
        highlight_ja='分布の仮定が不要',
        highlight_en='No distribution assumption',
        default_params={'eps': 1e-06},
    )

    def fit(self, X_train: np.ndarray):
        self.q1_ = np.percentile(X_train, 25, axis=0)
        self.q3_ = np.percentile(X_train, 75, axis=0)
        self.iqr_ = (self.q3_ - self.q1_) + float(self.params["eps"])
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        below = np.maximum(0.0, self.q1_ - X)
        above = np.maximum(0.0, X - self.q3_)
        return np.max((below + above) / self.iqr_, axis=1)

