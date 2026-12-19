"""Kizuki unsupervised anomaly detection method: sgd_ocsvm."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class SgdOcsvmDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="sgd_ocsvm",
        category="linear",
        name_ja='SGD One-Class SVM',
        name_en='SGD One-Class SVM',
        summary_ja='One-Class SVM を確率的勾配降下法で高速化した大規模データ向け手法。',
        summary_en='Online linear One-Class SVM scalable to large datasets via SGD.',
        algorithm_ja='標準化したデータを Nystroem 法で RBF カーネル特徴に近似写像し、その空間で線形 One-Class SVM を SGD で学習します。線形計算量のまま非線形な正常領域を表現できます。',
        algorithm_en='Maps standardized data to an approximate RBF kernel feature space (Nystroem) and fits a linear One-Class SVM there with SGD, giving a non-linear normal region at linear cost.',
        pros_ja=['大規模データでも高速', 'オンライン更新と相性が良い'],
        pros_en=['Fast on large datasets', 'Suitable for online updates'],
        cons_ja=['カーネル近似の gamma / 次元数に精度が左右される', 'パラメータに敏感'],
        cons_en=['Accuracy depends on kernel approximation gamma / components', 'Sensitive to hyperparameters'],
        highlight_ja='大規模データ向け',
        highlight_en='Scales to large data',
        default_params={'nu': 0.05, 'gamma': 0.5, 'n_components': 100, 'random_state': 42},
    )

    def fit(self, X_train: np.ndarray):
        from sklearn.preprocessing import StandardScaler
        from sklearn.kernel_approximation import Nystroem
        from sklearn.linear_model import SGDOneClassSVM
        from sklearn.pipeline import make_pipeline

        seed = int(self.params["random_state"])
        n_components = max(1, min(int(self.params["n_components"]), len(X_train)))
        self.model_ = make_pipeline(
            StandardScaler(),
            Nystroem(gamma=float(self.params["gamma"]), n_components=n_components, random_state=seed),
            SGDOneClassSVM(nu=float(self.params["nu"]), random_state=seed),
        ).fit(X_train)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        return -self.model_.score_samples(X)

