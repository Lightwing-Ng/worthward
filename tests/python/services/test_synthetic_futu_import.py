"""Replay isolated Futu HK PDFs through the production statement importer.

Code version: v1.0.0
"""

from decimal import Decimal
from hashlib import sha256
from pathlib import Path

import pytest

from app.services.investment_import import build_investment_payload_from_futuhk_statement_pdfs
from tests.factories.futu_statement import futu_monthly_statements


@pytest.mark.integration
def test_futuhk_monthly_statement_replay(tmp_path: Path) -> None:
    account = "0000000001"
    paths = futu_monthly_statements(tmp_path, account)
    statements = [(path.read_bytes(), path.name) for path in paths]
    periods = ["2023-02", "2023-03"]
    for statement, period in zip(statements, periods, strict=True):
        single = build_investment_payload_from_futuhk_statement_pdfs([statement])
        assert single["account"] == account
        assert single["generator"]["statement_period"] == period
        assert single["generator"]["source_sha256"] == sha256(statement[0]).hexdigest()
        assert single["summary"]["warnings"] == []

    payload = build_investment_payload_from_futuhk_statement_pdfs(statements)
    assert payload["broker"] == "futuhk"
    assert payload["account"] == account
    assert payload["summary"]["statement_count"] == 2
    assert payload["summary"]["statement_periods"] == periods
    rows = payload["transactions"]
    assert [(row["type"], row.get("ticker"), Decimal(row["net_amount_raw"])) for row in rows] == [
        ("deposit", None, Decimal("1000.00")),
        ("buy", "MSFT", Decimal("-401.00")),
        ("buy", "SPLG", Decimal("-121.00")),
        ("buy", "TSM", Decimal("-91.00")),
        ("dividend", "MSFT", Decimal("1.50")),
        ("sell", "MSFT", Decimal("419.00")),
        ("sell", "SPLG", Decimal("134.00")),
    ]
    assert rows[0]["description"] == "TRANSFER FROM HK STOCKS ACCOUNT"
    assert rows[0]["internal_transfer_external_flow_excluded"] is True
    for row in rows:
        assert row["currency"] == "USD"
        assert row["source"]["source_filename"] == paths[periods.index(row["date"][:7])].name
        if row["type"] in {"buy", "sell"}:
            assert Decimal(row["commission_raw"]) == Decimal("-1.00")
