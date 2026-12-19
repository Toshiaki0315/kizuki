#!/usr/bin/env python3
"""Generate the sample CSVs whose anomalies are known, for trying the evaluation features.

Each file has `timestamp,value,label` columns: `label` is 1 where the anomaly was injected and
0 elsewhere, so Kizuki uses it as the ground truth. The data is synthetic and seeded, so running
the script again writes the same bytes (``--check`` verifies the committed files).

Usage:
    .venv/bin/python scripts/make_labeled_samples.py            # write into samples/
    .venv/bin/python scripts/make_labeled_samples.py --check    # fail if samples/ differs
"""
from __future__ import annotations

import argparse
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, List, Sequence, Tuple

import numpy as np

N = 10_000
START = np.datetime64("2026-12-01T00:00:00")
STEP_SECONDS = 10
SAMPLES_DIR = Path(__file__).resolve().parent.parent / "samples"

Span = Tuple[int, int]  # [start, end) in sample indices


@dataclass(frozen=True)
class LabeledSample:
    file_name: str
    seed: int
    anomalies: Tuple[Span, ...]
    build: Callable[[np.random.Generator], np.ndarray]

    def labels(self) -> np.ndarray:
        labels = np.zeros(N, dtype=int)
        for start, end in self.anomalies:
            labels[start:end] = 1
        return labels


def _cycle(period: float, amplitude: float) -> np.ndarray:
    return amplitude * np.sin(2 * np.pi * np.arange(N) / period)


# Bearing wear: vibration creeps up from the onset and gets noisier, slowly enough that every
# method detects it late. Teaches detection delay.
FAN_ONSET = 6500


def _fan_vibration(rng: np.random.Generator) -> np.ndarray:
    x = 2.0 + _cycle(360, 0.03) + rng.normal(0, 0.05, N)
    t = np.clip(np.arange(N) - FAN_ONSET, 0, None) / (N - FAN_ONSET)
    return x + 0.9 * t**1.5 + rng.normal(0, 0.05, N) * t * 2


# Jams: short current bursts on top of a duty cycle. Several anomalous periods, so the
# "detected periods" score counts how many of them each method catches.
ROBOT_BURSTS: Tuple[Span, ...] = ((4200, 4260), (5800, 5840), (7300, 7380), (8900, 8950))


def _robot_current(rng: np.random.Generator) -> np.ndarray:
    x = 5.0 + _cycle(120, 0.4) + rng.normal(0, 0.08, N)
    for i, (start, end) in enumerate(ROBOT_BURSTS):
        x[start:end] += (1.2, 0.8, 1.6, 1.0)[i] + rng.normal(0, 0.1, end - start)
    return x


# Leak: pressure drops in one step and fluctuates more afterwards. Easy to detect at once,
# so false alarms decide which method looks best.
HYDRAULIC_ONSET = 7000


def _hydraulic_pressure(rng: np.random.Generator) -> np.ndarray:
    x = 14.0 + _cycle(600, 0.05) + rng.normal(0, 0.06, N)
    x[HYDRAULIC_ONSET:] += -0.6 + rng.normal(0, 0.1, N - HYDRAULIC_ONSET)
    return x


SAMPLES: Sequence[LabeledSample] = (
    LabeledSample("冷却ファン-軸受振動(正解付き).csv", 101, ((FAN_ONSET, N),), _fan_vibration),
    LabeledSample("搬送ロボット-モーター電流(正解付き).csv", 102, ROBOT_BURSTS, _robot_current),
    LabeledSample("油圧ユニット-作動油圧(正解付き).csv", 103, ((HYDRAULIC_ONSET, N),), _hydraulic_pressure),
)


def render(sample: LabeledSample) -> str:
    values = sample.build(np.random.default_rng(sample.seed))
    times = START + np.arange(N) * np.timedelta64(STEP_SECONDS, "s")
    lines = ["timestamp,value,label"]
    for t, v, label in zip(times, values, sample.labels()):
        lines.append(f"{str(t).replace('T', ' ')},{v:.4f},{label}")
    return "\n".join(lines) + "\n"


def main(argv: List[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=SAMPLES_DIR, help="folder to write (default: samples/)")
    parser.add_argument("--check", action="store_true", help="only verify that the files match")
    args = parser.parse_args(argv)
    stale = []
    for sample in SAMPLES:
        path = args.out / sample.file_name
        text = render(sample)
        if args.check:
            if not path.is_file() or path.read_text(encoding="utf-8") != text:
                stale.append(path.name)
            continue
        path.write_text(text, encoding="utf-8")
        print(path)
    if stale:
        print("Out of date (run scripts/make_labeled_samples.py): " + ", ".join(stale), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
