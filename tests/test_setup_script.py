"""Tests for scripts/setup_python.sh (the one-shot Python environment builder for users)."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "setup_python.sh"


def run(*args: str, env: dict | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["bash", str(SCRIPT), *args],
        capture_output=True,
        text=True,
        env={**os.environ, **(env or {})},
        timeout=60,
    )


def fake_python(tmp_path: Path, version: str) -> Path:
    exe = tmp_path / f"python{version}"
    exe.write_text(f"#!/bin/sh\necho {version}\n")
    exe.chmod(0o755)
    return exe


def test_help_describes_usage_and_default_location():
    res = run("--help")
    assert res.returncode == 0
    assert "Application Support/io.github.toshiaki0315.kizuki/python-env" in res.stdout


def test_dry_run_reports_plan_without_creating_anything(tmp_path: Path):
    target = tmp_path / "env"
    res = run("--dry-run", "--python", sys.executable, str(target))
    assert res.returncode == 0, res.stderr
    assert str(target) in res.stdout
    assert "methods/requirements.lock" in res.stdout
    assert sys.executable in res.stdout
    assert not target.exists()


def test_rejects_python_older_than_310(tmp_path: Path):
    res = run("--dry-run", "--python", str(fake_python(tmp_path, "3.8")), str(tmp_path / "env"))
    assert res.returncode != 0
    assert "3.10" in res.stderr


def test_rejects_missing_python(tmp_path: Path):
    res = run("--dry-run", "--python", str(tmp_path / "nope"), str(tmp_path / "env"))
    assert res.returncode != 0
    assert "nope" in res.stderr


def test_rejects_missing_requirements(tmp_path: Path):
    res = run("--dry-run", "--python", sys.executable, str(tmp_path / "env"), env={"KIZUKI_REQUIREMENTS": str(tmp_path / "missing.txt")})
    assert res.returncode != 0
    assert "missing.txt" in res.stderr


def test_unknown_option_fails():
    res = run("--bogus")
    assert res.returncode != 0
    assert "--bogus" in res.stderr


@pytest.mark.parametrize("flag", ["--python"])
def test_option_without_value_fails(flag: str):
    res = run(flag)
    assert res.returncode != 0
