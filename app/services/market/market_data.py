"""
Market data retrieval services.

Code version: v0.32.2

- Fixed: Keep valid daily quotes through partial adjustment coverage and mixed-provider refreshes.
- Added: Carry the previous trading day's regular close with verified Longbridge quotes.
- Fixed: Ignore empty Longbridge session resets and retain the timed post-market fallback overnight.
- Added: Bounded US session quote recovery through the read-only Yahoo Chart transport.
- Fixed: Longbridge selects the session at receipt, validates timed quotes, and follows early closes.
- Fixed: Overnight Longbridge quotes must carry a timestamp in the active trading session.
- Fixed: Closed-session holdings retain the latest completed trading day's
  timestamped Longbridge post-market quote.
- Fixed: Inferred split normalization adjusts historical Volume onto the same current-share basis as OHLC prices.
- Added: Price-series selection retains OHLCV metadata for Canvas cost
  distribution calculations while preserving the selected close-price mode.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from datetime import date, datetime
from functools import lru_cache
from http.client import HTTPException
import logging
import math
import re
from time import monotonic, sleep
from pathlib import Path
from threading import Lock
from urllib.error import HTTPError

import pandas as pd
import yfinance as yf

from app.core.preferences.broker import (
    has_longbridge_market_data_source,
    load_broker_settings,
    uses_longbridge_cli_oauth,
)
from app.core.markets.calendar import nyse_session_at_local_minute
from app.core.markets.identity import (
    PRICE_QUOTE_CURRENCY_ATTR,
    infer_ticker_market,
    market_timezone_for_ticker,
    resolve_quote_unit,
)
from app.infrastructure.connectivity import has_remote_market_access, is_remote_market_access_disabled
from app.infrastructure.runtime_network import (
    add_yahoo_tls_configuration_hint,
    get_yfinance_session,
    sanitize_network_diagnostic,
)
from app.infrastructure.longbridge_cli import get_longbridge_cli_auth_status, run_longbridge_cli_json
from app.infrastructure.yfinance_diagnostics import capture_yfinance_diagnostics
from app.infrastructure.yahoo_chart import download_yahoo_chart_daily_history, download_yahoo_chart_history
from app.infrastructure.broker_market_data import (
    HONG_KONG_TIMEZONE,
    NEW_YORK_TIMEZONE,
    fetch_longbridge_compare_one_day_history,
    fetch_longbridge_daily_history,
    fetch_longbridge_one_minute_history,
    get_longbridge_quote_context,
    has_recent_one_minute_store,
    is_daily_store_fresh,
    normalize_one_minute_store_frame,
    normalize_longbridge_symbol,
    one_minute_lookback_start,
    refresh_longbridge_one_minute_store,
)
from app.infrastructure.storage import (
    ensure_market_store_dir,
    history_store_path_for,
    intraday_history_store_path_for,
    market_ticker_store_aliases,
    market_store_file_lock,
    normalize_ticker,
    read_market_frame,
    write_market_frame_atomic,
)
from app.services.market.daily_adjustments import fill_daily_fields, merge_daily_history, missing_daily_dates
from app.services.market.date_constraints import (
    latest_completed_nyse_trading_day,
    nyse_market_session_state,
)

DOWNLOAD_RETRY_ATTEMPTS = 3
DOWNLOAD_RETRY_DELAYS_SECONDS = (0.0, 0.35, 0.8)
YFINANCE_RATE_LIMIT_LOCK = Lock()
YFINANCE_RATE_LIMIT_BASE_COOLDOWN_SECONDS = 300.0
YFINANCE_RATE_LIMIT_MAX_COOLDOWN_SECONDS = 1_800.0
YFINANCE_REALTIME_MAX_INDIVIDUAL_RECOVERY_TICKERS = 1
LONGBRIDGE_REALTIME_TIMEOUT_SECONDS = 20
CHART_QUOTE_BATCH_LIMIT = 4
_chart_quote_lock = Lock()
_chart_quote_retry_at = 0.0
_chart_recovery_cursor = 0
_yfinance_rate_limit_until = 0.0
_yfinance_rate_limit_failures = 0
_yfinance_realtime_recovery_cursor = 0
INTRADAY_INTERVALS = {"1m"}
YFINANCE_INTRADAY_FALLBACK_DAYS = 30
YFINANCE_INTRADAY_FALLBACK_WINDOW_DAYS = 7
YFINANCE_INTRADAY_MINIMUM_FALLBACK_DAYS = 7
DAILY_HISTORY_PERIOD_FALLBACKS = ("max", "5y", "2y", "1y", "6mo", "3mo", "1mo", "5d", "1d")
COMMON_SPLIT_FACTORS = (2.0, 3.0, 4.0, 5.0, 8.0, 10.0, 20.0, 25.0, 40.0, 50.0)
SPLIT_FACTOR_CANDIDATES = tuple(
    sorted({*COMMON_SPLIT_FACTORS, *(1.0 / factor for factor in COMMON_SPLIT_FACTORS)})
)
SPLIT_MATCH_TOLERANCE = math.log(1.12)
SPLIT_MIN_EVENT_DISTANCE = math.log(1.5)
SPLIT_MIN_IMPROVEMENT = 0.08
DIVIDEND_ACTION_LOOKBACK_DAYS = 370
DAILY_ADJUSTMENT_CACHE_SECONDS = 15 * 60
DIVIDEND_ADJUSTMENT_SHIFT_TOLERANCE = 0.00001
COMPARE_OVERNIGHT_CANONICAL_SYMBOLS = {
    "SKHYV": "SKHY",
    "SKHYV.US": "SKHY",
}
COMPARE_OVERNIGHT_COMPANION_SYMBOLS = {
    "000660.KS": "SKHY",
}
LOGGER = logging.getLogger(__name__)
class YfinanceDownloadError(ValueError):
    """Raised when Yahoo market history is unavailable, including terminal fallback failures."""


def _is_yfinance_rate_limit_error(error: BaseException) -> bool:
    """Return whether an exception chain contains an explicit Yahoo rate-limit signal."""
    visited: set[int] = set()
    current: BaseException | None = error
    while current is not None and id(current) not in visited:
        visited.add(id(current))
        diagnostic = f"{type(current).__name__}: {current}".lower()
        if (
                type(current).__name__ == "YFRateLimitError"
                or "too many requests" in diagnostic
                or "rate limited" in diagnostic
                or "rate limit" in diagnostic
        ):
            return True
        current = current.__cause__ or current.__context__
    return False


def _activate_yfinance_rate_limit_cooldown() -> float:
    """Pause Yahoo requests with bounded exponential backoff after a rate limit."""
    global _yfinance_rate_limit_failures, _yfinance_rate_limit_until
    with YFINANCE_RATE_LIMIT_LOCK:
        now = monotonic()
        if now < _yfinance_rate_limit_until:
            return _yfinance_rate_limit_until - now
        _yfinance_rate_limit_failures += 1
        exponent = min(_yfinance_rate_limit_failures - 1, 16)
        cooldown_seconds = min(
            YFINANCE_RATE_LIMIT_BASE_COOLDOWN_SECONDS * (2 ** exponent),
            YFINANCE_RATE_LIMIT_MAX_COOLDOWN_SECONDS,
        )
        _yfinance_rate_limit_until = now + cooldown_seconds
        return cooldown_seconds


def _reset_yfinance_rate_limit_backoff() -> None:
    """Clear accumulated rate-limit backoff after a successful Yahoo response."""
    global _yfinance_rate_limit_failures, _yfinance_rate_limit_until
    with YFINANCE_RATE_LIMIT_LOCK:
        _yfinance_rate_limit_failures = 0
        _yfinance_rate_limit_until = 0.0


def _yfinance_rate_limit_cooldown_remaining_seconds() -> int:
    """Return the remaining global Yahoo cooldown rounded up to a whole second."""
    with YFINANCE_RATE_LIMIT_LOCK:
        return max(0, math.ceil(_yfinance_rate_limit_until - monotonic()))


def _is_yfinance_rate_limit_cooling_down() -> bool:
    return _yfinance_rate_limit_cooldown_remaining_seconds() > 0


def _select_yfinance_realtime_recovery_tickers(tickers: list[str]) -> list[str]:
    """Rotate a bounded set of individual recovery requests across tickers."""
    if len(tickers) <= YFINANCE_REALTIME_MAX_INDIVIDUAL_RECOVERY_TICKERS:
        return tickers
    global _yfinance_realtime_recovery_cursor
    with YFINANCE_RATE_LIMIT_LOCK:
        start_index = _yfinance_realtime_recovery_cursor % len(tickers)
        selected = [
            tickers[(start_index + offset) % len(tickers)]
            for offset in range(YFINANCE_REALTIME_MAX_INDIVIDUAL_RECOVERY_TICKERS)
        ]
        _yfinance_realtime_recovery_cursor = (
            start_index + YFINANCE_REALTIME_MAX_INDIVIDUAL_RECOVERY_TICKERS
        ) % len(tickers)
    return selected


def _sanitize_network_diagnostic(value: object) -> str:
    """Retain the established local name for the shared sanitizer."""
    return sanitize_network_diagnostic(value)


def _yfinance_failure_detail(
        *,
        stderr_value: str,
        stdout_value: str,
        log_value: str,
        exception: Exception | None = None,
) -> str:
    candidates = [
        log_value,
        stderr_value,
        stdout_value,
        f"{type(exception).__name__}: {exception}" if exception is not None else "",
    ]
    details: list[str] = []
    for candidate in candidates:
        sanitized = _sanitize_network_diagnostic(candidate)
        if sanitized and sanitized not in details:
            details.append(sanitized)
    detail = " | ".join(details) or "No diagnostic was emitted."
    return add_yahoo_tls_configuration_hint(detail)


@dataclass(frozen=True)
class OneMinuteRefreshResult:
    path: Path
    source: str
    fetched_days: int


def normalize_market_interval(interval: str | None) -> str:
    normalized_interval = str(interval or "1d").strip().lower()
    return normalized_interval or "1d"


def is_intraday_market_interval(interval: str | None) -> bool:
    return normalize_market_interval(interval) in INTRADAY_INTERVALS


def history_store_path_for_interval(ticker: str, interval: str = "1d") -> Path:
    normalized_ticker = normalize_ticker(ticker)
    normalized_interval = normalize_market_interval(interval)
    if is_intraday_market_interval(normalized_interval):
        return intraday_history_store_path_for(normalized_ticker, normalized_interval)
    return history_store_path_for(normalized_ticker)


def list_available_market_intervals(ticker: str) -> list[str]:
    normalized_ticker = normalize_ticker(ticker)
    supported_intervals = ["1d"]
    if has_recent_one_minute_store(normalized_ticker):
        supported_intervals.append("1m")
    return supported_intervals


def yfinance_lookup_symbol(ticker: str) -> str:
    normalized_ticker = normalize_ticker(ticker)
    if normalized_ticker.endswith(".SH"):
        symbol, _ = normalized_ticker.rsplit(".", 1)
        return f"{symbol}.SS"
    if normalized_ticker.endswith(".HK"):
        symbol, suffix = normalized_ticker.rsplit(".", 1)
        if symbol.isdigit():
            return f"{symbol.zfill(4)}.{suffix}"
    return normalized_ticker


def _download_daily_history_with_yfinance(
        ticker: str | list[str],
        *,
        start: str | datetime | None = None,
        end: str | datetime | None = None,
        period: str | None = None,
        interval: str = "1d",
        prepost: bool = False,
) -> pd.DataFrame:
    """
    Serialize yfinance downloads for cross-version thread safety and to keep
    the temporary diagnostic handler scoped to one request.

    yfinance may also emit noisy diagnostics directly to stderr when it cannot
    resolve symbols like `MSFT.US`. We silence that low-level output here and
    preserve a sanitized explanation for the caller's fallback decision.
    """
    if is_remote_market_access_disabled():
        raise YfinanceDownloadError("Remote market access is disabled for this process.")
    cooldown_remaining = _yfinance_rate_limit_cooldown_remaining_seconds()
    if cooldown_remaining:
        raise YfinanceDownloadError(
            "Yahoo requests are temporarily paused for "
            f"{cooldown_remaining} seconds after a rate limit response."
        )
    lookup_ticker: str | list[str]
    if isinstance(ticker, list):
        lookup_ticker = [yfinance_lookup_symbol(value) for value in ticker]
    else:
        lookup_ticker = yfinance_lookup_symbol(ticker)
    with capture_yfinance_diagnostics() as diagnostics:
        try:
            dataset = yf.download(
                tickers=lookup_ticker,
                start=start,
                end=end,
                period=period,
                interval=interval,
                actions=normalize_market_interval(interval) == "1d",
                auto_adjust=False,
                prepost=prepost,
                progress=False,
                multi_level_index=False,
                threads=False,
                timeout=12,
                session=get_yfinance_session(),
            )
        except Exception as exc:
            detail = _yfinance_failure_detail(
                stderr_value=diagnostics.stderr.getvalue(),
                stdout_value=diagnostics.stdout.getvalue(),
                log_value=diagnostics.logs.getvalue(),
                exception=exc,
            )
            error = YfinanceDownloadError(
                f"yfinance request for {lookup_ticker} failed: {detail}"
            )
            if _is_yfinance_rate_limit_error(error):
                cooldown_seconds = _activate_yfinance_rate_limit_cooldown()
                error = YfinanceDownloadError(
                    f"{error} Yahoo requests are paused for at least "
                    f"{math.ceil(cooldown_seconds)} seconds."
                )
            raise error from exc

        if dataset is None or dataset.empty:
            detail = _yfinance_failure_detail(
                stderr_value=diagnostics.stderr.getvalue(),
                stdout_value=diagnostics.stdout.getvalue(),
                log_value=diagnostics.logs.getvalue(),
            )
            error = YfinanceDownloadError(
                f"yfinance returned no data for {lookup_ticker}: {detail}"
            )
            if _is_yfinance_rate_limit_error(error):
                cooldown_seconds = _activate_yfinance_rate_limit_cooldown()
                error = YfinanceDownloadError(
                    f"{error} Yahoo requests are paused for at least "
                    f"{math.ceil(cooldown_seconds)} seconds."
                )
            raise error
        _reset_yfinance_rate_limit_backoff()
        return dataset


def _load_longbridge_market_settings():
    if is_remote_market_access_disabled():
        return None
    settings = load_broker_settings()
    if not has_longbridge_market_data_source(settings):
        return None
    return settings


def _load_compare_overnight_market_settings():
    if is_remote_market_access_disabled():
        return None
    settings = load_broker_settings()
    if has_longbridge_market_data_source(settings):
        return settings

    cli_settings = replace(
        settings,
        selected_broker="longbridge",
        longbridge_auth_mode="cli_oauth",
    )
    try:
        auth_status = get_longbridge_cli_auth_status(cli_settings)
    except Exception:  # noqa: BLE001
        return None
    token_status = str(((auth_status.get("token") or {}).get("status") or "")).strip().lower()
    return cli_settings if token_status == "valid" else None


def _download_one_minute_history_with_longbridge(
        ticker: str,
) -> pd.DataFrame:
    settings = _load_longbridge_market_settings()
    if settings is None:
        raise ValueError(
            f"Unable to fetch 1-minute market data for {ticker}. "
            "Configure Longbridge CLI OAuth or Longbridge legacy credentials in Settings > Broker Access first."
        )
    return fetch_longbridge_one_minute_history(ticker, settings, since=None)


def _download_one_minute_history_with_yfinance_window(
        ticker: str,
        *,
        start: pd.Timestamp,
        end: pd.Timestamp,
) -> pd.DataFrame:
    market = infer_ticker_market(ticker)
    history = _download_daily_history_with_yfinance(
        ticker,
        start=start.to_pydatetime(),
        end=(end + pd.Timedelta(minutes=1)).to_pydatetime(),
        interval="1m",
        prepost=(market != "US"),
    )
    if history.empty:
        return history
    normalized = normalize_history_frame(history, ticker, interval="1m")
    return normalized.loc[
        (normalized["Date"] >= start.tz_convert(NEW_YORK_TIMEZONE).tz_localize(None))
        & (normalized["Date"] <= end.tz_convert(NEW_YORK_TIMEZONE).tz_localize(None))
    ].copy()


def _download_one_minute_history_with_yahoo_chart_window(
        ticker: str,
        *,
        start: pd.Timestamp,
        end: pd.Timestamp,
) -> pd.DataFrame:
    market = infer_ticker_market(ticker)
    history = download_yahoo_chart_history(
        yfinance_lookup_symbol(ticker),
        start=start,
        end=end + pd.Timedelta(minutes=1),
        interval="1m",
        prepost=(market != "US"),
    )
    if history.empty:
        return history
    normalized = normalize_history_frame(history, ticker, interval="1m")
    return normalized.loc[
        (normalized["Date"] >= start.tz_convert(NEW_YORK_TIMEZONE).tz_localize(None))
        & (normalized["Date"] <= end.tz_convert(NEW_YORK_TIMEZONE).tz_localize(None))
    ].copy()


def _download_recent_one_minute_history_with_yfinance(
        ticker: str,
        *,
        days: int = YFINANCE_INTRADAY_FALLBACK_DAYS,
) -> pd.DataFrame:
    if is_remote_market_access_disabled():
        raise YfinanceDownloadError("Remote market access is disabled for this process.")
    window_days = max(1, YFINANCE_INTRADAY_FALLBACK_WINDOW_DAYS)
    now_utc = pd.Timestamp.now(tz="UTC").floor("min")
    start_utc = now_utc - pd.Timedelta(days=max(1, days)) + pd.Timedelta(minutes=1)
    cursor = start_utc
    frames: list[pd.DataFrame] = []

    while cursor < now_utc:
        window_end = min(cursor + pd.Timedelta(days=window_days), now_utc)
        try:
            frame = _download_one_minute_history_with_yfinance_window(
                ticker,
                start=cursor,
                end=window_end,
            )
        except Exception as exc:
            if _is_yfinance_rate_limit_error(exc):
                raise
            LOGGER.warning(
                "Unable to download 1-minute yfinance window for %s between %s and %s: %s",
                ticker,
                cursor,
                window_end,
                exc,
            )
            try:
                frame = _download_one_minute_history_with_yahoo_chart_window(
                    ticker,
                    start=cursor,
                    end=window_end,
                )
            except Exception as fallback_exc:
                LOGGER.warning(
                    "Unable to download direct Yahoo Chart 1-minute window for %s between %s and %s: %s",
                    ticker,
                    cursor,
                    window_end,
                    fallback_exc,
                )
                frame = pd.DataFrame()
        if not frame.empty:
            frames.append(frame)
        if window_end >= now_utc:
            break
        cursor = window_end - pd.Timedelta(minutes=1)

    if not frames:
        raise ValueError(f"No recent 1-minute market data returned for {ticker} via yfinance.")

    combined = pd.concat(frames, ignore_index=True)
    combined = combined.drop_duplicates(subset=["Date"], keep="last").sort_values("Date")
    if combined.empty:
        raise ValueError(f"No recent 1-minute market data returned for {ticker} via yfinance.")
    return combined.reset_index(drop=True)


def _download_one_minute_history_with_fallback(ticker: str) -> pd.DataFrame:
    """
    Download recent 1-minute history with yfinance as the default source.

    Longbridge is an optional final fallback. Most installations do not have a
    brokerage account, so ordinary market views must never probe Longbridge
    before the free provider has been exhausted.
    """
    normalized_ticker = normalize_ticker(ticker)
    yfinance_errors: list[tuple[int, Exception]] = []
    for days in (
        YFINANCE_INTRADAY_FALLBACK_DAYS,
        YFINANCE_INTRADAY_MINIMUM_FALLBACK_DAYS,
    ):
        try:
            return _download_recent_one_minute_history_with_yfinance(
                normalized_ticker,
                days=days,
            )
        except Exception as exc:
            yfinance_errors.append((days, exc))
            if _is_yfinance_rate_limit_error(exc):
                break

    longbridge_error: Exception | None = None
    if _supports_longbridge_history_fallback(normalized_ticker) and _load_longbridge_market_settings() is not None:
        for attempt in range(DOWNLOAD_RETRY_ATTEMPTS):
            delay = (
                DOWNLOAD_RETRY_DELAYS_SECONDS[attempt]
                if attempt < len(DOWNLOAD_RETRY_DELAYS_SECONDS)
                else DOWNLOAD_RETRY_DELAYS_SECONDS[-1]
            )
            if delay > 0:
                sleep(delay)
            try:
                return _download_one_minute_history_with_longbridge(normalized_ticker)
            except Exception as exc:
                longbridge_error = exc

    failure_details = [
        f"yfinance {days}-day request failed: {error}"
        for days, error in yfinance_errors
    ]
    if longbridge_error is not None:
        failure_details.append(f"optional Longbridge fallback failed: {longbridge_error}")
    detail = ". ".join(failure_details)
    raise ValueError(
        f"Unable to download 1-minute market data for {normalized_ticker}. {detail}."
    ) from (longbridge_error or yfinance_errors[-1][1])


def _supports_longbridge_history_fallback(ticker: str) -> bool:
    """Return whether Longbridge documents daily-history coverage for this market."""
    return infer_ticker_market(ticker) in {"US", "HK", "CN", "SG"}


def supports_compare_extended_hours(tickers: list[str], period: str) -> bool:
    normalized_tickers = [normalize_ticker(ticker) for ticker in tickers if str(ticker or "").strip()]
    return (
        bool(normalized_tickers)
        and str(period or "").strip().lower() == "1d"
        and any(infer_ticker_market(ticker) == "US" for ticker in normalized_tickers)
    )


def canonical_compare_overnight_ticker(ticker: str) -> str:
    normalized = normalize_ticker(ticker)
    return COMPARE_OVERNIGHT_CANONICAL_SYMBOLS.get(normalized, normalized)


def resolve_compare_overnight_tickers(tickers: list[str]) -> list[str]:
    """Return canonical chart symbols and add known US overnight companions."""
    requested = [normalize_ticker(ticker) for ticker in tickers if str(ticker or "").strip()]
    resolved: list[str] = []
    for ticker in requested:
        canonical = canonical_compare_overnight_ticker(ticker)
        if canonical not in resolved:
            resolved.append(canonical)
    for ticker in requested:
        companion = COMPARE_OVERNIGHT_COMPANION_SYMBOLS.get(ticker)
        if companion and companion not in resolved:
            resolved.append(companion)
    return resolved


def supports_compare_overnight(tickers: list[str], period: str) -> bool:
    requested_tickers = [
        normalize_ticker(ticker)
        for ticker in tickers
        if str(ticker or "").strip()
    ]
    return (
        bool(requested_tickers)
        and str(period or "").strip().lower() == "1d"
        and any(infer_ticker_market(ticker) == "US" for ticker in requested_tickers)
    )


def has_compare_overnight_market_data_source() -> bool:
    """Return whether a provider can add the true US overnight session."""
    return _load_compare_overnight_market_settings() is not None


def fetch_one_minute_history_for_trading_date(
        ticker: str,
        trading_date: object,
        *,
        include_dividends: bool = False,
        dividend_mode: str | None = None,
) -> pd.DataFrame:
    normalized_ticker = normalize_ticker(ticker)
    target_date = pd.to_datetime(trading_date, errors="coerce")
    if pd.isna(target_date):
        raise ValueError(f"Invalid trading date for {normalized_ticker}: {trading_date}.")

    market_timezone = market_timezone_for_ticker(normalized_ticker)
    local_start = pd.Timestamp(
        year=int(target_date.year),
        month=int(target_date.month),
        day=int(target_date.day),
        tz=market_timezone,
    )
    local_end = local_start + pd.Timedelta(days=1)
    utc_start = local_start.tz_convert("UTC")
    utc_end = local_end.tz_convert("UTC")
    try:
        history = _download_daily_history_with_yfinance(
            normalized_ticker,
            start=utc_start.to_pydatetime(),
            end=utc_end.to_pydatetime(),
            interval="1m",
            prepost=infer_ticker_market(normalized_ticker) != "US",
        )
        if history.empty:
            raise ValueError(
                f"No 1-minute market data returned for {normalized_ticker} on {target_date.date()} via yfinance."
            )
        normalized_dataset = normalize_history_frame(history, normalized_ticker, interval="1m")
        normalized_dataset.attrs["market_data_source"] = "yfinance_exact"
    except (ImportError, OSError, ValueError, KeyError, TypeError) as yfinance_error:
        LOGGER.warning(
            "Unable to fetch exact-day yfinance 1-minute data for %s on %s; trying Yahoo Chart: %s",
            normalized_ticker,
            target_date.date(),
            yfinance_error,
        )
        normalized_dataset = _download_one_minute_history_with_yahoo_chart_window(
            normalized_ticker,
            start=utc_start,
            end=utc_end,
        )
        if normalized_dataset.empty:
            raise ValueError(
                f"No 1-minute market data returned for {normalized_ticker} on {target_date.date()} via Yahoo Chart."
            ) from yfinance_error
        normalized_dataset.attrs["market_data_source"] = "yahoo_chart_exact"
    return select_price_series(
        normalized_dataset,
        include_dividends,
        dividend_mode=dividend_mode,
    )


def classify_hk_equity_session(timestamp: pd.Timestamp | datetime | str) -> str:
    """Classify a Hong Kong equity bar timestamp into intraday or off."""
    parsed_timestamp = pd.to_datetime(timestamp, errors="coerce")
    if pd.isna(parsed_timestamp):
        return "off"
    localized = parsed_timestamp
    if localized.tzinfo is None:
        localized = localized.tz_localize(HONG_KONG_TIMEZONE)
    else:
        localized = localized.tz_convert(HONG_KONG_TIMEZONE)
    weekday = int(localized.weekday())
    if weekday >= 5:
        return "off"
    total_minutes = (int(localized.hour) * 60) + int(localized.minute)
    morning_open = (9 * 60) + 30
    morning_close = 12 * 60
    afternoon_open = 13 * 60
    afternoon_close = 16 * 60
    if morning_open <= total_minutes < morning_close:
        return "intraday"
    if afternoon_open <= total_minutes < afternoon_close:
        return "intraday"
    return "off"


def classify_kr_equity_session(timestamp: pd.Timestamp | datetime | str) -> str:
    """Classify a South Korean equity bar timestamp into intraday or off."""
    parsed_timestamp = pd.to_datetime(timestamp, errors="coerce")
    if pd.isna(parsed_timestamp):
        return "off"
    localized = parsed_timestamp
    if localized.tzinfo is None:
        localized = localized.tz_localize("Asia/Seoul")
    else:
        localized = localized.tz_convert("Asia/Seoul")
    if int(localized.weekday()) >= 5:
        return "off"
    total_minutes = (int(localized.hour) * 60) + int(localized.minute)
    regular_open = 9 * 60
    regular_close = (15 * 60) + 30
    if regular_open <= total_minutes < regular_close:
        return "intraday"
    return "off"


def classify_us_equity_session(timestamp: pd.Timestamp | datetime | str) -> str:
    """Classify a US equity bar timestamp into overnight, pre, intraday, post, or off."""
    parsed_timestamp = pd.to_datetime(timestamp, errors="coerce")
    if pd.isna(parsed_timestamp):
        return "off"
    localized = parsed_timestamp
    if localized.tzinfo is not None:
        localized = localized.tz_convert(NEW_YORK_TIMEZONE)
    return nyse_session_at_local_minute(
        localized.date(), (localized.hour * 60) + localized.minute, include_overnight=True,
    )


def _yahoo_quote_from_frame(history: pd.DataFrame, ticker: str) -> dict[str, object]:
    """Normalize a single security identically for the batch and retry paths."""
    market = infer_ticker_market(ticker)
    if market == "US":
        # yfinance normally returns a timezone-aware DatetimeIndex. Avoid
        # assigning UTC to a naive bar or dropping an unadjusted extended quote.
        dates = pd.DatetimeIndex(history.get("Date", history.get("Datetime", history.index)))
        if dates.tz is None:
            raise ValueError("A US quote requires a timezone-aware observation.")
        closes = pd.Series(history["Close"].to_numpy(), index=dates)
        closes = closes.loc[dates.notna()].dropna().sort_index(kind="stable")
        if closes.empty:
            raise ValueError("No usable minute prices.")
        observed = closes.index[-1].tz_convert(NEW_YORK_TIMEZONE)
        price = float(closes.iloc[-1])
    else:
        normalized = normalize_history_frame(history, ticker, interval="1m")
        if normalized.empty:
            raise ValueError("No usable minute prices.")
        row = normalized.iloc[-1]
        observed = pd.Timestamp(row["Date"]).tz_localize(NEW_YORK_TIMEZONE)
        price = float(row["Close"])
    if pd.isna(observed) or not math.isfinite(price) or price <= 0:
        raise ValueError("Invalid minute quote.")
    if market == "HK":
        observed = observed.tz_convert(HONG_KONG_TIMEZONE)
        session = classify_hk_equity_session(observed)
    else:
        session = classify_us_equity_session(observed)
    trading_date = _us_equity_trading_date(observed) if market == "US" else observed.date()
    return {
        "ticker": ticker,
        "price": price,
        "timestamp": observed.strftime("%Y-%m-%d %H:%M"),
        "observed_at": observed.isoformat(),
        "session": session,
        "session_date": trading_date.isoformat(),
        "market": market,
        "source": "yfinance",
    }


def fetch_yfinance_realtime_quote(ticker: str) -> dict[str, object]:
    """
    Fetch the latest yfinance 1-minute quote including pre-market and post-market bars.

    The result is intentionally not written to the local market store because
    the investment overview uses it as a live mark-to-market point, not as an
    official daily close.
    """
    normalized_ticker = normalize_ticker(ticker)
    history = _download_daily_history_with_yfinance(
        normalized_ticker,
        period="1d",
        interval="1m",
        prepost=True,
    )
    if history is None or history.empty:
        raise ValueError(f"No realtime 1-minute quote returned for {normalized_ticker} via yfinance.")

    return _yahoo_quote_from_frame(history, normalized_ticker)


def _us_equity_trading_date(value: object) -> date:
    parsed = pd.Timestamp(value)
    if parsed.tzinfo is None:
        localized = parsed.tz_localize(NEW_YORK_TIMEZONE)
    else:
        localized = parsed.tz_convert(NEW_YORK_TIMEZONE)
    if (int(localized.hour) * 60) + int(localized.minute) >= 20 * 60:
        localized += pd.Timedelta(days=1)
    return localized.date()


def _history_contains_us_compare_trading_date(
        history: pd.DataFrame,
        trading_date: object | None,
) -> bool:
    if trading_date is None:
        return not history.empty
    parsed_target = pd.to_datetime(trading_date, errors="coerce")
    if pd.isna(parsed_target) or history.empty or "Date" not in history.columns:
        return False
    target_date = parsed_target.date()
    return bool(history["Date"].map(_us_equity_trading_date).eq(target_date).any())


def _fetch_yfinance_compare_one_day_extended_history(
        ticker: str,
        *,
        trading_date: object | None = None,
) -> pd.DataFrame:
    normalized_ticker = canonical_compare_overnight_ticker(ticker)
    window = {"period": "5d"}
    if trading_date is not None:
        target = pd.Timestamp(trading_date).date()
        window = {
            "start": pd.Timestamp(f"{target} 04:00", tz=NEW_YORK_TIMEZONE).to_pydatetime(),
            "end": pd.Timestamp(f"{target} 20:00", tz=NEW_YORK_TIMEZONE).to_pydatetime(),
        }
    last_error: Exception | None = None
    for provider_ticker in market_ticker_store_aliases(normalized_ticker):
        try:
            history = _download_daily_history_with_yfinance(
                provider_ticker,
                interval="1m",
                prepost=True,
                **window,
            )
            if history is None or history.empty:
                raise ValueError(
                    f"No extended-hours 1-minute data returned for {provider_ticker} via yfinance."
                )
            if isinstance(history.index, pd.DatetimeIndex) and history.index.tz is None:
                history = history.tz_localize(NEW_YORK_TIMEZONE)
            normalized = normalize_history_frame(history, normalized_ticker, interval="1m")
            result = select_price_series(
                normalized,
                include_dividends=False,
                dividend_mode="price",
            )
            if not _history_contains_us_compare_trading_date(result, trading_date):
                raise ValueError(
                    f"Extended-hours data for {provider_ticker} does not include {trading_date}."
                )
            result.attrs["market_data_source"] = "yfinance_extended"
            result.attrs["provider_ticker"] = provider_ticker
            return result
        except (ImportError, OSError, ValueError, KeyError, TypeError) as exc:
            last_error = exc
            LOGGER.info(
                "Unable to load yfinance extended-hours bars for %s via alias %s: %s",
                normalized_ticker,
                provider_ticker,
                exc,
            )
    raise ValueError(
        f"No extended-hours 1-minute data returned for {normalized_ticker} via yfinance aliases."
    ) from last_error


def _prepare_compare_market_rows(
        history: pd.DataFrame,
        *,
        day: pd.Timestamp | None,
        include_overnight: bool,
        now: pd.Timestamp,
        longbridge: bool,
) -> pd.DataFrame:
    """Resolve duplicate provider minutes before joining the two sources."""
    result = select_price_series(history, include_dividends=False, dividend_mode="price")
    dates = pd.to_datetime(result["Date"], errors="coerce")
    if isinstance(dates.dtype, pd.DatetimeTZDtype):
        dates = dates.dt.tz_convert(NEW_YORK_TIMEZONE).dt.tz_localize(None)
    result["Date"] = dates.dt.floor("min")
    if "IntervalMinutes" in history:
        result["IntervalMinutes"] = history["IntervalMinutes"]
    mask = dates.le(now)
    if day is not None:
        mask &= dates.ge(day - pd.Timedelta(hours=4)) & dates.lt(day + pd.Timedelta(hours=20))
    if not include_overnight:
        mask &= dates.dt.hour.between(4, 19)
    for column in ("Open", "High", "Low", "Close"):
        prices = pd.to_numeric(result[column], errors="coerce")
        mask &= prices.gt(0) & prices.lt(math.inf)
    if "Volume" in result:
        volume = pd.to_numeric(result["Volume"], errors="coerce")
        result["Volume"] = volume.where(volume.ge(0) & volume.lt(math.inf))
        result["_trade"] = result["Volume"].gt(0)
        if longbridge:
            # Longbridge may fill empty minutes with the previous trade.
            mask &= result["_trade"]
        result = result.loc[mask].sort_values("_trade", kind="stable").drop(columns="_trade")
    else:
        result = result.loc[mask]
    return result.drop_duplicates(subset=["Date"], keep="last").sort_values("Date").reset_index(drop=True)


def _fetch_compare_us_session(
        ticker: str,
        *,
        trading_date: object | None,
        include_overnight: bool,
) -> pd.DataFrame:
    """Merge chart-only observations in New York time, without updating stores."""
    ticker = canonical_compare_overnight_ticker(ticker)
    day = pd.Timestamp(pd.Timestamp(trading_date).date()) if trading_date is not None else None
    now = pd.Timestamp.now(tz=NEW_YORK_TIMEZONE).tz_convert(NEW_YORK_TIMEZONE).tz_localize(None)
    settings = _load_compare_overnight_market_settings()
    primary = pd.DataFrame()
    if settings is not None:
        try:
            history = fetch_longbridge_compare_one_day_history(ticker, settings, trading_date=trading_date)
            primary = _prepare_compare_market_rows(
                history, day=day, include_overnight=include_overnight, now=now, longbridge=True,
            )
        except Exception:  # noqa: BLE001
            LOGGER.warning("Unable to load Longbridge comparison bars for %s.", ticker)

    # Yahoo covers the extended session only. Do not query it for an
    # overnight-only axis or overlap a five-minute bar with its constituents.
    covered = pd.DatetimeIndex(primary.get("Date", []))
    if "IntervalMinutes" in primary:
        coarse = pd.DatetimeIndex(primary.loc[primary["IntervalMinutes"].eq(5), "Date"])
        for offset in range(1, 5):
            covered = covered.union(coarse + pd.Timedelta(minutes=offset))
    need_yahoo = day is None
    if day is not None:
        schedule = nyse_market_session_state(day.tz_localize(NEW_YORK_TIMEZONE) + pd.Timedelta(hours=12))
        close = pd.Timestamp(f"{day.date()} {schedule['postmarket_close']}")
        expected = pd.date_range(
            day + pd.Timedelta(hours=4),
            min(now.floor("min"), close - pd.Timedelta(minutes=1)),
            freq="min",
        )
        need_yahoo = schedule["is_trading_day"] and not expected.difference(covered).empty

    if need_yahoo:
        try:
            yahoo = _fetch_yfinance_compare_one_day_extended_history(ticker, trading_date=trading_date)
            yahoo = _prepare_compare_market_rows(
                yahoo, day=day, include_overnight=False, now=now, longbridge=False,
            )
            if primary.empty:
                if yahoo.empty:
                    raise ValueError(f"No eligible comparison data for {ticker} on {trading_date}.")
                yahoo.attrs["market_data_source"] = "yfinance_extended"
                return yahoo
            yahoo = yahoo.loc[~yahoo["Date"].isin(covered)].copy()
            if not yahoo.empty:
                primary["QuoteSource"] = "longbridge"
                yahoo["QuoteSource"] = "yfinance"
                primary = pd.concat([primary, yahoo], ignore_index=True).sort_values("Date", ignore_index=True)
        except (ImportError, OSError, ValueError, KeyError, TypeError):
            if primary.empty:
                raise
            LOGGER.info("Yahoo comparison gaps remain for %s.", ticker)

    if primary.empty:
        raise ValueError(f"No eligible comparison data for {ticker} on {trading_date}.")
    primary.attrs["market_data_source"] = (
        "mixed" if "QuoteSource" in primary
        else "longbridge_overnight" if include_overnight else "longbridge_extended"
    )
    primary.attrs["provider_ticker"] = ticker
    return primary


def fetch_compare_one_day_extended_history(
        ticker: str,
        *,
        trading_date: object | None = None,
) -> pd.DataFrame:
    return _fetch_compare_us_session(ticker, trading_date=trading_date, include_overnight=False)


def fetch_compare_one_day_overnight_history(
        ticker: str,
        *,
        trading_date: object | None = None,
) -> pd.DataFrame:
    return _fetch_compare_us_session(ticker, trading_date=trading_date, include_overnight=True)


def _longbridge_realtime_quote_field(row: object, *names: str) -> object | None:
    for name in names:
        if isinstance(row, dict):
            value = row.get(name)
        else:
            value = getattr(row, name, None)
        if value is not None:
            return value
    return None


def _longbridge_positive_price(value: object) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        price = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return price if math.isfinite(price) and price > 0 else None


def _longbridge_realtime_quote_value(row: object, session: str) -> tuple[float, object, float | None] | None:
    if session == "pre":
        candidate = _longbridge_realtime_quote_field(row, "pre_market", "pre_market_quote")
    elif session == "post":
        candidate = _longbridge_realtime_quote_field(row, "post_market", "post_market_quote")
    elif session == "overnight":
        candidate = _longbridge_realtime_quote_field(row, "overnight", "overnight_quote")
    else:
        candidate = row
    if candidate is None:
        return None
    if session in {"overnight", "post"}:
        # Longbridge can stamp the previous close at the session open before
        # the first trade. Older SDK responses may omit cumulative volume.
        volume = _longbridge_realtime_quote_field(candidate, "volume")
        if volume is not None:
            try:
                quantity = float(volume)
            except (ValueError, TypeError, OverflowError):
                return None
            if not math.isfinite(quantity) or quantity <= 0:
                return None
    price = _longbridge_positive_price(_longbridge_realtime_quote_field(candidate, "last", "last_done"))
    if price is None:
        return None
    # Overnight and pre-market belong to the next trading day. The outer
    # reference still belongs to the prior regular session. Post-market
    # keeps the regular day's change, not just the move since its close.
    reference = candidate if session in {"overnight", "pre"} else row
    previous_close = _longbridge_positive_price(_longbridge_realtime_quote_field(reference, "prev_close"))
    return price, _longbridge_realtime_quote_field(candidate, "timestamp", "time"), previous_close


_LONG_BRIDGE_QUOTE_TIMESTAMP = re.compile(
    r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})"
)


def _parse_longbridge_timed_quote(value: object) -> pd.Timestamp | None:
    """Read an RFC 3339 timestamp from the CLI or an aware datetime from the SDK."""
    if isinstance(value, str):
        if not _LONG_BRIDGE_QUOTE_TIMESTAMP.fullmatch(value):
            return None
    elif not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() is None:
        return None
    timestamp = pd.to_datetime(value, errors="coerce", utc=True)
    return None if pd.isna(timestamp) else timestamp


_trade_recovery_lock = Lock()
_trade_recovery_cursor = 0


def _recover_longbridge_regular_trades(settings, symbols: list[str]) -> list[dict[str, object]]:
    """Bound CLI lookups when the batch has prices but no regular-session timestamps."""
    global _trade_recovery_cursor
    if not symbols:
        return []
    with _trade_recovery_lock:
        start = _trade_recovery_cursor % len(symbols)
        selected = (symbols[start:] + symbols[:start])[:CHART_QUOTE_BATCH_LIMIT]
        reserved_next = (start + len(selected)) % len(symbols)
        _trade_recovery_cursor = reserved_next

    rows = []
    deadline = monotonic() + 6
    for offset, symbol in enumerate(selected):
        remaining = int(deadline - monotonic())
        if remaining < 1:
            # A slow first request must not starve all later symbols on every poll.
            with _trade_recovery_lock:
                if _trade_recovery_cursor == reserved_next:
                    _trade_recovery_cursor = (start + offset) % len(symbols)
            break
        try:
            trades = run_longbridge_cli_json(
                settings, ["trades", symbol, "--count", "1", "--format", "json"],
                timeout_seconds=remaining,
            )
            if not isinstance(trades, list) or not trades or not isinstance(trades[0], dict):
                continue
            trade = trades[0]
            volume = float(trade.get("volume", 0))
            if not math.isfinite(volume) or volume <= 0:
                continue
            rows.append({
                "symbol": symbol,
                "last": trade.get("price"),
                "timestamp": trade.get("time") or trade.get("timestamp"),
            })
        except Exception as exc:  # A symbol without trade access still gets Yahoo recovery.
            LOGGER.debug("Timestamped trade unavailable (%s)", type(exc).__name__)
    return rows


def fetch_longbridge_realtime_quotes(tickers: list[str]) -> list[dict[str, object]]:
    """Fetch active US quotes or the latest completed session's post-market mark."""
    normalized_tickers = list(dict.fromkeys(
        normalize_ticker(ticker) for ticker in tickers if str(ticker or "").strip()
    ))
    if not normalized_tickers or is_remote_market_access_disabled():
        return []

    settings = load_broker_settings()
    if not has_longbridge_market_data_source(settings):
        return []

    us_tickers = [ticker for ticker in normalized_tickers if infer_ticker_market(ticker) == "US"]
    if not us_tickers:
        return []
    requested_state = nyse_market_session_state(include_overnight=True)
    requested_session = str(requested_state.get("session") or "off")
    if requested_session not in {"off", "overnight", "pre", "intraday", "post"}:
        return []

    symbols_by_ticker = {ticker: normalize_longbridge_symbol(ticker) for ticker in us_tickers}
    try:
        if uses_longbridge_cli_oauth(settings):
            payload = run_longbridge_cli_json(
                settings,
                ["quote", *symbols_by_ticker.values(), "--format", "json"],
                timeout_seconds=LONGBRIDGE_REALTIME_TIMEOUT_SECONDS,
                enable_overnight=True,
            )
        else:
            payload = get_longbridge_quote_context(settings).quote(list(symbols_by_ticker.values()))
    except Exception as exc:  # noqa: BLE001
        LOGGER.info("Longbridge realtime quote request unavailable (%s).", type(exc).__name__)
        return []
    if not isinstance(payload, (list, tuple)):
        return []

    if requested_session == "intraday" and uses_longbridge_cli_oauth(settings):
        untimed = {}
        for item in payload:
            symbol = str(_longbridge_realtime_quote_field(item, "symbol") or "").upper()
            if symbol in symbols_by_ticker.values() and not _longbridge_realtime_quote_field(item, "timestamp", "time"):
                untimed[symbol] = _longbridge_realtime_quote_field(item, "prev_close")
        if untimed:
            trades = _recover_longbridge_regular_trades(settings, list(untimed))
            for trade in trades:
                trade["prev_close"] = untimed[trade["symbol"]]
            payload = [*payload, *trades]

    received_at = pd.Timestamp.now(tz="UTC")
    session_state = nyse_market_session_state(received_at, include_overnight=True)
    session = str(session_state.get("session") or "off")
    session_date = str(session_state.get("session_date") or "").strip()
    if session not in {"off", "overnight", "pre", "intraday", "post"}:
        return []
    if session == "off":
        closed_reference = pd.to_datetime(session_state.get("as_of"), errors="coerce", utc=True)
        if pd.isna(closed_reference):
            return []
        received_at = min(received_at, closed_reference)
        session_date = latest_completed_nyse_trading_day(closed_reference).strftime("%Y-%m-%d")
        session = "post"

    candidates = [(session, session_date)]
    if session == "overnight":
        # Keep the original time and trading day so the snapshot labels this
        # last_available and can still look for a newer provider observation.
        candidates.append(("post", latest_completed_nyse_trading_day(received_at).date().isoformat()))
    ticker_by_symbol = {symbol.upper(): ticker for ticker, symbol in symbols_by_ticker.items()}
    results: list[dict[str, object]] = []
    for row in payload:
        ticker = ticker_by_symbol.get(
            str(_longbridge_realtime_quote_field(row, "symbol") or "").strip().upper()
        )
        if not ticker:
            continue
        for candidate_session, trading_day in candidates:
            value = _longbridge_realtime_quote_value(row, candidate_session)
            if value is None:
                continue
            price, raw_timestamp, previous_close = value
            timestamp = _parse_longbridge_timed_quote(raw_timestamp)
            if timestamp is None or timestamp > received_at:
                continue
            local_timestamp = timestamp.tz_convert(NEW_YORK_TIMEZONE)
            if classify_us_equity_session(local_timestamp) != candidate_session:
                continue
            if _us_equity_trading_date(local_timestamp).isoformat() != trading_day:
                continue
            results.append({
                "ticker": ticker,
                "price": price,
                **({"previous_close": previous_close} if previous_close is not None else {}),
                "timestamp": local_timestamp.strftime("%Y-%m-%d %H:%M"),
                "observed_at": local_timestamp.isoformat(),
                "session": candidate_session,
                "session_date": trading_day,
                "market": "US",
                "source": "longbridge",
            })
            break
    return results


def fetch_yfinance_realtime_quotes(tickers: list[str]) -> list[dict[str, object]]:
    """
    Fetch realtime quotes in batches, then recover one missing ticker per poll.

    yfinance can return a partial or differently shaped batch on some platforms.
    A rotating, bounded recovery prevents one malformed Windows batch from
    appearing as many unrelated quote failures without turning a browser poll
    into per-ticker request fan-out. An explicit Yahoo rate limit skips recovery
    and starts bounded backoff so polling cannot amplify the limit.
    """
    if not tickers:
        return []
    normalized_list = list(dict.fromkeys(
        normalize_ticker(t) for t in tickers if str(t or "").strip()
    ))
    if not normalized_list:
        return []
    if _is_yfinance_rate_limit_cooling_down():
        return []
    results: list[dict[str, object]] = []
    batch_error: Exception | None = None
    # With threads disabled, yf.download reports errors only after visiting
    # every symbol. Read the leading position once so a rate limit can stop
    # a large poll before the client walks the rest of the portfolio.
    batch = normalized_list
    if len(normalized_list) > CHART_QUOTE_BATCH_LIMIT:
        batch = normalized_list[1:]
        try:
            results.append(fetch_yfinance_realtime_quote(normalized_list[0]))
        except Exception as exc:  # noqa: BLE001
            if _is_yfinance_rate_limit_error(exc):
                _activate_yfinance_rate_limit_cooldown()
                return []
            batch_error = exc
    try:
        history = _download_daily_history_with_yfinance(
            batch,
            period="1d",
            interval="1m",
            prepost=True,
        )
        is_multi = history is not None and isinstance(history.columns, pd.MultiIndex)
        batch_tickers = batch if is_multi or len(batch) == 1 else []
        for normalized_ticker in batch_tickers:
            lookup_ticker = yfinance_lookup_symbol(normalized_ticker)
            try:
                if is_multi:
                    # yfinance multi-ticker result usually has MultiIndex columns:
                    # level 0 = field (Close, etc), level 1 = ticker
                    try:
                        tdf = history.xs(lookup_ticker, level=1, axis=1)
                    except (KeyError, AttributeError):
                        try:
                            tdf = history.xs(normalized_ticker, level=1, axis=1)
                        except (KeyError, AttributeError):
                            try:
                                tdf = history[lookup_ticker]
                            except (KeyError, TypeError):
                                try:
                                    tdf = history[normalized_ticker]
                                except (KeyError, TypeError):
                                    continue
                else:
                    tdf = history
                if tdf.empty:
                    continue
                results.append(_yahoo_quote_from_frame(tdf, normalized_ticker))
            except Exception:  # noqa: BLE001
                continue
    except Exception as exc:  # noqa: BLE001
        if _is_yfinance_rate_limit_error(exc):
            _activate_yfinance_rate_limit_cooldown()
            LOGGER.debug("Yahoo rate-limited batched realtime quotes; recovery is cooling down.")
            return results
        batch_error = exc

    resolved_tickers = {str(item.get("ticker") or "") for item in results}
    recovery_failures: list[tuple[str, Exception]] = []
    unresolved_tickers = [
        ticker for ticker in normalized_list if ticker not in resolved_tickers
    ]
    for normalized_ticker in _select_yfinance_realtime_recovery_tickers(unresolved_tickers):
        try:
            results.append(fetch_yfinance_realtime_quote(normalized_ticker))
        except Exception as exc:  # noqa: BLE001
            if _is_yfinance_rate_limit_error(exc):
                _activate_yfinance_rate_limit_cooldown()
                LOGGER.debug(
                    "Yahoo rate-limited realtime quote recovery at %s; remaining requests are cooling down.",
                    normalized_ticker,
                )
                break
            recovery_failures.append((normalized_ticker, exc))
    if recovery_failures:
        failure_detail = "; ".join(
            f"{ticker}: {_sanitize_network_diagnostic(error)}"
            for ticker, error in recovery_failures
        )
        if batch_error is not None:
            failure_detail = (
                f"batch: {_sanitize_network_diagnostic(batch_error)}; {failure_detail}"
            )
        LOGGER.warning(
            "Unable to download yfinance realtime quotes for %d/%d tickers after batch recovery: %s",
            len(recovery_failures),
            len(normalized_list),
            failure_detail,
        )
    return results


def _read_chart_quote(ticker: str, now: pd.Timestamp) -> dict[str, object] | None:
    """Read the latest timestamped US trade without updating any price store."""
    global _chart_quote_retry_at
    try:
        local = now.tz_convert(NEW_YORK_TIMEZONE)
        session = classify_us_equity_session(local)
        start_day = latest_completed_nyse_trading_day(now).date() if session in {"overnight", "off"} else local.date()
        history = download_yahoo_chart_history(
            yfinance_lookup_symbol(ticker),
            start=pd.Timestamp(start_day, tz=NEW_YORK_TIMEZONE) + pd.Timedelta(hours=4),
            end=now,
            interval="1m",
            prepost=True,
        )
        if history.empty or not isinstance(history.index, pd.DatetimeIndex) or history.index.tz is None:
            return None
        # A live bar can update between sending the request and receiving its response.
        received_at = pd.Timestamp.now(tz="UTC")
        timestamp = history.index[-1]
        price = float(history["Close"].iloc[-1])
        if pd.isna(timestamp) or timestamp > received_at or not math.isfinite(price) or price <= 0:
            return None
        local_time = timestamp.tz_convert(NEW_YORK_TIMEZONE)
        return {
            "ticker": ticker,
            "price": price,
            "timestamp": local_time.strftime("%Y-%m-%d %H:%M"),
            "session": classify_us_equity_session(local_time),
            "session_date": _us_equity_trading_date(local_time).isoformat(),
            "observed_at": local_time.isoformat(),
            "market": "US",
            "source": "yahoo_chart",
        }
    except HTTPError as exc:
        # HTTPError retains the status and Retry-After header after its body is closed.
        exc.close()
        if exc.code == 429:
            retry_after = str((exc.headers or {}).get("Retry-After", ""))
            delay = float(retry_after) if retry_after.isdecimal() else 0.0
            with _chart_quote_lock:
                _chart_quote_retry_at = max(
                    _chart_quote_retry_at, monotonic() + max(YFINANCE_RATE_LIMIT_BASE_COOLDOWN_SECONDS, delay)
                )
    except (HTTPException, OSError, ValueError, TypeError, KeyError, IndexError, OverflowError) as exc:
        LOGGER.debug("Yahoo Chart quote unavailable: %s", _sanitize_network_diagnostic(exc))
    return None


def fetch_yahoo_chart_realtime_quotes(tickers: list[str]) -> list[dict[str, object]]:
    """Recover unresolved US prices, including the last completed Friday or holiday mark."""
    global _chart_recovery_cursor
    if is_remote_market_access_disabled():
        return []
    symbols = list(dict.fromkeys(t for t in tickers if infer_ticker_market(t) == "US"))
    if not symbols:
        return []
    with _chart_quote_lock:
        if monotonic() < _chart_quote_retry_at:
            return []
        if len(symbols) > CHART_QUOTE_BATCH_LIMIT:
            start = _chart_recovery_cursor % len(symbols)
            _chart_recovery_cursor = (start + CHART_QUOTE_BATCH_LIMIT) % len(symbols)
            symbols = (symbols[start:] + symbols[:start])[:CHART_QUOTE_BATCH_LIMIT]
    now = pd.Timestamp.now(tz="UTC")
    with ThreadPoolExecutor(max_workers=CHART_QUOTE_BATCH_LIMIT) as pool:
        rows = list(pool.map(lambda ticker: _read_chart_quote(ticker, now), symbols))
    return [quote for quote in rows if quote is not None]


def _upsert_one_minute_store(ticker: str, dataset: pd.DataFrame) -> Path:
    normalized_ticker = normalize_ticker(ticker)
    ensure_market_store_dir()
    path = intraday_history_store_path_for(normalized_ticker, "1m")
    normalized_dataset = normalize_one_minute_store_frame(dataset, normalized_ticker)
    if normalized_dataset.empty:
        raise ValueError(f"No 1-minute market data returned for {normalized_ticker}.")

    with market_store_file_lock(path):
        if path.exists():
            try:
                existing_df = normalize_one_minute_store_frame(read_market_frame(path), normalized_ticker)
            except (ImportError, OSError, ValueError, KeyError, RuntimeError) as exc:
                raise ValueError("Refusing to replace an unreadable 1-minute cache.") from exc
            if not existing_df.empty:
                normalized_dataset = pd.concat([existing_df, normalized_dataset], ignore_index=True)
                normalized_dataset = normalized_dataset.drop_duplicates(subset=["Date"], keep="last").sort_values("Date")

        cut_off = one_minute_lookback_start().tz_convert("America/New_York").tz_localize(None)
        normalized_dataset = normalized_dataset.loc[normalized_dataset["Date"] >= cut_off].copy()
        if normalized_dataset.empty:
            raise ValueError("No 1-minute observations within the retention period.")
        write_market_frame_atomic(path, normalized_dataset, index=False)
    return path


def _insert_missing_minutes(path: Path, dataset: pd.DataFrame, sessions: dict[date, int]) -> int:
    """Accept only provider bars for missing regular minutes in the requested window."""
    from app.infrastructure.market_history_coverage import US_REGULAR_OPEN_MINUTE

    if dataset.empty:
        return 0
    timestamps = dataset["Date"]
    offset = timestamps.dt.hour * 60 + timestamps.dt.minute - US_REGULAR_OPEN_MINUTE
    close = pd.to_numeric(dataset["Close"], errors="coerce")
    cutoff = one_minute_lookback_start().tz_convert(NEW_YORK_TIMEZONE).tz_localize(None)
    valid = (
        (timestamps >= cutoff)
        & (offset >= 0)
        & (offset < timestamps.dt.date.map(sessions))
        & (timestamps == timestamps.dt.floor("min"))
        & (close > 0)
        & (close < math.inf)
    )
    patch = dataset.loc[valid].drop_duplicates("Date")
    if patch.empty:
        return 0
    with market_store_file_lock(path):
        existing = read_market_frame(path)
        patch = patch.loc[~patch["Date"].isin(existing["Date"].dt.floor("min"))]
        if not patch.empty:
            combined = pd.concat([existing, patch], ignore_index=True).sort_values("Date")
            combined.attrs.update(existing.attrs)
            write_market_frame_atomic(path, combined, index=False)
    return len(patch)


def _repair_one_minute_history(ticker: str, path: Path, *, longbridge_settings=None) -> None:
    """Try at most one small Yahoo window and one optional Longbridge window."""
    from app.infrastructure.broker_market_data import (
        fetch_longbridge_minute_window, read_market_store_date_bounds,
    )
    from app.infrastructure.market_history_coverage import US_REGULAR_OPEN_MINUTE, reserve_repair

    if is_remote_market_access_disabled() or not path.exists():
        return
    bounds = read_market_store_date_bounds(path)
    if bounds is None:
        return
    gaps = bounds.gaps
    days = reserve_repair(path, gaps, interval="1m")
    if not days:
        return
    sessions = {gap.trading_day: gap.expected_bars for gap in gaps if gap.trading_day in days}
    missing = sum(gap.expected_bars - gap.observed_bars for gap in gaps if gap.trading_day in days)
    first, last = days[0], days[-1]
    session_open = pd.Timedelta(minutes=US_REGULAR_OPEN_MINUTE)
    start = pd.Timestamp(first, tz=NEW_YORK_TIMEZONE) + session_open
    end = pd.Timestamp(last, tz=NEW_YORK_TIMEZONE) + session_open + pd.Timedelta(minutes=sessions[last] - 1)
    yahoo_cutoff = latest_completed_nyse_trading_day() - pd.Timedelta(days=29)
    if longbridge_settings is None and first >= yahoo_cutoff.date():
        try:
            bars = _download_one_minute_history_with_yahoo_chart_window(ticker, start=start, end=end)
            missing -= _insert_missing_minutes(path, bars, sessions)
        except Exception as exc:
            LOGGER.info("Yahoo minute repair unavailable (%s).", type(exc).__name__)
    if missing > 0:
        try:
            settings = longbridge_settings or _load_longbridge_market_settings()
            if settings is not None:
                bars = fetch_longbridge_minute_window(ticker, settings, first, last)
                missing -= _insert_missing_minutes(path, bars, sessions)
        except Exception as exc:
            LOGGER.info("Longbridge minute repair unavailable (%s).", type(exc).__name__)
    if missing > 0:
        LOGGER.info("%d unobserved regular minutes remain between %s and %s.", missing, first, last)


def _download_daily_history_with_longbridge(
        ticker: str,
        *,
        start: str | None = None,
) -> pd.DataFrame:
    settings = _load_longbridge_market_settings()
    if settings is None:
        raise ValueError(
            f"Unable to fetch 1-day market data for {ticker}. "
            "Configure Longbridge App Key, App Secret, and Access Token in Settings > Broker Access first."
        )
    since = pd.to_datetime(start, errors="coerce") if start else None
    if since is not None and pd.isna(since):
        since = None
    since_dt = since.to_pydatetime() if since is not None else None
    return fetch_longbridge_daily_history(ticker, settings, since=since_dt)


def _daily_history_period_candidates(
        *,
        start: str | None = None,
        period: str | None = None,
) -> list[str | None]:
    if start is not None:
        return [None]
    if period is None or period == "max":
        return list(DAILY_HISTORY_PERIOD_FALLBACKS)
    return [period]


def _download_daily_history_with_fallback(
        ticker: str,
        *,
        start: str | None = None,
        period: str | None = None,
) -> pd.DataFrame:
    candidate_periods = _daily_history_period_candidates(start=start, period=period)
    lookup_ticker = yfinance_lookup_symbol(ticker)
    yahoo_chart_errors: list[tuple[str | None, Exception]] = []
    chart_periods = candidate_periods
    if infer_ticker_market(ticker) == "UK" and not is_remote_market_access_disabled():
        # London has multiple quote currencies and units. Yahoo Chart returns
        # the unit alongside the observations, including the case-sensitive GBp.
        first_period, *chart_periods = candidate_periods
        try:
            return download_yahoo_chart_daily_history(
                lookup_ticker, start=start, period=first_period,
            )
        except (ImportError, OSError, ValueError, KeyError, TypeError) as exc:
            yahoo_chart_errors.append((first_period, exc))

    yfinance_errors: list[tuple[str | None, Exception]] = []
    for candidate_period in candidate_periods:
        try:
            dataset = _download_daily_history_with_yfinance(
                ticker,
                start=start,
                period=candidate_period,
                interval="1d",
            )
            return dataset
        except Exception as exc:
            yfinance_errors.append((candidate_period, exc))
            if _is_yfinance_rate_limit_error(exc):
                break

    if is_remote_market_access_disabled():
        raise YfinanceDownloadError("Remote market access is disabled for this process.")

    for candidate_period in chart_periods:
        try:
            return download_yahoo_chart_daily_history(
                lookup_ticker,
                start=start,
                period=candidate_period,
            )
        except Exception as exc:
            yahoo_chart_errors.append((candidate_period, exc))

    last_yfinance_error = yfinance_errors[-1][1]
    last_yahoo_chart_error = yahoo_chart_errors[-1][1]
    yahoo_failure_detail = (
        f"yfinance failed after {len(yfinance_errors)} request(s): {last_yfinance_error}. "
        f"Direct Yahoo Chart fallback failed after {len(yahoo_chart_errors)} request(s): "
        f"{last_yahoo_chart_error}"
    )

    supports_longbridge_fallback = _supports_longbridge_history_fallback(ticker)
    settings = _load_longbridge_market_settings() if supports_longbridge_fallback else None
    if settings is None:
        longbridge_availability = (
            "Longbridge does not provide market data for this market."
            if not supports_longbridge_fallback
            else "Optional Longbridge fallback is not configured."
        )
        raise YfinanceDownloadError(
            f"Unable to fetch 1-day market data for {ticker} from Yahoo. "
            f"{yahoo_failure_detail}. {longbridge_availability}"
        ) from last_yahoo_chart_error

    try:
        return _download_daily_history_with_longbridge(ticker, start=start)
    except Exception as exc:
        raise YfinanceDownloadError(
            f"Unable to fetch 1-day market data for {ticker}. {yahoo_failure_detail}. "
            f"Optional Longbridge fallback also failed: {exc}"
        ) from exc


def drop_duplicate_columns(frame: pd.DataFrame) -> pd.DataFrame:
    if not frame.columns.has_duplicates:
        return frame
    return frame.loc[:, ~frame.columns.duplicated()].copy()


def _infer_split_factor(previous_close: float, current_prices: list[float]) -> float | None:
    valid_prices = [float(value) for value in current_prices if pd.notna(value) and float(value) > 0]
    if not math.isfinite(previous_close) or previous_close <= 0 or not valid_prices:
        return None

    observed_ratios = [previous_close / value for value in valid_prices if value > 0]
    if not observed_ratios:
        return None

    observed_ratio = math.exp(sum(math.log(ratio) for ratio in observed_ratios) / len(observed_ratios))
    raw_distance = abs(math.log(observed_ratio))
    if raw_distance < SPLIT_MIN_EVENT_DISTANCE:
        return None

    best_factor = 1.0
    best_distance = math.inf
    for candidate in SPLIT_FACTOR_CANDIDATES:
        distance = abs(math.log(observed_ratio / candidate))
        if distance < best_distance:
            best_distance = distance
            best_factor = candidate

    materially_different = abs(math.log(best_factor)) >= SPLIT_MIN_EVENT_DISTANCE
    confidently_matched = best_distance <= SPLIT_MATCH_TOLERANCE
    meaningfully_improved = best_distance + SPLIT_MIN_IMPROVEMENT < raw_distance
    if not materially_different or not confidently_matched or not meaningfully_improved:
        return None
    return best_factor


def _apply_inferred_split_adjustments(dataset: pd.DataFrame) -> pd.DataFrame:
    """
    Standardize raw broker bars onto a split-adjusted share basis when the
    source does not provide an adjusted close column.
    """
    if dataset.empty or "Adj Close" in dataset.columns or "Close" not in dataset.columns or len(dataset) < 2:
        return dataset

    event_factors = [1.0] * len(dataset)
    for index in range(1, len(dataset)):
        previous_close = dataset.iloc[index - 1].get("Close")
        current_open = dataset.iloc[index].get("Open")
        current_close = dataset.iloc[index].get("Close")
        factor = _infer_split_factor(float(previous_close), [current_open, current_close])
        if factor is not None:
            event_factors[index] = factor

    if all(abs(factor - 1.0) < 1e-9 for factor in event_factors):
        return dataset

    adjusted = dataset.copy()
    suffix_products = pd.Series(event_factors, dtype="float64").iloc[::-1].cumprod().iloc[::-1].tolist()
    divisors = pd.Series([*suffix_products[1:], 1.0], index=adjusted.index, dtype="float64")
    for column in ("Open", "High", "Low", "Close"):
        if column in adjusted.columns:
            adjusted[column] = pd.to_numeric(adjusted[column], errors="coerce") / divisors
    if "Volume" in adjusted.columns:
        adjusted["Volume"] = pd.to_numeric(adjusted["Volume"], errors="coerce") * divisors
    return adjusted


def normalize_history_frame(history: pd.DataFrame, ticker: str, interval: str = "1d") -> pd.DataFrame:
    interval = normalize_market_interval(interval)
    if history.empty:
        raise ValueError(f"No market data returned for {ticker}.")
    if isinstance(history.columns, pd.MultiIndex):
        history.columns = history.columns.get_level_values(0)

    history = history.reset_index()
    history = drop_duplicate_columns(history)
    if "Date" not in history.columns and "Datetime" in history.columns:
        history = history.rename(columns={"Datetime": "Date"})

    required_columns = ["Date", "Close"]
    ohlcv_columns = [
        "Open",
        "High",
        "Low",
        "Adj Close",
        "Volume",
        "Turnover",
        "Dividends",
        "Stock Splits",
    ]
    missing_required = [column for column in required_columns if column not in history.columns]
    if missing_required:
        raise ValueError(f"Missing required columns for {ticker}: {', '.join(missing_required)}.")

    all_to_keep = required_columns + [col for col in ohlcv_columns if col in history.columns]
    dataset = drop_duplicate_columns(history[all_to_keep].copy())
    if is_intraday_market_interval(interval):
        dates = pd.to_datetime(dataset["Date"], utc=True)
        dataset["Date"] = dates.dt.tz_convert(NEW_YORK_TIMEZONE).dt.tz_localize(None)
    else:
        dataset["Date"] = pd.to_datetime(dataset["Date"], utc=True).dt.tz_convert(None)
    for col in (ohlcv_columns + ["Close"]):
        if col in dataset.columns:
            dataset[col] = pd.to_numeric(dataset[col], errors="coerce")

    subset_for_drop = ["Date", "Close"]
    if is_intraday_market_interval(interval):
        if "Adj Close" in dataset.columns:
            subset_for_drop.append("Adj Close")
        for column in ("Dividends", "Stock Splits"):
            if column in dataset:
                dataset[column] = dataset[column].fillna(0.0)
    elif "Adj Close" in dataset:
        # Optional provider fields cannot invalidate a trading session. Keep
        # missing actions distinct from reported zeros through the store merge.
        adjusted = dataset["Adj Close"]
        dataset["Adj Close"] = adjusted.where(adjusted.gt(0) & adjusted.lt(math.inf))
    dataset = dataset.dropna(subset=subset_for_drop).sort_values("Date").reset_index(drop=True)
    return _apply_inferred_split_adjustments(dataset)


def _daily_history_has_incomplete_dividend_actions(dataset: pd.DataFrame) -> bool:
    if "Dividends" not in dataset.columns:
        return True
    required_columns = {"Date", "Close", "Adj Close"}
    if dataset.empty or not required_columns.issubset(dataset.columns):
        return False

    prepared = dataset[["Date", "Close", "Adj Close", "Dividends"]].copy()
    prepared["Date"] = pd.to_datetime(prepared["Date"], errors="coerce")
    prepared["Close"] = pd.to_numeric(prepared["Close"], errors="coerce")
    prepared["Adj Close"] = pd.to_numeric(prepared["Adj Close"], errors="coerce")
    prepared["Dividends"] = pd.to_numeric(prepared["Dividends"], errors="coerce").fillna(0.0)
    prepared = prepared.dropna(subset=["Date", "Close", "Adj Close"]).sort_values("Date")
    prepared = prepared[(prepared["Close"] > 0) & (prepared["Adj Close"] > 0)]
    if len(prepared) < 2:
        return False

    cutoff = pd.Timestamp(prepared["Date"].max()) - pd.Timedelta(days=DIVIDEND_ACTION_LOOKBACK_DAYS)
    trailing = prepared[prepared["Date"] >= cutoff].copy()
    if len(trailing) < 2:
        return False

    adjustment_ratio = trailing["Adj Close"] / trailing["Close"]
    material_adjustment = adjustment_ratio.pct_change().abs() > DIVIDEND_ADJUSTMENT_SHIFT_TOLERANCE
    missing_cash_action = trailing["Dividends"] <= 0
    return bool((material_adjustment & missing_cash_action).any())


def _build_cash_dividend_close_series(dataset: pd.DataFrame) -> pd.Series:
    close = pd.to_numeric(dataset["Close"], errors="coerce").astype("float64")
    if "Dividends" not in dataset.columns:
        return close
    dividends = pd.to_numeric(dataset["Dividends"], errors="coerce").fillna(0.0).astype("float64")
    cumulative_cash = dividends.copy()
    if not cumulative_cash.empty:
        cumulative_cash.iloc[0] = 0.0
    cumulative_cash = cumulative_cash.cumsum()
    return close + cumulative_cash


def _build_reinvested_dividend_close_series(dataset: pd.DataFrame) -> pd.Series:
    close = pd.to_numeric(dataset["Close"], errors="coerce").astype("float64")
    if "Dividends" not in dataset.columns or not (pd.to_numeric(dataset["Dividends"], errors="coerce").fillna(0.0) > 0).any():
        if "Adj Close" in dataset.columns:
            adjusted = pd.to_numeric(dataset["Adj Close"], errors="coerce").astype("float64")
            if (adjusted.gt(0) & adjusted.lt(math.inf)).all():
                return adjusted
        # Never splice a partial adjusted series to raw prices on a different basis.
        return close

    dividends = pd.to_numeric(dataset["Dividends"], errors="coerce").fillna(0.0).astype("float64")
    shares = 1.0
    values: list[float] = []
    for index, close_price in enumerate(close.tolist()):
        dividend_per_share = float(dividends.iloc[index])
        if index > 0 and dividend_per_share > 0 and close_price > 0:
            shares += (shares * dividend_per_share) / close_price
        values.append(shares * close_price)
    return pd.Series(values, index=dataset.index, dtype="float64")


def select_price_series(
        dataset: pd.DataFrame,
        include_dividends: bool,
        dividend_mode: str | None = None,
) -> pd.DataFrame:
    normalized_dividend_mode = str(dividend_mode or ("reinvest" if include_dividends else "cash")).strip().lower()
    price_column = "Close"
    cols = [
        "Date",
        "Open",
        "High",
        "Low",
        price_column,
        "Volume",
        "Turnover",
        "Synthetic",
        "Dividends",
        "Stock Splits",
    ]
    available_cols = [c for c in cols if c in dataset.columns]
    result = dataset[available_cols].copy()
    if normalized_dividend_mode == "reinvest":
        result["Close"] = _build_reinvested_dividend_close_series(dataset)
    elif normalized_dividend_mode == "cash":
        result["Close"] = _build_cash_dividend_close_series(dataset)
    return result


def download_full_history(ticker: str, interval: str = "1d") -> pd.DataFrame:
    normalized_ticker = normalize_ticker(ticker)
    normalized_interval = normalize_market_interval(interval)
    if is_intraday_market_interval(normalized_interval):
        return _download_one_minute_history_with_fallback(normalized_ticker)
    return _download_daily_history_with_fallback(
        normalized_ticker,
        period="max",
    )


def load_local_one_minute_history(ticker: str) -> pd.DataFrame:
    """Read and normalize an existing one-minute cache without writing it."""
    normalized_ticker = normalize_ticker(ticker)
    path = next(
        (
            candidate_path
            for candidate in market_ticker_store_aliases(normalized_ticker)
            if (
                candidate_path := history_store_path_for_interval(candidate, "1m")
            ).exists()
            and candidate_path.stat().st_size > 0
        ),
        history_store_path_for_interval(normalized_ticker, "1m"),
    )
    if not path.exists() or path.stat().st_size == 0:
        raise ValueError(
            f"Local 1-minute market data for {normalized_ticker} is unavailable."
        )
    with market_store_file_lock(path):
        dataset = read_market_frame(path)
    normalized_dataset = normalize_one_minute_store_frame(
        dataset,
        normalized_ticker,
    )
    if normalized_dataset.empty:
        raise ValueError(
            f"Local 1-minute market data for {normalized_ticker} is empty."
        )
    return select_price_series(
        normalized_dataset,
        include_dividends=False,
        dividend_mode="price",
    )


def _daily_quote_observations_match(cached: pd.DataFrame, provider: pd.DataFrame) -> bool:
    observations = cached[["Date", "Close"]].merge(
        provider[["Date", "Close"]], on="Date", suffixes=("_cached", "_provider"),
    )
    positive = observations.loc[observations["Close_provider"] > 0]
    ratios = positive["Close_cached"] / positive["Close_provider"]
    return bool(ratios.between(0.99, 1.01).any())


@lru_cache(maxsize=128)
def _london_quote_reference(
        ticker: str, latest_day: pd.Timestamp, _cache_hour: int,
) -> pd.DataFrame | None:
    """Read quote metadata and overlapping daily bars without touching stored history."""
    try:
        return download_yahoo_chart_history(
            yfinance_lookup_symbol(ticker),
            start=latest_day - pd.Timedelta(days=10),
            end=latest_day + pd.Timedelta(days=1),
            interval="1d",
        ).reset_index()
    except (HTTPException, ImportError, OSError, ValueError, KeyError, TypeError) as exc:
        LOGGER.info("Unable to verify the cached London quote unit for %s: %s", ticker, exc)
        return None


@lru_cache(maxsize=128)
def _daily_adjustment_reference(
        ticker: str, first: pd.Timestamp, last: pd.Timestamp, _cache_window: int,
) -> pd.DataFrame | None:
    """Bound repeat checks for partial daily history, including provider outages."""
    try:
        return download_yahoo_chart_history(
            yfinance_lookup_symbol(ticker),
            start=first - pd.Timedelta(days=1),
            end=last + pd.Timedelta(days=2),
            interval="1d",
        ).reset_index()
    except (HTTPException, ImportError, OSError, ValueError, KeyError, TypeError) as exc:
        LOGGER.info("Daily adjustments unavailable for %s (%s).", ticker, type(exc).__name__)
        return None


def _supplement_daily_history(ticker: str, history: pd.DataFrame) -> pd.DataFrame:
    """Check field coverage independently of the latest cached trading date."""
    if is_remote_market_access_disabled() or history.empty:
        return history
    missing = missing_daily_dates(history) if "Adj Close" in history else history["Date"]
    if infer_ticker_market(ticker) == "UK" and resolve_quote_unit(
        ticker, provider_currency=history.attrs.get(PRICE_QUOTE_CURRENCY_ATTR),
    ).currency is None:
        latest_day = pd.Timestamp(history["Date"].max()).normalize()
        reference = _london_quote_reference(ticker, latest_day, int(monotonic() // 3600))
        if reference is None or not _daily_quote_observations_match(history, reference):
            return history
        quote_currency = reference.attrs.get(PRICE_QUOTE_CURRENCY_ATTR)
        if not quote_currency:
            return history
        history = history.copy()
        history.attrs[PRICE_QUOTE_CURRENCY_ATTR] = quote_currency
        if not missing.empty and missing.min() >= latest_day - pd.Timedelta(days=10):
            return fill_daily_fields(ticker, history, reference)
    if missing.empty:
        return history
    last = missing.max()
    first = max(missing.min(), last - pd.Timedelta(days=DIVIDEND_ACTION_LOOKBACK_DAYS))
    cache_window = int(monotonic() // DAILY_ADJUSTMENT_CACHE_SECONDS)
    reference = _daily_adjustment_reference(ticker, first, last, cache_window)
    if reference is None:
        return history
    return fill_daily_fields(ticker, history, reference)


def fetch_history(
        ticker: str,
        include_dividends: bool,
        interval: str = "1d",
        dividend_mode: str | None = None,
) -> pd.DataFrame:
    normalized_ticker = normalize_ticker(ticker)
    normalized_interval = normalize_market_interval(interval)
    ensure_market_store_dir()
    path = next(
        (
            candidate_path
            for candidate in market_ticker_store_aliases(normalized_ticker)
            if (candidate_path := history_store_path_for_interval(candidate, normalized_interval)).exists()
            and candidate_path.stat().st_size > 0
        ),
        history_store_path_for_interval(normalized_ticker, normalized_interval),
    )
    intraday = is_intraday_market_interval(normalized_interval)
    cached = path.exists()
    if cached:
        with market_store_file_lock(path):
            dataset = read_market_frame(path)
            if intraday:
                normalized_intraday = normalize_one_minute_store_frame(dataset, normalized_ticker)
                if not normalized_intraday.equals(dataset):
                    write_market_frame_atomic(path, normalized_intraday, index=False)
                dataset = normalized_intraday
            else:
                dataset = normalize_history_frame(dataset, normalized_ticker, interval=normalized_interval)
        # Preserve the existing full repair for missing action columns or
        # adjustment steps. Partial provider rows need only a bounded lookup.
        if (
            not intraday and "Adj Close" in dataset and missing_daily_dates(dataset).empty
            and ("Stock Splits" not in dataset or _daily_history_has_incomplete_dividend_actions(dataset))
        ):
            try:
                refresh_history_store(normalized_ticker, force_full=True)
                with market_store_file_lock(path):
                    refreshed_dataset = read_market_frame(path)
                    dataset = normalize_history_frame(
                        refreshed_dataset,
                        normalized_ticker,
                        interval=normalized_interval,
                    )
            except Exception as exc:
                LOGGER.warning("Unable to refresh corporate actions for %s at %s: %s", normalized_ticker, path, exc)
    else:
        history = download_full_history(normalized_ticker, interval=normalized_interval)
        dataset = normalize_history_frame(history, normalized_ticker, interval=normalized_interval)
        with market_store_file_lock(path):
            write_market_frame_atomic(path, dataset, index=False)

    if not intraday:
        dataset = _supplement_daily_history(normalized_ticker, dataset)
    result = select_price_series(dataset, include_dividends, dividend_mode=dividend_mode)
    if intraday:
        result.attrs["stock_split_actions_authoritative"] = not cached
    else:
        result.attrs["stock_split_actions_authoritative"] = bool(
            "Stock Splits" in dataset and dataset["Stock Splits"].notna().all()
        )
        if "Stock Splits" not in result:
            result["Stock Splits"] = 0.0
    return result


def refresh_history_store(ticker: str, *, force_full: bool = False) -> Path:
    from app.infrastructure.market_history_coverage import reserve_repair, us_session_gaps

    normalized_ticker = normalize_ticker(ticker)
    ensure_market_store_dir()

    path = history_store_path_for(normalized_ticker)

    start_date = None
    existing_df = None
    repair_days = ()
    repair_only = False
    with market_store_file_lock(path):
        if path.exists() and not force_full:
            try:
                existing_df = normalize_history_frame(read_market_frame(path), normalized_ticker)
                if not existing_df.empty:
                    max_date = pd.to_datetime(existing_df["Date"].max())
                    overlap = max_date - pd.Timedelta(days=1)
                    gaps_in_fields = missing_daily_dates(existing_df)
                    gaps_in_fields = gaps_in_fields[
                        gaps_in_fields >= max_date - pd.Timedelta(days=DIVIDEND_ACTION_LOOKBACK_DAYS)
                    ]
                    if not gaps_in_fields.empty:
                        overlap = min(overlap, gaps_in_fields.min())
                    last_completed = latest_completed_nyse_trading_day().date()
                    gaps = us_session_gaps(
                        normalized_ticker, existing_df["Date"], interval="1d",
                        last_completed=last_completed,
                    )
                    repair_days = reserve_repair(
                        path, tuple(gap for gap in gaps if gap.trading_day < max_date.date()),
                        interval="1d",
                    )
                    if repair_days:
                        overlap = min(overlap, pd.Timestamp(repair_days[0]))
                    if repair_days or not gaps_in_fields.empty:
                        repair_only = max_date.date() >= last_completed
                    start_date = overlap.strftime("%Y-%m-%d")
            except (ImportError, OSError, ValueError, KeyError, TypeError, RuntimeError) as exc:
                raise ValueError("Refusing to replace an unreadable daily cache.") from exc

    if start_date:
        # Incremental download logic
        try:
            new_history = _download_daily_history_with_fallback(
                normalized_ticker,
                start=start_date,
            )
            if not new_history.empty:
                new_df = normalize_history_frame(new_history, normalized_ticker)
                if existing_df is not None:
                    with market_store_file_lock(path):
                        latest_existing = (
                            normalize_history_frame(read_market_frame(path), normalized_ticker)
                            if path.exists() else existing_df
                        )

                        existing_normalized = latest_existing.reset_index(drop=True)
                        existing_quote_currency = resolve_quote_unit(
                            normalized_ticker,
                            provider_currency=existing_normalized.attrs.get(PRICE_QUOTE_CURRENCY_ATTR),
                        ).currency
                        new_quote_currency = new_df.attrs.get(PRICE_QUOTE_CURRENCY_ATTR)
                        if (
                            new_quote_currency
                            and existing_quote_currency
                            and existing_quote_currency != new_quote_currency
                        ):
                            raise ValueError("The cached price quote unit must be refreshed.")
                        if (
                            new_quote_currency
                            and existing_quote_currency is None
                            and infer_ticker_market(normalized_ticker) == "UK"
                            and not _daily_quote_observations_match(existing_normalized, new_df)
                        ):
                            return path
                        quote_currency_added = (
                            bool(new_quote_currency)
                            and PRICE_QUOTE_CURRENCY_ATTR not in existing_normalized.attrs
                        )
                        existing_max_date = pd.to_datetime(existing_normalized["Date"].max(), errors="coerce")
                        new_max_date = pd.to_datetime(new_df["Date"].max(), errors="coerce")
                        if repair_days:
                            # Recheck against concurrent writes and keep all cached observations
                            # in the wider window. Do not infer a bar from a day with no trades.
                            requested = new_df["Date"].dt.date.isin(repair_days)
                            missing = ~new_df["Date"].dt.date.isin(existing_normalized["Date"].dt.date)
                            valid = (new_df["Close"] > 0) & (new_df["Close"] < math.inf)
                            newer = new_df["Date"].dt.normalize() > existing_max_date.normalize()
                            incomplete = new_df["Date"].isin(missing_daily_dates(existing_normalized))
                            new_df = new_df.loc[valid & ((requested & missing) | newer | incomplete)]
                            if new_df.empty:
                                return path
                        combined = merge_daily_history(
                            normalized_ticker, existing_normalized, new_df,
                            replace_overlap=not repair_days and gaps_in_fields.empty and new_max_date > existing_max_date,
                        )
                        if new_quote_currency or PRICE_QUOTE_CURRENCY_ATTR in existing_normalized.attrs:
                            combined.attrs[PRICE_QUOTE_CURRENCY_ATTR] = new_quote_currency or existing_quote_currency
                        if quote_currency_added or not combined.reset_index(drop=True).equals(existing_normalized):
                            write_market_frame_atomic(path, combined, index=False)
                    return path
        except Exception as exc:
            if repair_only:
                LOGGER.info("Daily gap repair unavailable (%s).", type(exc).__name__)
                return path
            # Fallback to full download if incremental fails
            LOGGER.warning("Incremental daily history refresh failed for %s; falling back to full download: %s", normalized_ticker, exc)
        if repair_only:
            # A failed optional repair must not escalate to an all-history request.
            return path

    # Fallback / Initial download
    history = download_full_history(normalized_ticker)
    normalized_dataset = normalize_history_frame(history, normalized_ticker)
    with market_store_file_lock(path):
        if path.exists():
            # A shorter or quote-only fallback must not erase richer observations.
            current = normalize_history_frame(read_market_frame(path), normalized_ticker)
            valid = normalized_dataset["Close"].gt(0) & normalized_dataset["Close"].lt(math.inf)
            normalized_dataset = merge_daily_history(
                normalized_ticker, current, normalized_dataset.loc[valid], replace_overlap=force_full,
            )
            if normalized_dataset.equals(current) and normalized_dataset.attrs == current.attrs:
                return path
        write_market_frame_atomic(path, normalized_dataset, index=False)
    return path


def refresh_one_minute_store(ticker: str) -> OneMinuteRefreshResult:
    from app.infrastructure.market_history_coverage import defer_repair

    normalized_ticker = normalize_ticker(ticker)
    if is_remote_market_access_disabled():
        raise YfinanceDownloadError(
            "Remote market access is disabled for this process; using the existing local 1-minute store."
        )
    yfinance_errors: list[tuple[int, Exception]] = []
    # An existing store only needs an incremental recent window. Requesting
    # the full 30-day range on every stale-cache check creates five separate
    # Yahoo requests before the 7-day fallback, which makes rate limiting much
    # more likely during ordinary page refreshes.
    refresh_days = (
        (YFINANCE_INTRADAY_MINIMUM_FALLBACK_DAYS,)
        if has_recent_one_minute_store(normalized_ticker)
        else (
            YFINANCE_INTRADAY_FALLBACK_DAYS,
            YFINANCE_INTRADAY_MINIMUM_FALLBACK_DAYS,
        )
    )
    for days in refresh_days:
        try:
            dataset = _download_recent_one_minute_history_with_yfinance(
                normalized_ticker,
                days=days,
            )
            path = _upsert_one_minute_store(normalized_ticker, dataset)
            _repair_one_minute_history(normalized_ticker, path)
            return OneMinuteRefreshResult(
                path=path,
                source=f"yfinance_{days}d",
                fetched_days=days,
            )
        except Exception as exc:
            yfinance_errors.append((days, exc))
            if _is_yfinance_rate_limit_error(exc):
                break

    longbridge_error: Exception | None = None
    if _supports_longbridge_history_fallback(normalized_ticker):
        try:
            return refresh_one_minute_store_with_longbridge(normalized_ticker)
        except Exception as exc:
            longbridge_error = exc

    cache_path = intraday_history_store_path_for(normalized_ticker, "1m")
    if cache_path.exists():
        defer_repair(cache_path)
    detail = ". ".join([
        *(
            f"yfinance {days}-day request failed: {error}"
            for days, error in yfinance_errors
        ),
        *(
            [f"optional Longbridge fallback failed: {longbridge_error}"]
            if longbridge_error is not None
            else []
        ),
    ])
    raise ValueError(
        f"Unable to refresh 1-minute market data for {normalized_ticker}. {detail}."
    ) from (longbridge_error or yfinance_errors[-1][1])


def refresh_one_minute_store_with_longbridge(ticker: str) -> OneMinuteRefreshResult:
    """Refresh one-minute history directly from the configured Longbridge source."""
    normalized_ticker = normalize_ticker(ticker)
    if is_remote_market_access_disabled():
        raise ValueError(
            "Remote market access is disabled for this process; "
            "using the existing local 1-minute store."
        )
    if not _supports_longbridge_history_fallback(normalized_ticker):
        raise ValueError(
            f"Longbridge one-minute history is not supported for {normalized_ticker}."
        )
    settings = _load_longbridge_market_settings()
    if settings is None:
        raise ValueError("Longbridge market data is not configured.")
    refresh_longbridge_one_minute_store(normalized_ticker, settings)
    path = intraday_history_store_path_for(normalized_ticker, "1m")
    _repair_one_minute_history(normalized_ticker, path, longbridge_settings=settings)
    return OneMinuteRefreshResult(
        path=path,
        source="longbridge_fallback",
        fetched_days=180,
    )


def refresh_recent_one_minute_store_with_yfinance(
        ticker: str,
        *,
        days: int = YFINANCE_INTRADAY_FALLBACK_DAYS,
) -> OneMinuteRefreshResult:
    normalized_ticker = normalize_ticker(ticker)
    safe_days = max(YFINANCE_INTRADAY_MINIMUM_FALLBACK_DAYS, int(days))
    fallback_dataset = _download_recent_one_minute_history_with_yfinance(
        normalized_ticker,
        days=safe_days,
    )
    fallback_path = _upsert_one_minute_store(normalized_ticker, fallback_dataset)
    return OneMinuteRefreshResult(
        path=fallback_path,
        source=f"yfinance_{safe_days}d",
        fetched_days=safe_days,
    )


def ensure_fresh_history_store(ticker: str) -> bool:
    """
    Ensures the local daily cache includes the latest completed trading day.

    Returns True when a refresh was performed, otherwise False.
    """
    normalized_ticker = normalize_ticker(ticker)
    ensure_market_store_dir()
    if is_daily_store_fresh(normalized_ticker):
        return False
    if not has_remote_market_access():
        # Yahoo availability is provider-specific. A valid Longbridge source
        # is sufficient for the daily-history fallback on covered markets.
        if (
            not _supports_longbridge_history_fallback(normalized_ticker)
            or _load_longbridge_market_settings() is None
        ):
            return False
    refresh_history_store(normalized_ticker)
    return True
