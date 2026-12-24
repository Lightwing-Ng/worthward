/* Tests for the canonical Investment URL state contract. Code version: v1.5.0 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    INVESTMENT_URL_STATE_MODULE_VERSION,
    buildInvestmentUrl,
    getInvestmentUrlParameterNames,
    parseInvestmentUrlState,
} from '../../../app/web/static/assets/js/investment/url-state.js';

test('exposes a semantic cache-busting version and the complete query contract', () => {
    assert.match(INVESTMENT_URL_STATE_MODULE_VERSION, /^v\d+\.\d+\.\d+$/);
    assert.deepEqual(getInvestmentUrlParameterNames(), [
        'view',
        'ticker',
        'range',
        'summary',
        'summary-range',
        'metrics-broker',
        'broker',
        'type',
        'currency',
        'description',
        'date',
        'page',
    ]);
});

test('parses the user-facing view slug and every Investment table control', () => {
    const state = parseInvestmentUrlState(
        'http://localhost:8688/trade/investment?view=metrics&range=3m'
            + '&metrics-broker=longbridge_hk&broker=ibkr,longbridge_hk'
            + '&type=buy,sell&currency=hkd&description=unbound&date=2026-08-04&page=3',
    );

    assert.equal(state.view, 'metrics');
    assert.equal(state.range, '3m');
    assert.equal(state.metricsBroker, 'longbridge_hk');
    assert.deepEqual(state.brokerSelection, {
        all: false,
        codes: ['longbridge_hk'],
    });
    assert.deepEqual(state.typeFilter, ['buy', 'sell']);
    assert.equal(state.currencyFilter, 'HKD');
    assert.equal(state.descriptionFilter, 'unbound');
    assert.deepEqual(state.dateFilter, {mode: 'day', value: '2026-08-04'});
    assert.equal(state.page, 3);
});

test('normalizes Metrics broker links to one authoritative single-broker-or-All scope', () => {
    const topBrokerWins = parseInvestmentUrlState(
        'http://localhost:8688/trade/investment?view=metrics&metrics-broker=hsbc&broker=ibkr',
    );
    assert.equal(topBrokerWins.metricsBroker, 'hsbc');
    assert.deepEqual(topBrokerWins.brokerSelection, {all: false, codes: ['hsbc']});
    assert.equal(
        buildInvestmentUrl('http://localhost:8688/trade/investment', topBrokerWins),
        '/trade/investment?view=metrics&metrics-broker=hsbc&broker=hsbc',
    );

    const historyBrokerFallback = parseInvestmentUrlState(
        'http://localhost:8688/trade/investment?view=metrics&broker=ibkr',
    );
    assert.equal(historyBrokerFallback.metricsBroker, 'ibkr');
    assert.deepEqual(historyBrokerFallback.brokerSelection, {all: false, codes: ['ibkr']});
    assert.equal(
        buildInvestmentUrl('http://localhost:8688/trade/investment', historyBrokerFallback),
        '/trade/investment?view=metrics&metrics-broker=ibkr&broker=ibkr',
    );

    const explicitAllWins = parseInvestmentUrlState(
        'http://localhost:8688/trade/investment?view=metrics&metrics-broker=all&broker=hsbc',
    );
    assert.equal(explicitAllWins.metricsBroker, 'all');
    assert.deepEqual(explicitAllWins.brokerSelection, {all: true, codes: []});
    assert.equal(
        buildInvestmentUrl('http://localhost:8688/trade/investment', explicitAllWins),
        '/trade/investment?view=metrics',
    );
});

test('serializes a compact canonical URL and uses the stock range for Stock details', () => {
    const url = buildInvestmentUrl(
        'http://localhost:8688/trade/investment?legacy=keep#stock_panel',
        {
            view: 'stock_details',
            ticker: 'nvda',
            overviewRange: '1y',
            stockDetailsRange: '3m',
            metricsBroker: 'all',
            brokerSelection: {all: false, codes: ['longbridge_hk', 'ibkr']},
            typeFilter: ['sell', 'buy'],
            currencyFilter: 'hkd',
            descriptionFilter: 'unbound',
            dateFilter: {mode: 'month', value: '2026-08'},
            page: 4,
        },
    );

    assert.equal(
        url,
        '/trade/investment?legacy=keep&view=holdings&ticker=NVDA&range=3m'
            + '&broker=ibkr%2Clongbridge_hk&type=buy%2Csell&currency=HKD'
            + '&description=unbound&date=2026-08&page=4',
    );
});

test('opens an inline Holdings detail from the canonical URL or the legacy alias', () => {
    for (const view of ['holdings', 'stock-details']) {
        const state = parseInvestmentUrlState(`/trade/investment?view=${view}&ticker=DRAM&range=ytd`);
        assert.equal(state.view, 'stock_details');
        assert.equal(state.viewSlug, 'holdings');
        assert.equal(state.ticker, 'DRAM');
        assert.equal(state.range, 'ytd');
    }
    assert.equal(parseInvestmentUrlState('/trade/investment?view=holdings').view, 'holdings');
});

test('maps an explicit legacy Overview view to the Holdings summary', () => {
    assert.equal(
        buildInvestmentUrl('http://localhost:8688/trade/investment', {
            view: 'chart',
            overviewRange: 'max',
            stockDetailsRange: 'max',
            metricsBroker: 'all',
            brokerSelection: {all: true, codes: []},
            typeFilter: 'all',
            currencyFilter: 'all',
            descriptionFilter: 'all',
            dateFilter: {mode: 'all', value: ''},
            page: 1,
        }),
        '/trade/investment?view=holdings&summary=expanded',
    );
});

test('migrates legacy Overview range links to the expanded Holdings summary', () => {
    const input = '/trade/investment?view=overview&range=3m&broker=hsbc&page=2';
    const state = parseInvestmentUrlState(input);
    assert.equal(state.view, 'holdings');
    assert.equal(state.viewSlug, 'holdings');
    assert.equal(state.overviewExpanded, true);
    assert.equal(state.overviewRange, '3m');
    assert.equal(
        buildInvestmentUrl(input, state),
        '/trade/investment?view=holdings&summary=expanded&summary-range=3m&broker=hsbc&page=2',
    );
    assert.equal(parseInvestmentUrlState('/trade/investment?view=holdings').overviewExpanded, false);
});

test('resolves conflicting paired ranges once and preserves Auto on reload', () => {
    const input = '/trade/investment?view=holdings&ticker=EUV&range=ytd&summary=expanded&summary-range=1m';
    const state = parseInvestmentUrlState(input);
    assert.equal(state.view, 'stock_details');
    assert.equal(state.ticker, 'EUV');
    assert.equal(state.range, '1m');
    assert.equal(state.overviewExpanded, true);
    assert.equal(state.overviewRange, '1m');
    assert.equal(buildInvestmentUrl(input, state), input.replace('range=ytd', 'range=1m'));
    const auto = '/trade/investment?view=holdings&ticker=EUV&range=auto&summary=expanded';
    const paired = parseInvestmentUrlState(auto);
    assert.equal(paired.overviewRange, 'auto');
    assert.equal(buildInvestmentUrl(auto, paired), auto + '&summary-range=auto');
});

test('keeps range and the shared Metrics broker scope scoped to the active view', () => {
    assert.equal(
        buildInvestmentUrl('http://localhost:8688/trade/investment', {
            view: 'metrics',
            overviewRange: '1w',
            stockDetailsRange: '3m',
            metricsBroker: 'schwab',
            brokerSelection: {all: true, codes: []},
        }),
        '/trade/investment?view=metrics&metrics-broker=schwab&broker=schwab',
    );
    assert.equal(
        buildInvestmentUrl('http://localhost:8688/trade/investment', {
            view: 'holdings',
            overviewRange: '1w',
            stockDetailsRange: '3m',
            metricsBroker: 'schwab',
            brokerSelection: {all: true, codes: []},
        }),
        '/trade/investment?view=holdings',
    );
});

test('reads the legacy Stock details hash during migration', () => {
    const state = parseInvestmentUrlState(
        'http://localhost:8688/trade/investment?ticker=MSFT#investment_stock_details_panel',
    );
    assert.equal(state.view, 'stock_details');
    assert.equal(state.ticker, 'MSFT');
    assert.equal(state.hasExplicitState, true);
});
