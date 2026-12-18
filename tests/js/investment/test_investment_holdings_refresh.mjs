/* Code version: v1.0.1
 * A Holdings refresh shares work only for the current prices and ledger.
 */
import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {
    createUtils, getInvestmentAggregatePnlCoverage, parseInvestmentOptionalNumber, resolveRealtimeQuoteSource,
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

beforeEach(() => {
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
        formatInvestmentCurrentCash: String, classifyInvestmentUsRealtimeSession: () => 'pre',
        isRealtimeQuotePulseProviderEligible: () => true,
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
        assert.equal(signal, controller.signal);
        sizes.push(new URL(url, 'http://localhost').searchParams.getAll('ticker').length);
        peak = Math.max(peak, ++active);
        await Promise.resolve();
        active -= 1;
        if (sizes.length === 1) throw new Error('connection error');
        controller.abort();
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
    assert.equal(runtime.getInvestmentChartTimelineRealizedPnl(date, {minuteKey: date + ' 09:59'}), 0);
    assert.equal(runtime.getInvestmentChartTimelineRealizedPnl(date, {minuteKey: date + ' 10:00'}), 10);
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
    return {ticker: 'TEST', market: 'US', session: 'pre', session_date: date, timestamp: date + ' 08:15', price};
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
