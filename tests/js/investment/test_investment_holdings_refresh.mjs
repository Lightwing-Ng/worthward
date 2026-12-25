/* Code version: v1.3.1
 * A Holdings refresh shares work only for the current prices and ledger.
 */
import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {
    classifyInvestmentUsRealtimeSession, createUtils, getInvestmentAggregatePnlCoverage,
    isRealtimeQuotePulseProviderEligible, parseInvestmentOptionalNumber, resolveRealtimeQuoteSource,
} from './data_utils/context.mjs';
import {createInvestmentRuntimeConfig} from '../../../app/web/static/assets/js/investment/runtime/config.js';
import {createInvestmentWorkspaceControlsRuntime} from '../../../app/web/static/assets/js/investment/runtime/workspace-controls.js';
import {createInvestmentEquityChartRuntime} from '../../../app/web/static/assets/js/investment/runtime/equity-chart.js';
import {createInvestmentFundingMetricsRuntime} from '../../../app/web/static/assets/js/investment/runtime/funding-metrics.js';
import {createInvestmentMetricsImportRuntime} from '../../../app/web/static/assets/js/investment/runtime/metrics-import.js';
import {createInvestmentHoldingsLiveRuntime} from '../../../app/web/static/assets/js/investment/runtime/holdings-live.js';
import {createInvestmentRealtimeChartRuntime} from '../../../app/web/static/assets/js/investment/runtime/realtime-chart.js';

const globals = ['window', 'document', 'HTMLElement', 'CSS'].map((key) => [key, globalThis[key]]);
const buyDate = '2026-01-02';
const date = '2026-01-05';
const noop = () => {};
let runtime;

beforeEach((t) => {
    t.mock.timers.enable({apis: ['Date'], now: Date.parse('2026-01-05T13:15:00Z')});
    globalThis.HTMLElement = class { querySelector() { return null; } };
    globalThis.document = {getElementById: () => new HTMLElement(), querySelector: () => null, querySelectorAll: () => []};
    globalThis.CSS = {escape: String};
    const security = {ticker: 'TEST', broker: 'schwab', account: 'A', currency: 'USD'};
    const transactions = [
        {...security, date: buyDate, type: 'buy', quantity_abs: '6', normalized: {unit_price: 10, net_amount: -60}},
        {...security, date, type: 'sell', quantity_abs: '2', normalized: {unit_price: 15, net_amount: 30}},
    ];
    const prices = {TEST: [{date: buyDate, close: 10}, {date, close: 12}]};
    globalThis.window = {WORTHWARD_INVESTMENT_DATA: {transactions, price_history_by_ticker: prices}};
    const points = [{date, aggregate_total_equity: 120}];
    runtime = {
        ...createUtils(), getInvestmentAggregatePnlCoverage, parseInvestmentOptionalNumber, resolveRealtimeQuoteSource,
        state: {
            activeInvestmentView: 'holdings', selectedInvestmentEquityRange: '3m',
            investmentRawTransactionsCache: transactions,
            investmentProcessedTransactionsCache: [{date, aggregate_display_cash: 31, aggregate_holdings: {TEST: 4}}],
            investmentAggregateSecurityTransferState: {blocked: false, pnlUnavailableTickers: new Set()},
            investmentBaseChartPointsCache: points, investmentChartPointsCache: points,
            investmentBaseLatestPricesCache: {TEST: 12}, investmentLatestPricesCache: {TEST: 12},
            investmentMarketSessionStateLoadedAt: Date.now(),
            investmentMarketSessionState: {is_realtime_allowed: true, session: 'pre', session_date: date},
        },
    };
    for (const factory of [
        createInvestmentRuntimeConfig, createInvestmentWorkspaceControlsRuntime,
        createInvestmentFundingMetricsRuntime, createInvestmentMetricsImportRuntime, createInvestmentHoldingsLiveRuntime,
        createInvestmentRealtimeChartRuntime, createInvestmentEquityChartRuntime,
    ]) Object.assign(runtime, factory(runtime));
    Object.assign(runtime, {
        INVESTMENT_LIVE_DIGIT_EPSILON: 1e-9, INVESTMENT_MARKET_SESSION_TTL_MS: 30000,
        investmentRealtimeQuotesByTicker: new Map(), investmentStockDetailsPanel: new HTMLElement(),
        normalizeInvestmentBroker: String, normalizeInvestmentTicker: String, normalizeInvestmentEquityRange: String,
        getTransactionBrokerCode: (row) => row.broker,
        normalizeInvestmentIntradayMinuteKey: String, formatInvestmentTickerForDisplay: String,
        getInvestmentAggregateOnlyTransactions: (rows) => rows, getInvestmentInterestAccrualOnDate: () => ({amount: 1}),
        getInvestmentOverviewSnapshotEffectiveMinuteKey: () => date + ' 10:00',
        getInvestmentBrokerSummarySelectedCode: () => 'all', getCashEquivalentTickerSet: () => new Set(),
        getLatestDashboardEquity: () => 120, isInvestmentCurrentSnapshotDate: () => false,
        getBrokerBenefitMetrics: () => ({}), getMetricsRewardDisclosureMetrics: (metrics) => metrics,
        resolveInvestmentMetricsCurrentCash: () => ({cash: 31, cashIsApproximate: false}),
        getUsdFundingMetrics: noop, formatHoldingsPercent: String, formatSignedHoldingsMoney: String,
        formatInvestmentCurrentCash: String, classifyInvestmentUsRealtimeSession, isRealtimeQuotePulseProviderEligible,
        lockInvestmentSurfaceHeight: noop, animateInvestmentSurfaceHeight: noop, setInvestmentSharedChartDateRange: noop,
        syncHoldingsChartHoverState: noop, attachHoldingsTableAlignmentSync: noop, bindHoldingsLogoFallbacks: noop,
        bindHoldingsHistoryInteractions: noop, bindHoldingsStockDetailsLinks: noop, renderInvestmentStockDetailsPanel: noop,
        renderInvestmentDummyPortfolioDonut: noop, renderInvestmentMetricsPanel: noop, clearInvestmentEquityRangeControlBindings: noop,
        syncInvestmentDummyDonutFromInteraction: noop, syncInvestmentStockDetailsDonutFromInteraction: noop,
        setInvestmentChartReady: noop, renderInvestmentHistoryTableRows: noop, syncInvestmentEquityChartRealtime: noop,
        syncInvestmentStockDetailsLivePulse: noop, updateInvestmentLiveValueNode: noop, syncInvestmentLiveTone: noop,
    });
    runtime.state.investmentTickerClosePricesCache = runtime.normalizePriceHistoryPayload(prices);
});

afterEach(() => {
    for (const [key, value] of globals) {
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
    }
});

test('one holdings poll puts open positions first without losing other symbols', async (t) => {
    const tickers = Array.from({length: 40}, (_, index) => `SYM${index}`);
    runtime.getAvailableInvestmentStockTickers = () => [...tickers, 'TEST', 'TEST', 'FUND', 'FX'];
    runtime.getMoneyMarketTickerSet = () => new Set(['FUND']);
    runtime.isForexPairTicker = ticker => ticker === 'FX';
    runtime.buildInvestmentRequestOptions = options => options;
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const query = new URL(url, 'http://localhost').searchParams;
        requests.push(query.getAll('ticker'));
        return {ok: true, json: async () => ({success: true, quotes: [{ticker: 'TEST'}]})};
    });
    const quotes = await runtime.requestInvestmentRealtimeQuotes(runtime.getInvestmentRealtimeHoldingsTickers());
    assert.deepEqual(requests, [['TEST', ...tickers]]);
    assert.deepEqual(quotes, [{ticker: 'TEST'}]);
});

test('oversized quote polls run sequentially, retain partial results and honor cancellation', async (t) => {
    const tickers = Array.from({length: 150}, (_, index) => `SYM${index}`);
    runtime.buildInvestmentRequestOptions = options => options;
    runtime.isLifecycleInterruptedFetch = () => false;
    const controller = new AbortController();
    const sizes = [];
    let active = 0;
    let peak = 0;
    t.mock.method(globalThis, 'fetch', async (url, {signal}) => {
        assert.equal(signal.aborted, false);
        sizes.push(new URL(url, 'http://localhost').searchParams.getAll('ticker').length);
        peak = Math.max(peak, ++active);
        await Promise.resolve();
        active -= 1;
        if (sizes.length === 1) throw new Error('connection error');
        controller.abort();
        assert.equal(signal.aborted, true);
        return {ok: true, json: async () => ({quotes: [{ticker: 'SYM64'}]})};
    });
    const quotes = await runtime.requestInvestmentRealtimeQuotes(tickers, {signal: controller.signal});
    assert.equal(peak, 1);
    assert.deepEqual(sizes, [64, 64]);
    assert.deepEqual(quotes, [{ticker: 'SYM64'}]);
});

test('dashboard reuses one replay for corrected Holdings weights and dated realized sales', (t) => {
    t.mock.method(console, 'warn', noop);
    const replay = t.mock.method(runtime, 'buildTickerSummaries');
    const state = runtime.state;
    let rendered;
    runtime.renderHoldingsTable = (rows, profiles, equity, cash, metrics) => {
        rendered = {rows, equity, cash, ...metrics};
        return '';
    };
    runtime.updateDashboardWithEquity(
        state.investmentProcessedTransactionsCache, null, state.investmentLatestPricesCache,
        state.investmentRawTransactionsCache, state.investmentChartPointsCache, state.investmentTickerClosePricesCache,
    );
    // Four shares at 12, cash of 31 and dated interest of 1 replace the provisional chart equity of 120.
    assert.equal(rendered.equity, 80);
    assert.equal(rendered.rows[0].positionWeight, 60);
    assert.equal(rendered.holdingsSummaryMetrics.totalRealizedPnl, 10);
    assert.equal(rendered.holdingsSummaryMetrics.totalUnrealizedPnl, 8);
    const account = rendered.holdingsSummaryMetrics.tickerSummaries[0].realizedPnlAccounts[0];
    assert.equal(account.realizedPnlTransactionsByDate[date][0].amountLocal, 10);
    assert.equal(runtime.getInvestmentChartTimelineRealizedPnl(date, {intraday: true, minuteKey: date + ' 09:59'}), 0);
    assert.equal(runtime.getInvestmentChartTimelineRealizedPnl(date, {intraday: true, minuteKey: date + ' 10:00'}), 10);
    assert.equal(replay.mock.callCount(), 1);
    const standalone = runtime.getHoldingsSummaryMetrics(
        state.investmentRawTransactionsCache, state.investmentLatestPricesCache, rendered.equity,
        rendered.brokerBenefitMetrics, {currentCash: rendered.cash, valuationDate: date, includeRealizedPnlTransactions: true},
    );
    assert.deepEqual(rendered.holdingsSummaryMetrics, standalone);
    assert.equal(replay.mock.callCount(), 2);
});

test('a single broker always replays its own transactions even with aggregate results available', (t) => {
    const replay = t.mock.method(runtime, 'buildTickerSummaries');
    const metrics = runtime.getHoldingsSummaryMetrics(
        runtime.state.investmentRawTransactionsCache, runtime.state.investmentLatestPricesCache, 80, {},
        {brokerCode: 'schwab', valuationDate: date, aggregateTickerSummaries: []},
    );
    assert.equal(replay.mock.callCount(), 1);
    assert.equal(replay.mock.calls[0].arguments[4].snapshotBrokerScope, 'schwab');
    assert.equal(metrics.totalRealizedPnl, 10);
    assert.equal(metrics.tickerSummaries[0].positionWeight, 60);
});

function liveQuote(price) {
    return {ticker: 'TEST', market: 'US', source: 'longbridge', session: 'pre', session_date: date, timestamp: date + ' 08:15', price};
}

test('each live quote batch values the table and chart together at its own price', (t) => {
    const replay = t.mock.method(runtime, 'buildTickerSummaries');
    const valuation = t.mock.method(runtime, 'getInvestmentHoldingsRealtimeState');
    for (const [batch, price] of [13, 15].entries()) {
        runtime.applyInvestmentRealtimeQuotes([liveQuote(price)]);
        const point = runtime.state.investmentChartPointsCache.at(-1);
        const summary = runtime.state.investmentTickerSummariesCache[0];
        assert.equal(summary.lastPrice, price);
        assert.equal(point.aggregate_market_value, summary.marketValue);
        assert.equal(point.aggregate_total_equity, price * 4 + 32);
        assert.equal(valuation.mock.callCount(), batch + 1);
        assert.equal(replay.mock.callCount(), batch + 1);
    }
});

test('standalone chart and table updates each use the latest valuation', (t) => {
    const replay = t.mock.method(runtime, 'buildTickerSummaries');
    const chart = runtime.buildInvestmentRealtimeChartPoints([liveQuote(12)]);
    assert.equal(chart.at(-1).aggregate_total_equity, 80);
    runtime.state.investmentLatestPricesCache.TEST = 17;
    runtime.syncInvestmentHoldingsRealtimeValues();
    assert.equal(runtime.state.investmentTickerSummariesCache[0].marketValue, 68);
    assert.equal(replay.mock.callCount(), 2);
});

test('reference and previous closes index each loaded price history once', (t) => {
    const index = t.mock.method(runtime, 'buildTickerPriceIndex');
    assert.equal(index.mock.callCount(), 0);
    assert.equal(runtime.resolveInvestmentTickerReferenceClose('TEST'), 12);
    assert.equal(runtime.resolveInvestmentTickerPreviousClose('TEST', date), 10);
    assert.equal(index.mock.callCount(), 1);
    runtime.state.investmentTickerClosePricesCache = {TEST: {[buyDate]: 20, [date]: 23}, OTHER: {[buyDate]: 42}};
    assert.equal(runtime.resolveInvestmentTickerPreviousClose('OTHER', date), 42);
    assert.equal(runtime.resolveInvestmentTickerPreviousClose('TEST', date), 20);
    assert.equal(runtime.resolveInvestmentTickerReferenceClose('TEST'), 23);
    assert.equal(index.mock.callCount(), 2);
});

test('a quote supplies the regular close for its trading day without rewriting the daily series', () => {
    const closes = {TEST: {'2025-12-31': 16}};
    runtime.state.investmentTickerClosePricesCache = closes;
    runtime.state.investmentMarketSessionState.trading_days = ['2025-12-31', buyDate];
    runtime.rememberInvestmentRealtimeQuotes([{
        ...liveQuote(14), observed_at: date + 'T08:15:00-05:00', previous_close: 13,
    }]);
    const summary = {
        ticker: 'TEST', hasOpenPosition: true, lastPrice: 14, shares: 4, quoteCurrency: 'USD', unrealizedPnl: 16,
    };
    assert.equal(runtime.resolveInvestmentHoldingDailyPriceChange(summary), 1);
    assert.equal(runtime.resolveInvestmentHoldingDailyPnl(summary).unrealized, 4);
    assert.equal(runtime.resolveInvestmentTickerPreviousClose('TEST', buyDate), 16);
    assert.deepEqual(closes.TEST, {'2025-12-31': 16});
});

test('US daily changes require the exact previous trading day when a quote lacks a usable close', () => {
    runtime.state.investmentMarketSessionState.trading_days = ['2025-12-31', buyDate, date];
    runtime.state.investmentTickerClosePricesCache = {TEST: {'2025-12-31': 16, [date]: 12}};
    for (const previous_close of [undefined, null, 0, -1, NaN, Infinity]) {
        runtime.rememberInvestmentRealtimeQuotes([{...liveQuote(14), previous_close}]);
        assert.equal(runtime.resolveInvestmentTickerPreviousClose('TEST', date), null);
    }
    runtime.state.investmentTickerClosePricesCache = {TEST: {[buyDate]: 13, [date]: 12}};
    assert.equal(runtime.resolveInvestmentTickerPreviousClose('TEST', date), 13);
});

test('US badges and both chart targets require a fresh and verified observation', () => {
    const fresh = {
        ...liveQuote(16), status: 'live', timestamp: date + ' 08:12',
        observed_at: '2026-01-05T08:12:00-05:00', fetched_at: '2026-01-05T08:15:00-05:00',
    };
    for (const source of ['longbridge', 'yfinance', 'yahoo_chart']) {
        const quote = {...fresh, source};
        runtime.rememberInvestmentRealtimeQuotes([quote]);
        assert.equal(runtime.shouldShowInvestmentHoldingLiveBadge('TEST'), true);
        assert.equal(runtime.getInvestmentStockDetailsRealtimePulseTarget('TEST').timestamp, quote.timestamp);
        const point = runtime.buildInvestmentRealtimeChartPoints([quote]).at(-1);
        assert.equal(point.realtime_timestamp, quote.timestamp);
        assert.equal(point.observed_at, quote.observed_at);
        assert.equal(point.valuation_timestamp, '2026-01-05T13:15:00.000Z');
    }
    for (const changes of [
        {status: 'delayed'}, {status: 'last_available'}, {status: 'market_closed'}, {status: 'unavailable'},
        {timestamp: ''}, {observed_at: ''}, {observed_at: '2026-01-05T08:12:00'},
        {observed_at: '2026-01-05T08:11:59-05:00', timestamp: date + ' 08:11'},
        {observed_at: '2026-01-05T08:15:01-05:00', timestamp: date + ' 08:15'},
        {session_date: '2026-01-02'}, {session: 'post'}, {source: ''}, {age_seconds: 181},
    ]) {
        const quote = {...fresh, ...changes};
        runtime.rememberInvestmentRealtimeQuotes([quote]);
        assert.equal(runtime.shouldShowInvestmentHoldingLiveBadge('TEST'), false, JSON.stringify(changes));
        assert.equal(runtime.getInvestmentStockDetailsRealtimePulseTarget('TEST'), null);
        assert.equal(runtime.buildInvestmentRealtimeChartPoints([quote]).at(-1).is_realtime, undefined);
    }
});

test('delayed valuations stay useful and a missing poll preserves the observation without pulses', () => {
    const quote = {...liveQuote(14), status: 'delayed', observed_at: '2026-01-05T08:11:02-05:00', timestamp: date + ' 08:11'};
    runtime.applyInvestmentRealtimeQuotes([quote]);
    assert.equal(runtime.state.investmentTickerSummariesCache[0].lastPrice, 14);
    assert.match(runtime.getInvestmentQuotePresentation('TEST').title, /Delayed.*Longbridge.*5 Jan 2026 08:11:02 ET/);
    runtime.applyInvestmentRealtimeQuotes([]);
    assert.equal(runtime.shouldShowInvestmentHoldingLiveBadge('TEST'), false);
    assert.equal(runtime.getInvestmentQuotePresentation('TEST').status, 'last_available');
    assert.match(runtime.getInvestmentQuotePresentation('TEST').title, /08:11:02 ET.*Latest refresh unavailable/);
    assert.equal(runtime.buildInvestmentRealtimeTimestamp([{ticker: 'TEST'}]), '');
    assert.equal(runtime.shouldUseInvestmentUsRealtimeQuote({...liveQuote(14), timestamp: ''}), false);
});

test('a daily change needs a verified timestamp in the current session even when marked delayed', () => {
    const quote = {
        ...liveQuote(14), status: 'delayed',
        timestamp: date + ' 08:11', observed_at: '2026-01-05T08:11:02-05:00',
    };
    const open = [{
        ticker: 'TEST', hasOpenPosition: true, lastPrice: 14, shares: 4, quoteCurrency: 'USD', unrealizedPnl: 16,
    }];
    runtime.getMoneyMarketTickerSet = () => new Set(['FUND']);
    runtime.rememberInvestmentRealtimeQuotes([quote]);
    assert.equal(runtime.getInvestmentHoldingDailyBadge('TEST').eligible, true);
    assert.match(runtime.getInvestmentSummaryDailyBadge(open).delayedTitle, /TEST · Delayed.*08:11:02 ET/);
    assert.equal(runtime.getInvestmentSummaryDailyBadge([...open, {ticker: 'FUND', hasOpenPosition: true}]).coverageTitle, '');
    const partial = runtime.getInvestmentSummaryDailyBadge([...open, {ticker: 'MISSING', hasOpenPosition: true}]);
    assert.equal(partial.eligible, true);
    assert.equal(partial.unrealized, 16);
    assert.match(partial.coverageTitle, /Daily unrealized P&L.*1 of 2.*\n.*MISSING/);
    assert.match(partial.delayedTitle, /TEST · Delayed.*08:11:02 ET/);
    assert.equal(runtime.getInvestmentSummaryDailyBadge([...open, {ticker: 'CLOSED', hasOpenPosition: false}]).coverageTitle, '');
    for (const changes of [
        {observed_at: ''}, {source: 'unknown'}, {missing: true}, {session_date: buyDate},
        {status: 'market_closed'}, {status: 'last_available'}, {status: 'unavailable'},
        {session: 'overnight'}, {observed_at: '2026-01-05T08:15:02-05:00', timestamp: date + ' 08:15'},
    ]) {
        runtime.rememberInvestmentRealtimeQuotes([{...quote, ...changes}]);
        assert.equal(runtime.getInvestmentHoldingDailyBadge('TEST').eligible, false, JSON.stringify(changes));
        assert.equal(runtime.getInvestmentSummaryDailyBadge(open).eligible, false, JSON.stringify(changes));
    }
    runtime.rememberInvestmentRealtimeQuotes([quote]);
    runtime.state.investmentMarketSessionState.next_status_change_at = '2026-01-05T08:14:59-05:00';
    assert.equal(runtime.getInvestmentHoldingDailyBadge('TEST').eligible, false);
    runtime.state.investmentMarketSessionState = {session: 'off', is_realtime_allowed: false};
    assert.equal(runtime.getInvestmentSummaryDailyBadge(open).eligible, false);
});

test('daily coverage excludes stale valuations and unknown previous closes but keeps a verified zero', () => {
    const holding = (ticker, lastPrice) => ({
        ticker, hasOpenPosition: true, lastPrice, shares: 5, quoteCurrency: 'USD', unrealizedPnl: 25,
    });
    const first = holding('TEST', 12);
    const second = holding('OTHER', 8);
    const stale = holding('STALE', 200);
    const all = [first, second, stale];
    runtime.state.investmentTickerClosePricesCache = {
        TEST: {[buyDate]: 10}, OTHER: {'2025-12-31': 6}, STALE: {[buyDate]: 100},
    };
    runtime.state.investmentMarketSessionState.trading_days = ['2025-12-31', buyDate];
    const read = () => runtime.getInvestmentSummaryDailyBadge(all);
    assert.equal(read().eligible, false);
    assert.equal(read().unrealized, null);
    runtime.rememberInvestmentRealtimeQuotes([liveQuote(12), {...liveQuote(8), ticker: 'OTHER'}]);
    const partial = read();
    assert.equal(partial.unrealized, 10);
    assert.match(partial.coverageTitle, /1 of 3.*\n.*quote.*STALE\n.*change.*OTHER/);
    runtime.rememberInvestmentRealtimeQuotes([{...liveQuote(8), ticker: 'OTHER', previous_close: 10}]);
    assert.equal(read().unrealized, 0);
    assert.equal(read().eligible, true);
    assert.match(read().coverageTitle, /2 of 3/);
    const filtered = runtime.getInvestmentSummaryDailyBadge([first, second], 'filtered');
    assert.equal(filtered.eligible, true);
    assert.equal(filtered.coverageTitle, '');
    assert.equal(filtered.unrealized, 0);
    runtime.rememberInvestmentRealtimeQuotes([{...liveQuote(200), ticker: 'STALE'}]);
    assert.equal(read().unrealized, 500);
    assert.equal(read().coverageTitle, '');
    runtime.rememberInvestmentRealtimeQuotes([{...liveQuote(200), ticker: 'STALE', missing: true}]);
    assert.equal(read().unrealized, 0);
    assert.match(read().coverageTitle, /STALE/);
    assert.equal(stale.unrealizedPnl, 25);
});

test('a freshness-only update keeps daily subtotal coverage within the selected summary scope', () => {
    runtime.state.investmentTickerSummariesCache = ['TEST', 'OTHER'].map(ticker => ({
        ticker, hasOpenPosition: true, lastPrice: 12, shares: 2, quoteCurrency: 'USD', unrealizedPnl: 7,
    }));
    runtime.rememberInvestmentRealtimeQuotes([liveQuote(12)]);
    const badge = Object.assign(new HTMLElement(), {
        dataset: {}, classList: {toggle: noop},
        setAttribute(key, value) { this[key] = value; },
        removeAttribute(key) { delete this[key]; },
        hasAttribute(key) { return key in this; },
    });
    const row = {dataset: {summaryScope: 'all'}};
    const number = Object.assign(new HTMLElement(), {
        dataset: {}, hasAttribute: () => false,
        closest: selector => selector === '[data-summary-scope]' ? row : badge,
    });
    document.querySelector = selector => selector.includes('summary_daily_unrealized_pnl') ? number : null;
    runtime.renderWorkspaceMetricValueContent = String;
    runtime.syncInvestmentHoldingsLiveBadgeVisibility();
    assert.equal(number.dataset.investmentLiveNumber, '4');
    assert.equal(badge.dataset.quoteCoverage, 'incomplete');
    assert.equal(badge.dataset.quoteStatus, undefined);
    assert.match(badge.title, /OTHER/);
    row.dataset = {summaryScope: 'filtered', summaryTickers: '["TEST"]'};
    runtime.syncInvestmentHoldingsLiveBadgeVisibility();
    assert.equal(number.dataset.investmentLiveNumber, '4');
    assert.equal(badge.dataset.quoteCoverage, undefined);
    assert.equal(badge.title, undefined);
    assert.equal(badge['aria-description'], undefined);
    row.dataset = {summaryScope: 'both', summaryTickers: '["OTHER"]'};
    runtime.syncInvestmentHoldingsLiveBadgeVisibility();
    assert.equal(number.dataset.investmentLiveNumber, '');
    assert.equal(badge.hidden, true);
    assert.equal(badge.dataset.quoteCoverage, undefined);
});

test('an incomplete US batch cannot show a live total even if one price is current', () => {
    runtime.state.investmentProcessedTransactionsCache[0].aggregate_holdings.SECOND = 4;
    assert.equal(runtime.buildInvestmentRealtimeChartPoints([liveQuote(14)]).at(-1).is_realtime, undefined);
});

test('Sunday overnight equity does not roll back on a missing or older quote or an unrelated batch', (t) => {
    t.mock.timers.setTime(Date.parse('2026-12-21T01:07:00Z'));
    runtime.state.investmentMarketSessionState = {
        session: 'overnight', session_date: '2026-12-21', is_realtime_allowed: true,
        exchange_overnight_phase: 'pre_exchange',
    };
    runtime.state.investmentMarketSessionStateLoadedAt = Date.now();
    runtime.updateInvestmentEquityChartDisplay = noop;
    const actual = {
        ...liveQuote(18), status: 'live', session: 'overnight', session_date: '2026-12-21',
        timestamp: '2026-12-20 20:06', observed_at: '2026-12-20T20:06:53-05:00',
    };
    runtime.applyInvestmentRealtimeQuotes([actual], {tickers: ['TEST']});
    const point = runtime.state.investmentChartPointsCache.at(-1);
    assert.equal(point.aggregate_total_equity, 104);
    runtime.applyInvestmentRealtimeQuotes([{...actual, ticker: 'OLD'}], {tickers: ['OLD'], secondary: true});
    assert.equal(runtime.state.investmentChartPointsCache.at(-1), point);
    assert.equal(runtime.shouldShowInvestmentHoldingLiveBadge('TEST'), true);
    for (const rows of [
        [{...actual, price: 17, observed_at: '2026-12-20T20:06:31-05:00'}],
        [],
        [{...actual, price: 12, status: 'last_available', session: 'post', session_date: '2026-12-18',
            timestamp: '2026-12-18 19:59', observed_at: '2026-12-18T19:59:58-05:00'}],
    ]) {
        runtime.applyInvestmentRealtimeQuotes(rows, {tickers: ['TEST']});
        assert.equal(runtime.state.investmentLatestPricesCache.TEST, 18);
        assert.equal(runtime.getInvestmentHoldingsRealtimeState().totalEquity, 104);
        assert.equal(runtime.getInvestmentQuotePresentation('TEST').status, 'last_available');
        assert.match(runtime.getInvestmentQuotePresentation('TEST').title, /20:06:53 ET/);
        assert.ok(!runtime.state.investmentChartPointsCache.at(-1).is_realtime);
    }
    runtime.applyInvestmentRealtimeQuotes([{...actual, price: 19, observed_at: '2026-12-20T20:06:59-05:00'}]);
    assert.equal(runtime.state.investmentChartPointsCache.at(-1).aggregate_total_equity, 108);
    runtime.state.investmentMarketSessionState = {session: 'unavailable', is_realtime_allowed: false};
    runtime.resetInvestmentRealtimeChartState();
    assert.equal(runtime.state.investmentLatestPricesCache.TEST, 19);
    assert.equal(runtime.shouldShowInvestmentHoldingLiveBadge('TEST'), false);
    runtime.state.investmentMarketSessionState = {session: 'pre', session_date: '2026-12-21', is_realtime_allowed: true};
    runtime.resetInvestmentRealtimeChartState();
    assert.equal(runtime.state.investmentLatestPricesCache.TEST, 12);
    assert.equal(runtime.getInvestmentQuotePresentation('TEST').status, 'unavailable');
});

test('an exchange-session response does not relabel the earlier overnight phase as live', (t) => {
    t.mock.timers.setTime(Date.parse('2026-12-07T02:00:30Z'));
    runtime.state.investmentMarketSessionState = {
        session: 'overnight', session_date: '2026-12-07', is_realtime_allowed: true,
        exchange_overnight_phase: 'exchange_session',
    };
    const quote = {
        ...liveQuote(17), source: 'yahoo_chart', session: 'overnight', session_date: '2026-12-07',
        timestamp: '2026-12-06 20:59', observed_at: '2026-12-06T20:59:59-05:00', status: 'live',
    };
    assert.equal(runtime.shouldUseInvestmentUsRealtimeQuote(quote), false);
    runtime.rememberInvestmentRealtimeQuotes([quote]);
    assert.match(runtime.getInvestmentQuotePresentation('TEST').title, /Delayed.*Overnight price before exchange open/);
    quote.timestamp = '2026-12-06 21:00';
    quote.observed_at = '2026-12-06T21:00:01-05:00';
    assert.equal(runtime.shouldUseInvestmentUsRealtimeQuote(quote), true);
    t.mock.timers.tick(152_000);
    assert.equal(runtime.shouldUseInvestmentUsRealtimeQuote(quote), false);
});

test('the price description uses the application language without changing provider names', () => {
    window.WORTHWARD_APP = {language: {
        code: 'es', translations: [{en: 'Live', es: 'En vivo'}, {en: 'Pre-market', es: 'Preapertura'}],
    }};
    runtime.rememberInvestmentRealtimeQuotes([liveQuote(16)]);
    assert.match(runtime.getInvestmentQuotePresentation('TEST').title, /En vivo.*Longbridge.*Preapertura/);
});

test('a blocked provider cannot keep an expired observation live or move its time', (t) => {
    const scheduled = [];
    window.setTimeout = (callback, delay) => scheduled.push({callback, delay});
    window.clearTimeout = noop;
    runtime.updateInvestmentEquityChartDisplay = noop;
    const quote = {
        ...liveQuote(16), status: 'live', timestamp: date + ' 08:12', observed_at: '2026-01-05T08:12:01-05:00',
    };
    runtime.applyInvestmentRealtimeQuotes([quote]);
    assert.equal(scheduled.at(-1).delay, 1_001);
    assert.equal(runtime.state.investmentChartPointsCache.at(-1).is_realtime, true);
    t.mock.timers.tick(1_001);
    scheduled.at(-1).callback();
    assert.equal(runtime.state.investmentChartPointsCache.at(-1).is_realtime, undefined);
    assert.equal(runtime.shouldShowInvestmentHoldingLiveBadge('TEST'), false);
    assert.equal(runtime.getInvestmentStockDetailsRealtimePulseTarget('TEST'), null);
    assert.equal(runtime.getInvestmentQuotePresentation('TEST').status, 'delayed');
    assert.equal(runtime.getInvestmentHoldingDailyBadge('TEST').eligible, true);
    assert.match(runtime.getInvestmentHoldingDailyBadge('TEST').delayedTitle, /Delayed.*08:12:01 ET/);
    assert.match(runtime.getInvestmentQuotePresentation('TEST').title, /08:12:01 ET/);
    assert.equal(runtime.state.investmentLatestPricesCache.TEST, 16);
});

test('a partial response drops explicitly missing prices and preserves valid symbols', async (t) => {
    runtime.buildInvestmentRequestOptions = value => value;
    runtime.isLifecycleInterruptedFetch = () => false;
    const payload = {
        success: false, missing_tickers: ['OTHER'], failures: [{ticker: 'OTHER'}],
        quotes: [liveQuote(16), {...liveQuote(15), ticker: 'OTHER'}],
    };
    t.mock.method(globalThis, 'fetch', async () => ({ok: true, json: async () => payload}));
    assert.deepEqual(await runtime.requestInvestmentRealtimeQuotes(['TEST', 'OTHER']), [liveQuote(16)]);
});

test('a market-session request failure cannot renew a stale session cache indefinitely', async (t) => {
    runtime.buildInvestmentRequestOptions = value => value;
    runtime.INVESTMENT_OVERVIEW_INTRADAY_DAY_COUNTS = {'1w': 5};
    t.mock.method(console, 'warn', noop);
    t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
    const initial = runtime.state.investmentMarketSessionStateLoadedAt;
    t.mock.timers.tick(15_000);
    await runtime.refreshInvestmentMarketSessionState({force: true});
    assert.equal(runtime.state.investmentMarketSessionStateLoadedAt, initial);
    t.mock.timers.tick(15_001);
    await runtime.refreshInvestmentMarketSessionState({force: true});
    assert.equal(runtime.state.investmentMarketSessionState.session, 'unavailable');
    assert.equal(runtime.shouldUseInvestmentUsRealtimeQuote(liveQuote(16)), false);
    assert.equal(runtime.shouldRunInvestmentRealtimeQuotes(), true);
});
