/* Code version: v1.1.0 */
import {expect, test} from '@playwright/test';

test('Prices updates timed US quotes every 15 seconds without waiting for minute history', async ({page}) => {
    const tradingDate = '2026-12-18';
    const observedAt = '2026-12-18T16:11:05-05:00';
    const tickers = ['AAPL', 'NVDA'];
    let active = true;
    let releaseBars;
    const pending = new Promise((resolve) => { releaseBars = resolve; });
    let barRequests = 0;
    const quoteRequests = [];
    await page.clock.install({time: new Date('2026-12-18T21:11:00Z')});
    await page.clock.pauseAt(new Date('2026-12-18T21:11:10Z'));
    await page.route('**/api/market-session/us-equity?*', (route) => route.fulfill({
        json: {
            success: true, session_date: active ? tradingDate : '2026-12-19', session: active ? 'post' : 'off',
            regular_close: '16:00', is_trading_day: active, is_realtime_allowed: active,
            trading_days: [tradingDate],
            as_of: active ? '2026-12-18T16:11:10-05:00' : '2026-12-19T08:10:10-05:00',
            next_status_change_at: active ? '2026-12-18T20:00:00-05:00' : '2026-12-20T20:00:00-05:00',
        },
    }));
    await page.route('**/api/compare/live?*', async (route) => {
        barRequests++;
        await pending;
        await route.fulfill({json: {success: false}});
    });
    await page.route('**/api/investment/realtime-quotes?*', (route) => {
        quoteRequests.push(new URL(route.request().url()).searchParams.getAll('ticker'));
        return route.fulfill({
            json: {
                success: true, partial: true,
                quotes: [{
                    ticker: 'AAPL', market: 'US', price: 200 + quoteRequests.length,
                    timestamp: tradingDate + (active ? ' 16:11' : ' 16:14'),
                    observed_at: active ? observedAt : '2026-12-18T16:14:00-05:00',
                    status: active ? 'live' : 'market_closed',
                    session_date: tradingDate, session: 'post', source: 'longbridge',
                }],
            },
        });
    });
    await page.goto('/workspaces/prices?ticker=AAPL&ticker=NVDA&range=1y');
    await page.clock.runFor(100);
    await page.evaluate(({tradingDate, tickers}) => {
        const selection = document.querySelector('[data-price-compare-range-mode]').dataset;
        selection.priceCompareRangeMode = 'exact';
        selection.priceComparePeriod = '1d';
        selection.priceCompareTradingDate = tradingDate;
        selection.priceCompareOvernight = '0';
        const state = window.WORTHWARD_APP;
        state.comparisonCurrentDate = tradingDate;
        state.chart.tradingDate = tradingDate;
        state.chart.series = tickers.map((ticker) => ({
            ticker, quote_currency: 'USD', ordinary_shares_per_unit: 1,
            raw_dates: ['16:09', '16:10', '16:11', '16:12'].map((time) => tradingDate + ' ' + time),
            prices: [198, 199, null, null],
            candlestick_prices: [
                {o: 197, h: 199, l: 197, c: 198, v: 100, source: 'longbridge'},
                {o: 199, h: 199, l: 199, c: 199, v: 0, source: 'yfinance', quote_only: true},
                null, null,
            ],
        }));
        window.WORTHWARD_BOOTSTRAP.initPriceCompareWorkspace();
    }, {tradingDate, tickers});

    const subplot = (ticker) => page.locator(`[data-price-subplot][data-ticker="${ticker}"]`);
    const displayed = () => subplot('AAPL').locator('canvas').evaluate((canvas) => (
        window.Chart.getChart(canvas)?.data.datasets[0].data.filter(Number.isFinite).at(-1)
    ));
    try {
        await expect.poll(displayed).toBe(201);
        expect(quoteRequests).toEqual([tickers]);
        await expect(subplot('AAPL').locator('[data-price-market-session-marker]')).toBeVisible();
        await expect(subplot('AAPL').locator('[data-price-listing-unit]')).toHaveAttribute('title', /Longbridge · 16:11:05 ET/);
        await expect(subplot('NVDA').locator('[data-price-subplot-no-data]')).toBeHidden();
        await expect(subplot('NVDA').locator('[data-price-market-session-marker]')).toBeHidden();
        await expect(subplot('NVDA').locator('[data-price-subplot-market-status]')).toContainText('Quote only');
        await expect(subplot('NVDA').locator('[data-price-listing-unit]')).toHaveAttribute('title', /Yahoo · 16:10 ET/);
        await page.clock.runFor(14_500);
        expect(quoteRequests).toHaveLength(1);
        await page.clock.runFor(500);
        await expect.poll(displayed).toBe(202);
        expect(quoteRequests).toHaveLength(2);
        expect(barRequests).toBe(1);
        expect(await page.evaluate(() => window.WORTHWARD_APP.chart.series[0].prices[2])).toBeNull();
        await page.evaluate(() => {
            window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted: true}));
            window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}));
            window.dispatchEvent(new Event('focus'));
        });
        await page.clock.runFor(50);
        await expect.poll(displayed).toBe(203);
        expect(quoteRequests).toHaveLength(3);
        active = false;
        await page.clock.runFor(15_000);
        await expect.poll(displayed).toBe(204);
        await expect(subplot('AAPL').locator('canvas')).toHaveAttribute('data-x-axis-range-end', tradingDate + ' 16:14');
        await expect(subplot('NVDA').locator('canvas')).toHaveAttribute('data-x-axis-range-end', tradingDate + ' 16:14');
        await expect(subplot('AAPL').locator('[data-price-market-session-marker]')).toBeHidden();
        await expect(subplot('AAPL').locator('[data-price-subplot-market-status]')).toContainText('Last available');
        await page.clock.runFor(30_000);
        expect(quoteRequests).toHaveLength(4);
    } finally {
        releaseBars();
    }
});
