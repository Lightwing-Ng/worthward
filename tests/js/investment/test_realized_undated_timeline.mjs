/* Undated broker performance and historical chart attribution. Code version: v1.0.1 */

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

function reconstructedCalibrationFixture(t, {total = 1, currency = 'USD', fileKind = 'test_fixture'} = {}) {
    const previousWindow = globalThis.window;
    t.after(() => { globalThis.window = previousWindow; });
    const performance = {
        currency, realized_total: String(total), realized_total_includes_nonperformance: true,
        calibration_source: 'user_confirmed_broker_performance_calibration',
    };
    const broker = {
        account: 'TEST-ACCOUNT', performance_snapshot_authoritative: true,
        performance_snapshot: {DAILY: performance},
    };
    const data = {
        investment_cost_basis_method: 'fifo',
        broker_summaries: {longbridge_hk: broker},
        fx_rate_history_by_currency: {
            HKD: {dates: ['2026-01-01'], values: {'2026-01-01': 7.8}},
        },
    };
    globalThis.window = {WORTHWARD_INVESTMENT_DATA: data};
    const trade = (type, date, quantity, price, options = {}) => ({
        ...makeScopedDramTrade({
            broker: 'longbridge_hk', account: 'TEST-ACCOUNT', ticker: 'DAILY',
            type, date, quantity, price, fileKind, ...options,
        }),
        currency,
    });
    const transactions = [
        trade('buy', '2026-01-01', 5, 10),
        trade('sell', '2026-01-02', 2, 12),
        trade('sell', '2026-01-03', 3, 9),
    ];
    const utils = createUtils();
    const summary = () => utils.buildTickerSummaries(transactions, {}, 0, {})
        .find((row) => row.ticker === 'DAILY');
    const account = () => summary().realizedPnlAccounts
        .find((entry) => entry.accountId === 'TEST-ACCOUNT');
    return {account, broker, data, performance, trade, transactions, summary};
}

function bidirectionalContractFixture(t, total = 5) {
    const fixture = reconstructedCalibrationFixture(t, {total, fileKind: 'longbridge_fund_details_contract'});
    // Every movement is a priced, dated Fund Details contract. Starting flat,
    // this sequence opens long, crosses short, crosses long, and finally closes.
    fixture.transactions.splice(0, fixture.transactions.length,
        fixture.trade('buy', '2026-01-01', 2, 10),
        fixture.trade('sell', '2026-01-02', 3, 12),
        fixture.trade('buy', '2026-01-03', 3, 9),
        fixture.trade('sell', '2026-01-04', 2, 8));
    fixture.transactions.forEach((txn, index) => {
        txn.net_amount_raw = txn.normalized.net_amount;
        Object.assign(txn.source, {
            row_number: index + 1, fund_details_booking_date: txn.date,
            synthetic_from_unmatched_contract: true,
        });
    });
    return fixture;
}

test('matching undated report preserves each independently reconstructed sale date', (t) => {
    const fixture = reconstructedCalibrationFixture(t);
    // A different account cannot move this report's disposal boundaries.
    fixture.transactions.push(fixture.trade('sell', '2026-02-01', 1, 100, {
        account: 'OTHER-ACCOUNT', brokerRealizedPnl: 100,
    }));
    const account = fixture.account();
    assert.equal(account.realizedPnlLocal, 1);
    assert.deepEqual(account.realizedPnlByDateLocal, {'2026-01-02': 4, '2026-01-03': -3});
    assert.equal(account.reconciliation.timelineCoverage, 'complete');
    assert.equal(account.reconciliation.asOf.performanceSnapshot, '');
    assert.equal(account.reconciliation.firstDisposalDate, '2026-01-02');
    assert.equal(account.reconciliation.lastDisposalDate, '2026-01-03');
    assert.equal(account.reconciliation.closedPositionRealizedWindow, null);
    assert.equal(account.reconciliation.ledgerRealizedPnlByDateLocal, null);
});

test('mismatching undated report retains its total and only bounds a confirmed closed position', (t) => {
    const fixture = reconstructedCalibrationFixture(t, {total: 8});
    const aggregate = fixture.summary().realizedPnlReconciliation;
    assert.equal(aggregate.arithmeticCheck.valid, true);
    assert.equal(aggregate.timelineCoverage, 'latest_only');
    assert.equal(aggregate.undatedRealizedPnlLocal, 8);
    assert.deepEqual(aggregate.realizedPnlByDateLocal, {});
    const account = fixture.account();
    assert.equal(account.realizedPnlLocal, 8);
    assert.deepEqual(account.realizedPnlByDateLocal, {});
    assert.equal(account.reconciliation.timelineCoverage, 'latest_only');
    assert.equal(account.reconciliation.asOf.performanceSnapshot, '');
    assert.deepEqual(account.reconciliation.closedPositionRealizedWindow, {
        firstDisposalDate: '2026-01-02', lastDisposalDate: '2026-01-03',
    });
    assert.deepEqual(account.reconciliation.ledgerRealizedPnlByDateLocal, {
        '2026-01-02': 4, '2026-01-03': -3,
    });
});

test('floating accumulation below one nanounit preserves verified daily amounts', (t) => {
    const fixture = reconstructedCalibrationFixture(t, {total: 1.00000000001});
    assert.equal(fixture.account().reconciliation.timelineCoverage, 'complete');
    assert.deepEqual(fixture.account().realizedPnlByDateLocal, {'2026-01-02': 4, '2026-01-03': -3});
});

test('fully priced closed Fund Details contracts preserve gains across both position directions', (t) => {
    const fixture = bidirectionalContractFixture(t);
    const account = fixture.account();
    assert.equal(account.realizedPnlLocal, 5);
    assert.equal(account.reconciliation.timelineCoverage, 'complete');
    assert.deepEqual(account.realizedPnlByDateLocal, {
        '2026-01-02': 4, '2026-01-03': 3, '2026-01-04': -2,
    });
    assert.equal(account.reconciliation.closedPositionRealizedWindow, null);
});

test('a mismatched closed contract report exposes ledger evidence separately from its total', (t) => {
    const fixture = bidirectionalContractFixture(t, 5.03);
    const account = fixture.account();
    assert.equal(account.realizedPnlLocal, 5.03);
    assert.equal(account.reconciliation.timelineCoverage, 'latest_only');
    assert.deepEqual(account.realizedPnlByDateLocal, {});
    assert.deepEqual(account.reconciliation.ledgerRealizedPnlByDateLocal, {
        '2026-01-02': 4, '2026-01-03': 3, '2026-01-04': -2,
    });
});

test('a matching bidirectional total without original execution cash stays unverified', (t) => {
    const fixture = bidirectionalContractFixture(t);
    delete fixture.transactions[1].net_amount_raw;
    const account = fixture.account();
    assert.equal(account.reconciliation.timelineCoverage, 'latest_only');
    assert.equal(account.reconciliation.ledgerRealizedPnlByDateLocal, null);
});

test('a missing execution price cannot certify opening basis for a later closed contract report', (t) => {
    const fixture = bidirectionalContractFixture(t);
    delete fixture.transactions[0].net_amount_raw;
    delete fixture.transactions[0].price_raw;
    delete fixture.transactions[0].normalized.net_amount;
    delete fixture.transactions[0].normalized.unit_price;
    const account = fixture.account();
    assert.equal(account.reconciliation.timelineCoverage, 'latest_only');
    assert.equal(account.reconciliation.ledgerRealizedPnlByDateLocal, null);
});

test('audited contract replay preserves separately dated broker cash income', (t) => {
    const fixture = bidirectionalContractFixture(t, 7);
    fixture.transactions.push({
        broker: 'longbridge_hk', account: 'TEST-ACCOUNT', ticker: 'DAILY', currency: 'USD',
        type: 'dividend', date: '2026-01-05', net_amount_raw: '2',
        normalized: {net_amount: '2'}, source: {file_kind: 'longbridge_cash_flow'},
    });
    const account = fixture.account();
    assert.equal(account.reconciliation.timelineCoverage, 'complete');
    assert.deepEqual(account.realizedPnlByDateLocal, {
        '2026-01-02': 4, '2026-01-03': 3, '2026-01-04': -2, '2026-01-05': 2,
    });
});

test('an external transfer prevents closed contract replay from certifying opening inventory', (t) => {
    const fixture = bidirectionalContractFixture(t);
    fixture.transactions.unshift(
        fixture.trade('transfer_in', '2025-12-30', 1, 10),
        fixture.trade('transfer_out', '2025-12-31', 1, 10));
    const account = fixture.account();
    assert.equal(account.realizedPnlLocal, 5, 'the confirmed total is unchanged');
    assert.equal(account.reconciliation.timelineCoverage, 'latest_only');
    assert.equal(account.reconciliation.ledgerRealizedPnlByDateLocal, null);
});

test('ordinary bidirectional trade rows do not inherit the audited contract exception', (t) => {
    const fixture = bidirectionalContractFixture(t);
    fixture.transactions.forEach((txn) => { txn.source.file_kind = 'test_fixture'; });
    assert.equal(fixture.account().reconciliation.timelineCoverage, 'latest_only');
});

test('a partial contract scope cannot be certified by a matching report', (t) => {
    const fixture = bidirectionalContractFixture(t);
    fixture.transactions[0].source.file_kind = 'ibkr_web_trade_notification';
    assert.equal(fixture.account().reconciliation.timelineCoverage, 'latest_only');
});

test('unconfirmed or reopened bidirectional contracts retain ordinary coverage defenses', (t) => {
    const fixture = bidirectionalContractFixture(t);
    delete fixture.performance.calibration_source;
    assert.equal(fixture.account().reconciliation.timelineCoverage, 'latest_only');
    fixture.performance.calibration_source = 'user_confirmed_broker_performance_calibration';
    fixture.transactions.push(fixture.trade('buy', '2026-01-05', 1, 10));
    assert.equal(fixture.account().reconciliation.timelineCoverage, 'latest_only');
});

test('sub-cent report differences do not become reconstructed daily evidence', (t) => {
    const fixture = reconstructedCalibrationFixture(t, {total: 1.00000001});
    assert.equal(fixture.account().reconciliation.timelineCoverage, 'latest_only');
});

test('a matching total cannot validate partial unverified tax-lot history', (t) => {
    const fixture = reconstructedCalibrationFixture(t, {fileKind: 'ibkr_web_trade_notification'});
    const account = fixture.account();
    assert.equal(account.status, 'complete', 'the broker total remains authoritative');
    assert.equal(account.reconciliation.timelineCoverage, 'latest_only');
    assert.deepEqual(account.realizedPnlByDateLocal, {});
    assert.equal(account.reconciliation.closedPositionRealizedWindow, null);
});

test('broker-reported amounts retain their sell dates even without reconstructable opening lots', (t) => {
    const fixture = reconstructedCalibrationFixture(t, {fileKind: 'ibkr_web_trade_notification'});
    fixture.transactions.splice(0, fixture.transactions.length,
        fixture.trade('sell', '2026-01-02', 2, 12, {brokerRealizedPnl: 4}),
        fixture.trade('sell', '2026-01-03', 3, 9, {brokerRealizedPnl: -3}));
    const account = fixture.account();
    assert.equal(account.reconciliation.timelineCoverage, 'complete');
    assert.deepEqual(account.realizedPnlByDateLocal, {'2026-01-02': 4, '2026-01-03': -3});
    assert.equal(account.reconciliation.closedPositionRealizedWindow, null);
});

test('closed-position activity bounds do not require reconstructable historical prices', (t) => {
    const fixture = reconstructedCalibrationFixture(t, {total: 8});
    delete fixture.transactions[0].price_raw;
    delete fixture.transactions[0].normalized.unit_price;
    delete fixture.transactions[0].normalized.net_amount;
    const account = fixture.account();
    assert.equal(account.reconciliation.timelineCoverage, 'latest_only');
    assert.deepEqual(account.reconciliation.closedPositionRealizedWindow, {
        firstDisposalDate: '2026-01-02', lastDisposalDate: '2026-01-03',
    });
});

test('a later reopening removes the terminal closed-position bound', (t) => {
    const fixture = reconstructedCalibrationFixture(t, {total: 8});
    fixture.transactions.push(fixture.trade('buy', '2026-01-04', 1, 10));
    const account = fixture.account();
    assert.equal(account.reconciliation.timelineCoverage, 'latest_only');
    assert.equal(account.reconciliation.closedPositionRealizedWindow, null);
});

test('a short position realizes its closed balance on the covering buy, not the opening sell', (t) => {
    const fixture = reconstructedCalibrationFixture(t, {total: 8});
    fixture.transactions.splice(0, fixture.transactions.length,
        fixture.trade('sell', '2026-01-02', 5, 12),
        fixture.trade('buy', '2026-01-03', 5, 10));
    const account = fixture.account();
    assert.equal(account.reconciliation.timelineCoverage, 'latest_only');
    assert.equal(account.reconciliation.firstDisposalDate, '2026-01-03');
    assert.equal(account.reconciliation.lastDisposalDate, '2026-01-03');
    assert.deepEqual(account.reconciliation.closedPositionRealizedWindow, {
        firstDisposalDate: '2026-01-03', lastDisposalDate: '2026-01-03',
    });
});

test('a pure transfer cannot establish a realized closed-position window', (t) => {
    const fixture = reconstructedCalibrationFixture(t, {total: 8});
    fixture.transactions.splice(1, fixture.transactions.length - 1, {
        ...fixture.trade('transfer_out', '2026-01-03', 5, 10),
        transfer_out_cost_basis_raw: '50', transfer_out_cost_basis_status: 'known',
    });
    const account = fixture.account();
    assert.equal(account.reconciliation.timelineCoverage, 'latest_only');
    assert.equal(account.reconciliation.firstDisposalDate, '');
    assert.equal(account.reconciliation.lastDisposalDate, '');
    assert.equal(account.reconciliation.closedPositionRealizedWindow, null);
});

test('dated income after closure keeps its date without moving the disposal bound', (t) => {
    const fixture = reconstructedCalibrationFixture(t, {total: 10});
    fixture.transactions.push({
        broker: 'longbridge_hk', account: 'TEST-ACCOUNT', ticker: 'DAILY', currency: 'USD',
        type: 'dividend', date: '2026-01-05', normalized: {net_amount: '2'},
    });
    const account = fixture.account();
    assert.equal(account.realizedPnlLocal, 10);
    assert.deepEqual(account.realizedPnlByDateLocal, {'2026-01-05': 2});
    assert.deepEqual(account.reconciliation.closedPositionRealizedWindow, {
        firstDisposalDate: '2026-01-02', lastDisposalDate: '2026-01-03',
    });
});

test('zero-total foreign realized reports preserve nonzero daily gains and a base-currency rate', (t) => {
    const fixture = reconstructedCalibrationFixture(t, {total: 0, currency: 'HKD'});
    fixture.transactions.splice(0, fixture.transactions.length,
        fixture.trade('buy', '2026-01-01', 4, 10),
        fixture.trade('sell', '2026-01-02', 2, 12),
        fixture.trade('sell', '2026-01-03', 2, 8));
    const account = fixture.account();
    assert.equal(account.realizedPnlLocal, 0);
    assert.equal(account.realizedPnl, 0);
    assert.deepEqual(account.realizedPnlByDateLocal, {'2026-01-02': 4, '2026-01-03': -4});
    assert.equal(account.reconciliation.timelineCoverage, 'complete');
    assert.equal(account.realizedPnlBaseRate, 1 / 7.8);
});

test('dated performance reports retain their existing reconciliation path', (t) => {
    const fixture = reconstructedCalibrationFixture(t);
    fixture.broker.performance_snapshot_as_of = '2026-01-03';
    const account = fixture.account();
    assert.deepEqual(account.realizedPnlByDateLocal, {'2026-01-03': 1});
    assert.equal(account.reconciliation.closedPositionRealizedWindow, null);
});
