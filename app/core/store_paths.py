"""Resolve private stores before importing any persistence or web module.

Code version: v1.0.0
"""

from __future__ import annotations

import os
from pathlib import Path
import stat
from typing import NamedTuple

from app.core.branding import read_compatible_environment


class StorePaths(NamedTuple):
    settings: Path
    market: Path


def _override(environment_name: str) -> Path | None:
    legacy_name = environment_name.replace("WORTHWARD_", "ANTIGRAVITY_", 1)
    configured = read_compatible_environment(environment_name, legacy_name)
    return Path(configured).expanduser().resolve() if configured else None


def resolve_store_directory(environment_name: str, fallback: Path) -> Path:
    """Retain the individual process override API for existing callers."""
    return _override(environment_name) or fallback


def _local_root(project: Path) -> str | None:
    pointer = project / ".worthward-data-root"
    try:
        info = pointer.lstat()
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode) or info.st_size > 16_384:
        raise ValueError(".worthward-data-root must be a small regular text file.")
    lines = pointer.read_text(encoding="utf-8").splitlines()
    if len(lines) != 1 or not lines[0].strip():
        raise ValueError(".worthward-data-root must contain one absolute path.")
    return lines[0]


def _external_root(value: str, project: Path) -> Path:
    root = Path(value)
    if not root.is_absolute():
        raise ValueError("The Worthward data root must be an absolute path.")
    root = root.resolve()
    if root.is_relative_to(project.resolve()):
        raise ValueError("The Worthward data root must be outside the checkout.")
    return root


def resolve_store_paths(project: Path) -> StorePaths:
    """Resolve the pair once so CLI and server processes select the same stores."""
    settings = _override("WORTHWARD_SETTINGS_STORE_DIR")
    market = _override("WORTHWARD_MARKET_STORE_DIR")
    if settings and market:
        # Isolated tests and migration workers must not open a production pointer.
        return StorePaths(settings, market)

    configured = os.environ.get("WORTHWARD_DATA_ROOT", "").strip() or _local_root(project)
    root = _external_root(configured, project) if configured else project

    def directory(name: str, override: Path | None) -> Path:
        if override is not None:
            return override
        path = root / name
        if configured and (path.is_symlink() or not path.is_dir()):
            raise RuntimeError(f"The configured Worthward data root requires an existing {name} directory.")
        return path

    return StorePaths(directory("settings_store", settings), directory("market_store", market))


def protected_store_paths(project: Path) -> set[Path]:
    """Keep the local production stores protected even during a redirected run."""
    protected = set(resolve_store_paths(project))
    roots = {project}
    for value in (_local_root(project), os.environ.get("WORTHWARD_DATA_ROOT", "").strip()):
        if value:
            roots.add(_external_root(value, project))
    for root in roots:
        protected.update((root / "settings_store", root / "market_store"))
    return protected
