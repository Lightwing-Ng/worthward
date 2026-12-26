"""Verify local broker file selection without private records.

Code version: v0.1.0
"""

from unittest import SkipTest

import pytest

from tests.support.investment_import.private_broker_files import (
    futu_hk_statements,
    longbridge_files,
)


def test_private_replay_skips_only_when_unconfigured(monkeypatch, tmp_path):
    key = "WORTHWARD_TEST_LONGBRIDGE_SG_DIR"
    monkeypatch.delenv(key, raising=False)
    with pytest.raises(SkipTest, match=key):
        longbridge_files("SG")
    monkeypatch.setenv(key, "")
    with pytest.raises(ValueError, match="absolute directory"):
        longbridge_files("SG")
    monkeypatch.setenv(key, str(tmp_path))
    with pytest.raises(ValueError, match="exactly one"):
        longbridge_files("SG")


def test_longbridge_files_reject_ambiguous_and_mismatched_pairs(monkeypatch, tmp_path):
    monkeypatch.setenv("WORTHWARD_TEST_LONGBRIDGE_HK_DIR", str(tmp_path))
    fund = tmp_path / "H99999999 Fund Details.txt"
    orders = tmp_path / "H99999999 Historyorders.xlsx"
    fund.touch()
    orders.touch()
    assert longbridge_files("HK") == (fund, orders)
    (tmp_path / "H88888888 Historyorders.xlsx").touch()
    with pytest.raises(ValueError, match="exactly one"):
        longbridge_files("HK")
    orders.unlink()
    with pytest.raises(ValueError, match="matching"):
        longbridge_files("HK")


def test_futu_statements_require_same_account_across_months(monkeypatch, tmp_path):
    monkeypatch.setenv("WORTHWARD_TEST_FUTU_HK_DIR", str(tmp_path))
    february = tmp_path / "1111111111-2-202302-1.pdf"
    march = tmp_path / "1111111111-2-202303-2.pdf"
    march.touch()
    february.touch()
    assert futu_hk_statements() == (february, march)
    march.rename(tmp_path / "2222222222-2-202303-2.pdf")
    with pytest.raises(ValueError, match="one account"):
        futu_hk_statements()


def test_private_replay_rejects_linked_files(monkeypatch, tmp_path):
    directory = tmp_path / "exports"
    directory.mkdir()
    monkeypatch.setenv("WORTHWARD_TEST_LONGBRIDGE_SG_DIR", str(directory))
    other = tmp_path / "outside.txt"
    other.touch()
    (directory / "SG99999999 Fund Details.txt").symlink_to(other)
    (directory / "SG99999999 Historyorders.xlsx").touch()
    with pytest.raises(ValueError, match="symbolic links"):
        longbridge_files("SG")
