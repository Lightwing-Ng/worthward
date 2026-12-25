"""Reconcile optional daily fields across quote and corporate-action providers.

Code version: v1.1.0
"""

from __future__ import annotations

import math

import pandas as pd

from app.core.markets.identity import PRICE_QUOTE_CURRENCY_ATTR, resolve_quote_unit


DAILY_FIELDS = ("Adj Close", "Dividends", "Stock Splits")


def missing_daily_dates(history: pd.DataFrame) -> pd.Series:
    """Find gaps in observed columns without widening legacy price-only refreshes."""
    fields = [field for field in DAILY_FIELDS if field in history]
    return history.loc[history[fields].isna().any(axis=1), "Date"]


def _compatible_quote_units(ticker: str, history: pd.DataFrame, reference: pd.DataFrame) -> bool:
    local = resolve_quote_unit(ticker, provider_currency=history.attrs.get(PRICE_QUOTE_CURRENCY_ATTR))
    remote = resolve_quote_unit(ticker, provider_currency=reference.attrs.get(PRICE_QUOTE_CURRENCY_ATTR))
    return not (local.currency and remote.currency and local.currency != remote.currency)


def fill_daily_fields(
        ticker: str,
        history: pd.DataFrame,
        reference: pd.DataFrame,
) -> pd.DataFrame:
    """Fill only unknown values on matched dates, quote units, and share bases."""
    if history.empty or reference.empty or not {"Date", "Close"}.issubset(reference):
        return history
    if not _compatible_quote_units(ticker, history, reference):
        return history

    # Different feeds can round the same unadjusted price differently. Never
    # transfer a factor across a stock split, currency conversion, or unit change.
    unique = reference.loc[~reference["Date"].duplicated(keep=False)].set_index("Date")
    aligned = unique.reindex(history["Date"]).set_axis(history.index)
    local = history["Close"]
    remote = pd.to_numeric(aligned["Close"], errors="coerce")
    matches = (
        ~history["Date"].duplicated(keep=False)
        & local.gt(0) & local.lt(math.inf)
        & remote.gt(0) & remote.lt(math.inf)
        & (remote - local).abs().le(local * 1e-6)
    )
    result = history
    for field in DAILY_FIELDS:
        if field not in aligned:
            continue
        values = pd.to_numeric(aligned[field], errors="coerce")
        eligible = matches & values.lt(math.inf) & (values.gt(0) if field == "Adj Close" else values.ge(0))
        if field in history:
            eligible &= history[field].isna()
        if not eligible.any():
            continue
        if result is history:
            result = history.copy()
        if field not in result:
            result[field] = float("nan")
        elif pd.api.types.is_integer_dtype(result[field].dtype):
            # All-zero cash histories can arrive as nullable integers.
            result[field] = result[field].astype("float64")
        result.loc[eligible, field] = values[eligible].astype("float64")
    return result


def merge_daily_history(
        ticker: str,
        history: pd.DataFrame,
        incoming: pd.DataFrame,
        *,
        replace_overlap: bool,
) -> pd.DataFrame:
    """Accept new sessions without downgrading richer provider observations."""
    incoming = incoming.loc[~incoming["Date"].duplicated(keep=False)]
    if incoming.empty:
        return history
    if not _compatible_quote_units(ticker, history, incoming):
        raise ValueError(f"Cannot merge {ticker} daily prices in different quote units.")
    if replace_overlap:
        prior = history.drop_duplicates("Date", keep="last").set_index("Date")
        aligned = prior.reindex(incoming["Date"]).set_axis(incoming.index)
        # A quote-only fallback may overlap a complete bar. Keep the original
        # bar intact instead of replacing prices while losing its actions.
        retain = incoming["Date"].isin(history.loc[history["Date"].duplicated(keep=False), "Date"])
        for field in DAILY_FIELDS:
            if field in aligned:
                absent = incoming[field].isna() if field in incoming else True
                retain |= aligned[field].notna() & absent
                if field != "Adj Close" and field in incoming:
                    retain |= aligned[field].gt(0) & incoming[field].eq(0)
        updates = incoming.loc[~retain]
        if not updates.empty:
            history = history.loc[~history["Date"].isin(updates["Date"])]
            incoming = incoming.copy()
            for field in ("Open", "High", "Low", "Volume", "Turnover"):
                if field in aligned:
                    incoming[field] = incoming[field].fillna(aligned[field]) if field in incoming else aligned[field]

    supplemented = fill_daily_fields(ticker, history, incoming)
    additions = incoming.loc[~incoming["Date"].isin(history["Date"])]
    if additions.empty:
        return supplemented
    merged = pd.concat([supplemented, additions], ignore_index=True).sort_values("Date", ignore_index=True)
    merged.attrs.update({**history.attrs, **incoming.attrs})
    return merged
