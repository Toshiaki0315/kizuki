"""Release consistency: what used to be checked by hand before each release.

The version is the same everywhere, the bundle ships what the Python environment needs, and
scripts/check_bundle.sh (run by `make dmg`) recognises a complete app and DMG staging folder.
"""
from __future__ import annotations

import json
import plistlib
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
CHECK = ROOT / "scripts" / "check_bundle.sh"


def _version() -> str:
    return json.loads((ROOT / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))["version"]


def test_every_file_names_the_same_version():
    version = _version()
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))
    # Plain text matches: tomllib needs Python 3.11, and the tests also run on 3.10.
    cargo = (ROOT / "src-tauri" / "Cargo.toml").read_text(encoding="utf-8")
    cargo_lock = (ROOT / "src-tauri" / "Cargo.lock").read_text(encoding="utf-8")
    assert package["version"] == version
    assert lock["version"] == version and lock["packages"][""]["version"] == version
    assert re.search(r'^\[package\]\nname = "kizuki"\nversion = "([^"]+)"', cargo, re.M).group(1) == version
    assert re.search(r'^name = "kizuki"\nversion = "([^"]+)"', cargo_lock, re.M).group(1) == version


def test_the_readme_checksum_example_names_this_version():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert re.findall(r"Kizuki_([\d.]+)_aarch64\.dmg", readme) == [_version()]


def test_the_bundle_ships_what_the_python_setup_needs():
    resources = json.loads((ROOT / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))["bundle"]["resources"]
    for needed in ("../methods/*.py", "../methods/requirements.txt", "../methods/requirements.lock", "../scripts/setup_python.sh", "../samples/*.csv"):
        assert needed in resources, needed


def test_the_window_has_a_minimum_size_the_layout_tests_use():
    window = json.loads((ROOT / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))["app"]["windows"][0]
    assert (window["minWidth"], window["minHeight"]) == (1100, 700)


# --- scripts/check_bundle.sh -------------------------------------------------------------

#: The script reads the app's Info.plist with plutil. CI runs these in its macOS job (rust-tests).
on_macos = pytest.mark.skipif(sys.platform != "darwin", reason="check_bundle.sh needs macOS (plutil)")


def _fake_app(tmp_path: Path, version: str | None = None) -> Path:
    """A folder shaped like the built Kizuki.app, from the repository's own files."""
    app = tmp_path / "Kizuki.app"
    contents = app / "Contents"
    res = contents / "Resources"
    (contents / "MacOS").mkdir(parents=True)
    (contents / "MacOS" / "kizuki").write_text("binary")
    with (contents / "Info.plist").open("wb") as f:
        plistlib.dump({"CFBundleShortVersionString": version or _version(), "CFBundleIdentifier": "io.github.toshiaki0315.kizuki"}, f)
    (res / "methods").mkdir(parents=True)
    for p in (ROOT / "methods").glob("*.py"):
        shutil.copy(p, res / "methods" / p.name)
    for name in ("requirements.txt", "requirements.lock"):
        shutil.copy(ROOT / "methods" / name, res / "methods" / name)
    (res / "scripts").mkdir()
    shutil.copy(ROOT / "scripts" / "setup_python.sh", res / "scripts" / "setup_python.sh")
    (res / "samples").mkdir()
    for p in (ROOT / "samples").glob("*.csv"):
        (res / "samples" / p.name).write_text("timestamp,value\n")
    shutil.copy(ROOT / "src-tauri" / "icons" / "icon.icns", res / "icon.icns")
    return app


def _check(app: Path, stage: Path | None = None) -> subprocess.CompletedProcess[str]:
    args = ["bash", str(CHECK), str(app), _version()] + ([str(stage)] if stage else [])
    return subprocess.run(args, capture_output=True, text=True, cwd=ROOT)


@on_macos
def test_check_bundle_accepts_a_complete_app(tmp_path: Path):
    res = _check(_fake_app(tmp_path))
    assert res.returncode == 0, res.stderr
    assert "Bundle contents OK" in res.stdout


@on_macos
@pytest.mark.parametrize(
    "damage, message",
    [
        (lambda app: (app / "Contents/Resources/methods/requirements.lock").unlink(), "requirements.lock"),
        (lambda app: (app / "Contents/Resources/methods/Zスコア法.py").unlink(), "Zスコア法.py"),
        (lambda app: next((app / "Contents/Resources/samples").glob("*.csv")).unlink(), "samples"),
        (lambda app: (app / "Contents/Resources/scripts/setup_python.sh").unlink(), "setup_python.sh"),
        (lambda app: (app / "Contents/Resources/icon.icns").unlink(), "icon"),
    ],
)
def test_check_bundle_names_what_is_missing(tmp_path: Path, damage, message):
    app = _fake_app(tmp_path)
    damage(app)
    res = _check(app)
    assert res.returncode != 0
    assert message in res.stderr


@on_macos
def test_check_bundle_rejects_an_app_of_another_version(tmp_path: Path):
    res = _check(_fake_app(tmp_path, version="0.0.1"))
    assert res.returncode != 0
    assert "0.0.1" in res.stderr


@on_macos
def test_check_bundle_checks_the_dmg_folder_too(tmp_path: Path):
    app = _fake_app(tmp_path)
    stage = tmp_path / "stage"
    stage.mkdir()
    shutil.copytree(app, stage / "Kizuki.app")
    (stage / "Applications").symlink_to("/Applications")
    assert _check(app, stage).returncode == 0

    (stage / "Applications").unlink()
    res = _check(app, stage)
    assert res.returncode != 0
    assert "Applications" in res.stderr
