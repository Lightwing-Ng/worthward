/* Account activity indexing during historical P&L replay. Code version: v1.0.0 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {createUtils, makeScopedDramTrade, setDramTestWindow} from './data_utils/context.mjs';
import {
    createInvestmentSummaryUtils,
} from '../../../app/web/static/assets/js/investment/data-utils/summaries.js';
import {
    createInvestmentReconciliationUtils,
} from '../../../app/web/static/assets/js/investment/data-utils/reconciliation.js';

function replay(t, rows) {
    const previousWindow = globalThis.window;
    t.after(() => {
        if (previousWindow === undefined) delete globalThis.window;
        else globalThis.window = previousWindow;
    });
    setDramTestWindow();
    const utils = createUtils();
    const reconciliation = createInvestmentReconciliationUtils(utils);
    const coverage = [];
    const disposals = [];
    const runtime = {
        ...reconciliation,
        ...utils,
        getInvestmentBrokerPerformanceReplayCoverage(scope, asOf, transactions) {
            coverage.push({scope, transactions});
            return reconciliation.getInvestmentBrokerPerformanceReplayCoverage(scope, asOf, transactions);
        },
        buildInvestmentRealizedPnlReconciliation(options) {
            disposals.push(options.transactions);
            return reconciliation.buildInvestmentRealizedPnlReconciliation(options);
        },
    };
    const summaries = createInvestmentSummaryUtils(runtime).buildTickerSummaries(
        rows, {}, null, {}, {
            useAuthoritativePositionSnapshot: false,
            useAuthoritativePerformanceSnapshot: false,
        },
    );
    assert.equal(disposals.length, coverage.length);
    coverage.forEach(({transactions}, index) => assert.equal(disposals[index], transactions));
    return {coverage, summaries};
}

function trade(day, options = {}) {
    const date = '2026-02-' + String(day).padStart(2, '0');
    return {
        ...makeScopedDramTrade({
            broker: 'schwab', account: 'DESK', date, type: 'buy', quantity: 1, price: 25,
            ...options,
        }),
        currency: options.currency || 'USD',
        security_id: options.securityId || 'FIRST',
        account_type: options.accountType || 'CASH',
    };
}

test('both reconciliation passes receive only the ordered activity for a broker, account, ticker and currency', (t) => {
    const second = {securityId: 'SECOND', accountType: 'MARGIN', account: 'desk'};
    const activity = [
        trade(1), trade(2, {type: 'sell'}),
        trade(3, second), trade(4, {...second, type: 'sell'}),
    ];
    const other = [
        trade(5, {broker: 'ibkr'}), trade(6, {account: 'OTHER'}),
        trade(7, {ticker: 'OTHER'}), trade(8, {currency: 'HKD'}),
    ];
    const {coverage, summaries} = replay(t, [...other, ...activity].reverse());
    const belongsToDesk = (scope) => (
        scope.broker === 'schwab' && scope.accountToken === 'desk'
        && scope.ticker === 'DRAM' && scope.currency === 'USD'
    );
    const shared = coverage.filter(({scope}) => belongsToDesk(scope));
    assert.equal(shared.length, 2);
    assert.deepEqual(shared[0].transactions, activity);
    assert.equal(shared[0].transactions, shared[1].transactions);
    assert.equal(coverage.length, 6);
    for (const entry of coverage) {
        if (!shared.includes(entry)) assert.equal(entry.transactions.length, 1);
    }
    const accounts = summaries.flatMap((row) => row.realizedPnlAccounts).filter(belongsToDesk);
    assert.equal(accounts.length, 2);
    for (const account of accounts) {
        assert.equal(account.reconciliation.baselineDate, '2026-02-04');
        assert.equal(account.reconciliation.asOf.transactionHistory, '2026-02-04');
    }
});

test('adding independent tickers increases the number of rows checked only once per pass', (t) => {
    const rows = Array.from({length: 32}, (_, index) => trade(1, {ticker: 'TEST' + index}));
    const {coverage} = replay(t, rows);
    assert.equal(coverage.length, rows.length);
    assert.equal(coverage.reduce((total, item) => total + item.transactions.length, 0), rows.length);
});
