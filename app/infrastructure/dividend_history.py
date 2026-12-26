"""Read bounded public distribution histories through the verified network client.

Code version: v1.1.0
"""

from __future__ import annotations

import json
import math
import re
from urllib.error import HTTPError, URLError
from urllib.request import Request

from bs4 import BeautifulSoup
import pandas as pd

from app.infrastructure.runtime_network import open_scoped_network_url


_NASDAQ_MAX_BYTES = 256 * 1024
_DIGRIN_MAX_BYTES = 512 * 1024
_HEADERS = ["Ex-dividend date", "Payable date", "Dividend amount (change)"]


def _read_history(url: str, *, accept: str, timeout: float, limit: int) -> bytes:
    # A bare Mozilla token can stall before the first response byte on Nasdaq.
    request = Request(url, headers={"User-Agent": "Worthward/1.0", "Accept": accept})
    try:
        with open_scoped_network_url(request, timeout=timeout) as response:
            # Nasdaq does not always include the requested symbol in the JSON.
            if response.geturl() != url:
                raise ValueError("Unexpected distribution history destination.")
            raw = response.read(limit + 1)
    except HTTPError as exc:
        exc.close()
        raise
    if len(raw) > limit:
        raise ValueError("Distribution history exceeds the size limit.")
    return raw


def _nasdaq_payload(symbol: str, asset_class: str) -> dict:
    url = f"https://api.nasdaq.com/api/quote/{symbol}/dividends?assetclass={asset_class}"
    raw = _read_history(url, accept="application/json", timeout=3.0, limit=_NASDAQ_MAX_BYTES)
    payload = json.loads(raw)
    if not isinstance(payload, dict):
        raise ValueError("Invalid Nasdaq distribution response.")
    data = payload.get("data")
    if isinstance(data, dict) and data.get("symbol", symbol) != symbol:
        raise ValueError("Nasdaq distribution symbol mismatch.")
    return payload


def nasdaq_dividend_history(symbol: str) -> dict:
    """Allow at most two requests, including any transport retry or class change."""
    if not re.fullmatch(r"[A-Z]{1,5}", symbol):
        raise ValueError("Invalid Nasdaq distribution symbol.")
    try:
        payload = _nasdaq_payload(symbol, "etf")
    except URLError as exc:
        # urllib wraps connect/send timeouts. A direct read timeout means the
        # request already went out, so proceed to independent verification.
        if isinstance(exc, HTTPError) or not isinstance(exc.reason, TimeoutError):
            raise
        return _nasdaq_payload(symbol, "etf")

    # Nasdaq reports an unknown symbol in this asset class inside HTTP 200.
    # Empty histories, outages and unrelated errors do not establish a class.
    match payload.get("status"):
        case {"rCode": 400, "bCodeMessage": [{"code": 1001}]} if payload.get("data") is None:
            return _nasdaq_payload(symbol, "stocks")
    return payload


def digrin_cash_events(symbol: str, currency: str) -> dict[pd.Timestamp, float]:
    """Read declared cash per share, never a projected yield or a payable date."""
    if not re.fullmatch(r"[A-Z0-9]+(?:[.-][A-Z0-9]+)*", symbol):
        raise ValueError("Invalid distribution symbol.")
    url = f"https://www.digrin.com/stocks/detail/{symbol}/"
    raw = _read_history(url, accept="text/html", timeout=5.0, limit=_DIGRIN_MAX_BYTES)
    soup = BeautifulSoup(raw.decode("utf-8"), "html.parser")
    if not soup.title or f"({symbol}) dividends" not in soup.title.get_text(strip=True):
        raise ValueError("Distribution history symbol mismatch.")
    for table in soup.select("table"):
        headers = [cell.get_text(strip=True) for cell in table.select("thead th")]
        if headers[:3] != _HEADERS:
            continue
        events = {}
        ambiguous = set()
        for row in table.select("tbody tr"):
            cells = row.find_all("td", recursive=False)
            if len(cells) < 3:
                raise ValueError("Incomplete distribution row.")
            day = cells[0].get_text(strip=True)
            cash = cells[2].get_text(" ", strip=True).split("(", 1)[0].strip()
            match = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?) ([A-Z]{3})", cash)
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) or not match or match[2] != currency:
                raise ValueError("Invalid ex-date, cash amount or currency.")
            date = pd.Timestamp(day)
            amount = float(match[1])
            if not math.isfinite(amount) or amount <= 0:
                raise ValueError("Ambiguous distribution history.")
            if date in events:
                ambiguous.add(date)
            events[date] = amount
        if events:
            if not ambiguous:
                return events
            cutoff = max(ambiguous)
            if max(events) == cutoff:
                raise ValueError("Ambiguous latest distribution.")
            # Matching payments before a conflict cannot validate later amounts.
            return {day: amount for day, amount in events.items() if day > cutoff}
    raise ValueError("No distribution history available.")
