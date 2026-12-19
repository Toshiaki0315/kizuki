"""Kizuki unsupervised anomaly detection method: one_class_svm."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata, thin_rows


class OneClassSvmDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="one_class_svm",
        category="linear",
        name_ja='One-Class SVM',
        name_en='One-Class SVM',
        summary_ja='正常データの周りにカーネル法で境界（超球・超平面）を引くノベルティ検知手法。',
        summary_en='Kernel-based novelty detector learning a boundary around normal data.',
        algorithm_ja='RBFカーネル空間で正常データ領域を包み込む決定境界を学習し、境界からの距離をスコア化します。学習点が max_train_points より多いときは等間隔に間引きます。',
        algorithm_en='Learns a decision boundary in RBF kernel space; negative distance measures abnormality. Training data longer than max_train_points is thinned evenly.',
        pros_ja=['非線形な正常境界を表現できる', 'クリーンな正常学習データで高精度'],
        pros_en=['Models nonlinear normal regions', 'High accuracy on clean training data'],
        cons_ja=['データ数が多いと学習が遅い (O(n²〜n³))', 'nu・gamma 調整が重要'],
        cons_en=['Slow training on large datasets', 'Requires careful tuning of nu and gamma'],
        highlight_ja='非線形な正常領域',
        highlight_en='Non-linear normal region',
        default_params={'nu': 0.05, 'kernel': 'rbf', 'gamma': 'scale', 'max_train_points': 5000},
    )

    def fit(self, X_train: np.ndarray):
        from sklearn.preprocessing import StandardScaler
        from sklearn.svm import OneClassSVM
        self.scaler_ = StandardScaler().fit(X_train)
        Xs = thin_rows(self.scaler_.transform(X_train), int(self.params["max_train_points"]))
        self.n_train_ = len(Xs)
        self.model_ = OneClassSVM(
            nu=float(self.params["nu"]),
            kernel=str(self.params["kernel"]),
            gamma=self.params["gamma"],
        ).fit(Xs)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        Xs = self.scaler_.transform(X)
        return -self.model_.score_samples(Xs)

