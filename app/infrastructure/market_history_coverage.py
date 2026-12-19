"""Check completed US regular sessions and pace optional cache repairs.

Code version: v1.0.0
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path
import re
from threading import Lock
from time import monotonic

import pandas as pd

from app.core.markets.calendar import is_nyse_early_close, is_nyse_trading_day
from app.core.markets.identity import infer_ticker_market

US_REGULAR_OPEN_MINUTE = 9 * 60 + 30
_REPAIR_INTERVAL_SECONDS = 15 * 60
_RETRY_INTERVAL_SECONDS = 6 * 60 * 60


@dataclass(frozen=True)
class SessionGap:
    trading_day: date
    expected_bars: int
    observed_bars: int


class MarketStoreBounds(tuple):
    """Preserve the public (first, last) pair and reuse its date projection."""

    gaps: tuple[SessionGap, ...]

    def __new__(cls, first: pd.Timestamp, last: pd.Timestamp, gaps: tuple[SessionGap, ...]):
        bounds = super().__new__(cls, (first, last))
        bounds.gaps = gaps
        return bounds

    def __getnewargs__(self):
        return self[0], self[1], self.gaps


@lru_cache(maxsize=16)
def _completed_sessions(last: date, interval: str) -> dict[date, int]:
    # Exclude the rolling retention boundary, which can cut through a session.
    months = 6 if interval == "1m" else 12
    start = (pd.Timestamp(last) - pd.DateOffset(months=months)).date() + timedelta(days=1)
    sessions = {}
    while start <= last:
        if is_nyse_trading_day(start):
            close = 13 * 60 if is_nyse_early_close(start) else 16 * 60
            sessions[start] = close - US_REGULAR_OPEN_MINUTE if interval == "1m" else 1
        start += timedelta(days=1)
    return sessions


def us_session_gaps(
        ticker: str, dates: pd.Series, *, interval: str, last_completed: date,
) -> tuple[SessionGap, ...]:
    """Count distinct New York bars, without assuming a pre-listing history."""
    if (
        dates.empty
        or infer_ticker_market(ticker) != "US"
        or not re.fullmatch(r"[A-Z]{1,6}(?:[-.][A-Z])?(?:\.US)?", ticker)
    ):
        return ()
    first = dates.min().date()
    sessions = _completed_sessions(last_completed, interval)
    if interval == "1m":
        bars = dates.dt.floor("min").drop_duplicates()
        minutes = bars.dt.hour * 60 + bars.dt.minute - US_REGULAR_OPEN_MINUTE
        days = bars.dt.date
        regular = (minutes >= 0) & (minutes < days.map(sessions))
        counts = days[regular].value_counts().to_dict()
    else:
        counts = dict.fromkeys(dates.dt.date, 1)
    return tuple(
        SessionGap(day, expected, counts.get(day, 0))
        for day, expected in sessions.items()
        if day >= first and counts.get(day, 0) < expected
    )


# Pace automatic retries independently of price polling. A thinly traded stock
# can legitimately have empty minutes, so rotate attempts across affected days.
_repair_lock = Lock()
_next_check: dict[Path, float] = {}
_next_attempt: dict[tuple[Path, date], float] = {}


def repair_due(path: Path, gaps: tuple[SessionGap, ...]) -> bool:
    now = monotonic()
    with _repair_lock:
        return now >= _next_check.get(path, 0.0) and any(
            now >= _next_attempt.get((path, gap.trading_day), 0.0) for gap in gaps
        )


def defer_repair(path: Path) -> None:
    """Pace automatic attempts even if the main provider failed before repair."""
    with _repair_lock:
        _next_check[path] = monotonic() + _REPAIR_INTERVAL_SECONDS


def reserve_repair(
        path: Path, gaps: tuple[SessionGap, ...], *, interval: str,
) -> tuple[date, ...]:
    """Reserve one bounded window per path, even across concurrent refreshes."""
    if not gaps:
        return ()
    now = monotonic()
    with _repair_lock:
        if now < _next_check.get(path, 0.0):
            return ()
        # Retain recent attempts beyond their retry deadline so an illiquid
        # symbol with many gaps cannot starve the older sessions indefinitely.
        for table, cutoff in ((_next_check, now), (_next_attempt, now - 2 * 86_400)):
            for key in [key for key, deadline in table.items() if deadline <= cutoff]:
                del table[key]
        _next_check[path] = now + _REPAIR_INTERVAL_SECONDS
        eligible = [
            gap.trading_day for gap in gaps
            if _next_attempt.get((path, gap.trading_day), 0.0) <= now
        ]
        if interval == "1m" and eligible:
            # A two-calendar-day request contains at most 780 regular bars.
            target = min(reversed(eligible), key=lambda day: _next_attempt.get((path, day), 0.0))
            eligible = [day for day in eligible if 0 <= (target - day).days <= 1]
        for day in eligible:
            _next_attempt[path, day] = now + _RETRY_INTERVAL_SECONDS
        return tuple(eligible)
