/* Safe rendering of imported transaction fields. Code version: v1.0.0. */

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {
    createInvestmentTransactionPresentationUtils,
} from '../../../app/web/static/assets/js/investment/data-utils/transaction-presentation.js';
import {
    createInvestmentExportHistoryRuntime,
} from '../../../app/web/static/assets/js/investment/runtime/export-history.js';
import {
    createInvestmentImportWorkflowRuntime,
} from '../../../app/web/static/assets/js/investment/runtime/import-workflows.js';
import {
    createInvestmentStockDetailsUtils,
} from '../../../app/web/static/assets/js/investment/stock-details.js';
import {
    renderInvestmentChartTooltipRows,
} from '../../../app/web/static/assets/js/investment/chart-primitives.js';

const asset = (path) => new URL('../../../app/web/static/assets/js/' + path, import.meta.url);
const markup = '<em data-test="markup-probe">ledger & labels</em>';
const {escapeHtml} = createInvestmentTransactionPresentationUtils({});

test('History and Stock Details render supplied transaction text in escaped cells and attributes', (t) => {
    const previousWindow = globalThis.window;
    globalThis.window = {};
    t.after(() => {
        if (previousWindow === undefined) delete globalThis.window;
        else globalThis.window = previousWindow;
    });
    const runtime = {
        escapeHtml,
        formatAmount: () => '1.00',
        formatAmountWithCurrency: () => '1.00',
        formatEventType: () => markup,
        formatTransactionCommissionDisplay: () => '0.00',
        formatTransactionCurrency: () => markup,
        formatTransactionDateDisplay: () => markup,
        formatTransactionDescription: () => markup,
        formatInvestmentHistoryCurrencyDisplay: () => markup,
        getAvailableInvestmentBrokerCodes: () => [],
        getInvestmentBrokerFilterSelectedCodes: () => [],
        getInvestmentBrokerMeta: () => ({label: 'Broker'}),
        getInvestmentInternalTransferDirection: () => '',
        getInvestmentResolvedTransferDescription: () => '',
        getOptionalInvestmentNumber: () => null,
        getTransactionBrokerCode: () => 'example',
        getVisibleInvestmentStockDetailTransactions: (rows) => rows,
        isInvestmentBrokerFilterAllSelected: () => false,
        normalizeInvestmentBroker: (value) => value,
        renderWorkspaceMetricValueContent: (value) => escapeHtml(value),
    };
    const historyRenderer = createInvestmentExportHistoryRuntime(runtime);
    runtime.renderInvestmentBrokerCell = historyRenderer.renderInvestmentBrokerCell;
    runtime.renderInvestmentHistoryMetricValue = historyRenderer.renderInvestmentHistoryMetricValue;
    const {renderInvestmentStockDetailsTableRowsMarkup} = createInvestmentImportWorkflowRuntime(runtime);
    const row = {ledger_no: markup, rowRealizedPnl: null, rowMarketValue: null, display_amount: 1};
    const stock = renderInvestmentStockDetailsTableRowsMarkup([row]);
    const history = historyRenderer.renderInvestmentHistoryRowMarkup(row);
    for (const html of [stock, history]) {
        assert.doesNotMatch(html, /<em |data-test="markup-probe"/);
        assert.equal(html.split(escapeHtml(markup)).length - 1, 6 + (html === history ? 1 : 0));
    }
    assert.ok(stock.includes(`data-investment-stock-detail-ledger="${escapeHtml(markup)}"`));
    assert.ok(history.includes(`id="investment_history_row_${escapeHtml(markup)}"`));
});

test('portfolio tooltip treats row values, styles, and identifiers as typed DOM data', (t) => {
    const previous = globalThis.document;
    const list = {
        children: [],
        appendChild(node) { this.children.push(node); },
    };
    globalThis.document = {createElement: () => ({
        children: [],
        dataset: {},
        set innerHTML(value) {
            assert.doesNotMatch(value, /markup-probe/);
            this.children = [{style: {}}, {}, {}, {}];
        },
    })};
    t.after(() => {
        if (previous === undefined) delete globalThis.document;
        else globalThis.document = previous;
    });

    renderInvestmentChartTooltipRows(list, [{
        pnlKey: markup, color: '#0055cc', label: markup, formattedValue: markup,
    }]);
    const [row] = list.children;
    assert.equal(row.dataset.investmentTooltipPnl, markup);
    assert.equal(row.children[0].style.backgroundColor, '#0055cc');
    assert.equal(row.children[2].textContent, markup);
    assert.equal(row.children[3].textContent, markup);
    renderInvestmentChartTooltipRows(list, [{label: 'Market value', value: '1.00'}]);
    assert.equal('investmentTooltipPnl' in row.dataset, false);
    assert.equal(row.children[3].textContent, '1.00');
});


test('destroying Stock Details invalidates pending chart work and hides a portaled tooltip', (t) => {
    const previous = globalThis.document;
    const activeClasses = new Set(['is-visible']);
    globalThis.document = {
        querySelector: () => ({classList: {remove: (value) => activeClasses.delete(value)}}),
    };
    t.after(() => {
        if (previous === undefined) delete globalThis.document;
        else globalThis.document = previous;
    });

    let requestSerial = 41;
    let chart = {canvas: null, destroy: t.mock.fn()};
    const oldChart = chart;
    const {destroyInvestmentStockDetailsPriceChart} = createInvestmentStockDetailsUtils({
        clearInvestmentStockDetailsVisibleLayoutTimer() {},
        getInvestmentStockDetailsPriceChartInstance: () => chart,
        incrementInvestmentStockDetailsPriceChartRequestSerial: () => ++requestSerial,
        setActiveStockDetailsHoverPointRecord: () => {},
        setInvestmentStockDetailsPriceChartInstance: (nextChart) => { chart = nextChart; },
    });
    destroyInvestmentStockDetailsPriceChart();
    assert.equal(requestSerial, 42);
    assert.equal(oldChart.destroy.mock.callCount(), 1);
    assert.equal(chart, null);
    assert.equal(activeClasses.has('is-visible'), false);
});

test('Price Compare escapes both fallback timestamps and unknown timezone labels', async () => {
    const path = asset('price-compare/runtime.js');
    const window = {WORTHWARD_MARKET_SESSIONS: [{market: 'Example', timezone: markup}]};
    vm.runInNewContext(await readFile(path, 'utf8'), {window}, {filename: path.pathname});
    const {formatSharedTooltipDate} = window.WORTHWARD_PRICE_COMPARE_RUNTIME.createSessionAxis({
        bootstrap: {dateDisplay: {
            convertNewYorkWallTimeParts: () => ({
                year: 2026, monthIndex: 11, day: 9, hours: 8, minutes: 0,
            }),
        }},
        chartAxis: {resolveMarketTimeConfig: (ticker) => ({market: ticker})},
    });
    assert.equal(formatSharedTooltipDate(markup), escapeHtml(markup));
    const converted = formatSharedTooltipDate('2026-12-09 08:00', ['HK', 'Example']);
    assert.doesNotMatch(converted, /<em /);
    assert.ok(converted.includes(escapeHtml(markup)));
});

for (const [renderer, variable, label] of [
    ['backtest/chart-controller.js', 'tr', 'Backtest'],
    ['dca.js', 'row', 'DCA'],
]) {
    test(`${label} transaction templates escape trade fields before inserting HTML`, async () => {
        const path = asset(renderer);
        const source = await readFile(path, 'utf8');
        const literal = source.match(new RegExp(
            String.raw`\b${variable}\.innerHTML = (` + '`' + String.raw`[\s\S]*?\n\s+` + '`' + ');',
        ))?.[1];
        assert.ok(literal, 'expected the real paginated transaction row template');
        const html = vm.runInNewContext(literal, {
            displayIndex: 1,
            index: 0,
            showTicker: true,
            trade: {date: markup, ticker: markup, side: markup},
            formatTradeDate: (value) => value,
            formatShares: () => '1',
            renderNumericCell: () => '1.00',
            numericTradeValue: () => 1,
            cash: 1, equity: 1, marketValue: 1, quantity: 1, realizedPnl: 1, unrealizedPnl: 1,
            escapeHtml,
        }, {filename: path.pathname});
        assert.doesNotMatch(html, /<em |data-test="markup-probe"/);
        assert.equal(html.split(escapeHtml(markup)).length - 1, label === 'Backtest' ? 3 : 2);
    });
}
