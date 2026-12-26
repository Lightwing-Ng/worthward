"""
Tests for compare page ticker control rendering.

Code version: v0.17.3
"""

from __future__ import annotations

from html import unescape
import json
from pathlib import Path
import re
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import pandas as pd

from app import create_app
from app.core.preferences.date_display import DateDisplaySettings
from app.core.preferences.broker import BrokerSettings
from app.core.preferences.language import LanguageSettings
from app.models.schemas import SeriesPayload
from app.services.market import market_data
from tests.factories.market import (
    close_frame_for_dates,
    close_frame_for_ticker,
    ohlc_frame_for_dates,
    quote_profile_stub,
    write_intraday_stores,
)


class ComparePageTests(unittest.TestCase):
    def test_us_regular_session_uses_the_exchange_calendar(self) -> None:
        from app.web.runtime import _build_runtime_context
        from app.web.runtime_domains.comparison import build_comparison_context
        from app.web.runtime_domains.foundation import build_foundation_context

        context = _build_runtime_context()
        context.update(build_foundation_context(context))
        is_market_regular_session_active_for_ticker = build_comparison_context(context)[
            "is_market_regular_session_active_for_ticker"
        ]

        self.assertTrue(
            is_market_regular_session_active_for_ticker("AAPL", "2026-12-24T12:59:59-05:00")
        )
        self.assertFalse(
            is_market_regular_session_active_for_ticker("AAPL", "2026-12-24T13:00:00-05:00")
        )
        self.assertFalse(
            is_market_regular_session_active_for_ticker("AAPL", "2026-12-25T12:00:00-05:00")
        )
        self.assertTrue(
            is_market_regular_session_active_for_ticker("AAPL", "2026-12-28T13:00:00-05:00")
        )

    def test_prices_resolves_known_hk_codes_and_reports_provider_outages(self) -> None:
        route = "/workspaces/prices?ticker=QQQ&ticker=NVDA&ticker=0700.HK&ticker=9988"
        expected_tickers = ["QQQ", "NVDA", "700.HK", "9988.HK"]

        for scenario in ("available", "offline", "providers unavailable"):
            with self.subTest(scenario=scenario):
                def _fetch_history(
                    ticker: str, include_dividends: bool, **kwargs: object
                ) -> pd.DataFrame:
                    if ticker == "9988.HK" and scenario != "available":
                        return market_data.fetch_history(ticker, include_dividends, **kwargs)
                    return close_frame_for_ticker(ticker)

                with (
                    patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
                    patch("app.web.runtime.fetch_history", side_effect=_fetch_history) as fetch,
                    patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                    patch("app.web.runtime.record_ticker_usage"),
                    patch.object(
                        market_data, "is_remote_market_access_disabled",
                        return_value=scenario == "offline",
                    ),
                    patch.object(
                        market_data, "_download_daily_history_with_yfinance",
                        side_effect=TimeoutError("Yahoo history timed out."),
                    ),
                    patch.object(
                        market_data, "download_yahoo_chart_daily_history",
                        side_effect=TimeoutError("Yahoo Chart timed out."),
                    ),
                    patch.object(market_data, "_load_longbridge_market_settings", return_value=None),
                ):
                    response = create_app().test_client().get(route)

                html = response.get_data(as_text=True)
                self.assertEqual(response.status_code, 200)
                self.assertEqual([call.args[0] for call in fetch.call_args_list], expected_tickers)
                ticker_inputs = re.findall(r'<input[^>]+name="ticker"[^>]+value="([^"]*)"', html)
                self.assertEqual(ticker_inputs, expected_tickers)
                self.assertNotIn("Unable to load this workspace", html)
                if scenario == "available":
                    self.assertEqual(
                        re.findall(r'<section[^>]+data-price-subplot data-ticker="([^"]+)"', html),
                        expected_tickers,
                    )
                else:
                    self.assertIn("No local or remote market data is available for 9988.HK.", html)

    def test_comparison_workspaces_keep_missing_ticker_identity_and_fail_explicitly(self) -> None:
        requested_tickers = ["QQQ", "MISS", "AAPL"]
        comparison_routes = (
            "/workspaces/compare?ticker=QQQ&ticker=MISS&ticker=AAPL&period=1y",
            "/workspaces/prices?ticker=QQQ&ticker=MISS&ticker=AAPL&period=1y",
            "/workspaces/prices?metric=market-cap&ticker=QQQ&ticker=MISS&ticker=AAPL&period=1y",
        )

        for route in comparison_routes:
            with self.subTest(route=route):
                fetched_tickers: list[str] = []

                def _fetch_history(ticker: str, _include_dividends: bool, **_kwargs: object) -> pd.DataFrame:
                    fetched_tickers.append(ticker)
                    if ticker == "MISS":
                        raise ValueError("No market data returned for MISS.")
                    return close_frame_for_ticker(ticker)

                with tempfile.TemporaryDirectory() as temp_dir:
                    temp_root = Path(temp_dir)
                    with (
                        patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
                        patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                        patch(
                            "app.web.runtime.history_store_path_for",
                            side_effect=lambda ticker: temp_root / f"{ticker}.parquet",
                        ),
                        patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                        patch("app.web.runtime.record_ticker_usage"),
                    ):
                        response = create_app().test_client().get(route)

                html = response.get_data(as_text=True)
                ticker_inputs = re.findall(r'<input[^>]+name="ticker"[^>]+value="([^"]*)"', html)
                self.assertEqual(response.status_code, 200)
                self.assertIn(
                    "No local or remote market data is available for MISS. "
                    "The selected ticker list was kept unchanged.",
                    html,
                )
                self.assertEqual(ticker_inputs, requested_tickers)
                self.assertEqual(fetched_tickers, requested_tickers)
                self.assertNotIn("automatically replaced", html)

    def test_one_day_date_constraints_keep_current_korean_session_with_pending_us_market(self) -> None:
        intraday_frames = {
            "000660.KS": ohlc_frame_for_dates(
                "000660.KS",
                [
                    "2026-07-14 20:00",
                    "2026-07-15 02:30",
                    "2026-08-30 20:00",
                    "2026-08-31 05:59",
                ],
            ),
            "DRAM": ohlc_frame_for_dates(
                "DRAM",
                [
                    "2026-07-15 09:30",
                    "2026-07-15 15:59",
                    "2026-08-28 09:30",
                    "2026-08-28 15:59",
                ],
            ),
        }

        def _fetch_history(
                ticker: str,
                include_dividends: bool,
                interval: str = "1d",
                dividend_mode: str = "price",
        ) -> pd.DataFrame:
            del include_dividends, dividend_mode
            if interval == "1m":
                return intraday_frames[ticker]
            return close_frame_for_ticker(ticker, dates=["2026-07-15", "2026-08-28"])

        with (
            patch.object(
                pd.Timestamp,
                "now",
                return_value=pd.Timestamp("2026-08-31 16:00", tz="Asia/Shanghai"),
            ),
            patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
            patch(
                "app.web.runtime.refresh_recent_one_minute_store_with_yfinance",
                side_effect=ValueError("Yahoo minute history is unavailable for DRAM."),
            ) as refresh_mock,
        ):
            response = create_app().test_client().get(
                "/api/date-constraints?view=prices&range=exact&period=1d"
                "&from=2026-07-15&to=2026-07-15"
                "&ticker=000660.KS&ticker=DRAM"
            )

        payload = response.get_json()
        self.assertEqual(response.status_code, 200, payload)
        self.assertEqual(payload["max_date"], "2026-08-31")
        self.assertIn("2026-08-31", payload["trading_dates"])
        self.assertEqual(payload["adjusted_start"], "2026-07-15")
        self.assertEqual(payload["adjusted_end"], "2026-07-15")
        refresh_mock.assert_called_once_with("DRAM")

    def test_current_korean_one_day_page_keeps_partial_series_when_us_market_is_pending(self) -> None:
        intraday_frames = {
            "000660.KS": ohlc_frame_for_dates(
                "000660.KS",
                [
                    "2026-08-27 20:00",
                    "2026-08-28 02:30",
                    "2026-08-30 20:00",
                    "2026-08-31 05:59",
                ],
            ),
            "DRAM": ohlc_frame_for_dates(
                "DRAM",
                [
                    "2026-08-28 09:30",
                    "2026-08-28 15:59",
                ],
            ),
        }

        def _fetch_history(
                ticker: str,
                include_dividends: bool,
                interval: str = "1d",
                dividend_mode: str = "price",
        ) -> pd.DataFrame:
            del include_dividends, dividend_mode
            if interval == "1m":
                return intraday_frames[ticker]
            return close_frame_for_ticker(ticker, dates=["2026-08-28", "2026-08-31"])

        with write_intraday_stores(intraday_frames) as tempdir:
            temp_root = Path(tempdir)

            with (
                patch.object(
                    pd.Timestamp,
                    "now",
                    return_value=pd.Timestamp("2026-08-31 16:00", tz="Asia/Shanghai"),
                ),
                patch(
                    "app.web.runtime.intraday_history_store_path_for",
                    side_effect=lambda ticker, interval="1m": temp_root / f"{ticker}.parquet",
                ),
                patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
                patch(
                    "app.web.runtime.refresh_recent_one_minute_store_with_yfinance",
                    side_effect=ValueError("Yahoo minute history is unavailable for DRAM."),
                ),
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
            ):
                response = create_app().test_client().get(
                    "/workspaces/prices?ticker=000660.KS&ticker=DRAM"
                    "&range=custom&period=1d&date=2026-08-31"
                )

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("Unable to load this workspace", html)
        self.assertIn(
            'id="exact_trading_date" name="trading_date" type="hidden" value="2026-08-31"',
            html,
        )
        self.assertIn('"2026-08-30 20:00"', html)

    def test_mixed_market_relative_one_day_starts_on_current_session_and_shows_overnight(self) -> None:
        intraday_frames = {
            "000660.KS": ohlc_frame_for_dates(
                "000660.KS",
                [
                    "2026-08-27 20:00",
                    "2026-08-28 02:30",
                    "2026-08-30 20:00",
                    "2026-08-31 02:30",
                ],
            ),
            "DRAM": ohlc_frame_for_dates(
                "DRAM",
                [
                    "2026-08-28 09:30",
                    "2026-08-28 15:59",
                ],
            ),
        }

        def _fetch_history(
                ticker: str,
                include_dividends: bool,
                interval: str = "1d",
                dividend_mode: str = "price",
        ) -> pd.DataFrame:
            del include_dividends, dividend_mode
            if interval == "1m":
                return intraday_frames[ticker]
            return close_frame_for_ticker(ticker, dates=["2026-08-28", "2026-08-31"])

        with write_intraday_stores(intraday_frames) as tempdir:
            with (
                patch.object(
                    pd.Timestamp,
                    "now",
                    return_value=pd.Timestamp("2026-08-31 16:00", tz="Asia/Shanghai"),
                ),
                patch(
                    "app.web.runtime.intraday_history_store_path_for",
                    side_effect=lambda ticker, interval="1m": Path(tempdir) / f"{ticker}.parquet",
                ),
                patch("app.web.runtime.has_compare_overnight_market_data_source", return_value=True),
                patch("app.web.runtime.is_one_minute_store_fresh", return_value=True),
                patch("app.web.runtime.refresh_one_minute_store"),
                patch(
                    "app.web.runtime.fetch_compare_one_day_extended_history",
                    side_effect=ValueError("Yahoo extended-hours data is unavailable for DRAM."),
                ),
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
            ):
                response = create_app().test_client().get(
                    "/workspaces/prices?ticker=000660.KS&ticker=DRAM&range=1d"
                )

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("Unable to load this workspace", html)
        self.assertIn("31 Aug 2026", html)
        self.assertNotIn("15 Jul 2026", html)
        self.assertIn('"2026-08-30 20:00"', html)
        self.assertIn('"2026-08-31 02:30"', html)
        self.assertIn('data-one-day-overnight-field', html)
        self.assertIn('data-overnight-source-ready="1"', html)
        self.assertNotIn(
            'id="include_overnight_hours" name="overnight" type="checkbox" value="1" disabled',
            html,
        )
        self.assertIn('"ticker": "DRAM"', html)

    def test_one_day_date_constraints_include_current_us_session_from_compare_fallback(self) -> None:
        stale_frames = {
            ticker: ohlc_frame_for_dates(
                ticker,
                ["2026-08-20 09:30", "2026-08-21 09:30"],
            )
            for ticker in ("AAPL", "MSFT")
        }
        current_frames = {
            ticker: ohlc_frame_for_dates(
                ticker,
                ["2026-08-24 04:00", "2026-08-24 05:00"],
            )
            for ticker in ("AAPL", "MSFT")
        }

        def _fetch_history(
                ticker: str,
                include_dividends: bool,
                interval: str = "1d",
                dividend_mode: str = "price",
        ) -> pd.DataFrame:
            del include_dividends, interval, dividend_mode
            return stale_frames[ticker]

        with (
            patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
            patch(
                "app.web.runtime.refresh_recent_one_minute_store_with_yfinance",
                side_effect=ValueError("Recent minute history is unavailable."),
            ),
            patch(
                "app.web.runtime.fetch_compare_one_day_extended_history",
                side_effect=lambda ticker, *, trading_date=None: current_frames[ticker],
            ) as compare_fallback_mock,
        ):
            response = create_app().test_client().get(
                "/api/date-constraints?view=prices&range=exact&period=1d"
                "&from=2026-08-24&to=2026-08-24"
                "&ticker=AAPL&ticker=MSFT"
            )

        payload = response.get_json()
        self.assertEqual(response.status_code, 200, payload)
        self.assertEqual(payload["adjusted_start"], "2026-08-24")
        self.assertEqual(payload["adjusted_end"], "2026-08-24")
        self.assertEqual(payload["max_date"], "2026-08-24")
        self.assertIn("2026-08-24", payload["trading_dates"])
        self.assertIsNone(payload["message"])
        self.assertEqual(compare_fallback_mock.call_count, 2)

    def test_one_day_date_constraints_include_requested_exact_day_fallback(self) -> None:
        stale_frames = {
            ticker: ohlc_frame_for_dates(
                ticker,
                ["2026-07-14 20:00", "2026-07-15 02:30"],
            )
            for ticker in ("000660.KS", "7709.HK")
        }
        exact_frames = {
            ticker: ohlc_frame_for_dates(
                ticker,
                ["2026-07-29 20:00", "2026-07-30 02:30"],
            )
            for ticker in ("000660.KS", "7709.HK")
        }

        with (
            patch(
                "app.web.runtime.fetch_history",
                side_effect=lambda ticker, *_args, **_kwargs: stale_frames[ticker],
            ),
            patch(
                "app.web.runtime.refresh_recent_one_minute_store_with_yfinance",
                side_effect=ValueError("Recent minute history is unavailable."),
            ),
            patch(
                "app.web.runtime.fetch_one_minute_history_for_trading_date",
                side_effect=lambda ticker, *_args, **_kwargs: exact_frames[ticker],
            ) as exact_day_fetch_mock,
        ):
            response = create_app().test_client().get(
                "/api/date-constraints?view=prices&range=exact&period=1d"
                "&from=2026-07-30&to=2026-07-30"
                "&ticker=000660.KS&ticker=7709.HK"
            )

        payload = response.get_json()
        self.assertEqual(response.status_code, 200, payload)
        self.assertEqual(payload["adjusted_start"], "2026-07-30")
        self.assertEqual(payload["adjusted_end"], "2026-07-30")
        self.assertEqual(payload["max_date"], "2026-07-30")
        self.assertIn("2026-07-30", payload["trading_dates"])
        self.assertEqual(exact_day_fetch_mock.call_count, 2)

    def test_ticker_comparison_market_cap_metric_accepts_ten_tickers_and_keeps_usd_new_york_base(self) -> None:
        daily_dates = pd.to_datetime(["2026-06-29", "2026-06-30", "2026-07-01"])
        tickers = [f"TICK{index}" for index in range(1, 11)]

        def _fetch_history(
                ticker: str,
                include_dividends: bool,
                interval: str = "1d",
                dividend_mode: str = "price",
        ) -> pd.DataFrame:
            del ticker, include_dividends, interval, dividend_mode
            return pd.DataFrame({"Date": daily_dates, "Close": [100.0, 101.0, 102.0]})

        def _build_market_cap_series(
                ticker: str,
                dataset: pd.DataFrame,
                *,
                color: str | None = None,
                **_kwargs,
        ) -> SeriesPayload:
            raw_dates = pd.to_datetime(dataset["Date"]).dt.strftime("%Y-%m-%d %H:%M").tolist()
            return SeriesPayload(
                ticker=ticker,
                dates=pd.to_datetime(dataset["Date"]).dt.strftime("%-d %b %Y").tolist(),
                raw_dates=raw_dates,
                normalized_returns=[None] * len(raw_dates),
                color=color,
                market_caps=[1_000_000.0] * len(raw_dates),
                market_cap_currency="USD",
            )

        query = "&".join(f"ticker={ticker}" for ticker in tickers)
        date_display_settings = DateDisplaySettings(full_date_format="yyyy_mmm_dd")
        with (
            patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
            patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
            patch("app.web.runtime.build_market_cap_series_payload", side_effect=_build_market_cap_series),
            patch("app.web.runtime.load_date_display_settings", return_value=date_display_settings),
            patch("app.services.analysis.presentation.load_date_display_settings", return_value=date_display_settings),
        ):
            client = create_app().test_client()
            response = client.get(
                f"/workspaces/prices?metric=market-cap&{query}&range=exact&period=5y&from=2026-06-29&to=2026-07-01"
            )
            price_response = client.get(
                f"/workspaces/prices?{query}&range=exact&period=5y&from=2026-06-29&to=2026-07-01"
            )

        html = response.get_data(as_text=True)
        state_match = re.search(
            r'<script id="worthward_state" type="application/json">(.*?)</script>',
            html,
            re.DOTALL,
        )
        self.assertEqual(response.status_code, 200)
        self.assertIsNotNone(state_match)
        state = json.loads(unescape(state_match.group(1)))
        self.assertEqual(len(state["chart"]["series"]), 10)
        self.assertEqual(state["constraints"]["maxTickers"], 10)
        self.assertEqual(state["comparisonMetric"], "market-cap")
        self.assertEqual(state["base"], {"currency": "USD", "timezone": "America/New_York"})
        self.assertEqual(
            re.findall(r'<input[^>]+name="ticker"[^>]+value="([^"]*)"', html),
            tickers,
        )
        self.assertIn(">2026 Jun 29</span>", html)
        self.assertIn(">2026 Jul 01</span>", html)
        self.assertNotIn(">2026-06-29</span>", html)
        self.assertNotIn(">2026-07-01</span>", html)
        self.assertIn('data-comparison-metric-field', html)
        self.assertIn('value="market-cap" checked', html)

        price_html = price_response.get_data(as_text=True)
        price_state_match = re.search(
            r'<script id="worthward_state" type="application/json">(.*?)</script>',
            price_html,
            re.DOTALL,
        )
        self.assertEqual(price_response.status_code, 200)
        self.assertIsNotNone(price_state_match)
        price_state = json.loads(unescape(price_state_match.group(1)))
        self.assertEqual(len(price_state["chart"]["series"]), 5)
        self.assertEqual(price_state["constraints"]["maxTickers"], 5)
        self.assertEqual(price_state["comparisonMetric"], "price")
        self.assertEqual(
            re.findall(r'<input[^>]+name="ticker"[^>]+value="([^"]*)"', price_html),
            tickers[:5],
        )
        self.assertIn('value="price" checked', price_html)

    def test_market_cap_legacy_path_redirects_to_the_canonical_metric_url(self) -> None:
        client = create_app().test_client()
        response = client.get(
            "/workspaces/market-caps?ticker=AAPL&ticker=NVDA&range=exact&period=1d"
            "&from=2026-07-30&to=2026-07-30&overnight=1&metric=price",
            follow_redirects=False,
        )
        bare_response = client.get("/workspaces/market-caps", follow_redirects=False)

        self.assertEqual(response.status_code, 302)
        location = urlsplit(response.headers["Location"])
        self.assertEqual(location.path, "/workspaces/prices")
        self.assertEqual(
            parse_qs(location.query),
            {
                "ticker": ["AAPL", "NVDA"],
                "range": ["exact"],
                "period": ["1d"],
                "from": ["2026-07-30"],
                "to": ["2026-07-30"],
                "overnight": ["1"],
                "metric": ["market-cap"],
            },
        )
        self.assertEqual(bare_response.status_code, 302)
        self.assertEqual(bare_response.headers["Location"], "/workspaces/prices?metric=market-cap")

    def test_root_legacy_market_cap_view_uses_the_canonical_metric_url(self) -> None:
        client = create_app().test_client()
        response = client.get(
            "/?view=market-caps&metric=price&ticker=AAPL&ticker=NVDA&range=exact"
            "&period=1d&from=2026-07-30&to=2026-07-30&overnight=1",
            follow_redirects=False,
        )

        self.assertEqual(response.status_code, 302)
        location = urlsplit(response.headers["Location"])
        self.assertEqual(location.path, "/workspaces/prices")
        self.assertEqual(
            parse_qs(location.query),
            {
                "ticker": ["AAPL", "NVDA"],
                "range": ["exact"],
                "period": ["1d"],
                "from": ["2026-07-30"],
                "to": ["2026-07-30"],
                "overnight": ["1"],
                "metric": ["market-cap"],
            },
        )

    def test_ticker_comparison_metric_controls_and_headings_are_translated(self) -> None:
        client = create_app().test_client()
        with patch(
            "app.web.runtime.load_language_settings",
            return_value=LanguageSettings(language="zh_hans_cn"),
        ):
            price_response = client.get("/workspaces/prices?ticker=AAPL&ticker=NVDA")
            market_cap_response = client.get(
                "/workspaces/prices?metric=market-cap&ticker=AAPL&ticker=NVDA"
            )

        price_html = price_response.get_data(as_text=True)
        market_cap_html = market_cap_response.get_data(as_text=True)
        self.assertEqual(price_response.status_code, 200)
        self.assertIn(">比较</label>", price_html)
        self.assertIn(">价格</span>", price_html)
        self.assertIn(">市值</span>", price_html)
        self.assertIn(">价格历史</h2>", price_html)
        self.assertEqual(market_cap_response.status_code, 200)
        self.assertIn(">市值历史</h2>", market_cap_html)

    def test_price_page_keeps_the_chips_switch_mounted_for_metric_hydration(self) -> None:
        client = create_app().test_client()
        with (
            patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
            patch("app.web.runtime.fetch_history", side_effect=lambda ticker, *args, **kwargs: close_frame_for_ticker(ticker)),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.build_market_cap_series_payload", side_effect=lambda ticker, dataset, **kwargs: SeriesPayload(
                ticker=ticker, dates=["26 Mar 2026", "27 Mar 2026"],
                raw_dates=["2026-03-26", "2026-03-27"], normalized_returns=[0.0, 1.0],
                market_caps=[1_000_000.0, 1_010_000.0], market_cap_currency="USD",
            )),
        ):
            price_response = client.get("/workspaces/prices?ticker=AAPL&ticker=NVDA&chips=1")
            market_cap_response = client.get(
                "/workspaces/prices?metric=market-cap&ticker=AAPL&ticker=NVDA&chips=1"
            )

        price_html = price_response.get_data(as_text=True)
        market_cap_html = market_cap_response.get_data(as_text=True)
        self.assertEqual(price_response.status_code, 200)
        self.assertRegex(
            price_html,
            r'id="show_chips" name="chips" type="checkbox" value="1"\s+checked',
        )
        self.assertIn('<span class="switch-label">Position distribution</span>', price_html)
        self.assertIn('data-chips-chart-region', price_html)
        self.assertIn('"comparisonChips": true', price_html)
        self.assertRegex(price_html, r'data-chips-heading="Chip distribution"[^>]*>Price history</h2>')
        self.assertEqual(market_cap_response.status_code, 200)
        self.assertRegex(
            market_cap_html,
            r'<div class="field field-checkbox field-switch comparison-chips-field" data-chips-field hidden>',
        )
        self.assertRegex(
            market_cap_html,
            r'id="show_chips" name="chips" type="checkbox" value="1" disabled="" data-chips-input=""',
        )
        self.assertNotRegex(
            market_cap_html,
            r'id="show_chips" name="chips" type="checkbox" value="1"\s+checked',
        )
        self.assertNotIn('data-chips-chart-region', market_cap_html)
        self.assertIn('"comparisonChips": false', market_cap_html)

    def test_chips_api_returns_ordered_range_bounded_longbridge_ohlcv(self) -> None:
        settings = BrokerSettings(selected_broker="longbridge", longbridge_auth_mode="cli_oauth")
        fetch_calls: list[tuple[str, object]] = []

        def fetch_daily(ticker: str, _settings: BrokerSettings, since: object = None) -> pd.DataFrame:
            fetch_calls.append((ticker, since))
            offset = 0 if ticker == "AAPL" else 100
            return pd.DataFrame({
                "Date": pd.to_datetime(["2025-12-31", "2026-01-02", "2026-01-05", "2026-01-06"]),
                "Open": [99 + offset, 100 + offset, 102 + offset, 104 + offset],
                "High": [101 + offset, 103 + offset, 105 + offset, 107 + offset],
                "Low": [98 + offset, 99 + offset, 101 + offset, 103 + offset],
                "Close": [100 + offset, 102 + offset, 104 + offset, 106 + offset],
                "Volume": [900, 1_000, 1_200, 1_400],
            })

        with (
            patch("app.web.runtime.load_broker_settings", return_value=settings),
            patch("app.web.runtime.has_longbridge_market_data_source", return_value=True),
            patch("app.web.runtime.fetch_longbridge_daily_history", side_effect=fetch_daily),
            patch("app.web.runtime.fetch_longbridge_trade_stats") as fetch_stats,
            patch("app.web.runtime.time.sleep") as sleep,
        ):
            response = create_app().test_client().get(
                "/api/compare/chips?ticker=AAPL&ticker=NVDA&from=2026-01-02&to=2026-01-05"
            )

        payload = response.get_json()
        self.assertEqual(response.status_code, 200, payload)
        self.assertTrue(payload["success"])
        self.assertEqual([item["ticker"] for item in payload["series"]], ["AAPL", "NVDA"])
        self.assertEqual([item["source"] for item in payload["series"]], [
            "longbridge-daily-ohlcv",
            "longbridge-daily-ohlcv",
        ])
        self.assertEqual([row["t"] for row in payload["series"][0]["ohlcv"]], [
            "2026-01-02 00:00",
            "2026-01-05 00:00",
        ])
        self.assertEqual(payload["series"][0]["ohlcv"][1]["v"], 1_200.0)
        self.assertNotIn("circulatingShares", payload["series"][0])
        self.assertNotIn("shareBasis", payload["series"][0])
        self.assertEqual([ticker for ticker, _since in fetch_calls], ["AAPL", "NVDA"])
        self.assertTrue(all(str(since).startswith("2026-01-02") for _ticker, since in fetch_calls))
        fetch_stats.assert_not_called()
        sleep.assert_called_once_with(1.05)

    def test_chips_api_does_not_substitute_trade_stats_for_multi_day_ohlcv(self) -> None:
        settings = BrokerSettings(selected_broker="longbridge", longbridge_auth_mode="cli_oauth")
        with (
            patch("app.web.runtime.load_broker_settings", return_value=settings),
            patch("app.web.runtime.has_longbridge_market_data_source", return_value=True),
            patch(
                "app.web.runtime.fetch_longbridge_daily_history",
                side_effect=ValueError("Daily history is unavailable."),
            ),
            patch("app.web.runtime.fetch_longbridge_trade_stats") as fetch_stats,
            patch("app.web.runtime.time.sleep"),
        ):
            response = create_app().test_client().get(
                "/api/compare/chips?ticker=AAPL&ticker=NVDA&from=2026-01-02&to=2026-01-05"
            )

        payload = response.get_json()
        self.assertEqual(response.status_code, 502, payload)
        self.assertFalse(payload["success"])
        self.assertEqual(set(payload["errors"]), {"AAPL", "NVDA"})
        fetch_stats.assert_not_called()

    def test_chips_api_prefers_bounded_daily_ohlcv_for_one_historical_day(self) -> None:
        settings = BrokerSettings(selected_broker="longbridge", longbridge_auth_mode="cli_oauth")
        daily = pd.DataFrame({
            "Date": pd.to_datetime(["2026-01-05"]),
            "Open": [100.0],
            "High": [103.0],
            "Low": [99.0],
            "Close": [102.0],
            "Volume": [1_200.0],
        })
        with (
            patch("app.web.runtime.load_broker_settings", return_value=settings),
            patch("app.web.runtime.has_longbridge_market_data_source", return_value=True),
            patch("app.web.runtime.fetch_longbridge_daily_history", return_value=daily) as fetch_daily,
            patch("app.web.runtime.fetch_longbridge_trade_stats") as fetch_stats,
            patch("app.web.runtime.time.sleep"),
        ):
            response = create_app().test_client().get(
                "/api/compare/chips?ticker=AAPL&ticker=NVDA&from=2026-01-05&to=2026-01-05"
            )

        payload = response.get_json()
        self.assertEqual(response.status_code, 200, payload)
        self.assertEqual(
            [item["source"] for item in payload["series"]],
            ["longbridge-daily-ohlcv", "longbridge-daily-ohlcv"],
        )
        self.assertEqual(
            [item["ohlcv"][0]["t"] for item in payload["series"]],
            ["2026-01-05 00:00", "2026-01-05 00:00"],
        )
        self.assertEqual(fetch_daily.call_count, 2)
        fetch_stats.assert_not_called()

    def test_chips_api_prefers_ordered_longbridge_trade_stats(self) -> None:
        settings = BrokerSettings(selected_broker="longbridge", longbridge_auth_mode="cli_oauth")

        def fetch_stats(ticker: str, _settings: BrokerSettings) -> dict[str, object]:
            return {
                "symbol": f"{ticker}.US",
                "statistics": {"average_price": 100.0},
                "trades": [{"price": 100.0, "buy": 1.0, "neutral": 2.0, "sell": 3.0}],
            }

        with (
            patch("app.web.runtime.load_broker_settings", return_value=settings),
            patch("app.web.runtime.has_longbridge_market_data_source", return_value=True),
            patch("app.web.runtime.fetch_longbridge_daily_history") as fetch_daily,
            patch("app.web.runtime.fetch_longbridge_trade_stats", side_effect=fetch_stats),
            patch("app.web.runtime.time.sleep"),
        ):
            response = create_app().test_client().get(
                "/api/compare/chips?ticker=AAPL&ticker=NVDA"
            )

        payload = response.get_json()
        self.assertEqual(response.status_code, 200, payload)
        self.assertTrue(payload["success"])
        self.assertEqual([item["ticker"] for item in payload["series"]], ["AAPL", "NVDA"])
        self.assertEqual(payload["series"][0]["source"], "longbridge-trade-stats")
        self.assertEqual(payload["series"][0]["trades"][0]["sell"], 3.0)
        fetch_daily.assert_not_called()

    def test_price_page_hides_overnight_for_korean_and_hong_kong_tickers(self) -> None:
        intraday_frames = {
            "000660.KS": ohlc_frame_for_dates(
                "000660.KS",
                ["2026-07-12 20:00", "2026-07-13 02:30"],
            ),
            "7709.HK": ohlc_frame_for_dates(
                "7709.HK",
                ["2026-07-12 21:30", "2026-07-13 03:59"],
            ),
            "SKHY": ohlc_frame_for_dates(
                "SKHY",
                ["2026-07-12 20:00", "2026-07-13 04:00", "2026-07-13 19:55"],
            ),
        }
        def fetch_history_for_test(ticker: str, *_args, interval: str = "1d", **_kwargs) -> pd.DataFrame:
            if interval == "1m":
                return intraday_frames[ticker]
            return close_frame_for_ticker(ticker)

        with write_intraday_stores(intraday_frames) as tempdir:
            with (
                patch(
                    "app.web.runtime.intraday_history_store_path_for",
                    side_effect=lambda ticker, interval="1m": Path(tempdir) / f"{ticker}.parquet",
                ),
                patch("app.web.runtime.has_compare_overnight_market_data_source", return_value=True),
                patch(
                    "app.web.runtime.fetch_compare_one_day_overnight_history",
                    return_value=intraday_frames["SKHY"],
                ) as broker_overnight_mock,
                patch("app.web.runtime.refresh_recent_one_minute_store_with_yfinance") as refresh_intraday_mock,
                patch("app.web.runtime.refresh_one_minute_store") as refresh_target_mock,
                patch("app.web.runtime.fetch_one_minute_history_for_trading_date") as exact_day_fetch_mock,
                patch("app.web.runtime.fetch_history", side_effect=fetch_history_for_test),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
            ):
                response = create_app().test_client().get(
                    "/workspaces/prices?ticker=000660.KS&ticker=7709.HK&range=exact&period=1d"
                    "&trading_date=2026-07-13&overnight=1"
                )

        html = response.get_data(as_text=True)
        ticker_inputs = re.findall(r'<input[^>]+name="ticker"[^>]+value="([^"]*)"', html)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(ticker_inputs, ["000660.KS", "7709.HK"])
        self.assertRegex(
            html,
            r'data-one-day-overnight-field[^>]+data-overnight-source-ready="0"[^>]+hidden',
        )
        self.assertNotIn('id="include_overnight_hours" name="overnight" type="checkbox" value="1" checked', html)
        self.assertIn('data-overnight-source-policy="longbridge"', html)
        self.assertNotIn('data-ticker="SKHY"', html)
        self.assertNotIn("SKHYV", html)
        refresh_intraday_mock.assert_not_called()
        refresh_target_mock.assert_not_called()
        exact_day_fetch_mock.assert_not_called()
        broker_overnight_mock.assert_not_called()

    def test_live_compare_api_ignores_overnight_for_korean_and_hong_kong_tickers(self) -> None:
        intraday_frames = {
            "000660.KS": ohlc_frame_for_dates(
                "000660.KS",
                ["2026-07-13 20:00", "2026-07-14 02:30"],
            ),
            "7709.HK": ohlc_frame_for_dates(
                "7709.HK",
                ["2026-07-13 21:30", "2026-07-14 03:59"],
            ),
            "SKHY": ohlc_frame_for_dates(
                "SKHY",
                ["2026-07-13 20:00", "2026-07-14 04:40"],
            ),
        }
        intraday_frames["SKHY"].attrs["market_data_source"] = "yfinance_extended"
        intraday_frames["SKHY"].attrs["provider_ticker"] = "SKHYV"

        def fetch_history_for_test(ticker: str, *_args, interval: str = "1d", **_kwargs) -> pd.DataFrame:
            if interval == "1m":
                return intraday_frames[ticker]
            return close_frame_for_ticker(ticker)

        with write_intraday_stores(intraday_frames) as tempdir:
            with (
                patch(
                    "app.web.runtime.intraday_history_store_path_for",
                    side_effect=lambda ticker, interval="1m": Path(tempdir) / f"{ticker}.parquet",
                ),
                patch("app.web.runtime.has_compare_overnight_market_data_source", return_value=True),
                patch(
                    "app.web.runtime.fetch_compare_one_day_overnight_history",
                    return_value=intraday_frames["SKHY"],
                ) as broker_overnight_mock,
                patch("app.web.runtime.fetch_history", side_effect=fetch_history_for_test),
                patch("app.web.runtime.refresh_one_minute_store"),
            ):
                response = create_app().test_client().get(
                    "/api/compare/live?ticker=000660.KS&ticker=7709.HK&period=1d"
                    "&axis_date=2026-07-14&live_date=2026-07-14&overnight=1&refresh=0"
                )

        payload = response.get_json()
        self.assertEqual(response.status_code, 200, payload)
        self.assertTrue(payload["success"])
        self.assertEqual(set(payload["sources"]), {"000660.KS", "7709.HK"})
        self.assertEqual(
            {item["ticker"] for item in payload["series"]},
            {"000660.KS", "7709.HK"},
        )
        broker_overnight_mock.assert_not_called()

    def test_relative_live_compare_ignores_client_date_and_publishes_server_date(self) -> None:
        intraday_frames = {
            ticker: ohlc_frame_for_dates(
                ticker,
                [
                    "2026-08-25 09:30",
                    "2026-08-25 15:59",
                    "2026-08-26 09:30",
                    "2026-08-26 15:59",
                    "2026-08-27 09:30",
                    "2026-08-27 15:59",
                ],
            )
            for ticker in ("QQQ", "AAPL")
        }

        def _fetch_history(ticker: str, *_args: object, **kwargs: object) -> pd.DataFrame:
            if kwargs.get("interval") == "1m":
                return intraday_frames[ticker]
            return close_frame_for_dates(
                ["2026-08-25", "2026-08-26", "2026-08-27"], [101, 103, 105], dividends=[5, 10.3, 0],
            )

        with write_intraday_stores(intraday_frames) as temp_dir:
            with (
                patch.object(
                    pd.Timestamp,
                    "now",
                    return_value=pd.Timestamp("2026-08-27 12:00", tz="Asia/Shanghai"),
                ),
                patch(
                    "app.web.runtime.intraday_history_store_path_for",
                    side_effect=lambda ticker, interval="1m": Path(temp_dir) / f"{ticker}.parquet",
                ),
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch("app.web.runtime.refresh_one_minute_store") as refresh_mock,
            ):
                client = create_app().test_client()
                for query, position in (("", 115.3), ("&dividends=1", 115.5), ("&return=price", 105)):
                    with self.subTest(query=query):
                        response = client.get(
                            "/api/compare/live?ticker=QQQ&ticker=AAPL&period=3d"
                            f"&axis_date=2026-08-25&live_date=not-a-date&refresh=0{query}"
                        )
                        payload = response.get_json()
                        self.assertEqual(response.status_code, 200, payload)
                        self.assertEqual(payload["renderedRange"], {"start": "2026-08-25", "end": "2026-08-27"})
                        self.assertTrue(all(item["distribution_provisional"] for item in payload["performanceItems"]))
                        self.assertTrue(all(item["distribution_source"] == "local" for item in payload["performanceItems"]))
                        self.assertFalse(any(item["is_dividend_yield_winner"] for item in payload["performanceItems"]))
                        if query != "&return=price":
                            self.assertFalse(any(item["is_winner"] for item in payload["performanceItems"]))
                        series = payload["series"][0]
                        expected = round((position / 99.5 - 1) * 100, 4)
                        self.assertEqual([v for v in series["normalized_returns"] if v is not None][-1], expected)
                        self.assertEqual(payload["performanceItems"][0]["ending_return"], expected)

        payload = response.get_json()
        self.assertEqual(response.status_code, 200, payload)
        self.assertTrue(payload["success"])
        self.assertEqual(payload["liveDate"], "2026-08-27")
        self.assertEqual(payload["currentComparisonDate"], "2026-08-27")
        refresh_mock.assert_not_called()

    def test_live_compare_api_uses_exact_yahoo_fallback_for_missing_korean_current_day(self) -> None:
        reference_frames = {
            "000660.KS": ohlc_frame_for_dates(
                "000660.KS",
                ["2026-07-15 00:00", "2026-07-15 02:00"],
            ),
            "7709.HK": ohlc_frame_for_dates(
                "7709.HK",
                ["2026-07-15 00:00", "2026-07-15 02:00"],
            ),
        }
        live_frames = {
            "000660.KS": ohlc_frame_for_dates(
                "000660.KS",
                ["2026-07-23 00:00", "2026-07-23 02:00"],
            ),
            "7709.HK": ohlc_frame_for_dates(
                "7709.HK",
                ["2026-07-23 00:00", "2026-07-23 02:00"],
            ),
        }
        for frame in live_frames.values():
            frame.attrs["market_data_source"] = "yahoo_chart_exact"

        def fetch_history_for_test(ticker: str, *_args: object, **_kwargs: object) -> pd.DataFrame:
            return reference_frames[ticker]

        local_frames = {
            "000660.KS": reference_frames["000660.KS"],
            "7709.HK": pd.concat(
                [reference_frames["7709.HK"], live_frames["7709.HK"]],
                ignore_index=True,
            ),
        }
        with write_intraday_stores(local_frames) as tempdir:
            with (
                patch(
                    "app.web.runtime.intraday_history_store_path_for",
                    side_effect=lambda ticker, interval="1m": Path(tempdir) / f"{ticker}.parquet",
                ),
                patch("app.web.runtime.fetch_history", side_effect=fetch_history_for_test),
                patch(
                    "app.web.runtime.refresh_one_minute_store",
                    side_effect=AssertionError("The isolated API test must not refresh remote data."),
                ),
                patch(
                    "app.web.runtime.fetch_one_minute_history_for_trading_date",
                    side_effect=lambda ticker, *_args, **_kwargs: live_frames[ticker],
                ) as exact_day_fetch_mock,
            ):
                response = create_app().test_client().get(
                    "/api/compare/live?ticker=000660.KS&ticker=7709.HK&period=1d"
                    "&axis_date=2026-07-15&live_date=2026-07-23&refresh=0"
                )

        payload = response.get_json()
        self.assertEqual(response.status_code, 200, payload)
        self.assertTrue(payload["success"])
        self.assertEqual(payload["sources"]["000660.KS"], "yahoo_chart_exact")
        exact_day_fetch_mock.assert_called_once()
        self.assertEqual(exact_day_fetch_mock.call_args.args[0], "000660.KS")
        korean_series = next(item for item in payload["series"] if item["ticker"] == "000660.KS")
        self.assertTrue(any(value is not None for value in korean_series["prices"]))

    def test_live_compare_api_maps_current_display_date_to_each_market_timezone(self) -> None:
        reference_frames = {
            "000660.KS": ohlc_frame_for_dates(
                "000660.KS",
                ["2026-07-13 20:00", "2026-07-14 02:30"],
            ),
            "QQQ": ohlc_frame_for_dates(
                "QQQ",
                ["2026-07-14 09:30", "2026-07-14 15:59"],
            ),
        }
        live_frames = {
            "000660.KS": ohlc_frame_for_dates(
                "000660.KS",
                ["2026-08-26 20:00", "2026-08-27 02:30"],
            ),
            "QQQ": ohlc_frame_for_dates(
                "QQQ",
                ["2026-08-26 09:30", "2026-08-26 15:59"],
            ),
        }
        local_frames = {
            ticker: pd.concat([reference_frames[ticker], live_frames[ticker]], ignore_index=True)
            for ticker in reference_frames
        }

        def _fetch_history(ticker: str, *_args: object, **_kwargs: object) -> pd.DataFrame:
            return local_frames[ticker]

        with write_intraday_stores(local_frames) as tempdir:
            with (
                patch(
                    "app.web.runtime.intraday_history_store_path_for",
                    side_effect=lambda ticker, interval="1m": Path(tempdir) / f"{ticker}.parquet",
                ),
                patch(
                    "app.web.runtime.fetch_compare_one_day_extended_history",
                    side_effect=ValueError("The isolated test uses local market-date caches."),
                ),
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch("app.web.runtime.refresh_one_minute_store"),
                patch.object(
                    pd.Timestamp,
                    "now",
                    return_value=pd.Timestamp("2026-08-27 12:00", tz="Asia/Shanghai"),
                ),
            ):
                response = create_app().test_client().get(
                    "/api/compare/live?ticker=000660.KS&ticker=QQQ&period=1d"
                    "&axis_date=2026-07-14&live_date=2026-08-27&refresh=0"
                )

                prior = create_app().test_client().get(
                    "/api/compare/live?ticker=000660.KS&ticker=QQQ&period=1d"
                    "&axis_date=2026-07-14&live_date=2026-07-14&refresh=0"
                )

        # Both local listings are usable on a day with coverage in both markets.
        self.assertEqual(prior.status_code, 200)
        prior_payload = prior.get_json()
        self.assertEqual(prior_payload["sources"], {"000660.KS": "local", "QQQ": "local"})
        for item in prior_payload["series"]:
            self.assertTrue(any(value is not None for value in item["prices"]), item["ticker"])

        payload = response.get_json()
        self.assertEqual(response.status_code, 200, payload)
        self.assertTrue(payload["success"])
        self.assertEqual(payload["liveDate"], "2026-08-27")
        self.assertEqual(payload["sources"], {"000660.KS": "local", "QQQ": "pending"})
        # Yesterday's US trades must not be relabeled as today's prices while
        # the Korean market is open and the US market has yet to open.
        korean, us = payload["series"]
        self.assertEqual(payload["axisDate"], "2026-08-27")
        self.assertEqual(korean["raw_dates"], us["raw_dates"])
        self.assertTrue(any(value is not None for value in korean["prices"]))
        self.assertTrue(all(value is None for value in us["prices"]))
        self.assertIn("2026-08-26 20:00", korean["raw_dates"])
        self.assertNotIn("2026-08-26 09:30", us["raw_dates"])

    def test_prices_automatic_overnight_respects_source_and_explicit_opt_out(self) -> None:
        today = "2026-12-18"

        def history(ticker, **kwargs):
            return ohlc_frame_for_dates(ticker, ["2026-12-17 21:01", "2026-12-18 09:30"])

        with (
            patch.object(pd.Timestamp, "now", return_value=pd.Timestamp("2026-12-18 14:00-05:00")),
            patch("app.web.runtime.has_compare_overnight_market_data_source", return_value=True) as source,
            patch("app.web.runtime.fetch_compare_one_day_overnight_history", side_effect=history) as overnight,
            patch("app.web.runtime.fetch_compare_one_day_extended_history", side_effect=history),
            patch("app.web.runtime.fetch_history", side_effect=lambda ticker, *a, **kw: close_frame_for_ticker(ticker)),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
        ):
            client = create_app().test_client()
            base = "/workspaces/prices?ticker=AAPL&ticker=MSFT&range=1d"
            for available, choice, expected in (
                (True, "", True), (True, "&overnight=0", False),
                (True, "&overnight=0&overnight=1", True), (False, "", False),
            ):
                with self.subTest(source=available, choice=choice):
                    source.return_value = available
                    overnight.reset_mock()
                    response = client.get(base + choice)
                    self.assertEqual(response.status_code, 200)
                    html = response.get_data(as_text=True)
                    self.assertIn(f'data-price-compare-overnight="{int(expected)}"', html)
                    self.assertIn(f'data-price-compare-trading-date="{today}"', html)
                    self.assertEqual(overnight.called, expected)

    def test_all_us_one_day_overnight_uses_exchange_date_across_both_midnights(self) -> None:
        tickers = ("QQQ", "AAPL")
        bars = [
            "2026-12-04 19:55", "2026-12-06 21:03", "2026-12-07 09:30",
            "2026-12-07 09:32", "2026-12-07 11:03", "2026-12-07 19:59",
        ]
        history = {ticker: ohlc_frame_for_dates(ticker, bars) for ticker in tickers}
        query = "ticker=QQQ&ticker=AAPL&overnight=1"
        for at, expected in (
            ("2026-12-06 21:05-05:00", bars[1:2]),
            ("2026-12-08 00:05+08:00", bars[1:5]),
        ):
            with (
                self.subTest(reference=at),
                patch.object(pd.Timestamp, "now", return_value=pd.Timestamp(at)),
                patch("app.web.runtime.has_compare_overnight_market_data_source", return_value=True),
                patch(
                    "app.web.runtime.fetch_compare_one_day_overnight_history",
                    side_effect=lambda ticker, **kwargs: history[ticker],
                ) as overnight_fetch,
                patch(
                    "app.web.runtime.fetch_history",
                    side_effect=lambda ticker, *args, **kwargs: close_frame_for_ticker(ticker),
                ),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
            ):
                client = create_app().test_client()
                api = client.get(f"/api/compare/live?{query}&period=1d&refresh=0")
                page = client.get(
                    f"/workspaces/prices?{query}&range=exact&period=1d&trading_date=2026-12-07"
                )
                self.assertEqual(api.status_code, 200, api.get_json())
                self.assertEqual(page.status_code, 200)
                live = api.get_json()
                self.assertEqual(live["currentComparisonDate"], "2026-12-07")
                self.assertEqual(live["liveDate"], "2026-12-07")
                self.assertTrue(live["liveSessionActive"])
                match = re.search(
                    r'<script id="worthward_state" type="application/json">(.*?)</script>',
                    page.get_data(as_text=True),
                    re.DOTALL,
                )
                self.assertIsNotNone(match)
                state = json.loads(unescape(match.group(1)))
                self.assertEqual(state["comparisonCurrentDate"], "2026-12-07")
                self.assertEqual(state["chart"]["tradingDate"], "2026-12-07")
                self.assertEqual(
                    {str(call.kwargs["trading_date"]) for call in overnight_fetch.call_args_list},
                    {"2026-12-07"},
                )
                for series in (*live["series"], *state["chart"]["series"]):
                    self.assertEqual([
                        bar["t"] for bar in series["ohlcv"]
                        if bar["c"] is not None and not bar["synthetic"]
                    ], expected)
                    self.assertEqual(
                        max(bar["t"] for bar in series["ohlcv"] if bar["c"] is not None),
                        expected[-1],
                    )

    def test_one_day_us_windows_respect_nyse_holiday_and_early_close(self) -> None:
        from app.services.analysis.comparisons import one_day_compare_market_windows

        self.assertEqual(one_day_compare_market_windows(
            "HSBC", "2026-11-26", include_extended_hours=True, include_overnight=True
        ), [])
        windows = one_day_compare_market_windows(
            "HSBC", "2026-11-27", include_extended_hours=True, include_overnight=True
        )
        self.assertEqual(windows[-1], (
            pd.Timestamp("2026-11-27 04:00"), pd.Timestamp("2026-11-27 16:59")
        ))

    def test_one_day_price_page_keeps_new_us_listing_pending_before_first_quote(self) -> None:
        def _fetch_history(
            ticker: str,
            include_dividends: bool,
            interval: str = "1d",
            dividend_mode: str = "reinvest",
        ) -> pd.DataFrame:
            del include_dividends, dividend_mode
            if interval == "1m":
                raise AssertionError("Relative 1d should use the local 1m store.")
            return close_frame_for_ticker(ticker)

        current_us_day = pd.Timestamp.now(tz="America/New_York").strftime("%Y-%m-%d")
        established = pd.DataFrame(
            {
                "Date": pd.to_datetime([f"{current_us_day} 09:30", f"{current_us_day} 15:59"]),
                "Open": [100.0, 101.0],
                "High": [101.0, 102.0],
                "Low": [99.0, 100.0],
                "Close": [100.5, 101.5],
            }
        )
        with write_intraday_stores({"QQQ": established}) as tempdir:
            with (
                patch(
                    "app.web.runtime.intraday_history_store_path_for",
                    side_effect=lambda ticker, interval="1m": Path(tempdir) / f"{ticker}.parquet",
                ),
                patch("app.web.runtime.refresh_one_minute_store"),
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
            ):
                response = create_app().test_client().get(
                    "/workspaces/prices?ticker=QQQ&ticker=SKHYV&period=1d"
                )

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("do not share", html)
        self.assertIn('"ticker": "SKHYV"', html)
        self.assertIn('"prices": [null', html)
        self.assertIn('data-ticker="SKHYV"', html)

    def test_six_month_compare_keeps_established_history_before_new_listing(self) -> None:
        def _fetch_history(
            ticker: str,
            include_dividends: bool,
            interval: str = "1d",
            dividend_mode: str = "reinvest",
        ) -> pd.DataFrame:
            del include_dividends, interval, dividend_mode
            if ticker == "SNDK":
                return pd.DataFrame(
                    {
                        "Date": pd.to_datetime(["2026-06-16", "2026-07-10"]),
                        "Close": [50.0, 48.0],
                    }
                )
            return pd.DataFrame(
                {
                    "Date": pd.to_datetime(["2026-01-10", "2026-06-16", "2026-07-10"]),
                    "Close": [100.0, 110.0, 105.0],
                }
            )

        with (
            patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
            patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
        ):
            response = create_app().test_client().get(
                "/workspaces/compare?ticker=DRAM&ticker=MU&ticker=STX&ticker=SNDK&period=6mo"
            )

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn("10 Jan 2026 - 10 Jul 2026", html)
        self.assertIn('value="6mo" selected', html)

    def test_return_comparison_uses_the_first_visible_close_and_only_later_distributions(self) -> None:
        dates = ["2025-12-01", "2026-01-05", "2026-01-14", "2026-02-17", "2026-04-14", "2026-07-14"]
        history = close_frame_for_dates(
            dates, [105, 110, 100, 80, 100, 90], dividends=[0, 25, 5, 8, 4, 0],
        )

        def fetch(ticker, include_dividends, *, dividend_mode, **kwargs):
            return market_data.select_price_series(history, include_dividends, dividend_mode)

        with (
            patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
            patch("app.web.runtime.fetch_history", side_effect=fetch),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
        ):
            client = create_app().test_client()
            for selection in ("range=6mo", "range=custom&from=2026-01-14&to=2026-07-14"):
                for mode, returns in (
                    ("&return=price", [0, -20, 0, -10]),
                    ("", [0, -12, 12, 2]),
                    ("&dividends=1", [0, -12, 14.4, 2.96]),
                ):
                    with self.subTest(selection=selection, mode=mode):
                        response = client.get(f"/workspaces/compare?ticker=QQQ&ticker=QQQI&{selection}{mode}")
                        html = response.get_data(as_text=True)
                        self.assertEqual(response.status_code, 200)
                        state = json.loads(re.search(
                            r'<script id="worthward_state" type="application/json">(.*?)</script>', html, re.S
                        ).group(1))
                        series = state["chart"]["series"]
                        self.assertEqual(len(series), 2)
                        for item in series:
                            self.assertEqual(item["normalized_returns"], returns)
                            self.assertEqual(item["prices"], [100, 80, 100, 90])
                        self.assertIn(f'data-numeric-display-value="{returns[-1]:.2f}%"', html)
                        self.assertIn('data-numeric-display-value="46.67%"', html)

    def test_first_daily_close_draws_a_baseline_without_a_performance_result(self) -> None:
        dates = ["2025-11-19", "2026-11-18", "2026-11-19"]
        frames = {
            "QQQ": close_frame_for_dates(dates, [100.0, 95.0, 90.0]),
            "JEPQ": close_frame_for_dates(dates, [100.0, 90.0, 80.0]),
            "ANT": ohlc_frame_for_dates("ANT", dates[-1:]),
        }
        with (
            patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
            patch(
                "app.web.runtime.fetch_history",
                side_effect=lambda ticker, *args, **kwargs: frames[ticker],
            ),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
        ):
            response = create_app().test_client().get(
                "/workspaces/compare?ticker=QQQ&ticker=JEPQ&ticker=ANT&period=1y"
            )

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn("19 Nov 2025 - 19 Nov 2026", html)
        state_match = re.search(
            r'<script id="worthward_state" type="application/json">(.*?)</script>',
            html,
            re.DOTALL,
        )
        self.assertIsNotNone(state_match)
        state = json.loads(unescape(state_match.group(1)))
        qqq, jepq, ant = state["chart"]["series"]
        self.assertEqual([item["ticker"] for item in (qqq, jepq, ant)], ["QQQ", "JEPQ", "ANT"])
        self.assertEqual(qqq["normalized_returns"], [0.0, -5.0, -10.0])
        self.assertEqual(ant["normalized_returns"], [None, None, 0.0])
        self.assertEqual(ant["raw_dates"][-1], "2026-11-19 00:00")
        ant_card = re.search(
            r'<section class="performance-item" data-ticker="ANT">(.*?)</section>',
            html,
            re.DOTALL,
        )
        self.assertIsNotNone(ant_card)
        self.assertIn('data-workspace-mask="compare-return">—</span>', ant_card.group(1))
        self.assertNotIn("winner-badge-total-return", ant_card.group(1))

    def test_compare_page_renders_logo_markup_for_selected_tickers(self) -> None:
        with (
            patch(
                "app.web.runtime.fetch_history",
                side_effect=lambda ticker, include_dividends, interval="1d", dividend_mode="reinvest": close_frame_for_ticker(ticker),
            ),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
        ):
            client = create_app().test_client()
            response = client.get("/workspaces/compare?ticker=QQQ&ticker=AAPL&period=1y&dividends=1")

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn('value="QQQ"', html)
        self.assertIn('value="AAPL"', html)
        self.assertIn("/api/market-store/logos/QQQ.png", html)
        self.assertIn("/api/market-store/logos/AAPL.png", html)
        self.assertIn('class="ticker-input-logo" alt="QQQ logo" src="/api/market-store/logos/QQQ.png"', html)
        self.assertIn('class="ticker-input-logo" alt="AAPL logo" src="/api/market-store/logos/AAPL.png"', html)
        self.assertIn("QQQ Holdings", html)
        self.assertIn("AAPL Holdings", html)
        self.assertIn('data-price-only-field', html)
        self.assertNotIn('data-price-only-field hidden', html)
        self.assertIn('id="price_only" name="price_only" type="checkbox" value="1"', html)
        self.assertNotRegex(html, r'<input id="price_only"[^>]*\bdisabled\b')
        self.assertIn('data-dividend-reinvest-field', html)
        self.assertNotRegex(html, r'<input id="include_dividends"[^>]*\bdisabled\b')
        self.assertIn('id="compare_summary_date_range"', html)
        self.assertIn('class="compare-summary-date-range"', html)
        self.assertNotIn("TTM yield", html)
        self.assertIn('title="Cash dividends reinvested"', html)
        self.assertIn('title="Cash distributions over the trailing 12 months divided by the closing price"', html)
        self.assertIn('data-workspace-mask="compare-ttm-dividend-yield"', html)
        self.assertIn('id="workspace_share_drawer_tickers"', html)
        self.assertIn('data-share-drawer="tickers"', html)
        self.assertIn('id="share_capture_button"', html)
        self.assertIn('id="export_transactions_button"', html)
        self.assertIn('class="investment-share-actions"', html)
        self.assertIn('id="share_mask_button"', html)

    def test_compare_sidebar_relative_period_uses_the_shared_backtest_dropdown(self) -> None:
        with (
            patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
            patch(
                "app.web.runtime.fetch_history",
                side_effect=lambda ticker, include_dividends, interval="1d", dividend_mode="reinvest": close_frame_for_ticker(ticker),
            ),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
        ):
            response = create_app().test_client().get(
                "/workspaces/compare?ticker=QQQ&ticker=AAPL&period=1y"
            )

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn('data-shared-select-kind="period"', html)
        self.assertIn('id="period_dropdown"', html)
        self.assertIn('data-shared-select-trigger', html)
        self.assertNotIn('id="period" name="period" class="form-select"', html)

    def test_compare_page_keeps_periods_available_before_newer_listing(self) -> None:
        def _fetch_history(
            ticker: str,
            include_dividends: bool,
            interval: str = "1d",
            dividend_mode: str = "reinvest",
        ) -> pd.DataFrame:
            del include_dividends, interval, dividend_mode
            if ticker == "JEPQ":
                return pd.DataFrame(
                    {
                        "Date": pd.to_datetime(["2024-08-01", "2026-03-27"]),
                        "Close": [50.0, 55.0],
                    }
                )
            return pd.DataFrame(
                {
                    "Date": pd.to_datetime(["2020-03-27", "2024-08-01", "2026-03-27"]),
                    "Close": [100.0, 110.0, 120.0],
                }
            )

        with (
            patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
        ):
            client = create_app().test_client()
            response = client.get("/workspaces/compare?ticker=QQQ&ticker=JEPQ&period=5y&dividends=1")

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn('<option value="6mo"', html)
        self.assertIn('<option value="1y"', html)
        self.assertIn('<option value="2y"', html)
        self.assertIn('<option value="3y"', html)
        self.assertIn('<option value="5y" selected', html)
        self.assertIn('<option value="max"', html)
        self.assertNotIn('<option value="10y"', html)
        self.assertNotIn("Using the latest available start date among the selected tickers", html)

    def test_compare_page_includes_five_year_option_when_shared_history_allows(self) -> None:
        def _fetch_history(
            ticker: str,
            include_dividends: bool,
            interval: str = "1d",
            dividend_mode: str = "reinvest",
        ) -> pd.DataFrame:
            del include_dividends, interval, dividend_mode
            return pd.DataFrame(
                {
                    "Date": pd.to_datetime(["2018-01-01", "2026-03-27"]),
                    "Close": [100.0, 150.0],
                }
            )

        with (
            patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
        ):
            client = create_app().test_client()
            response = client.get("/workspaces/compare?ticker=QQQ&ticker=SPY&period=max&dividends=1")

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn('<option value="5y"', html)
        self.assertIn('<option value="max"', html)
        self.assertNotIn('<option value="10y"', html)

    def test_compare_page_keeps_rendered_and_effective_period_in_sync(self) -> None:
        dataset = pd.DataFrame(
            {
                "Date": pd.to_datetime(["2018-01-01", "2026-03-27"]),
                "Close": [100.0, 150.0],
            }
        )

        with (
            patch("app.web.runtime.fetch_history", return_value=dataset),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
        ):
            client = create_app().test_client()
            response = client.get("/workspaces/compare?ticker=QQQ&ticker=SPY&period=10y&dividends=1")

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn('<option value="10y"', html)
        self.assertIn('<option value="max" selected', html)
        self.assertIn("Requested period 10 years exceeds the available trading history", html)

    def test_compare_page_defaults_one_day_compare_to_extended_hours(self) -> None:
        def _fetch_history(ticker: str, include_dividends: bool, interval: str = "1d", dividend_mode: str = "reinvest") -> pd.DataFrame:
            del include_dividends, dividend_mode
            if interval == "1m":
                raise AssertionError("Relative 1d should use local 1m store.")
            return close_frame_for_ticker(ticker)

        def _intraday_frame(ticker: str) -> pd.DataFrame:
            base = 100.0 if ticker == "QQQ" else 200.0
            return pd.DataFrame(
                {
                    "Date": pd.to_datetime([
                        "2026-03-27 08:00",
                        "2026-03-27 09:30",
                        "2026-03-27 15:59",
                        "2026-03-27 16:30",
                    ]),
                    "Close": [base, base + 1.0, base + 2.0, base + 3.0],
                }
            )

        with write_intraday_stores({"QQQ": _intraday_frame("QQQ"), "TQQQ": _intraday_frame("TQQQ")}) as tempdir:
            with (
                patch("app.web.runtime.intraday_history_store_path_for", side_effect=lambda ticker, interval="1m": Path(tempdir) / f"{ticker}.parquet"),
                patch("app.web.runtime.fetch_compare_one_day_extended_history", side_effect=AssertionError("Relative 1d should use local 1m store.")),
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
            ):
                client = create_app().test_client()
                response = client.get("/workspaces/compare?ticker=QQQ&ticker=TQQQ&period=1d")

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn('"raw_dates": ["2026-03-27 08:00", "2026-03-27 09:30", "2026-03-27 15:59", "2026-03-27 16:30"]', html)
        self.assertNotIn('id="include_extended_hours"', html)
        self.assertIn('data-price-only-field hidden', html)
        self.assertIn('id="price_only" name="price_only" type="checkbox" value="1" disabled', html)
        self.assertIn('data-dividend-reinvest-field hidden', html)
        self.assertIn('id="include_dividends" name="dividends" type="checkbox" value="1" disabled', html)

    def test_compare_page_legacy_extended_hours_query_keeps_automatic_behavior(self) -> None:
        def _fetch_history(ticker: str, include_dividends: bool, interval: str = "1d", dividend_mode: str = "reinvest") -> pd.DataFrame:
            del include_dividends, dividend_mode
            if interval == "1m":
                raise AssertionError("Relative 1d should use local 1m store.")
            return close_frame_for_ticker(ticker)

        def _intraday_frame(ticker: str) -> pd.DataFrame:
            base = 100.0 if ticker == "QQQ" else 200.0
            return pd.DataFrame(
                {
                    "Date": pd.to_datetime([
                        "2026-03-27 08:00",
                        "2026-03-27 09:30",
                        "2026-03-27 15:59",
                        "2026-03-27 16:30",
                    ]),
                    "Close": [base, base + 1.0, base + 2.0, base + 3.0],
                }
            )

        with write_intraday_stores({"QQQ": _intraday_frame("QQQ"), "TQQQ": _intraday_frame("TQQQ")}) as tempdir:
            with (
                patch("app.web.runtime.intraday_history_store_path_for", side_effect=lambda ticker, interval="1m": Path(tempdir) / f"{ticker}.parquet"),
                patch("app.web.runtime.fetch_compare_one_day_extended_history", side_effect=AssertionError("Relative 1d should use local 1m store.")),
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
            ):
                client = create_app().test_client()
                response = client.get("/workspaces/compare?ticker=QQQ&ticker=TQQQ&period=1d&extended_hours=1")

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn('"raw_dates": ["2026-03-27 08:00", "2026-03-27 09:30", "2026-03-27 15:59", "2026-03-27 16:30"]', html)
        self.assertNotIn('id="include_extended_hours"', html)

    def test_compare_page_one_day_uses_previous_complete_intraday_day(self) -> None:
        def _fetch_history(ticker: str, include_dividends: bool, interval: str = "1d", dividend_mode: str = "reinvest") -> pd.DataFrame:
            del include_dividends, dividend_mode
            if interval == "1m":
                raise AssertionError("Relative 1d should use local 1m store.")
            return close_frame_for_ticker(ticker)

        def _intraday_frame(ticker: str) -> pd.DataFrame:
            base = 100.0 if ticker == "QQQ" else 200.0
            return pd.DataFrame(
                {
                    "Date": pd.to_datetime([
                        "2026-03-26 08:00",
                        "2026-03-26 09:30",
                        "2026-03-26 15:59",
                        "2026-03-26 16:30",
                        "2026-03-27 08:00",
                        "2026-03-27 09:30",
                    ]),
                    "Close": [base, base + 1.0, base + 2.0, base + 3.0, base + 4.0, base + 5.0],
                }
            )

        with write_intraday_stores({"QQQ": _intraday_frame("QQQ"), "TQQQ": _intraday_frame("TQQQ")}) as tempdir:
            with (
                patch("app.web.runtime.intraday_history_store_path_for", side_effect=lambda ticker, interval="1m": Path(tempdir) / f"{ticker}.parquet"),
                patch("app.web.runtime.fetch_compare_one_day_extended_history", side_effect=AssertionError("Relative 1d should use local 1m store.")),
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
            ):
                client = create_app().test_client()
                response = client.get("/workspaces/compare?ticker=QQQ&ticker=TQQQ&period=1d&extended_hours=1")

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn('"raw_dates": ["2026-03-26 08:00", "2026-03-26 09:30", "2026-03-26 15:59", "2026-03-26 16:30"]', html)
        self.assertNotIn("2026-03-27 09:30", html)

    def test_compare_page_one_day_refreshes_missing_intraday_store(self) -> None:
        def _fetch_history(ticker: str, include_dividends: bool, interval: str = "1d", dividend_mode: str = "reinvest") -> pd.DataFrame:
            del include_dividends, dividend_mode
            if interval == "1m":
                raise AssertionError("Relative 1d should read the refreshed local 1m store.")
            return close_frame_for_ticker(ticker)

        def _intraday_frame(ticker: str) -> pd.DataFrame:
            base = 100.0 if ticker == "QQQ" else 200.0
            return pd.DataFrame(
                {
                    "Date": pd.to_datetime([
                        "2026-03-27 09:30",
                        "2026-03-27 15:59",
                    ]),
                    "Close": [base, base + 2.0],
                }
            )

        with write_intraday_stores({"QQQ": _intraday_frame("QQQ")}) as tempdir:
            temp_root = Path(tempdir)

            def _store_path(ticker: str, interval: str = "1m") -> Path:
                del interval
                return temp_root / f"{ticker}.parquet"

            def _refresh_missing_store(ticker: str):
                _intraday_frame(ticker).to_parquet(_store_path(ticker), index=False)
                return object()

            with (
                patch("app.web.runtime.intraday_history_store_path_for", side_effect=_store_path),
                patch("app.web.runtime.refresh_one_minute_store", side_effect=_refresh_missing_store) as refresh_mock,
                patch("app.web.runtime.fetch_compare_one_day_extended_history", side_effect=AssertionError("Relative 1d should use local 1m store.")),
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
            ):
                client = create_app().test_client()
                response = client.get("/workspaces/compare?ticker=QQQ&ticker=TQQQ&period=1d")

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(refresh_mock.call_count, 1)
        self.assertIn('"raw_dates": ["2026-03-27 09:30", "2026-03-27 15:59"]', html)

    def test_cross_market_one_day_refreshes_stale_intraday_store(self) -> None:
        old_kr_frame = ohlc_frame_for_dates(
            "000660.KS",
            ["2026-07-12 20:00", "2026-07-13 02:30"],
        )
        refreshed_kr_frame = ohlc_frame_for_dates(
            "000660.KS",
            ["2026-07-22 20:00", "2026-07-23 02:30"],
        )
        hk_frame = ohlc_frame_for_dates(
            "7709.HK",
            ["2026-07-22 21:30", "2026-07-23 02:59"],
        )
        frames = {
            "000660.KS": old_kr_frame,
            "7709.HK": hk_frame,
        }

        def _fetch_history(ticker: str, include_dividends: bool, interval: str = "1d", **_kwargs: object) -> pd.DataFrame:
            del include_dividends, interval
            return close_frame_for_ticker(ticker, dates=["2026-07-22", "2026-07-23"])

        with (
            patch.object(
                pd.Timestamp,
                "now",
                return_value=pd.Timestamp("2026-07-25 12:00", tz="Asia/Shanghai"),
            ),
            write_intraday_stores(frames) as tempdir,
        ):
            temp_root = Path(tempdir)

            def _store_path(ticker: str, interval: str = "1m") -> Path:
                del interval
                return temp_root / f"{ticker}.parquet"

            def _refresh_stale_store(ticker: str) -> object:
                self.assertEqual(ticker, "000660.KS")
                refreshed_kr_frame.to_parquet(_store_path(ticker), index=False)
                return object()

            with (
                patch("app.web.runtime.intraday_history_store_path_for", side_effect=_store_path),
                patch(
                    "app.web.runtime.is_one_minute_store_fresh",
                    side_effect=lambda ticker: ticker == "7709.HK",
                ),
                patch("app.web.runtime.refresh_one_minute_store", side_effect=_refresh_stale_store) as refresh_mock,
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
            ):
                response = create_app().test_client().get(
                    "/workspaces/prices?ticker=000660.KS&ticker=7709.HK&period=1d"
                )

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("Unable to load this workspace", html)
        refresh_mock.assert_called_once_with("000660.KS")
        self.assertIn('"2026-07-22 20:00"', html)

    def test_cross_market_one_day_recovers_a_missing_shared_date_from_the_exact_source(self) -> None:
        stale_kr_frame = ohlc_frame_for_dates(
            "000660.KS",
            ["2026-07-12 20:00", "2026-07-13 02:30"],
        )
        restored_kr_frame = ohlc_frame_for_dates(
            "000660.KS",
            ["2026-07-22 20:00", "2026-07-23 02:30"],
        )
        overnight_frames = {
            "SKHY": ohlc_frame_for_dates(
                "SKHY",
                ["2026-07-22 20:00", "2026-07-23 19:55"],
            ),
            "DRAM": ohlc_frame_for_dates(
                "DRAM",
                ["2026-07-22 20:00", "2026-07-23 19:55"],
            ),
        }

        def _fetch_history(
                ticker: str,
                include_dividends: bool,
                interval: str = "1d",
                **_kwargs: object,
        ) -> pd.DataFrame:
            del ticker, include_dividends, interval
            return close_frame_for_ticker("DRAM", dates=["2026-07-22", "2026-07-23"])

        with write_intraday_stores({"000660.KS": stale_kr_frame}) as tempdir:
            temp_root = Path(tempdir)

            def _store_path(ticker: str, interval: str = "1m") -> Path:
                del interval
                return temp_root / f"{ticker}.parquet"

            with (
                patch.object(
                    pd.Timestamp,
                    "now",
                    return_value=pd.Timestamp("2026-07-23 16:00", tz="Asia/Shanghai"),
                ),
                patch("app.web.runtime.intraday_history_store_path_for", side_effect=_store_path),
                patch("app.web.runtime.has_compare_overnight_market_data_source", return_value=True),
                patch("app.web.runtime.is_one_minute_store_fresh", return_value=False),
                patch(
                    "app.web.runtime.refresh_one_minute_store",
                    side_effect=ValueError("The stale local cache could not be refreshed."),
                ) as refresh_mock,
                patch(
                    "app.web.runtime.fetch_one_minute_history_for_trading_date",
                    return_value=restored_kr_frame,
                ) as exact_day_fetch_mock,
                patch(
                    "app.web.runtime.fetch_compare_one_day_overnight_history",
                    side_effect=lambda ticker, **_kwargs: overnight_frames[ticker],
                ),
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
            ):
                response = create_app().test_client().get(
                    "/workspaces/prices?ticker=000660.KS&ticker=SKHY&ticker=DRAM&period=1d&overnight=1"
                )

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("Unable to load this workspace", html)
        self.assertIn("Loaded on-demand 1-minute data for 000660.KS", html)
        refresh_mock.assert_called_once_with("000660.KS")
        exact_day_fetch_mock.assert_called_once()
        self.assertEqual(exact_day_fetch_mock.call_args.args[0], "000660.KS")
        self.assertEqual(str(exact_day_fetch_mock.call_args.args[1]), "2026-07-23")

    def test_cross_market_one_day_reuses_stale_market_date_after_rate_limit(self) -> None:
        stale_kr_frame = ohlc_frame_for_dates(
            "000660.KS",
            ["2026-07-14 20:00", "2026-07-15 02:30"],
        )
        current_us_frames = {
            ticker: ohlc_frame_for_dates(
                ticker,
                ["2026-07-23 20:00", "2026-07-24 19:55"],
            )
            for ticker in ("SKHY", "DRAM")
        }
        stale_date_us_frames = {
            ticker: ohlc_frame_for_dates(
                ticker,
                ["2026-07-14 20:00", "2026-07-15 19:55"],
            )
            for ticker in ("SKHY", "DRAM")
        }

        def _fetch_history(
                ticker: str,
                include_dividends: bool,
                interval: str = "1d",
                **_kwargs: object,
        ) -> pd.DataFrame:
            del include_dividends
            if interval == "1m":
                self.assertEqual(ticker, "000660.KS")
                return stale_kr_frame
            return close_frame_for_ticker(
                ticker,
                dates=["2026-07-15", "2026-07-16", "2026-07-17", "2026-07-20", "2026-07-23"],
            )

        def _fetch_overnight(ticker: str, *, trading_date: object | None = None) -> pd.DataFrame:
            if trading_date is None:
                return current_us_frames[ticker]
            self.assertEqual(str(trading_date), "2026-07-15")
            return stale_date_us_frames[ticker]

        with write_intraday_stores({"000660.KS": stale_kr_frame}) as tempdir:
            temp_root = Path(tempdir)

            def _store_path(ticker: str, interval: str = "1m") -> Path:
                del interval
                return temp_root / f"{ticker}.parquet"

            with (
                patch.object(
                    pd.Timestamp,
                    "now",
                    return_value=pd.Timestamp("2026-07-23 16:00", tz="Asia/Shanghai"),
                ),
                patch("app.web.runtime.intraday_history_store_path_for", side_effect=_store_path),
                patch("app.web.runtime.has_compare_overnight_market_data_source", return_value=True),
                patch("app.web.runtime.is_one_minute_store_fresh", return_value=False),
                patch(
                    "app.web.runtime.refresh_one_minute_store",
                    side_effect=ValueError("Yahoo minute history is rate limited."),
                ) as refresh_mock,
                patch(
                    "app.web.runtime.fetch_one_minute_history_for_trading_date",
                    side_effect=ValueError("Yahoo minute history is rate limited."),
                ) as exact_day_fetch_mock,
                patch(
                    "app.web.runtime.fetch_compare_one_day_overnight_history",
                    side_effect=_fetch_overnight,
                ),
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
            ):
                response = create_app().test_client().get(
                    "/workspaces/prices?ticker=000660.KS&ticker=SKHY&ticker=DRAM&period=1d&overnight=1"
                )

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("Unable to load this workspace", html)
        self.assertIn("Loaded on-demand 1-minute data for SKHY, DRAM", html)
        refresh_mock.assert_called_once_with("000660.KS")
        self.assertEqual(str(exact_day_fetch_mock.call_args.args[1]), "2026-07-23")
        match = re.search(
            r'<script id="worthward_state" type="application/json">(.*?)</script>', html, re.DOTALL
        )
        self.assertIsNotNone(match)
        state = json.loads(unescape(match.group(1)))
        self.assertEqual(state["chart"]["tradingDate"], "2026-07-15")

    def test_cross_market_three_day_refreshes_only_open_market_data(self) -> None:
        intraday_frames = {
            "000660.KS": ohlc_frame_for_dates(
                "000660.KS",
                [
                    "2026-07-20 20:00", "2026-07-21 02:30",
                    "2026-07-21 20:00", "2026-07-22 02:30",
                    "2026-07-22 20:00", "2026-07-23 02:30",
                ],
            ),
            "SKHY": ohlc_frame_for_dates(
                "SKHY",
                [
                    "2026-07-21 09:30", "2026-07-21 15:59",
                    "2026-07-22 09:30", "2026-07-22 15:59",
                    "2026-07-23 09:30", "2026-07-23 15:59",
                ],
            ),
            "DRAM": ohlc_frame_for_dates(
                "DRAM",
                [
                    "2026-07-21 09:30", "2026-07-21 15:59",
                    "2026-07-22 09:30", "2026-07-22 15:59",
                    "2026-07-23 09:30", "2026-07-23 15:59",
                ],
            ),
        }

        def _fetch_history(
                ticker: str,
                include_dividends: bool,
                interval: str = "1d",
                **_kwargs: object,
        ) -> pd.DataFrame:
            del include_dividends
            if interval == "1m":
                return intraday_frames[ticker]
            return close_frame_for_ticker(ticker, dates=["2026-07-21", "2026-07-22", "2026-07-23"])

        with write_intraday_stores(intraday_frames) as tempdir:
            with (
                patch(
                    "app.web.runtime.intraday_history_store_path_for",
                    side_effect=lambda ticker, interval="1m": Path(tempdir) / f"{ticker}.parquet",
                ),
                patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
                patch(
                    "app.web.runtime.build_supported_periods_for_history_store",
                    return_value=["1d", "3d", "1w"],
                ),
                patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
                patch("app.web.runtime.record_ticker_usage"),
                patch.object(
                    pd.Timestamp,
                    "now",
                    return_value=pd.Timestamp("2026-07-23 15:00", tz="America/New_York"),
                ),
                patch("app.web.runtime.refresh_one_minute_store") as refresh_live_mock,
            ):
                response = create_app().test_client().get(
                    "/workspaces/prices?ticker=000660.KS&ticker=SKHY&ticker=DRAM&period=3d"
                )

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("Unable to load this workspace", html)
        self.assertEqual([call.args[0] for call in refresh_live_mock.call_args_list], ["SKHY", "DRAM"])

    def test_compare_page_exact_one_day_uses_single_trading_date_picker(self) -> None:
        def _fetch_history(ticker: str, include_dividends: bool, interval: str = "1d", dividend_mode: str = "reinvest") -> pd.DataFrame:
            del include_dividends, dividend_mode
            if interval == "1m":
                base = 100.0 if ticker == "QQQ" else 200.0
                return pd.DataFrame(
                    {
                        "Date": pd.to_datetime([
                            "2026-03-27 08:00",
                            "2026-03-27 09:30",
                            "2026-03-27 15:59",
                            "2026-03-27 16:30",
                        ]),
                        "Close": [base, base + 1.0, base + 2.0, base + 3.0],
                    }
                )
            return close_frame_for_ticker(ticker)

        with (
            patch(
                "app.web.runtime.fetch_compare_one_day_extended_history",
                side_effect=lambda ticker, **_kwargs: _fetch_history(
                    ticker,
                    False,
                    interval="1m",
                    dividend_mode="price",
                ),
            ),
            patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
        ):
            client = create_app().test_client()
            response = client.get("/workspaces/compare?ticker=QQQ&ticker=TQQQ&period=1d&range=exact&trading_date=2026-03-27")

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn('data-exact-single-date-grid', html)
        self.assertIn('id="exact_trading_date" name="trading_date" type="hidden" value="2026-03-27"', html)
        self.assertIn('id="exact_start" name="from" type="hidden" value="2026-03-27" disabled', html)
        self.assertIn(
            '"raw_dates": ["2026-03-27 08:00", "2026-03-27 09:30", "2026-03-27 15:59", "2026-03-27 16:30"]',
            html,
        )

    def test_compare_page_exact_short_range_uses_intraday_curve(self) -> None:
        daily_dates = pd.to_datetime(["2026-06-29", "2026-06-30", "2026-07-01", "2026-07-02"])

        def _fetch_history(ticker: str, include_dividends: bool, interval: str = "1d", dividend_mode: str = "reinvest") -> pd.DataFrame:
            del include_dividends, dividend_mode
            base = 100.0 if ticker == "QQQ" else 200.0
            if interval == "1m":
                intraday_dates = []
                intraday_closes = []
                for day_index, trading_day in enumerate(daily_dates):
                    for minute_index, clock in enumerate(("08:00", "09:30", "15:59", "16:30")):
                        intraday_dates.append(pd.Timestamp(f"{trading_day.strftime('%Y-%m-%d')} {clock}"))
                        intraday_closes.append(base + (day_index * 10.0) + minute_index)
                return pd.DataFrame({"Date": pd.to_datetime(intraday_dates), "Close": intraday_closes})
            return pd.DataFrame(
                {
                    "Date": daily_dates,
                    "Close": [base, base + 1.0, base + 2.0, base + 3.0],
                }
            )

        with (
            patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
        ):
            client = create_app().test_client()
            response = client.get(
                "/workspaces/compare?ticker=QQQ&ticker=TQQQ&range=exact&period=1w&from=2026-06-29&to=2026-07-02"
            )

        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        state_match = re.search(
            r'<script id="worthward_state" type="application/json">(.*?)</script>',
            html,
            re.DOTALL,
        )
        self.assertIsNotNone(state_match)
        state = json.loads(unescape(state_match.group(1)))
        series = state["chart"]["series"]
        self.assertEqual(len(series), 2)
        for item in series:
            raw_dates = item["raw_dates"]
            self.assertEqual(len(raw_dates), 4 * 390)
            self.assertEqual(raw_dates[0], "2026-06-29 09:30")
            self.assertEqual(raw_dates[-1], "2026-07-02 15:59")
            for trading_day in ("2026-06-29", "2026-06-30", "2026-07-01", "2026-07-02"):
                self.assertEqual(
                    sum(value.startswith(trading_day) for value in raw_dates),
                    390,
                )

    def test_market_cap_exact_historical_short_range_uses_daily_history(self) -> None:
        daily_dates = pd.to_datetime([
            "2021-07-13",
            "2021-07-14",
            "2021-07-15",
            "2021-07-16",
            "2021-07-19",
        ])
        requested_intervals: list[str] = []

        def _fetch_history(
                ticker: str,
                include_dividends: bool,
                interval: str = "1d",
                dividend_mode: str = "reinvest",
        ) -> pd.DataFrame:
            del include_dividends, dividend_mode
            requested_intervals.append(interval)
            base = 100.0 if ticker == "AAPL" else 200.0
            if interval == "1m":
                return pd.DataFrame({
                    "Date": pd.Series(dtype="datetime64[ns]"),
                    "Close": pd.Series(dtype=float),
                })
            return pd.DataFrame({
                "Date": daily_dates,
                "Close": [base + offset for offset in range(len(daily_dates))],
            })

        def _build_market_cap_series(
                ticker: str,
                dataset: pd.DataFrame,
                *,
                color: str | None = None,
                **_kwargs,
        ) -> SeriesPayload:
            raw_dates = pd.to_datetime(dataset["Date"]).dt.strftime("%Y-%m-%d %H:%M").tolist()
            return SeriesPayload(
                ticker=ticker,
                dates=pd.to_datetime(dataset["Date"]).dt.strftime("%-d %b %Y").tolist(),
                raw_dates=raw_dates,
                normalized_returns=[0.0] * len(raw_dates),
                color=color,
                prices=dataset["Close"].astype(float).tolist(),
                market_caps=[float(value) * 1_000_000.0 for value in dataset["Close"]],
            )

        with (
            patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
            patch("app.web.runtime.fetch_history", side_effect=_fetch_history),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
            patch("app.web.runtime.build_market_cap_series_payload", side_effect=_build_market_cap_series),
        ):
            response = create_app().test_client().get(
                "/workspaces/prices?metric=market-cap&ticker=AAPL&ticker=NVDA&ticker=MSFT"
                "&range=exact&period=5y&from=2021-07-13&to=2021-07-19"
            )

        html = response.get_data(as_text=True)
        state_match = re.search(
            r'<script id="worthward_state" type="application/json">(.*?)</script>',
            html,
            re.DOTALL,
        )
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("intraday comparison data", html)
        self.assertNotIn("1m", requested_intervals)
        self.assertIsNotNone(state_match)
        state = json.loads(unescape(state_match.group(1)))
        self.assertEqual(
            state["chart"]["series"][0]["raw_dates"],
            [
                "2021-07-13 00:00",
                "2021-07-14 00:00",
                "2021-07-15 00:00",
                "2021-07-16 00:00",
                "2021-07-19 00:00",
            ],
        )


if __name__ == "__main__":
    unittest.main()
