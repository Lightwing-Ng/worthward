"""
Tests for logo provider ticker normalization.

Code version: v0.9.6
"""

from __future__ import annotations

from pathlib import Path
from email.message import Message
from io import BytesIO
import tempfile
import unittest
from unittest.mock import patch

import pandas as pd

from app import create_app
from app.infrastructure.storage import (
    PROFILE_SCOPE_LOCAL,
    clear_non_historical_market_cache,
    history_store_path_for,
    intraday_history_store_path_for,
    load_profile_records_map,
    logo_store_path_for,
    resolve_logo_store_path,
    upsert_profile_record,
    write_market_frame_atomic,
)
from app.services.market.logos import (
    LOGO_DOWNLOAD_TIMEOUT_SECONDS,
    MAX_REMOTE_LOGO_BYTES,
    _load_yfinance_ticker_info,
    _search_yfinance_quotes,
    _build_local_suggestion,
    build_logo_provider_ticker_candidates,
    build_quote_profile_payload,
    fetch_remote_logo_bytes,
    fetch_and_store_logo,
    fetch_quote_profile,
    is_known_ticker,
    quote_lookup_symbol,
    refresh_logo_store,
    resolve_stored_logo_url,
    search_tickers,
)


class LogoServiceTests(unittest.TestCase):
    def test_logo_download_bounds_reads_and_quotes_provider_path(self) -> None:
        def png_response(payload):
            response = BytesIO(payload)
            response.headers = Message()
            response.headers["Content-Type"] = "image/png"
            return response

        oversized = png_response(b"x" * (MAX_REMOTE_LOGO_BYTES + 1))
        fallback = png_response(b"thumbnail")
        with (
            patch.object(oversized, "read", wraps=oversized.read) as read,
            patch("app.services.market.logos.urlopen", side_effect=[oversized, fallback]) as open_url,
        ):
            logo = fetch_remote_logo_bytes("", domain="example.test/a?b=c")

        self.assertEqual(logo, b"thumbnail")
        read.assert_called_once_with(MAX_REMOTE_LOGO_BYTES + 1)
        request = open_url.call_args.args[0]
        self.assertEqual(request.full_url, "https://icon.horse/icon/example.test%2Fa%3Fb%3Dc")
        self.assertEqual(open_url.call_args.kwargs["timeout"], LOGO_DOWNLOAD_TIMEOUT_SECONDS)

    def test_logo_route_sandboxes_svg_and_serves_missing_files_normally(self) -> None:
        logo_dir = self.market_store_root / "logos"
        logo_dir.mkdir(parents=True, exist_ok=True)
        (logo_dir / "SAMPLE.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
        with patch("app.web.runtime.LOGOS_STORE_DIR", logo_dir):
            client = create_app().test_client()

        with client.get("/market-store/logos/SAMPLE.svg") as response:
            self.assertEqual(response.status_code, 200)
            self.assertIn("sandbox", response.headers["Content-Security-Policy"])
            self.assertIn("default-src 'none'", response.headers["Content-Security-Policy"])
        self.assertEqual(client.get("/market-store/logos/MISSING.svg").status_code, 404)

    def test_profile_snapshot_is_refreshed_after_profile_write(self) -> None:
        upsert_profile_record("SAMPLE", "Initial Name", None, scope=PROFILE_SCOPE_LOCAL)
        snapshot = load_profile_records_map()
        self.assertEqual(snapshot["SAMPLE"]["company_name"], "Initial Name")
        snapshot["SAMPLE"]["company_name"] = "Caller Mutation"
        self.assertEqual(load_profile_records_map()["SAMPLE"]["company_name"], "Initial Name")
        upsert_profile_record("SAMPLE", "Updated Name", None, scope=PROFILE_SCOPE_LOCAL)
        self.assertEqual(load_profile_records_map()["SAMPLE"]["company_name"], "Updated Name")

    def setUp(self) -> None:
        super().setUp()
        self._store_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self._store_directory.cleanup)
        store_root = Path(self._store_directory.name)
        self.market_store_root = store_root / "market_store"
        settings_store_root = store_root / "settings_store"
        replacements = {
            "app.infrastructure.storage.MARKET_STORE_DIR": self.market_store_root,
            "app.infrastructure.storage.SETTINGS_STORE_DIR": settings_store_root,
            "app.infrastructure.storage.HISTORICAL_STORE_DIR": (
                self.market_store_root / "historical"
            ),
            "app.infrastructure.storage.PROFILES_STORE_DIR": (
                self.market_store_root / "profiles"
            ),
            "app.infrastructure.storage.PROFILES_PARQUET_PATH": (
                self.market_store_root / "profiles" / "profiles.parquet"
            ),
            "app.infrastructure.storage.LOGOS_STORE_DIR": (
                self.market_store_root / "logos"
            ),
            "app.infrastructure.storage.LEGACY_SEARCH_STORE_DIR": (
                self.market_store_root / "search"
            ),
            "app.infrastructure.storage.SEARCH_STORE_DIR": (
                settings_store_root / "search"
            ),
            "app.infrastructure.storage.SEARCH_CACHE_PARQUET_PATH": (
                settings_store_root / "search" / "search_cache.parquet"
            ),
            "app.infrastructure.storage.TICKER_USAGE_STORE_PATH": (
                settings_store_root / "search" / "ticker_usage.json"
            ),
            "app.infrastructure.storage.STRATEGY_USAGE_STORE_PATH": (
                settings_store_root / "search" / "strategy_usage.json"
            ),
            "app.services.market.logos.LOGOS_STORE_DIR": self.market_store_root / "logos",
        }
        for target, replacement in replacements.items():
            patcher = patch(target, replacement)
            patcher.start()
            self.addCleanup(patcher.stop)
        settings_patcher = patch(
            "app.infrastructure.storage.get_settings",
            return_value={
                "investment": {
                    "money_market_funds": {"tickers": ["005276756"]},
                },
            },
        )
        settings_patcher.start()
        self.addCleanup(settings_patcher.stop)

    def _seed_svg_logo(self, ticker: str) -> Path:
        logo_path = self.market_store_root / "logos" / f"{ticker}.svg"
        logo_path.parent.mkdir(parents=True, exist_ok=True)
        logo_path.write_text(
            '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
            encoding="utf-8",
        )
        return logo_path

    def test_yfinance_search_reuses_shared_verified_session(self) -> None:
        shared_session = object()
        with patch(
            "app.services.market.logos.get_yfinance_session",
            return_value=shared_session,
        ), patch("app.services.market.logos.yf.Search") as search_mock:
            search_mock.return_value.quotes = [{"symbol": "ADBE"}]

            quotes = _search_yfinance_quotes("ADBE")

        self.assertEqual(quotes, [{"symbol": "ADBE"}])
        search_mock.assert_called_once_with(
            "ADBE",
            max_results=20,
            news_count=0,
            lists_count=0,
            recommended=0,
            raise_errors=False,
            session=shared_session,
            timeout=6,
        )

    def test_exact_us_symbol_survives_a_foreign_yahoo_match(self) -> None:
        with (
            create_app().test_request_context(),
            patch("app.services.market.logos.has_remote_market_access", return_value=True),
            patch("app.services.market.logos.is_remote_market_access_disabled", return_value=False),
            patch("app.services.market.logos._search_yfinance_quotes", return_value=[{
                "symbol": "ANT.CN", "longname": "Anteros Metals", "quoteType": "EQUITY",
            }]),
            patch("app.services.market.logos.fetch_and_store_logo", return_value="/logo.svg"),
            patch("app.services.market.logos.run_longbridge_cli_json", return_value=[
                {"symbol": "ANT.CN", "name": "Anteros Metals", "currency": "CAD"},
                {"symbol": "ANT.US", "name": "Anthropic", "currency": "USD"},
            ]) as static_lookup,
        ):
            results = search_tickers("ANT", limit=1)
            profile = fetch_quote_profile("ANT")

        self.assertEqual([(item["symbol"], item["name"]) for item in results], [("ANT", "Anthropic")])
        self.assertEqual(profile.company_name, "Anthropic")
        static_lookup.assert_called_once()
        self.assertEqual(static_lookup.call_args.args[1][:2], ["static", "ANT.US"])

    def test_exact_us_symbol_repairs_symbol_only_profile_when_yahoo_is_unavailable(self) -> None:
        upsert_profile_record("ANT", "ANT.US", None, scope=PROFILE_SCOPE_LOCAL)
        with (
            create_app().test_request_context(),
            patch("app.services.market.logos.has_remote_market_access", return_value=False),
            patch("app.services.market.logos.is_remote_market_access_disabled", return_value=False),
            patch("app.services.market.logos.run_longbridge_cli_json", return_value=[
                {"symbol": "ANT.US", "name": "Anthropic", "currency": "USD"},
            ]) as static_lookup,
        ):
            self.assertEqual(search_tickers("ANT.US")[0]["name"], "Anthropic")
            self.assertEqual(search_tickers("ANT")[0]["name"], "Anthropic")
            self.assertEqual(fetch_quote_profile("ANT").company_name, "Anthropic")

        static_lookup.assert_called_once()

    def test_nonmatching_longbridge_symbol_does_not_resolve_us_ticker(self) -> None:
        with (
            create_app().test_request_context(),
            patch("app.services.market.logos.has_remote_market_access", return_value=False),
            patch("app.services.market.logos.is_remote_market_access_disabled", return_value=False),
            patch("app.services.market.logos.run_longbridge_cli_json", return_value=[
                {"symbol": "ANT.CN", "name": "Anteros Metals", "currency": "CAD"},
                {"symbol": "ANT.US", "name": "ANT", "currency": "USD"},
            ]),
        ):
            self.assertEqual(search_tickers("ANT"), [])

    def test_known_smh_is_selectable_without_remote_symbol_search(self) -> None:
        with (
            patch("app.services.market.logos.top_used_tickers", return_value=[]),
            patch("app.services.market.logos.build_local_search_items", return_value=[]),
            patch("app.services.market.logos.has_remote_market_access", return_value=False),
            patch("app.services.market.logos.has_profile_record", return_value=False),
            patch("app.services.market.logos.has_logo_asset", return_value=False),
            patch("app.services.market.logos.history_store_path_for") as history_path_mock,
        ):
            history_path_mock.return_value.exists.return_value = False
            results = search_tickers("SMH", limit=5)

        self.assertEqual(
            results,
            [{
                "symbol": "SMH",
                "name": "VanEck Semiconductor ETF",
                "logo_url": "",
                "source": "local",
            }],
        )

    def test_tencent_numeric_aliases_resolve_without_cached_quotes(self) -> None:
        with (
            patch("app.services.market.logos._search_yfinance_quotes") as remote_search,
            patch("app.services.market.logos._lookup_exact_us_suggestion") as exact_us_search,
        ):
            for query in ("0700", "700", "0700.HK"):
                with self.subTest(query=query):
                    self.assertEqual(search_tickers(query), [{
                        "symbol": "0700.HK",
                        "name": "Tencent Holdings Limited",
                        "logo_url": "",
                        "source": "local",
                    }])

        remote_search.assert_not_called()
        exact_us_search.assert_not_called()

        logo_filename = "700.HK.png"
        bundled_logo = Path(__file__).resolve().parents[3] / "market_store" / "logos" / logo_filename
        local_logo = self.market_store_root / "logos" / logo_filename
        local_logo.write_bytes(bundled_logo.read_bytes())
        response = create_app().test_client().get("/api/symbol-search?q=0700")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()[0]["logo_url"],
                         f"/market-store/logos/{logo_filename}?v={local_logo.stat().st_mtime_ns}")

    def test_baba_profile_uses_the_bundled_logo(self) -> None:
        logo_filename = "BABA.png"
        bundled_logo = Path(__file__).resolve().parents[3] / "market_store" / "logos" / logo_filename
        local_logo = self.market_store_root / "logos" / logo_filename
        local_logo.parent.mkdir(parents=True)
        local_logo.write_bytes(bundled_logo.read_bytes())

        with (
            create_app().test_request_context(),
            patch("app.services.market.logos._load_yfinance_ticker_info") as remote_profile,
            patch("app.services.market.logos.refresh_logo_store") as remote_logo,
        ):
            profile = fetch_quote_profile("BABA")

        self.assertEqual(profile.company_name, "Alibaba Group Holding Limited")
        self.assertEqual(
            profile.logo_url,
            f"/market-store/logos/{logo_filename}?v={local_logo.stat().st_mtime_ns}",
        )
        remote_profile.assert_not_called()
        remote_logo.assert_not_called()

    def test_yfinance_ticker_profile_reuses_shared_verified_session(self) -> None:
        shared_session = object()
        with patch(
            "app.services.market.logos.get_yfinance_session",
            return_value=shared_session,
        ), patch("app.services.market.logos.yf.Ticker") as ticker_mock:
            ticker_mock.return_value.info = {"symbol": "ADBE"}

            info = _load_yfinance_ticker_info("ADBE")

        self.assertEqual(info, {"symbol": "ADBE"})
        ticker_mock.assert_called_once_with("ADBE", session=shared_session)

    def test_unconfigured_search_certificate_failure_logs_ca_guidance(self) -> None:
        failure = (
            "Failed to perform, curl: (60) SSL certificate problem: self signed "
            "certificate in certificate chain at https://user:contact@example.invalid/"
            "?token=private"
        )
        with patch(
            "app.infrastructure.runtime_network._YFINANCE_ENTERPRISE_CA_PATH",
            None,
        ), patch(
            "app.services.market.logos.ensure_market_store_dir",
        ), patch(
            "app.services.market.logos.top_used_tickers",
            return_value=[],
        ), patch(
            "app.services.market.logos.build_local_alias_search_items",
            return_value=[],
        ), patch(
            "app.services.market.logos.build_local_search_items",
            return_value=[],
        ), patch(
            "app.services.market.logos.load_search_cache_items",
            return_value=[],
        ), patch(
            "app.services.market.logos.has_remote_market_access",
            return_value=True,
        ), patch(
            "app.services.market.logos._search_yfinance_quotes",
            side_effect=ConnectionError(failure),
        ), self.assertLogs("app.services.market.logos", level="WARNING") as captured:
            results = search_tickers("ADBE")

        message = " ".join(captured.output)
        self.assertEqual(results, [])
        self.assertIn("WORTHWARD_YAHOO_CA_PEM", message)
        self.assertIn("[network].yahoo_ca_pem", message)
        self.assertNotIn("user:password", message)
        self.assertNotIn("private", message)

    def test_local_sk_hynix_suggestion_replaces_symbol_only_profile_name(self) -> None:
        fallback_record = {
            "ticker": "SKHY",
            "company_name": "SKHY",
            "website": "https://www.skhynix.com",
        }
        with patch("app.services.market.logos.has_logo_asset", return_value=False):
            suggestion = _build_local_suggestion(
                "SKHY", query="SKHY", seen=set(), profiles={"SKHY": fallback_record}
            )

        self.assertIsNotNone(suggestion)
        self.assertEqual(suggestion["symbol"], "SKHY")
        self.assertEqual(suggestion["name"], "SK hynix Inc.")

    def test_known_sk_hynix_profile_skips_remote_yfinance_lookup(self) -> None:
        for cached_record in (
            None,
            {
                "ticker": "SKHY",
                "company_name": "SKHY",
                "website": None,
                "updated_at": "2026-07-14T00:00:00+00:00",
            },
        ):
            with self.subTest(cached_record=cached_record):
                with patch("app.services.market.logos.load_profile_record", return_value=cached_record), \
                        patch(
                            "app.services.market.logos.resolve_logo_url_with_fallback",
                            return_value="/market-store/logos/000660.KS.svg",
                        ), \
                        patch("app.services.market.logos._load_yfinance_ticker_info") as info_mock, \
                        patch("app.services.market.logos.has_remote_market_access") as remote_access_mock:
                    profile = fetch_quote_profile("SKHY", force_refresh=False)

                self.assertEqual(profile.ticker, "SKHY")
                self.assertEqual(profile.company_name, "SK hynix Inc.")
                self.assertEqual(profile.website, "https://www.skhynix.com")
                self.assertEqual(profile.logo_url, "/market-store/logos/000660.KS.svg")
                info_mock.assert_not_called()
                remote_access_mock.assert_not_called()

    def test_known_amd_name_replaces_bare_symbol_profile_fallback(self) -> None:
        cached_record = {
            "ticker": "AMD",
            "company_name": "AMD",
            "website": "https://www.amd.com",
            "updated_at": "2026-07-17T00:00:00+00:00",
        }
        with patch("app.services.market.logos.load_profile_record", return_value=cached_record), \
                patch(
                    "app.services.market.logos.resolve_logo_url_with_fallback",
                    return_value="/market-store/logos/AMD.svg",
                ), \
                patch("app.services.market.logos._load_yfinance_ticker_info") as info_mock, \
                patch("app.services.market.logos.has_remote_market_access") as remote_access_mock:
            profile = fetch_quote_profile("AMD.US", force_refresh=False)

        self.assertEqual(profile.company_name, "Advanced Micro Devices, Inc.")
        self.assertEqual(profile.website, "https://www.amd.com")
        self.assertEqual(profile.logo_url, "/market-store/logos/AMD.svg")
        info_mock.assert_not_called()
        remote_access_mock.assert_not_called()

    def test_cached_named_profile_skips_remote_connectivity_probe(self) -> None:
        cached_record = {
            "ticker": "SKHYV",
            "company_name": "SK hynix Inc.",
            "website": "https://www.skhynix.com",
            "updated_at": "2000-01-01T00:00:00+00:00",
        }
        with patch("app.services.market.logos.load_profile_record", return_value=cached_record), \
                patch("app.services.market.logos.resolve_logo_url_with_fallback", return_value="/market-store/logos/000660.KS.svg"), \
                patch("app.services.market.logos.has_remote_market_access") as remote_access_mock:
            profile = fetch_quote_profile("SKHYV", force_refresh=False)

        self.assertEqual(profile.company_name, "SK hynix Inc.")
        remote_access_mock.assert_not_called()

    def test_sk_hynix_us_symbols_reuse_korean_primary_listing_logo(self) -> None:
        with create_app().test_request_context():
            with patch("app.services.market.logos.resolve_logo_store_path") as resolve_mock:
                resolve_mock.side_effect = lambda ticker: (
                    Path("/tmp/000660.KS.svg")
                    if ticker == "000660.KS"
                    else None
                )
                with patch.object(Path, "stat") as stat_mock:
                    stat_mock.return_value.st_mtime_ns = 123
                    for ticker in ("SKHYV", "SKHY"):
                        with self.subTest(ticker=ticker):
                            self.assertIn(
                                "/market-store/logos/000660.KS.svg",
                                resolve_stored_logo_url(ticker),
                            )

    def test_sk_hynix_alias_logo_bypasses_remote_refresh(self) -> None:
        with patch(
            "app.services.market.logos.resolve_stored_logo_url",
            return_value="/market-store/logos/000660.KS.svg?v=123",
        ), patch("app.services.market.logos.refresh_logo_store") as refresh_mock:
            logo_url = fetch_and_store_logo("SKHYV", None)

        self.assertEqual(logo_url, "/market-store/logos/000660.KS.svg?v=123")
        refresh_mock.assert_not_called()

    def test_xqqi_reuses_qqqi_logo_without_remote_refresh(self) -> None:
        with create_app().test_request_context():
            with patch("app.services.market.logos.resolve_logo_store_path") as resolve_mock:
                resolve_mock.side_effect = lambda ticker: (
                    Path("/tmp/QQQI.png")
                    if ticker == "QQQI"
                    else None
                )
                with patch.object(Path, "stat") as stat_mock:
                    stat_mock.return_value.st_mtime_ns = 456
                    logo_url = resolve_stored_logo_url("XQQI")

        self.assertIn("/market-store/logos/QQQI.png", logo_url)

    def test_known_xqqi_is_selectable_when_remote_discovery_is_unavailable(self) -> None:
        with (
            patch("app.services.market.logos.history_store_path_for") as history_path_mock,
            patch("app.services.market.logos.has_profile_record", return_value=False),
            patch(
                "app.services.market.logos.has_logo_asset",
                side_effect=lambda ticker: ticker == "QQQI",
            ),
            patch("app.services.market.logos.has_remote_market_access") as remote_access_mock,
            patch(
                "app.services.market.logos.resolve_stored_logo_url",
                return_value="/market-store/logos/QQQI.png?v=456",
            ),
        ):
            history_path_mock.return_value.exists.return_value = False
            suggestion = _build_local_suggestion("XQQI", query="XQQI", seen=set(), profiles={})
            known = is_known_ticker("XQQI")

        self.assertTrue(known)
        self.assertIsNotNone(suggestion)
        self.assertEqual(suggestion["symbol"], "XQQI")
        self.assertEqual(
            suggestion["name"],
            "NEOS Boosted Nasdaq-100(R) High Income ETF",
        )
        self.assertEqual(
            suggestion["logo_url"],
            "/market-store/logos/QQQI.png?v=456",
        )
        remote_access_mock.assert_not_called()

    def test_build_logo_provider_ticker_candidates_supports_share_class_spacing(self) -> None:
        candidates = build_logo_provider_ticker_candidates("BRK B")

        self.assertEqual(candidates[0], "BRK-B")
        self.assertIn("BRK.B", candidates)
        self.assertIn("BRK B", candidates)

    def test_store_paths_canonicalize_share_class_spacing(self) -> None:
        self.assertEqual(history_store_path_for("BRK B").name, "BRK-B.sqlite3")
        self.assertEqual(logo_store_path_for("BRK B").name, "BRK-B.png")

    def test_store_paths_canonicalize_share_class_dot_notation(self) -> None:
        self.assertEqual(history_store_path_for("BRK.B").name, "BRK-B.sqlite3")
        self.assertEqual(logo_store_path_for("BRK.B").name, "BRK-B.png")

    def test_resolve_logo_store_path_ignores_content_with_the_wrong_extension(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            logo_dir = Path(temp_dir)
            with patch("app.infrastructure.storage.LOGOS_STORE_DIR", logo_dir):
                (logo_dir / "SGOV.svg").write_bytes(b"\x89PNG\r\n\x1a\nnot-an-svg")
                (logo_dir / "SGOV.png").write_bytes(b"\x89PNG\r\n\x1a\nvalid-png")

                resolved = resolve_logo_store_path("SGOV")

            self.assertEqual(resolved, logo_dir / "SGOV.png")

    def test_remote_png_refresh_never_overwrites_an_existing_svg_path(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            logo_dir = Path(temp_dir)
            svg_path = logo_dir / "SGOV.svg"
            svg_payload = b'<svg xmlns="http://www.w3.org/2000/svg"></svg>'
            png_payload = b"\x89PNG\r\n\x1a\nremote-png"
            svg_path.write_bytes(svg_payload)
            with patch("app.services.market.logos.LOGOS_STORE_DIR", logo_dir), \
                    patch("app.services.market.logos.logo_store_path_for", return_value=svg_path), \
                    patch("app.services.market.logos.is_pinned_logo_ticker", return_value=False), \
                    patch("app.services.market.logos.fetch_curated_logo_svg_bytes", return_value=None), \
                    patch("app.services.market.logos.has_remote_market_access", return_value=True), \
                    patch("app.services.market.logos.fetch_remote_logo_bytes", return_value=png_payload):
                refresh_logo_store("SGOV", None, force_refresh=True)

            self.assertEqual(svg_path.read_bytes(), svg_payload)
            self.assertEqual((logo_dir / "SGOV.png").read_bytes(), png_payload)

    def test_search_tickers_returns_local_prefix_matches_with_logo_urls(self) -> None:
        ticker = "ONDS"
        history_path = history_store_path_for(ticker)
        logo_path = logo_store_path_for(ticker)
        original_history = history_path.read_bytes() if history_path.exists() else None
        original_logo = logo_path.read_bytes() if logo_path.exists() else None

        try:
            history_path.parent.mkdir(parents=True, exist_ok=True)
            write_market_frame_atomic(
                history_path,
                pd.DataFrame(
                    {
                        "Date": pd.to_datetime(["2026-04-01"]),
                        "Close": [1.23],
                    }
                ),
                index=False,
            )
            logo_path.parent.mkdir(parents=True, exist_ok=True)
            logo_path.write_bytes(b"\x89PNG\r\n\x1a\nfixture-logo")

            with create_app().test_request_context():
                results = search_tickers("ON", limit=5)
            onds_item = next((item for item in results if item["symbol"] == ticker), None)

            self.assertIsNotNone(onds_item)
            assert onds_item is not None
            self.assertIn(onds_item["source"], {"local", "recent"})
            self.assertIn(f"/market-store/logos/{ticker}.png", onds_item["logo_url"])
        finally:
            if original_history is None:
                if history_path.exists():
                    history_path.unlink()
            else:
                history_path.write_bytes(original_history)
            if original_logo is None:
                if logo_path.exists():
                    logo_path.unlink()
            else:
                logo_path.write_bytes(original_logo)

    def test_search_tickers_excludes_intraday_store_suffix_from_local_suggestions(self) -> None:
        ticker = "MU"
        history_path = history_store_path_for(ticker)
        intraday_path = intraday_history_store_path_for(ticker, "1m")
        logo_path = logo_store_path_for(ticker)
        original_history = history_path.read_bytes() if history_path.exists() else None
        original_intraday = intraday_path.read_bytes() if intraday_path.exists() else None
        original_logo = logo_path.read_bytes() if logo_path.exists() else None

        try:
            history_path.parent.mkdir(parents=True, exist_ok=True)
            write_market_frame_atomic(
                history_path,
                pd.DataFrame(
                    {
                        "Date": pd.to_datetime(["2026-04-01"]),
                        "Close": [101.23],
                    }
                ),
                index=False,
            )
            write_market_frame_atomic(
                intraday_path,
                pd.DataFrame(
                    {
                        "Date": pd.to_datetime(["2026-04-01 09:30"]),
                        "Close": [101.25],
                    }
                ),
                index=False,
            )
            logo_path.parent.mkdir(parents=True, exist_ok=True)
            logo_path.write_bytes(b"fake-logo")

            with create_app().test_request_context():
                results = search_tickers("M", limit=10)

            symbols = [item["symbol"] for item in results]
            self.assertIn("MU", symbols)
            self.assertNotIn("MU_1M", symbols)
        finally:
            if original_history is None:
                if history_path.exists():
                    history_path.unlink()
            else:
                history_path.write_bytes(original_history)
            if original_intraday is None:
                if intraday_path.exists():
                    intraday_path.unlink()
            else:
                intraday_path.write_bytes(original_intraday)
            if original_logo is None:
                if logo_path.exists():
                    logo_path.unlink()
            else:
                logo_path.write_bytes(original_logo)

    def test_quote_lookup_symbol_strips_us_broker_suffix(self) -> None:
        self.assertEqual(quote_lookup_symbol("TSM.US"), "TSM")
        self.assertEqual(quote_lookup_symbol("TSM"), "TSM")

    def test_build_quote_profile_payload_uses_known_name_when_yfinance_is_empty(self) -> None:
        with patch("app.services.market.logos._load_yfinance_ticker_info") as info_mock:
            info_mock.return_value = {}
            payload = build_quote_profile_payload("RAM")

        self.assertEqual(
            payload["company_name"],
            "Roundhill T-REX 2X Long DRAM Daily Target ETF",
        )
        self.assertEqual(payload["website"], "https://www.roundhillinvestments.com/etf/ram/")

    def test_build_quote_profile_payload_uses_exact_cached_search_name_when_yfinance_is_empty(self) -> None:
        cached_items = [
            {
                "symbol": "QQQI",
                "name": "NEOS Nasdaq 100 High Income ETF",
                "asset_type": "ETF",
                "source": "remote",
            },
            {
                "symbol": "QQQ",
                "name": "Invesco QQQ Trust, Series 1",
                "asset_type": "ETF",
                "source": "remote",
            },
        ]
        with patch("app.services.market.logos._load_yfinance_ticker_info", return_value={}), \
                patch(
                    "app.services.market.logos.load_latest_search_cache_item_for_symbol",
                    return_value=cached_items[0],
                ):
            payload = build_quote_profile_payload("QQQI")

        self.assertEqual(payload["company_name"], "NEOS Nasdaq 100 High Income ETF")

    def test_build_quote_profile_payload_replaces_symbol_only_cached_search_name_with_known_name(self) -> None:
        with patch("app.services.market.logos._load_yfinance_ticker_info", return_value={}), \
                patch(
                    "app.services.market.logos.load_latest_search_cache_item_for_symbol",
                    return_value={"symbol": "QQQI", "name": "QQQI"},
                ):
            payload = build_quote_profile_payload("QQQI")

        self.assertEqual(payload["company_name"], "NEOS Nasdaq-100(R) High Income ETF")

    def test_build_quote_profile_payload_uses_dram_known_profile_when_yfinance_is_empty(self) -> None:
        with patch("app.services.market.logos._load_yfinance_ticker_info") as info_mock:
            info_mock.return_value = {}
            payload = build_quote_profile_payload("DRAM")

        self.assertEqual(payload["company_name"], "Roundhill Memory ETF")
        self.assertEqual(payload["website"], "https://www.roundhillinvestments.com/etf/dram/")

    def test_build_quote_profile_payload_replaces_yfinance_symbol_placeholders(self) -> None:
        expected_names = {
            "EUV": "Corgi Lithography & Semiconductor Photonics ETF",
            "IBKR": "Interactive Brokers Group, Inc.",
            "JEPQ": "JPMorgan Nasdaq Equity Premium Income ETF",
            "META": "Meta Platforms, Inc.",
        }

        for ticker, expected_name in expected_names.items():
            with self.subTest(ticker=ticker), \
                    patch(
                        "app.services.market.logos._load_yfinance_ticker_info",
                        return_value={"longName": ticker},
                    ), \
                    patch(
                        "app.services.market.logos.load_latest_search_cache_item_for_symbol",
                        return_value={"symbol": ticker, "name": ticker},
                    ):
                payload = build_quote_profile_payload(ticker)

            self.assertEqual(payload["company_name"], expected_name)

    def test_forced_profile_refresh_preserves_a_cached_name_when_yfinance_returns_a_symbol(self) -> None:
        record = {
            "ticker": "SNDK",
            "company_name": "SanDisk Corporation",
            "website": "https://www.sandisk.com",
            "updated_at": "2026-07-21T00:00:00+00:00",
        }
        with (
            patch("app.services.market.logos.load_profile_record", return_value=record),
            patch("app.services.market.logos.has_remote_market_access", return_value=True),
            patch("app.services.market.logos._load_yfinance_ticker_info", return_value={"longName": "SNDK"}),
            patch("app.services.market.logos.load_latest_search_cache_item_for_symbol", return_value=None),
            patch("app.services.market.logos.upsert_profile_record", return_value=record) as upsert_mock,
            patch("app.services.market.logos.resolve_logo_url_with_fallback", return_value="/market-store/logos/SNDK.svg"),
        ):
            profile = fetch_quote_profile("SNDK", force_refresh=True)

        self.assertEqual(profile.company_name, "SanDisk Corporation")
        self.assertEqual(upsert_mock.call_args.args[1], "SanDisk Corporation")

    def test_build_quote_profile_payload_uses_bare_symbol_for_us_broker_tickers(self) -> None:
        with patch("app.services.market.logos._load_yfinance_ticker_info") as info_mock:
            info_mock.return_value = {
                "longName": "Taiwan Semiconductor Manufacturing Company Limited",
                "website": "https://www.tsmc.com",
            }
            payload = build_quote_profile_payload("TSM.US")

        info_mock.assert_called_once_with("TSM")
        self.assertEqual(payload["ticker"], "TSM")
        self.assertEqual(
            payload["company_name"],
            "Taiwan Semiconductor Manufacturing Company Limited",
        )

    def test_fetch_quote_profile_keeps_pinned_roundhill_logo_during_forced_refresh(self) -> None:
        self._seed_svg_logo("DRAM")
        with create_app().test_request_context():
            with patch("app.services.market.logos.load_profile_record", return_value=None), \
                    patch("app.services.market.logos.has_remote_market_access", return_value=True), \
                    patch("app.services.market.logos.yf.Ticker") as ticker_mock, \
                    patch(
                        "app.services.market.logos.upsert_profile_record",
                        return_value={
                            "ticker": "DRAM",
                            "company_name": "Roundhill Memory ETF",
                            "website": "https://www.roundhillinvestments.com",
                        },
                    ), \
                    patch("app.services.market.logos.fetch_remote_logo_bytes", return_value=b"roundhill-logo") as fetch_logo_mock:
                ticker_mock.return_value.info = {
                    "longName": "Roundhill Memory ETF",
                    "website": None,
                }

                logo_path = logo_store_path_for("DRAM")
                original_logo = logo_path.read_bytes() if logo_path.exists() else None
                try:
                    profile = fetch_quote_profile("DRAM", force_refresh=True)
                finally:
                    if original_logo is None:
                        if logo_path.exists():
                            logo_path.unlink()
                    else:
                        logo_path.write_bytes(original_logo)

        self.assertEqual(profile.company_name, "Roundhill Memory ETF")
        self.assertEqual(profile.website, "https://www.roundhillinvestments.com")
        self.assertIn("/market-store/logos/DRAM.svg", profile.logo_url or "")
        fetch_logo_mock.assert_not_called()

    def test_forced_refresh_does_not_overwrite_roundhill_product_logos(self) -> None:
        with patch("app.services.market.logos.fetch_curated_logo_svg_bytes") as curated_mock, \
                patch("app.services.market.logos.fetch_remote_logo_bytes") as remote_mock:
            for ticker in ("DRAM", "RAM"):
                with self.subTest(ticker=ticker):
                    self._seed_svg_logo(ticker)
                    logo_path = logo_store_path_for(ticker)
                    original_logo = logo_path.read_bytes()

                    refresh_logo_store(
                        ticker,
                        f"https://www.roundhillinvestments.com/etf/{ticker.lower()}/",
                        force_refresh=True,
                    )

                    self.assertEqual(logo_path.read_bytes(), original_logo)

        curated_mock.assert_not_called()
        remote_mock.assert_not_called()

    def test_clear_nonhistorical_market_cache_keeps_configured_money_market_logo(self) -> None:
        protected_logo_path = logo_store_path_for("005276756")
        removed_logo_path = logo_store_path_for("ZZZTEST")
        original_protected_logo = protected_logo_path.read_bytes() if protected_logo_path.exists() else None
        original_removed_logo = removed_logo_path.read_bytes() if removed_logo_path.exists() else None

        try:
            protected_logo_path.parent.mkdir(parents=True, exist_ok=True)
            protected_logo_path.write_bytes(b"protected-logo")
            removed_logo_path.parent.mkdir(parents=True, exist_ok=True)
            removed_logo_path.write_bytes(b"removed-logo")

            summary = clear_non_historical_market_cache()

            self.assertTrue(protected_logo_path.exists())
            self.assertFalse(removed_logo_path.exists())
            self.assertGreaterEqual(summary["protected_tickers"], 1)
            self.assertGreaterEqual(summary["removed_logos"], 1)
        finally:
            if original_protected_logo is None:
                if protected_logo_path.exists():
                    protected_logo_path.unlink()
            else:
                protected_logo_path.write_bytes(original_protected_logo)
            if original_removed_logo is None:
                if removed_logo_path.exists():
                    removed_logo_path.unlink()
            else:
                removed_logo_path.write_bytes(original_removed_logo)


if __name__ == "__main__":
    unittest.main()
