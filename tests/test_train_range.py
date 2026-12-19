"""Tests for the automatic normal training range (methods/train_range.py)."""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from methods.train_range import estimate_train_range

ROOT = Path(__file__).resolve().parent.parent
N = 10_000


def noise(seed: int = 0, n: int = N, d: int = 1) -> np.ndarray:
    return np.random.default_rng(seed).normal(10.0, 1.0, (n, d))


def check_invariants(r: dict, n: int = N) -> None:
    assert 0 <= r["start_percent"] < r["end_percent"] <= 100
    assert 10 <= r["end_percent"] - r["start_percent"] <= 50
    # Indices are derived from the percents so the GUI and the engine agree on the range.
    assert r["start_index"] == n * r["start_percent"] // 100
    assert r["end_index"] == n * r["end_percent"] // 100
    assert r["mode"] in ("auto", "default")
    assert r["reason"]["ja"] and r["reason"]["en"]


def test_stationary_data_falls_back_to_default_30_percent():
    r = estimate_train_range(noise())
    check_invariants(r)
    assert (r["start_percent"], r["end_percent"], r["mode"]) == (0, 30, "default")
    assert r["change_index"] is None
    assert r["warmup_detected"] is False


def test_isolated_spikes_are_not_a_change():
    X = noise(1)
    X[np.random.default_rng(2).choice(N, 40, replace=False), 0] += 15.0
    r = estimate_train_range(X)
    assert r["mode"] == "default"


def test_mean_shift_ends_the_range_just_before_the_change():
    X = noise(3)
    X[4000:, 0] += 1.0
    r = estimate_train_range(X)
    check_invariants(r)
    assert r["mode"] == "auto"
    assert 36 <= r["end_percent"] <= 40
    assert 3800 <= r["change_index"] <= 4100
    assert "4,0" in r["reason"]["ja"] or "3,9" in r["reason"]["ja"]


def test_gradual_variance_growth_is_caught_early():
    X = noise(4)
    ramp = np.clip((np.arange(N) - 4500) / 3000, 0, None)
    X[:, 0] = 10.0 + (X[:, 0] - 10.0) * (1.0 + ramp)
    r = estimate_train_range(X)
    assert r["mode"] == "auto"
    assert 38 <= r["end_percent"] <= 47


def test_short_burst_ends_the_range_just_before_it():
    X = noise(10)
    X[4200:4400, 0] = 10.0 + (X[4200:4400, 0] - 10.0) * 5.0
    r = estimate_train_range(X)
    assert r["mode"] == "auto"
    assert 36 <= r["end_percent"] <= 42


def test_burst_after_tiny_noise_drift_is_not_traced_far_back():
    """レーザー加工機-出力パワー: a burst at about 42%; the sensitive CUSUM alone points to ~17%."""
    df = pd.read_csv(ROOT / "samples" / "レーザー加工機-出力パワー.csv")
    r = estimate_train_range(df.select_dtypes("number").to_numpy(float))
    assert r["mode"] == "auto"
    assert 35 <= r["end_percent"] <= 42


def test_change_in_any_feature_counts():
    X = noise(5, d=2)
    X[4000:, 1] -= 1.0
    r = estimate_train_range(X)
    assert r["mode"] == "auto"
    assert 36 <= r["end_percent"] <= 40


def test_late_change_is_capped_at_50_percent():
    X = noise(6)
    X[8000:, 0] += 2.0
    r = estimate_train_range(X)
    check_invariants(r)
    assert (r["mode"], r["end_percent"]) == ("auto", 50)
    assert "50%" in r["reason"]["ja"]


def test_warm_up_transient_is_excluded_from_the_start():
    X = noise(7)
    m = 800  # 8% warm-up decaying from +6 sigma
    X[:m, 0] += 6.0 * np.exp(-np.arange(m) / 200)
    X[5000:, 0] += 1.5
    r = estimate_train_range(X)
    check_invariants(r)
    assert r["warmup_detected"] is True
    assert 4 <= r["start_percent"] <= 10
    assert 45 <= r["end_percent"] <= 50
    assert "立ち上がり" in r["reason"]["ja"]


def test_short_series_uses_default():
    r = estimate_train_range(noise(8, n=150))
    check_invariants(r, n=150)
    assert (r["start_percent"], r["end_percent"], r["mode"]) == (0, 30, "default")


def test_constant_signal_does_not_crash():
    r = estimate_train_range(np.full((N, 1), 3.0))
    check_invariants(r)
    assert r["mode"] == "default"


def test_accepts_1d_input():
    r = estimate_train_range(noise(9)[:, 0])
    assert r["mode"] == "default"


@pytest.mark.parametrize("default", [0.0, 0.05, 0.9])
def test_rejects_invalid_default_ratio(default: float):
    with pytest.raises(ValueError):
        estimate_train_range(noise(), default_ratio=default)


def test_real_sample_stops_before_degradation():
    """CNCフライス盤-振動: normal first, degradation from roughly 38% onwards."""
    df = pd.read_csv(ROOT / "samples" / "CNCフライス盤-振動.csv")
    r = estimate_train_range(df.select_dtypes("number").to_numpy(float))
    check_invariants(r)
    assert r["mode"] == "auto"
    assert 30 <= r["end_percent"] <= 38


def test_transient_longer_than_20_percent_is_not_treated_as_warm_up():
    X = noise(11)
    X[:2200, 0] += 3.0  # 22% at another level: too long for a warm-up, so keep it in view
    r = estimate_train_range(X)
    check_invariants(r)
    assert r["start_percent"] == 0
    assert r["warmup_detected"] is False


def test_steady_trend_without_a_stable_stretch_starts_at_zero():
    r = estimate_train_range(np.linspace(0.0, 100.0, N))
    check_invariants(r)
    assert r["start_percent"] == 0


def test_no_stable_stretch_means_no_warm_up_is_removed():
    from methods.train_range import _first_stable_window

    assert _first_stable_window(np.ones(10, dtype=bool)) == 0
    assert _first_stable_window(np.array([True, True, False, False, False, True])) == 2
