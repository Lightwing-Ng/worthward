"""Shared pytest fixtures for Flask integration tests. Code version: v1.6.0."""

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
from tests.support.investment_import.private_broker_files import replay_scope

try:
    require_test_python()
except ValueError as exc:
    raise pytest.UsageError(str(exc)) from exc

# Configure the settings store before importing the application so every module-level
# derived path remains isolated for the complete pytest process.
# Keep the six opt-in IDs independent of marker-based deselection.
_SERVICES = Path(__file__).parent / "python/services"
_HK = "LongbridgeHkImportTest"
_REPLAYS = {
    _SERVICES / "test_investment_import.py": (
        "WORTHWARD_TEST_FUTU_HK_DIR", "InvestmentImportIntegrationTests",
        {"test_futuhk_statement_pdf_import_parses_trades_and_cash_flows"},
    ),
    _SERVICES / "test_longbridge_import.py": (
        "WORTHWARD_TEST_LONGBRIDGE_HK_DIR", _HK,
        {
            "test_applies_only_explicit_broker_performance_calibrations",
            "test_preserves_every_fund_details_entry_and_source_rounding_residual",
            "test_contract_ledger_dates_remain_on_fund_details_booking_dates",
        },
    ),
    _SERVICES / "test_longbridge_sg_import.py": (
        "WORTHWARD_TEST_LONGBRIDGE_SG_DIR", "LongbridgeSgImportTests",
        {
            "test_source_files_replay_flat_tqqq_and_nvda_positions",
            "test_fund_details_booking_date_uses_new_york_convention_without_splitting_fx_legs",
        },
    ),
}
_BROKER_REPLAY_DIRS = {
    path: (key, os.environ[key])
    for path, (key, _, _) in _REPLAYS.items()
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


@pytest.hookimpl(tryfirst=True)
def pytest_configure(config: pytest.Config) -> None:
    """Refuse distribution before workers inherit a scrubbed environment."""
    config.add_cleanup(_BROKER_REPLAY_DIRS.clear)
    options = config.option
    if _BROKER_REPLAY_DIRS and (
        getattr(options, "numprocesses", None) not in (None, 0, "0")
        or getattr(options, "dist", "no") != "no"
        or getattr(options, "tx", None)
    ):
        raise pytest.UsageError("Configured private broker replays require serial pytest.")


def _is_replay(item: pytest.Item) -> bool:
    spec = _REPLAYS.get(item.path)
    marks = [owner for owner, _ in item.iter_markers_with_node("private_broker")]
    owner = item.getparent(pytest.Class)
    match = spec and owner and owner.name == spec[1]
    expected = match and item.name in spec[2]
    if match and owner.name == _HK and not expected:
        raise pytest.UsageError(f"Unexpected method on the private HK class: {item.nodeid}")
    target = owner if match and owner.name == _HK else item
    if marks != ([target] if expected else []):
        raise pytest.UsageError(f"Incorrect private_broker marker for {item.nodeid}")
    return bool(expected)


@pytest.hookimpl(wrapper=True, tryfirst=True)
def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]):
    """Validate before marker filtering, then reject ambiguous worker selections."""
    for item in items:
        _is_replay(item)
    result = yield
    if (hasattr(config, "workerinput") or os.environ.get("PYTEST_XDIST_WORKER")) and any(
        _is_replay(item) for item in items
    ):
        raise pytest.UsageError("Private broker replays require serial pytest.")
    return result


@pytest.fixture(scope="module", autouse=True)
def local_broker_replay_directories(request: pytest.FixtureRequest):
    """Fail on misplaced lookups in a configured module, including shared setup."""
    replay = _BROKER_REPLAY_DIRS.get(request.path)
    if replay is None:
        yield
        return
    with replay_scope(replay[0], None):
        yield


@pytest.fixture(scope="class", autouse=True)
def _hk_class_replay(request: pytest.FixtureRequest, local_broker_replay_directories):
    """The HK class alone owns shared file setup and class cleanup."""
    replay = _BROKER_REPLAY_DIRS.get(request.path)
    if replay is None or request.node.name != _HK or _REPLAYS[request.path][1] != _HK:
        yield
        return
    if not isinstance(request.node, pytest.Class) or not request.node.get_closest_marker("private_broker"):
        raise pytest.UsageError("Private HK setup requires a class marker.")
    with replay_scope(*replay):
        yield


@pytest.hookimpl(wrapper=True)
def pytest_runtest_call(item: pytest.Item):
    """Mixed classes receive access only during a marked unittest call."""
    replay = _BROKER_REPLAY_DIRS.get(item.path)
    if replay is None or _REPLAYS[item.path][1] == _HK or not _is_replay(item):
        return (yield)
    with replay_scope(*replay):
        return (yield)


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
