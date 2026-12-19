"""Tests for scripts/make_labeled_samples.py and the samples with a known ground truth."""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import numpy as np
import pytest

from methods.data_loader import load_series

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("make_labeled_samples", ROOT / "scripts" / "make_labeled_samples.py")
gen = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = gen  # dataclasses look their module up while the script runs
_spec.loader.exec_module(gen)  # type: ignore[union-attr]

SAMPLES = list(gen.SAMPLES)
IDS = [s.file_name for s in SAMPLES]


def test_names_follow_the_sample_naming_and_say_they_have_a_ground_truth():
    for sample in SAMPLES:
        machine, kind = Path(sample.file_name).stem.split("-", 1)
        assert machine and kind.endswith("(正解付き)")


@pytest.mark.parametrize("sample", SAMPLES, ids=IDS)
def test_the_committed_samples_match_the_generator(sample):
    """Labels exactly; values within one rounding step (numpy's sin may differ in the last bit)."""
    def table(text: str) -> np.ndarray:
        rows = [line.split(",") for line in text.strip().splitlines()[1:]]
        return np.array([[float(v), int(label)] for _, v, label in rows])

    committed = table((ROOT / "samples" / sample.file_name).read_text(encoding="utf-8"))
    generated = table(gen.render(sample))
    np.testing.assert_array_equal(committed[:, 1], generated[:, 1])
    np.testing.assert_allclose(committed[:, 0], generated[:, 0], atol=1.5e-4, rtol=0)


def test_check_reports_missing_or_changed_files(tmp_path, capsys):
    assert gen.main(["--check", "--out", str(tmp_path)]) == 1
    assert "make_labeled_samples.py" in capsys.readouterr().err
    gen.main(["--out", str(tmp_path)])
    assert gen.main(["--check", "--out", str(tmp_path)]) == 0
    first = tmp_path / SAMPLES[0].file_name
    first.write_text(first.read_text(encoding="utf-8").replace(",0\n", ",1\n", 1), encoding="utf-8")
    assert gen.main(["--check", "--out", str(tmp_path)]) == 1


@pytest.mark.parametrize("sample", SAMPLES, ids=IDS)
def test_loads_with_the_label_column_as_ground_truth_only(sample):
    series = load_series(ROOT / "samples" / sample.file_name)
    assert series["n_samples"] == gen.N
    assert series["feature_columns"] == ["value"]
    assert series["timestamps"][:2] == ["2026-12-01 00:00:00", "2026-12-01 00:00:10"]
    assert series["ground_truth"]["column"] == "label"
    assert series["ground_truth"]["labels"] == sample.labels().tolist()


@pytest.mark.parametrize("sample", SAMPLES, ids=IDS)
def test_labels_mark_exactly_the_injected_periods(sample):
    labels = sample.labels()
    edges = np.flatnonzero(np.diff(np.concatenate([[0], labels, [0]])))
    assert list(zip(edges[::2], edges[1::2])) == [tuple(span) for span in sample.anomalies]


@pytest.mark.parametrize("sample", SAMPLES, ids=IDS)
def test_the_anomaly_is_visible_and_the_normal_part_is_stable(sample):
    values = sample.build(np.random.default_rng(sample.seed))
    labels = sample.labels().astype(bool)
    first = sample.anomalies[0][0]
    normal = values[: first]
    # Leave room for the training range: at least 40% of the data is normal before any anomaly.
    assert first >= 0.4 * gen.N
    shift = np.abs(np.mean(values[labels]) - np.mean(normal)) / np.std(normal)
    assert shift > 1.0
    halves = np.array_split(normal, 2)
    assert abs(halves[0].mean() - halves[1].mean()) < 0.2 * normal.std()


def test_the_samples_are_seeded_and_differ_from_each_other():
    texts = [gen.render(s) for s in SAMPLES]
    assert texts == [gen.render(s) for s in SAMPLES]
    assert len(set(texts)) == len(texts)
