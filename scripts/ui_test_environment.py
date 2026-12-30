"""Keep the test process independent of local accounts and application state.

Code version: v1.0.2
"""

from __future__ import annotations

from collections.abc import MutableMapping
from pathlib import Path
import site
import sys


def isolate_test_environment(environment: MutableMapping[str, str], home: Path) -> None:
    """Keep installed test dependencies while replacing profile and data roots."""
    # Homebrew setup uses the user site. Changing HOME would hide it from child Python processes.
    if site.ENABLE_USER_SITE and site.getusersitepackages() in sys.path:
        environment.setdefault("PYTHONUSERBASE", site.getuserbase())
    if sys.platform == "darwin":
        cache = Path.home() / "Library/Caches"
    elif sys.platform == "win32":
        cache = Path(environment.get("LOCALAPPDATA", Path.home() / "AppData/Local"))
    else:
        cache = Path(environment.get("XDG_CACHE_HOME", Path.home() / ".cache"))
    environment.setdefault("PLAYWRIGHT_BROWSERS_PATH", str(cache / "ms-playwright"))
    for key in list(environment):
        if key.startswith(("LONGBRIDGE_", "LONGPORT_", "LB_")) or key.upper().startswith("ONEDRIVE"):
            del environment[key]
        elif key.startswith(("WORTHWARD_", "ANTIGRAVITY_")) and key.partition("_")[2] not in {
            "PYTHON", "E2E_LOCK_FILE_OVERRIDE", "ANIMATED_NUMBER_DEMO",
        }:
            del environment[key]
    environment.update({
        "HOME": str(home),
        "USERPROFILE": str(home),
        "APPDATA": str(home / "AppData/Roaming"),
        "LOCALAPPDATA": str(home / "AppData/Local"),
        "XDG_CONFIG_HOME": str(home / ".config"),
        "XDG_DATA_HOME": str(home / ".local/share"),
        "XDG_CACHE_HOME": str(home / ".cache"),
        "WORTHWARD_REMOTE_MARKET_ACCESS": "disabled",
        "WORTHWARD_LONGBRIDGE_CLI_ACCESS": "disabled",
    })
