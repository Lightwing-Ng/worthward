"""Shared Longbridge SDK construction helpers.

Code version: v1.1.0
"""

from __future__ import annotations

from typing import Any

from app.core.preferences.broker import BrokerSettings, normalize_longbridge_access_token


def build_longbridge_sdk_config(
        config_cls: Any,
        settings: BrokerSettings,
        *,
        enable_overnight: bool = False,
) -> Any:
    """Build an SDK config across supported Longbridge package versions."""
    app_key = settings.longbridge_app_key.strip()
    app_secret = settings.longbridge_app_secret.strip()
    access_token = normalize_longbridge_access_token(settings.longbridge_access_token)
    factory = getattr(config_cls, "from_apikey", None)
    constructor = factory if callable(factory) else config_cls
    if enable_overnight:
        return constructor(app_key, app_secret, access_token, enable_overnight=True)
    return constructor(app_key, app_secret, access_token)
