/* Code version: v1.0.0
 * Compare the chart index to a fresh scoped ledger prefix on first access.
 */
import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {createUtils, INVESTMENT_REPLAY_ORDER_SYMBOL} from './data_utils/context.mjs';
import {createInvestmentDailyPositions} from '../../../app/web/static/assets/js/investment/runtime/daily-valuation.js';
import {createInvestmentFundingMetricsRuntime} from '../../../app/web/static/assets/js/investment/runtime/funding-metrics.js';

const previous = globalThis.window;
const days = ['2026-01-02', '2026-01-05', '2026-01-06', '2026-01-07'];
let runtime;

function trade(day, quantity, price, account = 'A', ticker = 'TEST') {
    return {
        ticker, date: days[day], broker: 'schwab', account, currency: 'USD',
        quantity_abs: String(Math.abs(quantity)), type: quantity < 0 ? 'sell' : 'buy',
        normalized: {unit_price: price, net_amount: -quantity * price},
    };
}

beforeEach(() => {
    globalThis.window = {WORTHWARD_INVESTMENT_DATA: {}};
    runtime = {
        ...createUtils(),
        state: {},
        isInvestmentAggregateSecurityTransferPnlUnavailable: () => false,
    };
    Object.assign(runtime, createInvestmentFundingMetricsRuntime(runtime));
});

afterEach(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
});

function index(rows, closes = {}) {
    runtime.state.investmentRawTransactionsCache = rows;
    runtime.state.investmentTickerClosePricesCache = closes;
    const dailyPositions = createInvestmentDailyPositions(runtime);
    runtime.buildTickerSummaries(rows, {}, 0, closes, {snapshotBrokerScope: 'all', dailyPositions});
    return dailyPositions.build(rows, runtime.buildInvestmentFxRateTimeline(rows));
}

test('the chart values each posting day without replaying transactions on a cache miss', () => {
    const rows = [
        trade(0, 2, 10), trade(0, 3, 12, 'B'), trade(1, -1, 15),
        trade(1, -3, 7, 'A', 'SHORT'), trade(2, 2, 6, 'A', 'SHORT'),
        trade(2, -3, 15, 'B'), trade(3, -1, 20), trade(3, 1, 8, 'A', 'SHORT'),
    ];
    const lookup = index(rows);
    const summarize = runtime.buildTickerSummaries;
    runtime.buildTickerSummaries = () => assert.fail('unexpected pointer-time ledger replay');
    for (const i of [2, 0, 3, 1, 2]) {
        const date = days[i];
        const prices = {TEST: 13 + i, SHORT: 8 + i};
        const summaries = summarize(rows.filter((row) => row.date <= date), prices, 0, {}, {
            useAuthoritativePositionSnapshot: false, useAuthoritativePerformanceSnapshot: false,
            valuationDate: date,
        });
        const open = summaries.filter((row) => row.hasOpenPosition);
        assert.equal(lookup({date}, date, () => prices).unrealizedPnl,
            open.reduce((sum, row) => sum + row.unrealizedPnl, 0));
    }
    assert.ok(Math.abs(lookup({}, days[0], () => ({TEST: 13})).unrealizedPnl - 9) < 1e-9);
    assert.ok(Math.abs(lookup({}, days[0], () => ({TEST: 14})).unrealizedPnl - 14) < 1e-9);
});

test('a missing quote or unresolved transfer is unavailable only while the position is open', () => {
    const lookup = index([trade(0, 3, 10), trade(1, -3, 11)]);
    assert.equal(lookup({}, days[0], () => ({})).unrealizedPnl, null);
    runtime.isInvestmentAggregateSecurityTransferPnlUnavailable = () => true;
    assert.equal(lookup({}, days[0], () => ({TEST: 10})).unrealizedPnl, null);
    assert.equal(lookup({}, days[1], () => ({})).unrealizedPnl, 0);
});

test('a later split or a cross-day lot order cannot rewrite an earlier point', () => {
    const rows = [trade(0, 2, 100), trade(1, 3, 100)];
    const split = index(rows, {TEST: {[days[1]]: 50}});
    assert.equal(split({}, days[0], () => ({TEST: 100})), undefined);
    assert.equal(split({}, days[1], () => ({TEST: 50})).unrealizedPnl, 0);
    rows[0][INVESTMENT_REPLAY_ORDER_SYMBOL] = 2;
    assert.equal(index(rows), null);
    rows[1][INVESTMENT_REPLAY_ORDER_SYMBOL] = 1;
    const ranked = index(rows);
    assert.equal(ranked({}, days[0], () => ({TEST: 100})), undefined);
    assert.equal(ranked({}, days[1], () => ({TEST: 101})).unrealizedPnl, 5);
});

test('intraday points and stale prices, rewards or raw rows bypass the daily index', () => {
    const rows = [trade(0, 1, 10)];
    const lookup = index(rows);
    const prices = () => ({TEST: 11});
    assert.equal(lookup({is_intraday_equity: true}, days[0], prices), undefined);
    runtime.state.investmentTickerClosePricesCache = {};
    assert.equal(lookup({}, days[0], prices), undefined);
    const refreshed = index(rows);
    globalThis.window.WORTHWARD_INVESTMENT_DATA.credit_card_rewards = {};
    assert.equal(refreshed({}, days[0], prices), undefined);
    const replaced = index(rows);
    runtime.state.investmentRawTransactionsCache = rows.slice();
    assert.equal(replaced({}, days[0], prices), undefined);
});
