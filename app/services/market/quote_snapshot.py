"""Select US observations at their exchange time and share them across pages.

Code version: v1.1.0
"""

from __future__ import annotations

from concurrent.futures import Future
from datetime import timedelta
import logging
import math
from threading import Lock
import time
from typing import Callable

import pandas as pd

from app.core.markets.calendar import (
    latest_completed_nyse_trading_day,
    nyse_market_session_state,
    nyse_session_at_local_minute,
)
from app.core.markets.identity import infer_ticker_market

MAX_LIVE_AGE_SECONDS = 180
FOREGROUND_REUSE_SECONDS = 2
NEW_YORK = "America/New_York"
LOGGER = logging.getLogger(__name__)
Quote = dict[str, object]
Provider = Callable[[list[str]], list[Quote]]


def quote_scope(now: pd.Timestamp) -> tuple[str, str, str]:
    state = nyse_market_session_state(now, include_overnight=True)
    return state["session"], state["session_date"], state["exchange_overnight_phase"]


def classify_observation(
    row: Quote,
    now: pd.Timestamp,
    scope: tuple[str, str, str],
) -> Quote | None:
    """Validate the observed time again after retries, across boundaries and on cache hits."""
    try:
        price = float(row["price"])
    except (KeyError, TypeError, ValueError, OverflowError):
        return None
    if not math.isfinite(price) or price <= 0:
        return None
    if infer_ticker_market(str(row["ticker"])) != "US":
        return dict(row)

    raw = row.get("observed_at")
    try:
        observed = pd.Timestamp(raw) if raw else None
        if observed is None or pd.isna(observed) or observed.tzinfo is None or observed > now:
            return None
        local = observed.tz_convert(NEW_YORK)
        age = (now - observed).total_seconds()
    except (ValueError, TypeError, OverflowError):
        return None

    minute = local.hour * 60 + local.minute
    session = nyse_session_at_local_minute(local.date(), minute, include_overnight=True)
    trading_day = local.date() + timedelta(days=int(minute >= 20 * 60))
    if session == "off" or row.get("session") != session or row.get("session_date") != trading_day.isoformat():
        return None

    current, day, phase = scope
    if current == "off" or (current == "overnight" and session in {"intraday", "post"}):
        if session not in {"post", "intraday"} or trading_day != latest_completed_nyse_trading_day(now).date():
            return None
        status = "market_closed" if current == "off" else "last_available"
    elif session != current or trading_day.isoformat() != day:
        return None
    elif age > MAX_LIVE_AGE_SECONDS or (phase == "exchange_session" and 1200 <= minute < 1260):
        status = "delayed"
    else:
        status = "live"

    return {
        **row,
        "market": "US",
        "price": price,
        "timestamp": local.strftime("%Y-%m-%d %H:%M"),
        "observed_at": local.isoformat(),
        "age_seconds": math.ceil(age),
        "status": status,
    }


def _rank(row: Quote) -> tuple[int, str, bool]:
    # Observation timestamps have already been converted to a single exchange timezone.
    return (
        int(row.get("status") != "last_available"),
        str(row.get("observed_at") or ""),
        row.get("source") == "longbridge",
    )


class QuoteSnapshots:
    """Coalesce concurrent requests and cache only verified rows for a short polling interval."""

    def __init__(self, providers: tuple[Provider, ...], ttl: float):
        self.providers = providers
        self.ttl = ttl
        self.lock = Lock()
        self.cache: dict[str, tuple[float, tuple[str, str, str], pd.Timestamp, Quote]] = {}
        self.inflight: dict[tuple, Future] = {}

    def load(self, symbols: list[str], *, refresh: bool = False) -> tuple[list[Quote], pd.Timestamp]:
        started = time.monotonic()
        now = pd.Timestamp.now(tz="UTC")
        scope = quote_scope(now)
        hits: dict[str, Quote] = {}
        stamps = []
        pending = []
        waiting: dict[str, Future] = {}
        owned = Future()
        with self.lock:
            expired = [
                s for s, (at, old_scope, _, _) in self.cache.items()
                if started - at >= self.ttl or scope != old_scope
            ]
            for symbol in expired:
                del self.cache[symbol]
            for symbol in dict.fromkeys(symbols):
                if symbol in self.cache:
                    at, _, stamp, quote = self.cache[symbol]
                    current = classify_observation(quote, now, scope)
                    # An opening or restored page may need a newer observation
                    # than the ordinary poll cache. Still share simultaneous wakes.
                    reusable = not refresh or started - at < FOREGROUND_REUSE_SECONDS
                    if reusable and current and current.get("status") == quote.get("status"):
                        hits[symbol] = current
                        stamps.append(stamp)
                        continue
                key = (symbol, scope)
                if key in self.inflight:
                    waiting[symbol] = self.inflight[key]
                else:
                    self.inflight[key] = owned
                    pending.append(symbol)

        # Finish this request's own batch before waiting on an overlapping one.
        if pending:
            try:
                quotes, received = self._fetch(pending)
                if scope == quote_scope(received):
                    with self.lock:
                        for symbol, quote in quotes.items():
                            self.cache[symbol] = (started, scope, received, dict(quote))
                hits.update(quotes)
                stamps.append(received)
                owned.set_result((quotes, received))
            except BaseException as exc:
                owned.set_exception(exc)
                raise
            finally:
                with self.lock:
                    for symbol in pending:
                        self.inflight.pop((symbol, scope), None)

        for symbol, future in waiting.items():
            quotes, received = future.result()
            stamps.append(received)
            if symbol in quotes:
                hits[symbol] = quotes[symbol]
        finished = pd.Timestamp.now(tz="UTC")
        final_scope = quote_scope(finished)
        return [
            current for symbol in symbols
            if symbol in hits and (current := classify_observation(hits[symbol], finished, final_scope))
        ], max(stamps, default=finished)

    def _fetch(self, symbols: list[str]) -> tuple[dict[str, Quote], pd.Timestamp]:
        best: dict[str, Quote] = {}
        received = pd.Timestamp.now(tz="UTC")
        for provider in self.providers:
            pending = [
                symbol for symbol in symbols
                if symbol not in best or best[symbol].get("status") in {"delayed", "last_available"}
            ]
            if not pending:
                break
            try:
                rows = provider(pending)
            except Exception as exc:  # A transport failure must not discard an earlier provider's prices.
                LOGGER.warning("Market quote provider unavailable (%s)", type(exc).__name__)
                rows = []
            received = pd.Timestamp.now(tz="UTC")
            scope = quote_scope(received)
            for row in rows or ():
                if not isinstance(row, dict):
                    continue
                ticker = str(row.get("ticker") or "").strip().upper()
                if ticker not in pending:
                    continue
                current = classify_observation({**row, "ticker": ticker}, received, scope)
                if current and (ticker not in best or _rank(current) > _rank(best[ticker])):
                    if current.get("market") == "US":
                        current["fetched_at"] = received.isoformat()
                    best[ticker] = current
        return best, received
