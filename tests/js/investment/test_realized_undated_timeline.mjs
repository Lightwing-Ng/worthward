/* Undated broker performance and historical chart attribution. Code version: v1.0.0 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {createUtils, makeScopedDramTrade, parseInvestmentOptionalNumber} from './data_utils/context.mjs';
import {createInvestmentEquityChartRuntime} from '../../../app/web/static/assets/js/investment/runtime/equity-chart.js';
import {
    createInvestmentEquityChartRealizedTimeline,
} from '../../../app/web/static/assets/js/investment/runtime/equity-chart-realized-timeline.js';

function calibrationFixture(t, {total = 8, currency = 'USD', asOf = '', income = 0, otherSale = false} = {}) {
    const previousWindow = globalThis.window;
    t.after(() => {
        if (previousWindow === undefined) delete globalThis.window;
        else globalThis.window = previousWindow;
    });
    const performance = {
        currency, realized_total: String(total), realized_total_includes_nonperformance: true,
        calibration_source: 'user_confirmed_broker_performance_calibration',
    };
    const broker = {
        account: 'TEST-ACCOUNT', performance_snapshot_authoritative: true,
        performance_snapshot: {DAILY: performance}, performance_snapshot_as_of: asOf,
    };
    globalThis.window = {WORTHWARD_INVESTMENT_DATA: {
        investment_cost_basis_method: 'fifo',
        broker_summaries: {longbridge_hk: broker},
        fx_rate_history_by_currency: {
            HKD: {dates: ['2026-01-01'], values: {'2026-01-01': 8}},
        },
    }};
    const trade = (type, date, quantity, price) => ({
        ...makeScopedDramTrade({
            broker: 'longbridge_hk', account: 'TEST-ACCOUNT', ticker: 'DAILY',
            type, date, quantity, price,
        }),
        currency,
    });
    const transactions = [
        trade('buy', '2026-01-01', 5, 10),
        trade('sell', '2026-01-02', 2, 12),
        trade('sell', '2026-01-03', 3, 9),
    ];
    if (otherSale) {
        // Only the other account sold the security. Its trade broke even.
        transactions.splice(1, 2,
            {...trade('buy', '2026-01-02', 1, 10), account: 'OTHER'},
            {...trade('sell', '2026-01-03', 1, 10), account: 'OTHER'});
    }
    if (income) transactions.push({
        broker: 'longbridge_hk', account: 'TEST-ACCOUNT', ticker: 'DAILY', currency,
        type: 'dividend', date: '2026-01-05', normalized: {net_amount: String(income)},
    });
    const utils = createUtils();
    const [summary] = utils.buildTickerSummaries(transactions, {}, 0, {}, {
        includeRealizedPnlTransactions: true,
    });
    const runtime = {
        ...utils,
        state: {
            investmentRawTransactionsCache: transactions,
            investmentChartPointsCache: [{date: '2026-01-03'}, {date: '2026-01-09'}],
        },
        getInvestmentAggregateOnlyTransactions: (rows) => rows,
        getOptionalInvestmentNumber: parseInvestmentOptionalNumber,
        normalizeInvestmentBroker: (value) => value,
        getTransactionBrokerCode: (row) => row.broker,
        getInvestmentCanonicalSummaryRealizedPnl: (row) => row.realizedPnlReconciliation.realizedPnl,
    };
    const chart = createInvestmentEquityChartRealizedTimeline(runtime);
    runtime.state.investmentChartRealizedPnlTimeline = chart.buildInvestmentChartRealizedPnlTimeline([summary]);
    return {summary, runtime, at: chart.getInvestmentChartTimelineRealizedPnl};
}

test('a disposal does not date an undated broker total or remove it from the latest day', (t) => {
    const {summary, at} = calibrationFixture(t);
    const aggregate = summary.realizedPnlReconciliation;
    assert.equal(aggregate.arithmeticCheck.valid, true);
    assert.equal(aggregate.timelineCoverage, 'latest_only');
    assert.equal(aggregate.undatedRealizedPnlLocal, 8);
    assert.deepEqual(aggregate.realizedPnlByDateLocal, {});
    assert.equal(at('2026-01-03'), 0);
    assert.equal(at('2026-01-09', {minuteKey: '2026-01-09 15:59'}), 0);
    assert.equal(at('2026-01-09'), 8);
});

test('dated income keeps its payment date and contributes once to an undated report', (t) => {
    const {summary, at} = calibrationFixture(t, {total: 10, income: 2});
    assert.equal(summary.realizedPnlReconciliation.undatedRealizedPnlLocal, 8);
    assert.deepEqual(summary.realizedPnlAccounts[0].realizedPnlByDateLocal, {'2026-01-05': 2});
    assert.equal(at('2026-01-04'), 0);
    assert.equal(at('2026-01-05'), 2);
    assert.equal(at('2026-01-09'), 10);
});

test('a different account disposal cannot date a sub-cent undated report', (t) => {
    const {at} = calibrationFixture(t, {otherSale: true, total: 0.003});
    assert.equal(at('2026-01-03'), 0);
    assert.equal(at('2026-01-09'), 0.003);
});

test('a zero foreign report converts dated income and the offsetting remainder at the account rate', (t) => {
    const {summary, at} = calibrationFixture(t, {total: 0, currency: 'HKD', income: 8});
    assert.equal(summary.realizedPnlAccounts[0].realizedPnlBaseRate, 1 / 8);
    assert.equal(at('2026-01-05'), 1);
    assert.equal(at('2026-01-09'), 0);
});

test('a dated report keeps its separate baseline and subsequent income', (t) => {
    const {summary, at} = calibrationFixture(t, {asOf: '2026-01-03', income: 2});
    assert.equal(summary.realizedPnlReconciliation.timelineCoverage, 'complete');
    assert.equal(at('2026-01-03'), 8);
    assert.equal(at('2026-01-05'), 10);
    assert.equal(at('2026-01-09'), 10);
});

test('a cached former endpoint loses its undated remainder when the chart advances', (t) => {
    const {runtime} = calibrationFixture(t, {total: 10, income: 2});
    const {buildInvestmentHistoricalChartPnlMetrics: value} = createInvestmentEquityChartRuntime(runtime);
    const points = runtime.state.investmentChartPointsCache;
    const previous = points.at(-1);
    runtime.state.investmentDailyChartValuation = () => ({extra: 0, unrealizedPnl: 0});
    assert.equal(value(previous).realizedPnl, 10);
    points.push({date: '2026-01-10'});
    assert.equal(value(previous).realizedPnl, 2);
    assert.equal(value(points.at(-1)).realizedPnl, 10);
});
