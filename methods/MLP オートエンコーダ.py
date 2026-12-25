"""Kizuki unsupervised anomaly detection method: mlp_autoencoder."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class MlpAutoencoderDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="mlp_autoencoder",
        category="neural",
        name_ja='MLP オートエンコーダ',
        name_en='MLP AutoEncoder',
        summary_ja='ニューラルネットで正常データを圧縮・復元し、復元誤差の大きさで異常を検知。',
        summary_en='Neural autoencoder trained on normal data; reconstruction error signals anomaly.',
        algorithm_ja='scikit-learn の MLPRegressor を恒等写像として学習し、入力と出力の二乗誤差を異常スコアにします。',
        algorithm_en='Trains an MLPRegressor as an identity map and scores samples by squared reconstruction error.',
        pros_ja=['非線形な正常パターンを学習可能', 'PyTorch不要の軽量構成で試せる'],
        pros_en=['Learns nonlinear normal patterns', 'Lightweight without requiring PyTorch'],
        cons_ja=['学習に時間がかかる場合がある', '過学習すると異常も復元してしまう'],
        cons_en=['Slower training than statistical models', 'Can overfit and reconstruct anomalies'],
        highlight_ja='複雑なパターンを学習',
        highlight_en='Learns complex patterns',
        default_params={'hidden_layer_sizes': [16, 8, 16], 'max_iter': 200, 'random_state': 42},
    )

    def fit(self, X_train: np.ndarray):
        from sklearn.preprocessing import StandardScaler
        from sklearn.neural_network import MLPRegressor
        self.scaler_ = StandardScaler().fit(X_train)
        Xs = self.scaler_.transform(X_train)
        hidden = tuple(self.params["hidden_layer_sizes"])
        self.model_ = MLPRegressor(
            hidden_layer_sizes=hidden,
            max_iter=int(self.params["max_iter"]),
            random_state=int(self.params["random_state"]),
            # Early stopping holds back 10% of the rows, and needs at least two of them.
            early_stopping=len(Xs) > 10,
        ).fit(Xs, Xs.ravel() if Xs.shape[1] == 1 else Xs)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        Xs = self.scaler_.transform(X)
        # With one feature the prediction is 1-D: keep it per row, or (n, 1) - (n,) becomes (n, n).
        recon = self.model_.predict(Xs).reshape(Xs.shape)
        return np.mean((Xs - recon) ** 2, axis=1)

