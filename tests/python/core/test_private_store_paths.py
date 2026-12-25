"""Exercise external storage selection without opening a real ledger.

Code version: v1.0.0
"""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

from app.core.store_paths import StorePaths, protected_store_paths, resolve_store_paths


PROJECT = Path(__file__).resolve().parents[3]


@pytest.fixture
def checkout(tmp_path, monkeypatch):
    for prefix in ("WORTHWARD", "ANTIGRAVITY"):
        for suffix in ("SETTINGS_STORE_DIR", "MARKET_STORE_DIR", "DATA_ROOT"):
            monkeypatch.delenv(f"{prefix}_{suffix}", raising=False)
    project = tmp_path / "checkout"
    project.mkdir()
    return project


def _stores(root: Path) -> StorePaths:
    stores = StorePaths(root / "settings_store", root / "market_store")
    for directory in stores:
        directory.mkdir(parents=True)
    return stores


def test_unconfigured_defaults_and_explicit_precedence(checkout, tmp_path, monkeypatch):
    assert resolve_store_paths(checkout) == (checkout / "settings_store", checkout / "market_store")
    private = _stores(tmp_path / "Private storage")
    pointer = checkout / ".worthward-data-root"
    pointer.write_text(f"{private.settings.parent}\n", encoding="utf-8")
    assert resolve_store_paths(checkout) == private

    temporary = _stores(tmp_path / "Other storage")
    monkeypatch.setenv("WORTHWARD_DATA_ROOT", str(temporary.market.parent))
    assert resolve_store_paths(checkout) == temporary
    monkeypatch.setenv("ANTIGRAVITY_MARKET_STORE_DIR", str(tmp_path / "legacy"))
    assert resolve_store_paths(checkout) == (temporary.settings, tmp_path / "legacy")
    monkeypatch.setenv("WORTHWARD_MARKET_STORE_DIR", str(tmp_path / "new"))
    assert resolve_store_paths(checkout) == (temporary.settings, tmp_path / "new")
    assert set(private).union(temporary) <= protected_store_paths(checkout)


@pytest.mark.parametrize("content", ["", "relative", "a\nb", "   "])
def test_invalid_pointer_never_falls_back(checkout, content):
    (checkout / ".worthward-data-root").write_text(content, encoding="utf-8")
    with pytest.raises(ValueError, match="absolute path"):
        resolve_store_paths(checkout)
    assert not (checkout / "settings_store").exists()


def test_disconnected_root_and_store_escape_never_create_shadow_data(checkout, tmp_path, monkeypatch):
    root = tmp_path / "offline"
    (checkout / ".worthward-data-root").write_text(str(root), encoding="utf-8")
    with pytest.raises(RuntimeError, match="settings_store"):
        resolve_store_paths(checkout)
    assert not root.exists()
    (root / "settings_store").mkdir(parents=True)
    (root / "market_store").symlink_to(checkout, target_is_directory=True)
    with pytest.raises(RuntimeError, match="market_store"):
        resolve_store_paths(checkout)
    monkeypatch.setenv("WORTHWARD_DATA_ROOT", str(checkout / "private"))
    with pytest.raises(ValueError, match="outside"):
        resolve_store_paths(checkout)
    monkeypatch.setenv("WORTHWARD_MARKET_STORE_DIR", str(tmp_path / "isolated-market"))
    monkeypatch.setenv("WORTHWARD_SETTINGS_STORE_DIR", str(tmp_path / "isolated-settings"))
    assert resolve_store_paths(checkout) == (tmp_path / "isolated-settings", tmp_path / "isolated-market")


def test_external_cli_and_web_runtime_use_same_ledgers_and_logo_assets(checkout, tmp_path):
    stores = _stores(tmp_path / "External storage")
    for name in ("favicon.svg", "QQQI.svg", "brokers/HSBC.png"):
        destination = stores.market / "logos" / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(PROJECT / "market_store" / "logos" / name, destination)
    environment = {
        **os.environ,
        "WORTHWARD_DATA_ROOT": str(stores.settings.parent),
        "WORTHWARD_COMPUTE_ROOT": str(tmp_path / "compute"),
        "WORTHWARD_REMOTE_MARKET_ACCESS": "disabled",
        "WORTHWARD_LONGBRIDGE_CLI_ACCESS": "disabled",
        "PYTHONPATH": str(PROJECT),
    }
    subprocess.run([sys.executable, "-B", "-c", """
from pathlib import Path
import os
from app import create_app
from app.core.preferences import broker, email, store
from app.infrastructure import storage
from scripts import verify_investment_evidence
root = Path(os.environ["WORTHWARD_DATA_ROOT"])
settings = root / "settings_store"
market = root / "market_store"
assert broker.SETTINGS_STORE_DIR == email.SETTINGS_STORE_DIR == settings
assert store.GENERAL_SETTINGS_PATH == settings / "settings.sqlite3"
assert storage.INVESTMENT_STORE_PATH == settings / "investment.sqlite3"
assert verify_investment_evidence.INVESTMENT_STORE_PATH == storage.INVESTMENT_STORE_PATH
assert storage.HISTORICAL_STORE_DIR == market / "historical"
assert storage.resolve_logo_store_path("QQQI") == market / "logos/QQQI.svg"
with create_app().test_client() as client:
    for name in ("favicon.svg", "QQQI.svg", "brokers/HSBC.png"):
        response = client.get("/market-store/logos/" + name)
        assert response.status_code == 200
        assert response.data == (market / "logos" / name).read_bytes()
    assert client.get("/api/investment/transactions").status_code == 200
"""], cwd=checkout, env=environment, check=True, timeout=60)


def test_migration_preview_uses_pointer_and_protects_it_with_explicit_inputs(checkout, tmp_path, monkeypatch):
    from scripts import migrate_local_sqlite

    private = _stores(tmp_path / "Private storage")
    (checkout / ".worthward-data-root").write_text(str(private.settings.parent), encoding="utf-8")
    source = private.settings / "settings.json"
    source.write_text("{}", encoding="utf-8")
    report = tmp_path / "preview.json"
    monkeypatch.setattr(migrate_local_sqlite, "PROJECT_ROOT", checkout)
    monkeypatch.setattr(sys, "argv", ["migrate_local_sqlite", "--report", str(report)])
    assert migrate_local_sqlite.main() == 0
    entries = json.loads(report.read_text(encoding="utf-8"))["files"]
    assert [entry["source"] for entry in entries] == [str(source)]
    assert not source.with_suffix(".sqlite3").exists()
    assert not (checkout / "settings_store").exists()

    forbidden = private.settings / "unsafe.json"
    monkeypatch.setattr(sys, "argv", [
        "migrate_local_sqlite", "--settings-root", str(tmp_path / "copy"),
        "--report", str(forbidden),
    ])
    with pytest.raises(SystemExit) as error:
        migrate_local_sqlite.main()
    assert error.value.code == 2
    assert not forbidden.exists()


def test_private_stores_and_path_pointer_stay_out_of_git():
    paths = (
        ".worthward-data-root", ".env.local", "private/records.bin", ".lb-home/auth",
        "settings_store/investment_evidence/file.bin", "outputs/audit.json",
        "market_store/historical/file.sqlite3", "investment.sqlite3-wal", "investment.parquet",
        "investment.sqlite3.bak", "investment.parquet.before-migration.bak",
    )
    ignored = subprocess.check_output(
        ["git", "check-ignore", "--no-index", "--", *paths], cwd=PROJECT, text=True,
    ).splitlines()
    assert set(ignored) == set(paths)
    tracked = subprocess.check_output([
        "git", "ls-files", "-z", "--", ".worthward-data-root", ".lb-home", "private",
        "settings_store", "outputs", "market_store", "*.sqlite3", "*.parquet", ".env", ".env.*",
    ], cwd=PROJECT)
    for raw in tracked.split(b"\0"):
        if raw and raw != b".env.example":
            asset = Path(os.fsdecode(raw))
            assert asset.is_relative_to("market_store/logos") and asset.suffix in {".svg", ".png"}
