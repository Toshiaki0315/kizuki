"""Dynamic registry that discovers all AnomalyDetectorBase subclasses in methods/."""
from __future__ import annotations

import importlib
import pkgutil
from pathlib import Path
from typing import Dict, List, Type

from methods.base import AnomalyDetectorBase

_EXCLUDED = {"base", "registry", "run_method", "compare", "data_loader", "cli_utils", "train_range", "__init__"}


def discover_methods() -> Dict[str, Type[AnomalyDetectorBase]]:
    methods: Dict[str, Type[AnomalyDetectorBase]] = {}
    package_dir = Path(__file__).parent
    for mod_info in pkgutil.iter_modules([str(package_dir)]):
        if mod_info.name in _EXCLUDED or mod_info.name.startswith("_"):
            continue
        module = importlib.import_module(f"methods.{mod_info.name}")
        for attr_name in dir(module):
            attr = getattr(module, attr_name)
            if (
                isinstance(attr, type)
                and issubclass(attr, AnomalyDetectorBase)
                and attr is not AnomalyDetectorBase
                and hasattr(attr, "METADATA")
            ):
                methods[attr.METADATA.id] = attr
    return dict(sorted(methods.items()))


def list_method_metadata() -> List[dict]:
    return [cls.METADATA.to_dict() for cls in discover_methods().values()]
