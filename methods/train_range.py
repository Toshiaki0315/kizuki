"""Suggest the normal training range of a sensor series automatically.

The series is cut into windows of 1% of its length. Each window is summarised by its median
(level) and robust standard deviation (spread), both of which ignore isolated spikes.

1. Start: windows at the beginning that differ from the early level (a warm-up transient)
   are skipped until three windows in a row look normal again.
2. End: from the following 15% (the reference), a two-sided CUSUM accumulates how far each
   later window's level and spread move away. When it raises an alarm, a more sensitive
   CUSUM tells where the drift started, and the range ends one window before it.
3. The range is kept between 10% and 50% of the series. Without a clear change the default
   (30%) is used.

Only numpy is needed. Percents are whole numbers so the GUI slider and the engine agree.
"""
from __future__ import annotations

import math
from typing import Any, Dict, Optional, Tuple

import numpy as np

MIN_SAMPLES = 200
WINDOW_RATIO = 0.01
REFERENCE_RATIO = 0.15
MAX_WARMUP_RATIO = 0.2
WARMUP_Z = 3.0
STABLE_WINDOWS = 3
CUSUM_ALLOWANCE = 1.5
CUSUM_ALARM = 10.0
LOCATE_ALLOWANCE = 0.75
MAX_LOOKBACK_WINDOWS = 5


def _robust(values: np.ndarray) -> Tuple[float, float]:
    center = float(np.median(values))
    return center, float(np.median(np.abs(values - center)) * 1.4826)


def _window_stats(X: np.ndarray, width: int) -> Tuple[np.ndarray, np.ndarray]:
    """Per window and feature: median and log of the robust standard deviation."""
    n_windows = len(X) // width
    blocks = X[: n_windows * width].reshape(n_windows, width, X.shape[1])
    level = np.median(blocks, axis=1)
    mad = np.median(np.abs(blocks - level[:, None, :]), axis=1) * 1.4826
    return level, np.log(np.maximum(mad, 1e-12))


def _zscores(level: np.ndarray, spread: np.ndarray, ref: slice, width: int) -> np.ndarray:
    """Standardised level and spread of every window against the reference windows.

    The scale is the larger of the observed window-to-window variation and what independent
    noise would give, so neither autocorrelated nor very clean signals raise false alarms.
    """
    rows = []
    for j in range(level.shape[1]):
        center, scatter = _robust(level[ref, j])
        sigma = float(np.exp(np.median(spread[ref, j])))
        rows.append((level[:, j] - center) / max(scatter, 1.2533 * sigma / math.sqrt(width), 1e-12))
        center, scatter = _robust(spread[ref, j])
        rows.append((spread[:, j] - center) / max(scatter, 1.17 / math.sqrt(width), 1e-12))
    return np.array(rows)


def _first_stable_window(deviating: np.ndarray) -> int:
    for k in range(len(deviating) - STABLE_WINDOWS + 1):
        if not deviating[k : k + STABLE_WINDOWS].any():
            return k
    return 0


def _cusum_onset(z: np.ndarray, first: int) -> Optional[int]:
    """Window where the earliest alarming drift began (two-sided CUSUM over every row).

    A strict CUSUM decides whether there is a change; a more sensitive one, run alongside,
    locates where a slow drift actually started. The sensitive one may look back at most
    MAX_LOOKBACK_WINDOWS before the strict one, so a tiny long-lasting bias cannot drag the
    start of a sudden event far into the past.
    """
    best: Optional[Tuple[int, int]] = None
    for row in z:
        for sign in (1.0, -1.0):
            total, locate, strict_began, locate_began = 0.0, 0.0, first, first
            for k in range(first, len(row)):
                total = max(0.0, total + sign * row[k] - CUSUM_ALLOWANCE)
                locate = max(0.0, locate + sign * row[k] - LOCATE_ALLOWANCE)
                if total == 0.0:
                    strict_began = k + 1
                if locate == 0.0:
                    locate_began = k + 1
                if total > CUSUM_ALARM:
                    began = max(locate_began, strict_began - MAX_LOOKBACK_WINDOWS)
                    if best is None or k < best[0]:
                        best = (k, began)
                    break
    return None if best is None else best[1]


def _detect(X: np.ndarray) -> Tuple[int, Optional[int]]:
    """(start index, change index or None) in samples."""
    n = len(X)
    width = max(10, int(n * WINDOW_RATIO))
    level, spread = _window_stats(X, width)
    n_windows = len(level)
    early = slice(0, n_windows // 2)
    deviating = (np.abs(_zscores(level, spread, early, width)) > WARMUP_Z).any(axis=0)
    start = _first_stable_window(deviating)
    if start > 0:
        start += 1  # one window of margin after the transient
    if start * width > MAX_WARMUP_RATIO * n:
        start = 0
    n_ref = max(5, int(REFERENCE_RATIO * n / width))
    z = _zscores(level, spread, slice(start, start + n_ref), width)
    onset = _cusum_onset(z, start + n_ref)
    return start * width, None if onset is None else onset * width


def _reason(
    start: int, end_pct: int, change: Optional[int], capped: bool, default_pct: int, short: bool
) -> Dict[str, str]:
    ja, en = [], []
    if start:
        ja.append(f"先頭{start:,}点は立ち上がり（過渡期）と判断して除外しました。")
        en.append(f"The first {start:,} points look like a warm-up transient and are excluded.")
    if short:
        ja.append(f"データ点数が少ないため、既定の{default_pct}%を使用しました。")
        en.append(f"Too few points to analyse; using the default {default_pct}%.")
    elif change is None:
        ja.append(f"はっきりした変化が見つからないため、既定の{default_pct}%を使用しました。")
        en.append(f"No clear change found; using the default {default_pct}%.")
    elif capped:
        ja.append(f"変化は{change:,}点付近から始まっていますが、学習範囲は最大50%までに制限しています。")
        en.append(f"The signal changes from about point {change:,}; the range is capped at 50%.")
    else:
        ja.append(f"{change:,}点付近から平均またはばらつきが変化し始めたため、その手前（{end_pct}%）までを正常学習範囲にしました。")
        en.append(f"Level or spread starts to change at about point {change:,}, so the range ends just before it ({end_pct}%).")
    return {"ja": "".join(ja), "en": " ".join(en)}


def estimate_train_range(
    X: Any,
    default_ratio: float = 0.3,
    min_ratio: float = 0.1,
    max_ratio: float = 0.5,
) -> Dict[str, Any]:
    """Suggest where the normal training range starts and ends (see the module docstring)."""
    if not min_ratio <= default_ratio <= max_ratio:
        raise ValueError(f"default_ratio must be between {min_ratio} and {max_ratio}, got {default_ratio}")
    X_arr = np.asarray(X, dtype=float)
    if X_arr.ndim == 1:
        X_arr = X_arr.reshape(-1, 1)
    n = len(X_arr)
    min_pct, max_pct, default_pct = (round(r * 100) for r in (min_ratio, max_ratio, default_ratio))

    short = n < MIN_SAMPLES
    start, change = (0, None) if short else _detect(X_arr)
    start_pct = math.ceil(start * 100 / n)
    window = max(10, int(n * WINDOW_RATIO))
    if change is None:
        wanted = start_pct + default_pct
    else:
        wanted = math.floor(max(change - window, 0) * 100 / n)  # one window before the change
    # Changes are only searched after the 15% reference, so the minimum rarely applies.
    end_pct = min(max(wanted, start_pct + min_pct), start_pct + max_pct, 100)

    return {
        "start_index": n * start_pct // 100,
        "end_index": n * end_pct // 100,
        "start_percent": start_pct,
        "end_percent": end_pct,
        "mode": "default" if change is None else "auto",
        "change_index": change,
        "warmup_detected": start_pct > 0,
        "reason": _reason(
            n * start_pct // 100,
            end_pct,
            change,
            capped=change is not None and wanted > start_pct + max_pct,
            default_pct=default_pct,
            short=short,
        ),
    }
