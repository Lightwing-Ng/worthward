"""Offline US history coverage, bounded repair, and cache safety.

Code version: v1.0.0
"""

from datetime import date
from unittest.mock import patch

import pandas as pd
import pytest

from app.core.config import BASE_DIR
from app.infrastructure import broker_market_data as broker
from app.infrastructure import market_history_coverage as coverage
from app.infrastructure import storage
from app.services.market import market_data as market
from app.services.market.market_freshness import ensure_latest_backtest_intraday_cache
from tests.factories.market import close_frame_for_dates, longbridge_candlestick_rows, ohlc_frame_for_dates


@pytest.fixture
def isolated_store(tmp_path, monkeypatch):
    for root in (BASE_DIR / "market_store", BASE_DIR / "settings_store"):
        assert not tmp_path.resolve().is_relative_to(root.resolve())
    monkeypatch.setattr(storage, "HISTORICAL_STORE_DIR", tmp_path)
    for module in (broker, market):
        monkeypatch.setattr(module, "ensure_market_store_dir", lambda: None)
        monkeypatch.setattr(
            module, "latest_completed_nyse_trading_day", lambda *_: pd.Timestamp("2026-11-27"),
        )
    monkeypatch.setattr(
        market, "one_minute_lookback_start", lambda: pd.Timestamp("2026-05-27", tz="UTC"),
    )
    monkeypatch.setattr(coverage, "_next_check", {})
    monkeypatch.setattr(coverage, "_next_attempt", {})
    return tmp_path


def test_counts_distinct_regular_minutes_and_ignores_unfinished_days():
    half_day = pd.date_range("2026-11-27 09:30", periods=210, freq="min")
    dates = pd.Series([
        pd.Timestamp("2026-11-24 09:30"),
        pd.Timestamp("2026-11-24 09:30"),
        pd.Timestamp("2026-11-24 16:00"),
        *half_day, pd.Timestamp("2026-11-27 13:00"), pd.Timestamp("2026-11-30 09:30"),
    ])
    last = date(2026, 11, 27)
    assert coverage.us_session_gaps("BRK-B", dates, interval="1m", last_completed=last) == (
        coverage.SessionGap(date(2026, 11, 24), 390, 1),
        coverage.SessionGap(date(2026, 11, 25), 390, 0),
    )
    for ticker in ("000660.KS", "BTC-USD", "EURUSD=X", "^GSPC"):
        assert not coverage.us_session_gaps(ticker, dates, interval="1m", last_completed=last)


def test_long_span_and_current_end_do_not_hide_missing_sessions(isolated_store):
    for suffix, interval in (("", "1d"), ("_1m", "1m")):
        path = isolated_store / f"AAPL{suffix}.sqlite3"
        existing = ohlc_frame_for_dates("AAPL", ["2024-01-02 09:30", "2026-11-27 09:30"])
        storage.write_market_frame_atomic(path, existing, index=False)
        before = path.read_bytes()
        with patch.object(broker, "read_market_frame", wraps=storage.read_market_frame) as read:
            bounds = broker.read_market_store_date_bounds(path)
        read.assert_called_once_with(path, columns=["Date"])
        assert tuple(bounds) == tuple(existing["Date"])
        assert broker.classify_market_store_date_bounds(bounds, interval=interval) == "missing"
        assert bounds.gaps and bounds.gaps[0].trading_day.year >= 2025
        assert path.read_bytes() == before
    assert not broker.is_daily_store_complete("AAPL")
    assert not broker.is_one_minute_store_complete("AAPL")


def test_incremental_daily_repair_keeps_trusted_rows_with_unchanged_end(isolated_store):
    path = isolated_store / "AAPL.sqlite3"
    existing = close_frame_for_dates(["2026-11-24", "2026-11-27"], [200.0, 202.0])
    storage.write_market_frame_atomic(path, existing, index=False)
    remote = close_frame_for_dates(["2026-11-25", "2026-11-27"], [201.0, 205.0])
    with (
        patch.object(market, "has_remote_market_access", return_value=True),
        patch.object(market, "_download_daily_history_with_fallback", return_value=remote) as fetch,
        patch.object(market, "download_full_history") as full,
    ):
        assert market.ensure_fresh_history_store("AAPL")
        assert not market.ensure_fresh_history_store("AAPL")
    fetch.assert_called_once_with("AAPL", start="2026-11-25")
    full.assert_not_called()
    assert storage.read_market_frame(path)["Close"].tolist() == [200.0, 201.0, 202.0]
    assert not broker.read_market_store_date_bounds(path).gaps


def test_daily_fallback_cannot_truncate_local_history(isolated_store):
    path = isolated_store / "AAPL.sqlite3"
    existing = close_frame_for_dates(["2026-11-24", "2026-11-27"], [200.0, 202.0])
    storage.write_market_frame_atomic(path, existing, index=False)
    remote = close_frame_for_dates(["2026-11-25", "2026-11-27"], [201.0, 205.0])
    with (
        patch.object(market, "latest_completed_nyse_trading_day", return_value=pd.Timestamp("2026-11-30")),
        patch.object(market, "_download_daily_history_with_fallback", side_effect=ValueError),
        patch.object(market, "download_full_history", return_value=remote),
    ):
        market.refresh_history_store("AAPL")
    assert storage.read_market_frame(path)["Close"].tolist() == [200.0, 201.0, 202.0]


def test_current_daily_cache_repairs_never_escalate_to_full_downloads(isolated_store):
    path = isolated_store / "AAPL.sqlite3"
    existing = close_frame_for_dates(["2026-11-24", "2026-11-27"], [200.0, 202.0])
    storage.write_market_frame_atomic(path, existing, index=False)
    before = path.read_bytes()
    with (
        patch.object(market, "has_remote_market_access", return_value=True),
        patch.object(market, "_download_daily_history_with_fallback", side_effect=TimeoutError) as fetch,
        patch.object(market, "download_full_history") as full,
    ):
        assert market.ensure_fresh_history_store("AAPL")
        assert not market.ensure_fresh_history_store("AAPL")
    fetch.assert_called_once_with("AAPL", start="2026-11-25")
    full.assert_not_called()
    assert broker.read_market_store_date_bounds(path).gaps
    assert path.read_bytes() == before


def test_yahoo_then_longbridge_fill_only_missing_minutes(isolated_store):
    path = isolated_store / "AAPL_1m.sqlite3"
    dates = pd.date_range("2026-11-27 09:30", periods=210, freq="min")
    existing = ohlc_frame_for_dates("AAPL", dates.delete([1, 2]))
    storage.write_market_frame_atomic(path, existing, index=False)
    yahoo = close_frame_for_dates(
        ["2026-11-27 09:30", "2026-11-27 09:31", "2026-11-27 13:00"], [999.0, 201.0, 210.0],
    )
    fallback = close_frame_for_dates(
        ["2026-11-27 09:31", "2026-11-27 09:32", "2026-11-26 09:30"], [999.0, 202.0, 210.0],
    )
    assert not broker.is_one_minute_store_fresh("AAPL")
    with (
        patch.object(market, "is_remote_market_access_disabled", return_value=False),
        patch.object(market, "_download_recent_one_minute_history_with_yfinance", return_value=existing) as recent,
        patch.object(market, "_download_one_minute_history_with_yahoo_chart_window", return_value=yahoo) as chart,
        patch.object(market, "_load_longbridge_market_settings", return_value=object()),
        patch.object(broker, "fetch_longbridge_minute_window", return_value=fallback) as longbridge,
    ):
        market.refresh_one_minute_store("AAPL")
        assert broker.is_one_minute_store_fresh("AAPL")
        market._repair_one_minute_history("AAPL", path)
    recent.assert_called_once_with("AAPL", days=7)
    chart.assert_called_once_with(
        "AAPL", start=pd.Timestamp("2026-11-27 09:30", tz="America/New_York"),
        end=pd.Timestamp("2026-11-27 12:59", tz="America/New_York"),
    )
    longbridge.assert_called_once()
    repaired = storage.read_market_frame(path)
    assert repaired["Date"].tolist() == dates.tolist()
    assert repaired["Close"].head(3).tolist() == [200.0, 201.0, 202.0]
    assert not broker.read_market_store_date_bounds(path).gaps


def test_older_gaps_rotate_and_failures_never_write_fake_prices(isolated_store):
    path = isolated_store / "AAPL_1m.sqlite3"
    existing = ohlc_frame_for_dates("AAPL", ["2026-11-23 09:30", "2026-11-27 09:30"])
    storage.write_market_frame_atomic(path, existing, index=False)
    before = path.read_bytes()
    with (
        patch.object(coverage, "monotonic", side_effect=[0, 60, 901, 902]),
        patch.object(market, "is_remote_market_access_disabled", return_value=False),
        patch.object(market, "_download_one_minute_history_with_yahoo_chart_window") as chart,
        patch.object(broker, "fetch_longbridge_minute_window", side_effect=TimeoutError) as fetch,
    ):
        for _ in range(4):
            market._repair_one_minute_history("AAPL", path, longbridge_settings=object())
    chart.assert_not_called()
    assert [call.args[2:] for call in fetch.call_args_list] == [
        (date(2026, 11, 27), date(2026, 11, 27)),
        (date(2026, 11, 24), date(2026, 11, 25)),
    ]
    assert path.read_bytes() == before
    assert broker.read_market_store_date_bounds(path).gaps


def test_primary_failure_does_not_repeat_on_every_page_load(isolated_store):
    path = isolated_store / "AAPL_1m.sqlite3"
    existing = ohlc_frame_for_dates("AAPL", ["2026-11-27 09:30", "2026-11-27 12:59"])
    storage.write_market_frame_atomic(path, existing, index=False)
    before = path.read_bytes()
    with (
        patch.object(market, "is_remote_market_access_disabled", return_value=False),
        patch.object(market, "_download_recent_one_minute_history_with_yfinance", side_effect=TimeoutError) as recent,
        patch.object(market, "_load_longbridge_market_settings", return_value=None),
        patch.object(market, "_download_one_minute_history_with_yahoo_chart_window") as chart,
    ):
        assert ensure_latest_backtest_intraday_cache("AAPL")["intraday_error"]
        assert not ensure_latest_backtest_intraday_cache("AAPL")["intraday_refreshed"]
        assert not broker.is_one_minute_store_complete("AAPL")
    recent.assert_called_once_with("AAPL", days=7)
    chart.assert_not_called()
    assert path.read_bytes() == before


def test_unattempted_sessions_take_priority_over_retries(isolated_store):
    path = isolated_store / "AAPL_1m.sqlite3"
    prior, recent = date(2026, 11, 25), date(2026, 11, 27)
    gaps = (coverage.SessionGap(prior, 390, 0), coverage.SessionGap(recent, 210, 209))
    with patch.object(coverage, "monotonic", side_effect=[0, 900, 21_601]):
        assert coverage.reserve_repair(path, gaps, interval="1m") == (recent,)
        assert coverage.reserve_repair(path, gaps[-1:], interval="1m") == ()
        assert coverage.reserve_repair(path, gaps, interval="1m") == (prior,)


def test_old_missing_session_skips_yahoo_and_uses_one_longbridge_window(isolated_store):
    path = isolated_store / "AAPL_1m.sqlite3"
    missing = date(2026, 10, 20)
    times = [
        timestamp
        for day in pd.bdate_range("2026-10-19", "2026-11-27")
        if day.date() != missing
        for timestamp in pd.date_range(day + pd.Timedelta(minutes=570), periods=390, freq="min")
    ]
    existing = ohlc_frame_for_dates("AAPL", times)
    storage.write_market_frame_atomic(path, existing, index=False)
    repaired = ohlc_frame_for_dates("AAPL", pd.date_range("2026-10-20 09:30", periods=390, freq="min"))
    settings = object()
    with (
        patch.object(market, "is_remote_market_access_disabled", return_value=False),
        patch.object(market, "_download_one_minute_history_with_yahoo_chart_window") as chart,
        patch.object(market, "_load_longbridge_market_settings", return_value=settings),
        patch.object(broker, "fetch_longbridge_minute_window", return_value=repaired) as fetch,
    ):
        market._repair_one_minute_history("AAPL", path)
    chart.assert_not_called()
    fetch.assert_called_once_with("AAPL", settings, missing, missing)
    assert not broker.read_market_store_date_bounds(path).gaps


@pytest.mark.parametrize("provider", ["yfinance", "yahoo_chart"])
def test_yahoo_exact_window_compares_new_york_times(provider):
    source = "_download_daily_history_with_yfinance" if provider == "yfinance" else "download_yahoo_chart_history"
    download = getattr(market, f"_download_one_minute_history_with_{provider}_window")
    bars = ohlc_frame_for_dates(
        "AAPL", ["2026-11-27 14:29Z", "2026-11-27 14:30Z", "2026-11-27 17:59Z", "2026-11-27 18:00Z"],
    )
    with patch.object(market, source, return_value=bars):
        result = download("AAPL", start=pd.Timestamp("2026-11-27 14:30Z"), end=pd.Timestamp("2026-11-27 17:59Z"))
    assert result["Date"].tolist() == [pd.Timestamp("2026-11-27 09:30"), pd.Timestamp("2026-11-27 12:59")]


def test_longbridge_cli_uses_only_requested_dates():
    first, last = date(2026, 7, 13), date(2026, 7, 14)
    payload = [dict(longbridge_candlestick_rows()[0], time="2026-07-14T13:30:00Z")]
    with (
        patch.object(broker, "uses_longbridge_cli_oauth", return_value=True),
        patch.object(broker, "run_longbridge_cli_json", return_value=payload) as cli,
    ):
        data = broker.fetch_longbridge_minute_window("AAPL", object(), first, last)
        with pytest.raises(ValueError, match="two calendar days"):
            broker.fetch_longbridge_minute_window("AAPL", object(), date(2026, 7, 1), last)
    cli.assert_called_once()
    args = cli.call_args.args[1]
    assert args[args.index("--start") + 1] == first.isoformat()
    assert args[args.index("--end") + 1] == last.isoformat()
    assert data["Date"].tolist() == [pd.Timestamp("2026-07-14 09:30")]


def test_unreadable_caches_are_never_overwritten(isolated_store):
    for suffix in ("", "_1m"):
        path = isolated_store / f"AAPL{suffix}.sqlite3"
        path.write_bytes(b"unreadable")
        with patch.object(market, "download_full_history") as fetch, pytest.raises(ValueError):
            if suffix:
                market._upsert_one_minute_store("AAPL", ohlc_frame_for_dates("AAPL", ["2026-11-27 09:30"]))
            else:
                market.refresh_history_store("AAPL")
        fetch.assert_not_called()
        assert path.read_bytes() == b"unreadable"
