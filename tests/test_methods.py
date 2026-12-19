"""TDD starter tests for Kizuki anomaly detection methods."""
from __future__ import annotations

import numpy as np
import pytest

from methods.registry import discover_methods, list_method_metadata


def test_registry_has_20_methods():
    registry = discover_methods()
    assert len(registry) == 20


def test_metadata_has_bilingual_fields():
    meta_list = list_method_metadata()
    for m in meta_list:
        assert "ja" in m["name"] and "en" in m["name"]
        assert "ja" in m["summary"] and "en" in m["summary"]
        assert "ja" in m["algorithm"] and "en" in m["algorithm"]
        assert len(m["pros"]["ja"]) >= 1
        assert len(m["cons"]["ja"]) >= 1


@pytest.mark.parametrize("method_id", list(discover_methods().keys()))
def test_method_fit_and_detect_smoke(method_id: str):
    rng = np.random.default_rng(42)
    normal = rng.normal(0.0, 1.0, size=(300, 1))
    anomaly = rng.normal(8.0, 1.5, size=(100, 1))
    X = np.vstack([normal, anomaly])

    cls = discover_methods()[method_id]
    detector = cls()
    res = detector.fit_and_detect(X, train_ratio=0.5)

    assert len(res["scores"]) == len(X)
    assert len(res["labels"]) == len(X)
    assert res["auto_thresholds"]["anomaly_threshold"] > res["auto_thresholds"]["warning_threshold"]
    assert res["metrics"]["normal_count"] + res["metrics"]["warning_count"] + res["metrics"]["anomaly_count"] == len(X)


def test_manual_threshold_override():
    rng = np.random.default_rng(0)
    X = np.vstack([rng.normal(0, 1, (200, 1)), rng.normal(5, 1, (100, 1))])
    cls = discover_methods()["zscore"]
    res = cls().fit_and_detect(X, train_ratio=0.5, warning_threshold=100.0, anomaly_threshold=200.0)
    assert res["applied_thresholds"]["warning_threshold"] == 100.0
    assert res["metrics"]["anomaly_count"] == 0


@pytest.mark.parametrize("shift", [6.0, -6.0])
def test_sgd_ocsvm_detects_shifts_in_both_directions(shift: float):
    """A linear OC-SVM on centred data only flags one side; the kernel approximation must catch both."""
    rng = np.random.default_rng(7)
    X = np.vstack([rng.normal(0, 1, (300, 1)), rng.normal(shift, 1, (100, 1))])
    res = discover_methods()["sgd_ocsvm"]().fit_and_detect(X, train_ratio=0.5)
    tail = res["labels"][300:]
    assert tail.count("anomaly") / len(tail) >= 0.8
