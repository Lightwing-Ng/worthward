"""
Historical market-cap derivation from authoritative prices and reported shares.

Code version: v0.15.2
"""

from __future__ import annotations

import logging
import json
import math
from pathlib import Path
import re
from threading import Lock
import time
from typing import Any
from urllib.parse import quote, urlencode
from urllib.request import Request
from xml.etree import ElementTree

import pandas as pd
import yfinance as yf

from app.core.markets.identity import PRICE_QUOTE_CURRENCY_ATTR, infer_ticker_market, resolve_quote_unit
from app.core.preferences.broker import load_broker_settings
from app.core.config import BASE_CURRENCY, BASE_TIMEZONE, MARKET_STORE_DIR
from app.infrastructure.broker_market_data import (
    fetch_longbridge_market_cap_snapshot as fetch_longbridge_market_cap_snapshot_from_provider,
    normalize_longbridge_symbol,
)
from app.infrastructure.runtime_network import (
    get_yfinance_session,
    open_scoped_network_url,
)
from app.infrastructure.yfinance_diagnostics import capture_yfinance_diagnostics
from app.infrastructure.storage import (
    history_store_path_for,
    market_store_file_lock,
    normalize_ticker,
    read_market_frame,
    write_market_frame_atomic,
)
from app.infrastructure.yahoo_chart import download_yahoo_chart_daily_history
from app.models.schemas import SeriesPayload
from app.services.analysis.presentation import format_display_date, format_display_datetime
from app.services.market.market_data import yfinance_lookup_symbol

LOGGER = logging.getLogger(__name__)
SHARES_STORE_DIR = MARKET_STORE_DIR / "fundamentals" / "shares"
SPLITS_STORE_DIR = MARKET_STORE_DIR / "fundamentals" / "splits"
FX_STORE_DIR = MARKET_STORE_DIR / "fundamentals" / "fx"
SHARES_CACHE_TTL_SECONDS = 24 * 60 * 60
SPLITS_CACHE_TTL_SECONDS = 24 * 60 * 60
FX_CACHE_TTL_SECONDS = 24 * 60 * 60
REPORTED_SHARES_SOURCE_ATTR = "reported_shares_source"
REPORTED_SHARES_UNIT_ATTR = "reported_shares_unit"
CACHED_REPORTED_SHARES_SOURCE = "cached_reported_shares"
REPORTED_SHARES_SOURCE_TOKENS = (
    "cached",
    "yfinance",
    "sec",
)
LONGBRIDGE_SNAPSHOT_CACHE_TTL_SECONDS = 5 * 60
LONGBRIDGE_SNAPSHOT_CACHE_MAX_ENTRIES = 256
LONGBRIDGE_CROSS_CHECK_MAX_AGE_DAYS = 7
LONGBRIDGE_MATCH_TOLERANCE_PERCENT = 2.0
LONGBRIDGE_REVIEW_TOLERANCE_PERCENT = 10.0
_LONGBRIDGE_SNAPSHOT_CACHE: dict[str, tuple[float, dict[str, Any] | None]] = {}
_SEC_TICKER_INDEX: dict[str, int] | None = None
_SEC_FUND_SERIES_INDEX: dict[str, tuple[int, str]] | None = None
_MARKET_CAP_CACHE_LOCK = Lock()
_UNSAFE_XML_DECLARATION = re.compile(rb"<!\s*(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)
SEC_USER_AGENT = "Worthward local portfolio application contact@example.invalid"
SEC_FUND_SERIES_METADATA_URLS = (
    "https://www.sec.gov/files/investment/data/other/"
    "investment-company-series-and-class-information/investment_company_series_class.xml",
    "https://www.sec.gov/files/investment/data/other/"
    "investment-company-series-and-class-information/investment_company_series_class_2022.xml",
)
COMMON_SHARE_SPLIT_FACTORS = (2.0, 3.0, 4.0, 5.0, 8.0, 10.0, 20.0, 25.0, 40.0, 50.0)
SHARE_SPLIT_FACTOR_CANDIDATES = tuple(sorted({
    *COMMON_SHARE_SPLIT_FACTORS,
    *(1.0 / factor for factor in COMMON_SHARE_SPLIT_FACTORS),
}))
SHARE_SPLIT_MATCH_TOLERANCE = math.log(1.03)
MARKET_CAP_CURRENCY_ATTR = "market_cap_currency"
MARKET_CAP_ORIGINAL_CURRENCY_ATTR = "market_cap_original_currency"
MARKET_CAP_FX_SOURCE_ATTR = "market_cap_fx_source"
MARKET_CAP_FX_PAIR_ATTR = "market_cap_fx_pair"
FX_SOURCE = "yahoo_fx_daily_close"
ALPHABET_SHARE_CLASS_TICKERS = ("GOOGL", "GOOG")
ALPHABET_SHARE_CLASS_TICKER_SET = set(ALPHABET_SHARE_CLASS_TICKERS)

# Yahoo publishes the major currencies either as a local-currency-per-USD
# quote (for example HKD=X) or as a USD-per-local-currency pair (for example
# EURUSD=X). The orientation is explicit so no rate is guessed from its size.
FX_RATE_SPECS: dict[str, tuple[str, str]] = {
    "ARS": ("ARS=X", "local_per_usd"),
    "AUD": ("AUDUSD=X", "usd_per_local"),
    "BRL": ("BRL=X", "local_per_usd"),
    "CAD": ("CAD=X", "local_per_usd"),
    "CHF": ("CHF=X", "local_per_usd"),
    "CNY": ("CNY=X", "local_per_usd"),
    "DKK": ("DKK=X", "local_per_usd"),
    "EUR": ("EURUSD=X", "usd_per_local"),
    "GBP": ("GBPUSD=X", "usd_per_local"),
    "HKD": ("HKD=X", "local_per_usd"),
    "IDR": ("IDR=X", "local_per_usd"),
    "ILS": ("ILS=X", "local_per_usd"),
    "INR": ("INR=X", "local_per_usd"),
    "JPY": ("JPY=X", "local_per_usd"),
    "KRW": ("KRW=X", "local_per_usd"),
    "MXN": ("MXN=X", "local_per_usd"),
    "MYR": ("MYR=X", "local_per_usd"),
    "NOK": ("NOK=X", "local_per_usd"),
    "NZD": ("NZDUSD=X", "usd_per_local"),
    "PLN": ("PLN=X", "local_per_usd"),
    "QAR": ("QAR=X", "local_per_usd"),
    "SAR": ("SAR=X", "local_per_usd"),
    "SEK": ("SEK=X", "local_per_usd"),
    "SGD": ("SGD=X", "local_per_usd"),
    "THB": ("THB=X", "local_per_usd"),
    "TRY": ("TRY=X", "local_per_usd"),
    "TWD": ("TWD=X", "local_per_usd"),
    "ZAR": ("ZAR=X", "local_per_usd"),
}
MARKET_CURRENCIES = {
    "US": "USD",
    "HK": "HKD",
    "KR": "KRW",
    "JP": "JPY",
    "CN": "CNY",
    "SG": "SGD",
    "UK": "GBP",
    "AU": "AUD",
    "CA": "CAD",
    "EU": "EUR",
    "FI": "EUR",
    "IN": "INR",
    "TW": "TWD",
    "MY": "MYR",
    "TH": "THB",
    "ID": "IDR",
    "NZ": "NZD",
    "BR": "BRL",
    "IL": "ILS",
    "SA": "SAR",
    "ZA": "ZAR",
    "QA": "QAR",
    # Keep a regional fallback for future LATAM suffixes; concrete suffixes
    # below override it when their currencies differ.
    "LATAM": "MXN",
}
MARKET_SUFFIX_CURRENCIES = {
    ".BA": "ARS",
    ".MX": "MXN",
    ".SW": "CHF",
    ".CO": "DKK",
    ".OL": "NOK",
    ".ST": "SEK",
    ".IS": "TRY",
    ".WA": "PLN",
}


def to_naive_timestamp(value: object) -> pd.Timestamp:
    timestamp = pd.to_datetime(value, errors="coerce")
    if pd.isna(timestamp):
        return pd.NaT
    return timestamp.tz_localize(None) if timestamp.tzinfo is not None else timestamp


def market_currency_for_ticker(ticker: str) -> str:
    """Return the quote currency implied by a canonical ticker market."""
    normalized = normalize_ticker(ticker)
    for suffix, currency in MARKET_SUFFIX_CURRENCIES.items():
        if normalized.endswith(suffix):
            return currency
    return MARKET_CURRENCIES.get(infer_ticker_market(normalized), BASE_CURRENCY)


def _normalize_new_york_timestamp(value: object) -> pd.Timestamp:
    timestamp = pd.Timestamp(pd.to_datetime(value, errors="coerce"))
    if pd.isna(timestamp):
        return pd.NaT
    if timestamp.tzinfo is not None:
        timestamp = timestamp.tz_convert(BASE_TIMEZONE).tz_localize(None)
    return timestamp


def _normalize_new_york_timestamps(values: pd.Series) -> pd.Series:
    parsed = pd.to_datetime(values, errors="coerce")
    if isinstance(parsed.dtype, pd.DatetimeTZDtype):
        parsed = parsed.dt.tz_convert(BASE_TIMEZONE).dt.tz_localize(None)
    elif parsed.dtype == "object":
        parsed = parsed.map(_normalize_new_york_timestamp)
    return parsed.astype("datetime64[ns]")


def fx_store_path_for(currency: str) -> Path:
    return FX_STORE_DIR / f"{str(currency).strip().upper()}.sqlite3"


def _normalize_fx_history(values: pd.DataFrame | None) -> pd.DataFrame:
    if values is None or values.empty:
        return pd.DataFrame(columns=["Date", "UsdPerUnit"])
    frame = values.copy()
    if "Date" in frame.columns:
        dates = frame["Date"]
    else:
        dates = pd.Series(frame.index, index=frame.index)
    if "Close" in frame.columns:
        rates = frame["Close"]
    elif "UsdPerUnit" in frame.columns:
        rates = frame["UsdPerUnit"]
    else:
        return pd.DataFrame(columns=["Date", "UsdPerUnit"])
    normalized = pd.DataFrame({
        "Date": _normalize_new_york_timestamps(pd.Series(dates).reset_index(drop=True)),
        "UsdPerUnit": pd.to_numeric(pd.Series(rates).reset_index(drop=True), errors="coerce"),
    })
    return (
        normalized.dropna(subset=["Date", "UsdPerUnit"])
        .loc[lambda item: item["UsdPerUnit"] > 0]
        .drop_duplicates(subset=["Date"], keep="last")
        .sort_values("Date")
        .reset_index(drop=True)
    )


def load_fx_history(currency: str) -> pd.DataFrame:
    path = fx_store_path_for(currency)
    try:
        if path.stat().st_size:
            return _normalize_fx_history(read_market_frame(path))
    except (ImportError, OSError, RuntimeError, ValueError, KeyError, TypeError):
        pass
    return _normalize_fx_history(None)


def fetch_usd_exchange_rate_history(
        currency: str,
        start: pd.Timestamp,
        end: pd.Timestamp,
) -> pd.DataFrame:
    """Return daily USD-per-unit rates, using only authoritative Yahoo closes."""
    normalized_currency = str(currency or "").strip().upper()
    requested_start = _normalize_new_york_timestamp(start)
    requested_end = _normalize_new_york_timestamp(end)
    if pd.isna(requested_start) or pd.isna(requested_end):
        raise ValueError(f"Invalid USD FX date range for {normalized_currency}.")
    if requested_end < requested_start:
        raise ValueError(f"Invalid USD FX date range for {normalized_currency}.")
    if normalized_currency == BASE_CURRENCY:
        return pd.DataFrame({
            "Date": [requested_start, requested_end],
            "UsdPerUnit": [1.0, 1.0],
        }).drop_duplicates("Date")
    spec = FX_RATE_SPECS.get(normalized_currency)
    if spec is None:
        raise ValueError(f"No USD exchange-rate mapping is available for {normalized_currency}.")

    cached = load_fx_history(normalized_currency)
    cache_path = fx_store_path_for(normalized_currency)
    cache_covers_request = (
        not cached.empty
        and cached["Date"].min() <= requested_start
        and cached["Date"].max() >= requested_end
    )
    try:
        cache_is_fresh = time.time() - cache_path.stat().st_mtime <= FX_CACHE_TTL_SECONDS
    except OSError:
        cache_is_fresh = False
    if cache_covers_request and cache_is_fresh:
        return cached

    try:
        remote = _normalize_fx_history(
            download_yahoo_chart_daily_history(spec[0], period="max")
        )
        if remote.empty:
            raise ValueError(f"Yahoo returned no daily FX history for {normalized_currency}.")
        if spec[1] == "local_per_usd":
            remote["UsdPerUnit"] = 1.0 / remote["UsdPerUnit"]
        remote = _normalize_fx_history(remote)
        available_frames = [frame for frame in (cached, remote) if not frame.empty]
        merged = _normalize_fx_history(pd.concat(available_frames, ignore_index=True))
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        with market_store_file_lock(cache_path):
            write_market_frame_atomic(cache_path, merged)
        return merged
    except Exception as exc:  # noqa: BLE001
        if cache_covers_request:
            LOGGER.warning("Using cached %s FX history after refresh failure: %s", normalized_currency, exc)
            return cached
        raise ValueError(
            f"Authoritative USD FX history is unavailable for {normalized_currency}."
        ) from exc


def _convert_market_cap_history_to_usd(currency: str, history: pd.DataFrame) -> pd.DataFrame:
    """Convert local-currency market caps to the immutable USD base currency."""
    converted = history.copy()
    attrs = history.attrs.copy()
    attrs[MARKET_CAP_CURRENCY_ATTR] = BASE_CURRENCY
    attrs[MARKET_CAP_ORIGINAL_CURRENCY_ATTR] = currency
    if currency == BASE_CURRENCY:
        attrs[MARKET_CAP_FX_SOURCE_ATTR] = "identity"
        attrs[MARKET_CAP_FX_PAIR_ATTR] = None
        converted.attrs.update(attrs)
        return converted

    if converted.empty or not pd.to_numeric(converted["MarketCap"], errors="coerce").notna().any():
        converted.attrs.update(attrs)
        return converted
    converted["Date"] = _normalize_new_york_timestamps(converted["Date"])
    rates = fetch_usd_exchange_rate_history(
        currency,
        converted["Date"].min().normalize(),
        converted["Date"].max().normalize(),
    )
    # Providers can return microsecond dates. Both as-of keys must use the
    # same New York clock and resolution, without rounding intraday values.
    rates = rates.assign(Date=_normalize_new_york_timestamps(rates["Date"]))
    merged = pd.merge_asof(
        converted.sort_values("Date"),
        rates.sort_values("Date"),
        on="Date",
        direction="backward",
    )
    market_cap_values = pd.to_numeric(merged["MarketCap"], errors="coerce")
    missing_rate = market_cap_values.notna() & merged["UsdPerUnit"].isna()
    if missing_rate.any():
        first_missing = merged.loc[missing_rate, "Date"].iloc[0].strftime("%Y-%m-%d")
        raise ValueError(f"No USD FX rate is available for {currency} on {first_missing}.")
    fx_rate = merged["UsdPerUnit"].copy()
    merged["MarketCap"] = market_cap_values * merged["UsdPerUnit"]
    merged = merged.drop(columns=["UsdPerUnit"])
    cross_check = attrs.get("market_cap_cross_check")
    if isinstance(cross_check, dict) and pd.notna(fx_rate.iloc[-1]):
        converted_cross_check = cross_check.copy()
        for key in ("yfinance_market_cap", "longbridge_market_cap"):
            if key in converted_cross_check:
                converted_cross_check[key] = round(float(converted_cross_check[key]) * float(fx_rate.iloc[-1]), 2)
        attrs["market_cap_cross_check"] = converted_cross_check
    attrs["market_cap_source"] = f"{attrs.get('market_cap_source', 'market_cap')}_converted_to_usd"
    attrs[MARKET_CAP_FX_SOURCE_ATTR] = FX_SOURCE
    attrs[MARKET_CAP_FX_PAIR_ATTR] = FX_RATE_SPECS[currency][0]
    merged.attrs.update(attrs)
    return merged


def shares_store_path_for(ticker: str) -> Path:
    return SHARES_STORE_DIR / f"{normalize_ticker(ticker)}.sqlite3"


def splits_store_path_for(ticker: str) -> Path:
    return SPLITS_STORE_DIR / f"{normalize_ticker(ticker)}.sqlite3"


def yahoo_quote_symbol(ticker: str) -> str:
    return yfinance_lookup_symbol(ticker)


def _positive_number(value: object) -> float | None:
    parsed = pd.to_numeric(value, errors="coerce")
    return float(parsed) if pd.notna(parsed) and float(parsed) > 0 else None


def _normalize_market_cap_price_frame(values: pd.DataFrame | None) -> pd.DataFrame:
    if values is None or values.empty:
        return pd.DataFrame(columns=["Date", "Close"])
    frame = values.copy()
    if "Date" not in frame.columns:
        frame = frame.reset_index()
    if "Date" not in frame.columns or "Close" not in frame.columns:
        return pd.DataFrame(columns=["Date", "Close"])
    frame = frame[["Date", "Close"]].copy()
    frame["Date"] = _normalize_new_york_timestamps(frame["Date"])
    frame["Close"] = pd.to_numeric(frame["Close"], errors="coerce")
    return (
        frame.dropna(subset=["Date", "Close"])
        .loc[lambda item: item["Close"] > 0]
        .drop_duplicates(subset=["Date"], keep="last")
        .sort_values("Date")
        .reset_index(drop=True)
    )


def _load_market_cap_component_prices(
        ticker: str,
        selected_ticker: str,
        selected_prices: pd.DataFrame,
) -> pd.DataFrame:
    normalized_ticker = normalize_ticker(ticker)
    if normalized_ticker == selected_ticker:
        return selected_prices[["Date", "Close"]].copy()
    path = history_store_path_for(normalized_ticker)
    if path.exists() and path.stat().st_size > 0:
        try:
            return _normalize_market_cap_price_frame(read_market_frame(path))
        except (ImportError, OSError, ValueError, KeyError, TypeError) as exc:
            LOGGER.warning("Unable to read market-cap component history for %s: %s", normalized_ticker, exc)
    try:
        return _normalize_market_cap_price_frame(
            download_yahoo_chart_daily_history(
                yahoo_quote_symbol(normalized_ticker),
                period="max",
            )
        )
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Unable to load market-cap component history for %s: %s", normalized_ticker, exc)
        return pd.DataFrame(columns=["Date", "Close"])


def _fetch_market_cap_component_shares(
        ticker: str,
        start: pd.Timestamp,
        end: pd.Timestamp,
) -> tuple[pd.DataFrame, str]:
    """Fetch one Alphabet share class without persisting a companion cache."""
    normalized_ticker = normalize_ticker(ticker)
    cached = load_reported_shares(normalized_ticker)
    cache_path = shares_store_path_for(normalized_ticker)
    cached_is_fresh = (
        not cached.empty
        and cache_path.exists()
        and time.time() - cache_path.stat().st_mtime <= SHARES_CACHE_TTL_SECONDS
    )
    cached_scope = (
        "class_specific"
        if "yfinance" in _reported_shares_source_tokens(
            cached.attrs.get(REPORTED_SHARES_SOURCE_ATTR)
        )
        else "issuer_total"
    )
    if cached_is_fresh:
        return cached, cached_scope

    request_start = pd.Timestamp(start).tz_localize(None).normalize() - pd.DateOffset(years=2)
    request_end = pd.Timestamp(end).tz_localize(None).normalize() + pd.Timedelta(days=2)
    try:
        with capture_yfinance_diagnostics():
            data = yf.Ticker(
                yahoo_quote_symbol(normalized_ticker),
                session=get_yfinance_session(),
            ).get_shares_full(start=request_start, end=request_end)
        remote = normalize_reported_shares(data)
        if not remote.empty:
            remote.attrs[REPORTED_SHARES_SOURCE_ATTR] = "yfinance_reported_shares"
            return remote, "class_specific"
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Unable to refresh yfinance share-class data for %s: %s", normalized_ticker, exc)

    try:
        sec_history = fetch_sec_reported_shares(normalized_ticker)
        if not sec_history.empty:
            return sec_history, "issuer_total"
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Unable to refresh SEC issuer-share data for %s: %s", normalized_ticker, exc)
    return cached, cached_scope


def _asof_market_cap_values(
        target_dates: pd.DataFrame,
        source: pd.DataFrame,
        value_column: str,
) -> pd.Series:
    if source.empty:
        return pd.Series(float("nan"), index=target_dates.index, dtype="float64")
    target_frame = target_dates[["Date"]].copy().sort_values("Date")
    source_frame = source[["Date", value_column]].copy().sort_values("Date")
    # Provider frames may retain microseconds beside nanosecond price history.
    target_frame["Date"] = target_frame["Date"].astype("datetime64[ns]")
    source_frame["Date"] = source_frame["Date"].astype("datetime64[ns]")
    aligned = pd.merge_asof(
        target_frame,
        source_frame,
        on="Date",
        direction="backward",
    )
    aligned.index = target_frame.index
    return aligned[value_column].reindex(target_dates.index)


def _build_alphabet_market_cap_history(
        ticker: str,
        price_frame: pd.DataFrame,
        split_events: pd.DataFrame | None,
        longbridge_snapshot: dict[str, Any] | None,
) -> pd.DataFrame:
    """Build Alphabet's total issuer value from its Class A and Class C aliases."""
    normalized_ticker = normalize_ticker(ticker)
    target_dates = price_frame[["Date"]].copy().sort_values("Date").reset_index(drop=True)
    component_prices = {
        component: _load_market_cap_component_prices(
            component,
            normalized_ticker,
            price_frame,
        )
        for component in ALPHABET_SHARE_CLASS_TICKERS
    }
    component_shares = {
        component: _fetch_market_cap_component_shares(
            component,
            target_dates["Date"].min(),
            target_dates["Date"].max(),
        )
        for component in ALPHABET_SHARE_CLASS_TICKERS
    }
    aligned_closes = {
        component: _asof_market_cap_values(target_dates, prices, "Close")
        for component, prices in component_prices.items()
    }
    aligned_shares: dict[str, pd.Series] = {}
    share_scopes: dict[str, str] = {}
    for component, (shares, scope) in component_shares.items():
        adjusted_shares = adjust_reported_shares_to_price_basis(shares, split_events)
        aligned_shares[component] = _asof_market_cap_values(target_dates, adjusted_shares, "Shares")
        share_scopes[component] = scope

    market_caps = pd.Series(float("nan"), index=target_dates.index, dtype="float64")
    class_specific_components = [
        component
        for component in ALPHABET_SHARE_CLASS_TICKERS
        if share_scopes.get(component) == "class_specific"
    ]
    issuer_total_components = [
        component
        for component in ALPHABET_SHARE_CLASS_TICKERS
        if share_scopes.get(component) == "issuer_total"
    ]
    history_source = "unavailable"
    if len(class_specific_components) == len(ALPHABET_SHARE_CLASS_TICKERS):
        component_values = pd.DataFrame({
            component: aligned_closes[component] * aligned_shares[component]
            for component in ALPHABET_SHARE_CLASS_TICKERS
        })
        market_caps = component_values.sum(axis=1, min_count=len(ALPHABET_SHARE_CLASS_TICKERS))
        history_source = "yfinance_share_class_history"
    elif class_specific_components and issuer_total_components:
        known_component = class_specific_components[0]
        missing_component = next(
            component
            for component in ALPHABET_SHARE_CLASS_TICKERS
            if component != known_component
        )
        total_shares = aligned_shares[issuer_total_components[0]]
        missing_shares = total_shares - aligned_shares[known_component]
        valid = (
            aligned_closes[known_component].notna()
            & aligned_closes[missing_component].notna()
            & aligned_shares[known_component].notna()
            & total_shares.notna()
            & (missing_shares >= 0)
        )
        market_caps.loc[valid] = (
            aligned_closes[known_component].loc[valid] * aligned_shares[known_component].loc[valid]
            + aligned_closes[missing_component].loc[valid] * missing_shares.loc[valid]
        )
        history_source = "yfinance_share_class_with_sec_issuer_history"
    elif issuer_total_components:
        issuer_total_shares = aligned_shares[issuer_total_components[0]]
        selected_close = _asof_market_cap_values(
            target_dates,
            price_frame[["Date", "Close"]],
            "Close",
        )
        market_caps = selected_close * issuer_total_shares
        history_source = "sec_issuer_total_history"
    elif class_specific_components:
        component = class_specific_components[0]
        market_caps = aligned_closes[component] * aligned_shares[component]
        history_source = "yfinance_share_class_history_incomplete"

    result = pd.DataFrame({"Date": target_dates["Date"], "MarketCap": market_caps})
    result = result.sort_values("Date").reset_index(drop=True)
    if longbridge_snapshot is not None and not result.empty:
        had_historical_value = result["MarketCap"].notna().any()
        latest_date = result["Date"].max().normalize()
        latest_mask = result["Date"].dt.normalize() == latest_date
        latest_history_value = _positive_number(result.loc[latest_mask, "MarketCap"].iloc[-1])
        implied_shares = _positive_number(longbridge_snapshot.get("implied_shares"))
        latest_close = _positive_number(price_frame["Close"].iloc[-1])
        longbridge_value = latest_close * implied_shares if latest_close and implied_shares else None
        if latest_history_value and longbridge_value:
            delta_percent = ((latest_history_value / longbridge_value) - 1.0) * 100.0
            result.attrs["market_cap_cross_check"] = {
                "status": _cross_check_status(delta_percent),
                "delta_percent": round(delta_percent, 4),
                "yfinance_market_cap": round(latest_history_value, 2),
                "longbridge_market_cap": round(longbridge_value, 2),
            }
        if longbridge_value:
            result.loc[latest_mask, "MarketCap"] = longbridge_value
            history_source = (
                "longbridge_current"
                if not had_historical_value
                else f"longbridge_current_with_{history_source}"
            )
    result.attrs["market_cap_source"] = history_source
    result.attrs.setdefault("market_cap_cross_check", None)
    return result


def fetch_longbridge_market_cap_snapshot(ticker: str) -> dict[str, Any] | None:
    """Return Longbridge's current market cap and its same-timestamp implied shares."""
    symbol = normalize_longbridge_symbol(ticker)
    with _MARKET_CAP_CACHE_LOCK:
        cached = _LONGBRIDGE_SNAPSHOT_CACHE.get(symbol)
    if cached and time.monotonic() - cached[0] <= LONGBRIDGE_SNAPSHOT_CACHE_TTL_SECONDS:
        return cached[1]

    try:
        snapshot = fetch_longbridge_market_cap_snapshot_from_provider(ticker, load_broker_settings())
    except Exception as exc:  # noqa: BLE001
        LOGGER.info("Longbridge market-cap cross-check is unavailable for %s: %s", ticker, exc)
        snapshot = None
    with _MARKET_CAP_CACHE_LOCK:
        now = time.monotonic()
        cached = _LONGBRIDGE_SNAPSHOT_CACHE.get(symbol)
        if cached and now - cached[0] <= LONGBRIDGE_SNAPSHOT_CACHE_TTL_SECONDS:
            if cached[1] is not None or snapshot is None:
                return cached[1]
        _LONGBRIDGE_SNAPSHOT_CACHE.pop(symbol, None)
        _LONGBRIDGE_SNAPSHOT_CACHE[symbol] = (now, snapshot)
        if len(_LONGBRIDGE_SNAPSHOT_CACHE) > LONGBRIDGE_SNAPSHOT_CACHE_MAX_ENTRIES:
            del _LONGBRIDGE_SNAPSHOT_CACHE[next(iter(_LONGBRIDGE_SNAPSHOT_CACHE))]
    return snapshot


def _is_recent_market_cap_window(latest_date: pd.Timestamp) -> bool:
    latest = pd.Timestamp(latest_date).tz_localize(None).normalize()
    today = pd.Timestamp.now(tz="America/New_York").tz_localize(None).normalize()
    return today - pd.Timedelta(days=LONGBRIDGE_CROSS_CHECK_MAX_AGE_DAYS) <= latest <= today + pd.Timedelta(days=1)


def _cross_check_status(delta_percent: float) -> str:
    absolute_delta = abs(delta_percent)
    if absolute_delta <= LONGBRIDGE_MATCH_TOLERANCE_PERCENT:
        return "matched"
    if absolute_delta <= LONGBRIDGE_REVIEW_TOLERANCE_PERCENT:
        return "review"
    return "diverged"


def normalize_reported_shares(values: pd.Series | pd.DataFrame | None) -> pd.DataFrame:
    if values is None:
        return pd.DataFrame(columns=["Date", "Shares"])
    attrs = values.attrs.copy() if isinstance(values, pd.DataFrame) else {}
    if isinstance(values, pd.DataFrame):
        if "Date" not in values.columns or "Shares" not in values.columns:
            return pd.DataFrame(columns=["Date", "Shares"])
        frame = values[["Date", "Shares"]].copy()
    else:
        frame = values.rename("Shares").rename_axis("Date").reset_index()
    frame["Date"] = frame["Date"].map(to_naive_timestamp)
    frame["Date"] = frame["Date"].astype("datetime64[ns]")
    frame["Shares"] = pd.to_numeric(frame["Shares"], errors="coerce").astype("float64")
    normalized = (
        frame.dropna(subset=["Date", "Shares"])
        .loc[lambda item: item["Shares"] > 0]
        .drop_duplicates(subset=["Date"], keep="last")
        .sort_values("Date")
        .reset_index(drop=True)
    )
    normalized.attrs.update(attrs)
    return normalized


def _normalize_ads_share_quantity(
        ticker: str,
        shares: pd.DataFrame,
        source: object = None,
) -> pd.DataFrame:
    """Put verified HSBC shares on the ADS price basis before merging observations."""
    ratio = resolve_quote_unit(ticker).ordinary_shares_per_unit
    if not ratio or ratio == 1 or shares.empty:
        return shares

    basis = shares.attrs.get(REPORTED_SHARES_UNIT_ATTR)
    if basis == "ads_equivalent":
        return shares
    source = source or shares.attrs.get(REPORTED_SHARES_SOURCE_ATTR)
    normalized = shares.copy()
    if basis == "ordinary" or (
        source == "sec_reported_shares" and shares.attrs.get("reported_shares_scope") == "issuer_total"
    ):
        normalized["Shares"] = normalized["Shares"] / ratio
    elif source != "yfinance_reported_shares":
        # Older mixed-source stores have no per-observation share basis.
        return normalize_reported_shares(None)
    normalized.attrs[REPORTED_SHARES_UNIT_ATTR] = "ads_equivalent"
    return normalized


def _reported_shares_source_tokens(source: object) -> set[str]:
    """Return known provider tokens from a persisted shares-provenance label."""
    if source is None:
        return set()
    label = str(source or "").strip()
    if not label:
        return {"cached"}
    if label == CACHED_REPORTED_SHARES_SOURCE:
        return {"cached"}
    if label == "yfinance_reported_shares":
        return {"yfinance"}
    if label == "sec_reported_shares":
        return {"sec"}
    if label.startswith("merged_") and label.endswith("_reported_shares"):
        merged_tokens = label.removeprefix("merged_").removesuffix("_reported_shares").split("_and_")
        return set(merged_tokens).intersection(REPORTED_SHARES_SOURCE_TOKENS)
    return {"cached"}


def _reported_shares_source_for(*sources: object) -> str:
    """Describe the providers represented in a normalized shares-history cache."""
    tokens = set().union(*(_reported_shares_source_tokens(source) for source in sources))
    ordered_tokens = [token for token in REPORTED_SHARES_SOURCE_TOKENS if token in tokens]
    if not ordered_tokens:
        return CACHED_REPORTED_SHARES_SOURCE
    if len(ordered_tokens) == 1:
        return f"{ordered_tokens[0]}_reported_shares"
    return f"merged_{'_and_'.join(ordered_tokens)}_reported_shares"


def normalize_stock_split_events(values: pd.Series | pd.DataFrame | None) -> pd.DataFrame:
    """Normalize corporate actions into dated split factors."""
    if values is None:
        return pd.DataFrame(columns=["Date", "Factor"])
    if isinstance(values, pd.Series):
        events = pd.DataFrame({"Date": values.index, "Factor": values.to_numpy()})
    else:
        events = values.copy()
        if "Date" not in events.columns:
            events = events.reset_index()
            if "Date" not in events.columns and len(events.columns) > 0:
                events = events.rename(columns={events.columns[0]: "Date"})
        if "Factor" not in events.columns and "Stock Splits" in events.columns:
            events = events.rename(columns={"Stock Splits": "Factor"})
        if "Date" not in events.columns or "Factor" not in events.columns:
            return pd.DataFrame(columns=["Date", "Factor"])
        events = events[["Date", "Factor"]]
    events["Date"] = events["Date"].map(to_naive_timestamp).astype("datetime64[ns]")
    events["Factor"] = pd.to_numeric(events["Factor"], errors="coerce").astype("float64")
    return (
        events.dropna(subset=["Date", "Factor"])
        .loc[lambda item: (item["Factor"] > 0) & (item["Factor"] != 1.0)]
        .drop_duplicates(subset=["Date"], keep="last")
        .sort_values("Date")
        .reset_index(drop=True)
    )


def extract_stock_split_events(prices: pd.DataFrame) -> pd.DataFrame:
    """Return dated split factors preserved by the authoritative price source."""
    if prices.empty or "Stock Splits" not in prices.columns:
        return normalize_stock_split_events(None)
    return normalize_stock_split_events(prices)


def load_stock_split_events(ticker: str) -> pd.DataFrame:
    path = splits_store_path_for(ticker)
    if not path.exists() or path.stat().st_size == 0:
        return normalize_stock_split_events(None)
    try:
        return normalize_stock_split_events(read_market_frame(path))
    except (ImportError, OSError, ValueError, KeyError, TypeError):
        return normalize_stock_split_events(None)


def _merge_stock_split_events(*frames: pd.DataFrame) -> pd.DataFrame:
    available = [frame for frame in frames if frame is not None and not frame.empty]
    if not available:
        return normalize_stock_split_events(None)
    return normalize_stock_split_events(pd.concat(available, ignore_index=True))


def resolve_stock_split_events(
        ticker: str,
        prices: pd.DataFrame,
        embedded_events: pd.DataFrame | None = None,
        embedded_events_are_authoritative: bool = False,
) -> pd.DataFrame:
    """Resolve split dates independently when a legacy price store lacks actions."""
    embedded = _merge_stock_split_events(
        extract_stock_split_events(prices),
        normalize_stock_split_events(embedded_events),
    )
    cached = load_stock_split_events(ticker)
    cache_path = splits_store_path_for(ticker)
    if not embedded.empty or embedded_events_are_authoritative:
        resolved = _merge_stock_split_events(cached, embedded)
        resolved.attrs["stock_split_source"] = "price_history"
        return resolved
    if (
            cache_path.exists()
            and time.time() - cache_path.stat().st_mtime <= SPLITS_CACHE_TTL_SECONDS
    ):
        cached.attrs["stock_split_source"] = "cached_corporate_actions"
        return cached

    remote = normalize_stock_split_events(None)
    remote_succeeded = False
    try:
        with capture_yfinance_diagnostics():
            data = yf.Ticker(yahoo_quote_symbol(ticker), session=get_yfinance_session()).get_splits(
                period="max"
            )
        remote = normalize_stock_split_events(data)
        remote_succeeded = True
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Unable to refresh yfinance split actions for %s: %s", ticker, exc)

    source = "yfinance_corporate_actions"
    if remote.empty:
        try:
            yahoo_history = download_yahoo_chart_daily_history(
                yahoo_quote_symbol(ticker),
                period="max",
            )
            remote = extract_stock_split_events(yahoo_history)
            remote_succeeded = True
            source = "yahoo_chart_corporate_actions"
        except Exception as exc:  # noqa: BLE001
            LOGGER.warning("Unable to refresh Yahoo Chart split actions for %s: %s", ticker, exc)

    resolved = _merge_stock_split_events(cached, remote)
    if remote_succeeded:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        with market_store_file_lock(cache_path):
            write_market_frame_atomic(cache_path, resolved)
    resolved.attrs["stock_split_source"] = source if remote_succeeded else "unavailable"
    return resolved


def adjust_reported_shares_to_price_basis(
        values: pd.DataFrame,
        split_events: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """Express historical reports on the latest split-adjusted price basis."""
    attrs = values.attrs.copy()
    adjusted = normalize_reported_shares(values)
    adjusted.attrs.update(attrs)
    events = split_events if split_events is not None else pd.DataFrame()
    if not events.empty and {"Date", "Factor"}.issubset(events.columns):
        events = events[["Date", "Factor"]].copy()
        events["Date"] = events["Date"].map(to_naive_timestamp).astype("datetime64[ns]")
        events["Factor"] = pd.to_numeric(events["Factor"], errors="coerce").astype("float64")
        events = events.dropna().loc[lambda item: item["Factor"] > 0].sort_values("Date")
        for index, report_date in adjusted["Date"].items():
            later_factors = events.loc[events["Date"] > report_date, "Factor"]
            if not later_factors.empty:
                adjusted.at[index, "Shares"] *= float(later_factors.prod())
                adjusted.attrs["split_basis_adjusted"] = True

    if len(adjusted) < 3:
        return adjusted

    observed_ratios = adjusted["Shares"] / adjusted["Shares"].shift(1)
    event_factors = pd.Series(1.0, index=adjusted.index, dtype="float64")
    for index, observed_ratio in observed_ratios.items():
        if pd.isna(observed_ratio) or float(observed_ratio) <= 0:
            continue
        candidate = min(
            SHARE_SPLIT_FACTOR_CANDIDATES,
            key=lambda factor: abs(math.log(float(observed_ratio) / factor)),
        )
        if abs(math.log(float(observed_ratio) / candidate)) <= SHARE_SPLIT_MATCH_TOLERANCE:
            event_factors.at[index] = candidate

    if (event_factors == 1.0).all():
        return adjusted

    suffix_products = event_factors.iloc[::-1].cumprod().iloc[::-1].tolist()
    basis_multipliers = pd.Series(
        [*suffix_products[1:], 1.0],
        index=adjusted.index,
        dtype="float64",
    )
    adjusted["Shares"] = adjusted["Shares"] * basis_multipliers
    adjusted.attrs["split_basis_adjusted"] = True
    return adjusted


def _sec_json(url: str) -> Any:
    request = Request(url, headers={"User-Agent": SEC_USER_AGENT})
    with open_scoped_network_url(request, timeout=12) as response:
        return json.loads(response.read())


def _parse_sec_xml(payload: bytes) -> ElementTree.Element:
    # NUL padding also appears in UTF-16 and UTF-32 declaration bytes.
    if _UNSAFE_XML_DECLARATION.search(payload.replace(b"\0", b"")):
        raise ElementTree.ParseError("SEC XML cannot contain a document type or entity declaration.")
    return ElementTree.fromstring(payload)


def _parse_sec_fund_series_metadata(payload: bytes) -> dict[str, tuple[int, str]]:
    """Extract fund ticker to CIK/series mappings from SEC metadata XML."""
    root = _parse_sec_xml(payload)
    index: dict[str, tuple[int, str]] = {}
    for company in root.iter():
        if company.tag.rsplit("}", 1)[-1] != "company":
            continue
        fields = {
            child.tag.rsplit("}", 1)[-1]: str(child.text or "").strip()
            for child in company
        }
        ticker = fields.get("class_ticker", "").upper()
        cik = fields.get("cik", "")
        series_id = fields.get("series_id", "").upper()
        if not ticker or ticker == "[NULL]" or not series_id or not cik:
            continue
        try:
            index.setdefault(ticker, (int(cik), series_id))
        except ValueError:
            continue
    return index


def _sec_fund_series_index() -> dict[str, tuple[int, str]]:
    """Return SEC fund ticker mappings, including the archived ETF registry."""
    global _SEC_FUND_SERIES_INDEX
    with _MARKET_CAP_CACHE_LOCK:
        if _SEC_FUND_SERIES_INDEX is not None:
            return _SEC_FUND_SERIES_INDEX

    resolved: dict[str, tuple[int, str]] = {}
    for url in SEC_FUND_SERIES_METADATA_URLS:
        try:
            request = Request(url, headers={"User-Agent": SEC_USER_AGENT})
            with open_scoped_network_url(request, timeout=12) as response:
                resolved.update({
                    ticker: mapping
                    for ticker, mapping in _parse_sec_fund_series_metadata(response.read()).items()
                    if ticker not in resolved
                })
        except (OSError, ValueError, ElementTree.ParseError) as exc:
            LOGGER.warning("Unable to load SEC fund series metadata from %s: %s", url, exc)
    with _MARKET_CAP_CACHE_LOCK:
        if _SEC_FUND_SERIES_INDEX is not None:
            return _SEC_FUND_SERIES_INDEX
        if resolved:
            _SEC_FUND_SERIES_INDEX = resolved
        return resolved


def _sec_fund_series_identity(ticker: str) -> tuple[int, str] | None:
    normalized = normalize_ticker(ticker).removesuffix(".US")
    return _sec_fund_series_index().get(normalized)


def _sec_ticker_cik(ticker: str) -> int | None:
    global _SEC_TICKER_INDEX
    with _MARKET_CAP_CACHE_LOCK:
        index = _SEC_TICKER_INDEX
    if index is None:
        payload = _sec_json("https://www.sec.gov/files/company_tickers.json")
        resolved = {
            str(item.get("ticker") or "").upper(): int(item["cik_str"])
            for item in (payload.values() if isinstance(payload, dict) else ())
            if isinstance(item, dict) and item.get("ticker") and item.get("cik_str")
        }
        with _MARKET_CAP_CACHE_LOCK:
            if resolved and _SEC_TICKER_INDEX is None:
                _SEC_TICKER_INDEX = resolved
            index = _SEC_TICKER_INDEX or {}
    normalized = normalize_ticker(ticker).removesuffix(".US")
    company_cik = index.get(normalized)
    if company_cik is not None:
        return company_cik
    fund_identity = _sec_fund_series_identity(normalized)
    return fund_identity[0] if fund_identity is not None else None


def _sec_filing_instance_name(cik: int, accession: str, primary_document: str | None = None) -> str | None:
    """Return the XBRL instance file published with an SEC filing."""
    document_name = str(primary_document or "").rsplit("/", maxsplit=1)[-1]
    if "." in document_name:
        document_stem = document_name.rsplit(".", maxsplit=1)[0]
        return f"{document_stem}_htm.xml"
    archive_accession = accession.replace("-", "")
    payload = _sec_json(
        f"https://www.sec.gov/Archives/edgar/data/{cik}/{archive_accession}/index.json"
    )
    names = [
        str(item.get("name") or "")
        for item in payload.get("directory", {}).get("item", [])
        if isinstance(item, dict)
    ]
    return next(
        (
            name
            for name in names
            if name.lower().endswith("_htm.xml") or name.lower().endswith("-htm.xml")
        ),
        None,
    )


def _parse_sec_filing_share_observation(xml_payload: bytes, filed: object) -> dict[str, object] | None:
    """Sum each class's cover-page shares from one SEC XBRL instance."""
    try:
        root = _parse_sec_xml(xml_payload)
    except ElementTree.ParseError:
        return None

    contexts = {
        element.attrib.get("id"): element
        for element in root.iter()
        if element.tag.rsplit("}", 1)[-1] == "context" and element.attrib.get("id")
    }
    shares_by_instant: dict[pd.Timestamp, list[float]] = {}
    for fact in root.iter():
        if fact.tag.rsplit("}", 1)[-1] != "EntityCommonStockSharesOutstanding":
            continue
        if fact.attrib.get("unitRef") != "shares" or not fact.text:
            continue
        context = contexts.get(fact.attrib.get("contextRef"))
        if context is None:
            continue
        instant_value = next(
            (
                element.text
                for element in context.iter()
                if element.tag.rsplit("}", 1)[-1] == "instant"
            ),
            None,
        )
        instant = to_naive_timestamp(instant_value)
        if pd.isna(instant):
            continue
        try:
            value = float(fact.text)
            scale = int(fact.attrib.get("scale", "0"))
        except (TypeError, ValueError):
            continue
        value *= 10 ** scale
        if value > 0:
            shares_by_instant.setdefault(instant, []).append(value)

    if not shares_by_instant:
        return None
    latest_instant = max(shares_by_instant)
    total_shares = sum(shares_by_instant[latest_instant])
    if total_shares <= 0:
        return None
    return {"Date": filed, "Shares": total_shares}


def _fetch_sec_filing_reported_shares(
        ticker: str,
        cik: int,
        start: pd.Timestamp | None = None,
        end: pd.Timestamp | None = None,
) -> pd.DataFrame:
    """Read issuer shares from SEC filing instances when company facts omit classes."""
    submissions = _sec_json(f"https://data.sec.gov/submissions/CIK{cik:010d}.json")
    recent = submissions.get("filings", {}).get("recent", {})
    candidates: list[tuple[pd.Timestamp, str, str, str]] = []
    for index, (form, accession, filed) in enumerate(zip(
            recent.get("form", []), recent.get("accessionNumber", []),
            recent.get("filingDate", []), strict=False,
    )):
        if form not in {"10-Q", "10-K"}:
            continue
        filed_date = to_naive_timestamp(filed)
        if pd.isna(filed_date):
            continue
        documents = recent.get("primaryDocument", [])
        primary_document = documents[index] if index < len(documents) else ""
        candidates.append((filed_date, str(accession), str(primary_document or ""), str(filed)))

    end_date = to_naive_timestamp(end) if end is not None else None
    start_date = to_naive_timestamp(start) if start is not None else None
    candidates = [
        candidate
        for candidate in candidates
        if end_date is None or candidate[0] <= end_date
    ]
    if start_date is not None:
        prior = [candidate for candidate in candidates if candidate[0] < start_date]
        in_range = [candidate for candidate in candidates if candidate[0] >= start_date]
        candidates = ([max(prior)] if prior else []) + in_range

    observations: list[dict[str, object]] = []
    for _, accession, primary_document, filed in sorted(candidates):
        try:
            instance_name = _sec_filing_instance_name(cik, accession, primary_document)
            if not instance_name:
                continue
            archive_accession = accession.replace("-", "")
            request = Request(
                f"https://www.sec.gov/Archives/edgar/data/{cik}/{archive_accession}/{instance_name}",
                headers={"User-Agent": SEC_USER_AGENT},
            )
            with open_scoped_network_url(request, timeout=12) as response:
                observation = _parse_sec_filing_share_observation(response.read(), filed)
        except (OSError, ValueError, ElementTree.ParseError) as exc:
            LOGGER.warning(
                "Unable to read SEC filing shares for %s (%s): %s",
                ticker,
                accession,
                exc,
            )
            continue
        if observation is not None:
            observations.append(observation)

    return normalize_reported_shares(pd.DataFrame(observations))


def fetch_sec_reported_shares(
        ticker: str,
        start: pd.Timestamp | None = None,
        end: pd.Timestamp | None = None,
) -> pd.DataFrame:
    """Return SEC-filed shares observations, dated when each filing became public."""
    cik = _sec_ticker_cik(ticker)
    if cik is None:
        return normalize_reported_shares(None)
    payload = _sec_json(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json")
    facts = payload.get("facts", {})
    observations: list[dict[str, object]] = []
    for namespace, concept in (
        ("dei", "EntityCommonStockSharesOutstanding"),
        ("us-gaap", "CommonStockSharesOutstanding"),
    ):
        candidate = (
            facts.get(namespace, {})
            .get(concept, {})
            .get("units", {})
            .get("shares", [])
        )
        if isinstance(candidate, list) and candidate:
            observations = [
                {"Date": item.get("filed"), "Shares": item.get("val")}
                for item in candidate
                if isinstance(item, dict) and item.get("filed") and item.get("val")
            ]
            if observations:
                break
    result = normalize_reported_shares(pd.DataFrame(observations))
    if result.empty:
        result = _fetch_sec_filing_reported_shares(ticker, cik, start=start, end=end)
    if not result.empty:
        result.attrs["reported_shares_scope"] = "issuer_total"
    return result


def _parse_sec_fund_net_assets(
        xml_payload: bytes,
        filed: object,
        expected_series_id: str,
) -> dict[str, object] | None:
    """Read one raw N-PORT XML document only when it is the requested series."""
    root = _parse_sec_xml(xml_payload)
    series_id = next(
        (
            str(element.text or "").strip().upper()
            for element in root.iter()
            if element.tag.rsplit("}", 1)[-1] == "seriesId"
        ),
        "",
    )
    if series_id != expected_series_id.upper():
        return None
    net_assets = next(
        (
            element.text
            for element in root.iter()
            if element.tag.rsplit("}", 1)[-1] == "netAssets"
        ),
        None,
    )
    value = _positive_number(net_assets)
    return {"Date": filed, "MarketCap": value} if value is not None else None


def _sec_submission_records(submissions: dict[str, Any]) -> list[tuple[str, str, str, str]]:
    records: list[tuple[str, str, str, str]] = []
    recent = submissions.get("filings", {}).get("recent", {})
    for form, accession, document, filed in zip(
            recent.get("form", []), recent.get("accessionNumber", []),
            recent.get("primaryDocument", []), recent.get("filingDate", []), strict=False,
    ):
        records.append((str(form), str(accession), str(document), str(filed)))
    return records


def _sec_nport_search_records(cik: int, series_id: str) -> list[tuple[str, str, str, str]]:
    """Find N-PORT accessions for one fund series through SEC's filing index."""
    query = urlencode({
        "q": series_id,
        "forms": "NPORT-P",
        "from": 0,
        "size": 1000,
    })
    payload = _sec_json(f"https://efts.sec.gov/LATEST/search-index?{query}")
    expected_cik = str(cik).zfill(10)
    records: list[tuple[str, str, str, str]] = []
    for hit in payload.get("hits", {}).get("hits", []) if isinstance(payload, dict) else []:
        source = hit.get("_source", {}) if isinstance(hit, dict) else {}
        if not isinstance(source, dict):
            continue
        source_ciks = {
            str(value).zfill(10)
            for value in source.get("ciks", [])
            if value is not None
        }
        if source_ciks and expected_cik not in source_ciks:
            continue
        accession = str(source.get("adsh") or "").strip()
        filed = str(source.get("file_date") or "").strip()
        if accession and filed:
            records.append(("NPORT-P", accession, "primary_doc.xml", filed))
    return records


def fetch_sec_fund_net_assets(
        ticker: str,
        start: pd.Timestamp | None = None,
        end: pd.Timestamp | None = None,
) -> pd.DataFrame:
    """Return public Form N-PORT net assets for the requested fund series."""
    fund_identity = _sec_fund_series_identity(ticker)
    if fund_identity is None:
        return pd.DataFrame(columns=["Date", "MarketCap"])
    cik, series_id = fund_identity
    try:
        records = _sec_nport_search_records(cik, series_id)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        LOGGER.warning("Unable to search SEC N-PORT filings for %s: %s", ticker, exc)
        records = []

    submissions: dict[str, Any] | None = None
    if not records:
        submissions = _sec_json(f"https://data.sec.gov/submissions/CIK{cik:010d}.json")
        records = _sec_submission_records(submissions)
    start_date = to_naive_timestamp(start) if start is not None else None
    end_date = to_naive_timestamp(end) if end is not None else None
    for archived_file in (submissions or {}).get("filings", {}).get("files", []):
        if not isinstance(archived_file, dict):
            continue
        archived_start = to_naive_timestamp(archived_file.get("filingFrom"))
        archived_end = to_naive_timestamp(archived_file.get("filingTo"))
        if start_date is not None and archived_end < start_date:
            continue
        if end_date is not None and archived_start > end_date:
            continue
        try:
            archived_payload = _sec_json(
                f"https://data.sec.gov/submissions/{archived_file.get('name', '')}"
            )
        except (OSError, ValueError, KeyError, TypeError) as exc:
            LOGGER.warning("Unable to read archived SEC submissions for %s: %s", ticker, exc)
            continue
        records.extend(_sec_submission_records({"filings": {"recent": archived_payload}}))

    candidates = [
        record
        for record in records
        if record[0] == "NPORT-P"
        and not pd.isna(to_naive_timestamp(record[3]))
        and (end_date is None or to_naive_timestamp(record[3]) <= end_date)
    ]
    if start_date is not None:
        prior = [record for record in candidates if to_naive_timestamp(record[3]) < start_date]
        in_range = [record for record in candidates if to_naive_timestamp(record[3]) >= start_date]
        candidates = ([max(prior, key=lambda item: item[3])] if prior else []) + in_range

    rows: list[dict[str, object]] = []
    for _, accession, _, filed in sorted(set(candidates), key=lambda item: (item[3], item[1])):
        archive_accession = accession.replace("-", "")
        request = Request(
            f"https://www.sec.gov/Archives/edgar/data/{cik}/{archive_accession}/primary_doc.xml",
            headers={"User-Agent": SEC_USER_AGENT},
        )
        try:
            with open_scoped_network_url(request, timeout=12) as response:
                observation = _parse_sec_fund_net_assets(response.read(), filed, series_id)
        except (OSError, ValueError, ElementTree.ParseError, TypeError) as exc:
            LOGGER.warning(
                "Unable to read SEC N-PORT net assets for %s (%s): %s",
                ticker,
                accession,
                exc,
            )
            continue
        if observation is not None:
            rows.append(observation)

    frame = pd.DataFrame(rows, columns=["Date", "MarketCap"])
    if frame.empty:
        return frame
    frame["Date"] = frame["Date"].map(to_naive_timestamp)
    frame["Date"] = frame["Date"].astype("datetime64[ns]")
    return frame.dropna().drop_duplicates("Date", keep="last").sort_values("Date").reset_index(drop=True)


def load_reported_shares(ticker: str) -> pd.DataFrame:
    path = shares_store_path_for(ticker)
    if not path.exists() or path.stat().st_size == 0:
        return normalize_reported_shares(None)
    try:
        cached = normalize_reported_shares(read_market_frame(path))
    except (ImportError, OSError, ValueError, KeyError, TypeError):
        return normalize_reported_shares(None)
    cached.attrs[REPORTED_SHARES_SOURCE_ATTR] = _reported_shares_source_for(
        cached.attrs.get(REPORTED_SHARES_SOURCE_ATTR, CACHED_REPORTED_SHARES_SOURCE)
    )
    return cached


def fetch_yahoo_reported_shares_direct(
        ticker: str,
        start: pd.Timestamp,
        end: pd.Timestamp,
) -> pd.DataFrame:
    """Read Yahoo's public shares-out history when the yfinance host is unavailable."""
    request_start = pd.Timestamp(start).tz_localize(None).normalize()
    request_end = pd.Timestamp(end).tz_localize(None).normalize() + pd.Timedelta(days=2)
    symbol = yahoo_quote_symbol(ticker)
    query = urlencode({
        "symbol": symbol,
        "period1": int(request_start.tz_localize("UTC").timestamp()),
        "period2": int(request_end.tz_localize("UTC").timestamp()),
    })
    request = Request(
        "https://query1.finance.yahoo.com/ws/fundamentals-timeseries/"
        f"v1/finance/timeseries/{quote(symbol, safe='.-')}?{query}",
        headers={"User-Agent": SEC_USER_AGENT},
    )
    with open_scoped_network_url(request, timeout=12) as response:
        payload = json.loads(response.read().decode("utf-8"))

    rows: list[dict[str, object]] = []
    results = payload.get("timeseries", {}).get("result", []) if isinstance(payload, dict) else []
    for result in results:
        if not isinstance(result, dict):
            continue
        timestamps = result.get("timestamp", [])
        shares = result.get("shares_out", [])
        if not isinstance(timestamps, list) or not isinstance(shares, list):
            continue
        rows.extend(
            {
                "Date": pd.to_datetime(timestamp, unit="s", utc=True),
                "Shares": share_count,
            }
            for timestamp, share_count in zip(timestamps, shares, strict=False)
        )
    return normalize_reported_shares(pd.DataFrame(rows))


def fetch_reported_shares(ticker: str, start: pd.Timestamp, end: pd.Timestamp) -> pd.DataFrame:
    """Refresh and merge Yahoo's reported shares without inventing missing observations."""
    cached = _normalize_ads_share_quantity(ticker, load_reported_shares(ticker))
    cache_path = shares_store_path_for(ticker)
    if (
            not cached.empty
            and cache_path.exists()
            and time.time() - cache_path.stat().st_mtime <= SHARES_CACHE_TTL_SECONDS
    ):
        return cached
    request_start = pd.Timestamp(start).tz_localize(None).normalize() - pd.DateOffset(years=2)
    request_end = pd.Timestamp(end).tz_localize(None).normalize() + pd.Timedelta(days=2)
    refreshed_source = "yfinance_reported_shares"
    try:
        with capture_yfinance_diagnostics():
            remote = yf.Ticker(yahoo_quote_symbol(ticker), session=get_yfinance_session()).get_shares_full(
                start=request_start,
                end=request_end,
            )
        refreshed = normalize_reported_shares(remote)
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Unable to refresh reported shares for %s: %s", ticker, exc)
        refreshed = normalize_reported_shares(None)

    if refreshed.empty:
        try:
            refreshed = fetch_yahoo_reported_shares_direct(ticker, start=start, end=end)
        except Exception as exc:  # noqa: BLE001
            LOGGER.warning("Unable to use the direct Yahoo shares fallback for %s: %s", ticker, exc)

    if refreshed.empty:
        try:
            refreshed = fetch_sec_reported_shares(ticker, start=start, end=end)
            refreshed_source = "sec_reported_shares"
        except Exception as exc:  # noqa: BLE001
            LOGGER.warning("Unable to refresh SEC-reported shares for %s: %s", ticker, exc)

    refreshed = _normalize_ads_share_quantity(ticker, refreshed, refreshed_source)
    available_frames = [frame for frame in (cached, refreshed) if not frame.empty]
    merged = normalize_reported_shares(
        pd.concat(available_frames, ignore_index=True) if available_frames else None
    )
    merged.attrs[REPORTED_SHARES_SOURCE_ATTR] = _reported_shares_source_for(
        cached.attrs.get(REPORTED_SHARES_SOURCE_ATTR, CACHED_REPORTED_SHARES_SOURCE)
        if not cached.empty else None,
        refreshed_source if not refreshed.empty else None,
    )
    if any(frame.attrs.get(REPORTED_SHARES_UNIT_ATTR) == "ads_equivalent" for frame in available_frames):
        merged.attrs[REPORTED_SHARES_UNIT_ATTR] = "ads_equivalent"
    if not refreshed.empty:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        with market_store_file_lock(cache_path):
            write_market_frame_atomic(cache_path, merged)
    return merged


def build_market_cap_history(
        ticker: str,
        prices: pd.DataFrame,
        split_events: pd.DataFrame | None = None,
        resolve_missing_split_events: bool = False,
        split_events_are_authoritative: bool = False,
) -> pd.DataFrame:
    """Build a USD market-cap history from prices and reported shares."""
    if prices.empty or "Date" not in prices.columns or "Close" not in prices.columns:
        raise ValueError(f"No price history is available for {ticker}.")
    market = infer_ticker_market(ticker)
    quote_unit = resolve_quote_unit(
        ticker, provider_currency=prices.attrs.get(PRICE_QUOTE_CURRENCY_ATTR),
    )
    if quote_unit.currency is None and market == "UK":
        raise ValueError(f"The native price quote unit for {ticker} is unavailable.")
    currency = quote_unit.major_currency or market_currency_for_ticker(ticker)
    price_frame = prices[["Date", "Close"]].copy()
    price_frame["Date"] = _normalize_new_york_timestamps(price_frame["Date"])
    price_frame["Close"] = (
        pd.to_numeric(price_frame["Close"], errors="coerce") * quote_unit.major_units_per_quote_unit
    )
    price_frame = price_frame.dropna(subset=["Date"]).sort_values("Date").reset_index(drop=True)
    if resolve_missing_split_events:
        split_events = resolve_stock_split_events(
            ticker,
            prices,
            split_events,
            embedded_events_are_authoritative=split_events_are_authoritative,
        )
    normalized_ticker = normalize_ticker(ticker)
    if normalized_ticker in ALPHABET_SHARE_CLASS_TICKER_SET:
        latest_price_date = price_frame["Date"].max()
        longbridge_snapshot = (
            fetch_longbridge_market_cap_snapshot(ticker)
            if _is_recent_market_cap_window(latest_price_date)
            else None
        )
        return _convert_market_cap_history_to_usd(
            currency,
            _build_alphabet_market_cap_history(
                ticker,
                price_frame,
                split_events,
                longbridge_snapshot,
            ),
        )
    shares = _normalize_ads_share_quantity(
        ticker, fetch_reported_shares(ticker, price_frame["Date"].min(), price_frame["Date"].max()),
    )
    reported_shares_attrs = shares.attrs.copy()
    shares = adjust_reported_shares_to_price_basis(shares, split_events)
    shares.attrs.update(reported_shares_attrs)
    latest_price_date = price_frame["Date"].max()
    longbridge_snapshot = (
        fetch_longbridge_market_cap_snapshot(ticker)
        if market != "UK" and _is_recent_market_cap_window(latest_price_date)
        else None
    )
    had_reported_shares = not shares.empty
    if not had_reported_shares:
        try:
            fund_history = fetch_sec_fund_net_assets(
                ticker,
                start=price_frame["Date"].min(),
                end=price_frame["Date"].max(),
            )
        except Exception as exc:  # noqa: BLE001
            LOGGER.warning("Unable to refresh SEC fund net assets for %s: %s", ticker, exc)
            fund_history = pd.DataFrame()
        if not fund_history.empty:
            fund_history = fund_history.copy()
            fund_history["Date"] = _normalize_new_york_timestamps(fund_history["Date"])
            result = pd.merge_asof(price_frame[["Date"]], fund_history, on="Date", direction="backward")
            if longbridge_snapshot is not None:
                latest_day_mask = result["Date"].dt.normalize() == latest_price_date.normalize()
                result.loc[latest_day_mask, "MarketCap"] = longbridge_snapshot["market_cap"]
            result.attrs["market_cap_source"] = (
                "longbridge_current_with_sec_nport_history"
                if longbridge_snapshot is not None else "sec_nport_net_assets"
            )
            result.attrs["market_cap_cross_check"] = None
            return _convert_market_cap_history_to_usd(currency, result)
    if not had_reported_shares and longbridge_snapshot is None:
        raise ValueError(f"No authoritative shares-outstanding history is available for {ticker}.")
    if not had_reported_shares:
        shares = pd.DataFrame(
            [{"Date": latest_price_date, "Shares": longbridge_snapshot["implied_shares"]}]
        )
    merged = pd.merge_asof(price_frame, shares, on="Date", direction="backward")
    merged["MarketCap"] = merged["Close"] * merged["Shares"]
    cross_check = None
    reported_shares_source = shares.attrs.get(
        REPORTED_SHARES_SOURCE_ATTR,
        CACHED_REPORTED_SHARES_SOURCE,
    )
    source = reported_shares_source
    if longbridge_snapshot is not None:
        latest_index = merged.index[-1]
        yfinance_market_cap = _positive_number(merged.at[latest_index, "MarketCap"])
        normalized_longbridge_market_cap = (
            float(merged.at[latest_index, "Close"]) * longbridge_snapshot["implied_shares"]
        )
        if had_reported_shares and yfinance_market_cap is not None:
            delta_percent = ((yfinance_market_cap / normalized_longbridge_market_cap) - 1.0) * 100.0
            cross_check = {
                "status": _cross_check_status(delta_percent),
                "delta_percent": round(delta_percent, 4),
                "yfinance_market_cap": round(yfinance_market_cap, 2),
                "longbridge_market_cap": round(normalized_longbridge_market_cap, 2),
            }
        latest_day_mask = merged["Date"].dt.normalize() == pd.Timestamp(latest_price_date).normalize()
        merged.loc[latest_day_mask, "Shares"] = longbridge_snapshot["implied_shares"]
        merged.loc[latest_day_mask, "MarketCap"] = (
            merged.loc[latest_day_mask, "Close"] * longbridge_snapshot["implied_shares"]
        )
        source = (
            f"longbridge_current_with_{reported_shares_source}_history"
            if had_reported_shares else "longbridge_current"
        )
    if not pd.to_numeric(merged["MarketCap"], errors="coerce").notna().any():
        raise ValueError(f"No market-cap observations are available for {ticker} in the selected range.")
    result = merged[["Date", "MarketCap"]]
    result.attrs["market_cap_source"] = source
    result.attrs["market_cap_cross_check"] = cross_check
    return _convert_market_cap_history_to_usd(currency, result)


def build_market_cap_series_payload(
        ticker: str,
        prices: pd.DataFrame,
        color: str | None = None,
        split_events: pd.DataFrame | None = None,
        resolve_missing_split_events: bool = False,
        split_events_are_authoritative: bool = False,
) -> SeriesPayload:
    history = build_market_cap_history(
        ticker,
        prices,
        split_events,
        resolve_missing_split_events=resolve_missing_split_events,
        split_events_are_authoritative=split_events_are_authoritative,
    )
    has_intraday_timestamps = history["Date"].map(
        lambda value: pd.Timestamp(value).hour != 0 or pd.Timestamp(value).minute != 0
    ).any()
    market_caps = pd.to_numeric(history["MarketCap"], errors="coerce")
    return SeriesPayload(
        ticker=ticker.upper(),
        dates=history["Date"].map(
            lambda value: format_display_datetime(value) if has_intraday_timestamps else format_display_date(value)
        ).tolist(),
        raw_dates=history["Date"].map(lambda value: pd.Timestamp(value).strftime("%Y-%m-%d %H:%M")).tolist(),
        normalized_returns=[None for _ in range(len(history))],
        color=color,
        market_caps=[round(float(value), 2) if pd.notna(value) else None for value in market_caps],
        market_cap_currency=history.attrs.get(MARKET_CAP_CURRENCY_ATTR, BASE_CURRENCY),
        market_cap_source=history.attrs.get("market_cap_source"),
        market_cap_cross_check=history.attrs.get("market_cap_cross_check"),
    )
