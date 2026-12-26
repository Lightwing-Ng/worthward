"""Private folder selection for the local Settings workspace. Code version: v1.1.1."""

import os
from pathlib import Path

from flask import jsonify, request

from app.core import config


def project_storage_api():
    """Read or update the next launch paths after the Settings request guard runs."""
    from app.core.project_storage import StorageError, StorageSettings

    def reply(payload, status=200):
        response = jsonify(payload)
        response.headers["Cache-Control"] = "no-store"
        return response, status

    active_root = config.SETTINGS_STORE_DIR.parent
    overridden = any(
        os.environ.get(f"{prefix}_{key}", "").strip()
        for prefix in ("WORTHWARD", "ANTIGRAVITY")
        for key in ("DATA_ROOT", "SETTINGS_STORE_DIR", "MARKET_STORE_DIR")
    )
    protected = [config.SETTINGS_STORE_DIR, config.MARKET_STORE_DIR]
    for prefix in ("WORTHWARD", "ANTIGRAVITY"):
        root = os.environ.get(f"{prefix}_DATA_ROOT", "").strip()
        if root and Path(root).is_absolute():
            protected.append(Path(root))
    try:
        storage = StorageSettings(
            "worthward", config.BASE_DIR, active_root,
            local_editable=not overridden and config.MARKET_STORE_DIR.parent == active_root,
            protected_paths=tuple(protected),
        )
        if request.method != "POST":
            return reply(storage.read())
        data = request.get_json(silent=True)
        if (
            not isinstance(data, dict)
            or set(data) not in ({"local_root", "backup_root"}, {"browse"})
            or not all(isinstance(value, str) for value in data.values())
        ):
            return reply({"error": "Provide both folder paths as JSON strings."}, 400)
        if "browse" in data:
            return reply(storage.browse(data["browse"]))
        return reply(storage.save(data["local_root"], data["backup_root"]))
    except StorageError as exc:
        return reply({"error": str(exc)}, 400)
    except OSError:
        return reply({"error": "Could not access the storage settings."}, 500)
