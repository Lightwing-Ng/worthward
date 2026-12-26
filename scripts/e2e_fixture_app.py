"""Run the isolated Playwright app with inert external connectivity results.

Code version: v1.1.0
"""

from pathlib import Path
from runpy import run_path
from unittest.mock import patch

from scripts.e2e_lock import main as e2e_lock


def offline_network_self_check(**_settings: object) -> dict[str, object]:
    return {
        "rows": [
            {
                "key": key,
                "state": "disabled",
                "is_available": False,
                "note": "External connectivity checks are disabled in the browser test runner.",
            }
            for key in ("market", "sec", "longbridge", "logo", "google-hk", "smtp")
        ],
    }


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    lock_status = e2e_lock(["verify", "--root", str(root)])
    if lock_status:
        return lock_status

    # main.py imports these functions before it creates the app. Even a
    # disabled provider must not inspect host certificates or warm a session.
    with (
        patch("app.infrastructure.runtime_network.bootstrap_runtime_network_for_yfinance", return_value=None),
        patch(
            "app.infrastructure.broker_market_data.prewarm_longbridge_quote_context",
            return_value=(False, "Longbridge prewarm is disabled in the browser test runner."),
        ),
        patch("app.web.runtime.run_network_self_check", offline_network_self_check),
    ):
        run_path(str(root / "main.py"), run_name="__main__")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
