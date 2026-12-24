"""Return comparison entitlement, price integrity, and supplemental distributions.

Code version: v1.0.0
"""

from __future__ import annotations

from io import BytesIO
import json
from unittest.mock import patch
from urllib.error import URLError

import pandas as pd
import pytest

from app.core.markets.identity import PRICE_QUOTE_CURRENCY_ATTR
from app.services.analysis.comparisons import build_series_payload, calculate_ttm_dividend_yield
from app.services.market import comparison_distributions as distributions
from tests.factories.market import close_frame_for_dates, ohlc_frame_for_dates


def test_only_entitled_distributions_survive_alignment_and_leading_gaps() -> None:
    history = close_frame_for_dates(
        ["2026-01-02", "2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"],
        [104, 100, 80, 110, 105],
        dividends=[4, 5, 8, 3, 25],
    )
    # The first common close is 5 Jan 2026. A holiday hides the next ex-date.
    visible = history.loc[[0, 1, 3]].copy()
    visible.loc[0, "Close"] = float("nan")
    for mode, ending in (("price", 10), ("cash", 21), ("reinvest", 24.3)):
        series = build_series_payload("QQQ", visible, daily_history=history, dividend_mode=mode)
        assert series.normalized_returns == [None, 0, ending]
        assert series.prices == [None, 100, 110]


def test_intraday_returns_accrue_once_and_reinvest_after_the_ex_date_close() -> None:
    history = close_frame_for_dates(
        ["2026-01-05", "2026-01-06", "2026-01-07"], [100, 102, 103], dividends=[12, 10.2, 0],
    )
    bars = ohlc_frame_for_dates("QQQ", [
        "2026-01-05 15:59", "2026-01-06 09:30", "2026-01-06 15:59", "2026-01-07 09:30",
    ])
    for mode, last_value in (("cash", 113.2), ("reinvest", 113.3)):
        series = build_series_payload("QQQ", bars, daily_history=history, dividend_mode=mode)
        assert series.prices == [100, 101, 102, 103]
        expected = [round((value / 99.5 - 1) * 100, 4) for value in [100, 111.2, 112.2, last_value]]
        assert series.normalized_returns == expected
        assert [bar["c"] for bar in series.candlestick_returns] == expected
        assert series.candlestick_returns[1]["o"] == round((110.7 / 99.5 - 1) * 100, 4)
        assert series.candlestick_prices[1]["o"] == series.ohlcv[1]["o"] == 100.5


def test_only_unambiguous_positive_usd_cash_ex_dates_are_accepted() -> None:
    row = {"exOrEffDate": "02/18/2026", "paymentDate": "02/20/2026", "type": "Cash",
           "currency": "USD", "amount": "$0.5566"}
    rows = [
        row, {}, None, {**row, "currency": "CAD"}, {**row, "type": "Stock"},
        {**row, "exOrEffDate": "bad date"}, {**row, "amount": "NaN"},
        {**row, "amount": "Infinity"}, {**row, "amount": "$0"},
        {**row, "exOrEffDate": "03/18/2026"}, {**row, "exOrEffDate": "03/18/2026", "amount": "$0.5"},
    ]
    assert distributions._cash_events({"data": {"dividends": {"rows": rows}}}) == {
        pd.Timestamp("2026-02-18"): 0.5566,
    }
    assert distributions._cash_events({"data": None}) == {}
    assert distributions._cash_events({"status": {"rCode": 400}, "data": {"dividends": {"rows": rows}}}) == {}


def test_nasdaq_feed_uses_a_bounded_cached_request() -> None:
    rows = [{"exOrEffDate": "03/18/2026", "type": "Cash", "currency": "USD", "amount": "$0.5566"}]
    raw = json.dumps({"status": {"rCode": 200}, "data": {"dividends": {"rows": rows}}}).encode()
    distributions._nasdaq_events.cache_clear()
    try:
        with patch.object(distributions, "open_scoped_network_url", return_value=BytesIO(raw)) as provider:
            for _ in range(2):
                assert distributions._nasdaq_events("QQQI", 1) == {pd.Timestamp("2026-03-18"): 0.5566}
            provider.assert_called_once()
            assert provider.call_args.args[0].full_url == "https://api.nasdaq.com/api/quote/QQQI/dividends?assetclass=etf"
            assert provider.call_args.kwargs["timeout"] == 3.0
        with patch.object(distributions, "open_scoped_network_url", side_effect=[
            URLError(TimeoutError()), BytesIO(raw)
        ]) as provider:
            assert distributions._nasdaq_events("QQQI", 2) == {pd.Timestamp("2026-03-18"): 0.5566}
            assert provider.call_count == 2
        with patch.object(distributions, "open_scoped_network_url", return_value=BytesIO(b" " * (256 * 1024 + 1))):
            with pytest.raises(ValueError, match="size limit"):
                distributions._nasdaq_events("QQQI", 3)
    finally:
        distributions._nasdaq_events.cache_clear()


@pytest.fixture()
def history() -> pd.DataFrame:
    frame = close_frame_for_dates(
        ["2026-01-21", "2026-02-18", "2026-03-17", "2026-03-18"],
        [52, 51, 50, 48], dividends=[0.635, 0.584, 0, 0],
    )
    frame["Stock Splits"] = 0.0
    return frame


def test_verified_gap_updates_returns_and_yield_without_mutating_source(history) -> None:
    events = dict(zip(history["Date"].iloc[[0, 1, 3]], [0.6346, 0.5838, 0.5566], strict=True))
    untouched = history.copy()
    with (
        patch.object(distributions, "is_remote_market_access_disabled", return_value=False),
        patch.object(distributions, "_nasdaq_events", return_value=events),
    ):
        checked = distributions.supplement_etf_distributions({"QQQI": history})["QQQI"]
        assert distributions.supplement_etf_distributions({"QQQI": checked})["QQQI"] is checked
    pd.testing.assert_frame_equal(history, untouched)
    assert checked.attrs["nasdaq_distribution_dates"] == ["2026-03-18"]
    assert checked["Dividends"].tolist() == [0.635, 0.584, 0, 0.5566]
    assert calculate_ttm_dividend_yield(checked) == pytest.approx(1.7756 / 48 * 100)
    series = build_series_payload("QQQI", history.iloc[-2:], daily_history=checked, dividend_mode="cash")
    assert series.normalized_returns == [0, -2.8868]


@pytest.mark.parametrize("reason", [
    "disabled", "timeout", "currency", "symbol", "split", "unverified", "duplicate", "amount", "shifted",
])
def test_supplement_preserves_local_evidence_when_unsafe(history, reason) -> None:
    events = dict(zip(history["Date"].iloc[[0, 1, 3]], [0.6346, 0.5838, 0.5566], strict=True))
    symbol = "QQQI"
    if reason == "currency":
        history.attrs[PRICE_QUOTE_CURRENCY_ATTR] = "CAD"
    elif reason == "symbol":
        symbol = "0700.HK"
    elif reason == "split":
        history.loc[1, "Stock Splits"] = 2
    elif reason == "unverified":
        history.attrs["stock_split_actions_authoritative"] = False
    elif reason == "duplicate":
        history.loc[1, "Date"] = history.loc[0, "Date"]
    elif reason == "amount":
        history.loc[1, "Dividends"] = 0.5
    elif reason == "shifted":
        history.loc[2, "Dividends"] = 0.557
    with (
        patch.object(distributions, "is_remote_market_access_disabled", return_value=reason == "disabled"),
        patch.object(distributions, "_nasdaq_events", return_value=events) as fetch,
    ):
        if reason == "timeout":
            fetch.side_effect = TimeoutError()
        assert distributions.supplement_etf_distributions({symbol: history})[symbol] is history
        if reason in {"disabled", "currency", "symbol", "unverified", "duplicate"}:
            fetch.assert_not_called()
