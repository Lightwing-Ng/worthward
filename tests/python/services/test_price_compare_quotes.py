"""US Prices provider reconciliation and trading clocks. Code version: v1.0.0."""

from __future__ import annotations

from unittest.mock import patch

import pandas as pd
import pytest

from app.core.preferences.broker import BrokerSettings
from app.infrastructure import broker_market_data
from app.services.analysis.comparisons import (
    align_one_day_compare_datasets_by_time,
    build_series_payload,
    current_one_day_compare_trading_date,
)
from app.services.market import market_data
from tests.factories.market import longbridge_candlestick_rows, ohlc_frame_for_dates


def cli_settings() -> BrokerSettings:
    return BrokerSettings(selected_broker="longbridge", longbridge_auth_mode="cli_oauth")


@pytest.mark.parametrize("clock", ["04:15", "11:30", "16:15", "03:30"])
def test_all_active_us_sessions_use_recent_minute_bars(clock: str) -> None:
    rows = longbridge_candlestick_rows()
    rows[0]["turnover"] = ""
    rows.append({**rows[0], "time": "invalid"})
    with (
        patch.object(pd.Timestamp, "now", return_value=pd.Timestamp(f"2026-07-14 {clock}-04:00")),
        patch.object(broker_market_data, "run_longbridge_cli_json", return_value=rows) as cli,
    ):
        bars = broker_market_data.fetch_longbridge_compare_one_day_history(
            "AAPL", cli_settings(), trading_date="2026-07-14",
        )
    arguments = cli.call_args.args[1]
    assert arguments[:4] == ["kline", "AAPL.US", "--period", "1m"]
    assert arguments[arguments.index("--session") + 1] == "all"
    assert bars["IntervalMinutes"].tolist() == [1, 1]
    assert bars["Volume"].tolist() == [1000, 1200]


def test_full_session_extends_past_recent_bar_limit_without_counting_overlapping_volume() -> None:
    minute, older = longbridge_candlestick_rows()
    recent = [
        {**minute, "time": timestamp.isoformat()}
        for timestamp in pd.date_range("2026-07-14T05:32Z", freq="min", periods=1000)
    ]
    history = [older, {**older, "time": "2026-07-14T05:30:00Z"}]
    with (
        patch.object(pd.Timestamp, "now", return_value=pd.Timestamp("2026-07-14 18:15-04:00")),
        patch.object(broker_market_data, "run_longbridge_cli_json", side_effect=[recent, history]) as cli,
    ):
        bars = broker_market_data.fetch_longbridge_compare_one_day_history(
            "AAPL", cli_settings(), trading_date="2026-07-14",
        )
    assert cli.call_count == 2
    assert bars["IntervalMinutes"].tolist() == [5] + [1] * 1000
    assert bars["Date"].iloc[0] == pd.Timestamp("2026-07-14 01:00")
    assert bars["Date"].iloc[1] == pd.Timestamp("2026-07-14 01:32")


@pytest.mark.parametrize("overnight", [True, False])
def test_longbridge_trades_take_precedence_and_yahoo_quotes_only_fill_gaps(overnight: bool) -> None:
    primary = ohlc_frame_for_dates("AAPL", [
        "2026-07-13 20:00:00", "2026-07-14 04:00:00", "2026-07-14 04:01:00",
        "2026-07-14 09:30:00", "2026-07-14 16:00:00", "2026-07-14 16:05:00",
    ])
    primary["Volume"] = [10, 11, 0, 12, 13, 14]
    secondary = ohlc_frame_for_dates("AAPL", [
        "2026-07-13 16:00:00", "2026-07-14 03:59:00", "2026-07-14 04:00:41",
        "2026-07-14 04:01:00", "2026-07-14 04:01:33", "2026-07-14 09:30:00",
        "2026-07-14 16:00:00", "2026-07-14 16:01:14", "2026-07-14 16:02:20",
    ])
    secondary["Volume"] = [20, 21, 0, 22, 0, 23, 0, 0, None]
    fetch = (
        market_data.fetch_compare_one_day_overnight_history if overnight
        else market_data.fetch_compare_one_day_extended_history
    )
    now = pd.Timestamp("2026-07-14 16:03-04:00")
    with (
        patch.object(pd.Timestamp, "now", return_value=now),
        patch.object(market_data, "_load_compare_overnight_market_settings", return_value=cli_settings()),
        patch.object(market_data, "fetch_longbridge_compare_one_day_history", return_value=primary),
        patch.object(market_data, "_fetch_yfinance_compare_one_day_extended_history", return_value=secondary),
        patch.object(market_data, "write_market_frame_atomic") as write,
    ):
        bars = fetch("AAPL", trading_date="2026-07-14")
    write.assert_not_called()
    assert bars["Volume"].fillna(-1).tolist() == ([10] if overnight else []) + [11, 22, 12, 13, 0, -1]
    assert bars["Date"].is_unique
    assert bars["Date"].max() == pd.Timestamp("2026-07-14 16:02")
    aligned, = align_one_day_compare_datasets_by_time(
        [bars], ["AAPL"], [[(bars["Date"].min(), bars["Date"].max())]], reference=now,
    )
    payload = build_series_payload("AAPL", aligned)
    by_time = dict(zip(payload.raw_dates, payload.candlestick_prices, strict=True))
    for clock in ("04:00", "09:30", "16:00"):
        candle = by_time[f"2026-07-14 {clock}"]
        assert candle["source"] == "longbridge"
        assert not candle.get("quote_only")
    assert by_time["2026-07-14 04:01"]["source"] == "yfinance"
    for clock in ("16:01", "16:02"):
        candle = by_time[f"2026-07-14 {clock}"]
        assert candle["source"] == "yfinance"
        assert candle["quote_only"] is True
        assert not candle["synthetic"]
    assert not by_time["2026-07-14 15:00"].get("source")
    assert payload.ohlcv[-1]["quote_only"]


@pytest.mark.parametrize("clock", ["03:00", "04:01"])
def test_yahoo_not_polled_before_premarket_or_when_longbridge_has_no_gaps(clock: str) -> None:
    bars = ohlc_frame_for_dates("AAPL", ["2026-07-14 03:00", "2026-07-14 04:00", "2026-07-14 04:01"])
    bars["Volume"] = 10
    with (
        patch.object(pd.Timestamp, "now", return_value=pd.Timestamp(f"2026-07-14 {clock}-04:00")),
        patch.object(market_data, "_load_compare_overnight_market_settings", return_value=cli_settings()),
        patch.object(market_data, "fetch_longbridge_compare_one_day_history", return_value=bars),
        patch.object(market_data, "_fetch_yfinance_compare_one_day_extended_history") as yahoo,
    ):
        result = market_data.fetch_compare_one_day_overnight_history("AAPL", trading_date="2026-07-14")
    yahoo.assert_not_called()
    assert not result.empty


def test_five_minute_history_keeps_its_precision_and_excludes_overlapping_yahoo_bars() -> None:
    primary = ohlc_frame_for_dates("AAPL", ["2026-07-14 04:00"])
    primary["IntervalMinutes"] = 5
    primary["Volume"] = 10
    secondary = ohlc_frame_for_dates("AAPL", ["2026-07-14 04:01", "2026-07-14 04:04", "2026-07-14 04:05"])
    secondary["Volume"] = 100
    with (
        patch.object(pd.Timestamp, "now", return_value=pd.Timestamp("2026-07-15 12:00-04:00")),
        patch.object(market_data, "_load_compare_overnight_market_settings", return_value=cli_settings()),
        patch.object(market_data, "fetch_longbridge_compare_one_day_history", return_value=primary),
        patch.object(market_data, "_fetch_yfinance_compare_one_day_extended_history", return_value=secondary),
    ):
        bars = market_data.fetch_compare_one_day_extended_history("AAPL", trading_date="2026-07-14")
    payload = build_series_payload("AAPL", bars)
    assert payload.raw_dates == ["2026-07-14 04:00", "2026-07-14 04:05"]
    assert payload.candlestick_prices[0]["interval_minutes"] == 5
    assert "interval_minutes" not in payload.candlestick_prices[1]
    assert bars["Volume"].sum() == 110


@pytest.mark.parametrize("tickers", [["AAPL", "MSFT"], ["AAPL", "5.HK"], ["000660.KS", "AAPL"]])
def test_active_us_postmarket_stays_on_new_york_trading_date_after_shanghai_midnight(tickers) -> None:
    date = current_one_day_compare_trading_date(
        tickers, pd.Timestamp("2026-12-19 07:30+08:00"), include_overnight=False,
    )
    assert date.isoformat() == "2026-12-18"


def test_yahoo_only_uses_explicit_new_york_window_and_retains_zero_volume_price() -> None:
    prices = ohlc_frame_for_dates("AAPL", ["2026-07-14 04:10", "2026-07-14 16:01"])
    prices["Volume"] = [20, 0]
    with (
        patch.object(pd.Timestamp, "now", return_value=pd.Timestamp("2026-07-27 14:00-04:00")),
        patch.object(market_data, "_load_compare_overnight_market_settings", return_value=None),
        patch.object(
            market_data, "_download_daily_history_with_yfinance", return_value=prices.set_index("Date"),
        ) as download,
    ):
        result = market_data.fetch_compare_one_day_extended_history("AAPL", trading_date="2026-07-14")
    download.assert_called_once_with(
        "AAPL", interval="1m", prepost=True,
        start=pd.Timestamp("2026-07-14T04:00:00-04:00"),
        end=pd.Timestamp("2026-07-14T20:00:00-04:00"),
    )
    payload = build_series_payload("AAPL", result)
    assert payload.raw_dates == ["2026-07-14 04:10", "2026-07-14 16:01"]
    assert payload.candlestick_prices[1]["quote_only"] is True
    assert payload.candlestick_prices[1]["source"] == "yfinance"
    assert payload.candlestick_prices[1]["v"] == 0
    assert payload.prices[1] == 201


def test_overnight_without_broker_bars_never_imports_the_previous_yahoo_session() -> None:
    with (
        patch.object(pd.Timestamp, "now", return_value=pd.Timestamp("2026-07-13 20:05-04:00")),
        patch.object(market_data, "_load_compare_overnight_market_settings", return_value=cli_settings()),
        patch.object(market_data, "fetch_longbridge_compare_one_day_history", side_effect=TimeoutError),
        patch.object(market_data, "_fetch_yfinance_compare_one_day_extended_history") as yahoo,
    ):
        with pytest.raises(ValueError, match="No eligible comparison data"):
            market_data.fetch_compare_one_day_overnight_history("AAPL", trading_date="2026-07-14")
    yahoo.assert_not_called()
