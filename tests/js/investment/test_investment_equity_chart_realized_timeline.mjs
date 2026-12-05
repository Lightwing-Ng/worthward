/* Investment equity-chart realized P&L timeline regressions. Code version: v1.2.0 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createInvestmentEquityChartRuntime,
} from '../../../app/web/static/assets/js/investment/runtime/equity-chart.js';

function createTimelineRuntime(transactions, chartDates) {
    const runtime = {
        state: {
            investmentRawTransactionsCache: transactions,
            investmentChartPointsCache: chartDates.map((date) => ({date})),
        },
        getInvestmentAggregateOnlyTransactions: (rows) => rows,
        getNormalizedTransactionType: (txn) => txn.type,
        getInvestmentCanonicalTicker: (ticker) => String(ticker || '').toUpperCase(),
        normalizeLedgerDate: (value) => String(value || '').slice(0, 10),
        normalizeInvestmentBroker: (value) => String(value || '').toLowerCase(),
        getTransactionBrokerCode: (txn) => txn.broker,
        getInvestmentOverviewSnapshotEffectiveMinuteKey: (txn) => txn.effectiveMinute || '',
        getOptionalInvestmentNumber: (value) => (
            value === null || value === undefined || !Number.isFinite(Number(value))
                ? null
                : Number(value)
        ),
        getInvestmentCanonicalSummaryRealizedPnl: (summary) => summary.realizedPnl,
    };
    return {runtime, chart: createInvestmentEquityChartRuntime(runtime)};
}

const transactions = [
    {broker: 'ibkr', ticker: 'AAA', type: 'sell', date: '2026-03-10'},
    {broker: 'ibkr', ticker: 'AAA', type: 'sell', date: '2026-04-20'},
    {broker: 'hsbc', ticker: 'BBB', type: 'sell', date: '2026-06-05'},
    {broker: 'ibkr', ticker: 'CCC', type: 'sell', date: '2026-02-01'},
];

const summaries = [
    {
        // Broker performance baseline stamped with the artifact as-of date.
        ticker: 'AAA',
        realizedPnl: 150,
        realizedPnlAccounts: [{
            broker: 'ibkr',
            source: 'broker_performance_snapshot',
            realizedPnl: 150,
            realizedPnlLocal: 150,
            realizedPnlByDateLocal: {'2026-09-04': 100, '2026-09-10': 50},
            reconciliation: {
                baselineRealizedPnlLocal: 100,
                asOf: {performanceSnapshot: '2026-09-04'},
            },
        }],
    },
    {
        // Per-sale reconstruction dates are authoritative as-is.
        ticker: 'BBB',
        realizedPnl: 20,
        realizedPnlAccounts: [{
            broker: 'hsbc',
            source: 'account_tax_lot_reconstruction',
            realizedPnl: 20,
            realizedPnlLocal: 20,
            realizedPnlByDateLocal: {'2026-06-05': 20},
            reconciliation: {baselineRealizedPnlLocal: 0, asOf: {}},
        }],
    },
    {
        // A ticker-level remainder without account attribution.
        ticker: 'CCC',
        realizedPnl: 7,
        realizedPnlAccounts: [],
    },
];

test('historical realized P&L dates a broker baseline to its last disposal, not the artifact as-of date', () => {
    const {runtime, chart} = createTimelineRuntime(transactions, ['2026-01-02', '2026-09-22']);
    runtime.state.investmentChartRealizedPnlTimeline = chart.buildInvestmentChartRealizedPnlTimeline(summaries);
    const at = (date) => chart.getInvestmentChartTimelineRealizedPnl(date);

    assert.equal(at('2026-01-31'), 0);
    assert.equal(at('2026-02-01'), 7);
    assert.equal(at('2026-04-19'), 7);
    assert.equal(at('2026-04-20'), 107);
    assert.equal(at('2026-06-05'), 127);
    assert.equal(at('2026-09-09'), 127);
    assert.equal(at('2026-09-22'), 177);
});

test('historical realized P&L totals equal Holdings at the latest point', () => {
    const {runtime, chart} = createTimelineRuntime(transactions, ['2026-01-02', '2026-09-22']);
    runtime.state.investmentChartRealizedPnlTimeline = chart.buildInvestmentChartRealizedPnlTimeline(summaries);
    const holdingsRealizedPnl = summaries.reduce((total, summary) => total + summary.realizedPnl, 0);

    assert.equal(chart.getInvestmentChartTimelineRealizedPnl('2026-09-22'), holdingsRealizedPnl);
});

test('intraday P&L recognizes timed transactions and carries date-only transactions into the next day', () => {
    const date = '2026-09-04';
    const timedSale = {date, effectiveMinute: `${date} 11:06`};
    const dateOnlySale = {date};
    const {runtime, chart} = createTimelineRuntime([timedSale, dateOnlySale], [date, '2026-09-05']);
    runtime.state.investmentChartPnlMetricsByPoint = new WeakMap();
    runtime.state.investmentChartPnlTickerPriceIndex = {};
    runtime.applyInvestmentAggregatePnlAvailability = (rows) => rows;
    let timedSaleAmount = 5;
    runtime.buildTickerSummaries = (pointTransactions) => [{
        ticker: 'AAA',
        realizedPnlAccounts: [{
            status: 'complete',
            realizedPnlByDateLocal: {[date]: pointTransactions.includes(timedSale) ? timedSaleAmount : 0},
        }],
    }];
    runtime.getInvestmentHistoricalRealizedPnl = (transactions, summaries, {includeDateOnlyThroughAsOf}) => (
        includeDateOnlyThroughAsOf ? 2 : 0
    );
    runtime.state.investmentChartRealizedPnlTimeline = chart.buildInvestmentChartRealizedPnlTimeline([
        {
            ticker: 'AAA',
            realizedPnl: 27,
            realizedPnlAccounts: [{
                realizedPnl: 27, realizedPnlLocal: 27, realizedPnlBaseRate: 1,
                realizedPnlByDateLocal: {'2026-09-03': 15, [date]: 12},
                realizedPnlTransactionsByDate: {
                    [date]: [
                        {transaction: timedSale, amountLocal: 5},
                        {transaction: dateOnlySale, amountLocal: 7},
                    ],
                },
            }],
        },
    ]);
    const at = (time) => chart.buildInvestmentHistoricalChartPnlMetrics({
        date: `${date} ${time}`, is_intraday_equity: true,
    }).realizedPnl;
    assert.equal(at('11:05'), 15);
    assert.equal(at('11:06'), 20);
    assert.equal(at('15:59'), 20);
    // Replay through the minute may lack a date-only acquisition included
    // in the confirmed daily ledger.
    timedSaleAmount = 4;
    assert.equal(at('11:06'), 15);
    assert.equal(chart.buildInvestmentHistoricalChartPnlMetrics({date}).realizedPnl, 29);
    assert.equal(chart.getInvestmentChartTimelineRealizedPnl(date), 27);
    assert.equal(chart.getInvestmentChartTimelineRealizedPnl('2026-09-05'), 27);
});

test('offsetting executions retain independent minutes even when daily P&L is zero', () => {
    const date = '2026-09-04';
    const {runtime, chart} = createTimelineRuntime([], [date, '2026-09-05']);
    runtime.state.investmentChartRealizedPnlTimeline = chart.buildInvestmentChartRealizedPnlTimeline([
        {
            ticker: 'AAA',
            realizedPnl: 0,
            realizedPnlAccounts: [{
                realizedPnl: 0, realizedPnlLocal: 0, realizedPnlBaseRate: 0.125,
                realizedPnlByDateLocal: {[date]: 0},
                realizedPnlTransactionsByDate: {
                    [date]: [
                        {transaction: {effectiveMinute: `${date} 11:06`}, amountLocal: 80},
                        {transaction: {effectiveMinute: `${date} 11:07`}, amountLocal: -80},
                    ],
                },
            }],
        },
    ]);
    const at = (minute) => chart.getInvestmentChartTimelineRealizedPnl(date, {
        minuteKey: `${date} ${minute}`,
    });
    assert.equal(at('11:05'), 0);
    assert.equal(at('11:06'), 10);
    assert.equal(at('11:07'), 0);
    assert.equal(chart.getInvestmentChartTimelineRealizedPnl(date), 0);
});

test('broker calibration and an unreconciled account stay at the daily boundary', () => {
    const date = '2026-09-04';
    const {runtime, chart} = createTimelineRuntime([], [date, '2026-09-05']);
    const setAccounts = (secondAccountAmount) => {
        runtime.state.investmentChartRealizedPnlTimeline = chart.buildInvestmentChartRealizedPnlTimeline([
            {
                ticker: 'AAA',
                realizedPnl: 105 + secondAccountAmount,
                realizedPnlAccounts: [
                    {
                        realizedPnl: 105, realizedPnlLocal: 105, realizedPnlBaseRate: 1,
                        realizedPnlByDateLocal: {[date]: 105},
                        realizedPnlTransactionsByDate: {
                            [date]: [{transaction: {effectiveMinute: `${date} 11:06`}, amountLocal: 5}],
                        },
                        reconciliation: {
                            baselineDate: date, baselineRealizedPnlLocal: 100,
                            asOf: {performanceSnapshot: '2026-09-03'},
                        },
                    },
                    {
                        realizedPnl: secondAccountAmount, realizedPnlLocal: secondAccountAmount,
                        realizedPnlBaseRate: 1,
                        realizedPnlByDateLocal: {[date]: secondAccountAmount},
                        realizedPnlTransactionsByDate: {
                            [date]: [{transaction: {effectiveMinute: `${date} 12:01`}, amountLocal: 7}],
                        },
                    },
                ],
            },
        ]);
    };
    const at = (minute) => chart.getInvestmentChartTimelineRealizedPnl(date, {
        minuteKey: `${date} ${minute}`,
    });
    setAccounts(8);
    assert.equal(at('10:00'), 0);
    assert.equal(at('11:06'), 5);
    assert.equal(at('12:01'), 5);
    assert.equal(chart.getInvestmentChartTimelineRealizedPnl(date), 113);
    setAccounts(7);
    assert.equal(at('12:01'), 12);
    assert.equal(chart.getInvestmentChartTimelineRealizedPnl(date), 112);
});

test('a remainder without any disposal enters only the latest chart date', () => {
    const {runtime, chart} = createTimelineRuntime([], ['2026-01-02', '2026-09-22']);
    runtime.state.investmentChartRealizedPnlTimeline = chart.buildInvestmentChartRealizedPnlTimeline([
        {ticker: 'DDD', realizedPnl: 12, realizedPnlAccounts: []},
    ]);

    assert.equal(chart.getInvestmentChartTimelineRealizedPnl('2026-09-21'), 0);
    assert.equal(chart.getInvestmentChartTimelineRealizedPnl('2026-09-22'), 12);
    assert.equal(chart.getInvestmentChartTimelineRealizedPnl('2026-09-22', {
        minuteKey: '2026-09-22 15:59',
    }), 0);
});

test('an unavailable ticker realized value leaves the timeline unavailable', () => {
    const {chart} = createTimelineRuntime(transactions, ['2026-09-22']);

    assert.equal(chart.buildInvestmentChartRealizedPnlTimeline([
        {ticker: 'AAA', realizedPnl: null, realizedPnlAccounts: []},
    ]), null);
});

test('current endpoint keeps the known component when the opposite metric is unavailable', () => {
    const {runtime, chart} = createTimelineRuntime([], ['2026-03-02']);
    runtime.state.investmentCurrentChartPnlMetricsRevision = 0;
    chart.refreshInvestmentChartPnlState({
        pnlUnavailable: true, realizedPnlUnavailable: true, unrealizedPnlUnavailable: false,
        totalRealizedPnl: null, totalUnrealizedPnl: 20, tickerSummaries: [],
    });
    assert.deepEqual(runtime.state.investmentCurrentChartPnlMetrics, {
        realizedPnl: null, unrealizedPnl: 20, cumulativePnl: null,
    });
    chart.refreshInvestmentChartPnlState({
        pnlUnavailable: true, realizedPnlUnavailable: false, unrealizedPnlUnavailable: true,
        totalRealizedPnl: 15, totalUnrealizedPnl: null, tickerSummaries: [],
    });
    assert.deepEqual(runtime.state.investmentCurrentChartPnlMetrics, {
        realizedPnl: 15, unrealizedPnl: null, cumulativePnl: null,
    });
});

test('historical P&L does not inherit an unrelated equity or realized replay coverage gap', () => {
    const {runtime, chart} = createTimelineRuntime([], ['2026-03-02']);
    runtime.state.investmentChartPnlMetricsByPoint = new WeakMap();
    runtime.state.investmentChartPnlTickerPriceIndex = {};
    runtime.state.investmentChartRealizedPnlTimeline = [{date: '2026-03-01', amount: 15}];
    runtime.applyInvestmentAggregatePnlAvailability = (rows) => rows;
    runtime.buildTickerSummaries = () => [{
        ticker: 'AAA', hasOpenPosition: true, pnlUnavailable: true,
        realizedPnl: null, realizedPnlUnavailable: true,
        unrealizedPnl: 20, unrealizedPnlUnavailable: false,
    }];
    runtime.getInvestmentHistoricalRealizedPnl = () => 0;
    const point = {date: '2026-03-02', total_equity: null, valuation_complete: false};
    assert.deepEqual(chart.buildInvestmentHistoricalChartPnlMetrics(point), {
        realizedPnl: 15, unrealizedPnl: 20, cumulativePnl: 35,
    });

    runtime.buildTickerSummaries = () => [{
        ticker: 'AAA', hasOpenPosition: true, pnlUnavailable: true,
        realizedPnl: 15, realizedPnlUnavailable: false,
        unrealizedPnl: null, unrealizedPnlUnavailable: true,
    }];
    assert.deepEqual(chart.buildInvestmentHistoricalChartPnlMetrics({...point}), {
        realizedPnl: 15, unrealizedPnl: null, cumulativePnl: null,
    });
});
