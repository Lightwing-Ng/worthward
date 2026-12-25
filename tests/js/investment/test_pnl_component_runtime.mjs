/* Code version: v1.0.4
 * Runtime availability retains independently verified P&L components.
 */
import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {
    createUtils, filterAggregateOnlyOverlayTransactions, getInvestmentAggregatePnlCoverage, makeScopedDramTrade,
} from './data_utils/context.mjs';
import {createInvestmentExportHistoryRuntime} from '../../../app/web/static/assets/js/investment/runtime/export-history.js';
import {createInvestmentImportWorkflowRuntime} from '../../../app/web/static/assets/js/investment/runtime/import-workflows.js';
import {createInvestmentRealtimeChartRuntime} from '../../../app/web/static/assets/js/investment/runtime/realtime-chart.js';
import {createInvestmentHoldingsLiveRuntime} from '../../../app/web/static/assets/js/investment/runtime/holdings-live.js';
import {createInvestmentWorkspaceControlsRuntime} from '../../../app/web/static/assets/js/investment/runtime/workspace-controls.js';
import {isInvestmentBrokerFilterAllSelected} from '../../../app/web/static/assets/js/investment/transaction-filters.js';

const previousWindow = globalThis.window;
beforeEach(() => { globalThis.window = {WORTHWARD_INVESTMENT_DATA: {summary: {}}}; });
afterEach(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
});

function makeRuntime(blocked = []) {
    const runtime = {
        ...createUtils(),
        state: {investmentAggregateSecurityTransferState: {pnlUnavailableTickers: new Set(blocked)}},
        escapeHtml: String,
        renderWorkspaceMetricValueContent: String,
    };
    Object.assign(runtime, createInvestmentRealtimeChartRuntime(runtime));
    Object.assign(runtime, createInvestmentHoldingsLiveRuntime(runtime));
    return runtime;
}

test('transfer mutations replace and clear both legs even while other bindings remain', async (t) => {
    const runtime = makeRuntime();
    Object.assign(runtime, createInvestmentWorkspaceControlsRuntime(runtime));
    runtime.buildInvestmentRequestOptions = (options) => options;
    const binding = {
        source_key: 'original', target_key: 'receipt', quantity: '2',
        source_transfer_out_cost_basis: '24', carried_cost_basis: '24',
        status: 'known', method: 'fifo_reconstructed', method_label: 'FIFO reconstructed',
    };
    const original = {type: 'transfer_out', manual_internal_transfer_key: 'original'};
    const alternate = {type: 'transfer_out', manual_internal_transfer_key: 'alternate'};
    const originalAllocations = [
        {source_record_key: 'first', quantity_raw: '2', unit_cost_raw: '12', cost_basis_raw: '24'},
    ];
    const replacementAllocations = [
        {source_record_key: 'second', quantity_raw: '1', unit_cost_raw: '10', cost_basis_raw: '10'},
        {source_record_key: 'third', quantity_raw: '1', unit_cost_raw: '14', cost_basis_raw: '14'},
    ];
    const receipt = {
        type: 'transfer_in', manual_internal_transfer_key: 'receipt',
        carried_cost_basis_source_transfer_key: 'original',
        carried_cost_basis_raw: '24', carried_cost_basis_quantity_raw: '2',
        carried_cost_basis_status: 'known', carried_cost_basis_method: 'fifo_reconstructed',
        carried_cost_basis_allocations: originalAllocations,
    };
    const transactions = [original, alternate, receipt];
    runtime.state.investmentRawTransactionsCache = transactions;
    const toSummary = (...entries) => ({security_transfer_reconciliation: {transfer_basis: entries}});
    window.WORTHWARD_INVESTMENT_DATA.summary = toSummary(binding);
    runtime.applyInvestmentSecurityTransferBasisToTransactions(transactions);
    assert.deepEqual(original.transfer_out_cost_basis_allocations, originalAllocations);
    assert.deepEqual(receipt.carried_cost_basis_allocations, originalAllocations);

    const unrelated = {...binding, source_key: 'other-source', target_key: 'other-receipt'};
    const replacement = {...binding, source_key: 'alternate', allocations: replacementAllocations};
    t.mock.method(globalThis, 'fetch', async (url) => ({
        ok: true,
        json: async () => ({
            success: true,
            summary: url.endsWith('/internal-transfer-binding')
                ? toSummary(replacement, unrelated)
                : toSummary(unrelated),
        }),
    }));
    await runtime.rememberInvestmentInternalTransferBinding('alternate', 'receipt');
    assert.deepEqual(alternate.transfer_out_cost_basis_allocations, replacementAllocations);
    assert.deepEqual(receipt.carried_cost_basis_allocations, replacementAllocations);
    assert.equal(receipt.carried_cost_basis_source_transfer_key, 'alternate');
    assert.equal(receipt.carried_cost_basis_raw, '24');
    assert.equal(Object.hasOwn(original, 'transfer_out_cost_basis_raw'), false);
    assert.equal(Object.hasOwn(original, 'transfer_out_cost_basis_allocations'), false);

    await runtime.rememberInvestmentSecurityTransferAttribution('receipt', '', '');
    assert.deepEqual(alternate, {type: 'transfer_out', manual_internal_transfer_key: 'alternate'});
    assert.deepEqual(receipt, {type: 'transfer_in', manual_internal_transfer_key: 'receipt'});
});

test('explicit malformed allocation evidence cannot fall back to a transfer total after binding refresh', () => {
    const runtime = makeRuntime();
    const binding = {
        source_key: 'source', target_key: 'receipt', quantity: '2',
        source_transfer_out_cost_basis: '24', carried_cost_basis: '24',
        status: 'known', method: 'fifo_reconstructed', method_label: 'FIFO reconstructed',
    };
    const original = {type: 'transfer_out', manual_internal_transfer_key: 'source'};
    const trade = (type, date, quantity, price) => makeScopedDramTrade({
        broker: 'schwab', account: 'TEST-SCHWAB', type, date, quantity, price,
    });
    const receipt = {
        ...trade('transfer_in', '2026-09-14', 2, 0),
        manual_internal_transfer_key: 'receipt',
    };
    const sale = trade('sell', '2026-09-15', 1, 15);
    const setBinding = (entry) => {
        window.WORTHWARD_INVESTMENT_DATA.summary = {
            security_transfer_reconciliation: {transfer_basis: [entry]},
        };
        runtime.applyInvestmentSecurityTransferBasisToTransactions([original, receipt]);
    };
    setBinding(binding);
    const [legacySummary] = runtime.buildTickerSummaries([receipt, sale], {DRAM: 15}, 0);
    assert.equal(legacySummary.realizedPnlLocal, 3);

    for (const allocations of [null, {entries: []}]) {
        setBinding({...binding, allocations});
        assert.deepEqual(original.transfer_out_cost_basis_allocations, allocations);
        assert.deepEqual(receipt.carried_cost_basis_allocations, allocations);
        const [summary] = runtime.buildTickerSummaries([receipt, sale], {DRAM: 15}, 0);
        assert.equal(summary.shares, 1);
        assert.equal(summary.realizedPnlUnavailable, true);
        assert.equal(summary.unrealizedPnlUnavailable, true);

        // Older read responses can put allocation evidence on the receipt.
        setBinding(binding);
        assert.deepEqual(receipt.carried_cost_basis_allocations, allocations);
    }
});

test('historical realized gaps retain known current unrealized values without a transfer marker', () => {
    const runtime = makeRuntime();
    const summary = {
        ticker: 'TEST', hasOpenPosition: true, pnlUnavailable: true,
        realizedPnlUnavailable: true, realizedPnl: null,
        unrealizedPnlUnavailable: false, unrealizedPnl: 20,
    };
    const [result] = runtime.applyInvestmentAggregatePnlAvailability([summary]);
    assert.equal(result, summary);
    assert.equal(result.unrealizedPnl, 20);
    assert.equal(result.securityTransferPnlUnavailable, undefined);
    assert.equal(runtime.isInvestmentRealizedPnlUnavailable(result), true);
    assert.equal(runtime.isInvestmentUnrealizedPnlUnavailable(result), false);
});

test('an unresolved security transfer blocks both components and their reconciliation', () => {
    const runtime = makeRuntime(['TEST']);
    window.WORTHWARD_INVESTMENT_DATA.summary.security_transfer_reconciliation = {
        pnl_unavailable_reason: 'unverified_transfer_basis',
    };
    const original = {
        ticker: 'TEST', hasOpenPosition: true, realizedPnl: 7, unrealizedPnl: 20, totalPnl: 27, totalPnlLocal: 27,
        realizedPnlUnavailable: false, unrealizedPnlUnavailable: false,
        realizedPnlReconciliation: {coverageStatus: 'complete', arithmeticCheck: {valid: true}},
    };
    const [result] = runtime.applyInvestmentAggregatePnlAvailability([original]);
    assert.equal(result.securityTransferPnlUnavailable, true);
    assert.equal(result.realizedPnlUnavailable, true);
    assert.equal(result.unrealizedPnlUnavailable, true);
    assert.equal(result.realizedPnlUnavailableReason, 'unverified_transfer_basis');
    assert.equal(result.unrealizedPnlUnavailableReason, 'unverified_transfer_basis');
    assert.equal(result.realizedPnl, null);
    assert.equal(result.unrealizedPnl, null);
    assert.equal(result.totalPnl, null);
    assert.equal(result.totalPnlLocal, null);
    assert.equal(result.realizedPnlReconciliation.coverageStatus, 'unavailable');
    assert.equal(result.realizedPnlReconciliation.arithmeticCheck.valid, false);
    assert.equal(original.realizedPnl, 7);
    assert.equal(original.unrealizedPnl, 20);
});

test('flat positions retain realized P&L for the current session and have no unrealized exposure', () => {
    const runtime = makeRuntime();
    const date = '2026-07-22';
    runtime.normalizeInvestmentTicker = String;
    runtime.getInvestmentRealtimeQuoteForTicker = () => ({session_date: date});
    const closed = {
        ticker: 'TEST', hasOpenPosition: false, realizedPnlUnavailable: false, realizedPnl: 12,
        unrealizedPnlUnavailable: false, unrealizedPnl: null,
        realizedPnlReconciliation: {realizedPnlByDate: {'2026-07-21': 15, [date]: -3}},
    };
    assert.deepEqual(runtime.resolveInvestmentHoldingDailyPnl(closed), {realized: -3, unrealized: 0});
    runtime.getInvestmentRealtimeQuoteForTicker = () => ({session_date: '2026-07-23'});
    assert.deepEqual(runtime.resolveInvestmentHoldingDailyPnl(closed), {realized: 0, unrealized: 0});
    assert.deepEqual(runtime.resolveInvestmentHoldingDailyPnl({
        ...closed, realizedPnlUnavailable: true, realizedPnl: null,
    }), {realized: null, unrealized: 0});
});

test('unavailable stock metric markup never declares a numeric value', () => {
    const runtime = makeRuntime();
    const markup = runtime.renderInvestmentStockDetailsLiveMetricValueSpan({
        value: 'Unavailable', liveField: 'stock_unrealized_pnl', liveNumber: null,
    }, 'TEST');
    assert.match(markup, /data-investment-live-display="Unavailable"/);
    assert.doesNotMatch(markup, /data-investment-live-number=/);
});

test('stock history defaults to portfolio realized P&L and can display the broker value alongside it', () => {
    const runtime = makeRuntime();
    const brokers = ['hsbc', 'schwab'];
    let selectedBrokers = new Set(brokers);
    Object.assign(runtime, {
        INVESTMENT_DAILY_PNL_DISPLAY_EPSILON: 0.005,
        buildInvestmentStockDetailRows: (rows) => rows,
        filterAggregateOnlyOverlayTransactions,
        formatEventType: String,
        getAvailableInvestmentBrokerCodes: () => brokers,
        getInvestmentBrokerFilterSelectedCodes: () => selectedBrokers,
        getInvestmentBrokerMeta: (broker) => ({label: broker}),
        isInvestmentBrokerFilterAllSelected,
        matchesInvestmentCurrencyFilter: () => true,
        matchesInvestmentDateFilter: () => true,
        normalizeInvestmentBroker: String,
        normalizeInvestmentTicker: String,
    });
    Object.assign(runtime, createInvestmentExportHistoryRuntime(runtime));
    Object.assign(runtime, createInvestmentImportWorkflowRuntime(runtime));
    runtime.state.investmentTickerSummariesCache = [{ticker: 'TEST', realizedPnl: -4}];
    const sale = {
        ticker: 'TEST', ledger_no: 12, broker: 'schwab', currency: 'USD', type: 'sell',
        date: '2026-01-02', amount: 25, rowMarketValue: null,
        rowRealizedPnl: -4, rowPortfolioRealizedPnl: 1.24,
    };
    const render = (row = sale) => runtime.renderInvestmentStockDetailsTableRowsMarkup(
        runtime.buildSafeInvestmentStockDetailRows([row], 'TEST'),
    );

    const defaultMarkup = render();
    assert.match(defaultMarkup, /investment-holdings-value-positive" title="Portfolio realized P&L · Lowest-cost lots first">\+1\.24/);
    assert.doesNotMatch(defaultMarkup, /Broker realized P&L|-4\.00|<br><small>Portfolio/);

    window.WORTHWARD_APP = {investmentShowBrokerRealizedPnl: false};
    assert.equal(render(), defaultMarkup);

    window.WORTHWARD_APP.investmentShowBrokerRealizedPnl = true;
    const bothValuesMarkup = render();
    assert.match(bothValuesMarkup, /investment-holdings-value-negative" title="Broker realized P&L">-4\.00/);
    assert.match(bothValuesMarkup, /<br><small>Portfolio .*investment-holdings-value-positive" title="Portfolio realized P&L · Lowest-cost lots first">\+1\.24/);

    selectedBrokers = new Set(['schwab']);
    const brokerMarkup = render();
    assert.match(brokerMarkup, /investment-holdings-value-negative">-4\.00/);
    assert.doesNotMatch(brokerMarkup, /Portfolio/);

    selectedBrokers = new Set(brokers);
    const missingPortfolioMarkup = render({...sale, rowPortfolioRealizedPnl: null});
    assert.match(missingPortfolioMarkup, /investment-holdings-value-negative">-4\.00/);
    assert.doesNotMatch(missingPortfolioMarkup, /Portfolio/);

    runtime.state.investmentTickerSummariesCache[0].realizedPnlUnavailable = true;
    assert.match(render(), /Broker realized P&L">Unavailable.*Portfolio/);

    runtime.state.investmentAggregateSecurityTransferState.pnlUnavailableTickers.add('TEST');
    assert.doesNotMatch(render(), /Portfolio/);
});


test('a proven flat hard-blocked scope retains unavailable realized P&L and no unrealized exposure', () => {
    const runtime = makeRuntime(['TEST']);
    const [result] = runtime.applyInvestmentAggregatePnlAvailability([{
        ticker: 'TEST', hasOpenPosition: false, shares: 0,
        realizedPnl: 7, unrealizedPnl: null, totalPnl: 7, totalPnlLocal: 7,
    }]);
    assert.equal(result.realizedPnl, null);
    assert.equal(runtime.isInvestmentRealizedPnlUnavailable(result), true);
    assert.equal(result.unrealizedPnl, null);
    assert.equal(runtime.isInvestmentUnrealizedPnlUnavailable(result), false);
    assert.deepEqual(getInvestmentAggregatePnlCoverage([result], {metric: 'unrealized'}), {
        status: 'complete', completeCount: 0, totalCount: 0, missingTickers: [],
    });
    assert.equal(result.totalPnl, null);
    assert.equal(result.totalPnlLocal, null);
});
