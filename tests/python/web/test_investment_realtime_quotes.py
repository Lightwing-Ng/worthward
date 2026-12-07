"""Realtime investment quote endpoint boundary coverage.

Code version: v1.0.0
"""

from __future__ import annotations

import unittest
from unittest.mock import patch

import pandas as pd

from app import create_app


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
                        }],
                        [{
                            "ticker": "DRAM", "price": 50.01, "source": "longbridge",
                            "session": second_session, "session_date": "2026-12-07",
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
            return [{"ticker": "AAPL", "price": 200.0, "source": "yfinance"}]

        with (
            patch.object(pd.Timestamp, "now", side_effect=lambda tz=None: clock),
            patch(
                "app.web.runtime.fetch_longbridge_realtime_quotes",
                return_value=[{
                    "ticker": "DRAM", "price": 49.40, "source": "longbridge",
                    "session": "overnight", "session_date": "2026-12-07",
                }],
            ),
            patch("app.web.runtime.fetch_yfinance_realtime_quotes", side_effect=yahoo_after_boundary),
        ):
            response = create_app().test_client().get(
                "/api/investment/realtime-quotes?ticker=DRAM&ticker=AAPL"
            )

        self.assertEqual(response.get_json()["quotes"], [
            {"ticker": "AAPL", "price": 200.0, "source": "yfinance"},
        ])
