"""Exercise project-local Node.js selection with isolated executables.

Code version: v1.0.0
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess

import pytest

from scripts import quality_checks


ROOT = Path(__file__).resolve().parents[3]


def _fake_node(directory: Path, version: str) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    executable = directory / "node"
    executable.write_text(
        "#!/bin/sh\n"
        f"if [ \"$1\" = --version ]; then echo '{version}'; exit 0; fi\n"
        'printf "%s\\n" "$0" "$@" > "$NODE_RECORD"\n',
        encoding="utf-8",
    )
    executable.chmod(0o755)


@pytest.fixture
def toolchain(tmp_path: Path, monkeypatch):
    project = tmp_path / "repository"
    (project / "scripts").mkdir(parents=True)
    for relative in (".node-version", "scripts/node_toolchain.sh"):
        shutil.copy2(ROOT / relative, project / relative)
    prefix = tmp_path / "Homebrew prefix"
    brew_bin = prefix / "opt/node@24/bin"
    _fake_node(brew_bin, "v24.21.0")
    first = tmp_path / "first"
    first.mkdir()
    monkeypatch.setenv("PATH", os.pathsep.join((str(first), "/bin", "/usr/bin")))
    monkeypatch.setenv("HOMEBREW_PREFIX", str(prefix))
    monkeypatch.setenv("NODE_RECORD", str(tmp_path / "calls"))
    return project, first, brew_bin


def test_ci_and_package_engines_match_the_checked_in_version():
    version = (ROOT / ".node-version").read_text().strip()
    package = json.loads((ROOT / "package.json").read_text())
    lock = json.loads((ROOT / "package-lock.json").read_text())
    assert version == "24.21.0"
    assert package["engines"]["node"] == f">={version} <25"
    assert lock["packages"][""]["engines"] == package["engines"]
    assert lock["version"] == lock["packages"][""]["version"] == package["version"]
    assert "node-version-file: .node-version" in (ROOT / ".github/workflows/quality.yml").read_text()


@pytest.mark.parametrize("version", ["v24.21.0", "v24.21.1", "v24.22.0"])
def test_compatible_node_preserves_path_and_command_shims(toolchain, version):
    project, first, _ = toolchain
    _fake_node(first, version)
    result = subprocess.run(
        ["bash", "scripts/node_toolchain.sh"], cwd=project, capture_output=True, text=True, check=True,
    )
    assert result.stdout.rstrip("\n") == os.environ["PATH"]


@pytest.mark.parametrize("version", ["v22.23.1", "v24.20.99", "v24.21.0-rc.1", "v25.0.0", "invalid"])
def test_unsupported_node_uses_versioned_homebrew_for_child_only(toolchain, version):
    project, first, brew_bin = toolchain
    _fake_node(first, version)
    subprocess.run(
        ["bash", "scripts/node_toolchain.sh", "node", "argument with spaces"], cwd=project, check=True,
    )
    assert Path(os.environ["NODE_RECORD"]).read_text().splitlines() == [
        str(brew_bin / "node"), "argument with spaces",
    ]
    assert shutil.which("node") == str(first / "node")


def test_scoped_js_checks_use_the_selected_path_without_installing_anything(toolchain):
    project, first, brew_bin = toolchain
    _fake_node(first, "v22.23.1")
    test_file = "tests/js/test_probe.mjs"
    (project / test_file).parent.mkdir(parents=True)
    (project / test_file).touch()
    assert quality_checks.main(["--root", str(project), "--js-test", test_file]) == 0
    assert Path(os.environ["NODE_RECORD"]).read_text().splitlines() == [
        str(brew_bin / "node"), "--test", test_file,
    ]
    assert shutil.which("node") == str(first / "node")


def test_unavailable_toolchain_fails_before_running_commands(toolchain):
    project, first, _ = toolchain
    _fake_node(first, "v22.23.1")
    # Keep the test independent of real Homebrew installations on macOS.
    (project / ".node-version").write_text("99.0.0\n")
    result = subprocess.run(
        ["bash", "scripts/node_toolchain.sh", "node", "--test"], cwd=project, capture_output=True, text=True,
    )
    assert result.returncode == 1
    assert "99.0.0" in result.stderr
    assert not Path(os.environ["NODE_RECORD"]).exists()
