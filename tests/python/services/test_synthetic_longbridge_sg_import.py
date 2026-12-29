"""Replay paired SG exports without broker files or local account settings.

Code version: v1.0.0
"""

from collections import Counter
from decimal import Decimal
from hashlib import sha256
from pathlib import Path

import pytest
from openpyxl import load_workbook

from app.core.object_sqlite import write_structured_object
from app.services.investment.importing import basics
from app.services.investment_import import (
    LONGBRIDGE_SG_IMPORTER_VERSION,
    _parse_longbridge_sg_fund_details_entries,
    _replay_holdings,
    build_investment_payload_from_longbridge_sg_files,
)
from tests.factories.longbridge_sg import ACCOUNT, write_sg_exports


pytestmark = pytest.mark.integration
REALIZED = {"TQQQ": "14.00", "NVDA": "-10.00"}


@pytest.fixture
def sg_replay(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    evidence = tmp_path / "calibrations.sqlite3"
    write_structured_object(evidence, {
        "longbridge_sg_performance_calibrations": {ACCOUNT: REALIZED, "SG88880002": {"NVDA": "3.00"}},
    })
    monkeypatch.setattr(basics, "PRIVATE_INVESTMENT_EVIDENCE_PATH", evidence)
    fund, orders = write_sg_exports(tmp_path)
    payload = build_investment_payload_from_longbridge_sg_files(
        fund_details_text=fund.read_text(encoding="utf-8"),
        history_orders_xlsx_bytes=orders.read_bytes(),
        fund_details_filename=fund.name,
        history_orders_filename=orders.name,
    )
    return payload, fund, orders


def test_sg_files_reconcile_fills_distributions_and_flat_positions(sg_replay):
    payload, fund, orders = sg_replay
    assert payload["account"] == ACCOUNT
    assert payload["broker"] == "longbridge_sg"
    assert {a["bundle_role"]: a["sha256"] for a in payload["source_artifacts"]} == {
        "fund_details": sha256(fund.read_bytes()).hexdigest(),
        "history_orders": sha256(orders.read_bytes()).hexdigest(),
    }
    assert len(_parse_longbridge_sg_fund_details_entries(fund.read_text(encoding="utf-8"))) == 56
    generator = payload["generator"]
    assert generator["version"] == LONGBRIDGE_SG_IMPORTER_VERSION
    assert generator["fund_details_entry_count"] == generator["accounted_fund_details_entry_count"] == 56
    assert generator["unaccounted_fund_details_entry_count"] == 0
    assert generator["matched_cash_flow_row_count"] == 32
    assert generator["booking_date_applied_order_count"] == 16

    # Read the original order statuses independently of the importer's filtering.
    workbook = load_workbook(orders, read_only=True, data_only=True)
    try:
        rows = workbook["Orders"].values
        headers = next(rows)
        order_id = headers.index("Order No.")
        status = headers.index("Order Status")
        statuses = {row[order_id]: row[status] for row in rows}
    finally:
        workbook.close()
    assert Counter(statuses.values()) == {"Filled": 16, "Expired": 1}
    transactions = payload["transactions"]
    assert len(transactions) == 40
    trades = [row for row in transactions if row["type"] in {"buy", "sell"}]
    assert len(trades) == 16
    assert all(row["source"]["file_kind"] == "longbridge_sg_history_orders_xlsx" for row in trades)
    by_id = {row["source"]["order_id"]: row for row in trades}
    assert set(by_id) == {key for key, status in statuses.items() if status == "Filled"}
    assert Counter((row["ticker"], row["type"]) for row in trades) == {
        ("TQQQ", "buy"): 4, ("TQQQ", "sell"): 4, ("NVDA", "buy"): 4, ("NVDA", "sell"): 4,
    }
    assert not any(_replay_holdings(transactions).values())

    # New York's 20:00 convention crosses UTC midnight in winter and summer.
    for day, booked, filled in (
        ("2025-01-13", "2025-01-14 01:00:00", "2025-01-13 14:32:00"),
        ("2025-06-09", "2025-06-10 00:00:00", "2025-06-09 13:32:00"),
    ):
        order = by_id[f"SG-TQQQ-{day}"]
        assert order["date"] == order["source"]["fund_details_booking_date"] == day
        assert order["datetime"] == booked
        assert order["source"]["history_order_datetime"] == filled

    rewards = [row for row in transactions if row["type"] == "kol_reward"]
    assert len(rewards) == 3
    assert all("KOL Rewards" in row["description"] for row in rewards)
    dividends = Counter(row["ticker"] for row in transactions if row["type"] == "dividend")
    assert dividends == {"NVDA": 2, "TQQQ": 2}
    excluded = [row for row in transactions if row["source"].get("excluded_from_broker_pnl")]
    assert len(excluded) == 4
    assert all(row["type"] == "foreign_tax_withholding" for row in excluded)
    summary = payload["summary"]
    assert summary["performance_snapshot_authoritative"] is True
    assert summary["performance_snapshot_source"] == "user_confirmed_broker_performance_calibration"
    performance = payload["performance_snapshot"]
    assert {key: value["realized_total"] for key, value in performance.items()} == REALIZED
    assert summary["cash_reconciliation_matched"] is True
    assert set(summary["cash_reconciliation"]) == {"HKD", "SGD", "USD"}
    assert all(Decimal(item["difference"]) == 0 for item in summary["cash_reconciliation"].values())


def test_sg_conversions_keep_both_legs_on_the_booking_date(sg_replay):
    payload, _, _ = sg_replay
    rows = [row for row in payload["transactions"] if row["type"] == "forex_trade_component"]
    assert len(rows) == 4
    assert {row["date"] for row in rows} == {"2025-01-06"}
    assert {(row["currency"], row["gross_amount_raw"], row["datetime"]) for row in rows} == {
        ("HKD", "-800.00", "2025-01-06 12:00:00"),
        ("USD", "100.00", "2025-01-07 01:00:00"),
        ("SGD", "-500.00", "2025-01-06 12:00:00"),
        ("USD", "370.00", "2025-01-07 01:00:00"),
    }
