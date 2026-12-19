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
