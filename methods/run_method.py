"""CLI entrypoint for invoking a single Kizuki method from Rust/Tauri.

Every outcome is printed as one JSON object on stdout: the detection result with exit
code 0, or {"error": "..."} with exit code 1.
"""
from __future__ import annotations

import argparse
import sys
from typing import Any, Dict, Optional, Sequence

from methods.cli_utils import (
    CliError,
    emit_error,
    emit_json,
    finite_or_none,
    parse_json_object,
    validate_thresholds,
    validate_train_ratio,
    validate_train_start,
)
from methods.data_loader import load_feature_matrix
from methods.registry import discover_methods, list_method_metadata


def _parse_args(argv: Optional[Sequence[str]]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Kizuki anomaly detection runner")
    parser.add_argument("--list", action="store_true", help="List available methods as JSON")
    parser.add_argument("--method", type=str, help="Method ID")
    parser.add_argument("--csv", type=str, help="Path to CSV file")
    parser.add_argument("--train-ratio", type=float, default=0.3, help="End of the normal training range (ratio)")
    parser.add_argument("--train-start", type=float, default=0.0, help="Start of the normal training range (ratio)")
    parser.add_argument("--params", type=str, default="{}", help="JSON object of method parameters")
    parser.add_argument("--warning-threshold", type=float, default=None)
    parser.add_argument("--anomaly-threshold", type=float, default=None)
    return parser.parse_args(argv)


def _validate(args: argparse.Namespace) -> Dict[str, Any]:
    if not args.method or not args.csv:
        raise CliError("--method and --csv are required unless --list is set")
    if args.method not in discover_methods():
        raise CliError(f"Unknown method: {args.method}")
    validate_train_ratio(args.train_ratio)
    validate_train_start(args.train_start, args.train_ratio)
    validate_thresholds(args.warning_threshold, args.anomaly_threshold)
    return parse_json_object(args.params, "--params")


def _run(args: argparse.Namespace) -> Dict[str, Any]:
    params = _validate(args)
    X, columns = load_feature_matrix(args.csv)
    detector = discover_methods()[args.method](params=params)
    try:
        result = detector.fit_and_detect(
            X,
            train_ratio=args.train_ratio,
            train_start_ratio=args.train_start,
            warning_threshold=args.warning_threshold,
            anomaly_threshold=args.anomaly_threshold,
        )
    except Exception as exc:  # surface any algorithm failure to the GUI as JSON
        raise CliError(f"Method '{args.method}' failed: {type(exc).__name__}: {exc}") from exc
    result["scores"] = finite_or_none(result["scores"])
    result["feature_columns"] = columns
    return result


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = _parse_args(argv)
    if args.list:
        emit_json(list_method_metadata())
        return 0
    try:
        emit_json(_run(args))
    except (OSError, ValueError) as exc:  # CliError is a ValueError
        return emit_error(str(exc))
    return 0


if __name__ == "__main__":
    sys.exit(main())
