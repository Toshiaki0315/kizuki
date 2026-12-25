"""Kizuki unsupervised anomaly detection method: pca."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class PcaDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="pca",
        category="linear",
        name_ja='PCA 再構成誤差',
        name_en='PCA Reconstruction Error',
        summary_ja='主成分分析で正常データを圧縮・復元し、復元誤差の大きさで異常を判定。',
        summary_en='Projects data onto principal components and uses reconstruction error as score.',
        algorithm_ja='正常データを低次元主成分空間に射影し、元の空間に戻した際の二乗誤差を異常スコアとします。主成分の数は、特徴量の数より1つ少ない数までです。',
        algorithm_en='Fits PCA on normal data and scores samples by squared reconstruction error. At most one component fewer than there are features is used.',
        pros_ja=['高速かつスケーラブル', '高次元センサデータに強い'],
        pros_en=['Fast and scalable', 'Works well on high-dimensional sensor arrays'],
        cons_ja=['線形関係しか表現できない', '1次元データでは特徴が出にくい'],
        cons_en=['Captures linear relationships only', 'Limited advantage on 1D signals'],
        highlight_ja='多変量の相関崩れ検知',
        highlight_en='Detects broken correlations',
        default_params={'n_components': 1},
    )

    def fit(self, X_train: np.ndarray):
        from sklearn.preprocessing import StandardScaler
        from sklearn.decomposition import PCA
        self.scaler_ = StandardScaler().fit(X_train)
        Xs = self.scaler_.transform(X_train)
        # Fewer components than features: with all of them nothing would be left as an error.
        n_comp = min(int(self.params["n_components"]), max(1, X_train.shape[1] - 1))
        self.pca_ = PCA(n_components=n_comp).fit(Xs)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        Xs = self.scaler_.transform(X)
        proj = self.pca_.transform(Xs)
        recon = self.pca_.inverse_transform(proj)
        err = np.mean((Xs - recon) ** 2, axis=1)
        if X.shape[1] == 1:
            return np.abs(Xs[:, 0])
        return err

