"""Return comparison status and recovery across dividend modes.

Code version: v1.0.1
"""

from __future__ import annotations

import unittest
from unittest.mock import patch

import pandas as pd

from app import create_app
from app.services.market import comparison_distributions
from tests.factories.market import close_frame_for_dates, quote_profile_stub


class DistributionStatusTests(unittest.TestCase):
    def test_return_comparison_reports_unverified_distributions_and_recovers(self) -> None:
        dates = ["2026-01-09", "2026-02-12", "2026-03-05", "2026-03-12", "2026-03-13"]
        frame = close_frame_for_dates(dates, [100, 100, 100, 95, 100], dividends=[1, 2, 0, 0, 0])
        frame["Stock Splits"] = 0.0
        events = {pd.Timestamp(dates[i]): float(v) for i, v in [(0, 1), (1, 2), (3, 5)]}
        path = "/workspaces/compare?ticker=VTI&ticker=VIG&range=custom&from=2026-03-05&to=2026-03-13"
        comparison_distributions._snapshot.cache_clear()
        self.addCleanup(comparison_distributions._snapshot.cache_clear)

        def provider(symbol):
            if symbol == "VIG":
                raise TimeoutError()
            return events

        with (
            patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
            patch("app.web.runtime.fetch_history", return_value=frame),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
            patch.object(comparison_distributions, "is_remote_market_access_disabled", return_value=False),
            patch.object(comparison_distributions, "_nasdaq_events", side_effect=provider),
            patch.object(comparison_distributions, "digrin_cash_events", side_effect=TimeoutError()) as alternate,
        ):
            client = create_app().test_client()
            failed = client.get(path).get_data(as_text=True)
            self.assertIn('<strong data-distribution-tickers>VIG</strong>', failed)
            self.assertIn('role="status">', failed)
            self.assertIn("Returns and yields may be incomplete.", failed)
            self.assertNotIn("winner-badge-total-return", failed)
            self.assertNotIn("winner-badge-dividend-yield", failed)
            price = client.get(path + "&return=price").get_data(as_text=True)
            self.assertIn("Yields may be incomplete.", price)
            self.assertIn("winner-badge-total-return", price)
            self.assertNotIn("winner-badge-dividend-yield", price)
            alternate.side_effect = None
            alternate.return_value = events
            for query, expected in (("", "5.00%"), ("&dividends=1", "5.26%"), ("&return=price", "0.00%")):
                html = client.get(path + query).get_data(as_text=True)
                self.assertIn('id="compare_distribution_notice" class="compare-summary-date-range" role="status" hidden', html)
                self.assertEqual(html.count(f'data-numeric-display-value="{expected}"'), 2)
                self.assertEqual(html.count('data-numeric-display-value="8.00%"'), 2)
                self.assertIn("winner-badge-total-return", html)
                self.assertIn("winner-badge-dividend-yield", html)
        self.assertEqual(frame["Dividends"].tolist(), [1, 2, 0, 0, 0])

    def test_future_matches_cannot_certify_an_earlier_comparison(self) -> None:
        dates = ["2026-01-07", "2026-02-04", "2026-03-04", "2026-04-08"]
        frame = close_frame_for_dates(dates, [50, 51, 52, 53], dividends=[0.5, 0, 0.7, 0.8])
        frame["Stock Splits"] = 0.0
        events = dict(zip(frame["Date"], [0.5, 0.6, 0.7, 0.8], strict=True))
        comparison_distributions._snapshot.cache_clear()
        self.addCleanup(comparison_distributions._snapshot.cache_clear)
        with (
            patch("app.web.runtime.ensure_latest_daily_caches", return_value=[]),
            patch("app.web.runtime.fetch_history", return_value=frame),
            patch("app.web.runtime.fetch_quote_profile", side_effect=quote_profile_stub),
            patch("app.web.runtime.record_ticker_usage"),
            patch.object(comparison_distributions, "is_remote_market_access_disabled", return_value=False),
            patch.object(comparison_distributions, "_nasdaq_events", return_value=events),
            patch.object(comparison_distributions, "digrin_cash_events", side_effect=TimeoutError()),
        ):
            html = create_app().test_client().get(
                "/workspaces/compare?ticker=VTI&ticker=VIG&range=custom&from=2026-01-07&to=2026-02-04"
            ).get_data(as_text=True)
        self.assertTrue('<strong data-distribution-tickers>VTI, VIG</strong>' in html)
        self.assertNotIn("winner-badge-total-return", html)
        self.assertNotIn("winner-badge-dividend-yield", html)
