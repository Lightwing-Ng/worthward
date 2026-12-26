"""Read a bounded public ex-dividend table when the primary feed is unusable.

Code version: v1.0.1
"""

from __future__ import annotations

import math
import re
from urllib.error import HTTPError
from urllib.request import Request

from bs4 import BeautifulSoup
import pandas as pd

from app.infrastructure.runtime_network import open_scoped_network_url


_MAX_BYTES = 512 * 1024
_HEADERS = ["Ex-dividend date", "Payable date", "Dividend amount (change)"]


def digrin_cash_events(symbol: str, currency: str) -> dict[pd.Timestamp, float]:
    """Read declared cash per share, never a projected yield or a payable date."""
    if not re.fullmatch(r"[A-Z0-9]+(?:[.-][A-Z0-9]+)*", symbol):
        raise ValueError("Invalid distribution symbol.")
    url = f"https://www.digrin.com/stocks/detail/{symbol}/"
    request = Request(url, headers={"User-Agent": "Worthward/1.0", "Accept": "text/html"})
    try:
        with open_scoped_network_url(request, timeout=5.0) as response:
            if response.geturl() != url:
                raise ValueError("Unexpected distribution history destination.")
            raw = response.read(_MAX_BYTES + 1)
    except HTTPError as exc:
        exc.close()
        raise
    if len(raw) > _MAX_BYTES:
        raise ValueError("Distribution history exceeds the size limit.")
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
