"""Return comparison entitlement, price integrity, and supplemental distributions.

Code version: v1.2.1
"""

from __future__ import annotations

from io import BytesIO
import json
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.response import addinfourl

import pandas as pd
import pytest

from app.core.markets.identity import PRICE_QUOTE_CURRENCY_ATTR
from app.infrastructure import dividend_history
from app.services.analysis.comparisons import build_series_payload, calculate_ttm_dividend_yield
from app.services.market import comparison_distributions as distributions
from tests.factories.market import close_frame_for_dates, ohlc_frame_for_dates


def test_only_entitled_distributions_survive_alignment_and_leading_gaps() -> None:
    history = close_frame_for_dates(
        ["2026-01-02", "2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"],
        [104, 100, 80, 110, 105],
        dividends=[4, 5, 8, 3, 25],
    )
    # The first common close is 5 Jan 2026. A holiday hides the next ex-date.
    visible = history.loc[[0, 1, 3]].copy()
    visible.loc[0, "Close"] = float("nan")
    for mode, ending in (("price", 10), ("cash", 21), ("reinvest", 24.3)):
        series = build_series_payload("QQQ", visible, daily_history=history, dividend_mode=mode)
        assert series.normalized_returns == [None, 0, ending]
        assert series.prices == [None, 100, 110]


def test_intraday_returns_accrue_once_and_reinvest_after_the_ex_date_close() -> None:
    history = close_frame_for_dates(
        ["2026-01-05", "2026-01-06", "2026-01-07"], [100, 102, 103], dividends=[12, 10.2, 0],
    )
    bars = ohlc_frame_for_dates("QQQ", [
        "2026-01-05 15:59", "2026-01-06 09:30", "2026-01-06 15:59", "2026-01-07 09:30",
    ])
    for mode, last_value in (("cash", 113.2), ("reinvest", 113.3)):
        series = build_series_payload("QQQ", bars, daily_history=history, dividend_mode=mode)
        assert series.prices == [100, 101, 102, 103]
        expected = [round((value / 99.5 - 1) * 100, 4) for value in [100, 111.2, 112.2, last_value]]
        assert series.normalized_returns == expected
        assert [bar["c"] for bar in series.candlestick_returns] == expected
        assert series.candlestick_returns[1]["o"] == round((110.7 / 99.5 - 1) * 100, 4)
        assert series.candlestick_prices[1]["o"] == series.ohlcv[1]["o"] == 100.5


def test_only_unambiguous_positive_usd_cash_ex_dates_are_accepted() -> None:
    row = {"exOrEffDate": "02/18/2026", "paymentDate": "02/20/2026", "type": "Cash",
           "currency": "USD", "amount": "$0.5566"}
    rows = [
        row, {}, None, {**row, "currency": "CAD"}, {**row, "type": "Stock"},
        {**row, "exOrEffDate": "bad date"}, {**row, "amount": "NaN"},
        {**row, "amount": "Infinity"}, {**row, "amount": "$0"},
        {**row, "exOrEffDate": "01/18/2026"}, {**row, "exOrEffDate": "01/18/2026", "amount": "$0.5"},
    ]
    assert distributions._cash_events({"data": {"dividends": {"rows": rows}}}) == {
        pd.Timestamp("2026-02-18"): 0.5566,
    }
    assert distributions._cash_events({"data": {"dividends": {"rows": [*rows, row]}}}) == {}
    assert distributions._cash_events({"data": None}) == {}
    assert distributions._cash_events({"status": {"rCode": 400}, "data": {"dividends": {"rows": rows}}}) == {}


@pytest.fixture(autouse=True)
def isolated_snapshots():
    distributions._snapshot.cache_clear()
    yield
    distributions._snapshot.cache_clear()


def _nasdaq_response(symbol, payload, asset_class="etf"):
    url = f"https://api.nasdaq.com/api/quote/{symbol}/dividends?assetclass={asset_class}"
    raw = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
    return addinfourl(BytesIO(raw), {}, url)


@pytest.mark.parametrize("symbol", ["QQQ", "QQQI", "A", "ABCDE"])
def test_nasdaq_identifies_the_application_on_both_connection_attempts(symbol):
    rows = [{"exOrEffDate": "03/18/2026", "type": "Cash", "currency": "USD", "amount": "$0.5566"}]
    response = _nasdaq_response(symbol, {"status": {"rCode": 200}, "data": {"dividends": {"rows": rows}}})
    with patch.object(dividend_history, "open_scoped_network_url", side_effect=[
        URLError(TimeoutError()), response,
    ]) as provider:
        assert distributions._nasdaq_events(symbol) == {pd.Timestamp("2026-03-18"): 0.5566}
    assert response.closed
    assert provider.call_count == 2
    for call in provider.call_args_list:
        request = call.args[0]
        assert request.full_url == response.geturl()
        assert request.get_header("User-agent") == "Worthward/1.0"
        assert request.get_header("Accept") == "application/json"
        assert call.kwargs["timeout"] == 3.0


@pytest.mark.parametrize("payload, message", [
    (b" " * (256 * 1024 + 1), "size limit"),
    ({"data": {"symbol": "OTHER"}}, "symbol mismatch"),
    ([], "Invalid Nasdaq"),
])
def test_rejected_nasdaq_payload_never_retries_or_changes_class(payload, message):
    response = _nasdaq_response("XYZ", payload)
    with patch.object(dividend_history, "open_scoped_network_url", return_value=response) as provider:
        with pytest.raises(ValueError, match=message):
            distributions._nasdaq_events("XYZ")
    provider.assert_called_once()
    assert response.closed


def test_nasdaq_requires_original_url_even_if_the_body_omits_the_symbol():
    response = _nasdaq_response("OTHER", {"data": {"dividends": {"rows": []}}})
    with patch.object(dividend_history, "open_scoped_network_url", return_value=response) as provider:
        with pytest.raises(ValueError, match="destination"):
            distributions._nasdaq_events("XYZ")
    provider.assert_called_once()
    assert response.closed


def test_http_failure_does_not_trigger_a_second_nasdaq_request():
    body = BytesIO()
    error = HTTPError("https://api.nasdaq.com/", 429, "Too Many Requests", {}, body)
    with patch.object(dividend_history, "open_scoped_network_url", side_effect=error) as provider:
        with pytest.raises(HTTPError):
            distributions._nasdaq_events("XYZ")
    provider.assert_called_once()
    assert body.closed


@pytest.fixture()
def history() -> pd.DataFrame:
    frame = close_frame_for_dates(
        ["2026-01-21", "2026-02-18", "2026-03-17", "2026-03-18"],
        [52, 51, 50, 48], dividends=[0.635, 0.584, 0, 0],
    )
    frame["Stock Splits"] = 0.0
    return frame


def test_verified_gap_updates_returns_and_yield_without_mutating_source(history) -> None:
    events = dict(zip(history["Date"].iloc[[0, 1, 3]], [0.6346, 0.5838, 0.5566], strict=True))
    untouched = history.copy()
    with (
        patch.object(distributions, "is_remote_market_access_disabled", return_value=False),
        patch.object(distributions, "_nasdaq_events", return_value=events),
    ):
        checked = distributions.check_distributions({"QQQI": history})["QQQI"].history
        assert distributions.check_distributions({"QQQI": checked})["QQQI"].history is checked
    pd.testing.assert_frame_equal(history, untouched)
    assert checked.attrs["nasdaq_distribution_dates"] == ["2026-03-18"]
    assert checked["Dividends"].tolist() == [0.635, 0.584, 0, 0.5566]
    assert calculate_ttm_dividend_yield(checked) == pytest.approx(1.7756 / 48 * 100)
    series = build_series_payload("QQQI", history.iloc[-2:], daily_history=checked, dividend_mode="cash")
    assert series.normalized_returns == [0, -2.8868]


@pytest.mark.parametrize("reason", [
    "disabled", "timeout", "currency", "symbol", "split", "unverified", "duplicate", "amount", "shifted",
])
def test_supplement_preserves_local_evidence_when_unsafe(history, reason) -> None:
    events = dict(zip(history["Date"].iloc[[0, 1, 3]], [0.6346, 0.5838, 0.5566], strict=True))
    symbol = "QQQI"
    if reason == "currency":
        history.attrs[PRICE_QUOTE_CURRENCY_ATTR] = "CAD"
    elif reason == "symbol":
        symbol = "0700.HK"
    elif reason == "split":
        history.loc[1, "Stock Splits"] = 2
    elif reason == "unverified":
        history.attrs["stock_split_actions_authoritative"] = False
    elif reason == "duplicate":
        history.loc[1, "Date"] = history.loc[0, "Date"]
    elif reason == "amount":
        history.loc[1, "Dividends"] = 0.5
    elif reason == "shifted":
        history.loc[2, "Dividends"] = 0.557
    with (
        patch.object(distributions, "is_remote_market_access_disabled", return_value=reason == "disabled"),
        patch.object(distributions, "_nasdaq_events", return_value=events) as fetch,
        patch.object(distributions, "digrin_cash_events", side_effect=TimeoutError()) as fallback,
    ):
        if reason == "timeout":
            fetch.side_effect = TimeoutError()
        result = distributions.check_distributions({symbol: history})[symbol]
        assert result.history is history
        assert result.provisional
        if reason in {"disabled", "currency", "symbol", "unverified", "duplicate"}:
            fetch.assert_not_called()
            fallback.assert_not_called()


@pytest.fixture()
def events(history):
    return dict(zip(history["Date"].iloc[[0, 1, 3]], [0.6346, 0.5838, 0.5566], strict=True))


@pytest.fixture()
def online(monkeypatch):
    monkeypatch.setattr(distributions, "is_remote_market_access_disabled", lambda: False)


@pytest.fixture()
def etf_miss():
    return _nasdaq_response("XYZ", {"data": None, "status": {"rCode": 400, "bCodeMessage": [{"code": 1001}]}})


@pytest.mark.parametrize("timeout_first", [True, False])
def test_connection_retry_and_asset_class_lookup_share_one_budget(etf_miss, timeout_first):
    timeout = URLError(TimeoutError())
    replies = [timeout, etf_miss] if timeout_first else [etf_miss, timeout]
    with patch.object(dividend_history, "open_scoped_network_url", side_effect=replies) as provider:
        if timeout_first:
            assert distributions._nasdaq_events("XYZ") == {}
        else:
            with pytest.raises(URLError):
                distributions._nasdaq_events("XYZ")
    assert provider.call_count == 2
    assert etf_miss.closed


def test_nasdaq_body_timeout_closes_the_response_without_repeating_the_request():
    response = _nasdaq_response("XYZ", b"")
    with (
        patch.object(response, "read", side_effect=TimeoutError()) as read,
        patch.object(dividend_history, "open_scoped_network_url", return_value=response) as provider,
    ):
        with pytest.raises(TimeoutError):
            distributions._nasdaq_events("XYZ")
    read.assert_called_once_with(256 * 1024 + 1)
    provider.assert_called_once()
    assert response.closed


def test_explicit_etf_miss_checks_the_same_us_stock_before_falling_back(history, online, events, etf_miss):
    rows = [
        {"exOrEffDate": day.strftime("%m/%d/%Y"), "type": "Cash", "currency": "USD", "amount": amount}
        for day, amount in events.items()
    ]
    stock = _nasdaq_response("XYZ", {"data": {"symbol": "XYZ", "dividends": {"rows": rows}}}, "stocks")
    with (
        patch.object(dividend_history, "open_scoped_network_url", side_effect=[etf_miss, stock]) as provider,
        patch.object(distributions, "digrin_cash_events", side_effect=TimeoutError()) as alternate,
    ):
        result = distributions.check_distributions({"xyz.US": history})["xyz.US"]
    assert [call.args[0].full_url for call in provider.call_args_list] == [etf_miss.geturl(), stock.geturl()]
    assert all(call.args[0].get_header("User-agent") == "Worthward/1.0" for call in provider.call_args_list)
    assert etf_miss.closed and stock.closed
    alternate.assert_not_called()
    assert not result.provisional and result.source == "nasdaq"
    assert result.history["Dividends"].iloc[-1] == 0.5566
    assert history["Dividends"].iloc[-1] == 0


@pytest.mark.parametrize("status", [
    {"rCode": 200}, {"rCode": 400, "bCodeMessage": [{"code": 1007}]},
    {"rCode": 429, "bCodeMessage": [{"code": 1001}]}, {"rCode": 400, "bCodeMessage": None},
])
def test_empty_and_unrelated_responses_do_not_switch_asset_class(status):
    response = _nasdaq_response("XYZ", {"data": None, "status": status})
    with patch.object(dividend_history, "open_scoped_network_url", return_value=response) as provider:
        assert distributions._nasdaq_events("XYZ") == {}
    provider.assert_called_once()


def _table(symbol, cash="0.5566 USD", date="2026-03-18"):
    return f"""<title>Fund ({symbol}) dividends | Digrin</title>
    <table><thead><tr><th>Ex-dividend date</th><th>Payable date</th>
    <th>Dividend amount (change)</th></tr></thead><tbody>
    <tr><td>{date}</td><td>2026-03-20</td><td>{cash} <span>(+1.01%)</span></td></tr>
    <tr><td>2026-02-18</td><td>2026-02-20</td><td>0.5838 USD</td></tr>
    <tr><td>2026-01-21</td><td>2026-01-23</td><td>0.6346 USD</td></tr>
    </tbody></table>""".encode()


@pytest.mark.parametrize("symbol", ["QQQI", "ABCD", "XYZ", "A"])
def test_cold_timeout_uses_independent_verified_ex_dates(history, online, symbol):
    url = f"https://www.digrin.com/stocks/detail/{symbol}/"
    response = addinfourl(BytesIO(_table(symbol)), {}, url)
    with patch.object(dividend_history, "open_scoped_network_url", side_effect=[TimeoutError(), response]) as fetch:
        for _ in range(2):
            check = distributions.check_distributions({symbol: history})[symbol]
            assert not check.provisional and check.source == "digrin"
            assert check.history.attrs["digrin_distribution_dates"] == ["2026-03-18"]
            assert check.history["Dividends"].tolist() == [0.635, 0.584, 0, 0.5566]
            assert history["Dividends"].iloc[-1] == 0
        primary, fallback = fetch.call_args_list
        assert primary.args[0].full_url == f"https://api.nasdaq.com/api/quote/{symbol}/dividends?assetclass=etf"
        assert fallback.args[0].full_url == url
        assert fallback.args[0].get_header("User-agent") == "Worthward/1.0"
        assert fallback.args[0].get_header("Accept") == "text/html"
        assert fallback.kwargs["timeout"] == 5
        assert response.closed


@pytest.mark.parametrize("raw", [
    _table("OTHER"), _table("ABCD", "0.5566 CAD"), _table("ABCD", "nan USD"),
    _table("ABCD", "-1 USD"), _table("ABCD", date="2026-02-18"), _table("ABCD", date="not a date"),
    _table("ABCD").replace(b"Ex-dividend date", b"Payment date"), b"x" * (512 * 1024 + 1), b"offline",
])
def test_secondary_requires_exact_identity_ex_dates_currency_and_unique_amounts(raw):
    url = "https://www.digrin.com/stocks/detail/ABCD/"
    response = addinfourl(BytesIO(raw), {}, url)
    with patch.object(dividend_history, "open_scoped_network_url", return_value=response):
        with pytest.raises(ValueError):
            dividend_history.digrin_cash_events("ABCD", "USD")
    assert response.closed


def test_snapshot_survives_timeout_but_expires_and_never_crosses_symbols(history, online, events):
    def check(symbol="CASH"):
        return distributions.check_distributions({symbol: history})[symbol]

    with (
        patch.object(distributions, "monotonic", return_value=899) as clock,
        patch.object(distributions, "_nasdaq_events", return_value=events) as primary,
        patch.object(distributions, "digrin_cash_events", side_effect=TimeoutError()) as fallback,
    ):
        assert check().source == "nasdaq"
        clock.return_value += 2
        assert check().history.Dividends.iloc[-1] == 0.5566
        primary.assert_called_once()
        fallback.assert_not_called()
        primary.side_effect = TimeoutError()
        clock.return_value += distributions._CACHE_SECONDS
        stale = check()
        assert stale.provisional and stale.source == "cached"
        assert stale.history.Dividends.iloc[-1] == 0.5566
        assert check("OTHER").history is history
        clock.return_value += distributions._STALE_SECONDS
        expired = check()
        assert expired.history is history and expired.source == "local" and expired.provisional
        primary.side_effect = None
        assert not check().provisional


@pytest.mark.parametrize("reply", [{}, None, "truncated"])
def test_empty_partial_or_failed_refresh_cannot_erase_confirmed_event(history, online, events, reply):
    with (
        patch.object(distributions, "monotonic", return_value=0) as clock,
        patch.object(distributions, "_nasdaq_events", return_value=events) as primary,
        patch.object(distributions, "digrin_cash_events", side_effect=ValueError()),
    ):
        check = distributions.check_distributions({"XYZ": history})["XYZ"]
        assert check.source == "nasdaq"
        clock.return_value += distributions._CACHE_SECONDS
        primary.return_value = dict(list(events.items())[:2]) if reply == "truncated" else reply
        check = distributions.check_distributions({"XYZ": history})["XYZ"]
        assert check.history.Dividends.iloc[-1] == 0.5566 and check.provisional


def test_cache_is_rechecked_after_split_or_source_revision(history, online, events):
    with (
        patch.object(distributions, "_nasdaq_events", return_value=events),
        patch.object(distributions, "digrin_cash_events", side_effect=TimeoutError()),
    ):
        assert distributions.check_distributions({"VTI": history})["VTI"].source == "nasdaq"
        history.loc[1, "Stock Splits"] = 2
        assert distributions.check_distributions({"VTI": history})["VTI"].history is history
        history.loc[1, "Stock Splits"] = 0
        history.loc[3, "Dividends"] = 0.7
        assert distributions.check_distributions({"VTI": history})["VTI"].history is history


def test_non_us_verified_currency_uses_own_symbol_and_no_us_feed(history, online, events):
    history.attrs[PRICE_QUOTE_CURRENCY_ATTR] = "CAD"
    with (
        patch.object(distributions, "_nasdaq_events") as primary,
        patch.object(distributions, "digrin_cash_events", return_value=events) as fallback,
    ):
        checked = distributions.check_distributions({"ABC.TO": history})["ABC.TO"]
        assert not checked.provisional and checked.history.Dividends.iloc[-1] == 0.5566
        primary.assert_not_called()
        fallback.assert_called_once_with("ABC.TO", "CAD")


def test_partial_history_with_a_later_payment_does_not_skip_a_local_ex_date(online):
    history = close_frame_for_dates(
        ["2026-01-07", "2026-02-04", "2026-03-04", "2026-04-08"],
        [50, 51, 52, 53], dividends=[0.5, 0.6, 0.7, 0],
    )
    history["Stock Splits"] = 0.0
    dates = history["Date"]
    partial = {dates[0]: 0.5, dates[1]: 0.6, dates[3]: 0.8}
    with (
        patch.object(distributions, "_nasdaq_events", return_value=partial),
        patch.object(distributions, "digrin_cash_events", return_value={**partial, dates[2]: 0.7}),
    ):
        result = distributions.check_distributions({"XYZ": history})["XYZ"]
        assert result.source == "digrin" and not result.provisional
        assert result.history["Dividends"].tolist() == [0.5, 0.6, 0.7, 0.8]


def test_duplicate_older_dates_do_not_invalidate_recent_independent_evidence(history, events, online):
    raw = _table("ABCD")
    old = b"<tr><td>2019-01-01</td><td>2019-01-02</td><td>0.41 USD</td></tr>"
    response = addinfourl(
        BytesIO(raw.replace(b"</tbody>", old + old + b"</tbody>")), {}, "https://www.digrin.com/stocks/detail/ABCD/",
    )
    with (
        patch.object(distributions, "_nasdaq_events", side_effect=TimeoutError()),
        patch.object(dividend_history, "open_scoped_network_url", return_value=response),
    ):
        result = distributions.check_distributions({"ABCD": history})["ABCD"]
    assert result.source == "digrin" and not result.provisional
    assert distributions._snapshot("ABCD", "USD").events == events


def test_absent_distribution_evidence_is_not_a_confirmed_zero(history, online):
    zeros = history.assign(Dividends=0.0)
    with (
        patch.object(distributions, "_nasdaq_events") as primary,
        patch.object(distributions, "digrin_cash_events") as fallback,
    ):
        results = distributions.check_distributions({
            "AAA": zeros,
            "BBB": zeros.drop(columns="Dividends"),
            "CCC": zeros.assign(Dividends=float("nan")),
            "DDD": history.iloc[:1],
        })
        assert not results["AAA"].provisional
        assert all(results[symbol].provisional for symbol in ("BBB", "CCC", "DDD"))
        primary.assert_not_called()
        fallback.assert_not_called()


@pytest.mark.parametrize("last_amount", [None, "N/A"])
def test_cold_primary_stops_at_local_payments(history, events, online, last_amount):
    rows = [
        {"type": "Cash", "currency": "USD", "exOrEffDate": day.strftime("%m/%d/%Y"),
         "amount": str(amount)}
        for day, amount in events.items()
    ]
    if last_amount is None:
        rows.pop()
    else:
        rows[-1]["amount"] = last_amount
    response = _nasdaq_response("XYZ", {"data": {"symbol": "XYZ", "dividends": {"rows": rows}}})
    with (
        patch.object(dividend_history, "open_scoped_network_url", return_value=response),
        patch.object(distributions, "digrin_cash_events", return_value=events) as alternate,
    ):
        check = distributions.check_distributions({"XYZ": history})["XYZ"]
        alternate.assert_called_once_with("XYZ", "USD")
        assert check.source == "digrin" and not check.provisional
        assert check.history["Dividends"].iloc[-1] == 0.5566


@pytest.mark.parametrize("source", ["nasdaq", "digrin"])
def test_ambiguous_date_breaks_consecutive_matches(history, events, online, source):
    duplicate = "2026-03-04"
    if source == "nasdaq":
        rows = [
            {"type": "Cash", "currency": "USD", "exOrEffDate": day.strftime("%m/%d/%Y"),
             "amount": str(amount)}
            for day, amount in [*events.items(), (pd.Timestamp(duplicate), 0.4), (pd.Timestamp(duplicate), 0.6)]
        ]
        data = {"data": {"symbol": "XYZ", "dividends": {"rows": rows}}}
        primary = _nasdaq_response("XYZ", data)
        secondary = None
    else:
        extra = b"<tr><td>2026-03-04</td><td>2026-03-06</td><td>0.4 USD</td></tr>"
        raw = _table("XYZ").replace(b"</tbody>", extra + extra + b"</tbody>")
        primary = None
        secondary = addinfourl(BytesIO(raw), {}, "https://www.digrin.com/stocks/detail/XYZ/")
    with patch.object(dividend_history, "open_scoped_network_url", side_effect=[
        primary or ValueError(), secondary or ValueError(),
    ]):
        check = distributions.check_distributions({"XYZ": history})["XYZ"]
        assert check.provisional
        assert check.history is history


def test_later_matches_do_not_clear_a_missing_distribution_in_the_selected_window(online):
    history = close_frame_for_dates(
        ["2026-01-07", "2026-02-04", "2026-03-04", "2026-04-08"],
        [50, 51, 52, 53], dividends=[0.5, 0, 0.7, 0.8],
    )
    history["Stock Splits"] = 0.0
    events = dict(zip(history["Date"], [0.5, 0.6, 0.7, 0.8], strict=True))
    with (
        patch.object(distributions, "_nasdaq_events", return_value=events),
        patch.object(distributions, "digrin_cash_events", side_effect=TimeoutError()),
    ):
        result = distributions.check_distributions({"ABC": history})["ABC"]
        assert result.provisional and result.history is history


def test_live_ex_date_without_a_daily_row_is_provisional(history, events, online):
    before = history.iloc[:-1]
    symbol = "XYZ"
    window = (history["Date"].iloc[0], history["Date"].iloc[-1])
    with (
        patch.object(distributions, "_nasdaq_events", return_value=events),
        patch.object(distributions, "digrin_cash_events", return_value=events),
    ):
        missing = distributions.check_distributions({symbol: before}, windows={symbol: window})[symbol]
        assert missing.provisional and missing.history is before
        complete = distributions.check_distributions({symbol: history}, windows={symbol: window})[symbol]
        assert not complete.provisional and complete.history["Dividends"].iloc[-1] == 0.5566


def test_independent_matches_after_an_old_gap_are_usable_for_a_later_window(online):
    history = close_frame_for_dates(
        ["2024-01-02", "2026-01-07", "2026-02-04", "2026-03-04"],
        [50, 51, 52, 53], dividends=[0, 0.5, 0.6, 0],
    )
    history["Stock Splits"] = 0.0
    dates = history["Date"]
    events = dict(zip(dates, [0.4, 0.5, 0.6, 0.7], strict=True))
    with (
        patch.object(distributions, "_nasdaq_events", return_value=events),
        patch.object(distributions, "digrin_cash_events", side_effect=TimeoutError()),
    ):
        current = distributions.check_distributions(
            {"ABC": history}, windows={"ABC": (pd.Timestamp("2025-03-04"), dates[3])},
        )["ABC"]
        assert not current.provisional and current.history["Dividends"].iloc[-1] == 0.7
        # A fresh cache hit must still validate the new window.
        earlier = distributions.check_distributions({"ABC": history})["ABC"]
        assert earlier.provisional and earlier.history is history


def test_shorter_cached_window_cannot_certify_a_newer_cutoff(history, events, online):
    dates = history["Date"]
    earlier = history.iloc[:2]
    primary_events = {day: events[day] for day in dates[:2]}
    with (
        patch.object(distributions, "_nasdaq_events", return_value=primary_events),
        patch.object(distributions, "digrin_cash_events", return_value=events) as secondary,
    ):
        assert distributions.check_distributions({"XYZ": earlier})["XYZ"].source == "nasdaq"
        secondary.assert_not_called()
        extended = distributions.check_distributions({"XYZ": history})["XYZ"]
        assert extended.source == "digrin" and not extended.provisional
        assert extended.history["Dividends"].iloc[-1] == 0.5566


def test_incomplete_nasdaq_error_envelope_does_not_change_asset_class():
    response = _nasdaq_response("XYZ", {"status": {"rCode": 400, "bCodeMessage": [{"code": 1001}]}})
    with patch.object(dividend_history, "open_scoped_network_url", side_effect=[response]) as provider:
        assert distributions._nasdaq_events("XYZ") == {}
    provider.assert_called_once()
    assert response.closed
