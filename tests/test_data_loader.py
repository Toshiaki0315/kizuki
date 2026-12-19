"""TDD tests for the waveform preview loader used by the GUI."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from methods.data_loader import load_series, main


def _write(path: Path, text: str) -> Path:
    path.write_text(text, encoding="utf-8")
    return path


def test_load_series_returns_timestamps_and_columns(tmp_path: Path):
    csv = _write(tmp_path / "a.csv", "timestamp,a,b\n2026-01-01 00:00:00,1.0,2.0\n2026-01-01 00:00:10,3.0,4.0\n")
    s = load_series(csv)
    assert s["n_samples"] == 2
    assert s["feature_columns"] == ["a", "b"]
    assert s["timestamps"] == ["2026-01-01 00:00:00", "2026-01-01 00:00:10"]
    assert s["values"] == [[1.0, 3.0], [2.0, 4.0]]


def test_load_series_without_time_column(tmp_path: Path):
    csv = _write(tmp_path / "b.csv", "value\n1\n2\n3\n")
    s = load_series(csv)
    assert s["timestamps"] is None
    assert s["values"] == [[1.0, 2.0, 3.0]]


def test_cli_prints_series_json(tmp_path: Path, capsys):
    csv = _write(tmp_path / "c.csv", "timestamp,value\n2026-01-01,1.5\n2026-01-02,2.5\n")
    assert main(["--csv", str(csv)]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["values"] == [[1.5, 2.5]]


@pytest.mark.parametrize("content", [None, "timestamp,value\n"])
def test_cli_reports_errors_as_json(tmp_path: Path, capsys, content):
    path = tmp_path / "x.csv"
    if content is not None:
        _write(path, content)
    assert main(["--csv", str(path)]) == 1
    assert "error" in json.loads(capsys.readouterr().out)


def test_load_series_suggests_a_training_range(tmp_path: Path):
    csv = _write(tmp_path / "d.csv", "value\n" + "\n".join(str(i % 7) for i in range(50)) + "\n")
    s = load_series(csv)
    r = s["train_range"]
    assert (r["start_percent"], r["end_percent"], r["mode"]) == (0, 30, "default")
    assert r["reason"]["ja"]


# --- ground-truth label column (optional, used only for evaluation) -------------------------


def test_label_column_is_ground_truth_not_a_feature(tmp_path: Path):
    csv = _write(tmp_path / "l.csv", "timestamp,value,label\nt0,1.0,0\nt1,2.0,0\nt2,9.0,1\n")
    s = load_series(csv)
    assert s["feature_columns"] == ["value"]
    assert s["values"] == [[1.0, 2.0, 9.0]]
    assert s["ground_truth"] == {"column": "label", "labels": [0, 0, 1]}


@pytest.mark.parametrize("name", ["Label", "is_anomaly", "anomaly", "ground_truth"])
def test_label_column_names_are_recognised_case_insensitively(tmp_path: Path, name: str):
    csv = _write(tmp_path / "n.csv", f"value,{name}\n1.0,0\n2.0,1\n")
    assert load_series(csv)["ground_truth"]["labels"] == [0, 1]


def test_boolean_labels_are_accepted(tmp_path: Path):
    csv = _write(tmp_path / "b.csv", "value,label\n1.0,false\n2.0,true\n")
    assert load_series(csv)["ground_truth"]["labels"] == [0, 1]


def test_without_label_column_ground_truth_is_none(tmp_path: Path):
    csv = _write(tmp_path / "x.csv", "value\n1\n2\n")
    assert load_series(csv)["ground_truth"] is None


def test_feature_matrix_never_uses_the_label_column(tmp_path: Path):
    from methods.data_loader import load_feature_matrix

    csv = _write(tmp_path / "f.csv", "value,label\n1.0,0\n2.0,1\n")
    X, columns = load_feature_matrix(csv)
    assert columns == ["value"]
    assert X.tolist() == [[1.0], [2.0]]


@pytest.mark.parametrize("values", [["0", "2"], ["0", ""], ["0", "x"]])
def test_label_column_must_hold_only_zero_or_one(tmp_path: Path, values):
    rows = "".join(f"{i}.0,{v}\n" for i, v in enumerate(values))
    csv = _write(tmp_path / "e.csv", f"value,label\n{rows}")
    with pytest.raises(ValueError, match="label"):
        load_series(csv)
