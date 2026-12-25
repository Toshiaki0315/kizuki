"""scripts/check_licenses.py: which licenses may come in with a dependency."""
from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("check_licenses", ROOT / "scripts" / "check_licenses.py")
check = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(check)


@pytest.mark.parametrize(
    "expression",
    ["MIT", "MIT OR GPL-3.0", "Unlicense/MIT", "BSD-3-Clause AND MIT", "(MIT OR Apache-2.0) AND Unicode-3.0", "Apache-2.0 WITH LLVM-exception"],
)
def test_permissive_expressions_are_allowed(expression: str):
    assert check.is_allowed(expression)


@pytest.mark.parametrize("expression", ["GPL-3.0", "AGPL-3.0-only", "MIT AND LGPL-2.1", "MPL-2.0", "", None, "SEE LICENSE IN x", "(MIT"])
def test_everything_else_is_not(expression):
    assert not check.is_allowed(expression)


def test_a_package_is_a_problem_unless_allowed_or_known():
    packages = [check.Package("rust", "a", "1", "MIT"), check.Package("rust", "b", "1", "GPL-3.0"), check.Package("rust", "selectors", "1", "MPL-2.0")]
    problems, known = check.review(packages)
    assert [p.name for p in problems] == ["b"]
    assert [p.name for p in known] == ["selectors"]
    # An exception holds for the license it was made for only.
    assert check.review([check.Package("rust", "selectors", "2", "GPL-3.0")])[0]


def test_node_packages_come_from_the_lock_file(tmp_path: Path):
    lock = {"packages": {"": {"name": "app"}, "node_modules/x": {"version": "1.0.0", "license": "MIT"}, "node_modules/a/node_modules/y": {"version": "2.0.0"}}}
    (tmp_path / "package-lock.json").write_text(json.dumps(lock))
    assert check.node_packages(tmp_path) == [check.Package("node", "x", "1.0.0", "MIT"), check.Package("node", "y", "2.0.0", None)]


def install(site: Path, name: str, license: str, *requires: str) -> None:
    info = site / f"{name.replace('-', '_')}-1.0.dist-info"
    info.mkdir(parents=True)
    lines = ["Metadata-Version: 2.4", f"Name: {name}", "Version: 1.0", f"License-Expression: {license}"]
    (info / "METADATA").write_text("\n".join(lines + [f"Requires-Dist: {r}" for r in requires]) + "\n")


def use_packages_in(site: Path, monkeypatch) -> None:
    """Hide the installed packages, but not the standard library."""
    monkeypatch.setattr(sys, "path", [str(site)] + [p for p in sys.path if "site-packages" not in p])


def test_only_the_python_packages_this_project_needs_are_checked(tmp_path: Path, monkeypatch):
    site = tmp_path / "site"
    install(site, "Runtime_Lib", "MIT", "needed>=1", "absent; python_version < '3'", "unused; extra == 'docs'")
    install(site, "needed", "GPL-3.0", "runtime-lib")
    install(site, "tool", "MIT", 'from-extra; extra == "toml"')
    install(site, "from-extra", "ISC")
    install(site, "unused", "MPL-2.0")
    install(site, "certifi", "MPL-2.0")  # comes with the Python of GitHub's runners
    (tmp_path / "methods").mkdir()
    (tmp_path / "methods" / "requirements.lock").write_text("# pinned\nruntime-lib==1.0 ; python_full_version >= '3.10'\n    # via -r x\n")
    (tmp_path / "requirements-dev.txt").write_text("-r methods/requirements.lock\ntool[toml]>=1\n")
    use_packages_in(site, monkeypatch)
    assert [(p.name, p.license) for p in check.python_packages(tmp_path)] == [
        ("from-extra", "ISC"),
        ("needed", "GPL-3.0"),
        ("Runtime_Lib", "MIT"),
        ("tool", "MIT"),
    ]


def test_an_environment_without_the_packages_is_not_taken_as_checked(tmp_path: Path, monkeypatch):
    (tmp_path / "requirements-dev.txt").write_text("missing-lib>=1\n")
    use_packages_in(tmp_path, monkeypatch)
    with pytest.raises(LookupError, match="missing-lib"):
        check.python_packages(tmp_path)


def test_the_python_and_node_packages_of_this_project_pass():
    problems, _ = check.review(check.python_packages(ROOT) + check.node_packages(ROOT))
    assert problems == []
