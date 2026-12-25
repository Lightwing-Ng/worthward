"""
Tests for authoritative historical market-cap derivation.

Code version: v0.11.7
"""

from __future__ import annotations

from app.infrastructure.storage import read_market_frame, write_market_frame_atomic

import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import pandas as pd

from app.core.markets.identity import PRICE_QUOTE_CURRENCY_ATTR
from app.services.analysis.comparisons import build_series_payload
from app.services.market import market_cap
from app.services.market.market_cap import (
    build_market_cap_history,
    build_market_cap_series_payload,
    fetch_reported_shares,
    resolve_stock_split_events,
)


class _TickerWithShares:
    def get_shares_full(self, start=None, end=None):
        del start, end
        return pd.Series(
            [10.0, 20.0],
            index=pd.to_datetime(["2026-01-01", "2026-01-03"], utc=True),
        )


class _TickerWithSplits:
    def __init__(self, values: pd.Series):
        self.values = values

    def get_splits(self, period="max"):
        if period != "max":
            raise AssertionError(f"Unexpected split period: {period}")
        return self.values


class _TickerWithoutShares:
    def get_shares_full(self, start=None, end=None):
        del start, end
        return pd.Series(dtype="float64")


class MarketCapTests(unittest.TestCase):
    def test_unreadable_fx_cache_allows_provider_attempt(self) -> None:
        with tempfile.TemporaryDirectory() as tempdir:
            cache_path = Path(tempdir) / "HKD.sqlite3"
            invalid_frame = b"invalid SQLite frame"
            cache_path.write_bytes(invalid_frame)
            with (
                patch.object(market_cap, "fx_store_path_for", return_value=cache_path),
                patch.object(
                    market_cap,
                    "download_yahoo_chart_daily_history",
                    side_effect=OSError("temporarily offline"),
                ) as download,
            ):
                self.assertTrue(market_cap.load_fx_history("HKD").empty)
                with self.assertRaisesRegex(ValueError, "USD FX history is unavailable"):
                    market_cap.fetch_usd_exchange_rate_history(
                        "HKD", pd.Timestamp("2026-11-06"), pd.Timestamp("2026-11-12")
                    )
            download.assert_called_once()
            self.assertEqual(cache_path.read_bytes(), invalid_frame)

    def test_reported_shares_uses_direct_yahoo_timeseries_when_yfinance_is_rate_limited(self) -> None:
        class _Response:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc_value, traceback):
                del exc_type, exc_value, traceback
                return False

            def read(self):
                return b'''{
                    "timeseries": {
                        "result": [{
                            "timestamp": [1767225600, 1767398400],
                            "shares_out": [5969782550, 5969782550]
                        }]
                    }
                }'''

        with tempfile.TemporaryDirectory() as tempdir:
            isolated_path = Path(tempdir) / "shares" / "005930.KS.sqlite3"
            with (
                patch("app.services.market.market_cap.shares_store_path_for", return_value=isolated_path),
                patch(
                    "app.services.market.market_cap.yf.Ticker",
                    side_effect=market_cap.yf.exceptions.YFRateLimitError(),
                ),
                patch("app.services.market.market_cap.open_scoped_network_url", return_value=_Response()) as open_mock,
            ):
                result = fetch_reported_shares(
                    "005930.KS",
                    pd.Timestamp("2026-01-01"),
                    pd.Timestamp("2026-01-03"),
                )

        self.assertEqual(result["Shares"].tolist(), [5_969_782_550.0, 5_969_782_550.0])
        self.assertEqual(result.attrs["reported_shares_source"], "yfinance_reported_shares")
        request = open_mock.call_args.args[0]
        self.assertIn("query1.finance.yahoo.com/ws/fundamentals-timeseries", request.full_url)
        self.assertIn("symbol=005930.KS", request.full_url)

    def test_sec_json_uses_the_scoped_network_transport(self) -> None:
        class _Response:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc_value, traceback):
                del exc_type, exc_value, traceback
                return False

            def read(self):
                return b'{"ok": true}'

        with patch("app.services.market.market_cap.open_scoped_network_url", return_value=_Response()) as open_mock:
            result = market_cap._sec_json("https://data.sec.gov/example.json")

        self.assertEqual(result, {"ok": True})
        request = open_mock.call_args.args[0]
        self.assertEqual(request.full_url, "https://data.sec.gov/example.json")
        self.assertEqual(request.get_header("User-agent"), market_cap.SEC_USER_AGENT)

    def test_sec_reported_shares_reads_multi_class_filing_xbrl_when_company_facts_are_empty(self) -> None:
        company_facts = {"facts": {"dei": {}, "us-gaap": {}}}
        submissions = {
            "filings": {
                "recent": {
                    "form": ["10-K"],
                    "accessionNumber": ["0001326801-26-000001"],
                    "primaryDocument": ["meta-20251231.htm"],
                    "filingDate": ["2026-01-30"],
                },
            },
        }
        filing_xml = b'''<?xml version="1.0" encoding="UTF-8"?>
        <xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance"
              xmlns:xbrldi="http://xbrl.org/2006/xbrldi"
              xmlns:dei="http://xbrl.org/2022-01-31/dei">
          <xbrli:context id="class-a"><xbrli:entity><xbrli:identifier>1326801</xbrli:identifier>
            <xbrli:segment><xbrldi:explicitMember dimension="class">class-a</xbrldi:explicitMember></xbrli:segment>
          </xbrli:entity><xbrli:period><xbrli:instant>2026-01-23</xbrli:instant></xbrli:period></xbrli:context>
          <xbrli:context id="class-b"><xbrli:entity><xbrli:identifier>1326801</xbrli:identifier>
            <xbrli:segment><xbrldi:explicitMember dimension="class">class-b</xbrldi:explicitMember></xbrli:segment>
          </xbrli:entity><xbrli:period><xbrli:instant>2026-01-23</xbrli:instant></xbrli:period></xbrli:context>
          <dei:EntityCommonStockSharesOutstanding contextRef="class-a" unitRef="shares">2187177748</dei:EntityCommonStockSharesOutstanding>
          <dei:EntityCommonStockSharesOutstanding contextRef="class-b" unitRef="shares">342377716</dei:EntityCommonStockSharesOutstanding>
        </xbrl>'''

        class _Response:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc_value, traceback):
                del exc_type, exc_value, traceback
                return False

            def read(self):
                return filing_xml

        with (
            patch("app.services.market.market_cap._sec_ticker_cik", return_value=1326801),
            patch(
                "app.services.market.market_cap._sec_json",
                side_effect=[company_facts, submissions],
            ),
            patch("app.services.market.market_cap.open_scoped_network_url", return_value=_Response()),
        ):
            result = market_cap.fetch_sec_reported_shares(
                "META",
                start=pd.Timestamp("2026-01-01"),
                end=pd.Timestamp("2026-02-01"),
            )

        self.assertEqual(result.to_dict("records"), [{
            "Date": pd.Timestamp("2026-01-30"),
            "Shares": 2_529_555_464.0,
        }])
        self.assertEqual(result.attrs["reported_shares_scope"], "issuer_total")

    def test_non_us_market_cap_is_converted_with_each_day_usd_fx_close(self) -> None:
        prices = pd.DataFrame({
            "Date": pd.to_datetime(["2026-07-13 04:00", "2026-07-14 04:00"], utc=True),
            "Close": [100.0, 120.0],
        })
        shares = pd.DataFrame({
            "Date": pd.to_datetime(["2026-01-01"]),
            "Shares": [10.0],
        })
        fx_history = pd.DataFrame(
            {"Close": [8.0, 7.5]},
            index=pd.to_datetime(["2026-07-13", "2026-07-14"]),
        )
        with tempfile.TemporaryDirectory() as tempdir:
            fx_path = Path(tempdir) / "fx" / "HKD.sqlite3"
            with (
                patch("app.services.market.market_cap.fetch_reported_shares", return_value=shares),
                patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=False),
                patch("app.services.market.market_cap.fx_store_path_for", return_value=fx_path),
                patch(
                    "app.services.market.market_cap.download_yahoo_chart_daily_history",
                    return_value=fx_history,
                ) as fx_download,
            ):
                payload = build_market_cap_series_payload("0700.HK", prices)

        self.assertEqual(payload.market_caps, [125.0, 160.0])
        self.assertEqual(payload.raw_dates, ["2026-07-13 00:00", "2026-07-14 00:00"])
        self.assertEqual(payload.market_cap_currency, "USD")
        self.assertEqual(payload.market_cap_source, "cached_reported_shares_converted_to_usd")
        self.assertEqual(fx_download.call_args.args[0], "HKD=X")
        self.assertEqual(market_cap.market_currency_for_ticker("NESN.SW"), "CHF")
        self.assertEqual(market_cap.market_currency_for_ticker("NOVO-B.CO"), "DKK")
        self.assertEqual(market_cap.market_currency_for_ticker("EQNR.OL"), "NOK")
        self.assertEqual(market_cap.market_currency_for_ticker("VOLV-B.ST"), "SEK")
        self.assertEqual(market_cap.market_currency_for_ticker("GARAN.IS"), "TRY")
        self.assertEqual(market_cap.market_currency_for_ticker("CDR.WA"), "PLN")

    def test_fx_alignment_preserves_subsecond_order_across_datetime_resolutions(self) -> None:
        history = pd.DataFrame({
            "Date": pd.Series(["2026-01-05 10:00:00.000000999"], dtype="datetime64[ns]"),
            "MarketCap": [100.0],
        })
        rates = pd.DataFrame({
            "Date": pd.Series(
                ["2026-01-05 10:00:00", "2026-01-05 10:00:00.000001"],
                dtype="datetime64[us]",
            ),
            "UsdPerUnit": [1.25, 1.30],
        })
        with patch.object(market_cap, "fetch_usd_exchange_rate_history", return_value=rates):
            converted = market_cap._convert_market_cap_history_to_usd("GBP", history)

        self.assertEqual(converted["MarketCap"].tolist(), [125.0])
        self.assertEqual(converted["Date"].tolist(), history["Date"].tolist())
        self.assertEqual(str(rates["Date"].dtype), "datetime64[us]")

    def test_hsbc_listing_price_units_and_usd_market_caps_agree(self) -> None:
        rows = [
            ("HSBA.L", 1_000.0, "GBX", 1, 10.0, "yfinance_reported_shares"),
            ("0005.HK", 100.0, "HKD", 1, 10.0, "yfinance_reported_shares"),
            ("HSBC.US", 62.5, "USD", 5, 2.0, "yfinance_reported_shares"),
            ("HSBC", 62.5, "USD", 5, 10.0, "sec_reported_shares"),
        ]
        day = pd.Timestamp("2026-01-05")
        fx_by_currency = {"GBP": 1.25, "HKD": 0.125}
        for ticker, close, quote_currency, ratio, shares, source in rows:
            with self.subTest(ticker=ticker, source=source):
                prices = pd.DataFrame({"Date": [day], "Close": [close]})
                reported_shares = pd.DataFrame({"Date": [day], "Shares": [shares]})
                reported_shares.attrs["reported_shares_source"] = source
                if source == "sec_reported_shares":
                    reported_shares.attrs["reported_shares_scope"] = "issuer_total"
                quote = build_series_payload(ticker, prices)
                with (
                    patch.object(market_cap, "fetch_reported_shares", return_value=reported_shares),
                    patch.object(market_cap, "_is_recent_market_cap_window", return_value=False),
                    patch.object(
                        market_cap, "fetch_usd_exchange_rate_history",
                        side_effect=lambda currency, start, end: pd.DataFrame(
                            {"Date": [day], "UsdPerUnit": [fx_by_currency[currency]]}
                        ),
                    ),
                ):
                    cap = build_market_cap_series_payload(ticker, prices)

                self.assertEqual(quote.prices, [close])
                self.assertEqual(quote.quote_currency, quote_currency)
                self.assertEqual(quote.ordinary_shares_per_unit, ratio)
                self.assertEqual(cap.market_cap_currency, "USD")
                self.assertEqual(cap.market_caps, [125.0])
        self.assertEqual(market_cap.yahoo_quote_symbol("5.HK"), "0005.HK")

    def test_london_quote_uses_provider_currency_and_preserves_major_units(self) -> None:
        day = pd.Timestamp("2026-01-05")
        prices = pd.DataFrame({"Date": [day], "Close": [25.0]})
        shares = pd.DataFrame({"Date": [day], "Shares": [4.0]})
        with self.assertRaisesRegex(ValueError, "native price quote unit"):
            build_market_cap_history("UNVERIFIED.L", prices)

        # USD-traded London counters must not receive either a GBP FX rate or a
        # pence factor. A provider using major GBP receives FX but no pence factor.
        for currency, expected in (("USD", 100.0), ("GBP", 125.0), ("GBp", 1.25)):
            with self.subTest(currency=currency):
                prices.attrs[PRICE_QUOTE_CURRENCY_ATTR] = currency
                with (
                    patch.object(market_cap, "fetch_reported_shares", return_value=shares),
                    patch.object(
                        market_cap,
                        "fetch_usd_exchange_rate_history",
                        return_value=pd.DataFrame({"Date": [day], "UsdPerUnit": [1.25]}),
                    ) as exchange_rates,
                ):
                    cap = build_market_cap_history("OTHER.L", prices)

                self.assertEqual(cap["MarketCap"].tolist(), [expected])
                if currency == "USD":
                    exchange_rates.assert_not_called()
                else:
                    self.assertEqual(exchange_rates.call_args.args[0], "GBP")

    def test_hsbc_market_cap_discards_unverified_legacy_share_basis(self) -> None:
        day = pd.Timestamp("2026-01-05")
        prices = pd.DataFrame({"Date": [day], "Close": [62.5]})
        shares = pd.DataFrame({"Date": [day], "Shares": [10.0]})
        shares.attrs["reported_shares_source"] = "merged_yfinance_and_sec_reported_shares"
        with (
            patch.object(market_cap, "fetch_reported_shares", return_value=shares),
            patch.object(market_cap, "_is_recent_market_cap_window", return_value=True),
            patch.object(market_cap, "fetch_sec_fund_net_assets", return_value=pd.DataFrame()),
            patch.object(
                market_cap, "fetch_longbridge_market_cap_snapshot",
                return_value={"last_done": 62.5, "market_cap": 125.0, "implied_shares": 2.0},
            ),
        ):
            cap = build_market_cap_history("HSBC", prices)

        self.assertEqual(cap["MarketCap"].tolist(), [125.0])
        self.assertEqual(cap.attrs["market_cap_source"], "longbridge_current")
        self.assertIsNone(cap.attrs["market_cap_cross_check"])

    def test_hsbc_shares_cache_merges_one_basis_without_converting_twice(self) -> None:
        first_day, second_day = pd.to_datetime(["2026-01-05", "2026-02-26"])
        yahoo = pd.DataFrame({"Date": [first_day], "Shares": [2.0]})
        yahoo.attrs["reported_shares_source"] = "yfinance_reported_shares"
        sec = pd.DataFrame({"Date": [second_day], "Shares": [9.5]})
        sec.attrs["reported_shares_scope"] = "issuer_total"
        with tempfile.TemporaryDirectory() as tempdir:
            isolated_path = Path(tempdir) / "shares" / "HSBC.sqlite3"
            with (
                patch.object(market_cap, "shares_store_path_for", return_value=isolated_path),
                patch.object(market_cap, "load_reported_shares", return_value=yahoo),
                patch.object(market_cap.yf, "Ticker", return_value=_TickerWithoutShares()),
                patch.object(market_cap, "fetch_yahoo_reported_shares_direct", return_value=pd.DataFrame()),
                patch.object(market_cap, "fetch_sec_reported_shares", return_value=sec),
            ):
                merged = fetch_reported_shares("HSBC", first_day, second_day)
            with patch.object(market_cap, "shares_store_path_for", return_value=isolated_path):
                cached = fetch_reported_shares("HSBC", first_day, second_day)

        self.assertEqual(merged["Shares"].tolist(), [2.0, 1.9])
        self.assertEqual(cached["Shares"].tolist(), [2.0, 1.9])
        self.assertEqual(cached.attrs["reported_shares_unit"], "ads_equivalent")
        self.assertEqual(cached.attrs["reported_shares_source"], "merged_yfinance_and_sec_reported_shares")

    def test_reported_shares_cache_hit_restores_persisted_yfinance_provenance(self) -> None:
        with tempfile.TemporaryDirectory() as tempdir:
            isolated_path = Path(tempdir) / "shares" / "AAPL.sqlite3"
            with patch(
                "app.services.market.market_cap.shares_store_path_for",
                return_value=isolated_path,
            ):
                with patch(
                    "app.services.market.market_cap.yf.Ticker",
                    return_value=_TickerWithShares(),
                ) as ticker_factory:
                    refreshed = fetch_reported_shares(
                        "AAPL",
                        pd.Timestamp("2026-01-01"),
                        pd.Timestamp("2026-01-03"),
                    )

                persisted = read_market_frame(isolated_path)
                with patch(
                    "app.services.market.market_cap.yf.Ticker",
                    side_effect=AssertionError("A fresh cache hit must not fetch remote shares"),
                ):
                    cached = fetch_reported_shares(
                        "AAPL",
                        pd.Timestamp("2026-01-01"),
                        pd.Timestamp("2026-01-03"),
                    )
                    payload = build_market_cap_series_payload(
                        "AAPL",
                        pd.DataFrame({
                            "Date": pd.to_datetime(["2026-01-01", "2026-01-03"]),
                            "Close": [100.0, 120.0],
                        }),
                    )

        self.assertEqual(ticker_factory.call_count, 1)
        self.assertEqual(refreshed.attrs["reported_shares_source"], "yfinance_reported_shares")
        self.assertEqual(persisted.attrs["reported_shares_source"], "yfinance_reported_shares")
        self.assertEqual(cached.attrs["reported_shares_source"], "yfinance_reported_shares")
        self.assertEqual(payload.market_cap_source, "yfinance_reported_shares")

    def test_reported_shares_merges_cached_and_sec_provenance(self) -> None:
        with tempfile.TemporaryDirectory() as tempdir:
            isolated_path = Path(tempdir) / "shares" / "AAPL.sqlite3"
            with patch(
                "app.services.market.market_cap.shares_store_path_for",
                return_value=isolated_path,
            ):
                with patch(
                    "app.services.market.market_cap.yf.Ticker",
                    return_value=_TickerWithShares(),
                ):
                    fetch_reported_shares(
                        "AAPL",
                        pd.Timestamp("2026-01-01"),
                        pd.Timestamp("2026-01-03"),
                    )

                os.utime(isolated_path, (0, 0))
                sec_shares = pd.DataFrame({
                    "Date": pd.to_datetime(["2026-01-05"]),
                    "Shares": [30.0],
                })
                with (
                    patch(
                        "app.services.market.market_cap.yf.Ticker",
                        return_value=_TickerWithoutShares(),
                    ),
                    patch(
                        "app.services.market.market_cap.fetch_sec_reported_shares",
                        return_value=sec_shares,
                    ),
                ):
                    merged = fetch_reported_shares(
                        "AAPL",
                        pd.Timestamp("2026-01-01"),
                        pd.Timestamp("2026-01-05"),
                    )

                persisted = read_market_frame(isolated_path)

        self.assertEqual(merged.attrs["reported_shares_source"], "merged_yfinance_and_sec_reported_shares")
        self.assertEqual(persisted.attrs["reported_shares_source"], "merged_yfinance_and_sec_reported_shares")

    def test_legacy_reported_shares_cache_uses_explicit_cached_provenance(self) -> None:
        with tempfile.TemporaryDirectory() as tempdir:
            isolated_path = Path(tempdir) / "shares" / "AAPL.sqlite3"
            isolated_path.parent.mkdir(parents=True)
            write_market_frame_atomic(isolated_path, pd.DataFrame({
                "Date": pd.to_datetime(["2026-01-01"]),
                "Shares": [10.0],
            }), index=False)
            with (
                patch("app.services.market.market_cap.shares_store_path_for", return_value=isolated_path),
                patch(
                    "app.services.market.market_cap.yf.Ticker",
                    side_effect=AssertionError("A fresh cache hit must not fetch remote shares"),
                ),
            ):
                cached = fetch_reported_shares(
                    "AAPL",
                    pd.Timestamp("2026-01-01"),
                    pd.Timestamp("2026-01-01"),
                )

        self.assertEqual(cached.attrs["reported_shares_source"], "cached_reported_shares")

    def test_yfinance_history_remains_complete_without_longbridge(self) -> None:
        prices = pd.DataFrame({
            "Date": pd.to_datetime(["2026-01-02", "2026-01-03"]),
            "Close": [100.0, 120.0],
        })
        with tempfile.TemporaryDirectory() as tempdir:
            isolated_path = Path(tempdir) / "shares" / "AAPL.sqlite3"
            with (
                patch("app.services.market.market_cap.shares_store_path_for", return_value=isolated_path),
                patch("app.services.market.market_cap.yf.Ticker", return_value=_TickerWithShares()),
                patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=True),
                patch("app.services.market.market_cap.fetch_longbridge_market_cap_snapshot", return_value=None),
            ):
                result = build_market_cap_history("AAPL", prices)

        self.assertEqual(result["MarketCap"].tolist(), [1_000.0, 2_400.0])
        self.assertEqual(result.attrs["market_cap_source"], "yfinance_reported_shares")
        self.assertIsNone(result.attrs["market_cap_cross_check"])

    def test_longbridge_provider_exception_preserves_yfinance_history(self) -> None:
        prices = pd.DataFrame({
            "Date": pd.to_datetime(["2026-01-02", "2026-01-03"]),
            "Close": [100.0, 120.0],
        })
        market_cap._LONGBRIDGE_SNAPSHOT_CACHE.clear()
        self.addCleanup(market_cap._LONGBRIDGE_SNAPSHOT_CACHE.clear)
        with tempfile.TemporaryDirectory() as tempdir:
            isolated_path = Path(tempdir) / "shares" / "AAPL.sqlite3"
            with (
                patch("app.services.market.market_cap.shares_store_path_for", return_value=isolated_path),
                patch("app.services.market.market_cap.yf.Ticker", return_value=_TickerWithShares()),
                patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=True),
                patch("app.services.market.market_cap.load_broker_settings", return_value=object()),
                patch(
                    "app.services.market.market_cap.fetch_longbridge_market_cap_snapshot_from_provider",
                    side_effect=RuntimeError("Longbridge unavailable"),
                ) as provider,
            ):
                result = build_market_cap_history("AAPL", prices)

        self.assertEqual(provider.call_count, 1)
        self.assertEqual(result["MarketCap"].tolist(), [1_000.0, 2_400.0])
        self.assertEqual(result.attrs["market_cap_source"], "yfinance_reported_shares")
        self.assertIsNone(result.attrs["market_cap_cross_check"])

    def test_market_cap_resolves_missing_split_events_from_yfinance(self) -> None:
        prices = pd.DataFrame({
            "Date": pd.to_datetime(["2024-07-17", "2024-08-29"]),
            "Close": [117.99, 117.59],
        })
        reported_shares = pd.DataFrame({
            "Date": pd.to_datetime(["2024-05-29", "2024-08-28"]),
            "Shares": [2_460_000_000.0, 24_530_000_000.0],
        })
        yfinance_splits = pd.Series(
            [10.0],
            index=pd.to_datetime(["2024-06-10"], utc=True),
        )
        with tempfile.TemporaryDirectory() as tempdir:
            isolated_path = Path(tempdir) / "splits" / "NVDA.sqlite3"
            with (
                patch("app.services.market.market_cap.splits_store_path_for", return_value=isolated_path),
                patch("app.services.market.market_cap.fetch_reported_shares", return_value=reported_shares),
                patch("app.services.market.market_cap.yf.Ticker", return_value=_TickerWithSplits(yfinance_splits)),
                patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=False),
            ):
                result = build_market_cap_history(
                    "NVDA",
                    prices,
                    resolve_missing_split_events=True,
                )
                cached = read_market_frame(isolated_path)

        self.assertEqual(cached["Date"].dt.strftime("%Y-%m-%d").tolist(), ["2024-06-10"])
        self.assertEqual(cached["Factor"].tolist(), [10.0])
        self.assertEqual(result["MarketCap"].tolist(), [
            2_902_554_000_000.0,
            2_884_482_700_000.0,
        ])

    def test_split_events_fall_back_to_yahoo_chart_when_yfinance_is_empty(self) -> None:
        prices = pd.DataFrame({
            "Date": pd.to_datetime(["2024-07-17"]),
            "Close": [117.99],
        })
        yahoo_history = pd.DataFrame(
            {
                "Close": [120.0, 117.99],
                "Stock Splits": [10.0, 0.0],
            },
            index=pd.to_datetime(["2024-06-10", "2024-07-17"]),
        )
        with tempfile.TemporaryDirectory() as tempdir:
            isolated_path = Path(tempdir) / "splits" / "NVDA.sqlite3"
            with (
                patch("app.services.market.market_cap.splits_store_path_for", return_value=isolated_path),
                patch(
                    "app.services.market.market_cap.yf.Ticker",
                    return_value=_TickerWithSplits(pd.Series(dtype="float64")),
                ),
                patch(
                    "app.services.market.market_cap.download_yahoo_chart_daily_history",
                    return_value=yahoo_history,
                ),
            ):
                result = resolve_stock_split_events("NVDA", prices)

        self.assertEqual(result["Date"].dt.strftime("%Y-%m-%d").tolist(), ["2024-06-10"])
        self.assertEqual(result["Factor"].tolist(), [10.0])
        self.assertEqual(result.attrs["stock_split_source"], "yahoo_chart_corporate_actions")

    def test_authoritative_empty_split_actions_do_not_trigger_remote_fallback(self) -> None:
        prices = pd.DataFrame({
            "Date": pd.to_datetime(["2024-07-17"]),
            "Close": [100.0],
            "Stock Splits": [0.0],
        })
        with tempfile.TemporaryDirectory() as tempdir:
            isolated_path = Path(tempdir) / "splits" / "QQQ.sqlite3"
            with (
                patch("app.services.market.market_cap.splits_store_path_for", return_value=isolated_path),
                patch("app.services.market.market_cap.yf.Ticker", side_effect=AssertionError("unexpected yfinance request")),
                patch(
                    "app.services.market.market_cap.download_yahoo_chart_daily_history",
                    side_effect=AssertionError("unexpected Yahoo Chart request"),
                ),
            ):
                result = resolve_stock_split_events(
                    "QQQ",
                    prices,
                    embedded_events_are_authoritative=True,
                )

        self.assertTrue(result.empty)
        self.assertEqual(result.attrs["stock_split_source"], "price_history")

    def test_market_cap_aligns_pre_split_reports_with_split_adjusted_prices(self) -> None:
        prices = pd.DataFrame({
            "Date": pd.to_datetime(["2024-07-17", "2024-08-29"]),
            "Close": [117.99, 117.59],
        })
        reported_shares = pd.DataFrame({
            "Date": pd.to_datetime(["2024-05-29", "2024-08-28"]),
            "Shares": [2_460_000_000.0, 24_530_000_000.0],
        })
        split_events = pd.DataFrame({
            "Date": pd.to_datetime(["2024-06-10"]),
            "Factor": [10.0],
        })
        with (
            patch("app.services.market.market_cap.fetch_reported_shares", return_value=reported_shares),
            patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=False),
        ):
            result = build_market_cap_history("NVDA", prices, split_events)

        self.assertEqual(result["MarketCap"].tolist(), [
            2_902_554_000_000.0,
            2_884_482_700_000.0,
        ])

    def test_market_cap_does_not_treat_ordinary_share_changes_as_splits(self) -> None:
        prices = pd.DataFrame({
            "Date": pd.to_datetime(["2025-01-02", "2025-04-02"]),
            "Close": [100.0, 110.0],
        })
        reported_shares = pd.DataFrame({
            "Date": pd.to_datetime(["2025-01-01", "2025-04-01"]),
            "Shares": [15_800_000_000.0, 15_500_000_000.0],
        })
        with (
            patch("app.services.market.market_cap.fetch_reported_shares", return_value=reported_shares),
            patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=False),
        ):
            result = build_market_cap_history("AAPL", prices)

        self.assertEqual(result["MarketCap"].tolist(), [
            1_580_000_000_000.0,
            1_705_000_000_000.0,
        ])

    def test_market_cap_uses_latest_reported_shares_without_backfilling_unknown_history(self) -> None:
        prices = pd.DataFrame(
            {
                "Date": pd.to_datetime(["2025-12-31", "2026-01-02", "2026-01-03"]),
                "Close": [90.0, 100.0, 120.0],
            }
        )
        with tempfile.TemporaryDirectory() as tempdir:
            isolated_path = Path(tempdir) / "shares" / "QQQ.sqlite3"
            with (
                patch("app.services.market.market_cap.shares_store_path_for", return_value=isolated_path),
                patch("app.services.market.market_cap.yf.Ticker", return_value=_TickerWithShares()),
                patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=False),
            ):
                result = build_market_cap_history("QQQ", prices)

        self.assertTrue(pd.isna(result.loc[0, "MarketCap"]))
        self.assertEqual(result.loc[1:, "MarketCap"].tolist(), [1_000.0, 2_400.0])

    def test_longbridge_cross_checks_and_owns_only_the_latest_market_cap_point(self) -> None:
        prices = pd.DataFrame(
            {
                "Date": pd.to_datetime(["2026-07-10", "2026-07-13", "2026-07-14"]),
                "Close": [100.0, 110.0, 120.0],
            }
        )
        with tempfile.TemporaryDirectory() as tempdir:
            isolated_path = Path(tempdir) / "shares" / "AAPL.sqlite3"
            with (
                patch("app.services.market.market_cap.shares_store_path_for", return_value=isolated_path),
                patch("app.services.market.market_cap.yf.Ticker", return_value=_TickerWithShares()),
                patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=True),
                patch(
                    "app.services.market.market_cap.fetch_longbridge_market_cap_snapshot",
                    return_value={
                        "symbol": "AAPL.US",
                        "last_done": 125.0,
                        "market_cap": 2_525.0,
                        "implied_shares": 20.2,
                    },
                ),
            ):
                payload = build_market_cap_series_payload("AAPL", prices)

        self.assertEqual(payload.market_caps, [2_000.0, 2_200.0, 2_424.0])
        self.assertEqual(payload.market_cap_source, "longbridge_current_with_yfinance_reported_shares_history")
        self.assertEqual(payload.market_cap_cross_check["status"], "matched")
        self.assertAlmostEqual(payload.market_cap_cross_check["delta_percent"], -0.9901, places=4)

    def test_longbridge_current_point_survives_when_yfinance_shares_are_unavailable(self) -> None:
        prices = pd.DataFrame(
            {
                "Date": pd.to_datetime(["2026-07-13", "2026-07-14"]),
                "Close": [110.0, 120.0],
            }
        )
        with (
            patch("app.services.market.market_cap.fetch_reported_shares", return_value=pd.DataFrame()),
            patch("app.services.market.market_cap.fetch_sec_fund_net_assets", return_value=pd.DataFrame()),
            patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=True),
            patch(
                "app.services.market.market_cap.fetch_longbridge_market_cap_snapshot",
                return_value={
                    "symbol": "AAPL.US",
                    "last_done": 125.0,
                    "market_cap": 2_500.0,
                    "implied_shares": 20.0,
                },
            ),
        ):
            result = build_market_cap_history("AAPL", prices)

        self.assertTrue(pd.isna(result.loc[0, "MarketCap"]))
        self.assertEqual(result.loc[1, "MarketCap"], 2_400.0)
        self.assertEqual(result.attrs["market_cap_source"], "longbridge_current")
        self.assertIsNone(result.attrs["market_cap_cross_check"])

    def test_longbridge_fractional_implied_shares_replace_integer_history(self) -> None:
        prices = pd.DataFrame({
            "Date": pd.to_datetime(["2026-07-13", "2026-07-14"]),
            "Close": [100.0, 120.0],
        })
        shares = pd.DataFrame({
            "Date": pd.Series(
                pd.to_datetime(["2026-01-01", "2026-04-01"]).values.astype("datetime64[ns]")
            ),
            "Shares": pd.Series([7_500_000_000, 7_400_000_000], dtype="int64"),
        })
        implied_shares = 7_428_434_703.999999
        with (
            patch("app.services.market.market_cap.fetch_reported_shares", return_value=shares),
            patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=True),
            patch(
                "app.services.market.market_cap.fetch_longbridge_market_cap_snapshot",
                return_value={
                    "symbol": "AAPL.US",
                    "last_done": 120.0,
                    "market_cap": 120.0 * implied_shares,
                    "implied_shares": implied_shares,
                },
            ),
        ):
            result = build_market_cap_history("AAPL", prices)

        self.assertEqual(result.loc[0, "MarketCap"], 740_000_000_000.0)
        self.assertEqual(result.loc[1, "MarketCap"], 120.0 * implied_shares)

    def test_sec_fund_net_assets_supply_a_disclosed_etf_history(self) -> None:
        prices = pd.DataFrame({
            "Date": pd.to_datetime(["2026-01-01", "2026-02-01", "2026-03-01"]),
            "Close": [100.0, 110.0, 120.0],
        })
        sec_history = pd.DataFrame({
            "Date": pd.Series(
                pd.to_datetime(["2026-01-15", "2026-02-15"]).values.astype("datetime64[us]")
            ),
            "MarketCap": [400_000_000_000.0, 410_000_000_000.0],
        })
        with (
            patch("app.services.market.market_cap.fetch_reported_shares", return_value=pd.DataFrame()),
            patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=False),
            patch("app.services.market.market_cap.fetch_sec_fund_net_assets", return_value=sec_history),
        ):
            result = build_market_cap_history("QQQ", prices)

        self.assertTrue(pd.isna(result.loc[0, "MarketCap"]))
        self.assertEqual(result.loc[1:, "MarketCap"].tolist(), [400_000_000_000.0, 410_000_000_000.0])
        self.assertEqual(result.attrs["market_cap_source"], "sec_nport_net_assets")

    def test_sec_fund_ticker_fallback_resolves_the_fund_cik(self) -> None:
        with (
            patch.object(market_cap, "_SEC_TICKER_INDEX", {}),
            patch.object(
                market_cap,
                "_sec_fund_series_identity",
                return_value=(1485894, "S000076132"),
            ),
        ):
            self.assertEqual(market_cap._sec_ticker_cik("JEPQ"), 1485894)

    def test_empty_sec_company_index_is_retried(self) -> None:
        with (
            patch.object(market_cap, "_SEC_TICKER_INDEX", None),
            patch.object(market_cap, "_sec_fund_series_identity", return_value=None),
            patch.object(
                market_cap,
                "_sec_json",
                side_effect=[{}, {"0": {"ticker": "QQQ", "cik_str": 12345}}],
            ) as fetch,
        ):
            self.assertIsNone(market_cap._sec_ticker_cik("QQQ"))
            self.assertEqual(market_cap._sec_ticker_cik("QQQ"), 12345)
            self.assertEqual(market_cap._sec_ticker_cik("QQQ"), 12345)
        self.assertEqual(fetch.call_count, 2)

    def test_sec_xml_rejects_declarations_in_utf8_and_utf16(self) -> None:
        payload = '<!DOCTYPE root [<!ENTITY sample "text">]><root>&sample;</root>'
        for encoding in ("utf-8", "utf-16"):
            with self.subTest(encoding=encoding):
                with self.assertRaises(market_cap.ElementTree.ParseError):
                    market_cap._parse_sec_xml(payload.encode(encoding))

    def test_sec_fund_series_metadata_preserves_ticker_cik_and_series_identity(self) -> None:
        payload = b"""
        <root>
          <company>
            <cik>0001485894</cik>
            <series_id>S000076132</series_id>
            <class_ticker>JEPQ</class_ticker>
          </company>
          <company>
            <cik>0001485894</cik>
            <series_id>S000000000</series_id>
            <class_ticker>[NULL]</class_ticker>
          </company>
        </root>
        """

        self.assertEqual(
            market_cap._parse_sec_fund_series_metadata(payload),
            {"JEPQ": (1485894, "S000076132")},
        )

    def test_sec_nport_search_records_filters_results_to_the_fund_cik(self) -> None:
        payload = {
            "hits": {
                "hits": [
                    {
                        "_source": {
                            "ciks": ["0001485894"],
                            "adsh": "0001485894-26-000001",
                            "file_date": "2026-05-29",
                        },
                    },
                    {
                        "_source": {
                            "ciks": ["0000000001"],
                            "adsh": "0000000001-26-000002",
                            "file_date": "2026-05-29",
                        },
                    },
                ],
            },
        }
        with patch("app.services.market.market_cap._sec_json", return_value=payload) as sec_json_mock:
            result = market_cap._sec_nport_search_records(1485894, "S000076132")

        self.assertEqual(result, [(
            "NPORT-P",
            "0001485894-26-000001",
            "primary_doc.xml",
            "2026-05-29",
        )])
        self.assertIn("efts.sec.gov/LATEST/search-index", sec_json_mock.call_args.args[0])

    def test_sec_fund_net_assets_reads_raw_xml_and_filters_other_series(self) -> None:
        submissions = {
            "filings": {
                "recent": {
                    "form": ["NPORT-P", "NPORT-P"],
                    "accessionNumber": [
                        "0002071691-26-000001",
                        "0002071691-26-000002",
                    ],
                    "primaryDocument": [
                        "xslFormNPORT-P_X01/primary_doc.xml",
                        "xslFormNPORT-P_X01/primary_doc.xml",
                    ],
                    "filingDate": ["2026-01-15", "2026-02-15"],
                },
            },
        }
        documents = [
            b"""
            <edgarSubmission xmlns="http://www.sec.gov/edgar/nport">
              <seriesId>S000000001</seriesId>
              <netAssets>999</netAssets>
            </edgarSubmission>
            """,
            b"""
            <edgarSubmission xmlns="http://www.sec.gov/edgar/nport">
              <seriesId>S000076132</seriesId>
              <netAssets>410000000</netAssets>
            </edgarSubmission>
            """,
        ]

        class _Response:
            def __init__(self, payload: bytes):
                self.payload = payload

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc_value, traceback):
                del exc_type, exc_value, traceback
                return False

            def read(self):
                return self.payload

        with (
            patch(
                "app.services.market.market_cap._sec_fund_series_identity",
                return_value=(1485894, "S000076132"),
            ),
            patch("app.services.market.market_cap._sec_json", return_value=submissions),
            patch(
                "app.services.market.market_cap.open_scoped_network_url",
                side_effect=[_Response(document) for document in documents],
            ) as open_mock,
        ):
            result = market_cap.fetch_sec_fund_net_assets(
                "JEPQ",
                start=pd.Timestamp("2026-01-01"),
                end=pd.Timestamp("2026-03-01"),
            )

        self.assertEqual(result.to_dict("records"), [{
            "Date": pd.Timestamp("2026-02-15"),
            "MarketCap": 410_000_000.0,
        }])
        self.assertTrue(all(
            call.args[0].full_url.endswith("/primary_doc.xml")
            for call in open_mock.call_args_list
        ))

    def test_sec_reported_shares_falls_back_to_us_gaap_common_stock_fact(self) -> None:
        payload = {
            "facts": {
                "dei": {},
                "us-gaap": {
                    "CommonStockSharesOutstanding": {
                        "units": {
                            "shares": [
                                {"filed": "2026-01-15", "val": 10_000_000_000},
                                {"filed": "2026-04-15", "val": 9_900_000_000},
                            ],
                        },
                    },
                },
            },
        }
        with (
            patch("app.services.market.market_cap._sec_ticker_cik", return_value=1652044),
            patch("app.services.market.market_cap._sec_json", return_value=payload),
        ):
            result = market_cap.fetch_sec_reported_shares("GOOGL")

        self.assertEqual(result["Shares"].tolist(), [10_000_000_000.0, 9_900_000_000.0])
        self.assertEqual(result.attrs["reported_shares_scope"], "issuer_total")

    def test_asof_market_cap_values_aligns_mixed_datetime_resolutions_without_mutation(self) -> None:
        for target_unit, source_unit in (("ns", "us"), ("us", "ns")):
            with self.subTest(target_unit=target_unit, source_unit=source_unit):
                target_dates = pd.DataFrame({
                    "Date": pd.to_datetime([
                        "2026-01-05", "2026-01-01", "2026-01-03",
                    ]).as_unit(target_unit),
                }, index=[8, 2, 5])
                source = pd.DataFrame({
                    "Date": pd.to_datetime(["2026-01-02", "2026-01-04"]).as_unit(source_unit),
                    "Shares": [10.0, 20.0],
                })
                original_targets = target_dates.copy(deep=True)
                original_source = source.copy(deep=True)

                result = market_cap._asof_market_cap_values(target_dates, source, "Shares")

                pd.testing.assert_series_equal(result, pd.Series(
                    [20.0, float("nan"), 10.0], index=target_dates.index, name="Shares",
                ))
                pd.testing.assert_frame_equal(target_dates, original_targets)
                pd.testing.assert_frame_equal(source, original_source)


    def test_alphabet_market_cap_uses_total_issuer_shares_when_yfinance_is_limited(self) -> None:
        prices = pd.DataFrame({
            "Date": pd.to_datetime(["2026-01-02", "2026-01-05"]),
            "Close": [100.0, 120.0],
        })
        issuer_shares = pd.DataFrame({
            "Date": pd.to_datetime(["2025-12-31"]),
            "Shares": [10.0],
        })
        companion_prices = pd.DataFrame({
            "Date": pd.to_datetime(["2026-01-02", "2026-01-05"]),
            "Close": [99.0, 119.0],
        })
        with (
            patch("app.services.market.market_cap._fetch_market_cap_component_shares", return_value=(issuer_shares, "issuer_total")),
            patch("app.services.market.market_cap._load_market_cap_component_prices", return_value=companion_prices),
            patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=False),
        ):
            result = build_market_cap_history("GOOGL", prices)

        self.assertEqual(result["MarketCap"].tolist(), [1_000.0, 1_200.0])
        self.assertEqual(result.attrs["market_cap_source"], "sec_issuer_total_history")

    def test_alphabet_market_cap_sums_both_share_class_aliases(self) -> None:
        prices = pd.DataFrame({
            "Date": pd.to_datetime(["2026-01-02", "2026-01-05"]),
            "Close": [100.0, 120.0],
        })
        googl_shares = pd.DataFrame({
            "Date": pd.to_datetime(["2025-12-31"]),
            "Shares": [6.0],
        })
        goog_shares = pd.DataFrame({
            "Date": pd.to_datetime(["2025-12-31"]),
            "Shares": [4.0],
        })
        companion_prices = pd.DataFrame({
            "Date": pd.to_datetime(["2026-01-02", "2026-01-05"]),
            "Close": [99.0, 119.0],
        })
        with (
            patch(
                "app.services.market.market_cap._fetch_market_cap_component_shares",
                side_effect=[(googl_shares, "class_specific"), (goog_shares, "class_specific")],
            ),
            patch(
                "app.services.market.market_cap._load_market_cap_component_prices",
                side_effect=lambda component, selected, selected_prices: (
                    selected_prices if component == selected else companion_prices
                ),
            ),
            patch("app.services.market.market_cap._is_recent_market_cap_window", return_value=False),
        ):
            result = build_market_cap_history("GOOGL", prices)

        self.assertEqual(result["MarketCap"].tolist(), [996.0, 1_196.0])
        self.assertEqual(result.attrs["market_cap_source"], "yfinance_share_class_history")


if __name__ == "__main__":
    unittest.main()
