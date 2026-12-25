#!/usr/bin/env python3
"""Kizuki: check the licenses of every dependency (`make check-licenses`).

Python packages are those requirements-dev.txt asks for and what they need in turn, as installed in
the environment running this script (anything else installed there is not ours). Node packages come
from package-lock.json and Rust crates from `cargo metadata` (only those built for macOS on Apple
Silicon). Exits with 1 when one has a license that is not on the list below. Uses only the
standard library, so nothing has to be installed for it.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from importlib.metadata import PackageNotFoundError, distribution
from pathlib import Path
from typing import Dict, List, NamedTuple, Optional, Sequence, Set, Tuple

ROOT = Path(__file__).resolve().parent.parent

#: Permissive licenses: those CLAUDE.md names, and others that ask for no more than they do.
ALLOWED = {
    "MIT", "BSD-3-Clause", "Apache-2.0", "ISC",
    "BSD-2-Clause", "0BSD", "MIT-0", "Zlib", "Unlicense", "CC0-1.0", "Unicode-3.0", "PSF-2.0",
}  # fmt: skip

#: Packages that come with a dependency under another license: (kind, name) -> that license.
#: MPL-2.0 asks to publish changes made to these files themselves; Kizuki uses them unchanged.
KNOWN = {
    ("rust", name): "MPL-2.0"
    for name in ("cssparser", "cssparser-macros", "dtoa-short", "option-ext", "selectors")
}

#: Older Python packages name their license only by a classifier or loosely.
PYTHON_NAMES = {
    "MIT License": "MIT",
    "BSD License": "BSD-3-Clause",
    "Apache Software License": "Apache-2.0",
    "ISC License (ISCL)": "ISC",
    "Python Software Foundation License": "PSF-2.0",
    "Apache 2.0": "Apache-2.0",
    "Apache License 2.0": "Apache-2.0",
}


class Package(NamedTuple):
    kind: str
    name: str
    version: str
    license: Optional[str]


def is_allowed(expression: Optional[str]) -> bool:
    """Whether an SPDX expression can be met with allowed licenses only (`OR`: one is enough)."""
    # Some crates still write "MIT/Apache-2.0" for OR.
    text = re.sub(r"\s*/\s*", " OR ", expression or "")
    tokens = re.findall(r"[()]|[^\s()]+", text)

    def any_of() -> bool:
        ok = all_of()
        while tokens and tokens[0] == "OR":
            tokens.pop(0)
            ok = all_of() or ok
        return ok

    def all_of() -> bool:
        ok = one()
        while tokens and tokens[0] == "AND":
            tokens.pop(0)
            ok = one() and ok
        return ok

    def one() -> bool:
        token = tokens.pop(0)
        if token == "(":
            ok = any_of()
            if tokens.pop(0) != ")":
                raise IndexError
            return ok
        if tokens and tokens[0] == "WITH":  # an exception only grants more
            del tokens[:2]
        return token in ALLOWED

    try:
        return any_of() and not tokens
    except IndexError:  # ends too early
        return False


def review(packages: Sequence[Package]) -> Tuple[List[Package], List[Package]]:
    """(those that need a decision, those known under another license)."""
    others = [p for p in packages if not is_allowed(p.license)]
    known = [p for p in others if KNOWN.get((p.kind, p.name)) == p.license]
    return [p for p in others if p not in known], known


def _python_license(meta) -> Optional[str]:
    if meta.get("License-Expression"):
        return meta["License-Expression"]
    prefix = "License :: OSI Approved :: "
    named = [c[len(prefix) :] for c in meta.get_all("Classifier") or [] if c.startswith(prefix)]
    spdx = [PYTHON_NAMES.get(n, n) for n in named if PYTHON_NAMES.get(n, n)]
    if spdx:
        return " OR ".join(sorted(set(spdx)))
    text = (meta.get("License") or "").strip()
    return PYTHON_NAMES.get(text, text) or None


def _requirements(path: Path) -> List[str]:
    """The requirements in a file and in those it includes with `-r`."""
    found: List[str] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line.startswith("-r "):
            found += _requirements(path.parent / line[3:].strip())
        elif line:
            found.append(line)
    return found


def python_packages(root: Path) -> List[Package]:
    found: Dict[str, Package] = {}
    seen: Set[Tuple[str, str]] = set()
    # (requirement, extras asked for on the package that has it)
    queue = [(r, "") for r in _requirements(root / "requirements-dev.txt")]
    while queue:
        requirement, asked = queue.pop()
        named = re.match(r"([\w.-]+)\s*(?:\[([^\]]*)\])?", requirement)
        if not named:
            raise LookupError(f"cannot read the requirement {requirement!r}")
        name, extras = re.sub(r"[-_.]+", "-", named[1]).lower(), named[2] or ""
        marker = requirement.partition(";")[2]
        only_with = re.search(r"""extra\s*==\s*["']([^"']+)""", marker)
        if (only_with and only_with[1] not in re.split(r"\s*,\s*", asked)) or (name, extras) in seen:
            continue
        try:
            dist = distribution(name)
        except PackageNotFoundError:
            if marker:  # for another system or Python version
                continue
            raise LookupError(f"{name} is not installed (run make setup-py)") from None
        seen.add((name, extras))
        found[name] = Package("python", dist.metadata["Name"], dist.version, _python_license(dist.metadata))
        queue += [(r, extras) for r in dist.requires or []]
    return sorted(found.values(), key=lambda p: p.name.lower())


def node_packages(root: Path) -> List[Package]:
    lock = json.loads((root / "package-lock.json").read_text(encoding="utf-8"))
    return [
        Package("node", path.rsplit("node_modules/", 1)[1], str(entry.get("version", "?")), entry.get("license"))
        for path, entry in lock["packages"].items()
        if path and not entry.get("link")
    ]


def rust_packages(root: Path) -> List[Package]:
    command = ["cargo", "metadata", "--locked", "--format-version", "1", "--filter-platform", "aarch64-apple-darwin"]
    out = subprocess.run(command, cwd=root / "src-tauri", check=True, stdout=subprocess.PIPE).stdout
    return [Package("rust", p["name"], p["version"], p["license"]) for p in json.loads(out)["packages"]]


def main(argv: Optional[Sequence[str]] = None) -> int:
    argparse.ArgumentParser(description="Check the licenses of every dependency").parse_args(argv)
    try:
        packages = python_packages(ROOT) + node_packages(ROOT) + rust_packages(ROOT)
    except (OSError, LookupError, subprocess.CalledProcessError) as exc:
        print(f"Could not list the dependencies: {exc}", file=sys.stderr)
        return 1
    problems, known = review(packages)
    counts = ", ".join(f"{kind} {sum(p.kind == kind for p in packages)}" for kind in ("python", "node", "rust"))
    print(f"Checked {len(packages)} packages ({counts}).")
    for p in known:
        print(f"  known exception: {p.kind} {p.name} {p.version}: {p.license}")
    if not problems:
        print("All other licenses are permissive.")
        return 0
    print("These need a decision (see SECURITY_AND_LICENSES.md):", file=sys.stderr)
    for p in problems:
        print(f"  {p.kind} {p.name} {p.version}: {p.license or 'no license given'}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
