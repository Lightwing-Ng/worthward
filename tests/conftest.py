"""Shared pytest fixtures for Flask integration tests. Code version: v1.5.0."""

from __future__ import annotations

import os
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest
from flask import Flask
from flask.testing import FlaskClient

from scripts.quality_plan import require_test_python
from scripts.ui_test_environment import isolate_test_environment
from tests.support.archived_test_files import is_archived_test_copy

try:
    require_test_python()
except ValueError as exc:
    raise pytest.UsageError(str(exc)) from exc

# Configure the settings store before importing the application so every module-level
# derived path remains isolated for the complete pytest process.
# Preserve explicit local file replays only for the three service modules that
# consume them. Neither browser subprocesses nor hosted checks inherit these paths.
_BROKER_REPLAY_DIRS = {
    Path(__file__).parent / "python/services" / module: (key, os.environ[key])
    for module, key in (
        ("test_investment_import.py", "WORTHWARD_TEST_FUTU_HK_DIR"),
        ("test_longbridge_import.py", "WORTHWARD_TEST_LONGBRIDGE_HK_DIR"),
        ("test_longbridge_sg_import.py", "WORTHWARD_TEST_LONGBRIDGE_SG_DIR"),
    )
    if key in os.environ and not os.environ.get("CI")
}
_PYTEST_HOME = TemporaryDirectory(prefix="worthward-pytest-home-")
isolate_test_environment(os.environ, Path(_PYTEST_HOME.name))
_PYTEST_SETTINGS_STORE = TemporaryDirectory(prefix="worthward-pytest-settings-")
os.environ["WORTHWARD_SETTINGS_STORE_DIR"] = _PYTEST_SETTINGS_STORE.name
_PYTEST_MARKET_STORE = TemporaryDirectory(prefix="worthward-pytest-market-")
_PYTEST_COMPUTE_STORE = TemporaryDirectory(prefix="worthward-pytest-compute-")
os.environ["WORTHWARD_MARKET_STORE_DIR"] = _PYTEST_MARKET_STORE.name
os.environ["WORTHWARD_COMPUTE_ROOT"] = _PYTEST_COMPUTE_STORE.name


@pytest.fixture(scope="module", autouse=True)
def local_broker_replay_directories(request: pytest.FixtureRequest):
    replay = _BROKER_REPLAY_DIRS.get(request.path)
    if replay is None:
        yield
        return
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv(*replay)
        yield


def pytest_ignore_collect(collection_path: Path, config: pytest.Config) -> bool | None:
    """Keep Finder snapshots out of automatic discovery while allowing explicit runs."""
    if is_archived_test_copy(collection_path, config.rootpath):
        return True
    return None


def pytest_sessionfinish() -> None:
    """Remove the process-wide isolated settings store after pytest finishes."""
    _PYTEST_SETTINGS_STORE.cleanup()
    _PYTEST_MARKET_STORE.cleanup()
    _PYTEST_COMPUTE_STORE.cleanup()
    _PYTEST_HOME.cleanup()


@pytest.fixture
def app() -> Flask:
    """Create an isolated Flask application instance."""
    from app import create_app

    application = create_app()
    application.config.update(TESTING=True)
    return application


@pytest.fixture
def client(app: Flask) -> FlaskClient:
    """Return the shared Flask test client."""
    return app.test_client()
