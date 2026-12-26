"""Check private folder changes with isolated stores and a temporary home. Code version: v1.3.1."""

import json
from pathlib import Path
import shutil
from unittest.mock import patch

from bs4 import BeautifulSoup
import pytest

from app.core import config, object_sqlite
from app.core.project_storage import StorageSettings
from app.infrastructure import investment_sqlite


API = "/api/settings/storage"
TOKEN = "t" * 43
HEADERS = {"Origin": "http://localhost", "X-CSRF-Token": TOKEN, "Sec-Fetch-Site": "same-origin"}


@pytest.fixture
def private_paths(client, monkeypatch, tmp_path):
    home = tmp_path.resolve()
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: home))
    for variable in ("OneDriveConsumer", "OneDriveCommercial", "OneDrive"):
        monkeypatch.delenv(variable, raising=False)
    for prefix in ("WORTHWARD", "ANTIGRAVITY"):
        for key in ("SETTINGS_STORE_DIR", "MARKET_STORE_DIR", "DATA_ROOT"):
            monkeypatch.delenv(f"{prefix}_{key}", raising=False)
    checkout = home / "checkout"
    active = home / "active"
    backup = home / "Library/CloudStorage/OneDrive-Personal/Backups/ProjectStorage"
    for folder in (checkout, active / "settings_store", active / "market_store", backup):
        folder.mkdir(parents=True)
    monkeypatch.setattr(config, "BASE_DIR", checkout)
    monkeypatch.setattr(config, "SETTINGS_STORE_DIR", active / "settings_store")
    monkeypatch.setattr(config, "MARKET_STORE_DIR", active / "market_store")
    with client.session_transaction() as session:
        session["_investment_csrf_token"] = TOKEN
    return checkout, active, backup


def test_storage_page_keeps_paths_out_of_markup_and_can_navigate(client):
    with patch.object(StorageSettings, "read", side_effect=AssertionError("No reads in HTML")):
        page = client.get("/settings/storage")
    assert page.status_code == 200
    soup = BeautifulSoup(page.data, "html.parser")
    assert soup.select_one('a.is-active[href="/settings/storage"]').get_text(strip=True) == "Storage"
    assert soup.select_one("[data-settings-section=storage] .report-heading").text == "Storage"
    form = soup.select_one("form[data-project-storage]")
    assert form["action"] == API
    assert form.select_one('[name="csrf_token"]')["value"] == json.loads(
        soup.select_one("#worthward_state").string
    )["security"]["investmentCsrfToken"]
    for key in ("local_root", "backup_root"):
        field = form.select_one(f'input[name="{key}"]')
        assert not field.get("value") and field.has_attr("disabled")
        assert form.select_one(f'label[for="{field["id"]}"]')


@pytest.mark.parametrize("path", [
    "/settings/storage",
    "/settings/STORAGE?tab=history",
    "/settings?section=storage",
    "/?view=settings&settings_section=storage",
])
@pytest.mark.parametrize("remote,origin,headers", [
    ("192.168.1.20", "http://localhost", {}),
    ("127.0.0.1", "http://192.168.1.2", {}),
    ("127.0.0.1", "http://localhost", {"Origin": "https://untrusted.example"}),
    ("127.0.0.1", "http://localhost", {"Sec-Fetch-Site": "cross-site"}),
    ("::1", "http://[::1]:8688", {"X-Forwarded-For": "192.168.1.20"}),
])
def test_storage_html_rejects_untrusted_navigation_before_session_creation(
    client, path, remote, origin, headers,
):
    response = client.get(
        path, base_url=origin, headers=headers, environ_overrides={"REMOTE_ADDR": remote},
    )
    assert response.status_code == 403
    assert response.cache_control.no_store
    assert "Set-Cookie" not in response.headers
    assert b"data-project-storage" not in response.data
    assert b"investmentCsrfToken" not in response.data


def test_storage_html_rejects_untrusted_head_without_changing_other_settings(client):
    remote = {"REMOTE_ADDR": "192.168.1.20"}
    denied = client.head("/settings/storage", environ_overrides=remote)
    assert denied.status_code == 403 and "Set-Cookie" not in denied.headers
    assert client.get("/settings/about", environ_overrides=remote).status_code == 200


def test_storage_navigation_bootstraps_only_the_html_session(client):
    page = client.get(
        "/?view=settings&settings_section=storage", follow_redirects=True,
        headers={"Sec-Fetch-Site": "none"},
    )
    assert page.status_code == 200 and page.request.path == "/settings/storage"
    assert page.cache_control.no_store
    assert client.get_cookie(client.application.config["SESSION_COOKIE_NAME"]) is not None
    with client.session_transaction() as session:
        token = session["_investment_csrf_token"]
    assert client.get(API, headers={"Sec-Fetch-Site": "none", "X-CSRF-Token": token}).status_code == 403
    assert client.get(API, headers={"Sec-Fetch-Site": "same-origin"}).status_code == 403


@pytest.mark.parametrize("method", ["GET", "POST"])
@pytest.mark.parametrize("remote,origin,extra", [
    ("192.168.1.20", "http://localhost", {}),
    ("127.0.0.1", "http://192.168.1.20", {}),
    ("127.0.0.1", "https://untrusted.example", {}),
    ("127.0.0.1", "http://localhost", {"Origin": "https://untrusted.example"}),
    ("127.0.0.1", "http://localhost", {"Sec-Fetch-Site": "cross-site"}),
    ("127.0.0.1", "http://localhost", {"X-CSRF-Token": ""}),
    ("127.0.0.1", "http://localhost", {"X-CSRF-Token": "a" * 43}),
    ("127.0.0.1", "http://localhost", {"X-Forwarded-For": "192.168.1.11"}),
])
def test_storage_blocks_untrusted_access_before_opening_any_folder(client, method, remote, origin, extra):
    with client.session_transaction(base_url=origin) as session:
        session["_investment_csrf_token"] = TOKEN
    with patch("app.core.project_storage.StorageSettings") as settings:
        response = client.open(
            API, method=method, base_url=origin, headers={**HEADERS, "Origin": origin, **extra},
            environ_overrides={"REMOTE_ADDR": remote}, json={"local_root": "", "backup_root": ""},
        )
    assert response.status_code == 403
    assert response.cache_control.no_store
    settings.assert_not_called()


@pytest.mark.parametrize("remote,origin", [
    ("127.0.0.1", "http://localhost"),
    ("127.0.0.1", "http://127.0.0.1:8688"),
    ("::1", "http://[::1]:8688"),
])
def test_local_snapshot_inventory_excludes_other_projects_and_plain_files(
    client, private_paths, remote, origin,
):
    checkout, active, backup = private_paths
    dated = backup / "2026-12-14"
    dated.mkdir()
    for name in ("worthward.tar.zst.gpg", "neoMe.tar.zst.gpg", "worthward.sqlite3"):
        (dated / name).write_bytes(b"test")
    # Use a real response cookie. Flask's session_transaction splits an IPv6 host at the first colon.
    page = client.get("/settings/storage", base_url=origin, environ_overrides={"REMOTE_ADDR": remote})
    form = BeautifulSoup(page.data, "html.parser").select_one("[data-project-storage]")
    token = form.select_one('input[name="csrf_token"]')["value"]
    response = client.get(
        API, base_url=origin, headers={"X-CSRF-Token": token}, environ_overrides={"REMOTE_ADDR": remote},
    )
    assert response.status_code == 200
    assert response.cache_control.no_store
    assert response.json == {
        "active_root": str(active), "local_root": str(active), "local_editable": True,
        "backup_root": str(backup), "restart_required": False, "backup_available": True,
        "snapshot_count": 1, "latest_snapshot": "2026-12-14/worthward.tar.zst.gpg",
    }
    assert not list(checkout.iterdir())


def test_save_requires_prepared_stores_and_never_moves_active_data(client, private_paths):
    checkout, active, backup = private_paths
    target = active.with_name("migrated")
    settings = target / "settings_store"
    settings.mkdir(parents=True)
    (target / "market_store").mkdir()
    (backup / "other").mkdir()
    paths = {"local_root": str(target), "backup_root": str(backup / "other")}
    assert client.post(API, json=paths, headers={"X-CSRF-Token": TOKEN}).status_code == 403
    assert client.post(API, json=paths, headers=HEADERS).status_code == 400
    assert client.post(API, json={"local_root": []}, headers=HEADERS).status_code == 400
    assert not list(checkout.iterdir())
    source = active / "settings_store"
    investment_sqlite.save_payload(source / "investment.sqlite3", {"transactions": []})
    object_sqlite.write_object(source / "settings.sqlite3", {"theme": "light"})
    original_bytes = {path.name: path.read_bytes() for path in source.iterdir()}
    for name in original_bytes:
        shutil.copy2(source / name, settings / name)
    market = active / "market_store" / "quotes.bin"
    copied = target / "market_store" / market.name
    market.write_bytes(b"active")
    assert client.post(API, json=paths, headers=HEADERS).status_code == 400
    assert not list(checkout.iterdir()) and not copied.exists()
    copied.write_bytes(b"staler")
    assert client.post(API, json=paths, headers=HEADERS).status_code == 400
    assert not list(checkout.iterdir()) and copied.read_bytes() == b"staler"
    shutil.copy2(market, copied)
    invalid = {**paths, "backup_root": str(active)}
    assert client.post(API, json=invalid, headers=HEADERS).status_code == 400
    assert not list(checkout.iterdir())
    response = client.post(API, json=paths, headers=HEADERS)
    assert response.status_code == 200 and response.cache_control.no_store
    assert response.json["restart_required"] is True
    assert response.json["active_root"] == str(active)
    assert (checkout / ".worthward-data-root").read_text().strip() == str(target)
    assert (checkout / ".worthward-backup-root").read_text().strip() == str(backup / "other")
    for folder in (settings, source):
        assert {path.name: path.read_bytes() for path in folder.iterdir()} == original_bytes
    assert market.read_bytes() == copied.read_bytes() == b"active"
    assert client.get(API, headers=HEADERS).json == response.json


def test_browse_and_save_an_independent_backup_folder(client, private_paths):
    checkout, active, _ = private_paths
    external = active.with_name("External storage")
    external.mkdir()
    (external / "worthward.tar.zst.gpg").write_bytes(b"opaque")
    folder = external / "Archive"
    folder.mkdir()
    assert client.post(API, json={"browse": str(external)}).status_code == 403
    response = client.post(API, headers=HEADERS, json={"browse": str(external)})
    assert response.status_code == 200 and response.cache_control.no_store
    assert response.json == {
        "path": str(external), "parent": str(external.parent),
        "directories": [{"name": folder.name, "path": str(folder)}],
    }
    assert not list(checkout.iterdir())
    paths = {"local_root": str(active), "backup_root": str(external)}
    saved = client.post(API, json=paths, headers=HEADERS)
    assert saved.status_code == 200 and saved.json["snapshot_count"] == 1
    assert saved.json["backup_available"] and saved.json["backup_root"] == str(external)
    assert client.get(API, headers=HEADERS).json == saved.json


def test_launch_overrides_make_local_folder_read_only(client, private_paths, monkeypatch):
    checkout, active, backup = private_paths
    monkeypatch.setenv("WORTHWARD_DATA_ROOT", str(active))
    assert client.get(API, headers=HEADERS).json["local_editable"] is False
    other = {"local_root": str(active.with_name("other")), "backup_root": str(backup)}
    assert client.post(API, json=other, headers=HEADERS).status_code == 400
    assert not list(checkout.iterdir())


@pytest.mark.parametrize("overlap", ["market", "child", "parent", "saved", "previous", "configured"])
def test_backup_excludes_each_store_during_split_launch(
    client, private_paths, monkeypatch, overlap,
):
    checkout, active, backup = private_paths
    market = active.with_name("quotes") / "market"
    saved = active.with_name("saved")
    configured = active.with_name("configured")
    for directory in (market / "prices", saved / "market_store", saved / "other", configured / "other"):
        directory.mkdir(parents=True)
    monkeypatch.setattr(config, "MARKET_STORE_DIR", market)
    monkeypatch.setenv("WORTHWARD_MARKET_STORE_DIR", str(market))
    monkeypatch.setenv("WORTHWARD_SETTINGS_STORE_DIR", str(active / "settings_store"))
    monkeypatch.setenv("WORTHWARD_DATA_ROOT", str(configured))
    local_pointer = checkout / ".worthward-data-root"
    backup_pointer = checkout / ".worthward-backup-root"
    local_pointer.write_text(f"{saved}\n")
    backup_pointer.write_text(f"{backup}\n")
    before = {p: p.read_bytes() for p in (local_pointer, backup_pointer)}
    selected = {
        "market": market,
        "child": market / "prices",
        "parent": market.parent,
        "saved": saved / "market_store",
        "previous": saved / "other",
        "configured": configured / "other",
    }[overlap]
    request = {"local_root": str(active), "backup_root": str(selected)}
    response = client.post(API, headers=HEADERS, json=request)
    assert response.status_code == 400 and response.cache_control.no_store
    assert {p: p.read_bytes() for p in before} == before
    backup_pointer.write_text(f"{selected}\n")
    with patch("app.core.project_storage._archives") as inspect:
        status = client.get(API, headers=HEADERS)
        assert status.status_code == 200 and not status.json["backup_available"]
        inspect.assert_not_called()
    independent = active.with_name("external")
    independent.mkdir()
    request["backup_root"] = str(independent)
    assert client.post(API, headers=HEADERS, json=request).status_code == 200
    assert local_pointer.read_bytes() == before[local_pointer]


def test_backup_rejects_case_alias_of_an_ancestor(client, private_paths):
    checkout, active, _ = private_paths
    parent = active.with_name("Outer")
    saved = parent / "Data"
    saved.mkdir(parents=True)
    alias = parent.with_name("OUTER")
    (checkout / ".worthward-data-root").write_text(f"{saved}\n")
    if not alias.exists():
        # A symlink must also be rejected on case-sensitive filesystems.
        alias.symlink_to(parent, target_is_directory=True)
    response = client.post(
        API, headers=HEADERS, json={"local_root": str(active), "backup_root": str(alias)},
    )
    assert response.status_code == 400
    assert not (checkout / ".worthward-backup-root").exists()


def test_browse_does_not_replace_a_missing_or_invalid_path_with_a_parent(client, private_paths):
    checkout, active, _ = private_paths
    file = active / "not-a-directory"
    file.write_text("private")
    for path in ("relative", str(active / "disconnected"), str(file), str(active / "..")):
        response = client.post(API, headers=HEADERS, json={"browse": path})
        assert response.status_code == 400 and response.cache_control.no_store
        assert response.json == {"error": "Cannot browse this folder."}
    home = client.post(API, headers=HEADERS, json={"browse": ""})
    assert home.status_code == 200 and home.json["path"] == str(Path.home())
    assert not list(checkout.iterdir())
