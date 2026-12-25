"""TDD tests for the waveform preview loader used by the GUI."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from methods.data_loader import load_feature_matrix, load_series, main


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


def test_shift_jis_csv_is_read(tmp_path: Path):
    """Excel and many loggers on Japanese Windows write CP932, not UTF-8."""
    csv = tmp_path / "sjis.csv"
    csv.write_bytes("時刻,振動①\n2026-01-01 00:00:00,1.5\n2026-01-01 00:00:10,2.5\n".encode("cp932"))
    s = load_series(csv)
    assert s["feature_columns"] == ["振動①"]
    assert s["timestamps"] == ["2026-01-01 00:00:00", "2026-01-01 00:00:10"]
    assert load_feature_matrix(csv)[0].ravel().tolist() == [1.5, 2.5]


def test_utf8_with_a_byte_order_mark_is_read(tmp_path: Path):
    csv = tmp_path / "bom.csv"
    csv.write_bytes("時刻,振動\n1,1.5\n2,2.5\n".encode("utf-8-sig"))
    assert load_series(csv)["feature_columns"] == ["振動"]


def test_unknown_encoding_says_which_ones_are_read(tmp_path: Path):
    csv = tmp_path / "bad.csv"
    csv.write_bytes("température\n1\n".encode("latin-1") + b"\x81\n")
    with pytest.raises(ValueError, match="UTF-8.*Shift_JIS"):
        load_series(csv)


@pytest.mark.parametrize("name", ["時刻", "日時", "タイムスタンプ", "測定日時"])
def test_japanese_time_columns_are_not_features(tmp_path: Path, name: str):
    s = load_series(_write(tmp_path / "t.csv", f"{name},振動\n1,1.5\n2,2.5\n"))
    assert s["feature_columns"] == ["振動"]
    assert s["timestamps"] == ["1", "2"]


@pytest.mark.parametrize("names", ["日付,時刻", "date,time"])
def test_date_and_time_in_two_columns_make_one_timestamp(tmp_path: Path, names: str):
    s = load_series(_write(tmp_path / "dt.csv", f"{names},v\n2026-01-01,00:00:00,1\n2026-01-01,00:00:10,2\n"))
    assert s["timestamps"] == ["2026-01-01 00:00:00", "2026-01-01 00:00:10"]


@pytest.mark.parametrize("numbers", [(0, 1, 2), (3, 7, 8)])
def test_an_unnamed_row_number_column_is_not_a_feature(tmp_path: Path, numbers):
    """What pandas writes with to_csv(); a filtered frame leaves gaps in it."""
    rows = "".join(f"{n},{v}\n" for n, v in zip(numbers, (1.5, 0.5, 2.5)))
    assert load_series(_write(tmp_path / "i.csv", f",v\n{rows}"))["feature_columns"] == ["v"]


def test_an_unnamed_column_of_measurements_stays_a_feature(tmp_path: Path):
    s = load_series(_write(tmp_path / "u.csv", ",v\n0.3,1\n0.1,2\n0.2,3\n"))
    assert s["feature_columns"] == ["Unnamed: 0", "v"]


def test_a_text_cell_in_a_sensor_column_is_an_error(tmp_path: Path):
    """The column used to disappear without a word."""
    csv = _write(tmp_path / "e.csv", "a,b\n1,1\n2,2\n3,ERR\n4,4\n5,---\n")
    with pytest.raises(ValueError, match=r"Column 'b'.*2 .*'ERR'.*row 3"):
        load_series(csv)
    with pytest.raises(ValueError, match="Column 'b'"):
        load_feature_matrix(csv)


def test_text_columns_are_still_skipped(tmp_path: Path):
    s = load_series(_write(tmp_path / "x.csv", "machine,lot,a\nM1,A1,1\nM1,12,2\nM1,A3,3\n"))
    assert s["feature_columns"] == ["a"]


def test_fingerprint_tells_the_same_values_from_others(tmp_path: Path):
    text = "timestamp,a,b\n1,1.0,2.0\n2,3.0,4.0\n"
    first = load_series(_write(tmp_path / "a.csv", text))["fingerprint"]
    assert first == load_series(_write(tmp_path / "b.csv", text.replace("1.0", "1.00")))["fingerprint"]
    assert first != load_series(_write(tmp_path / "c.csv", text.replace("3.0", "3.1")))["fingerprint"]
    assert first != load_series(_write(tmp_path / "d.csv", "a,b\n1.0,3.0\n2.0,4.0\n"))["fingerprint"]
