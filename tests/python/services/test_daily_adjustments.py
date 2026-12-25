"""Mixed-provider daily bars, optional adjustments, and field-level repairs.

Code version: v1.0.1
"""

from __future__ import annotations

from unittest.mock import patch

import pandas as pd
import pytest

from app.core.markets.identity import PRICE_QUOTE_CURRENCY_ATTR
from app.infrastructure import storage, yahoo_chart
from app.services.market import market_data as market
from app.services.market.daily_adjustments import fill_daily_fields, merge_daily_history
from app.services.market.date_constraints import build_date_constraint_payload
from tests.factories.market import close_frame_for_dates, ohlc_frame_for_dates


DAYS = ["2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23"]


@pytest.fixture()
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(storage, "HISTORICAL_STORE_DIR", tmp_path)
    monkeypatch.setattr(market, "ensure_market_store_dir", lambda: None)
    monkeypatch.setattr(market, "latest_completed_nyse_trading_day", lambda: pd.Timestamp(DAYS[-1]))
    monkeypatch.setattr(market, "monotonic", lambda: 100.0)
    market._daily_adjustment_reference.cache_clear()
    yield tmp_path
    market._daily_adjustment_reference.cache_clear()


def mixed_history():
    frame = ohlc_frame_for_dates("QQQ", DAYS)
    frame["Adj Close"] = [98.0, 99.0, None, None, None]
    frame["Dividends"] = [0.0, 0.0, None, None, None]
    frame["Stock Splits"] = 0.0
    frame["Turnover"] = [None, None, 1_020.0, 1_030.0, 1_040.0]
    frame.attrs[PRICE_QUOTE_CURRENCY_ATTR] = "USD"
    return frame


def reference_history():
    frame = mixed_history().iloc[2:].copy()
    frame["Adj Close"] = [101.0, 103.0, 104.0]
    frame["Dividends"] = [0.0, 1.0, 0.0]
    return frame


@pytest.mark.parametrize("symbol", ["QQQI", "ABCD", "700.HK", "600000.SH", "TEST.L"])
def test_valid_daily_closes_survive_missing_adjustments_offline(store, symbol):
    path = storage.history_store_path_for(symbol)
    raw = mixed_history()
    storage.write_market_frame_atomic(path, raw)
    original = path.read_bytes()
    with (
        patch.object(market, "download_yahoo_chart_history") as provider,
        patch.object(market, "refresh_history_store") as full_refresh,
    ):
        for mode in ("price", "cash", "reinvest"):
            result = market.fetch_history(symbol, False, dividend_mode=mode)
            assert result["Date"].tolist() == raw["Date"].tolist()
            assert result["Close"].tolist() == raw["Close"].tolist()
            dates = build_date_constraint_payload(
                result, raw, requested_start=DAYS[0], requested_end=DAYS[-1],
            )
            assert (dates.adjusted_start, dates.adjusted_end) == (DAYS[0], DAYS[-1])
            assert dates.trading_dates == DAYS
        provider.assert_not_called()
        full_refresh.assert_not_called()
    assert path.read_bytes() == original


@pytest.mark.parametrize("adjusted", [None, [98.0, None, 102.0]])
def test_yahoo_retains_valid_quotes_without_inventing_adjustments(adjusted):
    dates = pd.to_datetime(DAYS[:3], utc=True)
    indicators = {"quote": [{"close": [100, 101, 102]}]}
    if adjusted is not None:
        indicators["adjclose"] = [{"adjclose": adjusted}]
    result = yahoo_chart._parse_chart_payload({"chart": {"result": [{
        "timestamp": [int(d.timestamp()) for d in dates], "indicators": indicators,
    }]}}, "ABCD")
    assert result["Close"].tolist() == [100, 101, 102]
    assert pd.isna(result["Adj Close"].iloc[1])
    if adjusted is None:
        assert result["Adj Close"].isna().all()


@pytest.mark.parametrize("currency,expected", [("GBp", "GBX"), ("GBP", "GBP"), ("USD", "USD")])
def test_yahoo_retains_the_price_unit_when_adjustments_are_absent(currency, expected):
    result = yahoo_chart._parse_chart_payload({"chart": {"result": [{
        "meta": {"exchangeTimezoneName": "Europe/London", "currency": currency},
        "timestamp": [int(pd.Timestamp(DAYS[0], tz="UTC").timestamp())],
        "indicators": {"quote": [{"close": [125.0]}]},
    }]}}, "TEST.L")
    assert result.attrs[PRICE_QUOTE_CURRENCY_ATTR] == expected
    assert result["Close"].iloc[0] == 125.0
    assert result["Adj Close"].isna().all()


def test_no_mixing_of_partial_adjusted_prices_and_raw_prices():
    history = mixed_history()
    history.loc[2, "Close"] = float("nan")
    normalized = market.normalize_history_frame(history, "ABCD")
    assert normalized["Close"].tolist() == [100, 101, 103, 104]
    assert normalized["Adj Close"].isna().sum() == 2
    assert normalized["Dividends"].isna().sum() == 2
    assert market.select_price_series(normalized, True)["Close"].tolist() == [100, 101, 103, 104]
    complete = normalized.iloc[:2]
    assert market.select_price_series(complete, True)["Close"].tolist() == [98, 99]


@pytest.mark.parametrize("ticker,lookup", [("ABCD", "ABCD"), ("700.HK", "0700.HK"), ("600000.SH", "600000.SS")])
def test_fresh_dates_still_get_an_in_memory_adjustment_check(store, ticker, lookup):
    path = storage.history_store_path_for(ticker)
    storage.write_market_frame_atomic(path, mixed_history())
    original = path.read_bytes()
    with (
        patch.object(market, "is_remote_market_access_disabled", return_value=False),
        patch.object(market, "download_yahoo_chart_history", return_value=reference_history().set_index("Date")) as fetch,
        patch.object(market, "refresh_history_store") as full_refresh,
    ):
        prices = market.fetch_history(ticker, False, dividend_mode="price")
        reinvested = market.fetch_history(ticker, True)
    assert prices["Dividends"].tolist() == [0, 0, 0, 1, 0]
    assert prices["Close"].tolist() == [100, 101, 102, 103, 104]
    assert reinvested["Close"].iloc[-1] == pytest.approx(104 * (1 + 1 / 103))
    fetch.assert_called_once()
    assert fetch.call_args.args[0] == lookup
    assert fetch.call_args.kwargs["interval"] == "1d"
    assert pd.Timestamp(fetch.call_args.kwargs["start"]) <= pd.Timestamp(DAYS[2])
    assert pd.Timestamp(fetch.call_args.kwargs["end"]) > pd.Timestamp(DAYS[-1])
    full_refresh.assert_not_called()
    assert path.read_bytes() == original


def test_price_only_fallback_cannot_erase_overlapping_adjustments_and_actions(store):
    path = store / "ABCD.sqlite3"
    original = mixed_history().iloc[:2].copy()
    original.loc[1, "Dividends"] = 0.7
    original.loc[1, "Stock Splits"] = 2.0
    storage.write_market_frame_atomic(path, original)
    fallback = close_frame_for_dates(DAYS[1:], [101, 102, 103, 104])
    fallback["Turnover"] = 500.0
    with patch.object(market, "_download_daily_history_with_fallback", return_value=fallback):
        market.refresh_history_store("ABCD")
    stored = storage.read_market_frame(path)
    assert stored["Close"].tolist() == [100, 101, 102, 103, 104]
    assert stored.loc[1, ["Adj Close", "Dividends", "Stock Splits"]].tolist() == [99, 0.7, 2]
    assert stored["Adj Close"].iloc[2:].isna().all()
    assert stored["Dividends"].iloc[2:].isna().all()
    assert stored["Turnover"].iloc[-1] == 500
    assert len(market.normalize_history_frame(stored, "ABCD")) == 5


def test_same_end_refresh_fills_only_absent_fields_and_preserves_turnover(store):
    path = store / "ABCD.sqlite3"
    original = mixed_history()
    storage.write_market_frame_atomic(path, original)
    reference = reference_history()
    reference.loc[2, "Close"] = 102.000002
    reference.loc[3, "Open"] = 150
    reference["Turnover"] = 0
    with patch.object(market, "_download_daily_history_with_fallback", return_value=reference) as provider:
        market.refresh_history_store("ABCD")
        repaired = storage.read_market_frame(path)
        first = path.read_bytes()
        market.refresh_history_store("ABCD")
    assert path.read_bytes() == first
    assert provider.call_args_list[0].kwargs["start"] <= DAYS[2]
    assert repaired["Adj Close"].tolist() == [98, 99, 101, 103, 104]
    assert repaired["Dividends"].tolist() == [0, 0, 0, 1, 0]
    for name in ("Open", "High", "Low", "Close", "Turnover", "Stock Splits"):
        pd.testing.assert_series_equal(repaired[name], original[name])
    assert repaired.attrs == original.attrs


@pytest.mark.parametrize("issue", ["currency", "split", "different_date", "duplicate", "no_price"])
def test_reference_cannot_supply_fields_without_an_unambiguous_match(issue):
    history = mixed_history()
    reference = reference_history()
    if issue == "currency":
        reference.attrs[PRICE_QUOTE_CURRENCY_ATTR] = "HKD"
    elif issue == "split":
        reference["Close"] *= 2
    elif issue == "different_date":
        reference["Date"] += pd.Timedelta(days=7)
    elif issue == "duplicate":
        reference = pd.concat([reference, reference], ignore_index=True)
    else:
        reference["Close"] = float("nan")
    assert fill_daily_fields("ABCD", history, reference) is history


def test_london_quote_unit_conflict_identifies_the_listing_without_provider_metadata():
    history = mixed_history()
    del history.attrs[PRICE_QUOTE_CURRENCY_ATTR]
    reference = reference_history()
    reference.attrs[PRICE_QUOTE_CURRENCY_ATTR] = "GBP"

    assert fill_daily_fields("HSBA.L", history, reference) is history
    with pytest.raises(ValueError, match=r"HSBA\.L.*different quote units"):
        merge_daily_history("HSBA.L", history, reference, replace_overlap=True)


def test_reference_skips_invalid_values_and_preserves_observed_actions():
    original = mixed_history()
    original.loc[2, "Dividends"] = 0.75
    original.loc[3, "Stock Splits"] = 2.0
    reference = reference_history()
    reference["Adj Close"] = [0, float("inf"), 103.25]
    reference.loc[3, "Dividends"] = -1.0
    filled = fill_daily_fields("ABCD", original, reference)
    assert filled.loc[2:3, "Adj Close"].isna().all()
    assert filled.loc[4, "Adj Close"] == 103.25
    assert pd.isna(filled.loc[3, "Dividends"])
    assert filled.loc[2, "Dividends"] == 0.75
    assert filled.loc[3, "Stock Splits"] == 2.0
    assert original.loc[2:, "Adj Close"].isna().all()


def test_field_repair_accepts_fractional_values_in_nullable_integer_columns():
    history = mixed_history()
    for field in ("Adj Close", "Dividends"):
        history[field] = history[field].astype("Int64")
    reference = reference_history()
    reference.loc[2, "Adj Close"] = 101.75
    reference.loc[3, "Dividends"] = 0.55
    filled = fill_daily_fields("ABCD", history, reference)
    assert filled["Adj Close"].tolist() == [98, 99, 101.75, 103, 104]
    assert filled["Dividends"].tolist() == [0, 0, 0, 0.55, 0]
    assert history["Dividends"].isna().sum() == 3


def test_transient_lookup_failure_is_cached_and_retried_without_losing_prices(store, monkeypatch):
    path = store / "ABCD.sqlite3"
    history = mixed_history()
    history.loc[2:, "Stock Splits"] = None
    storage.write_market_frame_atomic(path, history)
    original = path.read_bytes()
    with (
        patch.object(market, "is_remote_market_access_disabled", return_value=False),
        patch.object(market, "download_yahoo_chart_history", side_effect=[
            TimeoutError(), reference_history().set_index("Date"),
        ]) as provider,
        patch.object(market, "refresh_history_store") as full_refresh,
    ):
        for _ in range(2):
            local = market.fetch_history("ABCD", False)
            assert not local.attrs["stock_split_actions_authoritative"]
            assert local["Close"].tolist() == history["Close"].tolist()
        provider.assert_called_once()
        monkeypatch.setattr(market, "monotonic", lambda: 100.0 + market.DAILY_ADJUSTMENT_CACHE_SECONDS)
        recovered = market.fetch_history("ABCD", False)
        assert recovered.attrs["stock_split_actions_authoritative"]
        assert recovered["Close"].tolist() == [100, 101, 102, 104, 105]
        assert provider.call_count == 2
        full_refresh.assert_not_called()
    assert path.read_bytes() == original


def test_new_quote_only_history_supplement_is_never_written_to_the_store(store):
    quotes = reference_history().drop(columns=["Adj Close", "Stock Splits", "Dividends"])
    with (
        patch.object(market, "download_full_history", return_value=quotes) as initial,
        patch.object(market, "is_remote_market_access_disabled", return_value=False),
        patch.object(market, "download_yahoo_chart_history", return_value=reference_history().set_index("Date")) as check,
    ):
        for _ in range(2):
            result = market.fetch_history("ABCD", False)
            assert result["Close"].tolist() == [102, 104, 105]
            assert result.attrs["stock_split_actions_authoritative"]
        initial.assert_called_once()
        check.assert_called_once()
    stored = storage.read_market_frame(store / "ABCD.sqlite3")
    assert not {"Adj Close", "Stock Splits", "Dividends"}.intersection(stored)
    assert stored["Close"].tolist() == quotes["Close"].tolist()


@pytest.mark.parametrize("symbol", ["ABCD", "700.HK", "TEST.L"])
def test_short_full_fallback_never_truncates_or_downgrades_an_existing_store(store, symbol):
    path = storage.history_store_path_for(symbol)
    history = mixed_history().iloc[:2].copy()
    history.loc[1, "Dividends"] = 1.0
    storage.write_market_frame_atomic(path, history)
    fallback = close_frame_for_dates(DAYS[1:3], [101.5, 102.0])
    with patch.object(market, "download_full_history", return_value=fallback):
        market.refresh_history_store(symbol, force_full=True)
    result = storage.read_market_frame(path)
    assert result["Close"].tolist() == [100, 101, 102]
    assert result["Adj Close"].iloc[:2].tolist() == [98, 99]
    assert result["Dividends"].iloc[:2].tolist() == [0, 1]
    assert pd.isna(result["Adj Close"].iloc[-1])
    assert pd.isna(result["Stock Splits"].iloc[-1])


def test_optional_field_refresh_never_escalates_to_full_download(store):
    path = store / "ABCD.sqlite3"
    storage.write_market_frame_atomic(path, mixed_history())
    original = path.read_bytes()
    with (
        patch.object(market, "_download_daily_history_with_fallback", side_effect=TimeoutError()),
        patch.object(market, "download_full_history") as full,
    ):
        market.refresh_history_store("ABCD")
        full.assert_not_called()
    assert path.read_bytes() == original
