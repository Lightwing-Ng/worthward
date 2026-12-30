"""Check the Python runtime floor and the single test minor. Code version: v1.0.0."""

from __future__ import annotations

from pathlib import Path
import shlex
import site
import subprocess
import sys
import tomllib

import pytest

from app.core.runtime import MINIMUM_PYTHON_VERSION
from scripts import lstm_runtime, price_field_runtime, quality_plan
from scripts.ui_test_environment import isolate_test_environment


ROOT = Path(__file__).resolve().parents[3]


def test_ci_and_ruff_target_the_runtime_floor():
    assert MINIMUM_PYTHON_VERSION == sys.version_info[:2] == (3, 14)
    workflow = (ROOT / ".github/workflows/quality.yml").read_text()
    versions = [line.strip() for line in workflow.splitlines() if "python-version:" in line]
    assert versions == ["python-version: '3.14'"] * 2  # macOS and Linux
    assert "matrix.python-version" not in workflow
    assert tomllib.loads((ROOT / "ruff.toml").read_text())["target-version"] == "py314"


@pytest.mark.parametrize("minor", [13, 15])
def test_direct_checks_reject_other_python_minors(monkeypatch, capsys, minor):
    monkeypatch.setattr(sys, "version_info", (3, minor, 0))
    with pytest.raises(SystemExit) as error:
        quality_plan.parse_plan(["--root", str(ROOT), "--group", "python", "--list"])
    assert error.value.code == 2
    assert "require Python 3.14" in capsys.readouterr().err


@pytest.mark.parametrize("enabled", [True, False])
def test_isolation_keeps_only_active_user_packages(tmp_path, monkeypatch, enabled):
    base = str(tmp_path / "packages")
    packages = str(tmp_path / "packages/lib/python/site-packages")
    monkeypatch.setattr(site, "ENABLE_USER_SITE", enabled)
    monkeypatch.setattr(site, "USER_BASE", base)
    monkeypatch.setattr(site, "USER_SITE", packages)
    monkeypatch.syspath_prepend(packages)
    environment = {}
    isolate_test_environment(environment, tmp_path / "isolated")
    assert environment["HOME"] == str(tmp_path / "isolated")
    assert environment.get("PYTHONUSERBASE") == (base if enabled else None)


def _probe(path: Path, minor: int) -> Path:
    """Simulate a version only inside a probe running on the current Python."""
    path.write_text(
        "#!/bin/sh\n"
        '[ "$1" != -B ] || shift\n'
        '[ "$1" = -c ] || exit 2\n'
        'code="$2"\nshift 2\n'
        f'exec {shlex.quote(sys.executable)} -c "import sys; sys.version_info = (3, {minor}, 0)\n'
        '$code" "$@"\n'
    )
    path.chmod(0o700)
    return path


def _resolve(directory: Path, *args: str, **overrides: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["/bin/bash", "-c", 'source scripts/resolve_python.sh; resolve_python_bin "$@"', "bash", *args],
        cwd=ROOT, env={"PATH": str(directory), **overrides}, text=True, capture_output=True,
    )


def test_path_discovery_distinguishes_runtime_from_test_interpreters(tmp_path):
    newer = _probe(tmp_path / "python3", 15)
    _probe(tmp_path / "python", 13)
    target = tmp_path / "python3.14"
    target.symlink_to(sys.executable)
    assert _resolve(tmp_path).stdout.strip() == str(target)
    assert _resolve(tmp_path, "runtime").stdout.strip() == str(newer)


@pytest.mark.parametrize("key", ["WORTHWARD_PYTHON", "ANTIGRAVITY_PYTHON"])
@pytest.mark.parametrize("mode", ["runtime", "test"])
def test_incompatible_override_cannot_fall_back_to_path(tmp_path, key, mode):
    (tmp_path / "python3").symlink_to(sys.executable)
    incompatible = _probe(tmp_path / "configured python", 13)
    result = _resolve(tmp_path, mode, **{key: str(incompatible)})
    assert result.returncode == 1
    assert not result.stdout
    assert "Python 3.14" in result.stderr


@pytest.mark.parametrize("backend", ["CPU", "Auto"])
def test_lstm_local_training_requires_a_supported_host(monkeypatch, backend):
    monkeypatch.setattr(sys, "version_info", (3, 13, 0))
    with pytest.raises(RuntimeError, match=r"requires Python 3\.14"):
        lstm_runtime.select_training_python(backend, ROOT)


@pytest.mark.parametrize("select", [
    lstm_runtime.select_training_python, price_field_runtime.select_price_field_python,
])
def test_training_probes_reject_an_old_interpreter_before_loading_torch(tmp_path, monkeypatch, select):
    monkeypatch.setenv("WORTHWARD_TRAINING_PYTHON", str(_probe(tmp_path / "python", 13)))
    run = subprocess.run
    errors = []

    def check_probe(*args, **kwargs):
        result = run(*args, **kwargs)
        errors.append(result.stderr)
        return result

    monkeypatch.setattr(subprocess, "run", check_probe)
    with pytest.raises(RuntimeError, match=r"Python 3\.14"):
        select("GPU", ROOT)
    assert len(errors) == 1
    assert "Worthward requires Python 3.14 or newer" in errors[0]
