"""Exchange overnight schedule boundaries and legacy provider compatibility.

Code version: v1.2.0
"""

from __future__ import annotations

from datetime import date

import pandas as pd
import pytest

from app.core.markets.calendar import (
    is_nyse_early_close,
    latest_completed_nyse_trading_day,
    nyse_exchange_overnight_windows,
    nyse_market_session_state,
    nyse_session_at_local_minute,
)


ALL_VENUES = ["NASDAQ", "NYSE_ARCA", "CBOE_EDGX", "MEMX", "24X"]
VENUES_AFTER_NASDAQ_CLOSE = ["NYSE_ARCA", "CBOE_EDGX", "MEMX", "24X"]


@pytest.mark.parametrize(
    ("reference", "session", "session_date", "phase", "venues"),
    (
        ("2026-12-03T21:00:00-05:00", "overnight", "2026-12-04", "off", []),
        ("2026-12-06T19:59:59-05:00", "off", "2026-12-06", "off", []),
        ("2026-12-06T20:00:00-05:00", "overnight", "2026-12-07", "pre_exchange", []),
        ("2026-12-07T09:59:59+08:00", "overnight", "2026-12-07", "pre_exchange", []),
        ("2026-12-07T10:00:00+08:00", "overnight", "2026-12-07", "exchange_session", ALL_VENUES),
        ("2026-12-07T00:00:00-05:00", "overnight", "2026-12-07", "exchange_session", ALL_VENUES),
        ("2026-12-07T03:54:59-05:00", "overnight", "2026-12-07", "exchange_session", ALL_VENUES),
        (
            "2026-12-07T03:55:00-05:00",
            "overnight",
            "2026-12-07",
            "exchange_session",
            VENUES_AFTER_NASDAQ_CLOSE,
        ),
        ("2026-12-07T04:00:00-05:00", "pre", "2026-12-07", "off", []),
        ("2026-12-07T20:30:00-05:00", "overnight", "2026-12-08", "pre_exchange", []),
        ("2026-12-11T21:00:00-05:00", "off", "2026-12-11", "off", []),
        ("2026-12-24T21:00:00-05:00", "off", "2026-12-24", "off", []),
        ("2026-12-25T03:30:00-05:00", "off", "2026-12-25", "off", []),
        ("2027-01-17T21:00:00-05:00", "off", "2027-01-17", "off", []),
        ("2027-01-18T21:00:00-05:00", "overnight", "2027-01-19", "exchange_session", ALL_VENUES),
        ("2027-03-15T08:59:59+08:00", "overnight", "2027-03-15", "pre_exchange", []),
        ("2027-03-15T09:00:00+08:00", "overnight", "2027-03-15", "exchange_session", ALL_VENUES),
    ),
)
def test_exchange_overnight_metadata_respects_session_boundaries(
        reference: str,
        session: str,
        session_date: str,
        phase: str,
        venues: list[str],
) -> None:
    state = nyse_market_session_state(reference, include_overnight=True)

    assert state["session"] == session
    assert state["session_date"] == session_date
    assert state["is_realtime_allowed"] == (session != "off")
    assert state["exchange_overnight_phase"] == phase
    assert state["exchange_overnight_venues"] == venues


def test_exchange_overnight_metadata_requires_opt_in() -> None:
    state = nyse_market_session_state("2026-12-06T21:00:00-05:00")

    assert state["session"] == "off"
    assert state["is_realtime_allowed"] is False
    assert "exchange_overnight_phase" not in state
    assert "exchange_overnight_venues" not in state
    assert "next_status_change_at" not in state


@pytest.mark.parametrize("day", ("2024-07-03", "2026-11-27", "2026-12-24", "2028-07-03"))
@pytest.mark.parametrize(
    ("clock", "minute", "session"),
    (
        ("12:59:59", 12 * 60 + 59, "intraday"),
        ("13:00:00", 13 * 60, "post"),
        ("16:59:59", 16 * 60 + 59, "post"),
        ("17:00:00", 17 * 60, "off"),
    ),
)
def test_early_close_preserves_abbreviated_postmarket(
        day: str,
        clock: str,
        minute: int,
        session: str,
) -> None:
    offset = "-04:00" if day[5:7] == "07" else "-05:00"
    state = nyse_market_session_state(f"{day}T{clock}{offset}", include_overnight=True)

    assert state["session"] == session
    assert state["is_early_close"] is True
    assert state["regular_close"] == "13:00"
    assert state["postmarket_close"] == "17:00"
    assert state["is_realtime_allowed"] == (session != "off")
    assert nyse_session_at_local_minute(date.fromisoformat(day), minute) == session


@pytest.mark.parametrize("day", ("2026-07-03", "2027-12-24"))
def test_observed_holidays_are_full_closures(day: str) -> None:
    assert not is_nyse_early_close(day)
    state = nyse_market_session_state(f"{day}T12:00:00-05:00", include_overnight=True)
    assert state["session"] == "off"


def test_next_and_completed_sessions_use_early_regular_close() -> None:
    state = nyse_market_session_state("2026-12-23T12:00:00-05:00")
    assert state["next_session_close"] == "2026-12-24T13:00:00"
    assert latest_completed_nyse_trading_day(
        "2026-12-24T12:59:59-05:00",
    ).date() == date(2026, 12, 23)
    assert latest_completed_nyse_trading_day(
        "2026-12-24T13:00:00-05:00",
    ).date() == date(2026, 12, 24)
    assert latest_completed_nyse_trading_day(
        "2026-12-24T13:00:00-05:00", market_close_hour=16,
    ).date() == date(2026, 12, 23)


@pytest.mark.parametrize(
    ("reference", "next_change"),
    (
        ("2026-12-03T21:00:00-05:00", "2026-12-04T04:00:00-05:00"),
        ("2026-12-07T08:59:59+08:00", "2026-12-06T20:00:00-05:00"),
        ("2026-12-07T09:59:59+08:00", "2026-12-06T21:00:00-05:00"),
        ("2026-12-07T10:00:00+08:00", "2026-12-07T03:55:00-05:00"),
        ("2026-12-07T16:55:00+08:00", "2026-12-07T04:00:00-05:00"),
        ("2026-12-07T17:00:00+08:00", "2026-12-07T09:30:00-05:00"),
        ("2026-12-24T12:59:59-05:00", "2026-12-24T13:00:00-05:00"),
        ("2026-12-24T13:00:00-05:00", "2026-12-24T17:00:00-05:00"),
        ("2026-12-24T17:00:00-05:00", "2026-12-27T20:00:00-05:00"),
        ("2027-01-17T20:00:00-05:00", "2027-01-18T20:00:00-05:00"),
        ("2027-03-14T04:00:00-04:00", "2027-03-14T20:00:00-04:00"),
        ("2027-11-07T04:00:00-05:00", "2027-11-07T20:00:00-05:00"),
    ),
)
def test_status_transition_tracks_scheduled_phase_and_session_boundaries(
        reference: str,
        next_change: str,
) -> None:
    state = nyse_market_session_state(reference, include_overnight=True)
    assert state["next_status_change_at"] == next_change


@pytest.mark.parametrize(
    ("ref", "pause_kind", "winter_or_summer_start"),
    (
        ("2026-12-07T09:45:00+08:00", "pre_open", "2026-12-07T10:00:00+08:00"),
        ("2026-12-08T09:45:00+08:00", "maintenance", "2026-12-08T10:00:00+08:00"),
        ("2027-03-16T08:45:00+08:00", "maintenance", "2027-03-16T09:00:00+08:00"),
        ("2027-01-19T09:45:00+08:00", "pre_open", "2027-01-19T10:00:00+08:00"),
    ),
)
def test_exchange_window_distinguishes_maintenance_from_the_first_open(
        ref: str,
        pause_kind: str,
        winter_or_summer_start: str,
) -> None:
    state = nyse_market_session_state(ref, include_overnight=True)
    assert state["exchange_pause_kind"] == pause_kind
    assert state["exchange_overnight_venues"] == []
    pause, overnight = state["exchange_overnight_windows"]
    assert pause["kind"] == pause_kind
    assert overnight["kind"] == "exchange_overnight"
    start = pd.Timestamp(overnight["start"], tz="America/New_York")
    end = pd.Timestamp(overnight["end"], tz="America/New_York")
    assert pause["end"] == overnight["start"]
    assert start - pd.Timestamp(pause["start"], tz="America/New_York") == pd.Timedelta(hours=1)
    assert start.tz_convert("Asia/Shanghai").isoformat() == winter_or_summer_start
    assert end - start == pd.Timedelta(hours=7)
    assert overnight["venue_closes"]["NASDAQ"].endswith(" 03:55")
    assert all(overnight["venue_closes"][venue] == overnight["end"] for venue in VENUES_AFTER_NASDAQ_CLOSE)


@pytest.mark.parametrize("trading_date", ("2026-12-04", "2026-12-12", "2026-12-25"))
def test_no_exchange_window_before_launch_on_weekends_or_holidays(trading_date: str) -> None:
    assert nyse_exchange_overnight_windows(date.fromisoformat(trading_date)) == []
