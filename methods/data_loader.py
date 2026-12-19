"""CSV loading helpers shared by the Kizuki CLI entrypoints."""
from __future__ import annotations

from pathlib import Path
from typing import List, Tuple, Union

import numpy as np
import pandas as pd

TIME_COLUMNS = {"timestamp", "time", "date", "datetime", "index"}


def load_feature_matrix(csv_path: Union[str, Path]) -> Tuple[np.ndarray, List[str]]:
    """Load a sensor CSV and return (X, feature_columns), skipping time-like columns.

    Raises ValueError when the CSV has no rows, no numeric feature column, or missing values.
    """
    df = pd.read_csv(csv_path)
    if df.empty:
        raise ValueError(f"CSV has no data rows: {csv_path}")
    candidates = df[[c for c in df.columns if str(c).strip().lower() not in TIME_COLUMNS]]
    numeric = candidates.select_dtypes(include="number")
    if numeric.shape[1] == 0:
        raise ValueError(f"No numeric feature columns found in {csv_path}")
    X = numeric.to_numpy(dtype=float)
    bad = ~np.isfinite(X)
    if bad.any():
        rows = np.flatnonzero(bad.any(axis=1))
        raise ValueError(
            f"CSV contains {int(bad.sum())} missing or non-finite values "
            f"(first data row: {int(rows[0]) + 1}): {csv_path}"
        )
    return X, [str(c) for c in numeric.columns]
