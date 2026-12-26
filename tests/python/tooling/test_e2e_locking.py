"""Regression coverage for exclusive Playwright runtime ownership."""

# Code version: v1.4.1

from __future__ import annotations

import json
import os
from pathlib import Path
from runpy import run_path
import shutil
import subprocess
import sys
import time

import pytest

from scripts.e2e_lock import E2E_PORT, e2e_lock_path


PROJECT_ROOT = Path(__file__).resolve().parents[3]


@pytest.mark.parametrize("hosted", [False, True])
def test_local_replay_paths_never_reach_ui_or_ci(tmp_path: Path, hosted: bool) -> None:
    """Use a tiny synthetic checkout to exercise the real conftest import boundary."""
    tests = tmp_path / "tests"
    services = tests / "python/services"
    web = tests / "python/web"
    for folder in (services, web):
        folder.mkdir(parents=True)
    shutil.copy2(PROJECT_ROOT / "tests/conftest.py", tests)
    key = "WORTHWARD_TEST_LONGBRIDGE_HK_DIR"
    probe = f"import os\ndef test_account():\n    assert os.environ.get('{key}') is None\n"
    (web / "test_page.py").write_text(probe, encoding="utf-8")
    (services / "test_longbridge_sg_import.py").write_text(probe, encoding="utf-8")
    (services / "test_longbridge_import.py").write_text(
        probe if hosted else probe.replace(" is None", " == 'synthetic-source'"), encoding="utf-8",
    )
    result = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", str(services), str(web)],
        cwd=tmp_path,
        env={
            **os.environ, "CI": "true" if hosted else "", key: "synthetic-source",
            "PYTHONPATH": str(PROJECT_ROOT), "PYTEST_ADDOPTS": "",
        },
        text=True, capture_output=True, timeout=60,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "3 passed" in result.stdout


def _wait_for(path: Path, *, timeout: float = 15.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if path.exists():
            return
        time.sleep(0.02)
    raise AssertionError(f"Timed out waiting for {path}")


def _copy_e2e_launchers(tmp_path: Path, directory_name: str) -> Path:
    sandbox_root = tmp_path / directory_name
    scripts_root = sandbox_root / "scripts"
    scripts_root.mkdir(parents=True)
    shutil.copy2(PROJECT_ROOT / ".node-version", sandbox_root / ".node-version")
    for relative_path in (
        "scripts/e2e_fixture_app.py",
        "scripts/e2e_lock.py",
        "scripts/ui_test_environment.py",
        "scripts/node_toolchain.sh",
        "scripts/resolve_python.sh",
        "scripts/run_e2e_app.sh",
        "scripts/test_e2e.sh",
    ):
        source = PROJECT_ROOT / relative_path
        destination = sandbox_root / relative_path
        shutil.copy2(source, destination)
        destination.chmod(0o755)
    return sandbox_root


def _fake_npx(fake_bin: Path) -> None:
    fake_bin.mkdir()
    node = fake_bin / "node"
    node.write_text('#!/bin/sh\n[ "$1" = "--version" ] && echo v24.21.0\n', encoding="utf-8")
    node.chmod(0o755)
    executable = fake_bin / "npx"
    executable.write_text(
        """#!/usr/bin/env bash
printf '%s\\n' "$$" >> "$FAKE_NPX_CALLS"
: > "$FAKE_NPX_STARTED"
while [[ ! -e "$FAKE_NPX_RELEASE" ]]; do
\tsleep 0.02
done
""",
        encoding="utf-8",
    )
    executable.chmod(0o755)


def test_concurrent_e2e_launchers_cannot_clean_the_active_runtime(tmp_path: Path) -> None:
    sandbox_root = _copy_e2e_launchers(tmp_path, "repository-one")
    other_root = _copy_e2e_launchers(tmp_path, "repository-two")
    runtime_root = sandbox_root / "test-results" / "runtime-store"
    runtime_root.mkdir(parents=True)
    active_marker = runtime_root / "active-owner"
    active_marker.write_text("owned", encoding="utf-8")
    other_runtime_root = other_root / "test-results" / "runtime-store"
    other_runtime_root.mkdir(parents=True)
    other_marker = other_runtime_root / "other-owner"
    other_marker.write_text("preserved", encoding="utf-8")

    fake_bin = tmp_path / "bin"
    _fake_npx(fake_bin)
    started = tmp_path / "npx-started"
    release = tmp_path / "npx-release"
    calls = tmp_path / "npx-calls"
    environment = os.environ.copy()
    environment.update(
        {
            "WORTHWARD_PYTHON": sys.executable,
            "FAKE_NPX_CALLS": str(calls),
            "FAKE_NPX_RELEASE": str(release),
            "FAKE_NPX_STARTED": str(started),
            "PATH": f"{fake_bin}{os.pathsep}{environment['PATH']}",
            "WORTHWARD_E2E_LOCK_FILE_OVERRIDE": str(tmp_path / "host.lock"),
        }
    )

    first = subprocess.Popen(
        [str(sandbox_root / "scripts/test_e2e.sh")],
        cwd=sandbox_root,
        env=environment,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        _wait_for(started)

        second = subprocess.run(
            [str(other_root / "scripts/test_e2e.sh")],
            cwd=other_root,
            env=environment,
            capture_output=True,
            check=False,
            text=True,
            timeout=15,
        )
        direct_server = subprocess.run(
            [str(other_root / "scripts/run_e2e_app.sh")],
            cwd=other_root,
            env=environment,
            capture_output=True,
            check=False,
            text=True,
            timeout=15,
        )

        assert second.returncode == 73
        assert direct_server.returncode == 73
        assert "E2E suite is already running" in second.stderr
        assert "No E2E files were changed" in second.stderr
        assert active_marker.read_text(encoding="utf-8") == "owned"
        assert other_marker.read_text(encoding="utf-8") == "preserved"
        assert len(calls.read_text(encoding="utf-8").splitlines()) == 1
    finally:
        release.touch()
        stdout, stderr = first.communicate(timeout=15)
        assert first.returncode == 0, f"stdout={stdout}\nstderr={stderr}"

    assert not runtime_root.exists()

    third = subprocess.run(
        [str(other_root / "scripts/test_e2e.sh")],
        cwd=other_root,
        env=environment,
        capture_output=True,
        check=False,
        text=True,
        timeout=15,
    )
    assert third.returncode == 0
    assert len(calls.read_text(encoding="utf-8").splitlines()) == 2
    assert not other_runtime_root.exists()


@pytest.mark.parametrize("inherited_compute_root", [False, True])
def test_app_launcher_isolates_training_state_and_cleans_only_its_runtime(
    tmp_path: Path,
    inherited_compute_root: bool,
) -> None:
    sandbox_root = _copy_e2e_launchers(tmp_path, "repository")
    runtime_root = sandbox_root / "test-results/runtime-store"
    protected_root = tmp_path / "user-compute-jobs"
    protected_root.mkdir()
    protected_marker = protected_root / "preserved"
    protected_marker.write_bytes(b"existing user research must remain unchanged")
    observed = tmp_path / "observed.jsonl"
    logo = sandbox_root / "market_store/logos/TEST.svg"
    logo.parent.mkdir(parents=True)
    logo.write_text('<svg xmlns="http://www.w3.org/2000/svg"/>', encoding="utf-8")
    for command in (["git", "init", "-q"], ["git", "add", "market_store/logos/TEST.svg"]):
        subprocess.run(command, cwd=sandbox_root, check=True, capture_output=True, timeout=10)

    for module, function in (
        ("web/runtime.py", "run_network_self_check"),
        ("infrastructure/runtime_network.py", "bootstrap_runtime_network_for_yfinance"),
        ("infrastructure/broker_market_data.py", "prewarm_longbridge_quote_context"),
    ):
        target = sandbox_root / "app" / module
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            f'def {function}(*_args, **_settings):\n'
            f'    raise AssertionError("The E2E app must not call {function}.")\n',
            encoding="utf-8",
        )
    probe = '''import json, os
from pathlib import Path
names = ("WORTHWARD_MARKET_STORE_DIR", "WORTHWARD_SETTINGS_STORE_DIR", "WORTHWARD_COMPUTE_ROOT")
state = {name: os.environ.get(name) for name in names}
state["home"] = str(Path.home())
state["pin"] = os.environ.get("WORTHWARD_LIVE_TRADING_PIN")
state["unexpected"] = [key for key in (
    "ANTIGRAVITY_LIVE_TRADING_PIN", "ANTIGRAVITY_LIVE_TRADING_TOKEN", "WORTHWARD_LIVE_TRADING_TOKEN",
    "WORTHWARD_DATA_ROOT", "ANTIGRAVITY_HSBC_ACCOUNT_NUMBER", "LONGBRIDGE_ACCESS_TOKEN",
) if key in os.environ]
state["program"] = Path(__file__).name
state["remote_access"] = os.environ.get("WORTHWARD_REMOTE_MARKET_ACCESS")
state["port"] = os.environ.get("WORTHWARD_PORT")
state["host"] = os.environ.get("WORTHWARD_HOST")
state["cli_access"] = os.environ.get("WORTHWARD_LONGBRIDGE_CLI_ACCESS")
state["debug"] = os.environ.get("WORTHWARD_DEBUG")
if state["program"] == "main.py":
    from app.infrastructure.broker_market_data import prewarm_longbridge_quote_context
    from app.infrastructure.runtime_network import bootstrap_runtime_network_for_yfinance
    from app.web.runtime import run_network_self_check
    state["network_session"] = bootstrap_runtime_network_for_yfinance(None)
    state["prewarmed"], _message = prewarm_longbridge_quote_context()
    state["network_rows"] = run_network_self_check(smtp_settings=None, broker_settings=None)["rows"]
with Path(os.environ["E2E_TEST_OBSERVED"]).open("a") as stream:
    stream.write(json.dumps(state) + "\\n")
root = Path(os.environ["WORTHWARD_COMPUTE_ROOT"])
root.mkdir(parents=True, exist_ok=True)
(root / "isolated-training-record").write_text("test-owned")
'''
    (sandbox_root / "main.py").write_text(probe, encoding="utf-8")
    (sandbox_root / "scripts/seed_e2e_market_store.py").write_text(probe, encoding="utf-8")
    environment = {
        **os.environ,
        "WORTHWARD_PYTHON": sys.executable,
        "WORTHWARD_E2E_LOCK_FILE_OVERRIDE": str(tmp_path / "host.lock"),
        "E2E_TEST_OBSERVED": str(observed),
        "HOME": str(protected_root),
        "WORTHWARD_DATA_ROOT": str(protected_root),
        "WORTHWARD_LIVE_TRADING_PIN": "999999",
        "ANTIGRAVITY_LIVE_TRADING_PIN": "888888",
        "ANTIGRAVITY_LIVE_TRADING_TOKEN": "legacy-sentinel",
        "WORTHWARD_LIVE_TRADING_TOKEN": "current-sentinel",
        "ANTIGRAVITY_HSBC_ACCOUNT_NUMBER": "account-sentinel",
        "LONGBRIDGE_ACCESS_TOKEN": "broker-sentinel",
        "WORTHWARD_HOST": "0.0.0.0",
        "WORTHWARD_LONGBRIDGE_CLI_ACCESS": "enabled",
        "WORTHWARD_DEBUG": "true",
        "ANTIGRAVITY_DEBUG": "true",
    }
    for name in ("WORTHWARD_E2E_LOCK_TOKEN", "ANTIGRAVITY_E2E_LOCK_TOKEN", "WORTHWARD_COMPUTE_ROOT"):
        environment.pop(name, None)
    if inherited_compute_root:
        environment["WORTHWARD_COMPUTE_ROOT"] = str(protected_root)
    completed = subprocess.run(
        [str(sandbox_root / "scripts/run_e2e_app.sh")],
        cwd=sandbox_root,
        env=environment,
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )

    assert completed.returncode == 0, completed.stdout + completed.stderr
    records = [json.loads(line) for line in observed.read_text(encoding="utf-8").splitlines()]
    assert [record["program"] for record in records] == ["seed_e2e_market_store.py", "main.py"]
    assert records[1]["network_session"] is None
    assert records[1]["prewarmed"] is False
    network_rows = records[1]["network_rows"]
    assert [row["key"] for row in network_rows] == [
        "market", "sec", "longbridge", "logo", "google-hk", "smtp",
    ]
    assert all(row["state"] == "disabled" and not row["is_available"] for row in network_rows)
    for record in records:
        assert record["WORTHWARD_COMPUTE_ROOT"] == str(runtime_root / "compute-jobs")
        assert record["WORTHWARD_MARKET_STORE_DIR"] == str(runtime_root / "market_store")
        assert record["WORTHWARD_SETTINGS_STORE_DIR"] == str(runtime_root / "settings_store")
        assert record["pin"] == "123456"
        assert not record["unexpected"]
        assert record["home"] != str(protected_root)
        assert not Path(record["home"]).exists()
        assert record["remote_access"] == "disabled"
        assert record["port"] == "8699"
        assert record["host"] == "127.0.0.1"
        assert record["cli_access"] == "disabled"
        assert record["debug"] == "0"
    assert not runtime_root.exists()
    assert list(protected_root.iterdir()) == [protected_marker]
    assert protected_marker.read_bytes() == b"existing user research must remain unchanged"


@pytest.mark.parametrize("launcher", ["run_e2e_app.sh", "test_e2e.sh"])
@pytest.mark.parametrize("link_name", ["test-results", "test-results/runtime-store"])
def test_launchers_reject_linked_runtime_before_setup_or_cleanup(
    tmp_path: Path, launcher: str, link_name: str,
) -> None:
    root = _copy_e2e_launchers(tmp_path, "repository")
    outside = tmp_path / "protected"
    outside.mkdir()
    link = root / link_name
    link.parent.mkdir(exist_ok=True)
    link.symlink_to(outside, target_is_directory=True)
    marker = root / "test-results/runtime-store/marker"
    marker.parent.mkdir(exist_ok=True)
    marker.write_bytes(b"preserve")
    fake_bin = tmp_path / "bin"
    _fake_npx(fake_bin)
    release = tmp_path / "release"
    release.touch()
    started = tmp_path / "started"
    result = subprocess.run(
        [str(root / "scripts" / launcher)],
        cwd=root,
        env={
            **os.environ,
            "WORTHWARD_PYTHON": sys.executable,
            "WORTHWARD_E2E_LOCK_FILE_OVERRIDE": str(tmp_path / "host.lock"),
            "PATH": f"{fake_bin}{os.pathsep}{os.environ['PATH']}",
            "FAKE_NPX_STARTED": str(started),
            "FAKE_NPX_CALLS": str(tmp_path / "calls"),
            "FAKE_NPX_RELEASE": str(release),
        },
        capture_output=True, check=False, text=True, timeout=15,
    )
    assert result.returncode == 1
    assert "symbolic link in the E2E runtime path" in result.stderr
    assert not started.exists()
    assert link.is_symlink()
    assert marker.read_bytes() == b"preserve"


def test_suite_rechecks_results_path_before_cleanup(tmp_path: Path) -> None:
    root = _copy_e2e_launchers(tmp_path, "repository")
    outside = tmp_path / "protected"
    marker = outside / "runtime-store/marker"
    marker.parent.mkdir(parents=True)
    marker.write_bytes(b"preserve")
    fake_bin = tmp_path / "bin"
    _fake_npx(fake_bin)
    (fake_bin / "npx").write_text(
        '#!/bin/sh\nln -s "$FAKE_RESULTS_ROOT" test-results\n',
        encoding="utf-8",
    )
    result = subprocess.run(
        [str(root / "scripts/test_e2e.sh")],
        cwd=root,
        env={
            **os.environ,
            "WORTHWARD_PYTHON": sys.executable,
            "WORTHWARD_E2E_LOCK_FILE_OVERRIDE": str(tmp_path / "host.lock"),
            "PATH": f"{fake_bin}{os.pathsep}{os.environ['PATH']}",
            "FAKE_RESULTS_ROOT": str(outside),
        },
        capture_output=True, check=False, text=True, timeout=15,
    )
    assert result.returncode == 1
    assert "symbolic link in the E2E runtime path" in result.stderr
    assert (root / "test-results").is_symlink()
    assert marker.read_bytes() == b"preserve"


@pytest.mark.parametrize("link_name", ["test-results", "test-results/runtime-store/market_store/historical"])
def test_seeder_rejects_linked_store_before_writing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, link_name: str,
) -> None:
    root = tmp_path / "repository"
    script = root / "scripts/seed_e2e_market_store.py"
    script.parent.mkdir(parents=True)
    shutil.copy2(PROJECT_ROOT / "scripts" / script.name, script)
    outside = tmp_path / "protected"
    outside.mkdir()
    link = root / link_name
    link.parent.mkdir(parents=True, exist_ok=True)
    link.symlink_to(outside, target_is_directory=True)
    # Compute the expected destination only after the link exists, just as
    # the standalone seeder would on startup.
    monkeypatch.syspath_prepend(str(root))
    seed = run_path(str(script))["seed_market_store"]
    with pytest.raises(ValueError, match="Refusing to seed"):
        seed(root / "test-results/runtime-store/market_store")
    assert list(outside.iterdir()) == []


def test_default_lock_is_shared_across_repository_roots(
    tmp_path: Path,
    monkeypatch,
) -> None:
    monkeypatch.delenv("WORTHWARD_E2E_LOCK_FILE_OVERRIDE", raising=False)

    first_path = e2e_lock_path(tmp_path / "repository-one")
    second_path = e2e_lock_path(tmp_path / "repository-two")

    assert first_path == second_path
    assert first_path.name.endswith(f"port-{E2E_PORT}.lock")


def test_playwright_config_requires_the_exclusive_launcher() -> None:
    source = (PROJECT_ROOT / "playwright.config.mjs").read_text(encoding="utf-8")

    assert "requireE2ELock();" in source
    assert "reuseExistingServer: false" in source

    environment = os.environ.copy()
    for variable in (
        "WORTHWARD_E2E_LOCK_FILE",
        "WORTHWARD_E2E_LOCK_ROOT",
        "WORTHWARD_E2E_LOCK_TOKEN",
    ):
        environment.pop(variable, None)
    imported = subprocess.run(
        ["node", "-e", "import('./playwright.config.mjs')"],
        cwd=PROJECT_ROOT,
        env=environment,
        capture_output=True,
        check=False,
        text=True,
        timeout=5,
    )

    assert imported.returncode != 0
    assert "Playwright must run through ./scripts/test_e2e.sh" in imported.stderr
