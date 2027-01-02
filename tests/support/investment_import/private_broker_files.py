"""Resolve explicitly selected, local-only broker regression files.

Code version: v0.2.0
"""

from __future__ import annotations

import os
import re
from contextlib import contextmanager
from multiprocessing import parent_process
from pathlib import Path
from threading import current_thread, local, main_thread
from unittest import SkipTest


_scope = local()


@contextmanager
def replay_scope(variable: str, directory: str | None):
    """Keep selectors in the test thread. Never export them to child processes."""
    previous = getattr(_scope, "current", None)
    _scope.current = (os.getpid(), variable, directory)
    try:
        yield
    finally:
        _scope.current = previous


def _directory(variable: str) -> Path:
    if current_thread() is not main_thread() or parent_process() is not None:
        raise RuntimeError("Resolve private broker files in the serial test process.")
    current = getattr(_scope, "current", None)
    if current is None:
        # Standalone resolver tests supply their own environment via monkeypatch.
        value = os.environ.get(variable)
    else:
        pid, key, value = current
        if pid != os.getpid() or key != variable or value is None:
            raise RuntimeError("Broker files requested outside the matching private replay.")
    if value is None:
        raise SkipTest(f"Private broker replay requires {variable}.")
    directory = Path(value)
    if not directory.is_absolute() or not directory.is_dir():
        raise ValueError(f"{variable} must name an existing absolute directory.")
    return directory


def _unique_file(directory: Path, pattern: str) -> Path:
    matches = list(directory.glob(pattern))
    if any(path.is_symlink() for path in matches):
        raise ValueError("Broker files must not be symbolic links.")
    if len(matches) != 1 or not matches[0].is_file():
        raise ValueError(f"Expected exactly one local broker file matching {pattern}.")
    return matches[0]


def futu_hk_statements() -> tuple[Path, Path]:
    directory = _directory("WORTHWARD_TEST_FUTU_HK_DIR")
    february = _unique_file(directory, "*-2-202302-*.pdf")
    march = _unique_file(directory, "*-2-202303-*.pdf")
    account = february.name.partition("-")[0]
    if not account.isdecimal() or march.name.partition("-")[0] != account:
        raise ValueError("Expected both Futu HK statements for one account.")
    return february, march


def longbridge_files(region: str) -> tuple[Path, Path]:
    prefix = {"HK": "H", "SG": "SG"}[region]
    directory = _directory(f"WORTHWARD_TEST_LONGBRIDGE_{region}_DIR")
    fund = _unique_file(directory, f"{prefix}* Fund Details.txt")
    orders = _unique_file(directory, f"{prefix}* Historyorders.xlsx")
    account = fund.name.removesuffix(" Fund Details.txt")
    if (
        not re.fullmatch(rf"{prefix}\d{{6,}}", account)
        or orders.name != f"{account} Historyorders.xlsx"
    ):
        raise ValueError(f"Expected a matching Longbridge {region} account pair.")
    return fund, orders
