"""scripts/check_licenses.py: which licenses may come in with a dependency."""
from __future__ import annotations

import importlib.util
import json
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


def test_the_python_and_node_packages_of_this_project_pass():
    problems, _ = check.review(check.python_packages() + check.node_packages(ROOT))
    assert problems == []
