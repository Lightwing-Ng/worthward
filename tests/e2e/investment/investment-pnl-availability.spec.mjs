/* Code version: v1.0.6
 * Intercepted account evidence keeps P&L component availability independent.
 */
import {expect, test} from '@playwright/test';
import {getInvestmentPortfolioLotAssignmentKey} from '../../../app/web/static/assets/js/investment/data-utils/portfolio-attribution.js';
import {mockInvestmentReadApis} from '../critical_flows/support.mjs';

const trade = (account, type, date, quantity, price = 10) => ({
    broker: 'ibkr', account, ticker: 'TEST', currency: 'USD', type, date,
    datetime: `${date} 12:00:00`, quantity, price,
    amount: (type === 'buy' ? -1 : 1) * quantity * price,
});
const holding = (page, ticker = 'TEST') => page.locator(
    `#investment_holdings_panel:not([hidden]) .investment-holdings-table-scroll tr[data-investment-holdings-ticker="${ticker}"]`,
);
const total = (page, metric) => page.locator(
    `#investment_holdings_panel:not([hidden]) [data-investment-live-field="summary_${metric}_pnl"]`,
);
const stockMetric = (page, label) => page.locator('.investment-stock-details-metric-card')
    .filter({has: page.locator('.trade-metric-label').getByText(label, {exact: true})})
    .locator('.trade-metric-value').first();

async function preparePage(page) {
    await page.clock.setFixedTime(new Date('2026-07-22T14:00:00Z'));
    await page.addInitScript(() => {
        const nativeSetTimeout = window.setTimeout.bind(window);
        window.setTimeout = (callback, delay, ...args) => {
            if (delay === 15_000 && typeof callback === 'function') {
                window.__testPnlQuotePoll = () => callback(...args);
                return 0;
            }
            return nativeSetTimeout(callback, delay, ...args);
        };
    });
}

test('partial historical realized P&L preserves known current unrealized values through quotes and rerender', async ({page}) => {
    await preparePage(page);
    let price = 12;
    await mockInvestmentReadApis(page, {
        transactions: [
            trade('CLOSED', 'sell', '2026-07-01', 10),
            trade('CLOSED', 'buy', '2026-07-02', 10),
            trade('CURRENT', 'buy', '2026-07-21', 10),
        ],
        priceHistoryByTicker: {TEST: [{date: '2026-07-21', close: 11}]},
        realtimeQuotes: () => [{
            ticker: 'TEST', price, timestamp: '2026-07-22 10:00',
            session: 'intraday', session_date: '2026-07-22', market: 'US', source: 'yfinance',
        }],
        marketSession: {session: 'intraday', is_trading_day: true, is_realtime_allowed: true, session_date: '2026-07-22'},
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/trade/investment?view=holdings');
    await expect(holding(page).locator('td').nth(6)).toContainText('Unavailable');
    await expect(holding(page).locator('[data-investment-live-field="unrealized_pnl"]')).toHaveAttribute('data-investment-live-display', '20.00');
    await expect(total(page, 'realized')).toHaveText('Partial · total unavailable');
    await expect(total(page, 'realized')).not.toHaveAttribute('data-investment-live-number');
    await expect(total(page, 'unrealized')).toHaveAttribute('data-investment-live-display', '20.00');
    await expect(total(page, 'cumulative')).toHaveText('Partial · total unavailable');
    await expect(holding(page).locator('[data-investment-live-field="daily_realized_pnl"]')).toHaveCount(0);
    await expect(holding(page).locator('[data-investment-live-field="daily_unrealized_pnl"]')).toHaveAttribute('data-investment-live-display', '+10.00');

    price = 13;
    await expect.poll(() => page.evaluate(() => typeof window.__testPnlQuotePoll)).toBe('function');
    await page.evaluate(() => window.__testPnlQuotePoll());
    await expect(total(page, 'unrealized')).toHaveAttribute('data-investment-live-display', '30.00');
    await expect(total(page, 'realized')).toHaveText('Partial · total unavailable');
    await expect(total(page, 'cumulative')).not.toHaveAttribute('data-investment-live-number');
    await page.reload();
    await expect(total(page, 'unrealized')).toHaveAttribute('data-investment-live-display', '30.00');
    await holding(page).locator('[data-investment-stock-link]').click();
    await expect(stockMetric(page, 'Unrealized P&L')).toHaveText('30.00');
    await expect(stockMetric(page, 'Realized P&L')).toHaveText('Unavailable');
    await expect(stockMetric(page, 'Total P&L')).toHaveText('Unavailable');
    expect(errors).toEqual([]);
});

test('Holdings and broker metrics reconcile reported Forex P&L and margin interest through a quote refresh', async ({page}) => {
    await preparePage(page);
    let price = 12;
    await mockInvestmentReadApis(page, {
        brokers: ['ibkr', 'schwab'],
        transactions: [
            trade('FX-ACCOUNT', 'buy', '2026-07-20', 2, 10),
            {
                broker: 'ibkr', account: 'FX-ACCOUNT', type: 'forex_trade_component',
                date: '2026-07-22', ticker: 'USD.CNH', currency: 'CNH', commission: -2,
                normalized: {net_amount: '-1000', broker_realized_pnl: '1.25'},
                source: {
                    broker_realized_pnl_source: 'ibkr_forex_pnl_details',
                    broker_realized_pnl_currency: 'USD', broker_realized_pnl_ticker: 'CNH',
                    broker_realized_pnl_date: '2026-07-21', broker_realized_pnl_datetime: '2026-07-21, 10:30:00',
                },
            },
            {
                broker: 'schwab', account: 'INTEREST-ACCOUNT', date: '2026-07-22',
                type: 'margin_interest', currency: 'USD', amount: -0.50,
            },
        ],
        brokerSummaries: {ibkr: {
            broker: 'ibkr', account: 'FX-ACCOUNT',
            performance_snapshot_authoritative: true, performance_snapshot_as_of: '2026-07-20',
            performance_snapshot_source: 'ibkr_csv_realized_summary',
            performance_snapshot: {CNH: {asset_category: 'Forex', currency: 'USD', realized_total: '-5'}},
        }},
        priceHistoryByTicker: {TEST: [{date: '2026-07-21', close: 11}]},
        realtimeQuotes: () => [{
            ticker: 'TEST', price, timestamp: '2026-07-22 10:00', session: 'intraday',
            session_date: '2026-07-22', market: 'US', source: 'yfinance',
        }],
        marketSession: {session: 'intraday', is_trading_day: true, is_realtime_allowed: true, session_date: '2026-07-22'},
    });
    await page.goto('/trade/investment?view=holdings');
    await expect(total(page, 'realized')).toHaveAttribute('data-investment-live-display', '-4.25');
    await expect(total(page, 'unrealized')).toHaveAttribute('data-investment-live-display', '4.00');
    await expect(total(page, 'cumulative')).toHaveAttribute('data-investment-live-display', '-0.25');
    price = 13;
    await expect.poll(() => page.evaluate(() => typeof window.__testPnlQuotePoll)).toBe('function');
    await page.evaluate(() => window.__testPnlQuotePoll());
    await expect(total(page, 'cumulative')).toHaveAttribute('data-investment-live-display', '+1.75');
    await expect(total(page, 'realized')).toHaveAttribute('data-investment-live-display', '-4.25');
    const realized = page.locator('#investment_metrics_panel [data-metric-key="realized-pnl"]');
    for (const [broker, expected] of [['ibkr', '-3.75'], ['schwab', '-0.50']]) {
        await page.goto(`/trade/investment?view=metrics&metrics-broker=${broker}`);
        await expect(realized.locator('.trade-metric-value')).toHaveText(expected);
        await realized.hover();
        await realized.locator('[data-investment-metric-breakdown-trigger]').click();
        await expect(realized.locator('.investment-stock-details-metric-breakdown'))
            .toContainText(broker === 'ibkr' ? 'Realized Forex P&L' : 'Interest charged');
    }
});

test('known broker realized P&L remains visible when current native basis is unknown', async ({page}) => {
    await preparePage(page);
    await mockInvestmentReadApis(page, {
        transactions: [trade('CURRENT', 'buy', '2026-07-21', 10)],
        priceHistoryByTicker: {TEST: [{date: '2026-07-21', close: 12}]},
        brokerSummaries: {ibkr: {
            broker: 'ibkr', account: 'CURRENT',
            position_snapshot_authoritative: true, position_snapshot_as_of: '2026-07-21',
            position_snapshot: {TEST: {quantity: '10', cost_basis_status: 'unknown', currency: 'USD', as_of: '2026-07-21'}},
            performance_snapshot_authoritative: true, performance_snapshot_as_of: '2026-07-21',
            performance_snapshot: {TEST: {currency: 'USD', realized_total: '7'}},
        }},
    });
    await page.goto('/trade/investment?view=holdings');
    await expect(holding(page).locator('td').nth(6).locator('.trade-metric-value').first()).toHaveText('7.00');
    const unrealized = holding(page).locator('[data-investment-live-field="unrealized_pnl"]');
    await expect(unrealized).toHaveAttribute('data-investment-live-display', 'Unavailable');
    await expect(unrealized.locator('[data-animated-number-sr]')).toHaveCount(1);
    await expect(unrealized.locator('[data-animated-number-sr]')).toHaveText('Unavailable');
    await expect(total(page, 'realized')).toHaveAttribute('data-investment-live-display', '7.00');
    await expect(total(page, 'unrealized')).not.toHaveAttribute('data-investment-live-number');
    await expect(total(page, 'cumulative')).toContainText('Unavailable');
    await holding(page).locator('[data-investment-stock-link]').click();
    await expect(stockMetric(page, 'Realized P&L')).toHaveText('7.00');
    await expect(stockMetric(page, 'Unrealized P&L')).toHaveText('Unavailable');
    await expect(stockMetric(page, 'Total P&L')).toHaveText('Unavailable');
});

test('unverified security-transfer basis still blocks both P&L components', async ({page}) => {
    await preparePage(page);
    await mockInvestmentReadApis(page, {
        transactions: [trade('CURRENT', 'buy', '2026-07-21', 10)],
        priceHistoryByTicker: {TEST: [{date: '2026-07-21', close: 12}]},
        summary: {security_transfer_reconciliation: {
            aggregate_holdings_available: true, pnl_unavailable_tickers: ['TEST'],
            pnl_unavailable_reason: 'unverified_transfer_basis',
        }},
    });
    await page.goto('/trade/investment?view=holdings');
    await expect(holding(page).locator('td').nth(6)).toContainText('Unavailable');
    const unrealized = holding(page).locator('[data-investment-live-field="unrealized_pnl"]');
    await expect(unrealized).toHaveAttribute('data-investment-live-display', 'Unavailable');
    await expect(unrealized.locator('[data-animated-number-sr]')).toHaveCount(1);
    await expect(unrealized.locator('[data-animated-number-sr]')).toHaveText('Unavailable');
    await expect(total(page, 'realized')).not.toHaveAttribute('data-investment-live-number');
    await expect(total(page, 'unrealized')).not.toHaveAttribute('data-investment-live-number');
    await expect(total(page, 'cumulative')).not.toHaveAttribute('data-investment-live-number');
});


test('an unpriced later acquisition keeps unrealized and cumulative P&L unavailable through quote refresh', async ({page}) => {
    await preparePage(page);
    let price = 12;
    // This source record genuinely has no price, amount, raw, or normalized money.
    const unpricedBuy = {
        broker: 'ibkr', account: 'CURRENT', ticker: 'TEST', currency: 'USD',
        type: 'buy', date: '2026-07-22', quantity: 5,
    };
    await mockInvestmentReadApis(page, {
        transactions: [trade('CURRENT', 'buy', '2026-07-21', 10), unpricedBuy],
        priceHistoryByTicker: {TEST: [{date: '2026-07-21', close: 11}]},
        realtimeQuotes: () => [{
            ticker: 'TEST', price, timestamp: '2026-07-22 10:00',
            session: 'intraday', session_date: '2026-07-22', market: 'US', source: 'yfinance',
        }],
        marketSession: {session: 'intraday', is_trading_day: true, is_realtime_allowed: true, session_date: '2026-07-22'},
    });
    const assertUnknownBasis = async () => {
        await expect(holding(page).locator('td').nth(2)).toHaveText('-');
        await expect(holding(page).locator('td').nth(6).locator('.trade-metric-value').first()).toHaveText('0.00');
        await expect(total(page, 'realized')).toHaveAttribute('data-investment-live-number', '0');
        await expect(total(page, 'realized')).toHaveAttribute('data-investment-live-display', '0.00');
        const unrealized = holding(page).locator('[data-investment-live-field="unrealized_pnl"]');
        await expect(unrealized).toHaveAttribute('data-investment-live-display', 'Unavailable');
        await expect(unrealized.locator('[data-animated-number-sr]')).toHaveCount(1);
        await expect(unrealized.locator('[data-animated-number-sr]')).toHaveText('Unavailable');
        await expect(unrealized).not.toHaveAttribute('data-investment-live-number');
        for (const field of ['unrealized', 'cumulative']) {
            await expect(total(page, field)).toHaveText('Unavailable');
            await expect(total(page, field)).not.toHaveAttribute('data-investment-live-number');
        }
        await expect(holding(page).locator('[data-investment-live-field="daily_unrealized_pnl"]').locator('..')).toBeHidden();
    };
    await page.goto('/trade/investment?view=holdings');
    await expect(holding(page).locator('[data-investment-live-field="last"]')).toHaveAttribute('data-investment-live-display', '12.00');
    await assertUnknownBasis();
    price = 13;
    await expect.poll(() => page.evaluate(() => typeof window.__testPnlQuotePoll)).toBe('function');
    await page.evaluate(() => window.__testPnlQuotePoll());
    // A changed observed quote proves the updater ran; it cannot price the purchase.
    await expect(holding(page).locator('[data-investment-live-field="last"]')).toHaveAttribute('data-investment-live-display', '13.00');
    await assertUnknownBasis();
    await page.reload();
    await expect(holding(page).locator('[data-investment-live-field="last"]')).toHaveAttribute('data-investment-live-display', '13.00');
    await assertUnknownBasis();
});

test('Investment settings persist whether portfolio P&L shows the broker amount alongside it', async ({page}) => {
    await preparePage(page);
    const opening = {...trade('SELLING', 'buy', '2026-07-01', 10, 50), broker: 'schwab'};
    const cheaper = trade('BUYING', 'buy', '2026-07-02', 5, 40);
    const sale = {...trade('SELLING', 'sell', '2026-07-03', 5, 42), broker: 'schwab'};
    await mockInvestmentReadApis(page, {
        brokers: ['ibkr', 'schwab'],
        transactions: [opening, cheaper, sale],
        priceHistoryByTicker: {TEST: [{date: '2026-07-21', close: 42}]},
    });
    const toggle = page.getByRole('checkbox', {name: 'Show broker realized P&L alongside portfolio'});
    const portfolioTitle = 'Portfolio realized P&L · Lowest-cost lots first';

    async function expectDisplay(showBoth) {
        await page.goto('/trade/investment?view=holdings&ticker=TEST');
        const pnl = page.locator('#investment_stock_details tr[data-investment-stock-detail-ledger]')
            .filter({has: page.getByText('Sell', {exact: true})}).locator('td').last();
        await expect(pnl.getByTitle(portfolioTitle, {exact: true})).toHaveText('+10.00');
        if (showBoth) {
            await expect(pnl.getByTitle('Broker realized P&L', {exact: true})).toHaveText('-40.00');
        } else {
            await expect(pnl).toHaveText('+10.00');
        }
    }

    async function saveToggle(enabled) {
        const [response] = await Promise.all([
            page.waitForResponse((response) => (
                new URL(response.url()).pathname === '/settings/investment/action'
                && response.request().method() === 'POST'
            )),
            toggle.press('Space'),
        ]);
        expect([302, 303]).toContain(response.status());
        await page.goto('/settings/investment');
        await expect(toggle).toBeChecked({checked: enabled});
    }

    await page.goto('/settings/investment');
    await expect(toggle).not.toBeChecked();
    await expectDisplay(false);
    await page.goto('/settings/investment');
    await saveToggle(true);
    await expectDisplay(true);
    await page.goto('/settings/investment');
    await saveToggle(false);
    await expectDisplay(false);
});

test('Stock details uses a saved same-day cross-broker lot assignment and labels its provenance', async ({page}) => {
    await preparePage(page);
    const date = '2026-07-21';
    const purchase = {
        ...trade('BUYING', 'buy', date, 5, 40),
        broker: 'hsbc', source: {statement_order_id: 'TEST-ORDER', source_has_intraday_timestamp: false},
    };
    const sale = {
        ...trade('SELLING', 'sell', date, 5, 42), broker: 'schwab', amount: 209.75,
        normalized: {net_amount: '209.75', commission: '0.25'},
        source: {datetime_precision: 'day'},
        manual_internal_transfer_key: `v2:${JSON.stringify(['schwab', 'SELLING', date, 'sell', 'USD', '209.75'])}`,
    };
    const tickerScope = {ticker: 'TEST', currency: 'USD'};
    const purchaseKey = getInvestmentPortfolioLotAssignmentKey(purchase, {
        ...tickerScope, broker: 'hsbc', accountToken: 'buying',
    }, 5);
    const saleKey = getInvestmentPortfolioLotAssignmentKey(sale, {...tickerScope, broker: 'schwab'}, 5);
    const assignments = {[saleKey]: [purchaseKey]};
    await page.route('**/trade/investment?*', async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        const node = /(<script id="investment_portfolio_lot_assignments" type="application\/json">)\{\}(<\/script>)/;
        expect(body).toMatch(node);
        await route.fulfill({response, body: body.replace(node, (_match, start, end) => (
            `${start}${JSON.stringify(assignments)}${end}`
        ))});
    });
    const opening = {...trade('SELLING', 'buy', '2026-07-01', 10, 50), broker: 'schwab'};
    await mockInvestmentReadApis(page, {
        brokers: ['hsbc', 'schwab'], transactions: [opening, purchase, sale],
        priceHistoryByTicker: {TEST: [{date, close: 42}]},
    });
    await page.goto('/trade/investment?view=holdings&ticker=TEST');
    const pnl = page.locator('#investment_stock_details tr[data-investment-stock-detail-ledger]')
        .filter({has: page.getByText('Sell', {exact: true})}).locator('td').last();
    await expect(pnl.getByTitle('Portfolio realized P&L · User-assigned lots')).toHaveText('+9.75');
    await expect(pnl).toHaveText('+9.75');
});

test('Holdings daily realized P&L follows the assigned cross-day Portfolio sale across quote refreshes', async ({page}) => {
    await preparePage(page);
    const previousDate = '2026-07-21';
    const sessionDate = '2026-07-22';
    const purchase = {
        ...trade('BUYING', 'buy', previousDate, 5, 40),
        broker: 'hsbc', source: {statement_order_id: 'TEST-CROSS-DAY', source_has_intraday_timestamp: false},
    };
    const sale = {
        ...trade('SELLING', 'sell', sessionDate, 5, 42), broker: 'schwab', amount: 209.75,
        normalized: {net_amount: '209.75', commission: '0.25'},
        source: {datetime_precision: 'day'},
        manual_internal_transfer_key: `v2:${JSON.stringify(['schwab', 'SELLING', sessionDate, 'sell', 'USD', '209.75'])}`,
    };
    const tickerScope = {ticker: 'TEST', currency: 'USD'};
    const purchaseKey = getInvestmentPortfolioLotAssignmentKey(purchase, {
        ...tickerScope, broker: 'hsbc', accountToken: 'buying',
    }, 5);
    const saleKey = getInvestmentPortfolioLotAssignmentKey(sale, {...tickerScope, broker: 'schwab'}, 5);
    await page.route('**/trade/investment?*', async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        const node = /(<script id="investment_portfolio_lot_assignments" type="application\/json">)\{\}(<\/script>)/;
        expect(body).toMatch(node);
        const assignments = JSON.stringify({[saleKey]: [purchaseKey]});
        await route.fulfill({response, body: body.replace(node, (_match, start, end) => `${start}${assignments}${end}`)});
    });

    let price = 42;
    await mockInvestmentReadApis(page, {
        brokers: ['hsbc', 'schwab'],
        transactions: [
            {...trade('SELLING', 'buy', '2026-07-01', 10, 50), broker: 'schwab'},
            {...trade('BUYING', 'buy', '2026-07-20', 5, 35), broker: 'hsbc'},
            purchase,
            sale,
            {broker: 'hsbc', account: 'BUYING', ticker: 'TEST', currency: 'USD',
                type: 'dividend', date: sessionDate, amount: 2.5},
            {...trade('SELLING', 'buy', previousDate, 10, 20), broker: 'schwab', ticker: 'OTHER'},
            {...trade('SELLING', 'sell', sessionDate, 3, 23), broker: 'schwab', ticker: 'OTHER'},
            {...trade('SELLING', 'buy', previousDate, 4, 10), broker: 'schwab', ticker: 'CLOSED'},
            {...trade('SELLING', 'sell', sessionDate, 4, 8), broker: 'schwab', ticker: 'CLOSED'},
        ],
        priceHistoryByTicker: {
            TEST: [{date: previousDate, close: 41}],
            OTHER: [{date: previousDate, close: 23}],
            CLOSED: [{date: previousDate, close: 10}],
        },
        realtimeQuotes: () => [{
            ticker: 'TEST', price, timestamp: `${sessionDate} 10:00`,
            session: 'intraday', session_date: sessionDate, market: 'US', source: 'yfinance',
        }],
        marketSession: {session: 'intraday', is_trading_day: true, is_realtime_allowed: true, session_date: sessionDate},
    });

    const tickerBadge = holding(page).locator('[data-investment-live-field="daily_realized_pnl"]');
    const fallbackBadge = holding(page, 'OTHER').locator('[data-investment-live-field="daily_realized_pnl"]');
    async function expectDailyAndCumulativePnl() {
        await expect(tickerBadge).toHaveAttribute('data-investment-live-display', '+12.25');
        await expect(fallbackBadge).toHaveAttribute('data-investment-live-display', '+9.00');
        const closedBadge = holding(page, 'CLOSED').locator('[data-investment-live-field="daily_realized_pnl"]');
        await expect(closedBadge).toBeVisible();
        await expect(closedBadge).toHaveAttribute('data-investment-live-display', '-8.00');
        await expect(holding(page, 'CLOSED').locator('[data-investment-live-field="daily_unrealized_pnl"]')).toHaveCount(0);
        await expect(total(page, 'daily_realized')).toHaveAttribute('data-investment-live-display', '+13.25');
        await expect(holding(page).locator('td').nth(6).locator('.trade-metric-value').first()).toHaveText('-37.75');
        await expect(total(page, 'realized')).toHaveAttribute('data-investment-live-display', '-36.75');
    }

    await page.goto('/trade/investment?view=holdings');
    await expectDailyAndCumulativePnl();
    price = 43;
    await expect.poll(() => page.evaluate(() => typeof window.__testPnlQuotePoll)).toBe('function');
    await page.evaluate(() => window.__testPnlQuotePoll());
    await expect(holding(page).locator('[data-investment-live-field="last"]')).toHaveAttribute('data-investment-live-display', '43.00');
    await expectDailyAndCumulativePnl();

    await holding(page).locator('[data-investment-stock-link]').click();
    const portfolioPnl = page.locator('#investment_stock_details tr[data-investment-stock-detail-ledger]')
        .filter({has: page.getByText('Sell', {exact: true})}).locator('td').last();
    await expect(portfolioPnl.getByTitle('Portfolio realized P&L · User-assigned lots')).toHaveText('+9.75');
});
