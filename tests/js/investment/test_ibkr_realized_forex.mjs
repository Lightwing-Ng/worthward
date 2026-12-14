/** Code version: v1.0.0 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {getIbkrRealizedForexPnl} from '../../../app/web/static/assets/js/investment/data-utils/ibkr-realized-forex.js';
import {createUtils} from './data_utils/context.mjs';

const utilities = createUtils();
const account = 'U90000001';

function report(amount, overrides = {}) {
    return {
        broker: 'ibkr', account,
        performance_snapshot_authoritative: true,
        performance_snapshot_source: 'ibkr_csv_realized_summary',
        performance_snapshot_as_of: '2025-05-06',
        performance_snapshot: {
            CAD: {asset_category: 'Forex', currency: 'USD', realized_total: amount, unrealized_total: '6'},
            STOCK: {asset_category: 'Stocks', realized_total: '100', currency: 'USD'},
        },
        ...overrides,
    };
}

function detail(disposalDay, postingDay, amount, overrides = {}) {
    return {
        broker: 'ibkr', account: 'U***00001', type: 'forex_trade_component',
        ticker: 'CAD.USD', currency: 'CAD', net_amount_raw: '40', commission_raw: '-2',
        date: postingDay, broker_realized_pnl_raw: amount,
        source: {
            broker_realized_pnl_source: 'ibkr_forex_pnl_details',
            broker_realized_pnl_ticker: 'CAD', broker_realized_pnl_currency: 'USD',
            broker_realized_pnl_date: disposalDay,
        },
        ...overrides,
    };
}

function total(transactions, payload, options = {}) {
    return getIbkrRealizedForexPnl(transactions, {
        payload,
        getTransactionLotScope: utilities.getTransactionLotScope,
        convertAmountToBaseCurrency: utilities.convertAmountToBaseCurrency,
        ...options,
    });
}

test('accepted account report and uniquely matched later details contribute once', () => {
    const latest = report('-9');
    const payload = {
        broker_snapshots: {primary: latest, secondary: report('4', {account: 'U90000002'})},
        broker_summaries: {ibkr: report('1000', {account: 'U***00001'})},
    };
    const rows = [
        detail('2025-05-06', '2025-05-07', '-3'),
        detail('2025-05-07', '2025-05-08', '-2'),
        detail('2025-05-07', '2025-05-08', '1', {account: 'U90000002'}),
        detail('2025-05-07', '2025-05-08', '500', {source: {}}),
        detail('2025-05-07', '2025-05-08', '600', {type: 'fx_translation_pnl'}),
        detail('2025-05-07', '2025-05-08', '700', {broker: 'other'}),
    ];
    assert.equal(total(rows, payload), -6);
    assert.equal(total(rows, payload, {brokerCode: 'ibkr'}), -6);
    assert.equal(total(rows, payload, {brokerCode: 'other'}), 0);
    assert.equal(total([], payload), -5);
});

test('historical results respect the closed report boundary and actual booking day', () => {
    const payload = {broker_summaries: {ibkr: report('14')}};
    const rows = [
        detail('2025-05-02', '2025-05-03', '5'),
        detail('2025-05-06', '2025-05-07', '9'),
        detail('2025-05-07', '2025-05-08', '-2'),
    ];
    for (const [asOfDate, expected] of [
        ['2025-05-01', 0], ['2025-05-02', 0], ['2025-05-03', 5],
        ['2025-05-06', 14], ['2025-05-07', 14], ['2025-05-08', 12],
    ]) assert.equal(total(rows, payload, {asOfDate}), expected);
    // The caller already filtered native details to the eligible minute.
    assert.equal(total([
        rows[0],
        detail('2025-05-06', '2025-05-06', '4'),
    ], payload, {asOfDate: '2025-05-06', includeDateOnlyThroughAsOf: false}), 9);
});

test('native results booked before the first evidence window remain additive', () => {
    const baseline = report('14', {
        performance_snapshot_realized_evidence_ids: ['accepted'],
        evidence: [{evidence_id: 'accepted', source_artifact_sha256: ['statement']}],
    });
    const payload = {
        broker_snapshots: {primary: baseline},
        source_artifacts: [{
            sha256: 'statement', source_kind: 'ibkr_realized_summary_csv',
            statement_period_start: '2025-05-04', statement_period_end: '2025-05-06',
        }],
    };
    const rows = [
        detail('2025-05-02', '2025-05-03', '-3'),
        detail('2025-05-04', '2025-05-05', '2'),
    ];
    assert.equal(total(rows, payload), 11);
});

test('single-broker legacy reports and dated details use evidenced result currency', () => {
    const entry = report('15');
    const payload = {
        broker: 'ibkr', account, performance_snapshot: entry.performance_snapshot,
        summary: {
            performance_snapshot_authoritative: true,
            performance_snapshot_source: 'ibkr_csv_realized_summary',
            performance_snapshot_as_of: entry.performance_snapshot_as_of,
            base_currency: 'CAD',
        },
    };
    delete entry.performance_snapshot.CAD.currency;
    const row = detail('2025-05-07', '2025-05-08', '10');
    row.source.broker_realized_pnl_currency = 'EUR';
    const conversions = [];
    assert.equal(total([row], payload, {convertAmountToBaseCurrency(amount, currency, date) {
        conversions.push([currency, date]);
        return currency === 'CAD' ? amount / 1.5 : amount * 1.2;
    }}), 22);
    assert.deepEqual(conversions, [['CAD', '2025-05-06'], ['EUR', '2025-05-07']]);
    delete payload.summary.base_currency;
    assert.ok(Number.isNaN(total([], payload)));
    delete row.source.broker_realized_pnl_currency;
    assert.ok(Number.isNaN(total([row], {})));
    assert.ok(Number.isNaN(total([detail('2025-05-07', '2025-05-07', '')], {})));
    assert.ok(Number.isNaN(total([], {broker_snapshots: {a: report('1', {performance_snapshot_as_of: ''})}})));
});
