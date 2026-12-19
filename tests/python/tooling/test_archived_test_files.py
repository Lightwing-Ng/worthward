"""Regression checks for historical test discovery. Code version: v1.0.0."""

from pathlib import Path
import subprocess

import pytest

from tests.support.archived_test_files import is_archived_test_copy


def _git(root: Path, *args: str) -> None:
    subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)


@pytest.fixture
def test_files(tmp_path):
    _git(tmp_path, "init", "-q")
    primary = tmp_path / "test_example.py"
    backup = tmp_path / "test_example 2.py"
    original = b'"""Code version: v1.0.0"""\n\ndef test_example():\n    assert True\n'
    primary.write_bytes(original)
    _git(tmp_path, "add", primary.name)
    _git(tmp_path, "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
         "-c", "commit.gpgsign=false", "commit", "-qm", "Fixture baseline")
    primary.write_bytes(original.replace(b"v1.0.0", b"v1.0.1"))
    backup.write_bytes(original)
    return primary, backup


def test_only_verified_older_copy_is_recognized(tmp_path, test_files):
    primary, backup = test_files
    assert is_archived_test_copy(backup, tmp_path)
    assert not is_archived_test_copy(primary, tmp_path)
    assert not is_archived_test_copy(backup, tmp_path.parent)
    primary.write_bytes(backup.read_bytes())
    assert not is_archived_test_copy(backup, tmp_path)


def test_unique_changes_and_missing_primary_are_collected(tmp_path, test_files):
    primary, backup = test_files
    original = backup.read_bytes()
    backup.write_bytes(original + b"\ndef test_custom():\n    assert False\n")
    assert not is_archived_test_copy(backup, tmp_path)
    backup.write_bytes(original)
    primary.unlink()
    assert not is_archived_test_copy(backup, tmp_path)


def test_even_a_historical_copy_is_collected_if_tracked(tmp_path, test_files):
    _, backup = test_files
    _git(tmp_path, "add", backup.name)
    assert not is_archived_test_copy(backup, tmp_path)
