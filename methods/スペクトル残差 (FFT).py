"""Kizuki unsupervised anomaly detection method: spectral_residual."""
from __future__ import annotations

import numpy as np
from methods.base import AnomalyDetectorBase, MethodMetadata


class SpectralResidualDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="spectral_residual",
        category="frequency",
        name_ja='スペクトル残差 (FFT)',
        name_en='Spectral Residual (FFT)',
        summary_ja='周波数領域で周期成分を取り除き、突出した周波数変化やスパイクを検知。',
        summary_en='Frequency-domain saliency detector using FFT spectral residual.',
        algorithm_ja='FFTで振幅スペクトルを対数変換し、平滑化スペクトルとの残差を逆FFTして異常顕著度を求めます。',
        algorithm_en='Computes log-amplitude spectrum minus smoothed spectrum, inverting FFT to obtain saliency.',
        pros_ja=['周期的な振動・回転機械の波形に強い', '事前学習が軽微'],
        pros_en=['Strong on periodic vibration signals', 'Lightweight modeling'],
        cons_ja=['ウィンドウ境界の影響を受けやすい', '非定常な運転切替に弱い'],
        cons_en=['Sensitive to window edges', 'Less suited to abrupt mode changes'],
        highlight_ja='急なスパイク検知',
        highlight_en='Detects sudden spikes',
        default_params={'window': 15},
    )

    def _saliency(self, x: np.ndarray, window: int) -> np.ndarray:
        fft = np.fft.rfft(x)
        mag = np.abs(fft) + 1e-8
        log_amp = np.log(mag)
        phase = np.angle(fft)
        width = min(max(3, window), len(log_amp))  # a short series has fewer frequencies than the window
        kernel = np.ones(width) / width
        avg_log = np.convolve(log_amp, kernel, mode="same")
        sr = log_amp - avg_log
        recon = np.fft.irfft(np.exp(sr + 1j * phase), n=len(x))
        return np.abs(recon)

    def fit(self, X_train: np.ndarray):
        self.mean_ = np.mean(X_train, axis=0)
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        w = int(self.params["window"])
        sals = [self._saliency(X[:, j] - self.mean_[j], w) for j in range(X.shape[1])]
        return np.max(np.vstack(sals), axis=0)

