"""IBKR Forex result currency and statement-boundary regressions.

Code version: v1.0.0
"""

import pytest

from app.services.investment.importing.artifacts import _aggregate_ibkr_csv_performance_snapshot
from app.services.investment.importing.records import (
    _extract_ibkr_forex_pnl_details,
    _extract_performance_summaries,
)


def _report_rows(amount, currency):
    return [
        ["Account Information", "Data", "Base Currency", currency],
        [
            "Realized & Unrealized Performance Summary", "Data", "Forex", "CAD",
            "0", "0", amount, "0", "0", amount, "0", "0", "0", "0", "0", amount, "",
        ],
    ]


def _aggregate(reports):
    evidence = []
    artifacts = []
    for index, (start, end, snapshot) in enumerate(reports):
        digest = str(index) * 64
        evidence.append({
            "performance_snapshot": snapshot,
            "performance_snapshot_source": "ibkr_csv_realized_summary",
            "performance_snapshot_authoritative": True,
            "performance_snapshot_as_of": end,
            "source_artifact_sha256": [digest],
            "evidence_id": str(index),
        })
        artifacts.append({
            "sha256": digest,
            "source_kind": "ibkr_realized_summary_csv",
            "statement_period_start": start,
            "statement_period_end": end,
        })
    return _aggregate_ibkr_csv_performance_snapshot(
        evidence, source_artifacts=artifacts, transactions=[], broker="ibkr", account="test",
    )


def test_forex_details_and_snapshot_preserve_statement_result_currency():
    rows = _report_rows("-3", "HKD")
    rows.extend([
        ["Forex P/L Details", "Header", *[""] * 8, "Realized P/L in HKD", "Code"],
        [
            "Forex P/L Details", "Data", "Forex", "USD", "Forex 1 CAD.USD",
            "2025-03-06, 17:10:00", "CAD", "-1", "3", "-6", "-3", "C",
        ],
    ])
    assert _extract_performance_summaries(rows, [])["CAD"]["currency"] == "HKD"
    assert _extract_ibkr_forex_pnl_details(rows, [])[0]["pnl_currency"] == "HKD"
    rows[0][-1] = "EUR"
    assert _extract_performance_summaries(rows, [])["CAD"]["currency"] == "EUR"
    assert _extract_ibkr_forex_pnl_details(rows, [])[0]["pnl_currency"] == "HKD"
    assert _extract_performance_summaries(_report_rows("-3", ""), [])["CAD"]["currency"] == ""


@pytest.mark.parametrize("invalid", ["", "invalid"])
def test_unusable_realized_total_survives_the_report_as_unknown(invalid):
    raw = _extract_performance_summaries(_report_rows(invalid, "USD"), [])
    assert raw["CAD"]["realized_total"] == ""
    snapshot, *_ = _aggregate([("2025-03-01", "2025-03-07", raw)])
    assert snapshot["CAD"]["realized_total"] == ""
    assert _extract_performance_summaries(_report_rows("0", "USD"), [])["CAD"]["realized_total"] == "0"


@pytest.mark.parametrize(
    ("next_currency", "expected_date", "expected_total"),
    [("CAD", "2025-03-07", "-3"), ("", "2025-03-07", "-3"), ("HKD", "2025-03-12", "-8")],
)
def test_reports_combine_only_in_the_same_result_currency(next_currency, expected_date, expected_total):
    first = _extract_performance_summaries(_report_rows("-3", "HKD"), [])
    second = _extract_performance_summaries(_report_rows("-5", next_currency), [])
    snapshot, date, *_ = _aggregate([
        ("2025-03-01", "2025-03-07", first),
        ("2025-03-08", "2025-03-12", second),
    ])
    assert date == expected_date
    assert snapshot["CAD"]["realized_total"] == expected_total
    assert snapshot["CAD"]["currency"] == "HKD"
