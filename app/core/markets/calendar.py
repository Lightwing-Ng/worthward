"""NYSE trading-calendar primitives shared across application layers.

Code version: v1.4.0
"""

from __future__ import annotations

from datetime import date, timedelta
from functools import lru_cache

import pandas as pd

_NYSE_SPECIAL_CLOSURES: dict[int, frozenset[date]] = {
    2018: frozenset({date(2018, 12, 5)}),
    2025: frozenset({date(2025, 1, 9)}),
}

_NYSE_SESSION_TIMEZONE = "America/New_York"
_NYSE_PREMARKET_OPEN_MINUTE = 4 * 60
_NYSE_REGULAR_OPEN_MINUTE = (9 * 60) + 30
_NYSE_REGULAR_CLOSE_MINUTE = 16 * 60
_NYSE_POSTMARKET_CLOSE_MINUTE = 20 * 60
_NYSE_OVERNIGHT_CLOSE_MINUTE = 4 * 60
_EXCHANGE_OVERNIGHT_FIRST_TRADING_DATE = date(2026, 12, 7)
_EXCHANGE_OVERNIGHT_OPEN_MINUTE = 21 * 60
# Published venue cutoffs in New York time.
_EXCHANGE_OVERNIGHT_VENUE_CLOSES = (
    ("NASDAQ", (3 * 60) + 55),
    ("NYSE_ARCA", 4 * 60),
    ("CBOE_EDGX", 4 * 60),
    ("MEMX", 4 * 60),
    ("24X", 4 * 60),
)
_NYSE_EARLY_CLOSE_MINUTE = 13 * 60
_NYSE_EARLY_POSTMARKET_CLOSE_MINUTE = 17 * 60


def _nth_weekday_of_month(year: int, month: int, weekday: int, occurrence: int) -> date:
    current = date(year, month, 1)
    while current.weekday() != weekday:
        current += timedelta(days=1)
    current += timedelta(weeks=occurrence - 1)
    return current


def _last_weekday_of_month(year: int, month: int, weekday: int) -> date:
    if month == 12:
        current = date(year + 1, 1, 1) - timedelta(days=1)
    else:
        current = date(year, month + 1, 1) - timedelta(days=1)
    while current.weekday() != weekday:
        current -= timedelta(days=1)
    return current


def _calculate_easter_sunday(year: int) -> date:
    """
    Calculate Gregorian Easter Sunday with the Meeus/Jones/Butcher algorithm.
    """
    a = year % 19
    b = year // 100
    c = year % 100
    d = b // 4
    e = b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i = c // 4
    k = c % 4
    calendar_correction = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * calendar_correction) // 451
    month = (h + calendar_correction - 7 * m + 114) // 31
    day = ((h + calendar_correction - 7 * m + 114) % 31) + 1
    return date(year, month, day)


def _observed_fixed_holiday(year: int, month: int, day: int) -> date:
    observed = date(year, month, day)
    if observed.weekday() == 5:
        return observed - timedelta(days=1)
    if observed.weekday() == 6:
        return observed + timedelta(days=1)
    return observed


@lru_cache(maxsize=32)
def _nyse_early_close_days(year: int) -> frozenset[date]:
    return frozenset(
        candidate
        for candidate in (
            date(year, 7, 3),
            _nth_weekday_of_month(year, 11, 3, 4) + timedelta(days=1),
            date(year, 12, 24),
        )
        if is_nyse_trading_day(candidate)
    )


def _find_next_nyse_trading_day(candidate: date) -> date:
    next_day = candidate
    while not is_nyse_trading_day(next_day):
        next_day += timedelta(days=1)
    return next_day


def _format_minute_clock(total_minutes: int) -> str:
    hour = total_minutes // 60
    minute = total_minutes % 60
    return f"{hour:02d}:{minute:02d}"


@lru_cache(maxsize=32)
def nyse_holidays(year: int) -> frozenset[date]:
    holidays = {
        _observed_fixed_holiday(year, 1, 1),
        _nth_weekday_of_month(year, 1, 0, 3),
        _nth_weekday_of_month(year, 2, 0, 3),
        _calculate_easter_sunday(year) - timedelta(days=2),
        _last_weekday_of_month(year, 5, 0),
        _observed_fixed_holiday(year, 7, 4),
        _nth_weekday_of_month(year, 9, 0, 1),
        _nth_weekday_of_month(year, 11, 3, 4),
        _observed_fixed_holiday(year, 12, 25),
    }
    if year >= 2022:
        holidays.add(_observed_fixed_holiday(year, 6, 19))
    holidays.update(_NYSE_SPECIAL_CLOSURES.get(year, frozenset()))
    return frozenset(holidays)


def is_nyse_trading_day(value: date | pd.Timestamp | str) -> bool:
    current = pd.Timestamp(value).date()
    return current.weekday() < 5 and current not in nyse_holidays(current.year)


def is_nyse_early_close(value: date | pd.Timestamp | str) -> bool:
    current = pd.Timestamp(value).date()
    return current in _nyse_early_close_days(current.year)


def _nyse_close_minutes(is_early_close: bool) -> tuple[int, int]:
    if is_early_close:
        return _NYSE_EARLY_CLOSE_MINUTE, _NYSE_EARLY_POSTMARKET_CLOSE_MINUTE
    return _NYSE_REGULAR_CLOSE_MINUTE, _NYSE_POSTMARKET_CLOSE_MINUTE


def _resolve_nyse_session(
        calendar_date: date,
        minute_of_day: int,
        include_overnight: bool,
) -> tuple[str, date]:
    if is_nyse_trading_day(calendar_date):
        regular_close, postmarket_close = _nyse_close_minutes(is_nyse_early_close(calendar_date))
        if _NYSE_PREMARKET_OPEN_MINUTE <= minute_of_day < _NYSE_REGULAR_OPEN_MINUTE:
            return "pre", calendar_date
        if _NYSE_REGULAR_OPEN_MINUTE <= minute_of_day < regular_close:
            return "intraday", calendar_date
        if regular_close <= minute_of_day < postmarket_close:
            return "post", calendar_date
        if include_overnight and minute_of_day < _NYSE_OVERNIGHT_CLOSE_MINUTE:
            return "overnight", calendar_date

    if include_overnight and minute_of_day >= _NYSE_POSTMARKET_CLOSE_MINUTE:
        following_date = calendar_date + timedelta(days=1)
        if is_nyse_trading_day(following_date):
            return "overnight", following_date
    return "off", calendar_date


def nyse_session_at_local_minute(
        calendar_date: date,
        minute_of_day: int,
        *,
        include_overnight: bool = False,
) -> str:
    """Classify an equity bar at its Eastern calendar date and minute."""
    session, _ = _resolve_nyse_session(calendar_date, minute_of_day, include_overnight)
    return session


def nyse_exchange_overnight_windows(trading_date: date) -> list[dict[str, object]]:
    """Return half-open exchange windows for one trading date, in New York wall time."""
    if trading_date < _EXCHANGE_OVERNIGHT_FIRST_TRADING_DATE or not is_nyse_trading_day(trading_date):
        return []

    prior_day = trading_date - timedelta(days=1)
    follows_full_session = is_nyse_trading_day(prior_day) and not is_nyse_early_close(prior_day)

    def wall_time(day: date, minute: int) -> str:
        return f"{day.isoformat()} {_format_minute_clock(minute)}"

    exchange_open = wall_time(prior_day, _EXCHANGE_OVERNIGHT_OPEN_MINUTE)
    return [
        {
            "kind": "maintenance" if follows_full_session else "pre_open",
            "start": wall_time(prior_day, _NYSE_POSTMARKET_CLOSE_MINUTE),
            "end": exchange_open,
        },
        {
            "kind": "exchange_overnight",
            "start": exchange_open,
            "end": wall_time(trading_date, _NYSE_OVERNIGHT_CLOSE_MINUTE),
            "venue_closes": {
                venue: wall_time(trading_date, close_minute)
                for venue, close_minute in _EXCHANGE_OVERNIGHT_VENUE_CLOSES
            },
        },
    ]


def _exchange_overnight_schedule(
        trading_date: date,
        session: str,
        total_minutes: int,
) -> tuple[str, list[str]]:
    if session != "overnight" or trading_date < _EXCHANGE_OVERNIGHT_FIRST_TRADING_DATE:
        return "off", []
    if _NYSE_POSTMARKET_CLOSE_MINUTE <= total_minutes < _EXCHANGE_OVERNIGHT_OPEN_MINUTE:
        return "pre_exchange", []
    return "exchange_session", [
        venue
        for venue, close_minute in _EXCHANGE_OVERNIGHT_VENUE_CLOSES
        if total_minutes >= _EXCHANGE_OVERNIGHT_OPEN_MINUTE or total_minutes < close_minute
    ]


def _next_nyse_status_change_at(anchor: pd.Timestamp) -> str:
    """Find the next local session boundary or listed overnight venue change."""
    current_day = anchor.date()
    current_minute = (anchor.hour * 60) + anchor.minute
    day = current_day
    while True:
        following_day = day + timedelta(days=1)
        boundaries: set[int] = set()
        if is_nyse_trading_day(day):
            regular_close, postmarket_close = _nyse_close_minutes(is_nyse_early_close(day))
            boundaries.update(
                (_NYSE_PREMARKET_OPEN_MINUTE, _NYSE_REGULAR_OPEN_MINUTE, regular_close, postmarket_close)
            )
            if day >= _EXCHANGE_OVERNIGHT_FIRST_TRADING_DATE:
                boundaries.update(close for _, close in _EXCHANGE_OVERNIGHT_VENUE_CLOSES)
        if is_nyse_trading_day(following_day):
            boundaries.add(_NYSE_POSTMARKET_CLOSE_MINUTE)
            if following_day >= _EXCHANGE_OVERNIGHT_FIRST_TRADING_DATE:
                boundaries.add(_EXCHANGE_OVERNIGHT_OPEN_MINUTE)
        for minute in sorted(boundaries):
            if day != current_day or minute > current_minute:
                local = pd.Timestamp(day) + pd.Timedelta(minutes=minute)
                return local.tz_localize(_NYSE_SESSION_TIMEZONE).isoformat()
        day = following_day


def nyse_market_session_state(
        reference: pd.Timestamp | str | None = None,
        *,
        include_overnight: bool = False,
) -> dict[str, object]:
    anchor = pd.Timestamp.now(tz=_NYSE_SESSION_TIMEZONE) if reference is None else pd.Timestamp(reference)
    if anchor.tzinfo is None:
        anchor = anchor.tz_localize("UTC").tz_convert(_NYSE_SESSION_TIMEZONE)
    else:
        anchor = anchor.tz_convert(_NYSE_SESSION_TIMEZONE)

    total_minutes = (int(anchor.hour) * 60) + int(anchor.minute)
    session, trading_date = _resolve_nyse_session(anchor.date(), total_minutes, include_overnight)
    is_trading_day = is_nyse_trading_day(trading_date)
    is_early_close = is_nyse_early_close(trading_date)
    regular_close_minute, postmarket_close_minute = _nyse_close_minutes(is_early_close)
    next_trading_day = _find_next_nyse_trading_day(trading_date + timedelta(days=1))
    next_regular_close_minute, _ = _nyse_close_minutes(is_nyse_early_close(next_trading_day))
    next_trading_day_open = f"{next_trading_day.isoformat()}T{_format_minute_clock(_NYSE_REGULAR_OPEN_MINUTE)}:00"
    next_trading_day_close = f"{next_trading_day.isoformat()}T{_format_minute_clock(next_regular_close_minute)}:00"

    state: dict[str, object] = {
        "market": "us_equity",
        "is_trading_day": is_trading_day,
        "is_early_close": is_early_close,
        "session": session,
        "session_date": trading_date.isoformat(),
        "as_of": anchor.isoformat(),
        "timezone": _NYSE_SESSION_TIMEZONE,
        "is_realtime_allowed": is_trading_day and session in {"overnight", "pre", "intraday", "post"},
        "overnight_open": _format_minute_clock(_NYSE_POSTMARKET_CLOSE_MINUTE),
        "overnight_close": _format_minute_clock(_NYSE_OVERNIGHT_CLOSE_MINUTE),
        "premarket_open": _format_minute_clock(_NYSE_PREMARKET_OPEN_MINUTE),
        "regular_open": _format_minute_clock(_NYSE_REGULAR_OPEN_MINUTE),
        "regular_close": _format_minute_clock(regular_close_minute),
        "postmarket_close": _format_minute_clock(postmarket_close_minute),
        "next_session_open": next_trading_day_open,
        "next_session_close": next_trading_day_close,
    }
    if include_overnight:
        phase, venues = _exchange_overnight_schedule(trading_date, session, total_minutes)
        windows = nyse_exchange_overnight_windows(trading_date)
        state["exchange_overnight_windows"] = windows
        state["exchange_pause_kind"] = windows[0]["kind"] if phase == "pre_exchange" and windows else None
        state["exchange_overnight_phase"] = phase
        state["exchange_overnight_venues"] = venues
        state["next_status_change_at"] = _next_nyse_status_change_at(anchor)
    return state


def nyse_recent_trading_days(
        reference: pd.Timestamp | str | None = None,
        *,
        day_count: int = 5,
) -> list[str]:
    requested_count = max(1, min(365, int(day_count)))
    session_state = nyse_market_session_state(reference, include_overnight=True)
    session_date = str(session_state.get("session_date", ""))
    try:
        anchor = pd.Timestamp(session_date).date()
    except (TypeError, ValueError):
        anchor = pd.Timestamp.now(tz=_NYSE_SESSION_TIMEZONE).date()

    if str(session_state.get("session", "")) in {"pre", "overnight"}:
        anchor -= timedelta(days=1)
    while not is_nyse_trading_day(anchor):
        anchor -= timedelta(days=1)

    trading_days: list[str] = []
    cursor = anchor
    while len(trading_days) < requested_count:
        if is_nyse_trading_day(cursor):
            trading_days.append(cursor.isoformat())
        cursor -= timedelta(days=1)

    return list(reversed(trading_days))


def latest_completed_nyse_trading_day(
        reference: pd.Timestamp | str | None = None,
        *,
        market_close_hour: int | None = None,
) -> pd.Timestamp:
    anchor = pd.Timestamp.now(tz="UTC") if reference is None else pd.Timestamp(reference)
    if anchor.tzinfo is None:
        anchor = anchor.tz_localize("UTC")
    else:
        anchor = anchor.tz_convert("UTC")

    reference_new_york = anchor.tz_convert("America/New_York")
    candidate = reference_new_york.date()
    close_minute, _ = _nyse_close_minutes(is_nyse_early_close(candidate))
    if market_close_hour is not None:
        close_minute = market_close_hour * 60
    if (reference_new_york.hour * 60) + reference_new_york.minute < close_minute:
        candidate -= timedelta(days=1)

    while not is_nyse_trading_day(candidate):
        candidate -= timedelta(days=1)

    return pd.Timestamp(candidate)
