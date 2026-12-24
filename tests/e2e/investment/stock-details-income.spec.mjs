/* Cash postings and trading results in the Stock details tooltip. Code version: v1.0.2 */
import {expect, test} from '@playwright/test';
import {mockInvestmentReadApis} from '../critical_flows/support.mjs';

function stockTooltip(page) {
    const chart = page.locator('#stock_panel .investment-stock-details-price-chart-canvas');
    const tooltip = page.locator('[data-investment-stock-details-tooltip="1"]');
    const hover = async (date, dividends, trading, realized) => {
        await expect.poll(() => chart.evaluate((canvas, date) => {
            const graph = window.Chart.getChart(canvas);
            const index = graph?.data.labels.indexOf(date) ?? -1;
            if (index < 0) return false;
            const target = graph.getDatasetMeta(0).data[index].getCenterPoint();
            graph.tooltip.setActiveElements([{datasetIndex: 0, index}], target);
            graph.draw();
            return true;
        }, date)).toBe(true);
        await expect(tooltip).toHaveClass(/is-visible/);
        for (const [name, value] of [['Net dividends', dividends], ['Trading P&L', trading], ['Realized P&L', realized]]) {
            const row = tooltip.locator('.chart-tooltip-row').filter({has: page.getByText(name, {exact: true})});
            await expect(row.locator('.chart-tooltip-value')).toHaveText(value);
        }
    };
    return {hover, tooltip};
}

test('Stock details separates cumulative net dividends and trading P&L at the hovered date', async ({page}) => {
    await page.setViewportSize({width: 894, height: 1_307});
    await page.emulateMedia({reducedMotion: 'reduce'});
    const ticker = 'QQQI';
    const days = ['2026-07-01', '2026-07-02', '2026-08-19', '2026-08-20', '2026-08-21', '2026-08-24'];
    const entries = [
        {date: days[0], type: 'buy', quantity: 10, price: 50, amount: -500},
        {date: days[1], type: 'dividend', amount: 10},
        {date: days[1], type: 'foreign_tax_withholding', amount: -1},
        {date: days[2], type: 'sell', quantity: 2, price: 47, amount: 94},
        {date: days[3], type: 'dividend', amount: 4, ticker: 'OTHER'},
        {date: days[4], type: 'dividend', amount: 5},
        {date: days[4], type: 'foreign_tax_withholding', amount: -0.50},
        {date: days[5], type: 'sell', quantity: 2, price: 55, amount: 110},
    ];
    await mockInvestmentReadApis(page, {
        transactions: entries.map((entry, i) => ({ticker, broker: 'ibkr', currency: 'USD', ledger_no: i + 1, ...entry})),
        priceHistoryByTicker: {[ticker]: days.map(date => ({date, close: 51}))},
        intradayRows: () => [],
    });
    await page.goto('/trade/investment?view=holdings&ticker=QQQI&range=auto');
    await expect(page.locator('#investment_holdings_panel .investment-holdings-summary-row')).toBeVisible();
    const {hover, tooltip} = stockTooltip(page);
    await hover(days[0], '0.00', '0.00', '0.00');
    await hover(days[2], '9.00', '-6.00', '3.00');
    await hover(days[3], '9.00', '-6.00', '3.00');
    await hover(days[4], '13.50', '-6.00', '7.50');
    await hover(days[5], '13.50', '4.00', '17.50');
    await hover(days[1], '9.00', '0.00', '9.00');
    await expect(tooltip).toBeInViewport({ratio: 1});
});

test('an overnight point uses its trading date for income without changing the prior close', async ({page}) => {
    await page.clock.setFixedTime(new Date('2026-12-22T02:40:00Z'));
    await page.emulateMedia({reducedMotion: 'reduce'});
    const ticker = 'QQQI';
    const session = {session: 'overnight', session_date: '2026-12-22'};
    await mockInvestmentReadApis(page, {
        transactions: [
            {ledger_no: 1, broker: 'ibkr', date: '2026-12-17', type: 'buy', ticker, currency: 'USD', quantity: 10, price: 50, amount: -500},
            {ledger_no: 2, broker: 'ibkr', date: '2026-12-18', type: 'dividend', ticker, currency: 'USD', amount: 10},
            {ledger_no: 3, broker: 'ibkr', date: '2026-12-22', type: 'dividend', ticker, currency: 'USD', amount: 15},
        ],
        priceHistoryByTicker: {[ticker]: [{date: '2026-12-17', close: 50}, {date: '2026-12-18', close: 51}]},
        marketSession: {...session, is_trading_day: true, is_realtime_allowed: true},
        realtimeQuotes: [{
            ...session, ticker, price: 52, market: 'US', source: 'longbridge', status: 'live',
            timestamp: '2026-12-21 21:39', observed_at: '2026-12-21T21:39:40-05:00',
        }],
        intradayRows: () => [],
    });
    await page.goto('/trade/investment?view=holdings&ticker=QQQI&range=auto');
    await expect(page.locator('#investment_holdings_panel .investment-holdings-summary-row')).toBeVisible();
    const {hover, tooltip} = stockTooltip(page);
    await hover('2026-12-21 21:39', '25.00', '0.00', '25.00');
    await expect(tooltip.locator('.chart-tooltip-date')).toContainText('21 Dec 2026');
    await expect(tooltip).toContainText('22 Dec 2026');
    await hover('2026-12-18', '10.00', '0.00', '10.00');
    await expect(tooltip).not.toContainText('P&L date');
});

for (const live of [true, false]) {
    test(`Stock details reaches newer ledger income with the pointer at the right edge (${live ? 'overnight' : 'no quote'})`, async ({page}) => {
        await page.setViewportSize({width: 894, height: 1_259});
        await page.clock.setFixedTime(new Date('2026-12-22T02:40:00Z'));
        await page.emulateMedia({reducedMotion: 'reduce'});
        const ticker = 'QQQI';
        const session = {session: 'overnight', session_date: '2026-12-22'};
        let hasQuote = live;
        const history = Array.from({length: 155}, (_, i) => ({
            date: new Date(Date.UTC(2026, 11, 18 - i)).toISOString().slice(0, 10),
            close: 51,
        })).reverse();
        await mockInvestmentReadApis(page, {
            transactions: [
                {date: history[0].date, type: 'buy', quantity: 10, price: 50, amount: -500},
                {date: '2026-12-18', type: 'buy', quantity: 1, price: 51, amount: -51},
                {date: '2026-12-18', type: 'dividend', amount: 10},
                {date: '2026-12-21', type: 'buy', quantity: 2, price: 51, amount: -102},
                {date: '2026-12-22', type: 'dividend', amount: 15},
            ].map((entry, i) => ({ticker, broker: 'ibkr', currency: 'USD', ledger_no: i + 1, ...entry})),
            priceHistoryByTicker: {[ticker]: history},
            marketSession: {...session, is_trading_day: true, is_realtime_allowed: true},
            realtimeQuotes: () => hasQuote ? [{
                ...session, ticker, price: 51, market: 'US', source: 'longbridge', status: 'live',
                timestamp: '2026-12-21 21:39', observed_at: '2026-12-21T21:39:40-05:00',
            }] : [],
            intradayRows: () => [],
        });
        await page.goto('/trade/investment?view=holdings&ticker=QQQI&range=auto');
        await expect(page.locator('#investment_holdings_panel .investment-holdings-summary-row')).toBeVisible();
        await expect(page.locator('#workspace_modal_overlay')).toBeHidden();
        const canvas = page.locator('#stock_panel .investment-stock-details-price-chart-canvas');
        await expect(canvas).toBeVisible();
        const last = () => canvas.evaluate(el => window.Chart.getChart(el)?.data.labels.at(-1));
        await expect.poll(last).toBe(live ? '2026-12-21 21:39' : '2026-12-18');
        // The price labels can arrive before the expanding row receives pointer events.
        await canvas.hover({trial: true});
        const edge = await canvas.evaluate(el => {
            const graph = window.Chart.getChart(el);
            const box = el.getBoundingClientRect();
            const points = graph.getDatasetMeta(0).data;
            const point = points.at(-1);
            return {
                right: box.width - 3,
                end: point.x * box.width / graph.width,
                close: points[graph.data.labels.indexOf('2026-12-18')].x * box.width / graph.width,
                y: point.y * box.height / graph.height,
            };
        });
        const {tooltip} = stockTooltip(page);
        const hoverAt = x => canvas.hover({position: {x, y: edge.y}});
        const value = name => tooltip.locator('.chart-tooltip-row').filter({
            has: page.getByText(name, {exact: true}),
        }).locator('.chart-tooltip-value');
        await hoverAt(edge.right);
        await expect(tooltip).toHaveClass(/is-visible/);
        await expect(tooltip).toContainText('22 Dec 2026');
        await expect(value('Net dividends')).toHaveText('25.00');
        await expect(value('Position')).toHaveText('13');
        if (live) {
            await expect(value('Market value')).toHaveText('663.00');
            await hoverAt(edge.end);
            await expect(value('Net dividends')).toHaveText('25.00');
        } else {
            await expect(page.locator('[data-investment-stock-details-live-marker]')).toBeHidden();
            await expect(value('Market value')).toHaveText('--');
        }
        await hoverAt(Math.floor(edge.close));
        await expect(value('Net dividends')).toHaveText('10.00');
        await expect(value('Position')).toHaveText('11');
        await expect(tooltip.locator('.chart-tooltip-date')).toContainText('18 Dec 2026');
        await expect(tooltip).not.toContainText('22 Dec 2026');
        if (!live) {
            await hoverAt(edge.right);
            await expect(value('Market value')).toHaveText('--');
            hasQuote = true;
            await page.evaluate(() => window.dispatchEvent(new Event('online')));
            await expect.poll(last).toBe('2026-12-21 21:39');
            await expect(value('Market value')).toHaveText('663.00');
            await expect(value('Net dividends')).toHaveText('25.00');
        }
    });
}
