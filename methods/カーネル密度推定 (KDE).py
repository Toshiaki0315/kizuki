"""Kizuki unsupervised anomaly detection method: kde."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata, thin_rows


class KdeDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="kde",
        category="probabilistic",
        name_ja='カーネル密度推定 (KDE)',
        name_en='Kernel Density Estimation (KDE)',
        summary_ja='分布形状を仮定せず滑らかな確率密度を推定して低密度領域を検出。',
        summary_en='Non-parametric density estimator flagging low-density samples.',
        algorithm_ja='各正常点の周りにガウスカーネルを置いて密度を推定し、負の対数密度を異常スコアにします。学習点が max_train_points より多いときは等間隔に間引きます。',
        algorithm_en='Places Gaussian kernels over training samples and scores by negative log-density. Training data longer than max_train_points is thinned evenly.',
        pros_ja=['複雑な分布形状にも柔軟に対応', '1〜数次元で高精度'],
        pros_en=['Flexible for complex distributions', 'Accurate in low dimensions'],
        cons_ja=['データ量・次元数が多いと重い', 'bandwidth 設定が重要'],
        cons_en=['Slow on large/high-D data', 'Sensitive to bandwidth'],
        highlight_ja='分布形状を柔軟に推定',
        highlight_en='Flexible density shape',
        default_params={'bandwidth': 0.5, 'max_train_points': 5000},
    )

    def fit(self, X_train: np.ndarray):
        from sklearn.preprocessing import StandardScaler
        from sklearn.neighbors import KernelDensity
        self.scaler_ = StandardScaler().fit(X_train)
        Xs = thin_rows(self.scaler_.transform(X_train), int(self.params["max_train_points"]))
        self.n_train_ = len(Xs)
        self.model_ = KernelDensity(bandwidth=float(self.params["bandwidth"])).fit(Xs)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        # Every score sums a kernel over all training points; sensor values are rounded and
        # repeat a lot, so score each distinct row once (same result, far less work).
        rows, inverse = np.unique(self.scaler_.transform(X), axis=0, return_inverse=True)
        return -self.model_.score_samples(rows)[inverse.reshape(-1)]

