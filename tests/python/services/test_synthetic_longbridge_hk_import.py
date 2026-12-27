"""Exercise Longbridge HK paired-file replay without a personal ledger.

Code version: v1.0.0
"""

from decimal import Decimal
from hashlib import sha256
from pathlib import Path

import pytest

from app.core.object_sqlite import write_structured_object
from app.services.investment.importing import basics
from app.services.investment_import import (
    build_investment_payload_from_longbridge_hk_files,
    merge_investment_payloads,
)
from tests.factories.longbridge_hk import ACCOUNT, write_hk_exports


pytestmark = pytest.mark.integration
REALIZED = {"AAPL": "1.23", "NVDA": "-4.56", "TQQQ": "7.89"}


def _import_pair(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, *, extra_pairs: int = 0):
    evidence = tmp_path / "synthetic.sqlite3"
    write_structured_object(evidence, {
        "longbridge_hk_performance_calibrations": {
            ACCOUNT: REALIZED,
            "H00000002": {"AAPL": "500", "MSFT": "100"},
        },
        "longbridge_sg_performance_calibrations": {ACCOUNT: {"AAPL": "-999"}},
    })
    monkeypatch.setattr(basics, "PRIVATE_INVESTMENT_EVIDENCE_PATH", evidence)

    fund, history = write_hk_exports(tmp_path, extra_pairs=extra_pairs)
    payload = build_investment_payload_from_longbridge_hk_files(
        fund_details_text=fund.read_text(encoding="utf-8"),
        fund_details_bytes=fund.read_bytes(),
        history_orders_xlsx_bytes=history.read_bytes(),
        fund_details_filename=fund.name,
        history_orders_filename=history.name,
    )
    assert payload["account"] == ACCOUNT
    assert payload["broker"] == "longbridge_hk"
    assert {file["bundle_role"]: file["sha256"] for file in payload["source_artifacts"]} == {
        "fund_details": sha256(fund.read_bytes()).hexdigest(),
        "history_orders": sha256(history.read_bytes()).hexdigest(),
    }
    return payload


def test_hk_explicit_calibrations_survive_merge(tmp_path, monkeypatch):
    payload = _import_pair(tmp_path, monkeypatch)
    snapshot = payload["performance_snapshot"]
    assert {ticker: value["realized_total"] for ticker, value in snapshot.items()} == REALIZED
    assert all(value["realized_total_includes_nonperformance"] is True for value in snapshot.values())
    assert payload["summary"]["performance_snapshot_authoritative"] is True
    assert payload["summary"]["performance_snapshot_source"] == "user_confirmed_broker_performance_calibration"
    merged = merge_investment_payloads({}, payload)
    assert merged["performance_snapshot"] == snapshot
    assert merged["summary"]["performance_snapshot_authoritative"] is True


def test_hk_fund_entries_and_source_rounding(tmp_path, monkeypatch):
    payload = _import_pair(tmp_path, monkeypatch)
    counts = payload["generator"]
    assert counts["fund_details_entry_count"] == counts["accounted_fund_details_entry_count"] == 12
    assert counts["unaccounted_fund_details_entry_count"] == 0
    reconciliation = payload["summary"]["cash_reconciliation"]
    assert {ccy: Decimal(row["difference"]) for ccy, row in reconciliation.items()} == {
        "HKD": Decimal("0.00"), "USD": Decimal("0.03"),
    }
    assert payload["summary"]["cash_reconciliation_matched"] is True
    rows = payload["transactions"]
    assert len(rows) == 10
    assert not any("reconciliation" in row["source"]["file_kind"] for row in rows)
    assert {row["type"]: Decimal(row["net_amount_raw"]) for row in rows if row.get("ticker") == "AAPL"} == {
        "buy": Decimal("-100.04"), "sell": Decimal("101.27"),
    }


def test_hk_contract_booking_dates_with_sparse_order_history(tmp_path, monkeypatch):
    payload = _import_pair(tmp_path, monkeypatch, extra_pairs=1500)
    contracts = [
        row for row in payload["transactions"]
        if row["source"]["file_kind"] == "longbridge_fund_details_contract"
    ]
    assert payload["generator"]["replayed_holdings"] == {}
    assert payload["generator"]["unaccounted_fund_details_entry_count"] == 0
    assert len(contracts) == payload["generator"]["fund_details_contract_count"] == 3006
    assert {row["source"]["row_number"]: row["date"] for row in contracts} == {
        3: "2025-01-08", 5: "2025-01-10", 7: "2025-01-13", 8: "2025-01-14",
        9: "2025-01-15", 10: "2025-01-16",
        **dict.fromkeys(range(11, 1511), "2025-01-21"),
        **dict.fromkeys(range(1511, 3011), "2025-01-22"),
    }
    matched = [row["source"] for row in contracts if row["source"].get("history_order_matched")]
    assert payload["generator"]["history_order_enriched_contract_count"] == len(matched) == 2
    assert {row["row_number"]: (row["history_order_id"], row["history_order_datetime"]) for row in matched} == {
        3: ("HK-BUY", "2025-01-07 15:01:00"),
        5: ("HK-SELL", "2025-01-08 15:02:00"),
    }
