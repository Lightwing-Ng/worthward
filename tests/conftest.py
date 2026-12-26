"""Shared pytest fixtures for Flask integration tests. Code version: v1.4.0."""

from __future__ import annotations

import os
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest
from flask import Flask
from flask.testing import FlaskClient

from scripts.ui_test_environment import isolate_test_environment
from tests.support.archived_test_files import is_archived_test_copy

# Configure the settings store before importing the application so every module-level
# derived path remains isolated for the complete pytest process.
_PYTEST_HOME = TemporaryDirectory(prefix="worthward-pytest-home-")
isolate_test_environment(os.environ, Path(_PYTEST_HOME.name))
_PYTEST_SETTINGS_STORE = TemporaryDirectory(prefix="worthward-pytest-settings-")
os.environ["WORTHWARD_SETTINGS_STORE_DIR"] = _PYTEST_SETTINGS_STORE.name
_PYTEST_MARKET_STORE = TemporaryDirectory(prefix="worthward-pytest-market-")
_PYTEST_COMPUTE_STORE = TemporaryDirectory(prefix="worthward-pytest-compute-")
os.environ["WORTHWARD_MARKET_STORE_DIR"] = _PYTEST_MARKET_STORE.name
os.environ["WORTHWARD_COMPUTE_ROOT"] = _PYTEST_COMPUTE_STORE.name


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
