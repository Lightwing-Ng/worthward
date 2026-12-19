"""Recognize historical test-file copies without changing the working tree.

Code version: v1.0.0
"""

from __future__ import annotations

from pathlib import Path
import re
import subprocess


def _version(source: bytes) -> tuple[int, ...] | None:
    match = re.search(rb"Code version: v(\d+(?:\.\d+){2,})\b", source[:1024])
    return tuple(map(int, match[1].split(b"."))) if match else None


def is_archived_test_copy(path: Path, root: Path) -> bool:
    """Match only untracked, older snapshots of the same tracked test module."""
    match = re.fullmatch(r"(test_.+) [0-9]+\.py", path.name)
    if not match:
        return False
    primary = path.with_name(match[1] + ".py")
    if any(item.is_symlink() or not item.is_file() for item in (path, primary)):
        return False

    def git(*args: str) -> bytes:
        return subprocess.check_output(
            ["git", "--literal-pathspecs", *args],
            cwd=root, stderr=subprocess.DEVNULL, timeout=5,
        )

    try:
        source = path.read_bytes()
        older = _version(source)
        current = _version(primary.read_bytes())
        if not older or not current or older >= current:
            return False
        name = primary.relative_to(root).as_posix()
        copy = path.relative_to(root).as_posix()
        tracked = git("ls-files", "-z", "--", name, copy)
        if tracked != name.encode() + b"\0":
            return False
        # Compare the raw blob, with no clean filters or writes to the object store.
        blob = git("hash-object", "--no-filters", "--", copy).strip()
        history = git("rev-list", "--objects", "--all", "--", name)
        return blob + b" " + name.encode() in history.splitlines()
    except (OSError, subprocess.SubprocessError, ValueError):
        # Missing or inconclusive Git evidence must never hide a test.
        return False
