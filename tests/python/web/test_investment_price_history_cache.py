"""Exercise the price-history cache and ledger date boundaries in isolated stores.

Code version: v1.0.0
"""

from __future__ import annotations

import os

import pandas as pd
import pytest
from flask import Flask

from app.core.object_sqlite import read_structured_object, write_structured_object
from app.infrastructure import storage
from app.services.market import market_cap
from app.web import runtime
from app.web.runtime_domains import foundation


@pytest.fixture
def price_runtime(tmp_path, monkeypatch):
    day = [pd.Timestamp("2026-01-05")]
    context = runtime._build_runtime_context()
    context.update(
        INVESTMENT_STORE_PATH=tmp_path / "investment.sqlite3",
        INVESTMENT_TRANSACTIONS_CACHE_PATH=tmp_path / "derived.sqlite3",
        PRIVATE_INVESTMENT_EVIDENCE_PATH=tmp_path / "private.sqlite3",
        CREDIT_CARD_STORE_PATH=tmp_path / "cards.sqlite3",
        history_store_path_for=lambda ticker: tmp_path / f"{ticker}.parquet",
        latest_completed_nyse_trading_day=lambda: day[0],
        fetch_usd_exchange_rate_history=lambda *args: pd.DataFrame(),
    )
    monkeypatch.setattr(foundation, "load_fx_history", lambda currency: pd.DataFrame())
    context.update(runtime.build_foundation_context(context))
    context.update(
        ensure_latest_investment_daily_caches=lambda tickers: [],
        build_investment_ticker_profiles=lambda txns, tickers: {},
        load_investment_realtime_quotes=lambda tickers: [],
    )
    return context, day


def _read(context):
    handler = runtime.build_investment_import_context(context)["investment_get_transactions"]
    with Flask(__name__).test_request_context("/api/investment/transactions"):
        response = handler()
    assert response.status_code == 200
    return response.get_json()


def _save_position(context, *, closed=True, currency="USD"):
    rows = [
        {
            "date": "2026-01-02", "ticker": "SPLG", "type": "buy",
            "quantity_raw": "1", "currency": currency,
        },
    ]
    if closed:
        rows.append({**rows[0], "type": "sell", "date": "2026-01-05"})
    storage.save_investment_store_payload({"transactions": rows}, context["INVESTMENT_STORE_PATH"])


def _write_close(context, ticker, close):
    path = context["history_store_path_for"](ticker)
    pd.DataFrame({"Date": [pd.Timestamp("2026-01-02")], "Close": [close]}).to_parquet(path)


def test_closed_missing_history_stays_unavailable_until_a_real_store_appears(price_runtime):
    context, day = price_runtime
    _save_position(context)
    _write_close(context, "SPY", 400)
    first = _read(context)
    assert first["investment_cache"]["status"] == "miss"
    assert first["section_freshness"]["open_tickers"] == []
    assert first["price_history_failures"][0]["reason"] == "missing_store"
    _write_close(context, "SPY", 410)
    second = _read(context)
    assert second["investment_cache"]["status"] == "hit"
    assert second["price_history_failures"] == first["price_history_failures"]
    assert "SPLG" not in second["price_history_by_ticker"]

    day[0] += pd.Timedelta(days=1)
    assert _read(context)["investment_cache"]["status"] == "miss"
    assert _read(context)["investment_cache"]["status"] == "hit"
    write_structured_object(context["PRIVATE_INVESTMENT_EVIDENCE_PATH"], {"revision": 1})
    assert _read(context)["investment_cache"]["status"] == "miss"
    assert _read(context)["investment_cache"]["status"] == "hit"

    _write_close(context, "SPYM", 50)
    restored = _read(context)
    assert restored["investment_cache"]["status"] == "miss"
    assert restored["price_history_failures"] == []
    assert restored["price_history_by_ticker"]["SPLG"] == [{"date": "2026-01-02", "close": 50}]
    assert _read(context)["investment_cache"]["status"] == "hit"


def test_a_cached_closed_gap_cannot_mask_an_unverified_second_failure(price_runtime):
    context, _ = price_runtime
    _save_position(context)
    first = _read(context)
    path = context["INVESTMENT_TRANSACTIONS_CACHE_PATH"]
    cache = read_structured_object(path)
    cache["payload"]["price_history_failures"].append({"ticker": "OTHER", "reason": "missing_store"})
    write_structured_object(path, cache)

    repaired = _read(context)
    assert repaired["investment_cache"]["status"] == "miss"
    assert repaired["price_history_failures"] == first["price_history_failures"]
    assert _read(context)["investment_cache"]["status"] == "hit"


def test_new_store_after_price_read_cannot_certify_a_stale_missing_result(price_runtime):
    context, _ = price_runtime
    _save_position(context)
    original = context["load_investment_price_histories"]

    def read_then_publish(*args, **kwargs):
        result = original(*args, **kwargs)
        if result[1]:
            _write_close(context, "SPLG", 50)
        return result

    context["load_investment_price_histories"] = read_then_publish
    assert _read(context)["price_history_failures"][0]["reason"] == "missing_store"
    assert not context["INVESTMENT_TRANSACTIONS_CACHE_PATH"].exists()
    assert _read(context)["price_history_failures"] == []
    assert _read(context)["investment_cache"]["status"] == "hit"


@pytest.mark.parametrize("reason", ["missing_open", "empty_store", "read_failed", "incomplete_coverage", "fx"])
def test_unresolved_inputs_still_retry_each_request(price_runtime, reason):
    context, _ = price_runtime
    _save_position(context, closed=reason != "missing_open", currency="HKD" if reason == "fx" else "USD")
    if reason not in {"missing_open", "fx"}:
        context["load_investment_price_histories"] = lambda *args, **kwargs: (
            {}, [{"ticker": "SPLG", "reason": reason}],
        )
    for _ in range(2):
        response = _read(context)
        assert response["investment_cache"]["status"] == "miss"
        assert response["price_history_failures"]
        assert not context["INVESTMENT_TRANSACTIONS_CACHE_PATH"].exists()


def test_iso_dates_skip_scalar_pandas_parsing_and_timestamps_keep_their_clock(price_runtime, monkeypatch):
    context, _ = price_runtime
    rows = [
        {"date": "2026-01-02", "ticker": "ABC", "currency": "HKD"},
        {"date": "2026-01-02T00:30:00+08:00", "ticker": "DEF", "currency": "HKD"},
        {"date": "2025-02-29", "ticker": "INVALID", "currency": "HKD"},
    ]
    parse = pd.to_datetime

    def parse_fallback(value, **kwargs):
        assert value != "2026-01-02"
        return parse(value, **kwargs)

    requested = []

    def fx(currency, start, end):
        requested.append((currency, start, end))
        return pd.DataFrame()

    monkeypatch.setattr(pd, "to_datetime", parse_fallback)
    context["fetch_usd_exchange_rate_history"] = fx
    context.update(runtime.build_foundation_context(context))
    assert context["get_investment_earliest_ticker_dates"](rows) == {
        "ABC": "2026-01-02", "DEF": "2026-01-02",
    }
    context["build_investment_fx_rate_history_payload"](rows)
    assert requested == [("HKD", pd.Timestamp("2026-01-01"), pd.Timestamp("2026-01-05"))]


def _fx_frame(usd_per_unit):
    return pd.DataFrame({
        "Date": pd.to_datetime(["2026-01-02", "2026-01-05"]),
        "UsdPerUnit": [usd_per_unit, usd_per_unit],
    })


def _fx_rate(response, currency):
    return response["fx_rate_history_by_currency"][currency]["values"]["2026-01-05"]


def test_same_day_fx_arrival_replacement_and_removal_invalidate_only_relevant_rates(
    price_runtime, tmp_path, monkeypatch,
):
    context, _ = price_runtime
    monkeypatch.setattr(market_cap, "FX_STORE_DIR", tmp_path / "fx")
    monkeypatch.setattr(foundation, "load_fx_history", market_cap.load_fx_history)
    context["fetch_usd_exchange_rate_history"] = lambda *args: _fx_frame(1 / 6)
    _save_position(context, currency="CNH")
    # Recompose the foundation to capture the isolated provider.
    context["build_investment_fx_rate_history_payload"] = runtime.build_foundation_context(context)[
        "build_investment_fx_rate_history_payload"
    ]
    first = _read(context)
    assert _fx_rate(first, "CNH") == pytest.approx(6)
    storage.write_market_frame_atomic(market_cap.fx_store_path_for("SGD"), _fx_frame(1 / 2))
    assert _read(context)["investment_cache"]["status"] == "hit"

    path = market_cap.fx_store_path_for("CNY")
    for rate in (7, 8):
        before = path.stat().st_mtime_ns if path.exists() else 0
        storage.write_market_frame_atomic(path, _fx_frame(1 / rate))
        changed = max(path.stat().st_mtime_ns, before + 1_000_000)
        os.utime(path, ns=(changed, changed))
        fresh = _read(context)
        assert fresh["investment_cache"]["status"] == "miss"
        assert _fx_rate(fresh, "CNH") == _fx_rate(fresh, "CNY") == pytest.approx(rate)
        assert _read(context)["investment_cache"]["status"] == "hit"
    path.unlink()
    removed = _read(context)
    assert removed["investment_cache"]["status"] == "miss"
    assert _fx_rate(removed, "CNH") == pytest.approx(6)


def test_fx_change_during_price_load_cannot_certify_a_stale_rate(price_runtime, tmp_path, monkeypatch):
    context, _ = price_runtime
    monkeypatch.setattr(market_cap, "FX_STORE_DIR", tmp_path / "fx")
    monkeypatch.setattr(foundation, "load_fx_history", market_cap.load_fx_history)
    _save_position(context, currency="HKD")
    path = market_cap.fx_store_path_for("HKD")
    storage.write_market_frame_atomic(path, _fx_frame(1 / 8))
    original = context["load_investment_price_histories"]

    def replace_fx(*args, **kwargs):
        before = path.stat().st_mtime_ns
        storage.write_market_frame_atomic(path, _fx_frame(1 / 7))
        os.utime(path, ns=(before + 1_000_000, before + 1_000_000))
        return original(*args, **kwargs)

    context["load_investment_price_histories"] = replace_fx
    assert _fx_rate(_read(context), "HKD") == pytest.approx(8)
    assert not context["INVESTMENT_TRANSACTIONS_CACHE_PATH"].exists()
    context["load_investment_price_histories"] = original
    assert _fx_rate(_read(context), "HKD") == pytest.approx(7)
    assert _read(context)["investment_cache"]["status"] == "hit"
