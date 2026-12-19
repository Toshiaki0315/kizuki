"""Run several Kizuki methods on the same data and normal range, for side-by-side comparison."""
from __future__ import annotations

import argparse
import sys
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence, Type

import numpy as np

from methods.base import AnomalyDetectorBase, train_split_index, train_start_index
from methods.cli_utils import (
    emit_error,
    emit_json,
    finite_or_none,
    parse_json_object,
    validate_train_ratio,
    validate_train_start,
)
from methods.data_loader import load_feature_matrix
from methods.registry import discover_methods

Registry = Mapping[str, Type[AnomalyDetectorBase]]
#: Receives {"type": "start" | "result", "method_id", "index", "total"[, "result"]} per method.
EventSink = Callable[[Dict[str, Any]], None]


def _score_stats(scores: np.ndarray) -> Dict[str, float]:
    finite = scores[np.isfinite(scores)]
    if finite.size == 0:
        return {k: 0.0 for k in ("min", "max", "mean", "std", "p50", "p95", "p99")}
    p50, p95, p99 = np.percentile(finite, [50, 95, 99])
    values = {
        "min": np.min(finite),
        "max": np.max(finite),
        "mean": np.mean(finite),
        "std": np.std(finite),
        "p50": p50,
        "p95": p95,
        "p99": p99,
    }
    return {k: round(float(v), 6) for k, v in values.items()}


def _resolve_method_ids(method_ids: Optional[Sequence[str]], registry: Registry) -> List[str]:
    if method_ids is None:
        return list(registry.keys())
    ids = list(method_ids)
    if not ids:
        raise ValueError("method_ids must not be empty")
    unknown = [m for m in ids if m not in registry]
    if unknown:
        raise ValueError(f"Unknown method(s): {', '.join(unknown)}")
    return ids


def _run_one(
    cls: Type[AnomalyDetectorBase],
    X: np.ndarray,
    train_ratio: float,
    train_start_ratio: float,
    params: Optional[Dict[str, Any]],
    include_series: bool,
    include_labels: bool = True,
) -> Dict[str, Any]:
    meta = cls.METADATA
    entry: Dict[str, Any] = {
        "method_id": meta.id,
        "name": {"ja": meta.name_ja, "en": meta.name_en},
        "category": meta.category,
    }
    try:
        result = cls(params=params).fit_and_detect(X, train_ratio=train_ratio, train_start_ratio=train_start_ratio)
    except Exception as exc:  # one broken method must not stop the comparison
        entry.update(status="error", error=f"{type(exc).__name__}: {exc}")
        return entry

    scores = np.asarray(result["scores"], dtype=float)
    start, end = result["train_start_index"], result["train_end_index"]
    entry.update(result, status="ok")
    entry["score_stats"] = {"train": _score_stats(scores[start:end]), "all": _score_stats(scores)}
    if include_series:
        entry["scores"] = finite_or_none(result["scores"])
        if not include_labels:
            entry.pop("labels")
    else:
        entry.pop("scores")
        entry.pop("labels")
    return entry


def compare_methods(
    X: np.ndarray,
    method_ids: Optional[Sequence[str]] = None,
    train_ratio: float = 0.3,
    params_by_method: Optional[Mapping[str, Dict[str, Any]]] = None,
    include_series: bool = True,
    registry: Optional[Registry] = None,
    train_start_ratio: float = 0.0,
    on_event: Optional[EventSink] = None,
    include_labels: bool = True,
) -> Dict[str, Any]:
    """Fit every requested method on the same normal training range of X and collect results.

    A method that raises is reported with status "error" and does not stop the others.
    `on_event` is told when each method starts and finishes, so a caller can show progress.
    """
    reg = registry if registry is not None else discover_methods()
    ids = _resolve_method_ids(method_ids, reg)
    params_by_method = params_by_method or {}

    X_arr = np.asarray(X, dtype=float)
    if X_arr.ndim == 1:
        X_arr = X_arr.reshape(-1, 1)

    notify = on_event or (lambda _event: None)
    results = []
    for index, mid in enumerate(ids):
        step = {"method_id": mid, "index": index, "total": len(ids)}
        notify({"type": "start", **step})
        result = _run_one(
            reg[mid], X_arr, train_ratio, train_start_ratio, params_by_method.get(mid), include_series, include_labels
        )
        results.append(result)
        notify({"type": "result", **step, "result": result})
    n_samples = len(X_arr)
    end = train_split_index(n_samples, train_ratio)
    return {
        "n_samples": n_samples,
        "n_features": X_arr.shape[1],
        "train_ratio": train_ratio,
        "train_end_index": end,
        "train_start_ratio": train_start_ratio,
        "train_start_index": train_start_index(n_samples, train_start_ratio, end),
        "results": results,
    }


def _parse_args(argv: Optional[Sequence[str]]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Compare several Kizuki methods on one CSV")
    parser.add_argument("--csv", required=True, help="Path to CSV file")
    parser.add_argument("--methods", default=None, help="Comma-separated method IDs (default: all)")
    parser.add_argument("--train-ratio", type=float, default=0.3, help="End of the normal training range (ratio)")
    parser.add_argument("--train-start", type=float, default=0.0, help="Start of the normal training range (ratio)")
    parser.add_argument(
        "--params", default="{}", help='JSON object of per-method params, e.g. {"knn": {"n_neighbors": 5}}'
    )
    parser.add_argument("--no-series", action="store_true", help="Omit per-point scores and labels")
    parser.add_argument(
        "--no-labels",
        action="store_true",
        help="Omit only the per-point labels (the GUI works them out from the scores and thresholds)",
    )
    parser.add_argument(
        "--stream",
        action="store_true",
        help="Print one JSON line per method event (start/result), then a 'done' line without the results",
    )
    return parser.parse_args(argv)


def _run(args: argparse.Namespace, on_event: Optional[EventSink] = None) -> Dict[str, Any]:
    validate_train_ratio(args.train_ratio)
    validate_train_start(args.train_start, args.train_ratio)
    params = parse_json_object(args.params, "--params")
    method_ids = [m.strip() for m in args.methods.split(",") if m.strip()] if args.methods else None
    X, columns = load_feature_matrix(args.csv)
    result = compare_methods(
        X,
        method_ids=method_ids,
        train_ratio=args.train_ratio,
        train_start_ratio=args.train_start,
        params_by_method=params,
        include_series=not args.no_series,
        include_labels=not args.no_labels,
        on_event=on_event,
    )
    result["feature_columns"] = columns
    return result


def main(argv: Optional[Sequence[str]] = None) -> int:
    try:
        args = _parse_args(argv)
        if args.stream:
            summary = _run(args, on_event=emit_json)
            summary.pop("results")
            emit_json({"type": "done", **summary})
        else:
            emit_json(_run(args))
    except (OSError, ValueError) as exc:  # CliError is a ValueError
        return emit_error(str(exc))
    return 0


if __name__ == "__main__":
    sys.exit(main())
