/* Code version: v1.1.0 */

import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const sourcePath = new URL("../../../app/web/static/assets/js/price-compare/runtime.js", import.meta.url);
const source = await readFile(sourcePath, "utf8");
const tradingDate = "2026-12-18";
const session = {
    session_date: tradingDate, session: "post", is_realtime_allowed: true, is_trading_day: true,
    as_of: "2026-12-18T16:11:12-05:00", regular_close: "16:00",
};
const quote = {
    ticker: "AAPL", market: "US", source: "longbridge", session: "post", session_date: tradingDate,
    price: 201, timestamp: tradingDate + " 16:11", observed_at: "2026-12-18T16:11:05-05:00", status: "live",
};

function setup() {
    const requests = [];
    const timeouts = new Map();
    const window = {
        location: {search: "?period=1d"},
        performance: {now: () => 0},
        setTimeout(callback, delay) {
            timeouts.set(callback, delay);
            return callback;
        },
        clearTimeout(callback) { timeouts.delete(callback); },
        fetch(url, {signal}) {
            return new Promise((resolve, reject) => {
                requests.push({
                    url, signal, reject,
                    finish: (quotes) => resolve({ok: true, json: async () => ({success: true, quotes})}),
                });
            });
        },
    };
    const document = {hidden: false, querySelector: () => null};
    vm.runInNewContext(source, {window, document, URLSearchParams, AbortController}, {filename: sourcePath.pathname});
    const series = [
        {
            ticker: "AAPL", prices: [200, null, null],
            raw_dates: ["16:10", "16:11", "16:12"].map((clock) => tradingDate + " " + clock),
            candlestick_prices: [{v: 500, c: 200}, null, null],
        },
        {ticker: "5.HK", prices: [10, null, null]},
    ];
    const runtime = window.WORTHWARD_PRICE_COMPARE_RUNTIME;
    const poller = runtime.createPriceQuotePoller({
        state: {endpoints: {investmentRealtimeQuotes: "/quotes"}, chart: {series, tradingDate}},
        marketForTicker: (ticker) => ticker.endsWith(".HK") ? "HK" : "US",
        isPriceComparison: () => true,
        renderPriceSubplots: () => {},
    });
    return {poller, series, runtime, requests, timeouts, window, document};
}

test("a slow quote request completes once and never modifies candle history", async () => {
    const {poller, requests, series, timeouts} = setup();
    const pending = poller.refresh(session);
    await poller.refresh(session);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "/quotes?ticker=AAPL");
    assert.equal(requests[0].signal.aborted, false);
    assert.ok([...timeouts.values()][0] > 20_000);
    requests[0].finish([quote]);
    await pending;
    const [projected, other] = poller.project(series, false);
    assert.equal(projected.prices[1], 201);
    assert.equal(projected.latestQuote.quote_only, true);
    assert.equal(projected.candlestick_prices, series[0].candlestick_prices);
    assert.equal(series[0].prices[1], null);
    assert.equal(other, series[1]);
    series[0].prices[2] = 205;
    series[0].candlestick_prices[2] = {v: 100, c: 205};
    assert.equal(poller.project(series, false)[0], series[0]);
});

test("a restored Prices page replaces a suspended quote request and ignores its late result", async () => {
    const {poller, requests, series} = setup();
    const suspended = poller.refresh(session);
    const wake = poller.refresh(session, true);
    assert.ok(requests[0].signal.aborted);
    assert.equal(requests[1].url, "/quotes?ticker=AAPL&refresh=1");
    requests[1].finish([quote]);
    await wake;
    requests[0].finish([{...quote, price: 192}]);
    await suspended;
    assert.equal(poller.project(series, false)[0].latestQuote.price, quote.price);
});

test("an incomplete batch or an older quote cannot leave a live marker or move prices back", async () => {
    const {poller, requests, series} = setup();
    for (const rows of [
        [quote], [], [quote],
        [{...quote, price: 190, observed_at: "2026-12-18T16:11:03-05:00"}],
        [quote], null,
    ]) {
        const pending = poller.refresh(session);
        if (rows) requests.at(-1).finish(rows);
        else requests.at(-1).reject(new Error("Unavailable"));
        await pending;
        const [projected] = poller.project(series, false);
        assert.equal(projected.prices[1], quote.price);
        assert.equal(projected.latestQuote.status, rows?.[0] === quote ? "live" : "last_available");
    }
});

test("closed-session snapshots are fetched once for the same date and never become trades", async () => {
    const {poller, requests, series} = setup();
    const off = {...session, session: "off", is_realtime_allowed: false};
    await poller.refresh({...off, is_trading_day: false});
    await poller.refresh({...off, session_date: "2026-12-17"});
    assert.equal(requests.length, 0);
    const pending = poller.refresh(off);
    requests[0].finish([{...quote, status: "market_closed"}]);
    await pending;
    await poller.refresh(off);
    assert.equal(requests.length, 1);
    const [projected] = poller.project(series, false);
    assert.equal(projected.latestQuote.status, "market_closed");
    assert.equal(projected.candlestick_prices[1], null);
});

test("weekends accept just the latest trading date and never poll when overnight is excluded", async () => {
    const {poller, requests, series} = setup();
    const weekend = {
        ...session, session: "off", session_date: "2026-12-19", is_realtime_allowed: false,
        is_trading_day: false, trading_days: [tradingDate],
    };
    await poller.refresh({...weekend, trading_days: ["2026-12-21"]});
    await poller.refresh({...session, session: "overnight"});
    assert.equal(requests.length, 0);
    const pending = poller.refresh(weekend);
    requests[0].finish([{...quote, status: "market_closed"}]);
    await pending;
    await poller.refresh(weekend);
    assert.equal(requests.length, 1);
    assert.equal(poller.project(series, false)[0].latestQuote.status, "market_closed");
});

test("a weekend postmarket quote extends the shared axis without filling trades on either listing", async () => {
    const {poller, requests, series} = setup();
    const dates = ["15:57", "15:58", "15:59"].map((time) => tradingDate + " " + time);
    for (const item of series) item.raw_dates = dates;
    const pending = poller.refresh({
        ...session, session: "off", session_date: "2026-12-19", is_realtime_allowed: false,
        is_trading_day: false, trading_days: [tradingDate],
    });
    requests[0].finish([
        {...quote, status: "market_closed", session: "overnight", price: 199},
        {...quote, status: "market_closed"},
    ]);
    await pending;
    const [us, hk] = poller.project(series, false);
    assert.deepEqual(us.raw_dates, hk.raw_dates);
    assert.equal(us.raw_dates.at(-1), quote.timestamp);
    assert.equal(us.raw_dates[3], tradingDate + " 16:00");
    assert.equal(us.prices.at(-1), 201);
    assert.ok(us.prices.slice(3, -1).every((price) => price === null));
    assert.ok(us.candlestick_prices.slice(3).every((bar) => bar === null));
    assert.ok(hk.prices.slice(3).every((price) => price === null));
    assert.equal(series[0].raw_dates.at(-1), tradingDate + " 15:59");
});

test("invalid sessions, misdated and untimed quotes, hidden pages, and removed workspaces stay isolated", async () => {
    const {poller, requests, series, window, document} = setup();
    await poller.refresh({...session, session: "overnight"});
    await poller.refresh({...session, session: "off"});
    await poller.refresh({...session, session_date: "2026-12-17"});
    window.location.search = "?period=1y";
    await poller.refresh(session);
    window.location.search = "?period=1d";
    document.hidden = true;
    await poller.refresh(session);
    assert.equal(requests.length, 0);
    document.hidden = false;
    const pending = poller.refresh(session);
    requests[0].finish([
        {...quote, observed_at: null}, {...quote, session_date: "2026-12-17"},
        {...quote, status: "market_closed"}, {...quote, price: -1},
        {...quote, timestamp: "2026-12-18 16:12"},
    ]);
    await pending;
    assert.equal(poller.project(series, false)[0], series[0]);
    const second = poller.refresh(session);
    poller.clear();
    requests[1].finish([quote]);
    await second;
    assert.ok(requests[1].signal.aborted);
    assert.equal(poller.project(series, false)[0], series[0]);
});

test("timed quotes lose their marker just beyond 180 seconds and zero-volume candles cannot light it", async () => {
    const {runtime, window} = setup();
    const marker = {
        dataset: {listing: "AAPL"}, style: {}, setAttribute() {}, removeAttribute() {},
    };
    const canvas = {parentElement: {querySelector: () => marker}};
    const bind = (candle) => runtime.bindPriceMarketMarker(canvas, {
        market: "US", oneDay: true, rawDate: quote.timestamp, candle, tradingDate, includeOvernight: false,
    });
    const market = runtime.createPriceMarketSession({getEndpoint: () => "/session", getMarkers: () => [marker]});
    window.fetch = async () => ({
        ok: true, json: async () => ({...session, success: true, as_of: "2026-12-18T16:14:05-05:00"}),
    });
    bind({...quote, quote_only: true});
    await market.refresh();
    assert.equal(marker.dataset.priceLastBar, "");
    assert.equal(marker.dataset.markerState, "live");
    window.performance.now = () => 1000;
    market.setPlotPosition({}, marker, 20, 30);
    assert.ok(marker.hidden);
    bind({v: 0, source: "yfinance", quote_only: true});
    await market.refresh();
    assert.ok(marker.hidden);
});
