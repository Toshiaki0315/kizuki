"""TDD tests for methods/compare.py (multi-method batch comparison)."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

from methods.base import AnomalyDetectorBase, MethodMetadata
from methods.compare import compare_methods, main
from methods.data_loader import load_feature_matrix
from methods.registry import discover_methods


def _make_data(seed: int = 0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    normal = rng.normal(0.0, 1.0, size=(200, 1))
    anomaly = rng.normal(8.0, 1.0, size=(50, 1))
    return np.vstack([normal, anomaly])


class _BoomDetector(AnomalyDetectorBase):
    METADATA = MethodMetadata(
        id="boom",
        category="test",
        name_ja="ブーム",
        name_en="Boom",
        summary_ja="",
        summary_en="",
        algorithm_ja="",
        algorithm_en="",
        pros_ja=["-"],
        pros_en=["-"],
        cons_ja=["-"],
        cons_en=["-"],
    )

    def fit(self, X_train: np.ndarray):
        raise RuntimeError("fit exploded")

    def score(self, X: np.ndarray) -> np.ndarray:  # pragma: no cover
        return np.zeros(len(X))


class _NanDetector(_BoomDetector):
    def fit(self, X_train: np.ndarray):
        return self

    def score(self, X: np.ndarray) -> np.ndarray:
        return np.full(len(X), np.nan)


# --- compare_methods -------------------------------------------------------


def test_compare_runs_all_registered_methods_by_default():
    res = compare_methods(_make_data(), train_ratio=0.5)
    ids = [r["method_id"] for r in res["results"]]
    assert ids == list(discover_methods().keys())
    assert all(r["status"] == "ok" for r in res["results"])
    assert res["n_samples"] == 250
    assert res["train_ratio"] == 0.5


def test_compare_preserves_requested_order_for_subset():
    res = compare_methods(_make_data(), method_ids=["zscore", "iqr", "mad"])
    assert [r["method_id"] for r in res["results"]] == ["zscore", "iqr", "mad"]


def test_compare_uses_same_training_range_for_every_method():
    res = compare_methods(_make_data(), method_ids=["zscore", "iqr", "hbos"], train_ratio=0.4)
    assert {r["train_end_index"] for r in res["results"]} == {100}
    assert res["train_end_index"] == 100


def test_compare_rejects_unknown_method_ids():
    with pytest.raises(ValueError, match="nope"):
        compare_methods(_make_data(), method_ids=["zscore", "nope"])


def test_compare_rejects_empty_method_list():
    with pytest.raises(ValueError):
        compare_methods(_make_data(), method_ids=[])


def test_compare_applies_per_method_params():
    res = compare_methods(
        _make_data(),
        method_ids=["zscore", "iqr"],
        params_by_method={"zscore": {"eps": 0.5}},
    )
    by_id = {r["method_id"]: r for r in res["results"]}
    assert by_id["zscore"]["params"]["eps"] == 0.5
    assert by_id["iqr"]["params"] == discover_methods()["iqr"].METADATA.default_params


def test_compare_isolates_failing_method():
    registry = {"zscore": discover_methods()["zscore"], "boom": _BoomDetector}
    res = compare_methods(_make_data(), method_ids=["boom", "zscore"], registry=registry)
    boom, zscore = res["results"]
    assert boom["status"] == "error"
    assert "fit exploded" in boom["error"]
    assert "scores" not in boom
    assert zscore["status"] == "ok"


def test_compare_result_contains_comparison_fields():
    res = compare_methods(_make_data(), method_ids=["zscore"])
    r = res["results"][0]
    assert r["name"] == {"ja": "Zスコア法", "en": "Z-Score"}
    assert r["category"] == "statistical"
    for key in ("fit_ms", "score_ms", "normal_count", "warning_count", "anomaly_count"):
        assert key in r["metrics"]
    assert r["auto_thresholds"]["anomaly_threshold"] > r["auto_thresholds"]["warning_threshold"]
    assert len(r["scores"]) == 250
    assert len(r["labels"]) == 250


def test_compare_score_stats_describe_train_and_all_ranges():
    res = compare_methods(_make_data(), method_ids=["zscore"], train_ratio=0.5)
    stats = res["results"][0]["score_stats"]
    for part in ("train", "all"):
        s = stats[part]
        assert s["min"] <= s["p50"] <= s["p95"] <= s["p99"] <= s["max"]
        assert s["std"] >= 0.0
    # The anomalous tail lies outside training, so the overall max must be larger.
    assert stats["all"]["max"] > stats["train"]["max"]


def test_compare_can_omit_series_for_lightweight_output():
    res = compare_methods(_make_data(), method_ids=["zscore"], include_series=False)
    r = res["results"][0]
    assert "scores" not in r and "labels" not in r
    assert "score_stats" in r


def test_compare_can_omit_only_the_labels():
    """The GUI works the labels out from the scores and thresholds: sending them would only double the data."""
    res = compare_methods(_make_data(), method_ids=["zscore"], include_labels=False)
    r = res["results"][0]
    assert "labels" not in r and len(r["scores"]) == res["n_samples"]
    assert r["metrics"]["anomaly_count"] > 0


def test_cli_no_labels_keeps_scores_in_each_streamed_result(tmp_path: Path, capsys):
    csv = _write_sample_csv(tmp_path / "s.csv")
    assert main(["--csv", str(csv), "--methods", "zscore,iqr", "--no-labels", "--stream"]) == 0
    results = [e["result"] for e in _stream_lines(capsys) if e["type"] == "result"]
    assert [r["method_id"] for r in results] == ["zscore", "iqr"]
    assert all("labels" not in r and r["scores"] for r in results)


def test_compare_accepts_1d_input():
    X = _make_data().ravel()
    res = compare_methods(X, method_ids=["zscore"])
    assert res["n_samples"] == 250
    assert res["results"][0]["status"] == "ok"


def test_compare_output_is_strict_json_serializable():
    res = compare_methods(_make_data(), method_ids=["zscore", "iqr"])
    json.dumps(res, allow_nan=False)


def test_compare_keeps_output_valid_json_when_scores_are_not_finite():
    res = compare_methods(_make_data(), method_ids=["nan"], registry={"nan": _NanDetector})
    r = res["results"][0]
    assert r["status"] == "ok"
    assert r["scores"][0] is None
    assert r["score_stats"]["all"]["max"] == 0.0
    json.dumps(res, allow_nan=False)


# --- data_loader -----------------------------------------------------------


def test_load_feature_matrix_drops_time_columns(tmp_path: Path):
    csv = tmp_path / "multi.csv"
    csv.write_text("timestamp,a,b\n2026-01-01,1.0,2.0\n2026-01-02,3.0,4.0\n", encoding="utf-8")
    X, cols = load_feature_matrix(csv)
    assert cols == ["a", "b"]
    assert X.shape == (2, 2)
    assert X.dtype == float


def test_load_feature_matrix_rejects_csv_without_numeric_features(tmp_path: Path):
    csv = tmp_path / "bad.csv"
    csv.write_text("timestamp,label\n2026-01-01,foo\n", encoding="utf-8")
    with pytest.raises(ValueError):
        load_feature_matrix(csv)


# --- CLI -------------------------------------------------------------------


def _write_sample_csv(path: Path) -> Path:
    X = _make_data().ravel()
    lines = ["timestamp,value"] + [f"2026-01-01 00:00:{i:03d},{v:.6f}" for i, v in enumerate(X)]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def test_cli_outputs_comparison_json(tmp_path: Path, capsys):
    csv = _write_sample_csv(tmp_path / "s.csv")
    code = main(["--csv", str(csv), "--methods", "zscore,iqr", "--train-ratio", "0.5", "--no-series"])
    assert code == 0
    out = json.loads(capsys.readouterr().out)
    assert [r["method_id"] for r in out["results"]] == ["zscore", "iqr"]
    assert out["feature_columns"] == ["value"]
    assert "scores" not in out["results"][0]


def test_cli_passes_params_json(tmp_path: Path, capsys):
    csv = _write_sample_csv(tmp_path / "s.csv")
    code = main(["--csv", str(csv), "--methods", "zscore", "--params", '{"zscore": {"eps": 0.25}}'])
    assert code == 0
    out = json.loads(capsys.readouterr().out)
    assert out["results"][0]["params"]["eps"] == 0.25


def test_cli_reports_unknown_method_as_json_error(tmp_path: Path, capsys):
    csv = _write_sample_csv(tmp_path / "s.csv")
    code = main(["--csv", str(csv), "--methods", "zscore,nope"])
    assert code == 1
    assert "nope" in json.loads(capsys.readouterr().out)["error"]


def test_cli_reports_missing_csv_as_json_error(tmp_path: Path, capsys):
    code = main(["--csv", str(tmp_path / "missing.csv")])
    assert code == 1
    assert "error" in json.loads(capsys.readouterr().out)


def test_cli_reports_invalid_params_json(tmp_path: Path, capsys):
    csv = _write_sample_csv(tmp_path / "s.csv")
    code = main(["--csv", str(csv), "--params", "{not json"])
    assert code == 1
    assert "error" in json.loads(capsys.readouterr().out)


@pytest.mark.parametrize(
    "extra, fragment",
    [(["--train-ratio", "0"], "--train-ratio"), (["--params", "[1]"], "--params")],
)
def test_cli_validates_inputs_like_run_method(tmp_path: Path, capsys, extra, fragment):
    csv = _write_sample_csv(tmp_path / "s.csv")
    code = main(["--csv", str(csv), "--methods", "zscore", *extra])
    assert code == 1
    assert fragment in json.loads(capsys.readouterr().out)["error"]


def test_compare_trains_every_method_on_the_same_shifted_range():
    X = _make_data()
    out = compare_methods(X, method_ids=["zscore", "iqr"], train_ratio=0.6, train_start_ratio=0.2)
    assert (out["train_start_index"], out["train_end_index"]) == (50, 150)
    assert out["train_start_ratio"] == 0.2
    for r in out["results"]:
        assert (r["train_start_index"], r["train_end_index"]) == (50, 150)
        scores = np.asarray(r["scores"], dtype=float)
        assert r["score_stats"]["train"]["max"] == pytest.approx(scores[50:150].max(), abs=1e-6)


def test_cli_accepts_train_start(tmp_path: Path, capsys):
    csv = _write_sample_csv(tmp_path / "s.csv")
    code = main(["--csv", str(csv), "--methods", "zscore", "--train-start", "0.1", "--train-ratio", "0.5", "--no-series"])
    assert code == 0
    assert json.loads(capsys.readouterr().out)["train_start_index"] == 25


@pytest.mark.parametrize("start", ["-0.1", "0.5", "0.7"])
def test_cli_rejects_train_start_outside_the_range(tmp_path: Path, capsys, start):
    csv = _write_sample_csv(tmp_path / "s.csv")
    code = main(["--csv", str(csv), "--methods", "zscore", "--train-ratio", "0.5", "--train-start", start])
    assert code == 1
    assert "--train-start" in json.loads(capsys.readouterr().out)["error"]


# --- streaming mode: one JSON line per method, for progress and cancelling in the GUI ---------


def _stream_lines(capsys) -> list:
    return [json.loads(line) for line in capsys.readouterr().out.splitlines() if line.strip()]


def test_compare_reports_each_method_through_the_callback():
    events = []
    out = compare_methods(
        _make_data(), method_ids=["zscore", "mad"], include_series=False,
        on_event=lambda e: events.append(e),
    )
    assert [(e["type"], e["method_id"], e["index"], e["total"]) for e in events] == [
        ("start", "zscore", 0, 2), ("result", "zscore", 0, 2),
        ("start", "mad", 1, 2), ("result", "mad", 1, 2),
    ]
    assert events[1]["result"] == out["results"][0]


def test_cli_stream_prints_one_json_line_per_event(tmp_path: Path, capsys):
    csv = _write_sample_csv(tmp_path / "s.csv")
    assert main(["--csv", str(csv), "--methods", "zscore,iqr", "--stream"]) == 0
    lines = _stream_lines(capsys)
    assert [line["type"] for line in lines] == ["start", "result", "start", "result", "done"]
    assert lines[1]["result"]["method_id"] == "zscore" and "scores" in lines[1]["result"]
    done = lines[-1]
    assert done["n_samples"] > 0 and done["feature_columns"] == ["value"]
    assert "results" not in done  # already sent line by line


def test_cli_stream_reports_input_errors_as_a_single_error_line(tmp_path: Path, capsys):
    assert main(["--csv", str(tmp_path / "missing.csv"), "--stream"]) == 1
    lines = _stream_lines(capsys)
    assert len(lines) == 1 and "error" in lines[0]
