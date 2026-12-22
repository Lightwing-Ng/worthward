/* Stock details income attribution. Code version: v1.0.0 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {createUtils} from './data_utils/context.mjs';
import {createInvestmentFundingMetricsRuntime} from '../../../app/web/static/assets/js/investment/runtime/funding-metrics.js';
import {createInvestmentStockDetailsIncomeLookup} from '../../../app/web/static/assets/js/investment/stock-details-range.js';

const runtime = createUtils();
const {classifyInvestmentRealizedCashFlow} = createInvestmentFundingMetricsRuntime(runtime);
const posting = (date, type, amount, extra = {}) => ({
    ticker: 'TEST', broker: 'ibkr', account: 'A', currency: 'USD', date, type, amount, ...extra,
});
const lookup = (detailRows, accounts = []) => createInvestmentStockDetailsIncomeLookup({
    ...runtime, classifyInvestmentRealizedCashFlow, baseCurrency: 'USD', detailRows, accounts,
});

test('a performance baseline on a transfer cannot move earlier or later dividends to the transfer date', () => {
    const cash = posting('2026-07-15', 'dividend', 12);
    const account = {
        ...runtime.getTransactionLotScope(cash), source: 'broker_performance_snapshot_plus_boundary_replay',
        reconciliation: {baselineDate: '2026-08-12', asOf: {performanceSnapshot: '2026-09-01'}},
    };
    const at = lookup([
        posting('2026-09-02', 'dividend', 5),
        posting('2026-08-21', 'dividend', 15),
        posting('2026-08-21', 'foreign_tax_withholding', -2),
        posting('2026-08-12', 'transfer_out', 0),
        posting('2026-08-01', 'dividend', 7, {account: 'B'}),
        cash,
    ], [account]);
    // The baseline includes 25 of income. A second account contributes 7 independently.
    assert.deepEqual(at('2026-07-15', 0), {netDividends: 12, tradingPnl: 0, realizedPnl: 12, otherRealized: 0});
    assert.deepEqual(at('2026-08-19', 29), {netDividends: 19, tradingPnl: -3, realizedPnl: 16, otherRealized: 0});
    assert.deepEqual(at('2026-08-21', 29), {netDividends: 32, tradingPnl: -3, realizedPnl: 29, otherRealized: 0});
    assert.deepEqual(at('2026-09-02', 34), {netDividends: 37, tradingPnl: -3, realizedPnl: 34, otherRealized: 0});
    assert.equal(at('2026-07-14', 0).netDividends, 0);
});

test('signed distributions follow Metrics and do not turn other adjustments or reinvestments into trading P&L', () => {
    const day = '2026-07-01';
    const at = lookup([
        posting(day, 'dividend', 8),
        posting(day, 'foreign_tax_withholding', -2),
        posting(day, 'adjustment', 1, {description: 'Tax refund'}),
        posting(day, 'payment_in_lieu', 3),
        posting(day, 'dividend_reinvestment', -8),
        posting(day, 'dividend', 12, {source: {excluded_from_broker_pnl: true}}),
        posting(day, 'adjustment', -4),
    ]);
    assert.deepEqual(at(day, 0), {netDividends: 10, tradingPnl: -6, realizedPnl: 0, otherRealized: -4});
    assert.deepEqual(at(day, null), {netDividends: 10, tradingPnl: null, realizedPnl: null, otherRealized: -4});
});

test('cash uses the realized account FX rate even when the trading loss offsets all income', () => {
    const cash = posting('2026-07-01', 'dividend', 80, {currency: 'HKD'});
    const scope = runtime.getTransactionLotScope(cash);
    const at = lookup([cash], [{...scope, realizedPnlBaseRate: 0.125}]);
    assert.deepEqual(at(cash.date, 0), {netDividends: 10, tradingPnl: -10, realizedPnl: 0, otherRealized: 0});
    const missing = lookup([cash], [{...scope, realizedPnlBaseRate: null}]);
    assert.deepEqual(missing(cash.date, 0), {netDividends: null, tradingPnl: null, realizedPnl: 0, otherRealized: 0});
});

test('a missing posting date cannot turn a future payment into income at every point', () => {
    const at = lookup([posting('', 'dividend', 12)]);
    assert.deepEqual(at('2026-06-01', 3), {netDividends: null, tradingPnl: null, realizedPnl: 3, otherRealized: 0});
});
