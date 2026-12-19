"""Cross-page quote provenance, caching and trading-session boundaries.

Code version: v1.0.0
"""

from concurrent.futures import ThreadPoolExecutor
from threading import Event
from unittest.mock import Mock, call, patch

import pandas as pd
import pytest

from app.services.market.market_data import fetch_yfinance_realtime_quote
from app.services.market.quote_snapshot import QuoteSnapshots, classify_observation, quote_scope
from tests.factories.market import ohlc_frame_for_dates, us_quote


@pytest.fixture
def clock():
    with patch.object(pd.Timestamp, "now", return_value=pd.Timestamp("2026-12-18T15:00:05Z")) as now:
        yield now


def test_live_longbridge_stops_retries_but_delayed_symbols_can_improve(clock):
    primary = Mock(return_value=[
        us_quote("AAPL", source="longbridge"),
        us_quote("MSFT", source="longbridge", observed_at="2026-12-18T14:45:00Z"),
        us_quote("QQQ", source="longbridge", observed_at="2026-12-18T14:55:00Z"),
    ])
    yahoo = Mock(return_value=[
        us_quote("MSFT"),
        us_quote("QQQ", observed_at="2026-12-18T14:40:00Z"),
    ])
    chart = Mock(side_effect=TimeoutError)
    rows, _ = QuoteSnapshots((primary, yahoo, chart), 12).load(["AAPL", "MSFT", "QQQ"])
    yahoo.assert_called_once_with(["MSFT", "QQQ"])
    chart.assert_called_once_with(["QQQ"])
    assert [(r["source"], r["status"], r["age_seconds"]) for r in rows] == [
        ("longbridge", "live", 5), ("yfinance", "live", 5), ("longbridge", "delayed", 305),
    ]


@pytest.mark.parametrize("changes", [
    {"observed_at": None}, {"observed_at": "2026-12-18 10:00:00"}, {"observed_at": "invalid"},
    {"observed_at": "2026-12-18T15:00:06Z"}, {"observed_at": "2026-12-17T15:00:00Z"},
    {"session_date": "2026-12-17"}, {"session": "post"}, {"price": float("inf")}, {"price": 0},
])
def test_reject_unverified_prices_and_try_next_source(clock, changes):
    primary = Mock(return_value=[{**us_quote("AAPL", source="longbridge"), **changes}])
    secondary = Mock(return_value=[us_quote("AAPL", source="yahoo_chart")])
    rows, _ = QuoteSnapshots((primary, secondary), 12).load(["AAPL"])
    assert rows[0]["source"] == "yahoo_chart"
    assert rows[0]["status"] == "live"


@pytest.mark.parametrize(("now", "at", "session", "status"), [
    ("2026-12-18T15:03:00Z", "2026-12-18T15:00:00Z", "intraday", "live"),
    ("2026-12-18T15:03:01Z", "2026-12-18T15:00:00Z", "intraday", "delayed"),
    ("2026-12-18T08:51:00Z", "2026-12-18T01:59:00Z", "overnight", "delayed"),
    ("2026-12-18T02:00:05Z", "2026-12-18T01:59:59Z", "overnight", "delayed"),
    ("2026-12-18T01:59:59Z", "2026-12-18T01:59:00Z", "overnight", "live"),
    ("2026-07-20T00:01:00Z", "2026-07-20T00:00:00Z", "overnight", "live"),
    ("2026-12-21T02:15:00Z", "2026-12-19T00:59:00Z", "post", "last_available"),
    ("2026-12-19T12:00:00Z", "2026-12-18T20:59:00Z", "intraday", "market_closed"),
    ("2026-12-19T12:00:00Z", "2026-12-18T00:59:00Z", "post", None),
    ("2026-12-19T12:00:00Z", "2026-12-19T01:05:00Z", "overnight", None),
    ("2026-12-24T18:05:00Z", "2026-12-24T18:04:00Z", "post", "live"),
    ("2026-12-25T15:00:00Z", "2026-12-24T21:59:00Z", "post", "market_closed"),
])
def test_market_clock_rules(now, at, session, status):
    now = pd.Timestamp(now)
    row = classify_observation(us_quote("MSFT", observed_at=at, session=session), now, quote_scope(now))
    assert (row and row["status"]) == status


def test_twelve_second_cache_expires_before_next_poll(clock):
    primary = Mock(side_effect=lambda symbols: [us_quote(s) for s in symbols])
    snapshots = QuoteSnapshots((primary,), 12)
    with patch("app.services.market.quote_snapshot.time.monotonic", side_effect=[0, 11, 15]):
        first, stamp = snapshots.load(["AAPL", "MSFT"])
        first[1]["price"] = 999999
        clock.return_value += pd.Timedelta(seconds=11)
        cached, cached_stamp = snapshots.load(["MSFT"])
        assert cached_stamp == stamp
        assert cached[0]["price"] == us_quote("MSFT")["price"]
        assert cached[0]["age_seconds"] == 16
        clock.return_value += pd.Timedelta(seconds=4)
        _, fresh_stamp = snapshots.load(["MSFT"])
    assert fresh_stamp > stamp
    assert primary.call_args_list == [call(["AAPL", "MSFT"]), call(["MSFT"])]


def test_age_crossing_invalidates_cached_live_price_before_ttl(clock):
    clock.return_value = pd.Timestamp("2026-12-18T15:03:00Z")
    primary = Mock(return_value=[us_quote("AAPL")])
    snapshots = QuoteSnapshots((primary,), 12)
    assert snapshots.load(["AAPL"])[0][0]["status"] == "live"
    clock.return_value += pd.Timedelta(seconds=1)
    assert snapshots.load(["AAPL"])[0][0]["status"] == "delayed"
    assert primary.call_count == 2


def test_concurrent_overlapping_pages_fetch_each_symbol_once(clock):
    started = Event()
    other_started = Event()

    def load(symbols):
        if symbols == ["AAPL", "MSFT"]:
            started.set()
            assert other_started.wait(3)
        else:
            other_started.set()
        return [us_quote(symbol) for symbol in symbols]

    provider = Mock(side_effect=load)
    snapshots = QuoteSnapshots((provider,), 12)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(snapshots.load, ["AAPL", "MSFT"])
        assert started.wait(3)
        second = pool.submit(snapshots.load, ["QQQ", "AAPL"])
        assert [q["ticker"] for q in first.result(timeout=5)[0]] == ["AAPL", "MSFT"]
        assert [q["ticker"] for q in second.result(timeout=5)[0]] == ["QQQ", "AAPL"]
    assert provider.call_args_list == [call(["AAPL", "MSFT"]), call(["QQQ"])]
    assert not snapshots.inflight


def test_yahoo_extended_quote_does_not_require_adj_close_or_volume():
    frame = ohlc_frame_for_dates("AAPL", ["2026-12-18T21:00:00Z", "2026-12-19T00:59:00Z"])
    frame["Adj Close"] = [200.0, float("nan")]
    frame["Volume"] = [50, 0]
    with patch("app.services.market.market_data._download_daily_history_with_yfinance",
               return_value=frame.set_index("Date")):
        quote = fetch_yfinance_realtime_quote("AAPL")
    assert quote["price"] == frame["Close"].iloc[-1]
    assert quote["observed_at"] == "2026-12-18T19:59:00-05:00"
    assert quote["session"] == "post"


def test_yahoo_rejects_naive_minutes_before_normalization():
    frame = ohlc_frame_for_dates("MSFT", ["2026-12-18 15:00:00"])
    with patch("app.services.market.market_data._download_daily_history_with_yfinance",
               return_value=frame.set_index("Date")):
        with pytest.raises(ValueError, match="timezone-aware"):
            fetch_yfinance_realtime_quote("MSFT")
