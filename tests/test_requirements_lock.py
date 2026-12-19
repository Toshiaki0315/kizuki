"""methods/requirements.lock: the exact package versions the setup script and CI install."""
from __future__ import annotations

import importlib.metadata
from pathlib import Path

from packaging.requirements import Requirement

ROOT = Path(__file__).resolve().parent.parent
RANGES = ROOT / "methods" / "requirements.txt"
LOCK = ROOT / "methods" / "requirements.lock"


def _requirements(path: Path) -> list[Requirement]:
    lines = (line.split("#")[0].strip() for line in path.read_text(encoding="utf-8").splitlines())
    return [Requirement(line) for line in lines if line]


def _pinned(req: Requirement) -> str:
    (spec,) = req.specifier
    assert spec.operator == "==", f"{req} is not pinned"
    return spec.version


def test_every_lock_entry_is_an_exact_version():
    for req in _requirements(LOCK):
        _pinned(req)


def test_the_lock_covers_every_dependency_within_its_allowed_range():
    pins = _requirements(LOCK)
    for wanted in _requirements(RANGES):
        versions = [_pinned(p) for p in pins if p.name == wanted.name]
        assert versions, f"{wanted.name} is missing from the lock: run make lock-py"
        assert all(wanted.specifier.contains(v) for v in versions), (wanted, versions)


def test_the_lock_has_versions_for_every_supported_python():
    """Python 3.10 and later (setup_python.sh's minimum): each package resolves for each version."""
    pins = _requirements(LOCK)
    for minor in range(10, 15):
        env = {"python_full_version": f"3.{minor}.0", "python_version": f"3.{minor}"}
        for wanted in _requirements(RANGES):
            chosen = [p for p in pins if p.name == wanted.name and (p.marker is None or p.marker.evaluate(env))]
            assert len(chosen) == 1, (minor, wanted.name, chosen)


def test_this_environment_was_installed_from_the_lock():
    for req in _requirements(LOCK):
        if req.marker is None or req.marker.evaluate():
            assert importlib.metadata.version(req.name) == _pinned(req), req.name
