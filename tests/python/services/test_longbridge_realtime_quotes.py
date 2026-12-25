"""Tests for Longbridge realtime quote selection and freshness.

Code version: v1.2.1
"""

from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest.mock import patch

import pandas as pd

from app.core.preferences.broker import BrokerSettings
from app.services.market.date_constraints import nyse_market_session_state
from app.services.market.market_data import fetch_longbridge_realtime_quotes


@patch.dict("os.environ", {"WORTHWARD_REMOTE_MARKET_ACCESS": "enabled"})
class LongbridgeRealtimeQuoteTests(unittest.TestCase):
    def test_longbridge_realtime_quotes_select_pre_market_price(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="cli_oauth",
        )
        with (
            patch("app.services.market.market_data.load_broker_settings", return_value=settings),
            patch(
                "app.services.market.market_data.nyse_market_session_state",
                return_value={"session": "pre", "session_date": "2026-07-20"},
            ),
            patch(
                "app.services.market.market_data.run_longbridge_cli_json",
                return_value=[{
                    "symbol": "DRAM.US",
                    "last": "52.72",
                    "pre_market": {"last": "54.39", "timestamp": "2026-07-20T12:29:47Z"},
                }],
            ) as cli_json,
        ):
            quotes = fetch_longbridge_realtime_quotes(["DRAM"])

        self.assertEqual(
            quotes,
            [{
                "ticker": "DRAM",
                "price": 54.39,
                "timestamp": "2026-07-20 08:29",
                "observed_at": "2026-07-20T08:29:47-04:00",
                "session": "pre",
                "session_date": "2026-07-20",
                "market": "US",
                "source": "longbridge",
            }],
        )
        self.assertEqual(
            cli_json.call_args.args[1],
            ["quote", "DRAM.US", "--format", "json"],
        )
        self.assertGreater(cli_json.call_args.kwargs["timeout_seconds"], 16.5)
        self.assertLess(cli_json.call_args.kwargs["timeout_seconds"], 60)

    def test_longbridge_realtime_quotes_reject_regular_price_without_provider_timestamp(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="cli_oauth",
        )
        with (
            patch("app.services.market.market_data.load_broker_settings", return_value=settings),
            patch(
                "app.services.market.market_data.nyse_market_session_state",
                return_value={"session": "intraday", "session_date": "2026-07-20"},
            ),
            patch(
                "app.services.market.market_data.run_longbridge_cli_json",
                return_value=[{"symbol": "DRAM.US", "last": "55.12"}],
            ),
        ):
            quotes = fetch_longbridge_realtime_quotes(["DRAM"])

        self.assertEqual(quotes, [])

    def test_intraday_uses_the_price_of_the_timed_trade_only(self) -> None:
        with (
            patch.object(pd.Timestamp, "now", return_value=pd.Timestamp("2026-12-18T16:20:05Z")),
            patch("app.services.market.market_data.load_broker_settings", return_value=BrokerSettings()),
            patch("app.services.market.market_data.run_longbridge_cli_json", side_effect=[
                [{"symbol": "AAPL.US", "last": "100", "prev_close": "99.50"}],
                [{"time": "2026-12-18T16:20:00Z", "price": "101.45", "volume": "30"}],
            ]) as cli,
        ):
            quote, = fetch_longbridge_realtime_quotes(["AAPL"])
        self.assertEqual(quote["price"], 101.45)
        self.assertEqual(quote["previous_close"], 99.50)
        self.assertEqual(quote["observed_at"], "2026-12-18T11:20:00-05:00")
        self.assertEqual(cli.call_args.args[1], ["trades", "AAPL.US", "--count", "1", "--format", "json"])

    def test_slow_trade_lookup_resumes_at_first_untried_symbol(self) -> None:
        batch = [{"symbol": name, "last": "100"} for name in ("AAPL.US", "MSFT.US")]
        with (
            patch.object(pd.Timestamp, "now", return_value=pd.Timestamp("2026-12-18T16:20:05Z")),
            patch("app.services.market.market_data.load_broker_settings", return_value=BrokerSettings()),
            patch("app.services.market.market_data._trade_recovery_cursor", 0),
            patch("app.services.market.market_data.monotonic", side_effect=[0, 0, 6, 15, 15, 21]),
            patch("app.services.market.market_data.run_longbridge_cli_json", side_effect=[
                batch, TimeoutError(), batch,
                [{"time": "2026-12-18T16:20:00Z", "price": "101.45", "volume": "30"}],
            ]) as cli,
        ):
            self.assertEqual(fetch_longbridge_realtime_quotes(["AAPL", "MSFT"]), [])
            quote, = fetch_longbridge_realtime_quotes(["AAPL", "MSFT"])
        self.assertEqual(quote["ticker"], "MSFT")
        self.assertEqual([c.args[1][1] for c in cli.call_args_list[1::2]], ["AAPL.US", "MSFT.US"])

    def test_longbridge_realtime_quotes_select_post_market_price(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="cli_oauth",
        )
        with (
            patch("app.services.market.market_data.load_broker_settings", return_value=settings),
            patch(
                "app.services.market.market_data.nyse_market_session_state",
                return_value={"session": "post", "session_date": "2026-07-20"},
            ),
            patch(
                "app.services.market.market_data.run_longbridge_cli_json",
                return_value=[{
                    "symbol": "DRAM.US",
                    "last": "55.12",
                    "prev_close": "53.30",
                    "post_market": {"last": "54.88", "prev_close": "55.12", "timestamp": "2026-07-20T21:30:47Z"},
                }],
            ),
        ):
            quotes = fetch_longbridge_realtime_quotes(["DRAM"])

        self.assertEqual(quotes[0]["price"], 54.88)
        self.assertEqual(quotes[0]["previous_close"], 53.30)
        self.assertEqual(quotes[0]["timestamp"], "2026-07-20 17:30")
        self.assertEqual(quotes[0]["session"], "post")

    def test_longbridge_realtime_quotes_select_overnight_price_and_trading_date(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="cli_oauth",
        )
        cases = [
            (
                "winter evening open", "2026-12-07T01:00:00Z", "2026-12-07T01:00:00Z",
                "2026-12-06 20:00", "2026-12-07",
            ),
            (
                "winter last trade carried past midnight", "2026-12-07T05:01:00Z", "2026-12-07T01:59:00Z",
                "2026-12-06 20:59", "2026-12-07",
            ),
            (
                "summer trade during request", "2026-07-28T04:20:00Z", "2026-07-28T04:20:01Z",
                "2026-07-28 00:20", "2026-07-28",
            ),
        ]
        for label, requested_at, quote_at, expected_timestamp, expected_date in cases:
            requested_time = pd.Timestamp(requested_at)
            received_time = requested_time + pd.Timedelta(seconds=2)
            with (
                self.subTest(label),
                patch.object(pd.Timestamp, "now", side_effect=[requested_time, received_time]),
                patch("app.services.market.market_data.load_broker_settings", return_value=settings),
                patch(
                    "app.services.market.market_data.run_longbridge_cli_json",
                    return_value=[{
                        "symbol": "DRAM.US",
                        "last": "52.43",
                        "prev_close": "53.10",
                        "overnight": {"last": "49.40", "prev_close": "52.43", "timestamp": quote_at},
                    }],
                ),
            ):
                quotes = fetch_longbridge_realtime_quotes(["DRAM"])

                self.assertEqual(quotes[0]["price"], 49.40)
                self.assertEqual(quotes[0]["previous_close"], 52.43)
                self.assertEqual(quotes[0]["timestamp"], expected_timestamp)
                self.assertEqual(quotes[0]["session"], "overnight")
                self.assertEqual(quotes[0]["session_date"], expected_date)

    def test_invalid_overnight_close_never_falls_back_to_the_older_regular_reference(self) -> None:
        for value in (None, "0", "-1", "NaN", "inf", "invalid", True):
            with (
                self.subTest(value=value),
                patch.object(pd.Timestamp, "now", return_value=pd.Timestamp("2026-12-07T08:33:00Z")),
                patch("app.services.market.market_data.load_broker_settings", return_value=BrokerSettings()),
                patch("app.services.market.market_data.run_longbridge_cli_json", return_value=[{
                    "symbol": "QQQ.US", "prev_close": "99",
                    "overnight": {"last": "101", "prev_close": value, "timestamp": "2026-12-07T08:32:59Z"},
                }]),
            ):
                quote, = fetch_longbridge_realtime_quotes(["QQQ"])
                self.assertEqual(quote["price"], 101)
                self.assertNotIn("previous_close", quote)

    def test_sunday_open_skips_zero_volume_resets_until_the_first_overnight_trade(self) -> None:
        now = pd.Timestamp("2026-12-21T01:00:06Z")
        reset = {
            "last": "100", "prev_close": "100", "high": "0", "low": "0",
            "volume": 0, "turnover": "0", "timestamp": "2026-12-21T01:00:00Z",
        }
        post = {"last": "101", "volume": 10, "timestamp": "2026-12-19T00:59:42Z"}
        rows = [
            {"symbol": "AAPL.US", "overnight": reset, "post_market": post},
            {"symbol": "QQQ.US", "overnight": {**reset, "volume": "0"}},
            {"symbol": "SPY.US", "overnight": reset, "post_market": {**post, "timestamp": "2026-12-18T00:59:42Z"}},
            {"symbol": "NVDA.US", "overnight": {**reset, "volume": 1, "last": "102"}, "post_market": post},
            {"symbol": "MSFT.US", "post_market": post},
        ]
        with (
            patch.object(pd.Timestamp, "now", return_value=now),
            patch("app.services.market.market_data.load_broker_settings", return_value=BrokerSettings()),
            patch("app.services.market.market_data.run_longbridge_cli_json", return_value=rows),
        ):
            quotes = fetch_longbridge_realtime_quotes(["AAPL", "QQQ", "SPY", "NVDA", "MSFT"])
        self.assertEqual(
            [(q["ticker"], q["price"], q["session"], q["session_date"], q["observed_at"]) for q in quotes],
            [
                ("AAPL", 101, "post", "2026-12-18", "2026-12-18T19:59:42-05:00"),
                ("NVDA", 102, "overnight", "2026-12-21", "2026-12-20T20:00:00-05:00"),
                ("MSFT", 101, "post", "2026-12-18", "2026-12-18T19:59:42-05:00"),
            ],
        )

    def test_longbridge_realtime_quotes_reject_unusable_overnight_timestamps(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="cli_oauth",
        )
        requested_time = pd.Timestamp("2026-12-07T08:59:58Z")
        received_time = pd.Timestamp("2026-12-07T09:00:00Z")
        cases = [
            ("missing", None),
            ("empty", ""),
            ("malformed", "invalid"),
            ("timezone-less", "2026-12-07T08:59:56"),
            ("array", ["2026-12-07T08:59:59Z"]),
            ("previous overnight session", "2026-12-04T08:59:00Z"),
            ("before the overnight open", "2026-12-07T00:59:59Z"),
            ("next session at the overnight close", "2026-12-07T09:00:00Z"),
        ]
        for label, quote_at in cases:
            with (
                self.subTest(label),
                patch.object(pd.Timestamp, "now", side_effect=[requested_time, received_time]),
                patch("app.services.market.market_data.load_broker_settings", return_value=settings),
                patch(
                    "app.services.market.market_data.run_longbridge_cli_json",
                    return_value=[{
                        "symbol": "DRAM.US",
                        "overnight": {"last": "49.40", "timestamp": quote_at},
                    }],
                ),
            ):
                self.assertEqual(fetch_longbridge_realtime_quotes(["DRAM"]), [])

    def test_longbridge_realtime_quotes_reject_date_only_at_summer_overnight_open(self) -> None:
        settings = BrokerSettings(selected_broker="longbridge", longbridge_auth_mode="cli_oauth")
        reference = pd.Timestamp("2026-07-14T00:01:00Z")
        with (
            patch.object(pd.Timestamp, "now", return_value=reference),
            patch("app.services.market.market_data.load_broker_settings", return_value=settings),
            patch(
                "app.services.market.market_data.run_longbridge_cli_json",
                return_value=[{
                    "symbol": "DRAM.US",
                    "overnight": {"last": "49.40", "timestamp": "2026-07-14"},
                }],
            ),
        ):
            self.assertEqual(fetch_longbridge_realtime_quotes(["DRAM"]), [])

    def test_longbridge_crossing_into_premarket_selects_fresh_premarket_snapshot(self) -> None:
        settings = BrokerSettings(selected_broker="longbridge", longbridge_auth_mode="cli_oauth")
        requested = pd.Timestamp("2026-12-07T08:59:58Z")
        received = pd.Timestamp("2026-12-07T09:00:03Z")
        for timestamp, expected in [
            ("2026-12-07T09:00:01Z", 50.01),
            ("2026-12-04T09:00:01Z", None),
        ]:
            with (
                self.subTest(timestamp=timestamp),
                patch.object(pd.Timestamp, "now", side_effect=[requested, received]),
                patch("app.services.market.market_data.load_broker_settings", return_value=settings),
                patch(
                    "app.services.market.market_data.run_longbridge_cli_json",
                    return_value=[{
                        "symbol": "DRAM.US",
                        "overnight": {"last": "49.40", "timestamp": "2026-12-07T08:59:57Z"},
                        "prev_close": "51.40",
                        "pre_market": {"last": "50.01", "prev_close": "50.10", "timestamp": timestamp},
                    }],
                ),
            ):
                quotes = fetch_longbridge_realtime_quotes(["DRAM"])

            if expected is None:
                self.assertEqual(quotes, [])
            else:
                self.assertEqual(quotes[0]["price"], expected)
                self.assertEqual(quotes[0]["session"], "pre")
                self.assertEqual(quotes[0]["previous_close"], 50.10)

    def test_longbridge_realtime_quotes_reject_overnight_timestamp_after_receipt(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="cli_oauth",
        )
        requested_time = pd.Timestamp("2026-12-07T08:59:56Z")
        received_time = pd.Timestamp("2026-12-07T08:59:58Z")
        with (
            patch.object(pd.Timestamp, "now", side_effect=[requested_time, received_time]),
            patch("app.services.market.market_data.load_broker_settings", return_value=settings),
            patch(
                "app.services.market.market_data.run_longbridge_cli_json",
                return_value=[{
                    "symbol": "DRAM.US",
                    "overnight": {"last": "49.40", "timestamp": "2026-12-07T08:59:59Z"},
                }],
            ),
        ):
            self.assertEqual(fetch_longbridge_realtime_quotes(["DRAM"]), [])

    def test_longbridge_realtime_quotes_fail_closed_for_transport_errors(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="cli_oauth",
        )
        with (
            patch("app.services.market.market_data.load_broker_settings", return_value=settings),
            patch(
                "app.services.market.market_data.nyse_market_session_state",
                return_value={"session": "intraday", "session_date": "2026-07-20"},
            ),
            patch(
                "app.services.market.market_data.run_longbridge_cli_json",
                side_effect=RuntimeError("offline"),
            ),
        ):
            quotes = fetch_longbridge_realtime_quotes(["DRAM"])

        self.assertEqual(quotes, [])

    def test_longbridge_closed_quotes_retain_latest_completed_post_market_price(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="cli_oauth",
        )
        cases = [
            (
                "Friday after post-market",
                "2026-10-31T00:10:00Z",
                "2026-10-30T23:59:30Z",
                "2026-10-30 19:59",
            ),
            (
                "Weekend with provider timezone conversion",
                "2026-10-31T15:00:00Z",
                "2026-10-31T07:59:30+08:00",
                "2026-10-30 19:59",
            ),
            (
                "Observed holiday after an early close",
                "2026-07-03T18:00:00Z",
                "2026-07-02T20:30:00Z",
                "2026-07-02 16:30",
            ),
            (
                "Early close after the abbreviated post-market ends",
                "2026-11-27T22:01:00Z",
                "2026-11-27T18:30:00Z",
                "2026-11-27 13:30",
            ),
        ]
        for label, reference, quote_timestamp, expected_timestamp in cases:
            with self.subTest(label=label):
                session_state = nyse_market_session_state(
                    reference, include_overnight=True
                )
                self.assertEqual(session_state["session"], "off")
                with (
                    patch("app.services.market.market_data.load_broker_settings", return_value=settings),
                    patch(
                        "app.services.market.market_data.nyse_market_session_state",
                        return_value=session_state,
                    ),
                    patch(
                        "app.services.market.market_data.run_longbridge_cli_json",
                        return_value=[{
                            "symbol": "DRAM.US",
                            "last": "55.12",
                            "post_market": {
                                "last": "54.88", "timestamp": quote_timestamp
                            },
                        }],
                    ) as cli_json,
                ):
                    quotes = fetch_longbridge_realtime_quotes(["DRAM"])

                self.assertEqual(quotes, [{
                    "ticker": "DRAM",
                    "price": 54.88,
                    "timestamp": expected_timestamp,
                    "observed_at": pd.Timestamp(quote_timestamp).tz_convert("America/New_York").isoformat(),
                    "session": "post",
                    "session_date": expected_timestamp[:10],
                    "market": "US",
                    "source": "longbridge",
                }])
                cli_json.assert_called_once()

    def test_longbridge_closed_quotes_reject_unusable_post_market_snapshots(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="cli_oauth",
        )
        reference = "2026-10-31T15:00:00Z"
        cases = [
            ("previous trading day", "54.88", "2026-10-29T23:59:30Z"),
            ("future trading day", "54.88", "2026-11-02T22:30:00Z"),
            ("missing timestamp", "54.88", None),
            ("empty timestamp", "54.88", ""),
            ("malformed timestamp", "54.88", "invalid"),
            ("timestamp array", "54.88", ["2026-10-30T23:59:30Z"]),
            ("timestamp object", "54.88", {"timestamp": "2026-10-30T23:59:30Z"}),
            ("pre-market timestamp", "54.88", "2026-10-30T12:30:00Z"),
            ("regular-session timestamp", "54.88", "2026-10-30T19:30:00Z"),
            ("after post-market timestamp", "54.88", "2026-10-31T00:01:00Z"),
            ("zero price", "0", "2026-10-30T23:59:30Z"),
            ("negative price", "-1", "2026-10-30T23:59:30Z"),
            ("NaN price", "nan", "2026-10-30T23:59:30Z"),
            ("infinite price", "inf", "2026-10-30T23:59:30Z"),
            ("malformed price", "invalid", "2026-10-30T23:59:30Z"),
        ]
        for label, price, quote_timestamp in cases:
            with (
                self.subTest(label=label),
                patch("app.services.market.market_data.load_broker_settings", return_value=settings),
                patch(
                    "app.services.market.market_data.nyse_market_session_state",
                    return_value=nyse_market_session_state(reference, include_overnight=True),
                ),
                patch(
                    "app.services.market.market_data.run_longbridge_cli_json",
                    return_value=[{
                        "symbol": "DRAM.US",
                        "post_market": {"last": price, "timestamp": quote_timestamp},
                    }],
                ),
            ):
                self.assertEqual(fetch_longbridge_realtime_quotes(["DRAM"]), [])

    def test_longbridge_early_close_post_market_rejects_future_timestamp(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="cli_oauth",
        )
        with (
            patch.object(pd.Timestamp, "now", return_value=pd.Timestamp("2026-11-27T18:45:00Z")),
            patch("app.services.market.market_data.load_broker_settings", return_value=settings),
            patch(
                "app.services.market.market_data.nyse_market_session_state",
                return_value=nyse_market_session_state(
                    "2026-11-27T18:45:00Z", include_overnight=True
                ),
            ),
            patch(
                "app.services.market.market_data.run_longbridge_cli_json",
                return_value=[{
                    "symbol": "DRAM.US",
                    "post_market": {"last": "54.88", "timestamp": "2026-11-27T19:00:00Z"},
                }],
            ),
        ):
            self.assertEqual(fetch_longbridge_realtime_quotes(["DRAM"]), [])

    def test_longbridge_closed_quotes_do_not_substitute_pre_market_or_regular_snapshots(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="cli_oauth",
        )
        with (
            patch("app.services.market.market_data.load_broker_settings", return_value=settings),
            patch(
                "app.services.market.market_data.nyse_market_session_state",
                return_value=nyse_market_session_state(
                    "2026-10-31T15:00:00Z", include_overnight=True
                ),
            ),
            patch(
                "app.services.market.market_data.run_longbridge_cli_json",
                return_value=[{
                    "symbol": "DRAM.US",
                    "last": "55.12",
                    "timestamp": "2026-10-30T19:59:30Z",
                    "pre_market": {"last": "54.88", "timestamp": "2026-10-30T12:30:00Z"},
                }],
            ),
        ):
            self.assertEqual(fetch_longbridge_realtime_quotes(["DRAM"]), [])

    def test_longbridge_realtime_quotes_skip_transport_outside_supported_scope(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="cli_oauth",
        )
        cases = [
            ("off", "2800.HK"),
            ("intraday", "2800.HK"),
            ("off", "000660.KS"),
            ("invalid", "DRAM"),
        ]
        for session, ticker in cases:
            with (
                self.subTest(session=session, ticker=ticker),
                patch("app.services.market.market_data.load_broker_settings", return_value=settings),
                patch(
                    "app.services.market.market_data.nyse_market_session_state",
                    return_value={
                        "session": session,
                        "session_date": "2026-10-31",
                        "as_of": "2026-10-31T15:00:00Z",
                    },
                ),
                patch("app.services.market.market_data.run_longbridge_cli_json") as cli_json,
            ):
                self.assertEqual(fetch_longbridge_realtime_quotes([ticker]), [])
                cli_json.assert_not_called()

    def test_longbridge_realtime_quotes_support_legacy_api_key_configuration(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="legacy_apikey",
            longbridge_app_key="key",
            longbridge_app_secret="secret",
            longbridge_access_token="token",
        )
        quote_context = SimpleNamespace(
            quote=lambda symbols: [SimpleNamespace(
                symbol="DRAM.US",
                pre_market_quote=SimpleNamespace(
                    last_done="54.39",
                    timestamp="2026-07-20T12:29:47Z",
                ),
            )]
        )
        with (
            patch("app.services.market.market_data.load_broker_settings", return_value=settings),
            patch(
                "app.services.market.market_data.nyse_market_session_state",
                return_value={"session": "pre", "session_date": "2026-07-20"},
            ),
            patch(
                "app.services.market.market_data.get_longbridge_quote_context",
                return_value=quote_context,
            ) as context_mock,
        ):
            quotes = fetch_longbridge_realtime_quotes(["DRAM"])

        self.assertEqual(quotes[0]["price"], 54.39)
        self.assertEqual(quotes[0]["source"], "longbridge")
        context_mock.assert_called_once_with(settings)

    def test_longbridge_sdk_accepts_aware_overnight_quote_after_midnight(self) -> None:
        settings = BrokerSettings(
            selected_broker="longbridge",
            longbridge_auth_mode="legacy_apikey",
            longbridge_app_key="key",
            longbridge_app_secret="secret",
            longbridge_access_token="token",
        )
        reference = pd.Timestamp("2026-12-07T05:02:00Z")
        quote_context = SimpleNamespace(quote=lambda symbols: [SimpleNamespace(
            symbol="DRAM.US",
            overnight_quote=SimpleNamespace(
                last_done="49.40",
                prev_close="49.25",
                timestamp=pd.Timestamp("2026-12-07T00:01:00-05:00").to_pydatetime(),
            ),
        )])
        with (
            patch.object(pd.Timestamp, "now", return_value=reference),
            patch("app.services.market.market_data.load_broker_settings", return_value=settings),
            patch("app.services.market.market_data.get_longbridge_quote_context", return_value=quote_context),
        ):
            quote, = fetch_longbridge_realtime_quotes(["DRAM"])

        self.assertEqual((quote["session"], quote["session_date"]), ("overnight", "2026-12-07"))
        self.assertEqual(quote["timestamp"], "2026-12-07 00:01")
        self.assertEqual(quote["previous_close"], 49.25)
