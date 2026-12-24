"""Read-only checks for missing US ETF cash distributions in Return comparison.

Code version: v1.0.0
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from functools import lru_cache
from http.client import HTTPException
import json
import logging
import math
import re
from time import monotonic
from urllib.error import URLError
from urllib.request import Request

import pandas as pd

from app.core.markets.identity import PRICE_QUOTE_CURRENCY_ATTR
from app.infrastructure.connectivity import is_remote_market_access_disabled
from app.infrastructure.runtime_network import open_scoped_network_url

LOGGER = logging.getLogger(__name__)
_RESPONSE_LIMIT = 256 * 1024
_CACHE_SECONDS = 900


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
    for row in rows:
        if not isinstance(row, dict) or row.get("type") != "Cash" or row.get("currency") != "USD":
            continue
        try:
            day = pd.Timestamp(datetime.strptime(row["exOrEffDate"], "%m/%d/%Y"))
            amount = float(str(row["amount"]).removeprefix("$"))
        except (KeyError, ValueError, TypeError, OverflowError):
            continue
        if not math.isfinite(amount) or amount <= 0:
            continue
        if day in events:
            ambiguous.add(day)
        events[day] = amount
    return {day: amount for day, amount in events.items() if day not in ambiguous}


@lru_cache(maxsize=128)
def _nasdaq_events(ticker: str, cache_window: int) -> dict[pd.Timestamp, float]:
    """Use a bounded in-memory cache. No provider data is written to the market store."""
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
        except (TimeoutError, URLError) as exc:
            if attempt or not isinstance(getattr(exc, "reason", exc), TimeoutError):
                raise
    if len(raw) > _RESPONSE_LIMIT:
        raise ValueError("Nasdaq distribution response exceeds the size limit.")
    payload = json.loads(raw)
    return _cash_events(payload) if isinstance(payload, dict) else {}


def _supplement(ticker: str, history: pd.DataFrame) -> pd.DataFrame:
    try:
        events = _nasdaq_events(ticker, int(monotonic() // _CACHE_SECONDS))
    except (HTTPException, OSError, ValueError) as exc:
        LOGGER.info("Nasdaq distribution check unavailable for %s: %s", ticker, type(exc).__name__)
        return history
    if not events:
        return history

    # Nasdaq's per-share amounts can have more decimals than the local feed.
    # Require two matching earlier ex-dates on the same share basis before filling a gap.
    days = history["Date"]
    last_split = days[history["Stock Splits"].fillna(0).ne(0)].max()
    local = history.set_index("Date")["Dividends"]
    recorded_days = local.index[local.gt(0)]
    matched = 0
    additions = {}
    for day, amount in sorted(events.items()):
        if day not in local.index or day <= last_split:
            continue
        recorded = local.at[day]
        if pd.isna(recorded):
            continue
        if recorded != 0:
            matched = matched + 1 if abs(recorded - amount) <= 0.0005 else 0
        # Avoid counting a date-shifted payment twice, including across a weekend.
        elif matched >= 2 and not (abs(recorded_days - day) <= pd.Timedelta(days=3)).any():
            additions[day] = amount
    if not additions:
        return history
    result = history.copy()
    result["Dividends"] = days.map(additions).fillna(history["Dividends"])
    result.attrs["nasdaq_distribution_dates"] = [day.date().isoformat() for day in additions]
    return result


def supplement_etf_distributions(histories: dict[str, pd.DataFrame]) -> dict[str, pd.DataFrame]:
    """Check eligible symbols concurrently and retain local evidence on failure."""
    if is_remote_market_access_disabled():
        return histories
    eligible = [
        ticker for ticker, history in histories.items()
        if re.fullmatch(r"[A-Z]{1,5}", ticker)
        and history.attrs.get(PRICE_QUOTE_CURRENCY_ATTR, "USD") == "USD"
        and history.attrs.get("stock_split_actions_authoritative", True)
        and {"Date", "Dividends", "Stock Splits"}.issubset(history)
        and history["Date"].is_unique
        and history["Dividends"].gt(0).sum() >= 2
    ]
    if not eligible:
        return histories
    with ThreadPoolExecutor(max_workers=min(5, len(eligible))) as pool:
        checked = pool.map(lambda symbol: _supplement(symbol, histories[symbol]), eligible)
        return {**histories, **dict(zip(eligible, checked, strict=True))}
