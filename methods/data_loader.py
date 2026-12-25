"""CSV loading helpers shared by the Kizuki CLI entrypoints."""
from __future__ import annotations

import argparse
import hashlib
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

import numpy as np
import pandas as pd

from methods.train_range import estimate_train_range

#: Columns that hold only the day, or only the time of day: together they make one timestamp.
DATE_COLUMNS = {"date", "日付"}
CLOCK_COLUMNS = {"time", "時刻", "時間"}
TIME_COLUMNS = (
    {"timestamp", "datetime", "index", "日時", "タイムスタンプ", "測定日時", "計測日時", "測定時刻", "計測時刻"}
    | DATE_COLUMNS
    | CLOCK_COLUMNS
)
#: Tried in this order. CP932 is Shift_JIS as Windows (Excel, many loggers) writes it.
ENCODINGS = ("utf-8", "cp932")
#: Optional ground-truth column (0 = normal, 1 = anomaly). Used only to evaluate methods, never as a feature.
LABEL_COLUMNS = {"label", "is_anomaly", "anomaly", "ground_truth"}

_TRUE = {"1", "1.0", "true"}
_FALSE = {"0", "0.0", "false"}


def _key(column: object) -> str:
    return str(column).strip().lower()


def _read_csv(csv_path: Union[str, Path]) -> pd.DataFrame:
    for encoding in ENCODINGS:
        try:
            return pd.read_csv(csv_path, encoding=encoding)
        except UnicodeDecodeError:
            continue
    raise ValueError(f"CSV is neither UTF-8 nor Shift_JIS (CP932): {csv_path}")


def _is_row_number(name: object, values: pd.Series) -> bool:
    """A column without a name holding growing whole numbers: the index `DataFrame.to_csv` writes."""
    if not re.fullmatch(r"Unnamed: \d+", str(name)) or not pd.api.types.is_integer_dtype(values):
        return False
    return bool(values.is_monotonic_increasing and values.is_unique)


def _reject_text_cells(df: pd.DataFrame, source: Union[str, Path]) -> None:
    """A sensor column with a few cells such as 'ERR' must not vanish as if it were a text column.

    Columns that are mostly text (machine names, lot numbers, remarks) are not sensor values.
    """
    for column in df.columns:
        filled = df[column].dropna()
        text = filled[pd.to_numeric(filled, errors="coerce").isna()]
        if len(text) and len(text) * 2 < len(filled):
            row = df.index.get_loc(text.index[0]) + 1
            raise ValueError(
                f"Column '{column}' contains {len(text)} non-numeric values "
                f"(first: '{text.iloc[0]}' in data row {row}): {source}"
            )


def _timestamps(df: pd.DataFrame) -> Optional[List[str]]:
    columns = [c for c in df.columns if _key(c) in TIME_COLUMNS - {"index"}]
    if not columns:
        return None
    day = next((c for c in columns if _key(c) in DATE_COLUMNS), None)
    clock = next((c for c in columns if _key(c) in CLOCK_COLUMNS), None)
    if columns[0] in (day, clock) and day is not None and clock is not None:
        return (df[day].astype(str) + " " + df[clock].astype(str)).tolist()
    return df[columns[0]].astype(str).tolist()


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
    candidates = df[[c for c in df.columns if _key(c) not in skipped and not _is_row_number(c, df[c])]]
    _reject_text_cells(candidates.select_dtypes(exclude=["number", "bool"]), source)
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
    """Load a sensor CSV and return (X, feature_columns), skipping time-like, row-number and label columns.

    Raises ValueError when the CSV has no rows, no numeric feature column, missing values, or a
    sensor column with a few text cells.
    """
    return _features_from_frame(_read_csv(csv_path), csv_path)


def load_series(csv_path: Union[str, Path]) -> Dict[str, Any]:
    """Return the CSV as column-major series for plotting, with timestamps when present,
    a suggested normal training range (see methods/train_range.py), the optional
    ground-truth labels ({"column", "labels"} or None) and a fingerprint of the values, by which
    a saved project tells whether its results still belong to them."""
    df = _read_csv(csv_path)
    X, columns = _features_from_frame(df, csv_path)
    return {
        "n_samples": int(X.shape[0]),
        "feature_columns": columns,
        "timestamps": _timestamps(df),
        "values": X.T.tolist(),
        "train_range": estimate_train_range(X),
        "ground_truth": _ground_truth(df, csv_path),
        "fingerprint": hashlib.sha256(X.tobytes()).hexdigest()[:16],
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
