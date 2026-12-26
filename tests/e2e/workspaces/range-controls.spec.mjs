/* Shared workspace range behavior. Code version: v1.0.1 */
import {expect, test} from '@playwright/test';

const workspaces = [
    ['Return comparison', 'compare?ticker=QQQ&ticker=QQQI', 887],
    ['Price', 'prices?ticker=AAPL&ticker=NVDA'],
    ['Market cap', 'prices?metric=market-cap&ticker=AAPL&ticker=NVDA'],
    ['Portfolio', 'portfolio?ticker=QQQ&ticker=AAPL&weight=60&weight=40', 390],
    ['Backtest', 'backtest?ticker=QQQ&strategy=buy-and-hold'],
    ['DCA', 'backtest?ticker=QQQ&strategy=dca&month_day=1'],
];

for (const [name, path, width = 1280] of workspaces) {
    test(`${name} inherits the rendered dates in Exact before and after a period change`, async ({page}) => {
        await page.setViewportSize({width, height: 994});
        await page.goto(`/workspaces/${path}&range=6mo`);
        const mode = page.locator('form.controls .range-mode-shell');
        await expect(mode).toHaveCount(1);
        await expect(mode.locator('input[name="range"]')).toHaveCount(2);
        await expect(page.locator('#period_panel')).toHaveCount(1);
        await expect(page.locator('#exact_panel')).toHaveCount(1);

        const checkExact = async () => {
            const bounds = await page.evaluate(() => {
                const state = window.WORTHWARD_APP;
                const chart = state.dcaResult?.chart ?? state.backtestResult?.chart ?? state.chart.series[0];
                return [chart.raw_dates[0].slice(0, 10), chart.raw_dates.at(-1).slice(0, 10)];
            });
            expect(bounds[0] < bounds[1]).toBe(true);
            const constraints = page.waitForResponse('**/api/date-constraints?**');
            await mode.locator('label[for="range_exact"]').click();
            const response = await constraints;
            const request = new URL(response.url()).searchParams;
            expect([request.get('from'), request.get('to')]).toEqual(bounds);
            expect(response.ok()).toBe(true);
            const format = (value) => new Intl.DateTimeFormat('en-GB', {
                dateStyle: 'medium', timeZone: 'UTC',
            }).format(new Date(value));
            await expect(page.locator('#exact_start')).toHaveValue(bounds[0]);
            await expect(page.locator('#exact_end')).toHaveValue(bounds[1]);
            await expect(page.getByRole('textbox', {name: 'Type start date'})).toHaveText(format(bounds[0]));
            await expect(page.getByRole('textbox', {name: 'Type end date'})).toHaveText(format(bounds[1]));
            return bounds;
        };

        const before = await checkExact();
        await mode.locator('label[for="range_period"]').click();
        await page.getByRole('button', {name: 'Period: 6 months'}).click();
        await page.getByRole('option', {name: '3 months', exact: true}).click();
        await expect(page).toHaveURL(/range=3mo/);
        await expect(page.locator('#workspace_modal_overlay')).toBeHidden();
        const after = await checkExact();
        expect(after[0] > before[0]).toBe(true);
        expect(after[1]).toBe(before[1]);
    });
}

test('Exact uses the live trading dates after a multi-day range advances', async ({page}) => {
    const renderedRange = {start: '2026-07-13', end: '2026-07-14'};
    await page.route('**/api/compare/live?*', async (route) => {
        const series = await page.evaluate(() => window.WORTHWARD_APP.chart.series);
        await route.fulfill({json: {
            success: true, period: '3d', series, renderedRange, displayRange: '13 Jul 2026 - 14 Jul 2026',
            performanceItems: series.map((item) => ({
                ticker: item.ticker,
                ending_return: item.normalized_returns.findLast(Number.isFinite) ?? null,
                ttm_dividend_yield: null,
                distribution_provisional: true,
                is_winner: false,
                is_dividend_yield_winner: false,
            })),
        }});
    });
    await page.goto('/workspaces/compare?ticker=QQQ&ticker=AAPL&range=3d');
    await expect(page.locator('#compare_summary_date_range')).toHaveText('13 Jul 2026 - 14 Jul 2026');
    const constraints = page.waitForResponse('**/api/date-constraints?**');
    await page.locator('label[for="range_exact"]').click();
    const params = new URL((await constraints).url()).searchParams;
    expect([params.get('from'), params.get('to')]).toEqual([renderedRange.start, renderedRange.end]);
    await expect(page.locator('#exact_start')).toHaveValue(renderedRange.start);
    await expect(page.locator('#exact_end')).toHaveValue(renderedRange.end);
});
