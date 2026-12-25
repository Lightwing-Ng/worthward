"""Price comparisons use the selected exchange dates. Code version: v1.1.1."""

from __future__ import annotations

from html import unescape
import json
from pathlib import Path
import re
import unittest
from unittest.mock import patch

import pandas as pd
import pytest

from app import create_app
from tests.factories.market import (
    close_frame_for_ticker, ohlc_frame_for_dates, quote_profile_stub, write_intraday_stores,
)


def test_eligible_historical_date_preserves_observed_bars_after_source_dropout(tmp_path: Path) -> None:
    selected_date = "2026-07-17"
    friday_hong_kong_open = "2026-07-16 21:30"
    frames = {
        "5.HK": ohlc_frame_for_dates("5.HK", [friday_hong_kong_open, "2026-07-17 03:59"]),
        "HSBA.L": ohlc_frame_for_dates("HSBA.L", ["2026-07-17 03:00", "2026-07-17 11:29"]),
    }
    frames["5.HK"].to_parquet(tmp_path / "5.HK.parquet", index=False)

    def fetch_history(ticker, *args, interval="1d", **kwargs):
        if interval == "1m":
            return frames[ticker]
        return close_frame_for_ticker(ticker, dates=[selected_date])

    with (
        patch.object(pd.Timestamp, "now", return_value=pd.Timestamp("2026-12-07 16:38+08:00")),
        patch(
            "app.web.runtime.intraday_history_store_path_for",
            side_effect=lambda ticker, interval="1m": tmp_path / f"{ticker}.parquet",
        ),
        patch("app.web.runtime.fetch_history", side_effect=fetch_history),
        patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
        patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
        patch("app.web.runtime.record_ticker_usage"),
        patch(
            "app.web.runtime.fetch_one_minute_history_for_trading_date",
            side_effect=ValueError("The London minute service became unavailable."),
        ),
        patch(
            "app.web.runtime.refresh_recent_one_minute_store_with_yfinance",
            side_effect=ValueError("The minute service is unavailable for the other day."),
        ),
        patch("app.web.runtime.refresh_one_minute_store") as refresh_store,
    ):
        client = create_app().test_client()
        query = "ticker=HSBA.L&ticker=0005.HK&period=1d"
        exact_url = f"/workspaces/prices?{query}&range=exact&trading_date="
        page = client.get(f"{exact_url}{selected_date}")
        unavailable_page = client.get(f"{exact_url}2026-07-20")
        live = client.get(
            f"/api/compare/live?{query}&axis_date={selected_date}&live_date={selected_date}&refresh=0"
        )

    refresh_store.assert_not_called()
    assert page.status_code == 200
    match = re.search(
        r'<script id="worthward_state" type="application/json">(.*?)</script>',
        page.get_data(as_text=True),
        re.DOTALL,
    )
    assert match is not None
    chart = json.loads(unescape(match.group(1)))["chart"]
    assert chart["tradingDate"] == selected_date
    assert live.status_code == 200
    payload = live.get_json()
    assert payload["sources"] == {"HSBA.L": "pending", "5.HK": "local"}
    assert not payload["liveSessionActive"]
    assert payload["axisDate"] == selected_date
    for items in (chart["series"], payload["series"]):
        by_ticker = {item["ticker"]: item for item in items}
        assert all(price is None for price in by_ticker["HSBA.L"]["prices"])
        hong_kong = by_ticker["5.HK"]
        assert hong_kong["prices"][hong_kong["raw_dates"].index(friday_hong_kong_open)] is not None
    assert "Date range was automatically adjusted" in unavailable_page.get_data(as_text=True)


def test_non_us_live_sessions_respect_hong_kong_lunch_and_london_timezone() -> None:
    from app.services.analysis.comparisons import non_us_one_day_compare_market_sessions

    date = pd.Timestamp("2026-12-07").date()
    tickers = ["HSBA.L", "5.HK", "HSBC"]
    lunch = non_us_one_day_compare_market_sessions(
        tickers, date, reference="2026-12-07 12:30+08:00"
    )
    assert lunch["5.HK"] == {
        "session": "off",
        "session_date": "2026-12-07",
        "as_of": "2026-12-06T23:30:00-05:00",
        "session_start": None,
        "session_end": None,
        "is_realtime_allowed": False,
    }
    assert "HSBC" not in lunch
    afternoon = non_us_one_day_compare_market_sessions(
        tickers, date, reference="2026-12-07 13:00+08:00"
    )
    assert afternoon["5.HK"]["session"] == "intraday"
    assert afternoon["5.HK"]["session_start"] == "2026-12-07 00:00"
    assert afternoon["5.HK"]["session_end"] == "2026-12-07 03:00"
    london = non_us_one_day_compare_market_sessions(
        tickers, date, reference="2026-12-07 17:08+08:00"
    )
    assert london["HSBA.L"] == {
        "session": "intraday",
        "session_date": "2026-12-07",
        "as_of": "2026-12-07T04:08:00-05:00",
        "session_start": "2026-12-07 03:00",
        "session_end": "2026-12-07 11:30",
        "is_realtime_allowed": True,
    }
    assert london["5.HK"]["session"] == "off"


@pytest.mark.parametrize(
    ("explicit_overnight", "minutes_available", "expected_overnight"),
    [("", True, "1"), ("&overnight=0", True, "0"), ("", False, "1"), ("&overnight=0", False, "0")],
    ids=["official-open", "explicit-off", "providers-pending", "explicit-off-and-pending"],
)
def test_current_price_comparison_at_exchange_overnight_open(
    tmp_path: Path, explicit_overnight: str, minutes_available: bool, expected_overnight: str,
) -> None:
    trading_date = "2026-12-08"
    date_during_previous_session = "2026-12-07"
    london_daily = close_frame_for_ticker("HSBA.L", dates=[date_during_previous_session])
    london_daily.to_parquet(tmp_path / "HSBA.L_1d.parquet", index=False)
    if minutes_available:
        ohlc_frame_for_dates("5.HK", [
            "2026-12-07 20:30", "2026-12-07 21:03",
        ]).to_parquet(tmp_path / "5.HK_1m.parquet", index=False)
    hsbc_exchange_times = ["2026-12-07 21:00", "2026-12-07 21:03"]
    overnight_frame = ohlc_frame_for_dates("HSBC", [
        "2026-12-07 19:59", *hsbc_exchange_times, "2026-12-07 21:05",
    ])
    overnight_frame.attrs["market_data_source"] = "longbridge_overnight"

    def fetch_history(ticker, *args, **kwargs):
        if ticker == "HSBA.L":
            raise ValueError("No market data returned for HSBA.L.")
        return close_frame_for_ticker(ticker, dates=[date_during_previous_session])

    with (
        patch.object(
            pd.Timestamp, "now", return_value=pd.Timestamp("2026-12-08 10:04+08:00")
        ),
        patch(
            "app.web.runtime.history_store_path_for",
            side_effect=lambda ticker: tmp_path / f"{ticker}_1d.parquet",
        ),
        patch(
            "app.web.runtime.intraday_history_store_path_for",
            side_effect=lambda ticker, interval="1m": tmp_path / f"{ticker}_{interval}.parquet",
        ),
        patch("app.web.runtime.fetch_history", side_effect=fetch_history),
        patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
        patch("app.web.runtime.record_ticker_usage"),
        patch("app.web.runtime.has_compare_overnight_market_data_source", return_value=True),
        patch(
            "app.web.runtime.fetch_one_minute_history_for_trading_date",
            side_effect=ValueError("The exact-date minute feed is unavailable."),
        ),
        patch(
            "app.web.runtime.fetch_compare_one_day_overnight_history",
            return_value=overnight_frame if minutes_available else None,
            side_effect=None if minutes_available else ValueError("The overnight provider has no bars yet."),
        ) as overnight_history,
    ):
        client = create_app().test_client()
        query = "ticker=HSBA.L&ticker=5.HK&ticker=HSBC"
        page = client.get(f"/workspaces/prices?{query}&range=1d{explicit_overnight}")
        html = page.get_data(as_text=True)
        assert page.status_code == 200
        assert 'data-price-compare-range-mode="period"' in html
        assert f'data-price-compare-trading-date="{trading_date}"' in html
        effective = re.search(r'data-price-compare-overnight="([01])"', html)
        assert effective is not None
        assert effective.group(1) == expected_overnight
        assert "Automatically switched to exact range" not in html
        chart_state = re.search(
            r'<script id="worthward_state" type="application/json">(.*?)</script>', html, re.DOTALL
        )
        assert chart_state is not None
        chart = json.loads(unescape(chart_state.group(1)))["chart"]
        assert chart["tradingDate"] == trading_date
        poll_overnight = "&overnight=1" if effective.group(1) == "1" else ""
        live = client.get(f"/api/compare/live?{query}&period=1d&refresh=0{poll_overnight}")

    if expected_overnight == "1":
        assert [call.args for call in overnight_history.call_args_list] == [("HSBC",), ("HSBC",)]
        assert {str(call.kwargs["trading_date"]) for call in overnight_history.call_args_list} == {trading_date}
    else:
        overnight_history.assert_not_called()
    assert live.status_code == 200
    payload = live.get_json()
    assert payload["liveDate"] == trading_date
    expected_us_times = hsbc_exchange_times if minutes_available and expected_overnight == "1" else []
    expected_us_source = "longbridge_overnight" if expected_us_times else "pending"
    assert payload["sources"]["HSBC"] == expected_us_source
    for series in (chart["series"], payload["series"]):
        listings = {item["ticker"]: item for item in series}
        assert list(listings) == ["HSBA.L", "5.HK", "HSBC"]
        assert all(price is None for price in listings["HSBA.L"]["prices"])
        us = listings["HSBC"]
        assert [
            time for time, price in zip(us["raw_dates"], us["prices"], strict=True) if price is not None
        ] == expected_us_times


class CrossListedIntradayTests(unittest.TestCase):
    def test_hsbc_mixed_intraday_keeps_absolute_times_after_daylight_saving(self) -> None:
        hong_kong_minutes = [
            *pd.date_range("2026-12-06 20:30", "2026-12-06 22:59", freq="min"),
            *pd.date_range("2026-12-07 00:00", "2026-12-07 02:59", freq="min"),
        ]
        frames = {
            "5.HK": ohlc_frame_for_dates(
                "5.HK",
                ["2026-07-16 21:30", "2026-07-17 03:59"]
                + [date.strftime("%Y-%m-%d %H:%M") for date in hong_kong_minutes],
            ),
            "HSBA.L": ohlc_frame_for_dates(
                "HSBA.L",
                [
                    "2026-07-17 03:00", "2026-07-17 11:29",
                    "2026-12-07 03:00", "2026-12-07 03:01", "2026-12-07 03:45",
                ],
            ),
            "HSBC": ohlc_frame_for_dates(
                "HSBC", ["2026-07-17 09:30", "2026-12-04 19:55"]
            ),
        }
        overnight_frame = ohlc_frame_for_dates(
            "HSBC", [
                "2026-12-04 19:55", "2026-12-06 21:00", "2026-12-07 03:37",
                "2026-12-07 09:30",
            ],
        )

        def fetch_history(ticker, *args, interval="1d", **kwargs):
            if interval == "1m":
                return frames[ticker]
            return close_frame_for_ticker(ticker, dates=["2026-07-17", "2026-12-07"])

        def observed(items):
            return {
                item["ticker"]: {
                    time: price for time, price in zip(item["raw_dates"], item["prices"], strict=True)
                    if price is not None
                }
                for item in items
            }

        with (
            write_intraday_stores(frames) as tempdir,
            patch.object(pd.Timestamp, "now", return_value=pd.Timestamp(
                "2026-12-07 16:38", tz="Asia/Shanghai",
            )),
            patch(
                "app.web.runtime.intraday_history_store_path_for",
                side_effect=lambda ticker, interval="1m": Path(tempdir) / f"{ticker}.parquet",
            ),
            patch("app.web.runtime.fetch_history", side_effect=fetch_history),
            patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
            patch("app.web.runtime.has_compare_overnight_market_data_source", return_value=True),
            patch("app.web.runtime.fetch_compare_one_day_overnight_history", return_value=overnight_frame),
            patch(
                "app.web.runtime.fetch_compare_one_day_extended_history",
                side_effect=ValueError("No US premarket bars exist at the observed time."),
            ) as extended_history,
        ):
            client = create_app().test_client()
            query = "ticker=HSBA.L&ticker=0005.HK&ticker=HSBC"
            live_url = (
                f"/api/compare/live?{query}&period=1d&axis_date=2026-07-17"
                "&live_date=2026-12-07&refresh=0"
            )
            pending_response = client.get(live_url)
            live_response = client.get(f"{live_url}&overnight=1")
            price_response = client.get(f"/workspaces/prices?{query}&range=1d&overnight=1")
            exact_price_response = client.get(
                f"/workspaces/prices?{query}&range=exact&period=1d&trading_date=2026-12-07&overnight=1"
            )

        self.assertEqual(pending_response.status_code, 200, pending_response.get_json())
        pending = pending_response.get_json()
        self.assertEqual(pending["sources"]["HSBC"], "pending")
        self.assertEqual(observed(pending["series"])["HSBC"], {})
        self.assertEqual(pending["series"][0]["raw_dates"][0], "2026-12-06 20:00")
        windows = pending["usSessionWindows"]
        self.assertEqual(windows[0], {
            "kind": "pre_open", "start": "2026-12-06 20:00", "end": "2026-12-06 21:00",
        })
        self.assertEqual(windows[1]["end"], "2026-12-07 04:00")
        self.assertEqual(windows[1]["venue_closes"]["NASDAQ"], "2026-12-07 03:55")

        extended_history.assert_not_called()

        self.assertEqual(live_response.status_code, 200, live_response.get_json())
        live = live_response.get_json()
        self.assertEqual(live["axisDate"], "2026-12-07")
        self.assertEqual(live["liveDate"], "2026-12-07")
        self.assertTrue(live["liveSessionActive"])
        london_session = live["marketSessions"]["HSBA.L"]
        self.assertTrue(london_session["is_realtime_allowed"])
        self.assertEqual(london_session["session_start"], "2026-12-07 03:00")
        self.assertEqual(london_session["session_end"], "2026-12-07 11:30")
        self.assertEqual(live["marketSessions"]["5.HK"]["session"], "off")
        prices = observed(live["series"])
        self.assertEqual(list(prices["5.HK"]), [
            date.strftime("%Y-%m-%d %H:%M") for date in hong_kong_minutes
        ])
        self.assertEqual(list(prices["HSBA.L"]), ["2026-12-07 03:00", "2026-12-07 03:01"])
        self.assertEqual(list(prices["HSBC"]), ["2026-12-06 21:00", "2026-12-07 03:37"])
        self.assertTrue(all(
            item["raw_dates"] == live["series"][0]["raw_dates"] for item in live["series"]
        ))
        for page_response in (price_response, exact_price_response):
            with self.subTest(url=page_response.request.path, query=page_response.request.query_string):
                self.assertEqual(page_response.status_code, 200)
                match = re.search(
                    r'<script id="worthward_state" type="application/json">(.*?)</script>',
                    page_response.get_data(as_text=True),
                    re.DOTALL,
                )
                self.assertIsNotNone(match)
                state = json.loads(unescape(match.group(1)))
                self.assertEqual(state["chart"]["usSessionWindows"], windows)
                self.assertEqual(state["chart"]["tradingDate"], "2026-12-07")
                self.assertEqual(observed(state["chart"]["series"]), prices)
