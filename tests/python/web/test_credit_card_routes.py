"""Verify the credit-card HTTP boundary with independent temporary ledgers.

Code version: v1.1.2
- Added: Verify card imports preserve a matching debit in the investment SQLite ledger.
- Added: Expanded sales and native-currency pending evidence round trips safely.
- Added: Card commits cannot wait for remote FX and retain dated cache semantics.
- Fixed: Legacy mode rejection directs users to the unified account-page field.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

from flask import Flask
import pandas as pd
import pytest

from app import create_app
from app.infrastructure import investment_sqlite
from app.web import runtime
from app.web.request_security import INVESTMENT_CSRF_HEADER, INVESTMENT_CSRF_SESSION_KEY
from app.web.runtime_domains.investment import credit_cards
from tests.factories.hsbc_credit_card import (
    hsbc_credit_card_expanded_text,
    hsbc_credit_card_text,
)


@pytest.fixture(autouse=True)
def preserve_live_investment_ledgers():
    settings_dir = Path(__file__).resolve().parents[3] / "settings_store"

    def fingerprints():
        return {
            path.name: hashlib.sha256(path.read_bytes()).digest()
            if path.exists()
            else None
            for path in (
                settings_dir / "investment.sqlite3",
                settings_dir / "investment.parquet",
            )
        }

    before = fingerprints()
    yield
    assert fingerprints() == before


@pytest.fixture
def card_client(tmp_path):
    app = Flask(__name__)
    app.config.update(TESTING=True, SECRET_KEY="isolated-card-route-test")
    ledger = tmp_path / "cards" / "credit_cards.json"
    context = credit_cards.build_credit_card_context({"CREDIT_CARD_STORE_PATH": ledger})
    app.post("/api/credit-cards/hsbc/preview")(context["credit_card_preview"])
    app.post("/api/credit-cards/hsbc/import")(context["credit_card_import"])
    app.get("/api/credit-cards/hsbc")(context["credit_card_read"])
    client = app.test_client()
    token = "card-test-session-" + "x" * 32
    with client.session_transaction() as session:
        session[INVESTMENT_CSRF_SESSION_KEY] = token
    headers = {"Origin": "http://localhost", "X-CSRF-Token": token}
    return client, headers, ledger


def test_credit_card_preview_is_read_only_and_classifies_without_exposing_source(
    card_client,
):
    client, headers, ledger = card_client
    text = hsbc_credit_card_text()
    response = client.post(
        "/api/credit-cards/hsbc/preview", json={"text": text}, headers=headers
    )
    assert response.status_code == 200
    result = response.get_json()
    assert result["success"] and result["ready"] and not result["committed"]
    assert result["source_sha256"] == hashlib.sha256(text.encode()).hexdigest()
    assert len(result["transactions"]) == 11
    assert result["summary"]["posted_purchase_total"] == "4218.50"
    assert result["summary"]["repayment_total"] == "4730.00"
    assert result["summary"]["rewardcash_total"] == "40.00"
    assert result["summary"]["pending_total"] == "2450.00"
    assert result["snapshot"]["current_amount_due"] == "0.00"
    assert "4111-1111-1111-1111" not in response.text
    assert "SAMPLE CARDHOLDER" not in response.text
    assert '"source"' not in response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert not ledger.parent.exists()


def test_credit_card_import_round_trip_and_repeat_keep_investment_separate(card_client):
    client, headers, ledger = card_client
    text = hsbc_credit_card_text()
    request = {"text": text, "source_sha256": hashlib.sha256(text.encode()).hexdigest()}
    first = client.post("/api/credit-cards/hsbc/import", json=request, headers=headers)
    assert first.status_code == 200
    assert first.get_json()["committed"]
    rewards = first.get_json()["credit_card_rewards"]
    assert rewards["status"] == "complete"
    assert sorted(row["amount"] for row in rewards["transactions"]) == ["15.00", "25.00"]
    assert all(set(row) == {"id", "date", "amount", "currency"} for row in rewards["transactions"])
    before = ledger.read_bytes()
    replay = client.post("/api/credit-cards/hsbc/import", json=request, headers=headers)
    assert replay.status_code == 200
    assert replay.get_json()["summary"]["added_count"] == 0
    assert replay.get_json()["summary"]["promoted_count"] == 0
    assert ledger.read_bytes() == before
    saved = client.get("/api/credit-cards/hsbc")
    assert saved.status_code == 200
    assert len(saved.get_json()["transactions"]) == 11
    assert "4111111111111111" not in saved.text
    assert "SAMPLE CARDHOLDER" not in saved.text
    assert "source_text" not in saved.text
    assert not (ledger.parent / "investment.parquet").exists()


def test_card_repayment_import_preserves_existing_sqlite_funding_debit(
    tmp_path, monkeypatch
):
    card_path = tmp_path / "credit_cards.sqlite3"
    investment_path = tmp_path / "investment.sqlite3"
    cache_path = tmp_path / "investment_cache" / "transactions_payload.json"
    monkeypatch.setattr(runtime, "INVESTMENT_STORE_PATH", investment_path)
    monkeypatch.setattr(runtime, "INVESTMENT_TRANSACTIONS_CACHE_PATH", cache_path)
    monkeypatch.setattr(credit_cards, "CREDIT_CARD_STORE_PATH", card_path)
    bank_record = {
        "broker": "hsbc",
        "account": "SAMPLE HKD SAVINGS",
        "date": "2026-10-20",
        "type": "withdrawal",
        "currency": "HKD",
        "net_amount_raw": "-640.25",
        "description": "SAMPLE CREDIT CARD PAYMENT 1111",
        "source": "hsbc_multi_currency_cash_account_text",
    }
    bank_payload = {"transactions": [bank_record]}
    investment_sqlite.save_payload(investment_path, bank_payload)
    bank_bytes = investment_path.read_bytes()

    client = create_app().test_client()
    session_token = client.get("/api/investment/session-token").get_json()
    headers = {
        "Origin": "http://localhost",
        INVESTMENT_CSRF_HEADER: session_token["investment_csrf_token"],
    }
    text = hsbc_credit_card_text(
        transactions=(
            "20 Oct 2026\nCard ending in 1111\nPAYMENT - THANK YOU\n640.25 HKD"
        )
    )
    preview = client.post(
        "/api/credit-cards/hsbc/preview", json={"text": text}, headers=headers
    )
    assert preview.status_code == 200
    preview_result = preview.get_json()
    assert preview_result["ready"] is True
    assert not card_path.exists()
    assert investment_path.read_bytes() == bank_bytes
    committed = client.post(
        "/api/credit-cards/hsbc/import",
        json={"text": text, "source_sha256": preview_result["source_sha256"]},
        headers=headers,
    )
    assert committed.status_code == 200
    result = committed.get_json()
    assert result["committed"] is True
    assert result["credit_card_rewards"]["status"] == "complete"
    assert result["credit_card_rewards"]["transactions"] == []
    saved = client.get("/api/credit-cards/hsbc")
    assert saved.status_code == 200
    (repayment,) = saved.get_json()["transactions"]
    assert (repayment["kind"], repayment["status"]) == ("repayment", "posted")
    assert repayment["transaction_date"] == bank_record["date"]
    assert repayment["currency"] == bank_record["currency"]
    assert repayment["liability_delta"] == bank_record["net_amount_raw"]
    assert card_path.exists()
    assert investment_path.read_bytes() == bank_bytes
    assert investment_sqlite.load_payload(investment_path) == bank_payload
    assert not cache_path.exists()


def test_expanded_sales_and_pending_cny_preview_import_and_readback(card_client):
    client, headers, ledger = card_client
    text = hsbc_credit_card_expanded_text()
    payload = {"text": text, "source_sha256": hashlib.sha256(text.encode()).hexdigest()}
    preview = client.post(
        "/api/credit-cards/hsbc/preview", json=payload, headers=headers
    )
    assert preview.status_code == 200, preview.get_json()
    result = preview.get_json()
    assert result["ready"] and not result["committed"]
    assert not ledger.parent.exists()
    assert result["summary"]["posted_purchase_total"] == "57.74"
    assert result["summary"]["pending_total"] is None
    assert result["summary"]["pending_totals_by_currency"] == {"CNY": "36.00"}
    sales = next(
        row
        for row in result["transactions"]
        if row["description"].startswith("SALES:")
    )
    assert (sales["kind"], sales["status"], sales["currency"], sales["amount"]) == (
        "purchase",
        "posted",
        "HKD",
        "51.75",
    )
    pending = next(
        row for row in result["transactions"] if row["status"] == "pending"
    )
    assert (pending["currency"], pending["amount"], pending["liability_delta"]) == (
        "CNY",
        "36.00",
        None,
    )
    committed = client.post(
        "/api/credit-cards/hsbc/import", json=payload, headers=headers
    )
    assert committed.status_code == 200, committed.get_json()
    saved_bytes = ledger.read_bytes()
    saved = client.get("/api/credit-cards/hsbc")
    assert saved.status_code == 200
    saved_rows = saved.get_json()["transactions"]
    assert len(saved_rows) == 5
    assert {row["id"] for row in saved_rows} == {
        row["id"] for row in result["transactions"]
    }
    saved_pending = next(row for row in saved_rows if row["status"] == "pending")
    assert saved_pending["liability_delta"] is None
    reward = next(row for row in saved_rows if row["kind"] == "rewardcash")
    assert committed.get_json()["credit_card_rewards"]["transactions"] == [
        {
            "id": reward["id"],
            "date": reward["transaction_date"],
            "currency": "HKD",
            "amount": "8.00",
        }
    ]
    replay = client.post(
        "/api/credit-cards/hsbc/import", json=payload, headers=headers
    )
    assert replay.status_code == 200
    assert replay.get_json()["summary"]["added_count"] == 0
    assert replay.get_json()["summary"]["promoted_count"] == 0
    assert ledger.read_bytes() == saved_bytes
    assert not (ledger.parent / "investment.parquet").exists()


@pytest.mark.parametrize("cache_state", ["dated", "empty", "future_only"])
def test_card_commit_returns_without_remote_fx_and_uses_only_prior_cached_closes(
    card_client, monkeypatch, cache_state
):
    client, headers, ledger = card_client
    cached = pd.DataFrame(
        {
            "Date": pd.to_datetime(["2026-09-17", "2026-10-09", "2026-10-13"]),
            "UsdPerUnit": [1 / 7.8, 1 / 7.9, 1 / 8.0],
        }
    )
    if cache_state == "empty":
        cached = cached.iloc[0:0]
    elif cache_state == "future_only":
        cached = cached.iloc[2:]
    calls = []

    def cached_fx(currency):
        calls.append(currency)
        return cached

    def remote_fx(_rows):
        pytest.fail("A persisted card import must not wait for remote FX.")

    monkeypatch.setattr(credit_cards, "load_fx_history", cached_fx)
    handlers = credit_cards.build_credit_card_context(
        {
            "CREDIT_CARD_STORE_PATH": ledger,
            "build_investment_fx_rate_history_payload": remote_fx,
        }
    )
    client.application.view_functions["credit_card_import"] = handlers[
        "credit_card_import"
    ]
    response = client.post(
        "/api/credit-cards/hsbc/import",
        json={"text": hsbc_credit_card_text()},
        headers=headers,
    )
    assert response.status_code == 200
    result = response.get_json()
    assert result["success"] and result["committed"]
    assert len(result["transactions"]) == 11
    assert len(client.get("/api/credit-cards/hsbc").get_json()["transactions"]) == 11
    rewards = result["credit_card_rewards"]
    assert rewards["status"] == "complete"
    assert sorted(row["amount"] for row in rewards["transactions"]) == ["15.00", "25.00"]
    assert calls == ["HKD"]
    if cache_state == "dated":
        history = rewards["fx_rate_history_by_currency"]["HKD"]
        assert history["dates"] == ["2026-09-17", "2026-10-09"]
        assert history["values"] == pytest.approx(
            {"2026-09-17": 7.8, "2026-10-09": 7.9}
        )
    else:
        assert rewards["fx_rate_history_by_currency"] == {}


@pytest.mark.parametrize("endpoint", ["preview", "import"])
@pytest.mark.parametrize("security", ["absent", "wrong_token", "cross_origin"])
def test_credit_card_routes_require_the_existing_browser_security_boundary(
    card_client, endpoint, security
):
    client, headers, ledger = card_client
    headers = dict(headers)
    if security == "absent":
        headers = {}
    elif security == "wrong_token":
        headers["X-CSRF-Token"] = "wrong-" + "x" * 32
    else:
        headers["Origin"] = "https://untrusted.example"
    response = client.post(
        f"/api/credit-cards/hsbc/{endpoint}",
        json={"text": hsbc_credit_card_text()},
        headers=headers,
    )
    assert response.status_code == 403
    assert not ledger.parent.exists()


@pytest.mark.parametrize(
    "payload", [None, [], {}, {"text": []}, {"text": 123}, {"text": "not a card page"}]
)
def test_credit_card_routes_reject_invalid_input_without_creating_a_store(
    card_client, payload
):
    client, headers, ledger = card_client
    response = client.post(
        "/api/credit-cards/hsbc/preview", json=payload, headers=headers
    )
    assert response.status_code == 400
    assert not response.get_json()["success"]
    assert not ledger.parent.exists()


def test_credit_card_import_rejects_edited_preview_text(card_client):
    client, headers, ledger = card_client
    response = client.post(
        "/api/credit-cards/hsbc/import",
        json={"text": hsbc_credit_card_text(), "source_sha256": "0" * 64},
        headers=headers,
    )
    assert response.status_code == 400
    assert "Preview it again" in response.get_json()["error"]
    assert not ledger.parent.exists()


def test_credit_card_route_limits_source_size_and_handles_store_failure(
    card_client, monkeypatch
):
    client, headers, ledger = card_client
    monkeypatch.setattr(credit_cards, "MAX_CREDIT_CARD_TEXT_BYTES", 10)
    response = client.post(
        "/api/credit-cards/hsbc/preview",
        json={"text": hsbc_credit_card_text()},
        headers=headers,
    )
    assert response.status_code == 413
    assert not ledger.parent.exists()
    ledger.parent.mkdir()
    ledger.write_text("corrupted ledger")
    response = client.get("/api/credit-cards/hsbc")
    assert response.status_code == 500
    assert ledger.read_text() == "corrupted ledger"


def test_empty_saved_card_read_has_no_side_effects(card_client):
    client, _, ledger = card_client
    response = client.get("/api/credit-cards/hsbc")
    assert response.status_code == 200
    assert response.get_json()["transactions"] == []
    assert response.get_json()["accounts"] == []
    assert not ledger.parent.exists()


def test_credit_card_endpoints_are_registered_in_the_real_application(app):
    routes = {rule.rule for rule in app.url_map.iter_rules()}
    assert {
        "/api/credit-cards/hsbc",
        "/api/credit-cards/hsbc/preview",
        "/api/credit-cards/hsbc/import",
    } <= routes


def test_credit_card_mode_cannot_reach_the_investment_commit_path(app):
    client = app.test_client()
    token = "separate-card-route-" + "x" * 32
    with client.session_transaction() as session:
        session[INVESTMENT_CSRF_SESSION_KEY] = token
    response = client.post(
        "/api/investment/transactions",
        data={"broker": "hsbc", "hsbc_import_mode": "credit_card"},
        headers={"Origin": "http://localhost", "X-CSRF-Token": token},
    )
    assert response.status_code == 400
    error = response.get_json()["error"]
    assert "select HSBC, then Copy/paste" in error
    assert "first account-page field and select Preview" in error
    assert "separate captures" in error
    assert "dedicated HSBC Credit card importer" not in error


def test_cross_date_pending_match_requires_review_and_cannot_commit(card_client):
    client, headers, ledger = card_client

    def text(day, pending):
        rows = (
            f"{day} Oct 2026\nCard ending in 1111\nAPPLEPAY SAMPLE CAFE HK\n42.50 HKD"
        )
        if pending:
            rows += "\nPending"
        return hsbc_credit_card_text(transactions=rows)

    assert (
        client.post(
            "/api/credit-cards/hsbc/import",
            json={"text": text(10, True)},
            headers=headers,
        ).status_code
        == 200
    )
    before = ledger.read_bytes()
    preview = client.post(
        "/api/credit-cards/hsbc/preview",
        json={"text": text(12, False)},
        headers=headers,
    )
    assert preview.status_code == 200
    assert preview.get_json()["success"] and not preview.get_json()["ready"]
    assert preview.get_json()["review_required"]
    response = client.post(
        "/api/credit-cards/hsbc/import", json={"text": text(12, False)}, headers=headers
    )
    assert response.status_code == 400
    assert not response.get_json()["success"]
    assert ledger.read_bytes() == before
