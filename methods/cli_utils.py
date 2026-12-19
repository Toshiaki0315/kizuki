"""Small helpers shared by the Kizuki CLI entrypoints (JSON in, JSON out)."""
from __future__ import annotations

import json
import math
from typing import Any, Dict, Iterable, List, Optional


class CliError(ValueError):
    """An input problem reported to the caller as {"error": ...} with exit code 1."""


def emit_json(payload: Any) -> None:
    # Flushed at once: in --stream mode the GUI reads each line as soon as it is written.
    print(json.dumps(payload, ensure_ascii=False, allow_nan=False), flush=True)


def emit_error(message: str) -> int:
    emit_json({"error": message})
    return 1


def parse_json_object(text: str, option: str) -> Dict[str, Any]:
    try:
        value = json.loads(text)
    except json.JSONDecodeError as exc:
        raise CliError(f"Invalid {option} JSON: {exc}") from exc
    if not isinstance(value, dict):
        raise CliError(f"{option} must be a JSON object")
    return value


def validate_train_ratio(train_ratio: float) -> None:
    if not 0.0 < train_ratio < 1.0:
        raise CliError(f"--train-ratio must be between 0 and 1 (exclusive), got {train_ratio}")


def validate_train_start(train_start: float, train_ratio: float) -> None:
    if not 0.0 <= train_start < train_ratio:
        raise CliError(f"--train-start must be at least 0 and below --train-ratio ({train_ratio}), got {train_start}")


def validate_thresholds(warning: Optional[float], anomaly: Optional[float]) -> None:
    if warning is not None and anomaly is not None and anomaly < warning:
        raise CliError("anomaly threshold must be greater than or equal to warning threshold")


def finite_or_none(values: Iterable[float]) -> List[Optional[float]]:
    """Replace NaN/inf with None so the output stays strict JSON."""
    return [v if math.isfinite(v) else None for v in values]
