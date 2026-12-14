/* Code version: v1.0.1
 * A daily chart lookup must match a complete as-of replay, including missing values.
 */
import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {createUtils} from './data_utils/context.mjs';
import {createInvestmentFundingMetricsRuntime} from '../../../app/web/static/assets/js/investment/runtime/funding-metrics.js';

const originalWindow = globalThis.window;
const days = ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05'];
const posting = (day, type, amount, overrides = {}) => ({
    date: days[day], type, broker: 'hsbc', account: 'A', currency: 'HKD',
    normalized: {net_amount: String(amount)}, ...overrides,
});
let runtime;
let payload;

beforeEach(() => {
    payload = {
        fx_rate_history_by_currency: {HKD: {dates: [days[0]], values: {[days[0]]: 8}}},
        credit_card_rewards: {status: 'complete', transactions: []},
    };
    globalThis.window = {WORTHWARD_INVESTMENT_DATA: payload};
    runtime = {...createUtils()};
    Object.assign(runtime, createInvestmentFundingMetricsRuntime(runtime));
});

afterEach(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
});

function lookup(rows) {
    return runtime.buildInvestmentDailyRealizedLookup(rows, runtime.buildInvestmentFxRateTimeline(rows));
}

function replay(rows, day) {
    const eligible = rows.filter((row) => row.date <= day);
    return runtime.getInvestmentHistoricalRealizedPnl(eligible, [], {asOfDate: day, brokerCode: 'all'});
}

test('daily prefixes reuse FX and preserve the original order of cash categories and card IDs', () => {
    const rows = [
        posting(1, 'cash_reward', 80),
        posting(1, 'credit_interest', 16),
        posting(1, 'fee', -8),
        posting(3, 'kol_reward', 100, {broker: 'longbridge_hk'}),
        posting(3, 'forex_trade_component', 1, {
            broker: 'longbridge_hk', ticker: 'USD.HKD', currency: 'USD', price: 10,
        }),
        posting(3, 'debit_interest', -16),
        posting(4, 'cash_reward', -8),
    ];
    payload.credit_card_rewards.transactions = [
        {id: 'card', date: days[3], amount: '80', currency: 'HKD'},
        {id: 'rebate', date: days[2], amount: '8', currency: 'HKD', kind: 'rebate'},
        {id: 'card', date: days[1], amount: '40', currency: 'HKD'},
    ];
    const expected = days.map((day) => replay(rows, day));
    assert.deepEqual(expected, [0, 16, 17, 30, 29]);
    const fx = runtime.buildInvestmentFxRateTimeline(rows);
    runtime.buildInvestmentFxRateTimeline = () => assert.fail('The full FX timeline is already available');
    const daily = runtime.buildInvestmentDailyRealizedLookup(rows, fx);
    runtime.shouldTrackHoldingTicker = () => assert.fail('Daily lookups must not reclassify transactions');
    for (const i of [3, 0, 1, 4, 2, 3]) assert.equal(daily(days[i]), expected[i]);
});

test('an unknown conversion remains unknown even after a later market close', () => {
    payload.fx_rate_history_by_currency = {HKD: {dates: [days[3]], values: {[days[3]]: 8}}};
    const rows = [posting(1, 'fee', -8)];
    const daily = lookup(rows);
    assert.equal(daily(days[0]), 0);
    assert.ok(Number.isNaN(daily(days[1])));
    assert.ok(Number.isNaN(daily(days[4])));
    payload.fx_rate_history_by_currency = {};
    assert.equal(daily(days[0]), undefined);
});

test('a backdated statement cannot supply FX to a prefix before its posting', () => {
    payload.fx_rate_history_by_currency = {};
    const rows = [
        posting(1, 'fee', -8),
        posting(3, 'deposit', 8, {source: {
            statement_currency_to_base_rate_as_of: days[1], statement_currency_to_base_rate_raw: '8',
        }}),
    ];
    const daily = lookup(rows);
    assert.ok(Number.isNaN(replay(rows, days[2])));
    assert.equal(daily(days[2]), undefined);
    assert.equal(daily(days[3]), -1);
    assert.equal(daily(days[4]), replay(rows, days[4]));
    assert.equal(lookup([...rows].reverse())(days[4]), undefined);
    assert.equal(daily(''), undefined);
});

test('card evidence is independent of ledger days and invalidates the index on replacement', () => {
    payload.credit_card_rewards.transactions = [{id: 'unknown', date: days[2], currency: 'HKD', amount: ''}];
    const daily = lookup([]);
    assert.equal(daily(days[1]), 0);
    assert.ok(Number.isNaN(daily(days[2])));
    payload.credit_card_rewards = {status: 'incomplete'};
    assert.equal(daily(days[1]), undefined);
    assert.ok(Number.isNaN(lookup([])(days[1])));
});

test('IBKR details enter at booking and a later accepted report supersedes only covered disposals', () => {
    payload.broker_snapshots = {primary: {
        broker: 'ibkr', account: 'U90000001', performance_snapshot_authoritative: true,
        performance_snapshot_source: 'ibkr_csv_realized_summary', performance_snapshot_as_of: days[3],
        performance_snapshot: {HKD: {asset_category: 'Forex', currency: 'HKD', realized_total: '80'}},
    }};
    const detail = (booked, disposed) => posting(booked, 'forex_trade_component', 1, {
        broker: 'ibkr', account: 'U***00001', broker_realized_pnl_raw: '8',
        source: {
            broker_realized_pnl_source: 'ibkr_forex_pnl_details', broker_realized_pnl_ticker: 'HKD',
            broker_realized_pnl_currency: 'HKD', broker_realized_pnl_date: days[disposed],
        },
    });
    const rows = [detail(2, 1), detail(4, 3), detail(4, 4)];
    const daily = lookup(rows);
    assert.deepEqual(days.map(daily), [0, 0, 1, 10, 11]);
    assert.deepEqual(days.map(daily), days.map((day) => replay(rows, day)));
});
