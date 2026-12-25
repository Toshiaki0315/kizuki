"""Base interface for all Kizuki unsupervised anomaly detection methods."""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional
import time
import warnings

import numpy as np


def compute_auto_thresholds(
    train_scores: np.ndarray,
    warning_sigma: float = 2.0,
    anomaly_sigma: float = 3.5,
) -> Dict[str, float]:
    """Compute default warning and anomaly thresholds from normal training scores.

    A score equal to a threshold counts as reaching it, so when all training scores are the same
    (a stopped machine, a set value) both thresholds are put just above that score: otherwise
    every normal point would be flagged.
    """
    scores = np.asarray(train_scores, dtype=float)
    scores = scores[np.isfinite(scores)]
    if scores.size == 0:
        return {"warning_threshold": 0.5, "anomaly_threshold": 1.0}

    mean = float(np.mean(scores))
    std = float(np.std(scores))
    p95 = float(np.percentile(scores, 95))
    p99 = float(np.percentile(scores, 99))

    warning_thr = max(mean + warning_sigma * std, p95)
    anomaly_thr = max(mean + anomaly_sigma * std, p99)
    # The smallest step that survives rounding to 6 decimals, relative for large scores.
    step = 2e-6 * max(1.0, abs(mean))
    if std < step:
        warning_thr = float(np.max(scores)) + step
        anomaly_thr = warning_thr + step
    if anomaly_thr <= warning_thr:
        anomaly_thr = warning_thr + max(std, 1e-6)
    return {
        "warning_threshold": round(warning_thr, 6),
        "anomaly_threshold": round(anomaly_thr, 6),
    }


def thin_rows(X: np.ndarray, max_rows: int) -> np.ndarray:
    """At most `max_rows` rows, evenly spaced from the first to the last (X itself if it is small).

    For methods whose cost grows with the square of the training size (KDE, One-Class SVM):
    a long, steady normal range carries little more information than an even sample of it.
    """
    n = len(X)
    if n <= max_rows:
        return X
    return X[np.unique(np.round(np.linspace(0, n - 1, max_rows)).astype(int))]


def train_split_index(n_samples: int, train_ratio: float) -> int:
    """Index where the normal training range ends (at least 10, at most n_samples - 1)."""
    return max(10, min(n_samples - 1, int(n_samples * train_ratio)))


def train_start_index(n_samples: int, train_start_ratio: float, end_index: int) -> int:
    """Index where the normal training range starts, leaving at least 10 training points."""
    return max(0, min(int(n_samples * train_start_ratio), end_index - 10))


def evaluate_thresholds(
    scores: np.ndarray,
    warning_threshold: float,
    anomaly_threshold: float,
) -> List[str]:
    """Classify each point into 'normal', 'warning', or 'anomaly'."""
    labels: List[str] = []
    for s in scores:
        if s >= anomaly_threshold:
            labels.append("anomaly")
        elif s >= warning_threshold:
            labels.append("warning")
        else:
            labels.append("normal")
    return labels


@dataclass
class MethodMetadata:
    id: str
    category: str
    name_ja: str
    name_en: str
    summary_ja: str
    summary_en: str
    algorithm_ja: str
    algorithm_en: str
    pros_ja: List[str]
    pros_en: List[str]
    cons_ja: List[str]
    cons_en: List[str]
    default_params: Dict[str, Any] = field(default_factory=dict)
    highlight_ja: str = ""
    highlight_en: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "category": self.category,
            "name": {"ja": self.name_ja, "en": self.name_en},
            "summary": {"ja": self.summary_ja, "en": self.summary_en},
            "algorithm": {"ja": self.algorithm_ja, "en": self.algorithm_en},
            "pros": {"ja": self.pros_ja, "en": self.pros_en},
            "cons": {"ja": self.cons_ja, "en": self.cons_en},
            "highlight": {"ja": self.highlight_ja, "en": self.highlight_en},
            "default_params": self.default_params,
        }


class AnomalyDetectorBase(ABC):
    """All methods in methods/*.py must subclass this class."""

    METADATA: MethodMetadata

    #: Where the normal training range starts in the data given to `score` (set by fit_and_detect).
    #: Methods that carry a state from point to point start afresh there.
    train_start_index_: int = 0

    def __init__(self, params: Optional[Dict[str, Any]] = None) -> None:
        merged = dict(self.METADATA.default_params)
        # Unknown names are left out: a project saved by an earlier version may still have some.
        merged.update({name: value for name, value in (params or {}).items() if name in merged})
        self.params = merged

    @abstractmethod
    def fit(self, X_train: np.ndarray) -> "AnomalyDetectorBase":
        """Fit the unsupervised model on normal-range data X_train (n_samples, n_features)."""

    @abstractmethod
    def score(self, X: np.ndarray) -> np.ndarray:
        """Return anomaly scores (higher = more anomalous) of shape (n_samples,)."""

    def warm_up(self, n_features: int) -> None:
        """Fit a throwaway copy on tiny synthetic data so one-off lazy imports are not timed as training."""
        dummy = np.random.default_rng(0).normal(size=(64, n_features))
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                type(self)(params=self.params).fit(dummy)
        except Exception:  # warm-up is best effort; the real fit reports real errors
            pass

    def fit_and_detect(
        self,
        X: np.ndarray,
        train_ratio: float = 0.3,
        warning_threshold: Optional[float] = None,
        anomaly_threshold: Optional[float] = None,
        train_start_ratio: float = 0.0,
    ) -> Dict[str, Any]:
        """Fit on X[start:end] (the normal training range), score all of X and label it.

        start/end come from train_start_ratio/train_ratio; skipping a warm-up at the beginning
        keeps transients out of the model and the automatic thresholds.
        """
        X_arr = np.asarray(X, dtype=float)
        if X_arr.ndim == 1:
            X_arr = X_arr.reshape(-1, 1)

        n_samples = len(X_arr)
        split_idx = train_split_index(n_samples, train_ratio)
        start_idx = train_start_index(n_samples, train_start_ratio, split_idx)
        X_train = X_arr[start_idx:split_idx]
        self.train_start_index_ = start_idx

        self.warm_up(X_arr.shape[1])
        t0 = time.perf_counter()
        self.fit(X_train)
        fit_ms = (time.perf_counter() - t0) * 1000.0

        t1 = time.perf_counter()
        scores = np.asarray(self.score(X_arr), dtype=float)
        score_ms = (time.perf_counter() - t1) * 1000.0

        auto_thr = compute_auto_thresholds(scores[start_idx:split_idx])
        w_thr = float(warning_threshold) if warning_threshold is not None else auto_thr["warning_threshold"]
        a_thr = float(anomaly_threshold) if anomaly_threshold is not None else auto_thr["anomaly_threshold"]
        labels = evaluate_thresholds(scores, w_thr, a_thr)

        return {
            "method_id": self.METADATA.id,
            "train_ratio": train_ratio,
            "train_end_index": split_idx,
            "train_start_ratio": train_start_ratio,
            "train_start_index": start_idx,
            "params": self.params,
            "auto_thresholds": auto_thr,
            "applied_thresholds": {
                "warning_threshold": w_thr,
                "anomaly_threshold": a_thr,
            },
            "metrics": {
                "fit_ms": round(fit_ms, 2),
                "score_ms": round(score_ms, 2),
                "normal_count": labels.count("normal"),
                "warning_count": labels.count("warning"),
                "anomaly_count": labels.count("anomaly"),
            },
            "scores": np.round(scores, 6).tolist(),
            "labels": labels,
        }
