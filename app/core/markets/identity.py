"""Dependency-neutral ticker market identity helpers.

Code version: v1.4.0
"""

from __future__ import annotations

from dataclasses import dataclass


MARKET_SUFFIXES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("HK", (".HK",)),
    ("KR", (".KS", ".KQ")),
    ("JP", (".T", ".JP")),
    ("CN", (".SH", ".SS", ".SZ")),
    ("SG", (".SG", ".SI")),
    ("UK", (".L",)),
    ("AU", (".AX",)),
    ("CA", (".TO", ".V", ".NE", ".CN", ".CA")),
    (
        "EU",
        (
            ".PA",
            ".AS",
            ".BR",
            ".MI",
            ".MC",
            ".DE",
            ".F",
            ".HM",
            ".BE",
            ".DU",
            ".MU",
            ".HA",
            ".SW",
            ".VI",
            ".ST",
            ".CO",
            ".OL",
            ".IR",
            ".WA",
        ),
    ),
    ("FI", (".HE",)),
    ("IN", (".NS", ".BO")),
    ("TW", (".TW", ".TWO")),
    ("MY", (".KL",)),
    ("TH", (".BK",)),
    ("ID", (".JK",)),
    ("NZ", (".NZ",)),
    ("BR", (".SA",)),
    ("AR", (".BA",)),
    ("LATAM", (".MX",)),
    ("TR", (".IS",)),
    ("IL", (".TA",)),
    ("SA", (".SR", ".SE")),
    ("ZA", (".JO",)),
    ("QA", (".QA",)),
)

# Retained alias for existing private consumers of the suffix table.
_MARKET_SUFFIXES = MARKET_SUFFIXES

MARKET_TIMEZONES = {
    "US": "America/New_York",
    "HK": "Asia/Hong_Kong",
    "KR": "Asia/Seoul",
    "JP": "Asia/Tokyo",
    "CN": "Asia/Shanghai",
    "UK": "Europe/London",
    "SG": "Asia/Singapore",
    "AU": "Australia/Sydney",
    "CA": "America/Toronto",
    "EU": "Europe/Paris",
    "FI": "Europe/Helsinki",
    "IN": "Asia/Kolkata",
    "TW": "Asia/Taipei",
    "MY": "Asia/Kuala_Lumpur",
    "TH": "Asia/Bangkok",
    "ID": "Asia/Jakarta",
    "NZ": "Pacific/Auckland",
    "BR": "America/Sao_Paulo",
    "AR": "America/Argentina/Buenos_Aires",
    "LATAM": "America/Mexico_City",
    "TR": "Europe/Istanbul",
    "IL": "Asia/Jerusalem",
    "SA": "Asia/Riyadh",
    "ZA": "Africa/Johannesburg",
    "QA": "Asia/Qatar",
}


def infer_ticker_market(ticker: object) -> str:
    """Return the canonical market family inferred from a ticker suffix."""
    normalized = str(ticker or "").strip().upper()
    for market, suffixes in MARKET_SUFFIXES:
        if normalized.endswith(suffixes):
            return market
    return "US"


def market_timezone_for_ticker(ticker: object) -> str:
    """Return the canonical IANA timezone for a ticker's inferred market."""
    return MARKET_TIMEZONES[infer_ticker_market(ticker)]


PRICE_QUOTE_CURRENCY_ATTR = "price_quote_currency"
_MINOR_QUOTE_CURRENCIES = {
    "EUC": "EUR",
    "GBX": "GBP",
    "USC": "USD",
    "ZAC": "ZAR",
}

# HSBC's security listings and depositary ratio are published in its Investor FAQs.
# Its Schedule TO uses pence for the London ordinary-share price.
_HSBC_QUOTE_UNITS = {
    "HSBA.L": ("GBX", 1),
    "5.HK": ("HKD", 1),
    "HSBC": ("USD", 5),
}


@dataclass(frozen=True)
class QuoteUnit:
    """The price's native unit and its relationship to currency and ordinary shares."""

    currency: str | None
    ordinary_shares_per_unit: int | None

    @property
    def major_currency(self) -> str | None:
        return _MINOR_QUOTE_CURRENCIES.get(self.currency, self.currency)

    @property
    def major_units_per_quote_unit(self) -> float:
        return 0.01 if self.currency in _MINOR_QUOTE_CURRENCIES else 1.0


def normalize_quote_currency(value: object) -> str | None:
    """Normalize provider codes without treating Yahoo's GBp as pounds."""
    code = str(value or "").strip()
    if code == "GBp":
        return "GBX"
    if len(code) == 3 and code.isascii() and code.isalpha():
        return code.upper()
    return None


def resolve_quote_unit(ticker: object, *, provider_currency: object = None) -> QuoteUnit:
    """Use quote evidence first, with verified listing metadata for legacy data."""
    normalized = str(ticker or "").strip().upper().removesuffix(".US")
    symbol, separator, market = normalized.rpartition(".")
    if separator and market == "HK" and symbol.isdigit():
        normalized = f"{int(symbol)}.HK"
    known_currency, ordinary_shares = _HSBC_QUOTE_UNITS.get(normalized, (None, None))
    return QuoteUnit(
        normalize_quote_currency(provider_currency) or known_currency,
        ordinary_shares,
    )
