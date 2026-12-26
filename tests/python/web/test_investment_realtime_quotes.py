"""Realtime investment quote endpoint boundary coverage.

Code version: v1.1.1
"""

from __future__ import annotations

import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import pandas as pd

from app import create_app
from app.services.market.market_data import YfinanceDownloadError
from tests.factories.market import ohlc_frame_for_dates, us_quote


class InvestmentRealtimeQuotesTests(unittest.TestCase):
    def test_realtime_quote_endpoint_invalidates_complete_batch_at_us_boundaries(self) -> None:
        cases = [
            ("official exchange open", "2026-12-07T01:59:58Z", "overnight", "overnight"),
            ("premarket open", "2026-12-07T08:59:58Z", "overnight", "pre"),
        ]
        for label, before, first_session, second_session in cases:
            clock = pd.Timestamp(before)
            with (
                self.subTest(label=label),
                patch.object(pd.Timestamp, "now", side_effect=lambda tz=None: clock),
                patch(
                    "app.web.runtime.fetch_longbridge_realtime_quotes",
                    side_effect=[
                        [{
                            "ticker": "DRAM", "price": 49.40, "source": "longbridge",
                            "session": first_session, "session_date": "2026-12-07",
                            "observed_at": clock.isoformat(),
                        }],
                        [{
                            "ticker": "DRAM", "price": 50.01, "source": "longbridge",
                            "session": second_session, "session_date": "2026-12-07",
                            "observed_at": (clock + pd.Timedelta(seconds=5)).isoformat(),
                        }],
                    ],
                ) as transport,
            ):
                client = create_app().test_client()
                first = client.get("/api/investment/realtime-quotes?ticker=DRAM").get_json()
                clock += pd.Timedelta(seconds=5)
                second = client.get("/api/investment/realtime-quotes?ticker=DRAM").get_json()

                self.assertEqual(first["quotes"][0]["price"], 49.40)
                self.assertEqual(second["quotes"][0]["price"], 50.01)
                self.assertEqual(second["quotes"][0]["session"], second_session)
                self.assertEqual(second["fetched_at"], clock.strftime("%Y-%m-%d %H:%M:%S%z"))
                self.assertEqual(transport.call_count, 2)

    def test_realtime_quote_endpoint_discards_longbridge_quote_after_slow_fallback(self) -> None:
        clock = pd.Timestamp("2026-12-07T08:59:58Z")

        def yahoo_after_boundary(tickers):
            nonlocal clock
            clock += pd.Timedelta(seconds=5)
            self.assertEqual(tickers, ["AAPL"])
            return [us_quote("AAPL", observed_at=clock.isoformat(), session="pre")]

        with (
            patch.object(pd.Timestamp, "now", side_effect=lambda tz=None: clock),
            patch(
                "app.web.runtime.fetch_longbridge_realtime_quotes",
                return_value=[{
                    "ticker": "DRAM", "price": 49.40, "source": "longbridge",
                    "session": "overnight", "session_date": "2026-12-07",
                    "observed_at": clock.isoformat(),
                }],
            ),
            patch("app.web.runtime.fetch_yfinance_realtime_quotes", side_effect=yahoo_after_boundary),
        ):
            response = create_app().test_client().get(
                "/api/investment/realtime-quotes?ticker=DRAM&ticker=AAPL"
            )

        self.assertEqual(response.get_json()["missing_tickers"], ["DRAM"])
        self.assertEqual(response.get_json()["quotes"], [{
            **us_quote("AAPL", observed_at=clock.isoformat(), session="pre"),
            "fetched_at": clock.isoformat(), "age_seconds": 0, "status": "live",
        }])


class HoldingsChartRecoveryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.clock = pd.Timestamp("2026-12-18T13:44:30Z")
        self.enterContext(patch.object(pd.Timestamp, "now", side_effect=lambda tz=None: self.clock))
        self.enterContext(patch.dict("os.environ", {"WORTHWARD_REMOTE_MARKET_ACCESS": "enabled"}))
        self.enterContext(patch("app.services.market.market_data._yfinance_rate_limit_until", time.monotonic() + 300))
        self.enterContext(patch("app.services.market.market_data._chart_quote_retry_at", 0.0))
        self.longbridge = self.enterContext(patch("app.web.runtime.fetch_longbridge_realtime_quotes", return_value=[]))
        self.enterContext(patch("app.services.market.market_data._chart_recovery_cursor", 0))
        self.chart = self.enterContext(patch("app.services.market.market_data.download_yahoo_chart_history"))
        self.client = create_app().test_client()

    def quotes(self, tickers: str) -> dict:
        return self.client.get("/api/investment/realtime-quotes", query_string={"tickers": tickers}).get_json()

    def test_recover_missing_us_price_during_yfinance_backoff(self) -> None:
        self.longbridge.return_value = [{
            "ticker": "QQQ", "price": 123.25, "source": "longbridge", "market": "US",
            "session": "pre", "session_date": "2026-12-18", "timestamp": "2026-12-18 08:43",
            "observed_at": "2026-12-18T08:43:00-05:00",
        }]
        self.chart.return_value = ohlc_frame_for_dates("AAPL", ["2026-12-18T13:43:16Z"]).set_index("Date")
        with (
            patch("app.services.market.market_data.yf.download") as download,
            patch("app.services.market.market_data.write_market_frame_atomic") as write,
        ):
            result = self.quotes("QQQ,AAPL,700.HK")
        self.assertEqual(result["source"], "mixed")
        self.assertTrue(result["partial"])
        self.assertEqual(result["missing_tickers"], ["700.HK"])
        self.assertEqual(result["quotes"], [{
            **self.longbridge.return_value[0], "status": "live", "age_seconds": 90,
            "fetched_at": self.clock.isoformat(),
        }, {
            "observed_at": "2026-12-18T08:43:16-05:00", "status": "live", "age_seconds": 74,
            "fetched_at": self.clock.isoformat(),
            "ticker": "AAPL", "price": 200.0, "timestamp": "2026-12-18 08:43",
            "session": "pre", "session_date": "2026-12-18", "source": "yahoo_chart", "market": "US",
        }])
        self.chart.assert_called_once()
        self.assertEqual(self.chart.call_args.args[0], "AAPL")
        self.assertTrue(self.chart.call_args.kwargs["prepost"])
        download.assert_not_called()
        write.assert_not_called()

    def test_chart_recovery_rejects_bad_prices_and_wrong_sessions(self) -> None:
        for at, value in [
            ("2026-12-17T13:42:00Z", 100), ("2026-12-18T08:59:00Z", 100),
            ("2026-12-18T13:44:59Z", 100), ("2026-12-18T13:42:00Z", 0),
            ("2026-12-18T13:42:00Z", float("inf")),
        ]:
            with self.subTest(at=at, value=value):
                frame = ohlc_frame_for_dates("QQQ", [at]).set_index("Date")
                frame["Close"] = value
                self.chart.return_value = frame
                self.assertFalse(self.quotes("QQQ")["quotes"])

    def test_chart_recovery_drops_quotes_if_request_crosses_regular_open(self) -> None:
        def chart_at_open(*args, **kwargs):
            self.clock = pd.Timestamp("2026-12-18T14:30:01Z")
            return ohlc_frame_for_dates("QQQ", ["2026-12-18T13:40:00Z"]).set_index("Date")
        self.chart.side_effect = chart_at_open
        self.assertFalse(self.quotes("QQQ")["quotes"])
        self.chart.assert_called_once()

    def test_chart_recovery_accepts_a_trade_that_arrives_during_download(self) -> None:
        def fresh_trade(*args, **kwargs):
            self.clock += pd.Timedelta(seconds=7)
            return ohlc_frame_for_dates("QQQ", ["2026-12-18T13:44:34Z"]).set_index("Date")

        self.chart.side_effect = fresh_trade
        result = self.quotes("QQQ")
        self.assertEqual(result["count"], 1)
        self.assertEqual(result["quotes"][0]["timestamp"], "2026-12-18 08:44")

    def test_chart_recovery_is_bounded_and_preserves_partial_results(self) -> None:
        def recover(ticker, **kwargs):
            if ticker == "QQQ":
                raise TimeoutError()
            return ohlc_frame_for_dates(ticker, ["2026-12-18T13:43:00Z"]).set_index("Date")
        self.chart.side_effect = recover
        quotes = self.quotes("QQQ,AAPL,MSFT,SPY,NVDA,IBM")["quotes"]
        self.assertEqual([row["ticker"] for row in quotes], ["AAPL", "MSFT", "SPY"])
        self.assertEqual(self.chart.call_count, 4)

    def test_chart_recovery_rotates_after_the_first_four_and_handles_transport_errors(self) -> None:
        self.chart.side_effect = TimeoutError()
        assert not self.quotes("QQQ,AAPL,MSFT,SPY,NVDA,IBM")["quotes"]
        first = {c.args[0] for c in self.chart.call_args_list}
        self.chart.reset_mock()
        assert not self.quotes("QQQ,AAPL,MSFT,SPY,NVDA,IBM")["quotes"]
        second = {c.args[0] for c in self.chart.call_args_list}
        self.assertEqual(len(first), 4)
        self.assertEqual(len(second), 4)
        self.assertEqual(first | second, {"QQQ", "AAPL", "MSFT", "SPY", "NVDA", "IBM"})

    def test_chart_recovery_respects_its_own_rate_limit(self) -> None:
        error = self.enterContext(HTTPError("https://example.invalid", 429, "Too Many Requests", {}, None))
        self.chart.side_effect = error
        self.assertFalse(self.quotes("QQQ")["quotes"])
        self.assertTrue(error.closed)
        self.assertFalse(self.quotes("QQQ")["quotes"])
        self.chart.assert_called_once()

    def test_large_cold_poll_stops_at_the_first_yfinance_limit(self) -> None:
        self.chart.side_effect = lambda ticker, **kwargs: ohlc_frame_for_dates(
            ticker, ["2026-12-18T13:43:00Z"]
        ).set_index("Date")
        with (
            patch("app.services.market.market_data._yfinance_rate_limit_until", 0.0),
            patch("app.services.market.market_data._yfinance_rate_limit_failures", 0),
            patch(
                "app.services.market.market_data._download_daily_history_with_yfinance",
                side_effect=YfinanceDownloadError("Too Many Requests. Rate limited."),
            ) as download,
        ):
            result = self.quotes("QQQ,AAPL,MSFT,SPY,NVDA,IBM")
        download.assert_called_once()
        self.assertEqual(download.call_args.args[0], "QQQ")
        self.assertEqual(result["count"], 4)
        self.assertEqual(result["source"], "yahoo_chart")

    def test_chart_recovery_honors_remote_access_and_labels_completed_sessions(self) -> None:
        with patch.dict("os.environ", {"WORTHWARD_REMOTE_MARKET_ACCESS": "disabled"}):
            self.assertFalse(self.quotes("QQQ")["quotes"])
        self.chart.assert_not_called()
        for at, observed, status in (
            ("2026-12-18T08:30:00Z", "2026-12-18T00:59:00Z", "last_available"),
            ("2026-12-19T15:30:00Z", "2026-12-19T00:59:00Z", "market_closed"),
        ):
            with self.subTest(at=at):
                self.clock = pd.Timestamp(at)
                self.chart.return_value = ohlc_frame_for_dates("QQQ", [observed]).set_index("Date")
                quote = self.quotes("QQQ")["quotes"][0]
                self.assertEqual(quote["status"], status)
                self.assertEqual(quote["session"], "post")

    def test_large_healthy_poll_reads_each_symbol_once(self) -> None:
        tickers = ["QQQ", "AAPL", "MSFT", "SPY", "NVDA"]
        history = pd.concat(
            {ticker: ohlc_frame_for_dates(ticker, ["2026-12-18T13:43:16Z"]).set_index("Date") for ticker in tickers[1:]},
            axis=1,
        ).swaplevel(axis=1)
        with (
            patch("app.services.market.market_data._yfinance_rate_limit_until", 0.0),
            patch(
                "app.services.market.market_data._download_daily_history_with_yfinance",
                side_effect=[ohlc_frame_for_dates("QQQ", ["2026-12-18T13:43:16Z"]), history],
            ) as download,
        ):
            quotes = self.quotes(",".join(tickers))["quotes"]
        self.assertEqual([row["ticker"] for row in quotes], tickers)
        self.assertEqual([call.args[0] for call in download.call_args_list], ["QQQ", tickers[1:]])
        self.chart.assert_not_called()
