"""Read-only checks for missing cash distributions in Return comparison.

Code version: v1.2.0
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime
from functools import lru_cache
from http.client import HTTPException
import json
import logging
import math
import re
from threading import Lock
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.request import Request

import pandas as pd

from app.core.markets.identity import PRICE_QUOTE_CURRENCY_ATTR, infer_ticker_market, resolve_quote_unit
from app.infrastructure.connectivity import is_remote_market_access_disabled
from app.infrastructure.dividend_history import digrin_cash_events
from app.infrastructure.runtime_network import open_scoped_network_url

LOGGER = logging.getLogger(__name__)
_RESPONSE_LIMIT = 256 * 1024
_CACHE_SECONDS = 900
_STALE_SECONDS = 24 * 60 * 60


def _cash_events(payload: dict) -> dict[pd.Timestamp, float]:
    status = payload.get("status")
    if isinstance(status, dict) and status.get("rCode") != 200:
        return {}
    data = payload.get("data")
    table = data.get("dividends") if isinstance(data, dict) else None
    rows = table.get("rows") if isinstance(table, dict) else None
    if not isinstance(rows, list):
        return {}
    events = {}
    ambiguous = set()
    invalid_amounts = set()
    for row in rows:
        if not isinstance(row, dict) or row.get("type") != "Cash" or row.get("currency") != "USD":
            continue
        try:
            day = pd.Timestamp(datetime.strptime(row["exOrEffDate"], "%m/%d/%Y"))
        except (KeyError, ValueError, TypeError, OverflowError):
            continue
        try:
            amount = float(str(row["amount"]).removeprefix("$"))
        except (KeyError, ValueError, TypeError, OverflowError):
            invalid_amounts.add(day)
            continue
        if not math.isfinite(amount) or amount <= 0:
            invalid_amounts.add(day)
            continue
        if day in events:
            ambiguous.add(day)
        events[day] = amount
    # A malformed or conflicting payment interrupts the consecutive match chain.
    breaks = ambiguous | (invalid_amounts - events.keys())
    if not breaks:
        return events
    cutoff = max(breaks)
    return {day: amount for day, amount in events.items() if day > cutoff}


def _nasdaq_events(ticker: str) -> dict[pd.Timestamp, float]:
    request = Request(
        f"https://api.nasdaq.com/api/quote/{ticker}/dividends?assetclass=etf",
        headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"},
    )
    # urllib may wrap a connection timeout in URLError. Retry a timeout once,
    # without retrying HTTP errors or rejected responses.
    for attempt in range(2):
        try:
            with open_scoped_network_url(request, timeout=3.0) as response:
                raw = response.read(_RESPONSE_LIMIT + 1)
            break
        except HTTPError as exc:
            exc.close()
            raise
        except (TimeoutError, URLError) as exc:
            if attempt or not isinstance(getattr(exc, "reason", exc), TimeoutError):
                raise
    if len(raw) > _RESPONSE_LIMIT:
        raise ValueError("Nasdaq distribution response exceeds the size limit.")
    payload = json.loads(raw)
    if not isinstance(payload, dict):
        raise ValueError("Invalid Nasdaq distribution response.")
    data = payload.get("data")
    if isinstance(data, dict) and data.get("symbol", ticker) != ticker:
        raise ValueError("Nasdaq distribution symbol mismatch.")
    return _cash_events(payload)


@dataclass(frozen=True)
class DistributionCheck:
    history: pd.DataFrame
    source: str
    provisional: bool = False


@dataclass
class _Snapshot:
    """Retain only verified events. Never share a caller's mutable price frame."""

    lock: Lock = field(default_factory=Lock)
    events: dict[pd.Timestamp, float] = field(default_factory=dict)
    source: str = ""
    received: float = 0.0


@lru_cache(maxsize=128)
def _snapshot(symbol: str, currency: str) -> _Snapshot:
    return _Snapshot()


def _reconcile(
    history: pd.DataFrame, events: dict[pd.Timestamp, float], source: str,
    window: tuple[pd.Timestamp, pd.Timestamp],
) -> pd.DataFrame | None:
    """Check both the share basis and coverage, including on cache hits."""
    if not events:
        return None
    days = history["Date"]
    last_split = days[history["Stock Splits"].ne(0)].max()
    local = history.set_index("Date")["Dividends"]
    recorded = local.index[local.gt(0)]
    earliest = days.min()
    start, end = window
    matched = 0
    additions = {}
    # Walk both timelines so a provider that skips a local payment cannot
    # use older matches to establish the basis for a newly reported amount.
    for day in sorted(events.keys() | set(recorded)):
        if day < earliest or day > end or day <= last_split:
            continue
        # Matches outside the window can establish a basis. Later payments
        # cannot certify an unresolved gap inside the return or yield window.
        if day not in events or day not in local.index:
            if day > start:
                return None
            matched = 0
            continue
        amount = events[day]
        current = local.at[day]
        if pd.notna(current) and current != 0:
            matched = matched + 1 if abs(current - amount) <= 0.0005000001 else 0
            if not matched and day > start:
                return None
            continue
        if matched < 2 or (abs(recorded - day) <= pd.Timedelta(days=3)).any():
            if day > start:
                return None
            matched = 0
            continue
        if additions and day - max(additions) <= pd.Timedelta(days=3):
            return None
        additions[day] = amount
    if matched < 2:
        return None
    if not additions:
        # A response echoing only older local payments can be truncated.
        # Recheck this condition on cache hits when the requested end advances.
        if source == "nasdaq" and max(events) < end:
            return None
        return history
    result = history.copy()
    result["Dividends"] = days.map(additions).fillna(history["Dividends"])
    result.attrs[f"{source}_distribution_dates"] = [day.date().isoformat() for day in additions]
    return result


def _verify(
    symbol: str, currency: str, history: pd.DataFrame,
    window: tuple[pd.Timestamp, pd.Timestamp],
) -> DistributionCheck:
    snapshot = _snapshot(symbol, currency)
    with snapshot.lock:
        age = monotonic() - snapshot.received
        cached = (
            _reconcile(history, snapshot.events, snapshot.source, window)
            if snapshot.events and age < _STALE_SECONDS else None
        )
        if cached is not None and age < _CACHE_SECONDS:
            return DistributionCheck(cached, snapshot.source)

        sources = ["digrin"]
        if currency == "USD" and re.fullmatch(r"[A-Z]{1,5}", symbol):
            sources.insert(0, "nasdaq")
        for source in sources:
            try:
                events = _nasdaq_events(symbol) if source == "nasdaq" else digrin_cash_events(symbol, currency)
            except (HTTPException, OSError, ValueError) as exc:
                LOGGER.info("Distribution check failed for %s via %s (%s).", symbol, source, type(exc).__name__)
                continue
            verified = _reconcile(history, events, source, window)
            if verified is None:
                continue
            if cached is not None and (cached["Dividends"].gt(0) & ~verified["Dividends"].gt(0)).any():
                # Never downgrade a verified payment on a truncated refresh.
                continue
            snapshot.events = events.copy()
            snapshot.source = source
            snapshot.received = monotonic()
            return DistributionCheck(verified, source)
        if cached is not None:
            return DistributionCheck(cached, "cached", provisional=True)
        return DistributionCheck(history, "local", provisional=True)


def check_distributions(
    histories: dict[str, pd.DataFrame],
    *,
    windows: dict[str, tuple[pd.Timestamp, pd.Timestamp]] | None = None,
) -> dict[str, DistributionCheck]:
    """Validate distributions independently for each comparison instrument."""
    offline = is_remote_market_access_disabled()

    def check(ticker: str) -> DistributionCheck:
        history = histories[ticker]
        if "Dividends" not in history or history.empty:
            return DistributionCheck(history, "unavailable", provisional=True)
        paid = history["Dividends"].gt(0).sum()
        if not paid:
            # An explicitly reported zero is different from a missing field.
            return DistributionCheck(history, "local", provisional=not history["Dividends"].eq(0).fillna(False).all())
        symbol = ticker.upper().removesuffix(".US")
        raw_currency = history.attrs.get(PRICE_QUOTE_CURRENCY_ATTR)
        currency = resolve_quote_unit(symbol, provider_currency=raw_currency).currency
        if infer_ticker_market(symbol) == "US":
            if raw_currency is None and "." not in symbol:
                currency = "USD"
            elif currency != "USD":
                return DistributionCheck(history, "local", provisional=True)
        if (
            offline or not currency
            or not re.fullmatch(r"[A-Z0-9]+(?:[.-][A-Z0-9]+)*", symbol)
            or not history.attrs.get("stock_split_actions_authoritative", True)
            or not {"Date", "Stock Splits"}.issubset(history)
            or not history["Date"].is_unique or history["Date"].isna().any()
            or history["Stock Splits"].isna().any()
            or paid < 2
        ):
            return DistributionCheck(history, "local", provisional=True)
        window = windows.get(ticker) if windows else None
        if window is None:
            window = (history["Date"].min() - pd.Timedelta(days=1), history["Date"].max())
        return _verify(symbol, currency, history, window)

    if not histories:
        return {}
    with ThreadPoolExecutor(max_workers=min(5, len(histories))) as pool:
        return dict(zip(histories, pool.map(check, histories), strict=True))
