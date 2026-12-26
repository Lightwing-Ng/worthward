"""
Comparison and return-series logic.

Code version: v0.18.1
"""

from __future__ import annotations

from datetime import date

import pandas as pd

from app.core.config import PERIOD_OFFSETS
from app.core.markets.calendar import nyse_exchange_overnight_windows, nyse_market_session_state
from app.core.markets.identity import (
    PRICE_QUOTE_CURRENCY_ATTR,
    infer_ticker_market,
    market_timezone_for_ticker,
    resolve_quote_unit,
)
from app.core.markets.sessions import (
    market_included_bar_segments,
    market_session_last_bar_minute,
    market_session_open_minute,
    market_session_segments,
)
from app.models.schemas import SeriesPayload
from app.services.analysis.presentation import (
    format_display_date,
    format_display_datetime,
    format_period_label,
)

_REGULAR_SESSION_OPEN_MINUTE = market_session_open_minute("AAPL")
_REGULAR_SESSION_CLOSE_MINUTE = market_session_last_bar_minute("AAPL")
_NEW_YORK_TIMEZONE = "America/New_York"

_market_for_ticker = infer_ticker_market
_market_timezone_for_ticker = market_timezone_for_ticker


def _minute_of_day(timestamp: pd.Timestamp) -> int:
    return (timestamp.hour * 60) + timestamp.minute


def _is_regular_session_timestamp(timestamp: pd.Timestamp) -> bool:
    minute_of_day = _minute_of_day(timestamp)
    return _REGULAR_SESSION_OPEN_MINUTE <= minute_of_day <= _REGULAR_SESSION_CLOSE_MINUTE


def _timestamp_as_new_york(timestamp: object) -> pd.Timestamp:
    parsed_timestamp = pd.Timestamp(timestamp)
    if parsed_timestamp.tzinfo is None:
        return parsed_timestamp.tz_localize(_NEW_YORK_TIMEZONE)
    return parsed_timestamp.tz_convert(_NEW_YORK_TIMEZONE)


def _timestamp_as_market_local(timestamp: object, ticker: str | None = None) -> pd.Timestamp:
    new_york_timestamp = _timestamp_as_new_york(timestamp)
    return new_york_timestamp.tz_convert(_market_timezone_for_ticker(ticker))


def market_trading_date_for_timestamp(timestamp: object, ticker: str | None = None) -> object:
    """Resolve the exchange trading date, including next-day US overnight bars."""
    localized = _timestamp_as_market_local(timestamp, ticker)
    if _market_for_ticker(ticker) == "US" and _minute_of_day(localized) >= 20 * 60:
        return (localized + pd.Timedelta(days=1)).date()
    return localized.date()


def market_trading_dates_for_history(
        dataset: pd.DataFrame,
        ticker: str,
) -> pd.Series:
    """Return exchange trading dates aligned to one intraday history frame."""
    if "Date" not in dataset.columns:
        raise ValueError("Intraday market history is missing Date.")
    timestamps = pd.to_datetime(dataset["Date"], errors="coerce")
    if timestamps.isna().any():
        raise ValueError("Intraday market history contains an invalid timestamp.")
    return timestamps.map(
        lambda value: pd.Timestamp(
            market_trading_date_for_timestamp(value, ticker)
        )
    )


def _market_local_datetime_series(values: pd.Series, ticker: str | None = None) -> pd.Series:
    parsed = pd.to_datetime(values, errors="coerce")
    try:
        if isinstance(parsed.dtype, pd.DatetimeTZDtype):
            new_york_values = parsed.dt.tz_convert(_NEW_YORK_TIMEZONE)
        else:
            new_york_values = parsed.dt.tz_localize(
                _NEW_YORK_TIMEZONE,
                ambiguous="NaT",
                nonexistent="shift_forward",
            )
        return new_york_values.dt.tz_convert(_market_timezone_for_ticker(ticker))
    except (TypeError, ValueError):
        return values.map(lambda value: _timestamp_as_market_local(value, ticker))


def _market_session_mask(values: pd.Series, ticker: str | None = None) -> pd.Series:
    localized = _market_local_datetime_series(values, ticker)
    minutes = (localized.dt.hour * 60) + localized.dt.minute
    mask = localized.dt.day_of_week < 5
    segments = _market_session_segments(ticker)
    session_mask = pd.Series(False, index=values.index)
    for start_minute, end_minute in segments:
        session_mask |= minutes.between(start_minute, end_minute, inclusive="both")
    return mask & session_mask


def _is_market_session_timestamp(timestamp: pd.Timestamp, ticker: str | None = None) -> bool:
    localized = _timestamp_as_market_local(timestamp, ticker)
    if localized.weekday() >= 5:
        return False
    minute_of_day = _minute_of_day(localized)
    return any(
        start_minute <= minute_of_day <= end_minute
        for start_minute, end_minute in _market_session_segments(ticker)
    )


def _market_session_close_minute(ticker: str | None = None) -> int:
    """Return the last regular-session minute bar included for this market."""
    return market_session_last_bar_minute(ticker)


def _market_session_open_minute(ticker: str | None = None) -> int:
    """Return the first regular-session minute bar included for this market."""
    return market_session_open_minute(ticker)


def _market_session_segments(ticker: str | None = None) -> list[tuple[int, int]]:
    """Return inclusive market-local windows of included regular-session bars."""
    return market_included_bar_segments(ticker)


def prepare_intraday_dataset_for_compare(
        dataset: pd.DataFrame,
        ticker: str | None = None,
        *,
        regular_session_only: bool = False,
) -> pd.DataFrame:
    if dataset.empty or "Date" not in dataset.columns:
        return dataset.copy()
    prepared = dataset.copy()
    parsed_dates = pd.to_datetime(prepared["Date"], errors="coerce")
    if isinstance(parsed_dates.dtype, pd.DatetimeTZDtype):
        prepared["Date"] = parsed_dates.dt.tz_convert(_NEW_YORK_TIMEZONE).dt.tz_localize(None)
    else:
        prepared["Date"] = parsed_dates
    prepared = prepared.dropna(subset=["Date"]).drop_duplicates(subset=["Date"], keep="last").sort_values("Date")
    if regular_session_only or _market_for_ticker(ticker) in {"HK", "KR", "JP", "CN", "UK", "SG", "TW"}:
        prepared = prepared[_market_session_mask(prepared["Date"], ticker)].copy()
    return prepared.reset_index(drop=True)


def _has_complete_regular_session(dataset: pd.DataFrame, ticker: str | None = None) -> bool:
    if dataset.empty:
        return False
    regular_session = dataset[dataset["Date"].map(lambda value: _is_market_session_timestamp(pd.Timestamp(value), ticker))]
    if regular_session.empty:
        return False
    regular_minutes = regular_session["Date"].map(
        lambda value: _minute_of_day(_timestamp_as_market_local(value, ticker))
    )
    return (
        int(regular_minutes.min()) <= _market_session_open_minute(ticker)
        and int(regular_minutes.max()) >= _market_session_close_minute(ticker)
    )


def _complete_intraday_trading_days(dataset: pd.DataFrame, ticker: str | None = None) -> set[object]:
    if dataset.empty:
        return set()
    trading_days = dataset["Date"].map(
        lambda value: market_trading_date_for_timestamp(value, ticker)
    )
    return {
        trading_day
        for trading_day, day_frame in dataset.groupby(trading_days)
        if _has_complete_regular_session(day_frame, ticker)
    }


def _complete_market_local_trading_days(dataset: pd.DataFrame, ticker: str | None = None) -> set[object]:
    if dataset.empty:
        return set()
    localized = _market_local_datetime_series(dataset["Date"], ticker)
    session_rows = pd.DataFrame({
        "trading_day": localized.dt.date,
        "minute": (localized.dt.hour * 60) + localized.dt.minute,
    }, index=dataset.index)
    session_rows = session_rows[_market_session_mask(dataset["Date"], ticker)].dropna()
    if session_rows.empty:
        return set()
    minute_bounds = session_rows.groupby("trading_day")["minute"].agg(["min", "max"])
    open_minute = _market_session_open_minute(ticker)
    close_minute = _market_session_close_minute(ticker)
    complete_bounds = minute_bounds[(minute_bounds["min"] <= open_minute) & (minute_bounds["max"] >= close_minute)]
    return set(complete_bounds.index)


def _slice_dataset_to_market_local_day(dataset: pd.DataFrame, ticker: str | None, trading_day: object) -> pd.DataFrame:
    trading_dates = dataset["Date"].map(
        lambda value: market_trading_date_for_timestamp(value, ticker)
    )
    return dataset.loc[trading_dates == trading_day].copy()


def _pad_dataset_to_market_session_close(dataset: pd.DataFrame, ticker: str | None = None) -> pd.DataFrame:
    if dataset.empty or _market_for_ticker(ticker) == "US":
        return dataset
    regular_session = dataset[_market_session_mask(dataset["Date"], ticker)].copy()
    if regular_session.empty:
        return dataset

    regular_session = regular_session.sort_values("Date")
    last_row = regular_session.iloc[-1]
    last_timestamp = pd.Timestamp(last_row["Date"])

    local_last = _timestamp_as_market_local(last_timestamp, ticker)
    close_minute = _market_session_close_minute(ticker)
    close_local = pd.Timestamp(
        year=int(local_last.year),
        month=int(local_last.month),
        day=int(local_last.day),
        hour=close_minute // 60,
        minute=close_minute % 60,
        tz=_market_timezone_for_ticker(ticker),
    )
    close_timestamp = close_local.tz_convert(_NEW_YORK_TIMEZONE).tz_localize(None)
    missing_minutes = int((close_timestamp - last_timestamp) / pd.Timedelta(minutes=1))
    if missing_minutes <= 0 or missing_minutes > 90:
        return dataset

    missing_dates = pd.date_range(
        last_timestamp + pd.Timedelta(minutes=1),
        close_timestamp,
        freq="min",
    )
    if missing_dates.empty:
        return dataset

    prepared = dataset.drop_duplicates(subset=["Date"], keep="first").copy()
    padded_index = pd.DatetimeIndex(prepared["Date"]).union(missing_dates)
    padded = prepared.set_index("Date").reindex(padded_index)
    padded.index.name = "Date"
    return padded.reset_index().sort_values("Date").reset_index(drop=True)


def _fill_intraday_market_session_gaps(dataset: pd.DataFrame, ticker: str | None = None) -> pd.DataFrame:
    if dataset.empty or "Date" not in dataset.columns:
        return dataset

    prepared = dataset.drop_duplicates(subset=["Date"], keep="last").sort_values("Date").copy()
    if "Synthetic" not in prepared.columns:
        prepared["Synthetic"] = False
    local_dates = prepared["Date"].map(lambda value: _timestamp_as_market_local(value, ticker).date())
    filled_segments: list[pd.DataFrame] = []

    for trading_day in sorted(local_dates.dropna().unique()):
        for start_minute, end_minute in _market_session_segments(ticker):
            session_start_local = pd.Timestamp(
                year=int(trading_day.year),
                month=int(trading_day.month),
                day=int(trading_day.day),
                hour=start_minute // 60,
                minute=start_minute % 60,
                tz=_market_timezone_for_ticker(ticker),
            )
            session_end_local = pd.Timestamp(
                year=int(trading_day.year),
                month=int(trading_day.month),
                day=int(trading_day.day),
                hour=end_minute // 60,
                minute=end_minute % 60,
                tz=_market_timezone_for_ticker(ticker),
            )
            session_start = session_start_local.tz_convert(_NEW_YORK_TIMEZONE).tz_localize(None)
            session_end = session_end_local.tz_convert(_NEW_YORK_TIMEZONE).tz_localize(None)
            segment = prepared[(prepared["Date"] >= session_start) & (prepared["Date"] <= session_end)].copy()
            if segment.empty:
                continue

            fill_start = max(pd.Timestamp(segment["Date"].min()), session_start)
            fill_end = min(pd.Timestamp(segment["Date"].max()), session_end)
            full_index = pd.date_range(fill_start, fill_end, freq="min")
            if full_index.empty:
                continue

            indexed = segment.set_index("Date").sort_index().reindex(full_index)
            if "Synthetic" in indexed.columns:
                indexed["Synthetic"] = indexed["Synthetic"].astype("boolean").fillna(True).astype(bool)
            previous_close = pd.to_numeric(indexed["Close"], errors="coerce").ffill()
            for column in ("Open", "High", "Low", "Close", "Adj Close"):
                if column in indexed.columns:
                    indexed[column] = pd.to_numeric(indexed[column], errors="coerce").fillna(previous_close)
            for column in ("Volume", "Turnover"):
                if column in indexed.columns:
                    indexed[column] = pd.to_numeric(indexed[column], errors="coerce").fillna(0)
            filled_segments.append(indexed.reset_index().rename(columns={"index": "Date"}))

    if not filled_segments:
        return prepared.reset_index(drop=True)

    filled = pd.concat(filled_segments, ignore_index=True)
    outside_segments = prepared.loc[~prepared["Date"].isin(filled["Date"])].copy()
    return (
        pd.concat([outside_segments, filled], ignore_index=True)
        .drop_duplicates(subset=["Date"], keep="last")
        .sort_values("Date")
        .reset_index(drop=True)
    )


def fill_intraday_market_session_gaps(dataset: pd.DataFrame, ticker: str | None = None) -> pd.DataFrame:
    return _fill_intraday_market_session_gaps(dataset, ticker)


def current_one_day_compare_trading_date(
        tickers: list[str],
        reference: pd.Timestamp,
        *,
        include_overnight: bool,
) -> date:
    """Resolve the date shown by a live one-day comparison and its date picker."""
    markets = {_market_for_ticker(ticker) for ticker in tickers}
    if "US" in markets:
        session = nyse_market_session_state(reference, include_overnight=include_overnight)
        if session["is_realtime_allowed"] or (markets == {"US"} and include_overnight):
            return pd.Timestamp(session["session_date"]).date()
    return reference.tz_convert("Asia/Shanghai").date()


def one_day_compare_exchange_windows(
        tickers: list[str],
        trading_date: object,
) -> list[dict[str, object]]:
    """Return scheduled US exchange windows when a one-day chart includes US equity."""
    day = pd.to_datetime(trading_date, errors="coerce")
    if pd.isna(day) or not any(_market_for_ticker(ticker) == "US" for ticker in tickers):
        return []
    return nyse_exchange_overnight_windows(day.date())


def _one_day_regular_market_windows(
        ticker: str,
        trading_date: object,
        segments: list[tuple[int, int]],
) -> list[tuple[pd.Timestamp, pd.Timestamp]]:
    day = pd.Timestamp(trading_date).normalize().tz_localize(None)
    if day.weekday() >= 5:
        return []
    midnight = day.tz_localize(_market_timezone_for_ticker(ticker))

    def on_chart(minute: int) -> pd.Timestamp:
        return (midnight + pd.Timedelta(minutes=minute)).tz_convert(_NEW_YORK_TIMEZONE).tz_localize(None)

    return [(on_chart(start), on_chart(end)) for start, end in segments]


def non_us_one_day_compare_market_sessions(
        tickers: list[str],
        trading_date: date,
        *,
        reference: object,
) -> dict[str, dict[str, object]]:
    """Report each non-US venue's active continuous session on the chart clock."""
    new_york_now = _timestamp_as_new_york(reference)
    chart_now = new_york_now.tz_localize(None)
    sessions: dict[str, dict[str, object]] = {}
    for ticker in tickers:
        if _market_for_ticker(ticker) == "US":
            continue
        windows = _one_day_regular_market_windows(
            ticker, trading_date, market_session_segments(ticker)
        )
        active = next(((start, end) for start, end in windows if start <= chart_now < end), None)
        sessions[ticker] = {
            "session": "intraday" if active else "off",
            "session_date": trading_date.isoformat(),
            "as_of": new_york_now.isoformat(),
            "session_start": active[0].strftime("%Y-%m-%d %H:%M") if active else None,
            "session_end": active[1].strftime("%Y-%m-%d %H:%M") if active else None,
            "is_realtime_allowed": active is not None,
        }
    return sessions


def one_day_compare_market_windows(
        ticker: str,
        trading_date: object,
        *,
        include_extended_hours: bool,
        include_overnight: bool,
) -> list[tuple[pd.Timestamp, pd.Timestamp]]:
    """Resolve one venue's included minute windows on the New York chart axis."""
    if _market_for_ticker(ticker) != "US":
        return _one_day_regular_market_windows(
            ticker, trading_date, _market_session_segments(ticker)
        )
    day = pd.Timestamp(trading_date).normalize().tz_localize(None)
    market_midnight = day.tz_localize(_NEW_YORK_TIMEZONE)
    session = nyse_market_session_state(market_midnight + pd.Timedelta(hours=12))
    if not session["is_trading_day"]:
        return []

    def boundary(clock: str, day_offset: int = 0) -> pd.Timestamp:
        local_wall_time = f"{(day + pd.Timedelta(days=day_offset)).date()} {session[clock]}"
        return pd.Timestamp(local_wall_time, tz=_NEW_YORK_TIMEZONE)

    start = boundary("premarket_open" if include_extended_hours else "regular_open")
    close = boundary("postmarket_close" if include_extended_hours else "regular_close")
    windows = [(start, close - pd.Timedelta(minutes=1))]
    if include_overnight:
        windows.insert(0, (
            boundary("overnight_open", day_offset=-1),
            boundary("overnight_close") - pd.Timedelta(minutes=1),
        ))
    return [
        (start.tz_localize(None), end.tz_localize(None))
        for start, end in windows
    ]


def align_one_day_compare_datasets_by_time(
        datasets: list[pd.DataFrame],
        tickers: list[str],
        market_windows: list[list[tuple[pd.Timestamp, pd.Timestamp]]],
        *,
        reference: object,
        exchange_windows: list[dict[str, object]] | None = None,
) -> list[pd.DataFrame]:
    """Place observed bars on the timeline, including scheduled exchange windows."""
    windows = [pair for ticker_windows in market_windows for pair in ticker_windows]
    windows.extend(
        (pd.Timestamp(window["start"]), pd.Timestamp(window["end"]) - pd.Timedelta(minutes=1))
        for window in exchange_windows or []
    )
    if not windows:
        raise ValueError("No selected market has a session on the comparison date.")
    axis = pd.date_range(
        min(start for start, _ in windows),
        max(end for _, end in windows),
        freq="min",
        name="Date",
    )
    as_of = _timestamp_as_new_york(reference).tz_localize(None)
    aligned = []
    for ticker, dataset, ticker_windows in zip(tickers, datasets, market_windows, strict=True):
        prepared = prepare_intraday_dataset_for_compare(dataset, ticker)
        dates = prepared["Date"]
        minutes = dates.dt.floor("min")
        in_session = pd.Series(False, index=prepared.index)
        for start, end in ticker_windows:
            in_session |= minutes.between(start, end)
        available = prepared.loc[in_session & (dates <= as_of)].copy()
        available["Date"] = minutes.loc[available.index]
        available = fill_intraday_market_session_gaps(available, ticker)
        series = available.drop_duplicates(subset=["Date"], keep="last").set_index("Date")
        frame = series.reindex(axis).reset_index()
        frame.attrs.update(dataset.attrs)
        aligned.append(frame)
    return aligned


def complete_market_local_trading_days(dataset: pd.DataFrame, ticker: str | None = None) -> set[object]:
    return _complete_market_local_trading_days(dataset, ticker)


def _align_intraday_datasets_on_union_dates(datasets: list[pd.DataFrame]) -> list[pd.DataFrame]:
    if not datasets:
        return []
    union_dates = sorted({
        pd.Timestamp(value)
        for dataset in datasets
        for value in dataset["Date"].tolist()
    })
    if not union_dates:
        raise ValueError("The selected tickers do not have intraday comparison data.")

    aligned_datasets: list[pd.DataFrame] = []
    for dataset in datasets:
        indexed = dataset.drop_duplicates(subset=["Date"], keep="last").set_index("Date").sort_index()
        reindexed = indexed.reindex(union_dates).reset_index().rename(columns={"index": "Date"})
        aligned_datasets.append(reindexed)
    return aligned_datasets


def _align_intraday_datasets_on_continuous_minutes(datasets: list[pd.DataFrame]) -> list[pd.DataFrame]:
    if not datasets:
        return []
    available_dates = [
        pd.Timestamp(value)
        for dataset in datasets
        for value in dataset["Date"].tolist()
    ]
    if not available_dates:
        raise ValueError("The selected tickers do not have intraday comparison data.")
    full_axis = pd.date_range(
        min(available_dates).floor("min"),
        max(available_dates).ceil("min"),
        freq="1min",
        name="Date",
    )
    aligned_datasets: list[pd.DataFrame] = []
    for dataset in datasets:
        indexed = dataset.drop_duplicates(subset=["Date"], keep="last").set_index("Date").sort_index()
        aligned_datasets.append(indexed.reindex(full_axis).reset_index())
    return aligned_datasets


def _align_us_intraday_datasets_on_full_sessions(
        datasets: list[pd.DataFrame],
        trading_days: list[object] | None = None,
) -> list[pd.DataFrame]:
    if not datasets:
        return []
    selected_days = sorted({
        pd.Timestamp(day).date()
        for day in (
            trading_days
            if trading_days is not None
            else [value for dataset in datasets for value in dataset["Date"].dt.date.tolist()]
        )
    })
    if not selected_days:
        raise ValueError("The selected tickers do not have intraday comparison data.")
    full_axis = pd.DatetimeIndex([
        timestamp
        for day in selected_days
        for timestamp in pd.date_range(
            f"{day.isoformat()} 09:30",
            f"{day.isoformat()} 15:59",
            freq="1min",
        )
    ], name="Date")
    aligned_datasets: list[pd.DataFrame] = []
    for dataset in datasets:
        indexed = dataset.drop_duplicates(subset=["Date"], keep="last").set_index("Date").sort_index()
        aligned_datasets.append(indexed.reindex(full_axis).reset_index())
    return aligned_datasets


def latest_common_complete_intraday_trading_day(
        datasets: list[pd.DataFrame],
        reference_end_date: pd.Timestamp | None = None,
        tickers: list[str] | None = None,
) -> object:
    if not datasets:
        raise ValueError("At least one dataset is required.")

    common_days: set[object] | None = None
    common_observed_days: set[object] | None = None
    ticker_values = tickers or [None] * len(datasets)
    for index, dataset in enumerate(datasets):
        bounded_dataset = dataset.copy()
        if reference_end_date is not None:
            bounded_dataset = bounded_dataset[bounded_dataset["Date"] <= pd.Timestamp(reference_end_date)].copy()
        ticker = ticker_values[index] if index < len(ticker_values) else None
        complete_days = _complete_intraday_trading_days(bounded_dataset, ticker)
        common_days = complete_days if common_days is None else common_days & complete_days
        observed_days = {
            market_trading_date_for_timestamp(value, ticker)
            for value in bounded_dataset["Date"].tolist()
        }
        common_observed_days = (
            observed_days
            if common_observed_days is None
            else common_observed_days & observed_days
        )

    if common_days:
        return max(common_days)
    if common_observed_days:
        # A newly listed security can legitimately start after the opening
        # bell, so its debut can never satisfy the normal full-session test.
        # Use the latest shared observed day and preserve the pre-listing
        # portion as empty data rather than rejecting the comparison.
        return max(common_observed_days)
    raise ValueError("The selected tickers do not share an intraday trading day.")


def shift_intraday_compare_axis_to_trading_date(
        dataset: pd.DataFrame,
        source_trading_date: object,
        target_trading_date: object,
) -> pd.DataFrame:
    """Move a reference intraday axis onto the displayed trading date without changing its geometry."""
    source_date = pd.to_datetime(source_trading_date, errors="coerce")
    target_date = pd.to_datetime(target_trading_date, errors="coerce")
    if pd.isna(source_date) or pd.isna(target_date):
        raise ValueError("Intraday comparison axis dates must be valid.")

    shifted = dataset.copy()
    parsed_dates = pd.to_datetime(shifted["Date"], errors="coerce")
    if parsed_dates.isna().any():
        raise ValueError("Intraday comparison axis contains an invalid timestamp.")
    day_offset = target_date.normalize() - source_date.normalize()
    shifted["Date"] = parsed_dates + day_offset
    return shifted


def filter_intraday_dataset_to_regular_session(dataset: pd.DataFrame) -> pd.DataFrame:
    regular_session = dataset[dataset["Date"].map(_is_regular_session_timestamp)].copy()
    return regular_session if not regular_session.empty else dataset.copy()


def latest_common_start(datasets: list[pd.DataFrame]) -> pd.Timestamp:
    if not datasets:
        raise ValueError("At least one dataset is required.")
    return max(pd.Timestamp(dataset["Date"].min()) for dataset in datasets)


def align_datasets_on_common_dates(dataset_a: pd.DataFrame, dataset_b: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    aligned = align_many_datasets_on_common_dates([dataset_a, dataset_b])
    return aligned[0], aligned[1]


def align_many_datasets_on_common_dates(datasets: list[pd.DataFrame]) -> list[pd.DataFrame]:
    if not datasets:
        return []
    common_dates = set(pd.to_datetime(datasets[0]["Date"], errors="coerce").dropna().tolist())
    for dataset in datasets[1:]:
        common_dates.intersection_update(
            pd.to_datetime(dataset["Date"], errors="coerce").dropna().tolist()
        )
    if not common_dates:
        raise ValueError("The selected tickers do not share any common trading dates.")
    common_axis = sorted(common_dates)
    return [
        dataset
        .drop_duplicates(subset=["Date"], keep="last")
        .set_index("Date")
        .reindex(common_axis)
        .rename_axis("Date")
        .reset_index()
        for dataset in datasets
    ]


def align_many_datasets_on_union_dates(datasets: list[pd.DataFrame]) -> list[pd.DataFrame]:
    if not datasets:
        return []
    union_dates = sorted({
        pd.Timestamp(value)
        for dataset in datasets
        for value in dataset["Date"].tolist()
    })
    if not union_dates:
        raise ValueError("The selected tickers do not have comparison data.")
    return [
        dataset
        .drop_duplicates(subset=["Date"], keep="last")
        .set_index("Date")
        .reindex(union_dates)
        .rename_axis("Date")
        .reset_index()
        for dataset in datasets
    ]


def align_many_intraday_datasets_on_common_dates(datasets: list[pd.DataFrame]) -> list[pd.DataFrame]:
    if not datasets:
        return []
    return align_many_datasets_on_common_dates(datasets)


def align_intraday_datasets_for_compare(
        datasets: list[pd.DataFrame],
        tickers: list[str] | None = None,
) -> list[pd.DataFrame]:
    ticker_values = tickers or [None] * len(datasets)
    selected_markets = {
        _market_for_ticker(ticker_values[index] if index < len(ticker_values) else None)
        for index in range(len(datasets))
    }
    if selected_markets == {"US"}:
        return _align_us_intraday_datasets_on_full_sessions(datasets)
    if len(selected_markets) <= 1:
        return align_many_intraday_datasets_on_common_dates(datasets)
    return _align_intraday_datasets_on_union_dates(datasets)


def build_compare_start_notice(effective_start: pd.Timestamp) -> str:
    return f"Comparison starts from {format_display_date(effective_start)}."


def build_period_shortfall_notice(
        requested_period: str,
        effective_start: pd.Timestamp,
) -> str:
    period_label = format_period_label(requested_period)
    return (
        f"Requested period {period_label} exceeds the shared trading history. "
        f"Using the latest available start date among the selected tickers: "
        f"{format_display_date(effective_start)}."
    )


def resolve_effective_period(
        requested_period: str,
        dataset_a: pd.DataFrame,
        dataset_b: pd.DataFrame,
) -> tuple[str, str | None]:
    return resolve_effective_period_for_datasets(requested_period, [dataset_a, dataset_b])


def resolve_effective_period_for_datasets(
        requested_period: str,
        datasets: list[pd.DataFrame],
) -> tuple[str, str | None]:
    if not datasets:
        raise ValueError("At least one dataset is required.")

    common_start = latest_common_start(datasets)
    common_end = min(dataset["Date"].max() for dataset in datasets)
    available_days = (common_end - common_start).days

    if requested_period == "max":
        earliest_listing = min(pd.Timestamp(dataset["Date"].min()) for dataset in datasets)
        if earliest_listing.normalize() < common_start.normalize():
            return "max", build_compare_start_notice(common_start)
        return "max", None

    requested_start = (common_end - PERIOD_OFFSETS[requested_period]).normalize()
    if requested_start >= common_start.normalize():
        return requested_period, None

    earliest_start = min(pd.Timestamp(dataset["Date"].min()) for dataset in datasets).normalize()
    if earliest_start <= requested_start:
        return requested_period, None

    if available_days <= 0:
        raise ValueError("The selected tickers do not have overlapping trading history.")

    return requested_period, build_period_shortfall_notice(
        requested_period,
        common_start,
    )


def slice_dataset_for_period(dataset: pd.DataFrame, period: str, reference_end_date: pd.Timestamp) -> pd.DataFrame:
    bounded_dataset = dataset[dataset["Date"] <= reference_end_date].copy()
    if bounded_dataset.empty:
        return dataset.tail(1).copy()
    if period == "max":
        return bounded_dataset

    if period == "1d":
        last_date = bounded_dataset["Date"].dt.date.max()
        return bounded_dataset[bounded_dataset["Date"].dt.date == last_date].copy()
    if period == "3d":
        unique_dates = sorted(bounded_dataset["Date"].dt.date.unique(), reverse=True)
        target_dates = unique_dates[:3]
        return bounded_dataset[bounded_dataset["Date"].dt.date.isin(target_dates)].copy()

    start_date = (reference_end_date - PERIOD_OFFSETS[period]).normalize()
    sliced = bounded_dataset[bounded_dataset["Date"] >= start_date].copy()
    return sliced if not sliced.empty else bounded_dataset.tail(1).copy()


def slice_datasets_for_compare_period(
        datasets: list[pd.DataFrame],
        period: str,
        reference_end_date: pd.Timestamp,
) -> list[pd.DataFrame]:
    if not datasets:
        raise ValueError("At least one dataset is required.")

    common_end = pd.Timestamp(reference_end_date)
    if period == "max":
        effective_start = latest_common_start(datasets).normalize()
    else:
        effective_start = (common_end - PERIOD_OFFSETS[period]).normalize()

    sliced_datasets: list[pd.DataFrame] = []
    for dataset in datasets:
        bounded_dataset = dataset[dataset["Date"] <= common_end].copy()
        if bounded_dataset.empty:
            sliced_datasets.append(dataset.tail(1).copy())
            continue
        trimmed = bounded_dataset[bounded_dataset["Date"] >= effective_start].copy()
        sliced_datasets.append(trimmed if not trimmed.empty else bounded_dataset.tail(1).copy())

    if period == "max":
        return align_many_datasets_on_common_dates(sliced_datasets)
    return align_many_datasets_on_union_dates(sliced_datasets)


def slice_intraday_datasets_for_compare_period(
        datasets: list[pd.DataFrame],
        period: str,
        reference_end_date: pd.Timestamp,
        tickers: list[str] | None = None,
) -> list[pd.DataFrame]:
    if not datasets:
        raise ValueError("At least one dataset is required.")

    ticker_values = tickers or [None] * len(datasets)
    prepared_datasets = [
        prepare_intraday_dataset_for_compare(
            dataset,
            ticker_values[index] if index < len(ticker_values) else None,
        )
        for index, dataset in enumerate(datasets)
    ]
    all_tickers_are_us = all(_market_for_ticker(ticker) == "US" for ticker in ticker_values[:len(datasets)])
    common_end = pd.Timestamp(reference_end_date) if all_tickers_are_us else max(
        dataset["Date"].max()
        for dataset in prepared_datasets
        if not dataset.empty
    )
    sliced_datasets: list[pd.DataFrame] = []
    target_trading_days: list[object] | None = None
    target_one_day: object | None = None
    common_market_local_days: set[object] | None = None
    if not all_tickers_are_us:
        for index, dataset in enumerate(prepared_datasets):
            ticker = ticker_values[index] if index < len(ticker_values) else None
            market_local_days = set(
                dataset["Date"].map(
                    lambda value, ticker=ticker: market_trading_date_for_timestamp(value, ticker)
                )
            )
            common_market_local_days = (
                market_local_days
                if common_market_local_days is None
                else common_market_local_days & market_local_days
            )
        if not common_market_local_days:
            raise ValueError("The selected tickers do not share a market-local trading date.")
    if period == "1d":
        if all_tickers_are_us:
            target_one_day = latest_common_complete_intraday_trading_day(prepared_datasets, common_end, ticker_values)
        else:
            common_complete_days: set[object] | None = None
            for index, dataset in enumerate(prepared_datasets):
                ticker = ticker_values[index] if index < len(ticker_values) else None
                complete_days = _complete_market_local_trading_days(dataset, ticker)
                common_complete_days = (
                    complete_days
                    if common_complete_days is None
                    else common_complete_days & complete_days
                )
            target_one_day = max(common_complete_days or common_market_local_days or set())
    elif not all_tickers_are_us:
        requested_day_count = 3 if period == "3d" else 5 if period == "1w" else 0
        if requested_day_count <= 0:
            raise ValueError(f"Unsupported intraday comparison period: {period}")
        target_trading_days = sorted(common_market_local_days or set())[-requested_day_count:]

    requested_day_count = 3 if period == "3d" else 5 if period == "1w" else 0
    if all_tickers_are_us and requested_day_count:
        common_complete_days: set[object] | None = None
        for index, dataset in enumerate(prepared_datasets):
            ticker = ticker_values[index] if index < len(ticker_values) else None
            bounded_dataset = dataset[dataset["Date"] <= common_end].copy()
            complete_days = _complete_intraday_trading_days(bounded_dataset, ticker)
            common_complete_days = (
                complete_days
                if common_complete_days is None
                else common_complete_days & complete_days
            )
        if common_complete_days:
            target_trading_days = sorted(common_complete_days)[-requested_day_count:]

    for index, dataset in enumerate(prepared_datasets):
        ticker = ticker_values[index] if index < len(ticker_values) else None
        bounded_dataset = dataset[dataset["Date"] <= common_end].copy()
        if bounded_dataset.empty:
            sliced_datasets.append(dataset.tail(1).copy())
            continue
        bounded_dataset = bounded_dataset.sort_values("Date")

        if period == "1d":
            if all_tickers_are_us:
                trading_dates = bounded_dataset["Date"].map(
                    lambda value, ticker=ticker: market_trading_date_for_timestamp(value, ticker)
                )
                trimmed = bounded_dataset[trading_dates == target_one_day].copy()
            else:
                trimmed = _slice_dataset_to_market_local_day(bounded_dataset, ticker, target_one_day)
                trimmed = _pad_dataset_to_market_session_close(trimmed, ticker)
        else:
            requested_day_count = 3 if period == "3d" else 5 if period == "1w" else 0
            if requested_day_count <= 0:
                raise ValueError(f"Unsupported intraday comparison period: {period}")
            if all_tickers_are_us and target_trading_days is None:
                trading_days = sorted({
                    market_trading_date_for_timestamp(value, ticker)
                    for value in bounded_dataset["Date"].tolist()
                })
                target_trading_days = trading_days[-requested_day_count:]
            selected_days = set(target_trading_days or [])
            selected_mask = bounded_dataset["Date"].map(
                lambda value, ticker=ticker, days=selected_days:
                    market_trading_date_for_timestamp(value, ticker) in days
            )
            trimmed = bounded_dataset[selected_mask].copy()
            in_session = trimmed["Date"].map(
                lambda value, ticker=ticker: _is_market_session_timestamp(pd.Timestamp(value), ticker)
            )
            trimmed = trimmed[in_session].copy()
            trimmed = _fill_intraday_market_session_gaps(trimmed, ticker)

        sliced_datasets.append(trimmed if not trimmed.empty else bounded_dataset.tail(1).copy())

    if all_tickers_are_us:
        # A newly listed security can begin trading after the opening bell and
        # has no legitimate bars before its first quote. Preserve the full
        # comparison axis and leave those pre-listing points empty instead of
        # collapsing every established constituent to the ADR's first minute.
        if period != "1d":
            return _align_us_intraday_datasets_on_full_sessions(
                sliced_datasets,
                target_trading_days,
            )
        first_dates = [pd.Timestamp(dataset["Date"].min()) for dataset in sliced_datasets if not dataset.empty]
        if first_dates and len(set(first_dates)) > 1:
            return _align_intraday_datasets_on_union_dates(sliced_datasets)
        return align_many_intraday_datasets_on_common_dates(sliced_datasets)
    if period == "1d":
        return _align_intraday_datasets_on_continuous_minutes(sliced_datasets)
    return _align_intraday_datasets_on_union_dates(sliced_datasets)


def _comparison_positions(
        ticker: str,
        dataset: pd.DataFrame,
        daily_history: pd.DataFrame,
        dividend_mode: str,
        baseline_index: object,
        intraday: bool,
) -> tuple[pd.Series, pd.Series]:
    """Return shares and cash per initial share for each visible observation."""
    shares = pd.Series(1.0, index=dataset.index)
    cash = pd.Series(0.0, index=dataset.index)
    if "Dividends" not in daily_history or not daily_history["Dividends"].gt(0).any():
        return shares, cash

    # Keep ex-dates that fall on another market's holiday, even if the shared
    # chart skips that day. A purchase on the first visible ex-date earns nothing.
    days = market_trading_dates_for_history(dataset, ticker) if intraday else dataset["Date"]
    actions = daily_history.loc[
        (daily_history["Date"] > days.loc[baseline_index])
        & (daily_history["Date"] <= days.max())
        & (daily_history["Dividends"] > 0),
        ["Date", "Dividends", "Close"],
    ].drop_duplicates("Date", keep="last").set_index("Date").sort_index()
    if actions.empty:
        return shares, cash

    payments = actions["Dividends"]
    if dividend_mode == "cash":
        accumulated = payments.cumsum().reindex(days, method="ffill", fill_value=0.0)
        return shares, accumulated.set_axis(dataset.index)

    if not actions["Close"].gt(0).all():
        raise ValueError(f"A positive ex-date close is required to reinvest distributions for {ticker}.")
    # The dividend is a receivable during the ex-session. Only later sessions
    # use shares purchased at that close, so no earlier bar sees a future price.
    factors = (1.0 + payments / actions["Close"]).cumprod()
    prior = factors.reindex(days - pd.Timedelta(days=1), method="ffill", fill_value=1.0)
    shares = prior.set_axis(dataset.index)
    return shares, shares * days.map(payments).fillna(0.0)


def build_series_payload(
        ticker: str,
        dataset: pd.DataFrame,
        color: str | None = None,
        *,
        glow: bool = True,
        daily_history: pd.DataFrame | None = None,
        dividend_mode: str = "price",
) -> SeriesPayload:
    quote_unit = resolve_quote_unit(
        ticker, provider_currency=dataset.attrs.get(PRICE_QUOTE_CURRENCY_ATTR),
    )
    has_intraday_timestamps = dataset["Date"].map(
        lambda value: pd.Timestamp(value).hour != 0 or pd.Timestamp(value).minute != 0
    ).any()
    has_ohlc_columns = all(column in dataset.columns for column in ("Open", "High", "Low", "Close"))
    has_intraday_ohlc = has_intraday_timestamps and has_ohlc_columns
    baseline_source = dataset["Open"] if has_intraday_ohlc else dataset["Close"]
    baseline_values = pd.to_numeric(baseline_source, errors="coerce").dropna()
    if baseline_values.empty:
        raise ValueError(f"The selected range does not contain usable price data for {ticker}.")
    baseline_price = float(baseline_values.iloc[0])
    close_values = pd.to_numeric(dataset["Close"], errors="coerce")
    position_values = close_values
    positions = None
    if daily_history is not None and dividend_mode in {"cash", "reinvest"}:
        positions = _comparison_positions(
            ticker, dataset, daily_history, dividend_mode, baseline_values.index[0], has_intraday_timestamps,
        )
        shares, cash = positions
        position_values = close_values * shares + cash
    normalized_returns = ((position_values / baseline_price) - 1.0) * 100.0
    candlestick_returns = None
    candlestick_prices = None
    ohlcv = None
    if has_ohlc_columns:
        has_volume = "Volume" in dataset.columns
        has_turnover = "Turnover" in dataset.columns
        has_synthetic = "Synthetic" in dataset.columns
        volume_values = dataset["Volume"] if has_volume else [None] * len(dataset)
        turnover_values = dataset["Turnover"] if has_turnover else [None] * len(dataset)
        synthetic_values = dataset["Synthetic"] if has_synthetic else [False] * len(dataset)
        ohlcv = []
        for timestamp, open_value, high_value, low_value, close_value, volume_value, turnover_value, synthetic_value in zip(
                dataset["Date"],
                dataset["Open"],
                dataset["High"],
                dataset["Low"],
                dataset["Close"],
                volume_values,
                turnover_values,
                synthetic_values,
        ):
            values = [open_value, high_value, low_value, close_value]
            row = {
                "t": pd.Timestamp(timestamp).strftime("%Y-%m-%d %H:%M"),
                "o": round(float(open_value), 4) if pd.notna(values).all() else None,
                "h": round(float(high_value), 4) if pd.notna(values).all() else None,
                "l": round(float(low_value), 4) if pd.notna(values).all() else None,
                "c": round(float(close_value), 4) if pd.notna(values).all() else None,
                "v": round(float(volume_value), 4) if has_volume and pd.notna(volume_value) else None,
                "synthetic": bool(synthetic_value) if has_synthetic and pd.notna(synthetic_value) else False,
            }
            if has_turnover:
                row["turnover"] = round(float(turnover_value), 6) if pd.notna(turnover_value) else None
            ohlcv.append(row)
    if has_intraday_ohlc:
        candlestick_returns = []
        candlestick_prices = []
        default_source = {
            "longbridge_extended": "longbridge",
            "longbridge_overnight": "longbridge",
            "yfinance_extended": "yfinance",
        }.get(dataset.attrs.get("market_data_source"), "")
        sources = dataset["QuoteSource"].tolist() if "QuoteSource" in dataset else None
        intervals = dataset["IntervalMinutes"].tolist() if "IntervalMinutes" in dataset else None
        has_volume = "Volume" in dataset.columns
        has_synthetic = "Synthetic" in dataset.columns
        volume_values = dataset["Volume"] if has_volume else [None] * len(dataset)
        synthetic_values = dataset["Synthetic"] if has_synthetic else [False] * len(dataset)
        for index, (open_value, high_value, low_value, close_value, volume_value, synthetic_value) in enumerate(zip(
                dataset["Open"],
                dataset["High"],
                dataset["Low"],
                dataset["Close"],
                volume_values,
                synthetic_values,
        )):
            is_synthetic = bool(synthetic_value) if pd.notna(synthetic_value) else False
            price_values = [open_value, high_value, low_value, close_value]
            if pd.isna(price_values).any():
                candlestick = {"x": index, "o": None, "h": None, "l": None, "c": None}
                price_candlestick = {"x": index, "o": None, "h": None, "l": None, "c": None}
                if has_volume:
                    candlestick["v"] = None
                    price_candlestick["v"] = None
                if has_synthetic:
                    candlestick["synthetic"] = is_synthetic
                    price_candlestick["synthetic"] = is_synthetic
                candlestick_returns.append(candlestick)
                candlestick_prices.append(price_candlestick)
                continue
            volume = float(volume_value) if pd.notna(volume_value) else None
            share_count = float(positions[0].iloc[index]) if positions is not None else 1.0
            cash_balance = float(positions[1].iloc[index]) if positions is not None else 0.0
            candlestick = {"x": index}
            for key, price in zip("ohlc", price_values, strict=True):
                value = float(price) * share_count + cash_balance
                candlestick[key] = round(((value / baseline_price) - 1.0) * 100.0, 4)
            price_candlestick = {
                "x": index,
                "o": round(float(open_value), 4),
                "h": round(float(high_value), 4),
                "l": round(float(low_value), 4),
                "c": round(float(close_value), 4),
            }
            if has_volume:
                candlestick["v"] = round(volume, 4) if volume is not None else None
                price_candlestick["v"] = round(volume, 4) if volume is not None else None
            if has_synthetic:
                candlestick["synthetic"] = is_synthetic
                price_candlestick["synthetic"] = is_synthetic
            row_source = sources[index] if sources else default_source
            if not is_synthetic and row_source in {"longbridge", "yfinance"}:
                metadata = {"source": row_source}
                if not volume or volume <= 0:
                    metadata["quote_only"] = True
                if intervals and intervals[index] == 5:
                    metadata["interval_minutes"] = 5
                price_candlestick.update(metadata)
                candlestick.update(metadata)
                ohlcv[index].update(metadata)
            candlestick_returns.append(candlestick)
            candlestick_prices.append(price_candlestick)
    return SeriesPayload(
        ticker=ticker.upper(),
        quote_currency=quote_unit.currency,
        ordinary_shares_per_unit=quote_unit.ordinary_shares_per_unit,
        dates=dataset["Date"].map(
            lambda value: format_display_datetime(value) if has_intraday_timestamps else format_display_date(value)
        ).tolist(),
        raw_dates=dataset["Date"].map(
            lambda value: pd.Timestamp(value).strftime("%Y-%m-%d %H:%M")
        ).tolist(),
        normalized_returns=[
            round(float(value), 4) if pd.notna(value) else None
            for value in normalized_returns.tolist()
        ],
        color=color,
        glow=glow,
        candlestick_returns=candlestick_returns,
        candlestick_prices=candlestick_prices,
        ohlcv=ohlcv,
        prices=[
            round(float(value), 4) if pd.notna(value) else None
            for value in close_values.tolist()
        ],
    )


def calculate_ttm_dividend_yield(
        dataset: pd.DataFrame,
        end_date: object | None = None,
) -> float | None:
    if dataset.empty or "Date" not in dataset.columns or "Close" not in dataset.columns or "Dividends" not in dataset.columns:
        return None

    prepared = dataset[["Date", "Close", "Dividends"]].copy()
    prepared["Date"] = pd.to_datetime(prepared["Date"], errors="coerce")
    prepared["Close"] = pd.to_numeric(prepared["Close"], errors="coerce")
    prepared["Dividends"] = pd.to_numeric(prepared["Dividends"], errors="coerce").fillna(0.0)
    prepared = prepared.dropna(subset=["Date", "Close"]).sort_values("Date")
    if prepared.empty:
        return None

    requested_end = pd.to_datetime(end_date, errors="coerce") if end_date is not None else pd.NaT
    cutoff_end = pd.Timestamp(requested_end) if pd.notna(requested_end) else pd.Timestamp(prepared["Date"].max())
    cutoff_end = cutoff_end.tz_localize(None) if cutoff_end.tzinfo is not None else cutoff_end
    bounded = prepared[prepared["Date"] <= cutoff_end].copy()
    if bounded.empty:
        return None

    close_price = float(bounded["Close"].iloc[-1])
    if close_price <= 0:
        return None

    cutoff_start = pd.Timestamp(bounded["Date"].iloc[-1]) - pd.DateOffset(years=1)
    trailing = bounded[(bounded["Date"] > cutoff_start) & (bounded["Date"] <= pd.Timestamp(bounded["Date"].iloc[-1]))]
    dividend_total = float(trailing["Dividends"].sum())
    return (dividend_total / close_price) * 100.0
