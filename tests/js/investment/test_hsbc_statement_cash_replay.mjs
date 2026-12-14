/* HSBC statement-day cash reconciliation. Code version: v1.0.0 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
    HSBC_TEST_ACCOUNT,
    inspectInvestmentReplay,
    usdSavingsCash,
} from './hsbc_multicurrency_replay_support.mjs';
import {
    createInvestmentHistoryProjectionRuntime,
} from '../../../app/web/static/assets/js/investment/runtime/history-projection.js';

const digest = 'a'.repeat(64);
const statement = {
    broker: 'hsbc',
    account: HSBC_TEST_ACCOUNT,
    source_kind: 'hsbc_composite_statement_pdf',
    sha256: digest,
    statement_period: '2026-02',
    statement_period_end: '2026-02-10',
};
const scope = 'HSBC|' + HSBC_TEST_ACCOUNT + '|SAVINGS|HKD';

function pasted(date, amount, balance, row = 1, extra = {}) {
    const txn = usdSavingsCash(
        date, amount < 0 ? 'withdrawal' : 'deposit',
        amount.toFixed(2), balance.toFixed(2), row, undefined, {
            file_kind: 'hsbc_multi_currency_cash_account_text',
            cash_balance_authoritative: false,
            account_type: 'HKD Savings',
            statement_date: statement.statement_period_end,
            statement_pdf_source_sha256: digest,
            statement_pdf_statement_period: statement.statement_period,
            statement_pdf_balance_after_raw: balance.toFixed(2),
            ...extra,
        },
    );
    return {...txn, account_type: txn.source.account_type, currency: 'HKD'};
}

function direct(date, amount, balance, row) {
    return pasted(date, amount, balance, row, {
        file_kind: 'hsbc_statement_cash',
        source_format: 'statement_pdf',
        statement_period: statement.statement_period,
        source_file_sha256: digest,
        statement_pdf_source_sha256: undefined,
        statement_pdf_statement_period: undefined,
        statement_pdf_balance_after_raw: undefined,
    });
}

function replay(transactions, artifacts = [statement]) {
    return inspectInvestmentReplay({
        transactions,
        summary: {},
        broker: 'hsbc',
        brokers: ['hsbc'],
        source_artifacts: artifacts,
        fx_rate_history_by_currency: {},
        price_history_by_ticker: {},
    }, ({processed, runtime}) => processed.map((txn) => ({
        direct: runtime.getInvestmentCashBalanceBoundary(txn),
        conflict: txn.cash_balance_evidence_conflict,
        provisional: txn.history_cash_is_provisional,
        source: txn.broker_cash_balance_source,
        balance: txn.broker_cash_by_currency.HKD ?? 0,
        aggregate: txn.aggregate_cash_by_currency.HKD ?? 0,
        savings: txn.calculated_broker_cash_scope_ledger.scopedBalances[scope],
    })));
}

test('legacy paste-local numbers do not collide across days or with the PDF itself', async () => {
    const initial = direct('2026-02-02', 10, 110, 1);
    const first = pasted('2026-02-03', -20, 90);
    const second = pasted('2026-02-04', 40, 130);
    const original = structuredClone(first.source);
    const rows = await replay([initial, first, second]);
    assert.deepEqual(rows.map((row) => row.conflict), [false, false, false]);
    assert.deepEqual(rows.map((row) => row.savings), [110, 90, 130]);
    assert.deepEqual(rows.map((row) => row.aggregate), [110, 90, 130]);
    assert.equal(rows[1].direct, null);
    assert.equal(rows[1].provisional, false);
    assert.equal(rows[1].source, 'hsbc_statement_day_close');
    assert.deepEqual(first.source, original);
});

test('restarted pages and different intraday paste order preserve the sole statement close', async () => {
    const rows = await replay([
        pasted('2026-02-03', -12.75, 87.25, 1, {statement_pdf_balance_after_raw: '107.25'}),
        pasted('2026-02-03', 20, 107.25, 1, {statement_pdf_balance_after_raw: '120.00'}),
        pasted('2026-02-03', 7, 77, 1, {account_type: 'HKD Current'}),
    ]);
    assert.deepEqual(rows.map((row) => row.conflict), [false, false, false]);
    assert.equal(rows.at(-1).savings, 107.25);
    assert.equal(rows.at(-1).aggregate, 184.25);
});

test('a closed cycle needs a preceding verified balance in the same scope', async () => {
    const cycle = [
        pasted('2026-02-04', 10, 120),
        pasted('2026-02-04', -10, 110, 2),
    ];
    assert.equal((await replay(cycle)).at(-1).savings, undefined);
    const rows = await replay([direct('2026-02-03', 10, 110, 1), ...cycle]);
    assert.equal(rows.at(-1).savings, 110);
    assert.equal(rows.at(-1).source, 'hsbc_statement_day_close');
});

test('a corroborating digest without a valid statement remains an ordinary cash delta', async () => {
    const txn = pasted('2026-02-03', 12, 112);
    for (const artifacts of [
        [], [statement, statement],
        [{...statement, account: 'OTHER'}], [{...statement, broker: 'other'}],
        [{...statement, statement_period_end: '2026-02-01'}],
        [{...statement, statement_period_start: '2026-02-04'}],
        [{...statement, source_kind: 'other'}],
    ]) {
        const [row] = await replay([txn], artifacts);
        assert.equal(row.savings, undefined);
        assert.equal(row.balance, 12);
        assert.equal(row.provisional, true);
    }
});

test('malformed amounts, conflicting aliases, and disconnected statement evidence fail closed', async () => {
    for (const extra of [
        {statement_pdf_balance_after_raw: '80.001'},
        {statement_pdf_balance_after_raw: '12e3'},
        {statement_pdf_corroboration_sha256: 'd'.repeat(64)},
        {source_sequence_sha256: 'b'.repeat(64)},
        {statement_pdf_statement_period: '2026-03'},
        {ledger_sequence: 6},
    ]) {
        const [row] = await replay([pasted('2026-02-04', -20, 80, 2, extra)]);
        assert.equal(row.savings, undefined);
        assert.equal(row.balance, -20);
    }
    const rows = await replay([pasted('2026-02-04', 20, 90), pasted('2026-02-04', -5, 65, 2)]);
    assert.equal(rows.at(-1).savings, undefined);
    assert.equal(rows.at(-1).aggregate, 15);
});

test('an overlapping pasted reward cannot double the statement close or swallow a later credit', async () => {
    const extra = {statement_pdf_source_sha256: undefined, statement_pdf_balance_after_raw: undefined};
    const rows = await replay([
        direct('2026-02-04', 75, 175, 1),
        pasted('2026-02-04', 75, 175, 2, extra),
        pasted('2026-02-04', 15, 190, 3, extra),
    ]);
    assert.equal(rows[1].balance, 175);
    assert.equal(rows[2].balance, 190);
});

test('duplicate ownership of a real PDF or pasted sequence still blocks both postings', async () => {
    const sequence = {
        source_sequence_sha256: 'c'.repeat(64),
        statement_pdf_source_sha256: undefined,
        statement_pdf_corroboration_sha256: digest,
    };
    for (const rows of [
        [direct('2026-02-03', 10, 30, 1), direct('2026-02-04', 20, 50, 1)],
        [pasted('2026-02-03', 10, 30, 1, sequence), pasted('2026-02-04', 20, 50, 1, sequence)],
    ]) {
        const result = await replay(rows);
        assert.deepEqual(result.map((row) => row.conflict), [true, true]);
        assert.deepEqual(result.map((row) => row.aggregate), [0, 0]);
    }
});

test('the current broker snapshot cannot price unavailable holdings at zero', () => {
    const runtime = createInvestmentHistoryProjectionRuntime({
        getTransactionBrokerCode: (txn) => txn.broker,
        normalizeInvestmentBroker: (broker) => broker,
    }, {});
    const txn = {
        broker: 'hsbc', broker_cash_balance_source: 'authoritative_current_cash_snapshot',
        broker_display_cash: 15, broker_market_value: null,
    };
    runtime.applyAuthoritativeCurrentBrokerHistoryBoundary([txn]);
    assert.equal(txn.history_broker_cash, 15);
    // Explicitly unavailable equity must block the display's legacy fallback.
    assert.equal(txn.history_broker_equity, null);
    txn.broker_market_value = 0;
    runtime.applyAuthoritativeCurrentBrokerHistoryBoundary([txn]);
    assert.equal(txn.history_broker_equity, 15);
});

test('a signed gap in a statement chain cannot replace a later direct balance', async () => {
    const sequence = {
        source_sequence_sha256: 'b'.repeat(64),
        statement_pdf_source_sha256: undefined,
    };
    const rows = await replay([
        pasted('2026-02-04', -0.25, 0, 1, {...sequence, statement_pdf_corroboration_sha256: digest}),
        pasted('2026-02-04', 0.25, 0.25, 2, {...sequence, statement_pdf_balance_after_raw: undefined}),
        direct('2026-02-04', -0.25, 0.25, 3),
    ]);
    assert.equal(rows.at(-1).savings, 0.25);
    assert.notEqual(rows.at(-1).source, 'hsbc_statement_day_close');
});

test('an uncorroborated closing value or duplicate movement cannot authorize a close', async () => {
    for (const txns of [
        [pasted('2026-02-04', 10, 20, 1, {statement_pdf_balance_after_raw: '25.00'})],
        [
            pasted('2026-02-04', 10, 20),
            pasted('2026-02-04', -10, 10, 2),
            pasted('2026-02-04', 10, 20, 3),
        ],
    ]) {
        const rows = await replay(txns);
        assert.equal(rows.at(-1).savings, undefined);
        assert.equal(rows.at(-1).aggregate, 10);
    }
});

test('a transfer binding that presents the last PDF row first cannot reopen the day', () => {
    const runtime = createInvestmentHistoryProjectionRuntime({
        getTransactionBrokerCode: (txn) => txn.broker,
        normalizeInvestmentBroker: (broker) => broker,
        formatTransactionCurrency: (txn) => txn.currency,
    }, {});
    const earlier = direct('2026-02-03', 30, 50, 1);
    const later = direct('2026-02-03', -50, 0, 2);
    const closings = runtime.buildHsbcStatementCashClosings([later, earlier], [statement], () => false);
    assert.deepEqual(closings.get(earlier), {scopeKey: scope, currency: 'HKD', balance: 0});
    assert.equal(closings.has(later), false);
});
