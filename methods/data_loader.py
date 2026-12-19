"""CSV loading helpers shared by the Kizuki CLI entrypoints."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

import numpy as np
import pandas as pd

from methods.train_range import estimate_train_range

TIME_COLUMNS = {"timestamp", "time", "date", "datetime", "index"}
#: Optional ground-truth column (0 = normal, 1 = anomaly). Used only to evaluate methods, never as a feature.
LABEL_COLUMNS = {"label", "is_anomaly", "anomaly", "ground_truth"}

_TRUE = {"1", "1.0", "true"}
_FALSE = {"0", "0.0", "false"}


def _key(column: object) -> str:
    return str(column).strip().lower()


def _label_column(df: pd.DataFrame) -> Optional[str]:
    return next((c for c in df.columns if _key(c) in LABEL_COLUMNS), None)


def _ground_truth(df: pd.DataFrame, source: Union[str, Path]) -> Optional[Dict[str, Any]]:
    """Read the optional label column as 0/1; anything else (blank, 2, text) is an error."""
    column = _label_column(df)
    if column is None:
        return None
    labels: List[int] = []
    for row, value in enumerate(df[column].tolist(), start=1):
        text = "" if pd.isna(value) else _key(value)
        if text not in _TRUE | _FALSE:
            raise ValueError(f"Column '{column}' (ground-truth label) must be 0 or 1, got '{value}' in data row {row}: {source}")
        labels.append(1 if text in _TRUE else 0)
    return {"column": str(column), "labels": labels}


def _features_from_frame(df: pd.DataFrame, source: Union[str, Path]) -> Tuple[np.ndarray, List[str]]:
    if df.empty:
        raise ValueError(f"CSV has no data rows: {source}")
    skipped = TIME_COLUMNS | LABEL_COLUMNS
    candidates = df[[c for c in df.columns if _key(c) not in skipped]]
    numeric = candidates.select_dtypes(include="number")
    if numeric.shape[1] == 0:
        raise ValueError(f"No numeric feature columns found in {source}")
    X = numeric.to_numpy(dtype=float)
    bad = ~np.isfinite(X)
    if bad.any():
        rows = np.flatnonzero(bad.any(axis=1))
        raise ValueError(
            f"CSV contains {int(bad.sum())} missing or non-finite values "
            f"(first data row: {int(rows[0]) + 1}): {source}"
        )
    return X, [str(c) for c in numeric.columns]


def load_feature_matrix(csv_path: Union[str, Path]) -> Tuple[np.ndarray, List[str]]:
    """Load a sensor CSV and return (X, feature_columns), skipping time-like and label columns.

    Raises ValueError when the CSV has no rows, no numeric feature column, or missing values.
    """
    return _features_from_frame(pd.read_csv(csv_path), csv_path)


def load_series(csv_path: Union[str, Path]) -> Dict[str, Any]:
    """Return the CSV as column-major series for plotting, with timestamps when present,
    a suggested normal training range (see methods/train_range.py) and the optional
    ground-truth labels ({"column", "labels"} or None)."""
    df = pd.read_csv(csv_path)
    X, columns = _features_from_frame(df, csv_path)
    time_col = next((c for c in df.columns if _key(c) in TIME_COLUMNS - {"index"}), None)
    return {
        "n_samples": int(X.shape[0]),
        "feature_columns": columns,
        "timestamps": None if time_col is None else df[time_col].astype(str).tolist(),
        "values": X.T.tolist(),
        "train_range": estimate_train_range(X),
        "ground_truth": _ground_truth(df, csv_path),
    }


def main(argv: Optional[Sequence[str]] = None) -> int:
    from methods.cli_utils import emit_error, emit_json

    parser = argparse.ArgumentParser(description="Print a Kizuki CSV as JSON series for the GUI")
    parser.add_argument("--csv", required=True, help="Path to CSV file")
    args = parser.parse_args(argv)
    try:
        emit_json(load_series(args.csv))
    except (OSError, ValueError) as exc:
        return emit_error(str(exc))
    return 0


if __name__ == "__main__":
    sys.exit(main())
