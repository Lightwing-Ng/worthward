/* Code version: v1.0.1 */
import {expect, test} from '@playwright/test';
import {mockInvestmentReadApis, setSidebarExpanded} from '../critical_flows/support.mjs';

test('the fixed Holdings row distinguishes a partial daily subtotal, zero and no observations', async ({page}) => {
    await page.setViewportSize({width: 885, height: 1000});
    await page.clock.setFixedTime(new Date('2026-12-23T09:22:00Z'));
    const tickers = ['QQQI', 'DRAM', 'EUV'];
    const session = {session: 'pre', session_date: '2026-12-23'};
    const quote = (ticker, price) => ({
        ...session, ticker, price, status: 'live', market: 'US', source: 'longbridge',
        previous_close: 100, timestamp: '2026-12-23 04:21', observed_at: '2026-12-23T04:21:00-05:00',
    });
    const pair = [quote('QQQI', 101), quote('DRAM', 102)];
    let quotes = pair;
    await mockInvestmentReadApis(page, {
        startingCash: 10_000,
        transactions: tickers.map((ticker, i) => ({
            ticker, ledger_no: i + 1, date: '2026-12-21', type: 'buy',
            broker: 'ibkr', currency: 'USD', quantity: 10, price: 90, amount: -900,
        })),
        priceHistoryByTicker: Object.fromEntries(tickers.map(ticker => [
            ticker, [{date: '2026-12-21', close: 90}, {date: '2026-12-22', close: 100}],
        ])),
        marketSession: {
            ...session, is_realtime_allowed: true, is_trading_day: true,
            trading_days: ['2026-12-21', '2026-12-22'],
        },
        intradayRows: () => [],
    });
    await page.route('**/api/investment/realtime-quotes?*', route => route.fulfill({json: {
        success: Boolean(quotes.length), quotes, partial: quotes.length !== tickers.length,
        missing_tickers: tickers.filter(ticker => !quotes.some(q => q.ticker === ticker)),
    }}));
    await page.goto('/trade/investment?view=holdings');
    await setSidebarExpanded(page, false);
    const panel = page.locator('#investment_holdings_panel');
    const row = panel.locator('[data-table-header] [data-table-summary-row]');
    const value = field => row.locator(`[data-investment-live-field="summary_${field}"]`);
    const daily = value('daily_unrealized_pnl');
    const badge = daily.locator('..');
    const clock = {pseudo: 'before'};
    const expectNoClock = async () => {
        await expect(badge).not.toHaveAttribute('data-quote-coverage');
        await expect(badge).toHaveCSS('content', /^(none|normal)$/, clock);
    };
    const refresh = async next => {
        quotes = next;
        const response = page.waitForResponse('**/api/investment/realtime-quotes?*');
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await response;
    };
    const checkPartial = async () => {
        await expect(daily).toBeVisible();
        await expect(daily).toHaveAttribute('data-investment-live-display', '+30.00');
        await expect(row).not.toContainText('Partial');
        await expect(badge).toHaveAttribute('data-quote-coverage', 'incomplete');
        await expect(badge).not.toHaveAttribute('data-quote-status', 'delayed');
        await expect(badge).toHaveCSS('mask-image', /clock\.fill\.svg/, clock);
        await expect(badge).toHaveAttribute('aria-description',
            'Daily unrealized P&L · 2 of 3 positions\nNo current session quote · EUV');
        await expect(badge).toHaveAttribute('title', /EUV/);
        await expect(panel.locator('[data-investment-holdings-ticker="EUV"] [data-investment-live-field="daily_unrealized_pnl"]')).toBeHidden();
        expect(await badge.evaluate(node => {
            const box = node.getBoundingClientRect();
            const cell = node.closest('td').getBoundingClientRect();
            const icon = getComputedStyle(node, '::before');
            const left = box.right - parseFloat(icon.right) - parseFloat(icon.width);
            return left >= cell.left - 1 && left < box.left && box.right <= cell.right + 1;
        })).toBe(true);
    };
    await checkPartial();
    await refresh([...pair, quote('EUV', 104)]);
    await expect(daily).toHaveAttribute('data-investment-live-number', '70');
    await expectNoClock();
    await expect(badge).not.toHaveAttribute('title');
    await expect(value('unrealized_pnl')).toHaveAttribute('data-investment-live-number', '370');
    await refresh(pair);
    await checkPartial();
    // Losing the latest observation must not erase the retained cumulative valuation.
    await expect(value('unrealized_pnl')).toHaveAttribute('data-investment-live-number', '370');
    await refresh([]);
    await expect(daily).toBeHidden();
    await expect(daily).toHaveAttribute('data-investment-live-number', '');
    await expectNoClock();
    await refresh([...pair, quote('EUV', 97)]);
    await expect(daily).toBeVisible();
    await expect(daily).toHaveAttribute('data-investment-live-display', '0.00');
    await expect(badge).toHaveClass(/badge-neutral/);
    await expectNoClock();
    await expect(badge).not.toHaveAttribute('aria-description');
});
