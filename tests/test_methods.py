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


def test_metadata_has_bilingual_highlight():
    """Short trait shown in the GUI comparison table (no ground truth, so no ranking)."""
    for m in list_method_metadata():
        assert m["highlight"]["ja"].strip(), m["id"]
        assert m["highlight"]["en"].strip(), m["id"]


def test_fit_time_excludes_one_off_library_imports():
    """The first fit in a process pays for lazy imports (~1 s for scikit-learn); that is not training time."""
    import time

    from methods.base import AnomalyDetectorBase, MethodMetadata

    class SlowFirstImport(AnomalyDetectorBase):
        METADATA = MethodMetadata(
            id="slow_first", category="test", name_ja="", name_en="", summary_ja="", summary_en="",
            algorithm_ja="", algorithm_en="", pros_ja=[], pros_en=[], cons_ja=[], cons_en=[],
        )
        imported = False

        def fit(self, X_train):
            if not SlowFirstImport.imported:
                time.sleep(0.3)  # stands in for "from sklearn... import ..."
                SlowFirstImport.imported = True
            return self

        def score(self, X):
            return np.zeros(len(X))

    X = np.random.default_rng(0).normal(size=(100, 2))
    res = SlowFirstImport().fit_and_detect(X)
    assert res["metrics"]["fit_ms"] < 100


def test_method_files_are_named_after_their_display_name():
    """Each script is `<METADATA.name_ja>.py` so a copied file shows which method it holds."""
    from pathlib import Path

    for cls in discover_methods().values():
        module_file = Path(__import__("sys").modules[cls.__module__].__file__)
        assert module_file.name == f"{cls.METADATA.name_ja}.py", cls.METADATA.id


def test_training_range_can_start_after_the_beginning():
    """train_start_ratio skips a warm-up: only X[start:end] trains the model and thresholds."""
    import numpy as np
    from methods.base import compute_auto_thresholds, train_start_index

    rng = np.random.default_rng(0)
    X = rng.normal(0.0, 1.0, (1000, 1))
    X[:200] += 50.0  # warm-up far away from the normal level
    cls = discover_methods()["zscore"]

    result = cls().fit_and_detect(X, train_ratio=0.5, train_start_ratio=0.2)
    assert (result["train_start_index"], result["train_end_index"]) == (200, 500)
    assert result["train_start_ratio"] == 0.2

    ref = cls()
    ref.fit(X[200:500])
    expected = compute_auto_thresholds(np.asarray(ref.score(X))[200:500])
    assert result["auto_thresholds"] == expected
    assert train_start_index(1000, 0.0, 500) == 0


def test_train_start_index_keeps_at_least_ten_training_points():
    from methods.base import train_start_index

    assert train_start_index(1000, 0.2, 500) == 200
    assert train_start_index(1000, 0.495, 500) == 490
    assert train_start_index(1000, -0.5, 500) == 0


@pytest.mark.parametrize("n_features", [1, 3])
def test_autoencoder_scores_each_point_by_its_own_reconstruction_error(n_features: int):
    """With one feature, MLPRegressor predicts a 1-D array: (n, 1) - (n,) must not broadcast to (n, n)."""
    rng = np.random.default_rng(3)
    X = rng.normal(0, 1, (400, n_features))
    X[300:] += 5
    detector = discover_methods()["mlp_autoencoder"]().fit(X[:200])
    scores = detector.score(X)
    assert scores.shape == (400,)
    one_by_one = np.array([detector.score(X[i : i + 1])[0] for i in range(0, 400, 40)])
    np.testing.assert_allclose(scores[::40], one_by_one, rtol=1e-9)
    assert scores[300:].mean() > 2 * scores[:200].mean()


#: Methods that score a point from the points around it (time-series and frequency methods).
SEQUENTIAL = {"cusum", "ewma_residual", "spectral_residual"}


@pytest.mark.parametrize("method_id", sorted(set(discover_methods()) - SEQUENTIAL))
def test_point_methods_score_each_point_on_its_own(method_id: str):
    """Scoring all points at once gives each the same score as scoring it alone (no cross-talk)."""
    rng = np.random.default_rng(3)
    X = rng.normal(0, 1, (400, 1))
    X[300:] += 5
    detector = discover_methods()[method_id]().fit(X[:200])
    scores = detector.score(X)
    assert scores.shape == (400,)
    one_by_one = np.array([detector.score(X[i : i + 1])[0] for i in range(0, 400, 40)])
    np.testing.assert_allclose(scores[::40], one_by_one, rtol=1e-6)


def test_sequential_methods_are_the_time_series_and_frequency_ones():
    categories = {mid: cls.METADATA.category for mid, cls in discover_methods().items()}
    assert {mid for mid, c in categories.items() if c in ("timeseries", "frequency")} == SEQUENTIAL


def test_thin_rows_keeps_evenly_spaced_rows_from_first_to_last():
    from methods.base import thin_rows

    X = np.arange(100, dtype=float).reshape(-1, 1)
    thinned = thin_rows(X, 5)
    assert thinned[:, 0].tolist() == [0, 25, 50, 74, 99]
    assert thin_rows(X, 100) is X
    assert thin_rows(X, 1000) is X


@pytest.mark.parametrize("method_id", ["kde", "one_class_svm"])
def test_heavy_methods_train_on_at_most_max_train_points(method_id: str):
    """KDE and One-Class SVM grow with the square of the training size: thin it evenly."""
    rng = np.random.default_rng(5)
    X = rng.normal(0, 1, (3000, 1))
    cls = discover_methods()[method_id]
    assert cls.METADATA.default_params["max_train_points"] == 5000
    small = cls({"max_train_points": 500}).fit(X)
    assert small.n_train_ == 500
    full = cls().fit(X)
    assert full.n_train_ == 3000


def test_kde_scores_repeated_values_once_with_the_same_result():
    """Sensor values are rounded, so many repeat: score each distinct row once, exactly."""
    rng = np.random.default_rng(6)
    X = np.round(rng.normal(0, 1, (2000, 2)), 1)
    detector = discover_methods()["kde"]().fit(X[:500])
    direct = -detector.model_.score_samples(detector.scaler_.transform(X))
    np.testing.assert_allclose(detector.score(X), direct, rtol=1e-12)
