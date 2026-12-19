"""TDD tests for the single-method CLI (methods/run_method.py)."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

from methods.data_loader import load_feature_matrix
from methods.run_method import main


def _write_csv(path: Path, columns: int = 1, n: int = 120) -> Path:
    rng = np.random.default_rng(1)
    X = np.vstack([rng.normal(0, 1, (n - 20, columns)), rng.normal(8, 1, (20, columns))])
    header = "timestamp," + ",".join(f"v{i}" for i in range(columns))
    rows = [f"2026-01-01 00:{i // 60:02d}:{i % 60:02d}," + ",".join(f"{x:.5f}" for x in row) for i, row in enumerate(X)]
    path.write_text("\n".join([header, *rows]) + "\n", encoding="utf-8")
    return path


def _run(argv, capsys):
    code = main(argv)
    return code, json.loads(capsys.readouterr().out)


def test_list_outputs_metadata_for_all_methods(capsys):
    code, out = _run(["--list"], capsys)
    assert code == 0
    assert len(out) == 20
    assert {"id", "name", "default_params"} <= set(out[0])


def test_runs_univariate_csv(tmp_path: Path, capsys):
    csv = _write_csv(tmp_path / "u.csv")
    code, out = _run(["--method", "zscore", "--csv", str(csv), "--train-ratio", "0.5"], capsys)
    assert code == 0
    assert out["method_id"] == "zscore"
    assert out["feature_columns"] == ["v0"]
    assert len(out["scores"]) == 120
    assert out["train_end_index"] == 60


def test_runs_multivariate_csv(tmp_path: Path, capsys):
    csv = _write_csv(tmp_path / "m.csv", columns=3)
    code, out = _run(["--method", "mahalanobis", "--csv", str(csv)], capsys)
    assert code == 0
    assert out["feature_columns"] == ["v0", "v1", "v2"]
    assert len(out["labels"]) == 120


def test_applies_params_and_manual_thresholds(tmp_path: Path, capsys):
    csv = _write_csv(tmp_path / "u.csv")
    code, out = _run(
        [
            "--method", "zscore", "--csv", str(csv), "--params", '{"eps": 0.5}',
            "--warning-threshold", "100", "--anomaly-threshold", "200",
        ],
        capsys,
    )
    assert code == 0
    assert out["params"]["eps"] == 0.5
    assert out["applied_thresholds"] == {"warning_threshold": 100.0, "anomaly_threshold": 200.0}
    assert out["metrics"]["anomaly_count"] == 0


@pytest.mark.parametrize(
    "argv_tail, fragment",
    [
        (["--csv", "{csv}"], "--method"),
        (["--method", "zscore"], "--csv"),
        (["--method", "nope", "--csv", "{csv}"], "nope"),
        (["--method", "zscore", "--csv", "{missing}"], "missing.csv"),
        (["--method", "zscore", "--csv", "{csv}", "--params", "{bad"], "--params"),
        (["--method", "zscore", "--csv", "{csv}", "--params", "[1, 2]"], "--params"),
        (["--method", "zscore", "--csv", "{csv}", "--train-ratio", "0"], "--train-ratio"),
        (["--method", "zscore", "--csv", "{csv}", "--train-ratio", "1.5"], "--train-ratio"),
        (["--method", "zscore", "--csv", "{csv}", "--warning-threshold", "5", "--anomaly-threshold", "1"], "threshold"),
        (["--method", "knn", "--csv", "{csv}", "--params", '{"n_neighbors": 0}'], "knn"),
    ],
)
def test_errors_are_reported_as_json(tmp_path: Path, capsys, argv_tail, fragment):
    csv = _write_csv(tmp_path / "u.csv")
    placeholders = {"{csv}": str(csv), "{missing}": str(tmp_path / "missing.csv")}
    argv = [placeholders.get(a, a) for a in argv_tail]
    code, out = _run(argv, capsys)
    assert code == 1
    assert fragment in out["error"]


def test_non_finite_scores_are_emitted_as_null(tmp_path: Path, capsys, monkeypatch):
    csv = _write_csv(tmp_path / "u.csv")
    from methods.registry import discover_methods

    monkeypatch.setattr(discover_methods()["zscore"], "score", lambda self, X: np.full(len(X), np.nan))
    code, out = _run(["--method", "zscore", "--csv", str(csv)], capsys)
    assert code == 0
    assert out["scores"][0] is None


def test_loader_rejects_missing_values(tmp_path: Path):
    csv = tmp_path / "gap.csv"
    csv.write_text("timestamp,value\n2026-01-01,1.0\n2026-01-02,\n2026-01-03,3.0\n", encoding="utf-8")
    with pytest.raises(ValueError, match="missing"):
        load_feature_matrix(csv)


def test_loader_rejects_empty_csv(tmp_path: Path):
    csv = tmp_path / "empty.csv"
    csv.write_text("timestamp,value\n", encoding="utf-8")
    with pytest.raises(ValueError):
        load_feature_matrix(csv)


def test_runs_with_a_training_start(tmp_path: Path, capsys):
    csv = _write_csv(tmp_path / "u.csv")
    code, out = _run(["--method", "zscore", "--csv", str(csv), "--train-ratio", "0.5", "--train-start", "0.25"], capsys)
    assert code == 0
    assert (out["train_start_index"], out["train_end_index"]) == (30, 60)


def test_rejects_training_start_after_end(tmp_path: Path, capsys):
    csv = _write_csv(tmp_path / "u.csv")
    code, out = _run(["--method", "zscore", "--csv", str(csv), "--train-ratio", "0.3", "--train-start", "0.4"], capsys)
    assert code == 1
    assert "--train-start" in out["error"]
