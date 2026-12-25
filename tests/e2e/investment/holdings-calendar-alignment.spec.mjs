/* Code version: v1.1.1 */
import {expect, test} from '@playwright/test';
import {mockInvestmentReadApis, setSidebarExpanded} from '../critical_flows/support.mjs';

// Only real quote dates belong in the price series. Neither ticker traded over the weekend.
const sharedDates = ['2026-07-23', '2026-07-24', '2026-07-27', '2026-08-13'];
const historyDates = {
    AAPL: ['2025-12-31', '2026-05-13', '2026-06-02', ...sharedDates],
    DRAM: ['2026-01-15', '2026-05-18', '2026-06-11', ...sharedDates],
};
const equityCanvas = '#investment_equity_chart canvas';
const priceCanvas = '#stock_panel .investment-stock-details-price-chart-canvas';

const readCalendarPixels = (panel, selectors) => {
    const readPlot = (selector) => {
        const canvas = panel.querySelector(selector);
        const chart = canvas && window.Chart?.getChart(canvas);
        if (!chart?.scales?.x || !chart.width || !chart.data.rawLabels?.length) return null;
        const bounds = canvas.getBoundingClientRect();
        const scale = bounds.width / chart.width;
        const points = chart.getDatasetMeta(0).data;
        let maxPlotError = 0;
        const x = Object.fromEntries(chart.data.rawLabels.map((date, index) => {
            const axis = chart.scales.x.getPixelForValue(index);
            maxPlotError = Math.max(maxPlotError, Math.abs(points[index]?.x - axis) * scale);
            return [date, bounds.left + axis * scale];
        }));
        return {x, maxPlotError};
    };
    return selectors.map(readPlot);
};

const expectCalendarPixels = async (panel, start, dates) => {
    await expect(async () => {
        const [equity, price] = await panel.evaluate(readCalendarPixels, [equityCanvas, priceCanvas]);
        expect(Object.keys(equity?.x ?? {}).at(0)).toBe(start);
        expect(Object.keys(price?.x ?? {})).toEqual(dates);
        for (const plot of [equity, price]) expect(plot.maxPlotError).toBeLessThanOrEqual(0.5);
        for (const date of dates) {
            expect(Math.abs(equity.x[date] - price.x[date]), date).toBeLessThanOrEqual(0.5);
        }
        const [thursday, friday, monday] = sharedDates.slice(0, 3).map((day) => dates.find((date) => date.startsWith(day)));
        const day = price.x[friday] - price.x[thursday];
        expect(day).toBeGreaterThan(0);
        expect(Math.abs(price.x[monday] - price.x[friday] - 3 * day)).toBeLessThanOrEqual(0.5);
    }).toPass({timeout: 10_000});
};

const openDailyCharts = async (page, dramDates = historyDates.DRAM) => {
    await page.setViewportSize({width: 1_280, height: 1_400});
    await page.emulateMedia({reducedMotion: 'reduce'});
    await mockInvestmentReadApis(page, {
        transactions: [
            {ledger_no: 1, broker: 'ibkr', date: '2025-12-31', type: 'buy', ticker: 'AAPL', currency: 'USD', quantity: 1, price: 100, amount: -100},
            {ledger_no: 2, broker: 'ibkr', date: '2026-01-15', type: 'buy', ticker: 'DRAM', currency: 'USD', quantity: 10, price: 20, amount: -200},
        ],
        priceHistoryByTicker: {
            AAPL: historyDates.AAPL.map((date, index) => ({date, close: 100 + index})),
            DRAM: dramDates.map((date, index) => ({date, close: 20 + index})),
        },
        intradayRows: () => [],
    });
    await page.goto('/trade/investment?view=holdings&ticker=DRAM&range=ytd&summary=expanded&summary-range=3m');
    await setSidebarExpanded(page, false);
    return page.locator('#investment_holdings_panel');
};

test('aligns Holdings equity and sparse ticker prices on the same calendar through range and panel changes', async ({page}) => {
    const panel = await openDailyCharts(page);
    const overview = panel.locator('[data-investment-holdings-overview-row]');
    const toggle = panel.getByRole('button', {name: 'Portfolio overview', exact: true});
    const detail = panel.locator('tr[data-investment-holding-detail]');
    const appleLink = panel.locator('[data-table-scroll] [data-investment-stock-link][data-investment-stock-ticker="AAPL"]');
    const expectSharedCalendar = async (ticker, range) => {
        await expect(detail).toHaveCount(1);
        await expect(detail).toHaveAttribute('data-investment-holding-detail', ticker);
        await expect(overview.locator('#investment_dummy_donut')).toBeVisible();
        await expect(detail.locator('.investment-stock-details-side-card [data-investment-stock-chips-canvas]')).toBeVisible();
        await expect(overview.locator(`#investment_equity_range_${range}`)).toBeChecked();
        await expect(detail.locator(`#investment_stock_details_range_${range}`)).toBeChecked();
        await expect(page).toHaveURL(({searchParams}) => (
            searchParams.get('ticker') === ticker && searchParams.get('summary') === 'expanded'
            && searchParams.get('range') === range && searchParams.get('summary-range') === range
        ));
        const link = new URL(await appleLink.getAttribute('href'), page.url());
        expect(link.searchParams.get('ticker')).toBe('AAPL');
        expect(link.searchParams.get('summary')).toBe('expanded');
        expect(link.searchParams.get('range')).toBe(range);
        expect(link.searchParams.get('summary-range')).toBe(range);
        // Auto starts a week before the first DRAM buy, even without a quote that day.
        const start = {'3m': '2026-05-13', ytd: '2026-01-01', auto: '2026-01-08'}[range];
        const dates = historyDates[ticker].filter((date) => date >= start);
        await expectCalendarPixels(panel, start, dates);
    };

    await expectSharedCalendar('DRAM', '3m');
    await overview.locator('label[for="investment_equity_range_ytd"]').click();
    await expectSharedCalendar('DRAM', 'ytd');
    await detail.locator('label[for="investment_stock_details_range_3m"]').click();
    await expectSharedCalendar('DRAM', '3m');
    await detail.locator('label[for="investment_stock_details_range_auto"]').click();
    await expectSharedCalendar('DRAM', 'auto');
    await overview.locator('label[for="investment_equity_range_3m"]').click();
    await expectSharedCalendar('DRAM', '3m');
    await page.setViewportSize({width: 916, height: 1_200});
    await appleLink.press('Enter');
    await expectSharedCalendar('AAPL', '3m');

    await toggle.press('Enter');
    await expect(overview).toBeHidden();
    await expect(appleLink).not.toHaveAttribute('href', /summary=/);
    await expect(detail.locator('.investment-stock-details-price-chart-canvas')).toBeVisible();
    await toggle.press('Enter');
    await expectSharedCalendar('AAPL', '3m');
    await detail.getByRole('button', {name: 'Collapse AAPL details', exact: true}).press('Enter');
    await expect(detail).toHaveCount(0);
    await expect(overview.locator('#investment_equity_chart canvas')).toBeVisible();
    await appleLink.press('Enter');
    await expectSharedCalendar('AAPL', '3m');
});

test('recomputes the ticker window when a newer portfolio date joins or leaves the comparison', async ({page}) => {
    const panel = await openDailyCharts(page, ['2026-05-11', ...historyDates.DRAM.slice(1, -1)]);
    const toggle = panel.getByRole('button', {name: 'Portfolio overview', exact: true});
    const firstQuote = () => panel.locator(priceCanvas).evaluate((canvas) => (
        window.Chart?.getChart(canvas)?.data.rawLabels?.[0]
    ));
    // The portfolio ends on 13 Aug and DRAM ends on 27 Jul.
    await expect.poll(firstQuote).toBe('2026-05-18');
    await toggle.press('Enter');
    await expect.poll(firstQuote).toBe('2026-05-11');
    await toggle.press('Enter');
    await expect.poll(firstQuote).toBe('2026-05-18');
});

const expectStableChartSizes = async (panel) => {
    await expect.poll(() => panel.evaluate(async (element, selectors) => {
        const canvases = selectors.map((selector) => element.querySelector(selector));
        const frames = new Set();
        for (let i = 0; i < 12; i++) {
            await new Promise(requestAnimationFrame);
            const sizes = canvases.map((canvas) => {
                const chart = window.Chart.getChart(canvas);
                const {width, height} = canvas.getBoundingClientRect();
                return [width, height, chart?.width, chart?.height];
            });
            if (sizes.some(([width, height, plotWidth, plotHeight]) => !plotWidth || !plotHeight
                || Math.abs(width - plotWidth) > 1 || Math.abs(height - plotHeight) > 1)) return false;
            frames.add(JSON.stringify(sizes));
        }
        return frames.size === 1;
    }, [equityCanvas, priceCanvas])).toBe(true);
};

test('keeps both Holdings charts stable after resizing a short desktop', async ({page}) => {
    const panel = await openDailyCharts(page);
    await page.setViewportSize({width: 1_280, height: 1_000});
    await setSidebarExpanded(page, true);
    await expectCalendarPixels(panel, '2026-05-13', historyDates.DRAM.slice(1));
    await expectStableChartSizes(panel);
});

test('links both Holdings tooltips in either direction and preserves the last quote on Saturday', async ({page}) => {
    const panel = await openDailyCharts(page);
    const start = '2026-05-13';
    const dates = historyDates.DRAM.filter((date) => date >= start);
    await expectCalendarPixels(panel, start, dates);
    const equityTooltip = page.locator('[data-investment-chart-tooltip="1"]');
    const priceTooltip = page.locator('[data-investment-stock-details-tooltip="1"]');
    const readCursors = () => panel.evaluate((element, selectors) => selectors.map((selector) => {
        const canvas = element.querySelector(selector);
        const chart = window.Chart.getChart(canvas);
        const cursor = chart.$holdingsCursor;
        if (!cursor) return null;
        const bounds = canvas.getBoundingClientRect();
        const line = element.querySelector('[data-investment-equity-hover-line].is-visible')?.getBoundingClientRect();
        const guide = chart._activeInvestmentStockDetailsGuideX;
        return {
            x: bounds.left + cursor.x * bounds.width / chart.width,
            line: Number.isFinite(guide)
                ? bounds.left + guide * bounds.width / chart.width
                : line?.left + line?.width / 2,
            date: cursor.date,
            sample: chart.data.rawLabels[cursor.index],
        };
    }), [equityCanvas, priceCanvas]);

    const hover = async (selector, date, equityDate, priceDate = equityDate) => {
        const source = panel.locator(selector);
        await source.hover({trial: true});
        // A trial hover can succeed before the canvas and Chart.js agree on the resized plot.
        await expectStableChartSizes(panel);
        const position = await source.evaluate((canvas, date) => {
            const chart = window.Chart.getChart(canvas);
            const index = chart.data.rawLabels.indexOf(date);
            const bounds = canvas.getBoundingClientRect();
            const x = chart.scales.x.getPixelForValue(index) * bounds.width / chart.width;
            const y = (chart.chartArea.top + chart.chartArea.bottom) / 2 * bounds.height / chart.height;
            return {x, y};
        }, date);
        await source.hover({position});
        for (const [tooltip, expectedDate] of [[equityTooltip, equityDate], [priceTooltip, priceDate]]) {
            await expect(tooltip).toHaveClass(/is-visible/);
            await expect(tooltip.locator('.chart-tooltip-date')).toContainText(expectedDate);
        }
        await expect(async () => {
            const [equity, price] = await readCursors();
            expect(equity).toMatchObject({date, sample: date});
            expect(price).toMatchObject({date, sample: dates.findLast((day) => day <= date)});
            expect(Math.abs(equity.x - price.x)).toBeLessThanOrEqual(0.5);
            expect(Math.abs(equity.line - price.line)).toBeLessThanOrEqual(0.5);
            expect(Math.abs(equity.x - equity.line)).toBeLessThanOrEqual(0.5);
            const bounds = await source.boundingBox();
            expect(Math.abs(equity.x - bounds.x - position.x)).toBeLessThanOrEqual(1);
        }).toPass({timeout: 5_000});

        if (equityDate !== priceDate) {
            await expect(priceTooltip.locator('.chart-tooltip-date')).toContainText('As of');
        }
        await page.mouse.move(1, 1);
        await expect(equityTooltip).not.toHaveClass(/is-visible/);
        await expect(priceTooltip).not.toHaveClass(/is-visible/);
        await expect.poll(readCursors).toEqual([null, null]);
    };
    await hover(equityCanvas, '2026-07-24', '24 Jul 2026');
    await hover(priceCanvas, '2026-07-27', '27 Jul 2026');
    await hover(equityCanvas, '2026-07-25', '25 Jul 2026', '24 Jul 2026');
    await expectCalendarPixels(panel, start, dates);

    // The DRAM fixture starts after the first portfolio day in the window.
    const earliest = await panel.locator(equityCanvas).evaluate((canvas) => {
        const chart = window.Chart.getChart(canvas);
        return {x: chart.chartArea.left + 1, y: (chart.chartArea.top + chart.chartArea.bottom) / 2};
    });
    await panel.locator(equityCanvas).hover({position: earliest});
    await expect(equityTooltip).toHaveClass(/is-visible/);
    await expect.poll(() => panel.locator(priceCanvas).evaluate((canvas) => (
        window.Chart.getChart(canvas).$holdingsCursor?.index
    ))).toBe(-1);
    await expect(priceTooltip).not.toHaveClass(/is-visible/);
    await page.mouse.move(1, 1);
    await expect.poll(readCursors).toEqual([null, null]);
});

test('aligns sparse 1W candles with the same minutes in the portfolio across a weekend', async ({page}) => {
    await page.setViewportSize({width: 916, height: 1_200});
    await page.emulateMedia({reducedMotion: 'reduce'});
    const tradingDays = ['2026-07-23', '2026-07-24', '2026-07-27', '2026-07-28', '2026-07-29'];
    const rows = tradingDays.flatMap((day, index) => ['09:30', '12:14', '15:59'].map((time) => ({
        date: `${day} ${time}`, open: 20 + index, high: 22 + index, low: 19 + index, close: 21 + index,
    })));
    await mockInvestmentReadApis(page, {
        tradingDays,
        transactions: [
            {ledger_no: 1, broker: 'ibkr', date: '2026-07-20', type: 'buy', ticker: 'DRAM', currency: 'USD', quantity: 10, price: 20, amount: -200},
        ],
        priceHistoryByTicker: {DRAM: tradingDays.map((date, index) => ({date, close: 21 + index}))},
        intradayRows: () => rows,
    });
    await page.goto('/trade/investment?view=holdings&ticker=DRAM&range=1w&summary=expanded&summary-range=1w');
    await setSidebarExpanded(page, false);
    const panel = page.locator('#investment_holdings_panel');
    await expectCalendarPixels(panel, rows[0].date, rows.map(({date}) => date));
    expect(await panel.locator(equityCanvas).evaluate((canvas) => (
        window.Chart.getChart(canvas).data.rawLabels.length
    ))).toBe(390 * tradingDays.length);
});
