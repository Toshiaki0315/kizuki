"""Kizuki unsupervised anomaly detection method: gmm."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class GmmDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="gmm",
        category="probabilistic",
        name_ja='混合ガウスモデル (GMM)',
        name_en='Gaussian Mixture Model (GMM)',
        summary_ja='複数の正規分布の重ね合わせで正常データの確率密度を推定する手法。',
        summary_en='Probabilistic mixture of Gaussians scoring points by negative log-likelihood.',
        algorithm_ja='正常データを複数ガウス分布でモデル化し、対数尤度が低い（起きにくい）点ほど高スコアにします。',
        algorithm_en='Estimates density with k Gaussian components; scores equal negative log-likelihood.',
        pros_ja=['複数モードの正常状態を柔軟に表現', '確率的な解釈が可能'],
        pros_en=['Models multi-modal normal data', 'Provides probabilistic interpretation'],
        cons_ja=['成分数の選定が必要', '外れ値が学習データにあると歪みやすい'],
        cons_en=['Needs number of components', 'Sensitive to outliers in training set'],
        highlight_ja='多峰分布を確率で表現',
        highlight_en='Probabilistic multi-modal model',
        default_params={'n_components': 3, 'random_state': 42},
    )

    def fit(self, X_train: np.ndarray):
        from sklearn.preprocessing import StandardScaler
        from sklearn.mixture import GaussianMixture
        self.scaler_ = StandardScaler().fit(X_train)
        Xs = self.scaler_.transform(X_train)
        k = min(int(self.params["n_components"]), max(1, len(Xs)))
        self.model_ = GaussianMixture(n_components=k, random_state=int(self.params["random_state"])).fit(Xs)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        Xs = self.scaler_.transform(X)
        return -self.model_.score_samples(Xs)

