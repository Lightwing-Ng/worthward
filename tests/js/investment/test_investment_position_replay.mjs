/* Investment holdings and valuation replay regressions. Code version: v1.0.0 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {inspectInvestmentReplay} from './hsbc_multicurrency_replay_support.mjs';

function trade(ticker = 'TEST', type = 'buy', date = '2026-03-05') {
    return {
        date, ticker, type, broker: 'schwab', account: 'TEST', currency: 'USD',
        quantity_abs: '2', normalized: {unit_price: 10, net_amount: type === 'buy' ? -20 : 20},
    };
}

function fxLeg(ticker, currency, netAmount) {
    return {
        date: '2026-03-04', ticker, currency, type: 'forex_trade_component',
        broker: 'tigertrade', account: 'TEST', quantity_abs: '100',
        normalized: {position_quantity: '100', net_amount: netAmount, unit_price: ticker === 'USD' ? 1 : 8},
        source: {forex_leg: ticker === 'USD' ? 'base' : 'quote'},
    };
}

function exchangeAndBuy(ticker = 'TEST') {
    return {
        brokers: ['tigertrade', 'schwab'],
        broker_summaries: {tigertrade: {starting_cash_by_currency: {HKD: 800}}},
        transactions: [fxLeg('USD.HKD', 'HKD', -800), fxLeg('USD', 'USD', 100), trade(ticker)],
        price_history_by_ticker: {TEST: [{date: '2026-03-05', close: 12}]},
        fx_rate_history_by_currency: {HKD: {values: {'2026-03-04': 8}}},
    };
}

test('FX legs post both cash balances without adding a security to either ledger', async () => {
    await inspectInvestmentReplay(exchangeAndBuy(), ({runtime, processed, chartPoints}) => {
        for (const row of processed.slice(0, 2)) {
            assert.deepEqual(row.aggregate_holdings, {});
            assert.deepEqual(row.broker_holdings, {});
            assert.equal(row.broker_market_value, 0);
            assert.equal(row.aggregate_market_value, 0);
            assert.equal(row.valuation_complete, true);
            assert.deepEqual(row.missing_price_tickers, []);
        }
        assert.deepEqual(processed[1].broker_cash_by_currency, {USD: 100});
        assert.equal(processed[1].broker_total_equity, 100);
        assert.equal(runtime.getInvestmentBrokerSummaryTotalEquity('tigertrade'), 100);
        assert.equal(runtime.state.investmentBaseLatestPricesCache.USD, undefined);
        const latest = processed.at(-1);
        assert.deepEqual(latest.aggregate_holdings, {TEST: 2});
        assert.deepEqual(latest.aggregate_cash_by_currency, {USD: 80});
        assert.equal(latest.aggregate_market_value, 24);
        assert.equal(latest.aggregate_total_equity, 104);
        assert.equal(chartPoints.at(-1).total_equity, latest.aggregate_total_equity);
    });
});

test('a real USD security still requires its own price after an exchange', async () => {
    const payload = exchangeAndBuy('USD');
    await inspectInvestmentReplay(payload, ({processed}) => {
        const latest = processed.at(-1);
        assert.deepEqual(latest.aggregate_holdings, {USD: 2});
        assert.equal(latest.valuation_complete, false);
        assert.deepEqual(latest.missing_price_tickers, ['USD']);
        assert.equal(latest.broker_total_equity, null);
        assert.equal(latest.aggregate_total_equity, null);
    });
    payload.price_history_by_ticker.USD = [{date: '2026-03-05', close: 13}];
    await inspectInvestmentReplay(payload, ({processed}) => {
        assert.equal(processed.at(-1).aggregate_market_value, 26);
        assert.equal(processed.at(-1).aggregate_total_equity, 106);
    });
});

test('legacy signed FX legs convert cash while translation P&L posts no cash', async () => {
    const legs = exchangeAndBuy().transactions.slice(0, 2).map(({normalized, ...row}) => ({
        ...row, amount: normalized.net_amount, price: normalized.unit_price,
    }));
    await inspectInvestmentReplay({
        brokers: ['tigertrade'], starting_cash_by_currency: {HKD: 800},
        transactions: [...legs, {...legs[1], type: 'fx_translation_pnl', date: '2026-03-05', amount: 5}],
        fx_rate_history_by_currency: {HKD: {values: {'2026-03-04': 8}}},
    }, ({processed}) => {
        assert.deepEqual(processed[1].broker_cash_by_currency, {USD: 100});
        assert.deepEqual(processed.at(-1).aggregate_cash_by_currency, {USD: 100});
        assert.deepEqual(processed.at(-1).aggregate_holdings, {});
        assert.equal(processed.at(-1).aggregate_total_equity, 100);
    });
});

test('a foreign quote without an eligible exchange rate leaves equity unavailable', async () => {
    await inspectInvestmentReplay({
        brokers: ['schwab'], transactions: [{...trade('TEST.HK'), currency: 'HKD'}],
        price_history_by_ticker: {'TEST.HK': [{date: '2026-03-05', close: 12}]},
    }, ({processed: [row]}) => {
        assert.equal(row.valuation_complete, false);
        assert.deepEqual(row.missing_price_tickers, []);
        assert.equal(row.broker_market_value, null);
        assert.equal(row.aggregate_total_equity, null);
    });
});

test('a short requires a quote only while its quantity is nonzero', async () => {
    await inspectInvestmentReplay({
        brokers: ['schwab'],
        transactions: [trade('TEST', 'sell', '2026-03-04'), trade()],
    }, ({processed}) => {
        assert.deepEqual(processed[0].aggregate_holdings, {TEST: -2});
        assert.deepEqual(processed[0].missing_price_tickers, ['TEST']);
        assert.deepEqual(processed[1].aggregate_holdings, {});
        assert.deepEqual(processed[1].broker_holdings, {});
        assert.deepEqual(processed[1].missing_price_tickers, []);
        assert.equal(processed[1].aggregate_total_equity, 0);
    });
});

test('missing prices and equity follow the final authoritative quantities', async () => {
    const payload = {
        brokers: ['schwab'], transactions: [trade()],
        summary: {position_snapshot_authoritative: true},
        position_snapshot: {OTHER: {quantity: '3', as_of: '2026-03-05'}},
        price_history_by_ticker: {TEST: [{date: '2026-03-05', close: 12}]},
    };
    await inspectInvestmentReplay(payload, ({processed: [row]}) => {
        assert.deepEqual(row.broker_holdings, {OTHER: 3});
        assert.equal(row.valuation_complete, false);
        assert.deepEqual(row.missing_price_tickers, ['OTHER']);
        assert.equal(row.broker_total_equity, null);
        assert.equal(row.aggregate_total_equity, null);
    });
    payload.position_snapshot = {TEST: {quantity: '0', as_of: '2026-03-05'}};
    payload.price_history_by_ticker = {};
    await inspectInvestmentReplay(payload, ({processed: [row]}) => {
        assert.equal(row.valuation_complete, true);
        assert.deepEqual(row.missing_price_tickers, []);
        assert.equal(row.broker_market_value, 0);
        assert.equal(row.aggregate_total_equity, -20);
    });
});

test('the price cache prefers a current close, then the snapshot, then the latest trade', async () => {
    async function price({closeDate, close = 12, snapshotPrice = 11, asOf = '2026-03-05', targetDay} = {}) {
        return inspectInvestmentReplay({
            brokers: ['schwab'], transactions: [trade()],
            summary: {position_snapshot_authoritative: true},
            position_snapshot: {TEST: {quantity: '2', close_price: snapshotPrice, as_of: asOf}},
            price_history_by_ticker: {TEST: closeDate ? [{date: closeDate, close}] : []},
            section_freshness: {target_trading_day: targetDay},
        }, ({runtime}) => runtime.state.investmentBaseLatestPricesCache.TEST);
    }
    assert.equal(await price({closeDate: '2026-03-05'}), 12);
    assert.equal(await price({closeDate: '2026-03-06'}), 12);
    assert.equal(await price({closeDate: '2026-03-04'}), 11);
    assert.equal(await price({closeDate: '2026-03-05', close: 0}), 11);
    assert.equal(await price({closeDate: '2026-03-06', targetDay: '2026-03-06', asOf: '2026-03-07'}), 12);
    assert.equal(await price(), 11);
    assert.equal(await price({snapshotPrice: null}), 10);
});

test('broker quotes stay separate from aggregate quantity coverage and broker ordering', async () => {
    function brokerSnapshot(broker, date, price) {
        return {
            broker, account: 'TEST', position_snapshot_authoritative: true, position_snapshot_as_of: date,
            position_snapshot: {TEST: {quantity: '2', last_price: price}},
        };
    }
    const schwab = brokerSnapshot('schwab', '2026-03-06', 13);
    const older = brokerSnapshot('tigertrade', '2026-03-05', 11);
    const conflict = brokerSnapshot('tigertrade', '2026-03-06', 11);
    for (const brokers of [['schwab', 'tigertrade'], ['tigertrade', 'schwab']]) {
        for (const [tigertrade, expected] of [[undefined, 13], [older, 13], [conflict, 10]]) {
            await inspectInvestmentReplay({
                brokers, broker_summaries: {schwab, tigertrade},
                transactions: brokers.map((broker) => ({...trade(), broker})),
            }, ({runtime, processed}) => {
                assert.equal(runtime.state.investmentBaseLatestPricesCache.TEST, expected);
                assert.deepEqual(processed.at(-1).aggregate_holdings, {TEST: 4});
            });
        }
    }
});
