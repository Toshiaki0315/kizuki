"""Kizuki unsupervised anomaly detection method: cusum."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class CusumDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="cusum",
        category="timeseries",
        name_ja='CUSUM 累積和法',
        name_en='CUSUM Change Detection',
        summary_ja='小さな平均値ドリフトの蓄積を鋭敏に検出する品質管理の定番手法。',
        summary_en='Classic SPC method sensitive to small sustained mean shifts.',
        algorithm_ja='正常平均からの正負のズレを累積し、許容スラック k を超えた累積量を異常スコアとします。累積は正常学習範囲の先頭で0に戻し、それより前の立ち上がりを持ち込みません。',
        algorithm_en='Accumulates positive and negative deviations exceeding slack k from the normal mean. The sums restart at zero where the training range begins, so an earlier warm-up is not carried in.',
        pros_ja=['わずかな劣化トレンドを早期発見できる', '工場のSPCと相性が良い'],
        pros_en=['Early detection of subtle drift', 'Aligns well with factory SPC practices'],
        cons_ja=['単発スパイクの直後にスコアが残りやすい', 'k の設定に依存する'],
        cons_en=['Score decays slowly after a single spike', 'Sensitive to slack parameter k'],
        highlight_ja='緩やかなドリフト検知',
        highlight_en='Detects gradual drift',
        default_params={'k': 0.5, 'eps': 1e-06},
    )

    def fit(self, X_train: np.ndarray):
        self.mean_ = np.mean(X_train, axis=0)
        self.std_ = np.std(X_train, axis=0) + float(self.params["eps"])
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        k = float(self.params["k"])
        z = (X - self.mean_) / self.std_
        s_pos = np.zeros(X.shape[1])
        s_neg = np.zeros(X.shape[1])
        out = np.zeros(len(X))
        for i in range(len(X)):
            if i == self.train_start_index_:  # do not carry a warm-up into the training range
                s_pos, s_neg = np.zeros_like(s_pos), np.zeros_like(s_neg)
            s_pos = np.maximum(0.0, s_pos + z[i] - k)
            s_neg = np.maximum(0.0, s_neg - z[i] - k)
            out[i] = float(np.max(np.maximum(s_pos, s_neg)))
        return out

