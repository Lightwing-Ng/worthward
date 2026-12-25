/* Code version: v1.0.1
 * Realized P&L uses market history and the posting account's own FX evidence.
 */
import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {createUtils} from './data_utils/context.mjs';
import {createInvestmentFundingMetricsRuntime} from '../../../app/web/static/assets/js/investment/runtime/funding-metrics.js';
import {createInvestmentMetricsImportRuntime} from '../../../app/web/static/assets/js/investment/runtime/metrics-import.js';

const originalWindow = globalThis.window;
const date = '2025-02-03';
const nextDay = '2025-02-04';
const row = (broker, account, type, amount, currency = 'HKD') => ({
    date, broker, account, type, currency,
    normalized: {net_amount: String(amount), cash_flow_amount: String(amount)},
});
const execution = (broker, account, rate) => ({
    ...row(broker, account, 'forex_trade_component', 1, 'USD'),
    ticker: 'USD.HKD', price: rate,
});
const history = (values) => ({dates: Object.keys(values), values});
let runtime;

beforeEach(() => {
    globalThis.window = {WORTHWARD_INVESTMENT_DATA: {
        fx_rate_history_by_currency: {HKD: history({[date]: 8})},
        credit_card_rewards: {status: 'complete', transactions: [], fx_rate_history_by_currency: {}},
    }};
    runtime = {...createUtils()};
    Object.assign(runtime, createInvestmentFundingMetricsRuntime(runtime));
    Object.assign(runtime, createInvestmentMetricsImportRuntime(runtime));
});
afterEach(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
});

function realized(rows, brokerCode = 'all') {
    const benefits = runtime.getBrokerBenefitMetrics(rows, {}, 0);
    const disclosed = runtime.getMetricsRewardDisclosureMetrics(benefits, rows, {brokerCode});
    const current = runtime.getRealizedPnlAttribution(rows, [], disclosed, brokerCode);
    const historical = runtime.getInvestmentHistoricalRealizedPnl(rows, [], {asOfDate: date, brokerCode});
    return {benefits, disclosed, current, historical};
}

test('combined realized cash income equals separate broker results in either row order', () => {
    const bank = [
        row('hsbc', 'A', 'credit_interest', 32),
        row('hsbc', 'A', 'debit_interest', -16),
        row('hsbc', 'A', 'fee', -8),
        row('hsbc', 'A', 'cash_reward', 8),
        row('hsbc', 'A', 'deposit', 80),
    ];
    const investment = [
        execution('longbridge_hk', 'A', 10),
        row('longbridge_hk', 'A', 'kol_reward', 100),
        row('longbridge_hk', 'B', 'kol_reward', 80),
    ];
    const bankPnl = realized(bank, 'hsbc').current.totalRealizedPnl;
    const investmentPnl = realized(investment, 'longbridge_hk').current.totalRealizedPnl;
    assert.equal(bankPnl, 2);
    assert.equal(investmentPnl, 20);
    for (const rows of [[...bank, ...investment], [...bank, ...investment].reverse()]) {
        const {benefits, current, historical} = realized(rows);
        assert.equal(current.totalRealizedPnl, bankPnl + investmentPnl);
        assert.equal(historical, current.totalRealizedPnl);
        assert.equal(benefits.kolRewardIncome, 20);
        assert.equal(benefits.cashRewardIncome, 1);
        const timeline = runtime.buildInvestmentFxRateTimeline(rows);
        assert.equal(runtime.sumKolRewardRealizedIncomeInBaseCurrency(rows, timeline), 20);
        assert.equal(runtime.sumCashRewardRealizedIncomeInBaseCurrency(rows, timeline), 1);
        const funding = runtime.getUsdFundingMetrics(rows);
        assert.equal(funding.totalDeposits, 10);
        assert.equal(funding.interestCharged, 2);
    }
});

test('account executions win same-day ties and a newer market close replaces them', () => {
    const owner = execution('longbridge_hk', 'A', 10);
    const other = execution('longbridge_hk', 'B', 12);
    window.WORTHWARD_INVESTMENT_DATA.fx_rate_history_by_currency.HKD = history({[date]: 8, [nextDay]: 9});
    for (const rows of [[owner, other], [other, owner]]) {
        const timeline = runtime.buildInvestmentFxRateTimeline(rows);
        assert.equal(runtime.getFxRateForDate(timeline, 'HKD', date, owner), 10);
        assert.equal(runtime.getFxRateForDate(timeline, 'HKD', date, other), 12);
        assert.equal(runtime.getFxRateForDate(timeline, 'HKD', nextDay, owner), 9);
        assert.equal(runtime.getFxRateForDate(timeline, 'HKD', '2025-02-02', owner), null);
        assert.equal(runtime.sumCurrentCashLedgerInBaseCurrency({HKD: 80}, date, timeline), 10);
    }
});

test('ticker totals and their historical attribution use the same rate for each account', () => {
    const rows = [
        {...row('hsbc', 'A', 'dividend', 80), ticker: '0700.HK'},
        {...row('longbridge_hk', 'A', 'dividend', 100), ticker: '0700.HK'},
        execution('longbridge_hk', 'A', 10),
        execution('longbridge_hk', 'B', 12),
    ];
    const [ticker] = runtime.buildTickerSummaries(rows, {}, 0, {});
    assert.equal(ticker.realizedPnl, 20);
    assert.deepEqual(ticker.realizedPnlByDate, {[date]: 20});
    assert.deepEqual(Object.fromEntries(ticker.realizedPnlAccounts.map((account) => [
        account.broker, account.realizedPnlBaseRate,
    ])), {hsbc: 1 / 8, longbridge_hk: 1 / 10});
});

test('current security prices use one market FX rate independent of account execution rates', () => {
    const buy = {
        ...row('hsbc', 'A', 'buy', -80), ticker: '0700.HK', quantity_abs: '1',
        normalized: {position_quantity: '1', unit_price: '80', net_amount: '-80'},
    };
    const ticker = runtime.getInvestmentCanonicalTicker(buy.ticker);
    const current = (rows, snapshotBrokerScope) => runtime.buildTickerSummaries(
        rows, {[ticker]: 96}, 0, {}, {snapshotBrokerScope, valuationDate: date},
    ).find((summary) => summary.ticker === ticker);
    const rows = [buy, execution('longbridge_hk', 'A', 10)];
    for (const summary of [current([buy], 'hsbc'), current(rows, 'all')]) {
        assert.equal(summary.marketValue, 12);
        assert.equal(summary.unrealizedPnl, 2);
    }
    window.WORTHWARD_INVESTMENT_DATA.fx_rate_history_by_currency = {};
    assert.equal(current(rows, 'all').marketValue, null);
});

test('replacing market history invalidates a cached slice without changing the transaction array', () => {
    const rows = [row('hsbc', 'A', 'fee', -80), execution('longbridge_hk', 'A', 10)];
    assert.equal(realized(rows).historical, -10);
    window.WORTHWARD_INVESTMENT_DATA.fx_rate_history_by_currency = {HKD: history({[nextDay]: 8})};
    const {current, historical} = realized(rows);
    assert.equal(current.totalRealizedPnl, null);
    assert.ok(Number.isNaN(historical));
});

test('inferred FX legs must share the account even when only source identifiers are present', () => {
    const leg = (account, amount, currency) => ({
        ...row(undefined, undefined, 'forex_trade_component', amount, currency),
        source: {broker: 'longbridge_hk', account}, description: 'FX FROM HKD TO USD',
    });
    const base = leg('A', 10, 'USD');
    const quote = leg('A', -100, 'HKD');
    const unrelated = leg('B', -120, 'HKD');
    const timeline = runtime.buildInvestmentFxRateTimeline([base, quote, unrelated]);
    assert.equal(runtime.getFxRateForDate(timeline, 'HKD', date, base), 10);
    assert.equal(runtime.getFxRateForDate(timeline, 'HKD', date, unrelated), 8);
});

test('statement evidence fills only its own account and never replaces a same-day close', () => {
    const statement = (currency) => ({
        ...row('hsbc', 'A', 'credit_interest', 60, currency),
        source: {statement_currency_to_base_rate_as_of: date, statement_currency_to_base_rate_raw: '6'},
    });
    const bank = statement('CNH');
    const unrelated = row('hsbc', 'B', 'fee', -6, 'CNY');
    const timeline = runtime.buildInvestmentFxRateTimeline([bank, statement('HKD'), unrelated]);
    assert.equal(runtime.getFxRateForDate(timeline, 'HKD', date, bank), 8);
    assert.equal(runtime.getFxRateForDate(timeline, 'CNY', date, bank), 6);
    assert.equal(runtime.convertAmountToBaseCurrencyAtLatestRate(60, 'CNH', timeline, 'USD', bank), 10);
    assert.ok(Number.isNaN(runtime.convertAmountToBaseCurrencyAtLatestRate(60, 'CNY', timeline, 'USD', unrelated)));
    const {current, historical} = realized([bank, unrelated]);
    assert.equal(current.totalRealizedPnl, null);
    assert.equal(current.cashFlowFxUnavailable, true);
    assert.ok(Number.isNaN(historical));
});

test('credit-card postings never borrow FX trades, including trades at the same bank', () => {
    const payload = window.WORTHWARD_INVESTMENT_DATA;
    payload.credit_card_rewards.transactions.push({id: 'cashback', date, currency: 'HKD', amount: '80'});
    const rows = [execution('hsbc', 'A', 10), execution('longbridge_hk', 'A', 12)];
    assert.equal(realized(rows).historical, 10);
    delete payload.fx_rate_history_by_currency.HKD;
    const missing = realized(rows);
    assert.equal(missing.disclosed.creditCardRewardUnavailable, true);
    assert.equal(missing.current.totalRealizedPnl, null);
    assert.ok(Number.isNaN(missing.historical));
    payload.credit_card_rewards.fx_rate_history_by_currency.HKD = history({[date]: 5});
    const restored = realized(rows);
    assert.equal(restored.current.totalRealizedPnl, 16);
    assert.equal(restored.historical, 16);
});

test('IBKR report conversion resolves account aliases and ignores other account executions', () => {
    window.WORTHWARD_INVESTMENT_DATA.broker_snapshots = {primary: {
        broker: 'ibkr', account: 'U90000001', performance_snapshot_authoritative: true,
        performance_snapshot_source: 'ibkr_csv_realized_summary', performance_snapshot_as_of: date,
        performance_snapshot: {HKD: {asset_category: 'Forex', currency: 'HKD', realized_total: '100'}},
    }};
    const rows = [execution('ibkr', 'U***00001', 10), execution('ibkr', 'U***00002', 12)];
    const {current, historical} = realized(rows);
    assert.equal(current.totalRealizedPnl, 10);
    assert.equal(historical, 10);
});

test('IBKR postings resolve masked account aliases and ignore other account executions', () => {
    const rows = [
        execution('ibkr', 'U***00001', 10),
        execution('ibkr', 'U***00002', 12),
        row('ibkr', 'U90000001', 'credit_interest', 100),
    ];
    const {current, historical} = realized(rows, 'ibkr');
    assert.equal(current.totalRealizedPnl, 10);
    assert.equal(historical, 10);
});
