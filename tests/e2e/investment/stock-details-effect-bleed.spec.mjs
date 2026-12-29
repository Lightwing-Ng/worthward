/* Code version: v10.0.1
 * The inline Holdings share drawer follows its owning row.
 */
import {expect, test} from '@playwright/test';
import {expectFrostedBackdrop, glassPattern} from '../support/frosted-glass.mjs';
import {mockInvestmentReadApis, setSidebarExpanded} from '../critical_flows/support.mjs';

async function expectHoldingsReady(page) {
    await expect(page.locator('#investment_startup')).toHaveJSProperty('hidden', true);
    await expect(page.locator('#investment_holdings_panel .investment-holdings-summary-row')).toBeVisible();
}

const mockStockDetails = async (page, extraTickers = []) => {
    await mockInvestmentReadApis(page, {
        startingCash: 1000,
        brokers: ['ibkr'],
        transactions: [
            {ledger_no: 1, broker: 'ibkr', date: '2026-02-02', type: 'buy', ticker: 'DRAM', currency: 'USD', quantity: 10, price: 20, amount: -200},
            {ledger_no: 2, broker: 'ibkr', date: '2026-02-02', type: 'buy', ticker: 'AAPL', currency: 'USD', quantity: 1, price: 100, amount: -100},
            ...extraTickers.map((ticker, index) => ({
                ledger_no: index + 3, broker: 'ibkr', date: '2026-02-02', type: 'buy',
                ticker, currency: 'USD', quantity: 1, price: 10, amount: -10,
            })),
        ],
        tickerProfiles: {
            DRAM: {ticker: 'DRAM', company_name: 'Roundhill Memory ETF'},
            AAPL: {ticker: 'AAPL', company_name: 'Apple Inc.'},
        },
        priceHistoryByTicker: {
            DRAM: [{date: '2026-02-02', close: 20}, {date: '2026-02-03', close: 21}],
            AAPL: [{date: '2026-02-02', close: 100}, {date: '2026-02-03', close: 101}],
            ...Object.fromEntries(extraTickers.map((ticker) => [
                ticker, [{date: '2026-02-02', close: 10}, {date: '2026-02-03', close: 11}],
            ])),
        },
        intradayRows: () => [],
    });
};

for (const colorScheme of ['light', 'dark']) {
    test(`live Holdings and History rows blur behind their headers in ${colorScheme} mode`, async ({page}) => {
        await page.setViewportSize({width: colorScheme === 'light' ? 1_280 : 865, height: 1_100});
        await page.emulateMedia({colorScheme, reducedMotion: 'reduce'});
        await mockStockDetails(page, Array.from({length: 28}, (_, i) => `POS${i + 1}`));
        await page.goto('/trade/investment?view=holdings&ticker=DRAM&range=ytd');
        await setSidebarExpanded(page, false);
        await expectHoldingsReady(page);
        await expect(page.locator('[data-investment-holding-detail="DRAM"]')).toHaveCount(1);
        await page.evaluate(() => document.fonts.ready);
        const holdings = '#investment_holdings_panel .investment-holdings-table-shell';
        const profiles = ['squircle', 'superellipse(2)'];
        const flash = page.locator(`${holdings} [data-animated-number]`).first();
        await expect(flash).toBeAttached();
        expect(profiles).toContain(await flash.evaluate(node => getComputedStyle(node, '::before').cornerShape));
        const preview = page.locator('#hsbc_credit_card_progress');
        expect(profiles).toContain(await preview.evaluate(node => {
            node.dataset.previewing = 'true';
            const shape = getComputedStyle(node).cornerShape;
            delete node.dataset.previewing;
            return shape;
        }));
        for (const selector of [holdings, '.investment-stock-details-table-shell', '#history_table_wrap']) {
            if (selector === '#history_table_wrap') {
                await page.goto('/trade/investment?view=holdings');
                await expectHoldingsReady(page);
            }
            const shell = page.locator(selector);
            const header = shell.locator(':scope > [data-table-header]');
            await expect(header).toBeVisible();
            await expect(shell.locator('table[data-table-body]')).toHaveCount(1);
            if (selector === '#history_table_wrap') {
                const corners = shell.locator('table[data-table-body] tbody tr:last-child > :is(:first-child, :last-child)');
                await expect(corners.first()).toBeAttached();
                for (const shape of await corners.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).cornerShape))) {
                    expect(profiles).toContain(shape);
                }
            }
            // Add a pattern only to the actual scrollport after the detail has opened.
            // A stale table clone, an opaque cover, and a tint without blur all fail.
            const scroll = shell.locator(':scope > [data-table-scroll]');
            await scroll.evaluate((node, background) => {
                const height = parseFloat(getComputedStyle(node).paddingBlockStart);
                const pattern = document.createElement('div');
                Object.assign(pattern.style, {
                    position: 'absolute', top: `${height}px`, left: '0', width: '100%', height: '100%',
                    background, pointerEvents: 'none',
                });
                node.append(pattern);
            }, glassPattern);
            await expect.poll(() => scroll.evaluate(async node => {
                const top = parseFloat(getComputedStyle(node).paddingBlockStart);
                node.scrollTo({top, left: 0, behavior: 'instant'});
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                return Math.abs(node.lastElementChild.getBoundingClientRect().top - node.getBoundingClientRect().top);
            }), {message: selector}).toBeLessThanOrEqual(1);
            const target = selector === holdings ? header.locator('.investment-holdings-summary-table') : header;
            await expectFrostedBackdrop(target, `${selector} > [data-table-header]`);
        }
    });

    test(`paints the Holdings summary and its overview on one surface in ${colorScheme} mode`, async ({page}) => {
        await page.setViewportSize({width: 865, height: 1_182});
        await page.emulateMedia({colorScheme, reducedMotion: 'reduce'});
        await mockStockDetails(page);
        await page.goto('/trade/investment?view=holdings&summary=expanded&summary-range=3m');
        await setSidebarExpanded(page, false);

        const summary = page.locator('.investment-holdings-summary-table .investment-holdings-summary-row');
        const overview = page.locator('.investment-holdings-overview-content');
        await expect(overview.locator('#investmentEquityChart')).toHaveAttribute('data-investment-chart-ready', '1');
        await expectHoldingsReady(page);
        await page.evaluate(() => document.fonts.ready);
        await overview.waitFor({state: 'visible'});
        const [row, chart] = await Promise.all([summary.boundingBox(), overview.boundingBox()]);
        // Sample the blank area across the seam, clear of the range switch and charts.
        const seam = Math.floor(chart.y);
        const strip = await page.screenshot({
            clip: {x: Math.floor(Math.min(row.x + row.width, chart.x + chart.width)) - 120, y: seam - 2, width: 96, height: 4},
            scale: 'css',
        });
        const maximumChannelDifference = await page.evaluate(async (png) => {
            const image = new Image();
            image.src = `data:image/png;base64,${png}`;
            await image.decode();
            const canvas = new OffscreenCanvas(image.width, image.height);
            const context = canvas.getContext('2d');
            context.drawImage(image, 0, 0);
            const {data} = context.getImageData(0, 0, canvas.width, canvas.height);
            const rowStride = canvas.width * 4;
            return Math.max(...Array.from({length: rowStride}, (_, channel) => {
                const samples = Array.from({length: canvas.height}, (_, y) => data[y * rowStride + channel]);
                return Math.max(...samples) - Math.min(...samples);
            }));
        }, strip.toString('base64'));
        // Chromium's compositing can round the same color by one 8-bit channel value.
        expect(maximumChannelDifference).toBeLessThanOrEqual(1);
    });
}

for (const [width, colorScheme] of [[885, 'light'], [1_280, 'dark'], [390, 'dark']]) {
    test(`matches the fixed Holdings and ticker collapse buttons at ${width}px`, async ({page}) => {
        await page.setViewportSize({width, height: 1_060});
        await page.emulateMedia({colorScheme, reducedMotion: 'reduce'});
        await mockStockDetails(page);
        await page.goto('/trade/investment?view=holdings&summary=expanded&ticker=DRAM&range=ytd');
        await setSidebarExpanded(page, false);
        await expectHoldingsReady(page);
        const summary = page.getByRole('button', {name: 'Portfolio overview', exact: true});
        const ticker = page.getByRole('button', {name: 'Collapse DRAM details', exact: true});
        const style = button => button.evaluate(node => {
            const box = node.getBoundingClientRect();
            const base = getComputedStyle(node);
            const icon = getComputedStyle(node, '::before');
            return {
                center: box.left + box.width / 2,
                paint: [base.width, base.height, base.borderRadius, base.background, base.boxShadow,
                    base.backdropFilter, base.color, icon.width, icon.height, icon.maskImage, icon.transform],
            };
        });
        await expect(summary).toHaveAttribute('aria-expanded', 'true');
        await expect(ticker).toBeVisible();
        await expect.poll(async () => {
            const upper = await style(summary);
            const lower = await style(ticker);
            return Math.abs(upper.center - lower.center);
        }).toBeLessThanOrEqual(1);
        const upper = await style(summary);
        expect(upper.paint.slice(0, 3)).toEqual(['24px', '24px', '50%']);
        expect(upper.paint.slice(4, 6)).toEqual(['none', 'none']);
        expect(upper.paint.slice(7, 9)).toEqual(['10px', '6px']);
        expect((await style(ticker)).paint).toEqual(upper.paint);
    });
}

test('opens the Holdings summary independently of the single expanded ticker', async ({page}) => {
    await page.setViewportSize({width: 836, height: 1_230});
    await page.emulateMedia({reducedMotion: 'reduce'});
    await mockStockDetails(page, ['EUV']);
    await page.goto('/trade/investment?view=holdings&ticker=EUV&range=ytd');
    await setSidebarExpanded(page, false);

    const panel = page.locator('#investment_holdings_panel');
    const scroll = panel.locator('.investment-holdings-table-scroll');
    const summaryGroup = panel.locator('table[data-table-header] > thead > .investment-holdings-summary-group');
    const summary = panel.locator('table[data-table-header] .investment-holdings-summary-row');
    const summaryValue = summary.locator('[data-investment-live-field="summary_market_value"]');
    const summaryDetails = summaryGroup.locator(':scope > td > .investment-holdings-summary-table + [data-investment-holdings-overview-row]');
    const tickerDetails = scroll.locator('tr[data-investment-holding-detail]');
    const euv = tickerDetails.filter({has: page.locator('#stock_panel .investment-stock-details-price-chart-card')});
    const dramRow = scroll.locator('tr[data-investment-holdings-ticker="DRAM"]');
    const summaryIndicator = summary.locator('td').first();
    const overviewButton = summaryIndicator.getByRole('button', {name: 'Portfolio overview', exact: true});
    await expect(overviewButton).toBeVisible();
    await expect(summary).not.toContainText(/\d+ open, \d+ closed/);
    await expect(summary.locator('.investment-holdings-summary-metric-label').first()).toHaveText('Cash');
    const dramLink = dramRow.locator('[data-investment-stock-link]');
    const toolbar = tickerDetails.locator('.investment-holding-detail-actions');
    const euvCollapse = toolbar.getByRole('button', {name: 'Collapse EUV details', exact: true});
    const dramCollapse = toolbar.getByRole('button', {name: 'Collapse DRAM details', exact: true});
    const before = {pseudo: 'before'};
    const expectNoChevron = (host) => expect(host).toHaveCSS('content', /^(none|normal)$/, before);
    const expectExpandedChevron = async (host) => {
        await expect(host).toHaveCSS('content', '""', before);
        await expect(host).toHaveCSS('mask-image', /url\(/, before);
        await expect(host).toHaveCSS('pointer-events', 'none', before);
        await expect(host).toHaveCSS('transform', /^matrix\(-1, 0, 0, -1,/, before);
    };
    const expectAlignedPlotAxes = () => expect.poll(() => panel.evaluate((element) => {
        const selectors = [
            '#investment_equity_chart canvas',
            '#stock_panel .investment-stock-details-price-chart-canvas',
        ];
        const plots = selectors.map((selector) => {
            const canvas = element.querySelector(selector);
            const chart = canvas && window.Chart?.getChart(canvas);
            if (!chart?.chartArea || !chart.scales?.y) return null;
            const bounds = canvas.getBoundingClientRect();
            const scale = bounds.width / chart.width;
            return [chart.chartArea.left, chart.chartArea.right, chart.scales.y.right]
                .map((position) => bounds.left + position * scale);
        });
        if (plots.some((plot) => !plot)) return Number.POSITIVE_INFINITY;
        return Math.max(...plots[0].map((position, index) => Math.abs(position - plots[1][index])));
    })).toBeLessThanOrEqual(1);

    await expect(page.locator('#investment_view_chart')).toHaveCount(0);
    await expect(summaryDetails).toBeHidden();
    await expect(euv).toHaveAttribute('data-investment-holding-detail', 'EUV');
    await expectNoChevron(overviewButton);
    // The header exists while the startup overlay still owns keyboard focus.
    await expectHoldingsReady(page);
    await expect(page.locator('#workspace_modal_overlay')).toBeHidden();
    await expect(page.locator('main.page')).not.toHaveAttribute('inert');
    await overviewButton.press('Enter');
    await expect(overviewButton).toHaveAttribute('aria-expanded', 'true');
    await expect(summaryDetails).toBeVisible();
    await overviewButton.press('Space');
    await expect(overviewButton).toHaveAttribute('aria-expanded', 'false');
    await expect(summaryDetails).toBeHidden();
    await expectNoChevron(dramLink);
    await expect(dramCollapse).toBeHidden();
    await expect(euvCollapse).toHaveJSProperty('tagName', 'BUTTON');
    await expect(euvCollapse).toHaveAttribute('aria-controls', 'stock_panel');
    await expectExpandedChevron(euvCollapse);
    await summaryValue.click();
    await expect(summaryDetails).toBeVisible();
    await expectExpandedChevron(overviewButton);
    await expect(summaryDetails.locator('#investment_equity_chart canvas')).toBeVisible();
    await expect(summaryDetails.locator('#investment_dummy_chart')).toBeVisible();
    await expect(scroll.locator('[data-investment-holdings-overview-row]')).toHaveCount(0);
    await expect(summaryGroup).toHaveJSProperty('sectionRowIndex', 1);
    await expect(summaryGroup.locator(':scope > td')).toHaveAttribute('colspan', '9');
    await expect(summaryGroup.locator('.investment-holdings-summary-table > tbody > tr > td')).toHaveCount(9);
    expect(await summaryGroup.evaluate((group) => {
        const groupBounds = group.getBoundingClientRect();
        const detailBounds = group.querySelector('[data-investment-holdings-overview-row]').getBoundingClientRect();
        return detailBounds.top >= groupBounds.top && detailBounds.bottom <= groupBounds.bottom + 1;
    })).toBe(true);
    await summaryDetails.locator('label[for="investment_equity_range_3m"]').click();
    await expect(summaryDetails.locator('#investment_equity_range_3m')).toBeChecked();
    await expect(summary.locator('[data-investment-holdings-overview-toggle]')).toHaveAttribute('aria-expanded', 'true');
    await expect(summaryDetails).toBeVisible();
    await expectAlignedPlotAxes();
    await page.setViewportSize({width: 1_024, height: 1_230});
    await expectAlignedPlotAxes();
    await page.setViewportSize({width: 836, height: 1_230});
    await expectAlignedPlotAxes();
    await expect(tickerDetails).toHaveCount(1);
    await expect(tickerDetails).toHaveAttribute('data-investment-holding-detail', 'EUV');
    await expect.poll(() => panel.evaluate((element) => {
        const pairs = [
            ['#investment_equity_chart', '#stock_panel .investment-stock-details-price-chart-card'],
            ['#investment_dummy_chart', '#stock_panel .investment-stock-details-side-card'],
        ];
        return Math.max(...pairs.flatMap(([summarySelector, tickerSelector]) => {
            const overview = element.querySelector(summarySelector).getBoundingClientRect();
            const detail = element.querySelector(tickerSelector).getBoundingClientRect();
            return [Math.abs(overview.left - detail.left), Math.abs(overview.right - detail.right)];
        }));
    })).toBeLessThanOrEqual(1);

    await dramLink.click({position: {x: 1, y: 18}});
    await expect(tickerDetails).toHaveCount(1);
    await expect(tickerDetails).toHaveAttribute('data-investment-holding-detail', 'DRAM');
    await expectNoChevron(dramLink);
    await expect(euvCollapse).toBeHidden();
    await expect(dramCollapse).toHaveAttribute('aria-controls', 'stock_panel');
    await expectExpandedChevron(dramCollapse);
    await expect(summaryDetails).toBeVisible();
    await expectAlignedPlotAxes();
    await summaryValue.click();
    await expect(summaryDetails).toBeHidden();
    await expectNoChevron(overviewButton);
    await expect(tickerDetails).toHaveAttribute('data-investment-holding-detail', 'DRAM');

    await summaryValue.click();
    await expect(summaryDetails).toBeVisible();
    await expectAlignedPlotAxes();
    const expectDramCollapsed = async () => {
        await expect(tickerDetails).toHaveCount(0);
        await expect(dramCollapse).toBeHidden();
        await expect(dramLink).toBeFocused();
        await expect(dramLink).toHaveAttribute('aria-expanded', 'false');
        await expectNoChevron(dramLink);
        await expect(summaryDetails).toBeVisible();
    };
    await dramCollapse.click();
    await expectDramCollapsed();
    await dramLink.press('Enter');
    await expect(dramCollapse).toBeVisible();
    await dramCollapse.press('Space');
    await expectDramCollapsed();
});

test('keeps both Holdings plots aligned while the narrow table scrolls horizontally', async ({page}) => {
    await page.setViewportSize({width: 390, height: 1_000});
    await page.emulateMedia({reducedMotion: 'reduce'});
    await mockStockDetails(page);
    await page.goto('/trade/investment?view=holdings&ticker=DRAM&range=3m&summary=expanded&summary-range=3m');
    await setSidebarExpanded(page, false);
    const panel = page.locator('#investment_holdings_panel');
    const scroll = panel.locator('.investment-holdings-table-scroll');
    const assertAligned = () => expect.poll(() => panel.evaluate((element) => {
        const canvases = [
            element.querySelector('#investment_equity_chart canvas'),
            element.querySelector('#stock_panel .investment-stock-details-price-chart-canvas'),
        ];
        const plots = canvases.map((canvas) => {
            const chart = canvas && window.Chart?.getChart(canvas);
            if (!chart?.chartArea || !chart.scales.y) return null;
            const bounds = canvas.getBoundingClientRect();
            const ratio = bounds.width / chart.width;
            return [chart.chartArea.left, chart.chartArea.right, chart.scales.y.right]
                .map((position) => bounds.left + position * ratio);
        });
        if (plots.some((plot) => !plot)) return Infinity;
        return Math.max(...plots[0].map((value, index) => Math.abs(value - plots[1][index])));
    })).toBeLessThanOrEqual(0.5);
    await assertAligned();
    const summary = panel.locator('.investment-holdings-summary-group');
    await expect(summary.locator('#investment_equity_chart canvas')).toBeVisible();
    const initialLeft = await summary.locator('.investment-holdings-overview-content').evaluate(
        (element) => element.getBoundingClientRect().left,
    );
    await scroll.evaluate((element) => { element.scrollLeft = element.scrollWidth - element.clientWidth; });
    await expect.poll(() => scroll.evaluate((element) => element.scrollLeft)).toBeGreaterThan(100);
    await expect.poll(() => summary.locator('.investment-holdings-overview-content').evaluate(
        (element) => element.getBoundingClientRect().left,
    )).toBeCloseTo(initialLeft, 0);
    await assertAligned();
    await expect.poll(() => scroll.evaluate((element) => element.clientHeight)).toBeGreaterThan(220);
});

for (const width of [390, 806, 1_024]) {
    test(`positions the stock share drawer inside the expanded Holdings row at ${width}px`, async ({page}) => {
        await page.setViewportSize({width, height: 1_000});
        await page.emulateMedia({reducedMotion: 'reduce'});
        await mockStockDetails(page);
        await page.goto('/trade/investment?view=holdings&ticker=DRAM&range=ytd');
        const row = page.locator('tr[data-investment-holding-detail="DRAM"]');
        const button = row.getByRole('button', {name: 'Export Transactions', exact: true});
        const chart = row.locator('.investment-stock-details-price-chart-card');
        const readBounds = (locator) => locator.evaluate((element) => element.getBoundingClientRect().toJSON());
        const expectHorizontalAlignment = () => expect.poll(() => button.evaluate((element) => {
            const anchor = document.querySelector('[data-layout-role="global-theme-anchor"]').getBoundingClientRect();
            const scroll = element.closest('.investment-holdings-table-scroll');
            const scrollRect = scroll.getBoundingClientRect();
            const content = element.closest('.investment-holding-detail-content').getBoundingClientRect();
            const buttonRect = element.getBoundingClientRect();
            const limit = Math.min(content.right, scrollRect.left + scroll.clientLeft + scroll.clientWidth);
            const alignedRight = anchor.left + (anchor.width + buttonRect.width) / 2;
            return Math.abs(buttonRect.right - Math.min(alignedRight, limit));
        })).toBeLessThanOrEqual(1);
        await expectHorizontalAlignment();
        await button.hover();
        await expectHorizontalAlignment();
        const [shareBounds, chartBounds] = await Promise.all([readBounds(button), readBounds(chart)]);
        expect(shareBounds.bottom).toBeLessThanOrEqual(chartBounds.top + 1);
        expect(shareBounds.right).toBeLessThanOrEqual(width);
        await expect(row.getByRole('button', {name: 'Mask Sensitive Values'})).toBeInViewport();
        await page.setViewportSize({width: width + 40, height: 1_000});
        await expectHorizontalAlignment();

        const ticker = page.locator('#investment_holdings_panel [data-table-scroll] [data-investment-stock-ticker="DRAM"]');
        await ticker.press('Enter');
        await expect(row).toHaveCount(0);
        await expect(page.locator('.investment-view-segmented-wrap > #investment_share_actions')).toBeVisible();
    });
}


test('moves adjacent Holdings rows during expansion and collapse without horizontal overflow at 836px', async ({page}) => {
    await page.setViewportSize({width: 836, height: 1_403});
    await page.emulateMedia({reducedMotion: 'no-preference'});
    await mockStockDetails(page, [
        'QQQI', 'BOXX', 'GOOGL', 'META', 'SGOV', 'QQQ', 'SPY', 'MSFT', 'NVDA', 'EUV',
        'VOO', 'AMD', 'PLTR', 'INTC', 'BABA', 'AMZN', 'AMAT', 'ASML', 'ADBE', 'COST',
    ]);
    await page.goto('/trade/investment?view=holdings');
    await setSidebarExpanded(page, false);
    const scroll = page.locator('#investment_holdings_panel .investment-holdings-table-scroll');
    const ticker = scroll.locator('[data-investment-stock-ticker="DRAM"]');
    const expanded = scroll.locator('tr[data-investment-holding-detail="DRAM"]');
    const expectNoHorizontalOverflow = () => expect.poll(() => scroll.evaluate((element) => (
        element.scrollWidth - element.clientWidth
    ))).toBe(0);

    await expect(ticker).toBeVisible();
    await expect(page.locator('#workspace_modal_overlay')).toBeHidden();
    await expect.poll(() => page.locator('#investment_view_surface').evaluate((surface) => ({
        height: surface.style.height,
        overflow: surface.style.overflow,
    }))).toEqual({height: '', overflow: ''});
    await expect.poll(() => scroll.evaluate((element) => (
        element.scrollHeight - element.clientHeight
    ))).toBeGreaterThan(0);
    await expectNoHorizontalOverflow();
    const sampleMotion = (opening) => ticker.evaluate((element, isOpening) => {
        const selectedRow = element.closest('tr');
        const nextRow = selectedRow.nextElementSibling;
        const followingRow = isOpening ? nextRow : nextRow.nextElementSibling;
        const measureGap = () => followingRow.getBoundingClientRect().top
            - selectedRow.getBoundingClientRect().bottom;
        const before = measureGap();
        element.click();
        const reveal = selectedRow.nextElementSibling.querySelector('.investment-holding-detail-reveal');
        const animation = reveal?.getAnimations().find((entry) => (
            entry.effect.getKeyframes().some((frame) => frame.height !== undefined)
        ));
        if (!animation) throw new Error('The Holdings detail row has no active height animation.');
        animation.pause();
        const duration = animation.effect.getComputedTiming().duration;
        const gaps = [0, 0.25, 0.6].map((fraction) => {
            animation.currentTime = duration * fraction;
            return measureGap();
        });
        animation.finish();
        return {before, gaps};
    }, opening);
    const opening = await sampleMotion(true);
    expect(opening.gaps[0]).toBeCloseTo(opening.before, 0);
    expect(opening.gaps[1]).toBeGreaterThan(opening.gaps[0] + 1);
    expect(opening.gaps[2]).toBeGreaterThan(opening.gaps[1] + 1);
    await expect(expanded.locator('.investment-stock-details-price-chart-canvas')).toBeInViewport();
    await expectNoHorizontalOverflow();
    await expanded.getByRole('button', {name: 'Export Transactions', exact: true}).hover();
    await expectNoHorizontalOverflow();
    const closing = await sampleMotion(false);
    expect(closing.gaps[0]).toBeCloseTo(closing.before, 0);
    expect(closing.gaps[1]).toBeLessThan(closing.gaps[0] - 1);
    expect(closing.gaps[2]).toBeLessThan(closing.gaps[1] - 1);
    await expect(expanded).toHaveCount(0);
    await expect.poll(() => ticker.evaluate((element) => {
        const row = element.closest('tr');
        return row.nextElementSibling.getBoundingClientRect().top - row.getBoundingClientRect().bottom;
    })).toBeCloseTo(opening.before, 0);
    await expectNoHorizontalOverflow();
});

test('keeps Holdings height animations continuous when clicks reverse them mid-flight', async ({page}) => {
    await page.setViewportSize({width: 836, height: 1_230});
    await page.emulateMedia({reducedMotion: 'no-preference'});
    await mockStockDetails(page);
    await page.goto('/trade/investment?view=holdings&ticker=DRAM&range=ytd');
    await setSidebarExpanded(page, false);
    const holdings = page.locator('#investment_holdings_panel');
    const summaryToggle = '[data-investment-holdings-overview-toggle]';
    const tickerToggle = '[data-table-scroll] [data-investment-stock-link][data-investment-stock-ticker="DRAM"]';
    const summaryRow = '[data-investment-holdings-overview-row]';
    const tickerRow = '[data-investment-holding-detail="DRAM"]';

    await expect(holdings.locator(summaryToggle)).toHaveAttribute('aria-expanded', 'false');
    await expect(holdings.locator(tickerToggle)).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#workspace_modal_overlay')).toBeHidden();
    await page.evaluate(() => document.fonts.ready);

    const sampleMotion = async (trigger, detailRow, directions) => {
        const result = await holdings.evaluate((panel, {
            trigger, detailRow, directions, summaryRow, tickerToggle,
        }) => {
            const scroll = panel.querySelector('.investment-holdings-table-scroll');
            const toggle = panel.querySelector(trigger);
            const widths = () => Array.from(panel.querySelectorAll('table[data-table-header] thead th'))
                .concat(Array.from(panel.querySelector(tickerToggle).closest('tr').cells))
                .map((cell) => cell.getBoundingClientRect().width);
            const reveal = () => panel.querySelector(`${detailRow} .investment-holding-detail-reveal`);
            const height = () => reveal()?.getBoundingClientRect().height ?? 0;
            const baselineWidths = widths();
            const rowBackgrounds = () => Array.from(
                scroll.querySelectorAll('tr[data-investment-holdings-ticker] > td:first-child'),
                (cell) => getComputedStyle(cell).backgroundColor,
            ).join('|');
            const baselineBackgrounds = rowBackgrounds();
            let activeAnimation;
            const samples = directions.map(() => {
                const before = height();
                toggle.click();
                activeAnimation = reveal()?.getAnimations().find((animation) => (
                    animation.effect.getKeyframes().some((frame) => frame.height !== undefined)
                ));
                if (!activeAnimation) throw new Error('No height animation followed the Holdings click.');
                activeAnimation.pause();
                const duration = activeAnimation.effect.getComputedTiming().duration;
                const frames = [0, 0.25, 0.5].map((fraction) => {
                    activeAnimation.currentTime = duration * fraction;
                    return {
                        height: height(),
                        widthChange: Math.max(...widths().map((width, index) => (
                            Math.abs(width - baselineWidths[index])
                        ))),
                        horizontalOverflow: scroll.scrollWidth - scroll.clientWidth,
                        rowBackgroundsStable: rowBackgrounds() === baselineBackgrounds,
                        summaryCount: panel.querySelectorAll(summaryRow).length,
                        tickerCount: scroll.querySelectorAll('[data-investment-holding-detail]').length,
                    };
                });
                return {before, frames};
            });
            activeAnimation.finish();
            return samples;
        }, {trigger, detailRow, directions, summaryRow, tickerToggle});
        for (const [index, {before, frames}] of result.entries()) {
            expect(Math.abs(frames[0].height - before)).toBeLessThanOrEqual(1);
            for (let frameIndex = 1; frameIndex < frames.length; frameIndex += 1) {
                const change = frames[frameIndex].height - frames[frameIndex - 1].height;
                expect(change * directions[index]).toBeGreaterThan(1);
            }
            for (const frame of frames) {
                expect(frame.widthChange).toBeLessThanOrEqual(1);
                expect(frame.horizontalOverflow).toBe(0);
                expect(frame.rowBackgroundsStable).toBe(true);
                expect(frame.summaryCount).toBe(1);
                expect(frame.tickerCount).toBe(1);
            }
        }
    };

    await sampleMotion(summaryToggle, summaryRow, [1]);
    await expect(holdings.locator(summaryRow)).toBeVisible();
    await expect(holdings.locator(summaryRow).locator('.investment-holding-detail-reveal')).toHaveCSS('overflow-y', 'visible');
    await expect(holdings.locator(tickerToggle)).toHaveAttribute('aria-expanded', 'true');

    await sampleMotion(summaryToggle, summaryRow, [-1]);
    await expect(holdings.locator(summaryRow)).toBeHidden();
    await expect(holdings.locator(tickerRow)).toBeVisible();

    await sampleMotion(summaryToggle, summaryRow, [1, -1, 1]);
    await expect(holdings.locator(summaryToggle)).toHaveAttribute('aria-expanded', 'true');
    await expect(holdings.locator(summaryRow).locator('.investment-holding-detail-reveal')).toHaveCSS('overflow-y', 'visible');
    await expect(holdings.locator(tickerRow)).toHaveCount(1);

    await sampleMotion(tickerToggle, tickerRow, [-1, 1, -1]);
    await expect(holdings.locator(tickerToggle)).toHaveAttribute('aria-expanded', 'false');
    await expect(holdings.locator('[data-investment-holding-detail]')).toHaveCount(0);
    await expect(holdings.locator(summaryToggle)).toHaveAttribute('aria-expanded', 'true');
    await expect(holdings.locator(summaryRow)).toHaveCount(1);
    await expect(holdings.locator(summaryRow)).toBeVisible();
});

test('keeps the clicked ticker visible when switching after scrolling past an expanded Holdings chart', async ({page}) => {
    await page.setViewportSize({width: 836, height: 1_230});
    await page.emulateMedia({reducedMotion: 'no-preference'});
    await mockStockDetails(page, [
        'BOXX', 'EUV', 'GOOGL', 'META', 'MSFT', 'NVDA', 'QQQI', 'SGOV', 'SPY', 'TSLA',
    ]);
    await page.goto('/trade/investment?view=holdings&ticker=DRAM&range=ytd');
    await setSidebarExpanded(page, false);
    const scroll = page.locator('#investment_holdings_panel .investment-holdings-table-scroll');
    const aaplRow = scroll.locator('tr[data-investment-holdings-ticker="AAPL"]');
    const aaplLink = aaplRow.locator('[data-investment-stock-link]');
    await expect(scroll.locator('[data-investment-holding-detail="DRAM"]')).toBeVisible();
    // The first visible detail can still be replaced by the final startup render.
    await expectHoldingsReady(page);
    await expect(page.locator('#workspace_modal_overlay')).toBeHidden();
    await page.evaluate(() => document.fonts.ready);
    await aaplRow.evaluate((row) => {
        const viewport = row.closest('.investment-holdings-table-scroll');
        const header = viewport.parentElement.querySelector(':scope > [data-table-header]');
        viewport.scrollTop += row.getBoundingClientRect().top - header.getBoundingClientRect().bottom - 12;
    });
    await expect.poll(() => aaplRow.evaluate((row) => (
        row.getBoundingClientRect().top
            - row.closest('.investment-holdings-table-shell').querySelector(':scope > [data-table-header]').getBoundingClientRect().bottom
    ))).toBeCloseTo(12, 0);

    await aaplLink.evaluate((link) => {
        const panel = link.closest('#investment_holdings_panel');
        link.addEventListener('click', () => {
            const samples = [];
            const started = performance.now();
            const sample = () => {
                const viewport = panel.querySelector('.investment-holdings-table-scroll');
                const row = viewport.querySelector('tr[data-investment-holdings-ticker="AAPL"]');
                const bounds = row.getBoundingClientRect();
                const scrollBounds = viewport.getBoundingClientRect();
                samples.push({
                    topGap: bounds.top - viewport.parentElement.querySelector(':scope > [data-table-header]').getBoundingClientRect().bottom,
                    bottomGap: scrollBounds.bottom - bounds.bottom,
                });
                if (performance.now() - started < 450) {
                    requestAnimationFrame(sample);
                } else {
                    window.holdingsSwitchSamples = samples;
                }
            };
            requestAnimationFrame(sample);
        }, {once: true});
    });
    await aaplLink.click();
    await expect(aaplLink).toHaveAttribute('aria-expanded', 'true');
    await expect(scroll.locator('[data-investment-holding-detail]'))
        .toHaveAttribute('data-investment-holding-detail', 'AAPL');
    await expect.poll(() => page.evaluate(() => window.holdingsSwitchSamples?.length || 0)).toBeGreaterThan(1);
    const samples = await page.evaluate(() => window.holdingsSwitchSamples);
    expect(Math.min(...samples.map(({topGap, bottomGap}) => Math.min(topGap, bottomGap)))).toBeGreaterThanOrEqual(-1);
});

const scrollTickers = ['BOXX', 'EUV', 'GOOGL', 'META', 'MSFT', 'NVDA', 'QQQI', 'SGOV', 'SPY', 'TSLA'];
const holdingsScroll = '#investment_holdings_panel .investment-holdings-table-scroll';

async function openScrollableHoldings(page, query, {
    reducedMotion = 'no-preference', height = 1_230, tickers = scrollTickers,
} = {}) {
    await page.setViewportSize({width: 836, height});
    await page.emulateMedia({reducedMotion});
    await mockStockDetails(page, tickers);
    await page.goto('/trade/investment?' + query, {waitUntil: 'commit'});
    await page.waitForFunction(() => document.getElementById('investment_startup')?.hidden
        && document.getElementById('workspace_modal_overlay')?.hidden
        && document.querySelector('main.page:not([inert])'));
    return page.locator(holdingsScroll);
}

async function wheelHoldings(page, scroll, start = 0, delta = 120) {
    expect(await scroll.evaluate(element => {
        window.holdingsWheel = null;
        element.addEventListener('wheel', event => {
            window.holdingsWheel = {trusted: event.isTrusted, delta: event.deltaY};
        }, {once: true, passive: true, capture: true});
        return element.scrollTop;
    })).toBe(start);
    const box = await scroll.boundingBox();
    await page.mouse.move(box.x + 24, box.y + box.height - 23);
    await page.mouse.wheel(0, delta);
    await page.waitForFunction(([selector, top]) => window.holdingsWheel && document.querySelector(selector).scrollTop === top,
        [holdingsScroll, start + delta]);
    expect(await page.evaluate(() => window.holdingsWheel)).toEqual({trusted: true, delta});
}

// Wait for the actual sources of layout work, then sample without correcting the scroll position.
async function settledHoldings(page, ticker = 'AAPL') {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => !document.getElementById('investment_view_surface').style.height
        && !Array.from(document.querySelectorAll('.investment-holding-detail-reveal')).some(el => el.getAnimations().length));
    return page.evaluate(async ([selector, ticker]) => {
        const frames = [];
        for (let i = 0; i < 4; i++) {
            await new Promise(requestAnimationFrame);
            const scroll = document.querySelector(selector);
            const header = scroll.parentElement.querySelector(':scope > [data-table-header]');
            const row = scroll.querySelector(`tr[data-investment-holdings-ticker="${ticker}"]`).getBoundingClientRect();
            frames.push({
                top: scroll.scrollTop, max: scroll.scrollHeight - scroll.clientHeight,
                gap: row.top - header.getBoundingClientRect().bottom,
                below: scroll.getBoundingClientRect().bottom - row.bottom,
            });
        }
        return frames;
    }, [holdingsScroll, ticker]);
}

async function deferHoldingsLayout(page) {
    await page.addInitScript(() => {
        // Hold the actual resizer callback until the surface has unlocked, even on fast machines.
        const next = window.requestAnimationFrame.bind(window);
        let pending;
        window.requestAnimationFrame = callback => next(time => {
            if (callback.name === 'reflowRatio' && document.querySelector('[data-investment-holding-detail="DRAM"]')) {
                pending = callback;
            } else {
                callback(time);
            }
        });
        window.releaseHoldingsLayout = () => {
            window.requestAnimationFrame = next;
            if (!pending) throw new Error('The detail layout was never deferred.');
            return new Promise(resolve => next(time => {
                pending(time);
                resolve();
            }));
        };
    });
}

async function withDelayedHoldingsFonts(page, interact) {
    let pending;
    let release;
    const fonts = new Promise(resolve => { release = resolve; });
    await page.route('**/static/assets/fonts/UniversNextforHSBC-*.ttf*', async route => {
        await fonts;
        await route.fallback();
    });
    try {
        await interact();
        // FontFaceSet.ready also resolves after a failed font request. Track the actual pending faces.
        pending = await page.evaluateHandle(() => Array.from(document.fonts).filter(
            face => face.family.includes('Univers Next for HSBC') && face.status === 'loading',
        ));
        expect(await pending.evaluate(faces => faces.length)).toBeGreaterThan(0);
    } finally {
        release();
    }
    await pending.evaluate(faces => Promise.all(faces.map(face => face.loaded)));
    // A failed face may already have left the pending set before the interaction.
    const failed = await page.evaluate(async () => {
        await document.fonts.ready;
        return Array.from(document.fonts)
            .filter(face => face.family.includes('Univers Next for HSBC') && face.status === 'error')
            .map(face => face.weight);
    });
    if (failed.length) throw new Error('Failed Holdings font weights: ' + failed.join(', '));
}

test('detects a Holdings font that failed before sampling the pending faces', async ({page}) => {
    await expect(withDelayedHoldingsFonts(page, async () => {
        // Abort Regular before the other faces are released.
        await page.route('**/static/assets/fonts/UniversNextforHSBC-Regular.ttf*', route => route.abort());
        await openScrollableHoldings(page, 'view=holdings&ticker=DRAM&range=ytd');
        await page.waitForFunction(() => Array.from(document.fonts).some(face =>
            face.family.includes('Univers Next for HSBC') && face.weight === '400' && face.status === 'error'));
    })).rejects.toThrow(/^Failed Holdings font weights: 400$/);
});

for (const layout of ['normal', 'deferred', 'deferred with late fonts']) {
    test(`preserves the first Holdings scroll at startup dismissal with ${layout} layout`, async ({page}) => {
        const deferred = layout !== 'normal';
        if (deferred) await deferHoldingsLayout(page);
        await page.addInitScript(() => {
            // Measure once at dismissal, after any pending font swap has set the row heights.
            const observer = new MutationObserver(() => {
                if (!document.getElementById('investment_startup')?.hidden
                    || !document.getElementById('workspace_modal_overlay')?.hidden
                    || !document.querySelector('main.page:not([inert])')) return;
                observer.disconnect();
                const viewport = document.querySelector('#investment_holdings_panel .investment-holdings-table-scroll');
                const header = viewport.parentElement.querySelector(':scope > [data-table-header]');
                const row = viewport.querySelector('tr[data-investment-holdings-ticker="AAPL"]');
                const gap = () => row.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
                const position = () => {
                    viewport.scrollTop += gap() - 12;
                    return {gap: gap(), top: viewport.scrollTop};
                };
                // Force text layout before reading ready so pending font requests are included.
                void row.offsetHeight;
                window.firstHoldingsPosition = document.fonts.ready.then(position);
            });
            observer.observe(document, {subtree: true, attributes: true, attributeFilter: ['hidden', 'inert']});
        });
        const open = async () => {
            const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=DRAM&range=ytd');
            await expect(scroll.locator('[data-investment-holding-detail="DRAM"]')).toBeVisible();
        };
        if (layout === 'deferred with late fonts') await withDelayedHoldingsFonts(page, open);
        else await open();
        const first = await page.evaluate(() => window.firstHoldingsPosition);
        expect(first.gap).toBeCloseTo(12, 0);
        expect(first.top).toBeGreaterThan(0);
        await page.waitForFunction(() => !document.getElementById('investment_view_surface').style.height);
        if (deferred) await page.evaluate(() => window.releaseHoldingsLayout());
        for (const {gap, top} of await settledHoldings(page)) {
            expect(top).toBe(first.top);
            expect(gap).toBeCloseTo(12, 0);
        }
    });
}

test('keeps the Holdings wheel position when local fonts finish loading', async ({page}) => {
    await withDelayedHoldingsFonts(page, async () => {
        const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=DRAM&range=ytd');
        await wheelHoldings(page, scroll);
    });
    await page.evaluate(async () => {
        await document.fonts.ready;
        // Force another passive measurement even if the surface unlocked before the fonts arrived.
        window.dispatchEvent(new Event('resize'));
    });
    for (const {top} of await settledHoldings(page)) expect(top).toBe(120);
});

for (const timing of ['during expansion', 'after expansion', 'with reduced motion']) {
    test(`keeps the Holdings wheel position ${timing}`, async ({page}) => {
        const reduce = timing === 'with reduced motion';
        const scroll = await openScrollableHoldings(page, 'view=holdings', {
            reducedMotion: reduce ? 'reduce' : 'no-preference',
        });
        await settledHoldings(page);
        const link = scroll.locator('[data-investment-stock-ticker="DRAM"]');
        if (timing === 'during expansion') {
            await page.evaluate(() => {
                document.addEventListener('click', () => {
                    const reveal = document.querySelector('[data-investment-holding-detail="DRAM"] .investment-holding-detail-reveal');
                    const [animation] = reveal.getAnimations();
                    animation.pause();
                    animation.currentTime = animation.effect.getComputedTiming().duration / 2;
                    window.openingHolding = animation;
                }, {once: true});
            });
        }
        await link.click();
        await expect(link).toHaveAttribute('aria-expanded', 'true');
        if (timing !== 'during expansion') await settledHoldings(page);
        await wheelHoldings(page, scroll);
        if (timing === 'during expansion') {
            expect(await page.evaluate(() => window.openingHolding.playState)).toBe('paused');
            await page.evaluate(() => window.openingHolding.play());
        }
        for (const {top} of await settledHoldings(page)) expect(top).toBe(120);
    });
}

// Start before the action. An early animation frame and a resize notification can see
// different positions in the same render cycle. Neither is a substitute for final geometry.
async function watchSelectedHolding(page, height, expanded) {
    const capture = await page.evaluateHandle(([selector, height, expanded]) => {
        const scroll = document.querySelector(selector);
        const header = scroll.parentElement.querySelector(':scope > [data-table-header]');
        const row = scroll.querySelector('tr[data-investment-holdings-ticker="TSLA"]');
        const frames = [];
        const read = phase => {
            if (innerHeight !== height) return;
            const toggle = header.querySelector('[data-investment-holdings-overview-toggle]');
            if (expanded !== undefined && toggle.getAttribute('aria-expanded') !== String(expanded)) return;
            const bounds = row.getBoundingClientRect();
            frames.push({
                phase, time: performance.now(), max: scroll.scrollHeight - scroll.clientHeight,
                room: scroll.clientHeight, aria: document.getElementById('investment_section_resizer').getAttribute('aria-valuenow'),
                top: scroll.scrollTop, gap: bounds.top - header.getBoundingClientRect().bottom,
                below: scroll.getBoundingClientRect().bottom - bounds.bottom,
            });
        };
        const observer = new ResizeObserver(() => read('resize'));
        observer.observe(header);
        observer.observe(scroll);
        let id;
        const next = () => {
            read('frame');
            id = requestAnimationFrame(next);
        };
        id = requestAnimationFrame(next);
        return () => {
            cancelAnimationFrame(id);
            observer.disconnect();
            return frames;
        };
    }, [holdingsScroll, height, expanded]);
    return async () => {
        const frames = await capture.evaluate(stop => stop());
        await capture.dispose();
        expect(frames.some(frame => frame.phase === 'resize')).toBe(true);
        expect(frames.some(frame => frame.phase === 'frame')).toBe(true);
        return frames;
    };
}

async function togglePortfolioOverview(page, expanded) {
    const toggle = page.locator('[data-investment-holdings-overview-toggle]');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', String(expanded));
    return settledHoldings(page, 'TSLA');
}

test('keeps the selected Holdings row through Portfolio overview changes until a wheel scroll', async ({page}) => {
    const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd');
    const [start] = await settledHoldings(page, 'TSLA');
    expect(start.top).toBeGreaterThan(120);
    for (const expanded of [true, false]) {
        for (const frame of await togglePortfolioOverview(page, expanded)) {
            expect(frame.top).toBe(start.top);
            expect(Math.min(frame.gap, frame.below)).toBeGreaterThanOrEqual(-1);
        }
    }
    await wheelHoldings(page, scroll, start.top, -120);
    for (const expanded of [true, false]) {
        for (const frame of await togglePortfolioOverview(page, expanded)) expect(frame.top).toBe(start.top - 120);
    }
});

for (const input of ['click', 'Enter']) {
    test(`preserves Holdings position through reduced-motion Overview changes by ${input}`, async ({page}) => {
        const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd', {reducedMotion: 'reduce'});
        const [start] = await settledHoldings(page, 'TSLA');
        expect(start.top).toBeGreaterThan(120);
        const toggle = page.locator('[data-investment-holdings-overview-toggle]');
        for (const offset of [0, -120]) {
            if (offset) await wheelHoldings(page, scroll, start.top, offset);
            for (const expanded of [true, false]) {
                const stop = await watchSelectedHolding(page, 1_230, expanded);
                if (input === 'click') await toggle.click();
                else await toggle.press('Enter');
                await expect(toggle).toHaveAttribute('aria-expanded', String(expanded));
                const final = await settledHoldings(page, 'TSLA');
                const during = await stop();
                for (const frame of final) expect(frame.top).toBe(start.top + offset);
                for (const frame of during) expect(frame.top, JSON.stringify(frame)).toBe(start.top + offset);
                for (const frame of [...during, ...final]) {
                    expect(Math.min(frame.gap, frame.below), JSON.stringify(frame)).toBeGreaterThanOrEqual(-1);
                }
            }
        }
    });
}

for (const [action, delta, reducedMotion] of [
    ['press', -360, 'no-preference'],
    ['press', -120, 'reduce'],
    ['press', 0, 'no-preference'],
    ['horizontal', -120, 'no-preference'],
    ['minimum', -120, 'no-preference'],
    ['minimum', -120, 'reduce'],
    ['maximum', -100, 'no-preference'],
]) {
    test(`preserves Holdings scroll for an unchanged divider (${action}, ${delta}, ${reducedMotion})`, async ({page}) => {
        const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd', {reducedMotion});
        const bar = page.locator('#investment_section_resizer');
        const minimum = action === 'minimum';
        const maximum = action === 'maximum';
        await settledHoldings(page, 'TSLA');
        if (minimum || maximum) {
            await bar.press(minimum ? 'Home' : 'End');
            await expect(bar).toHaveAttribute('aria-valuenow', await bar.getAttribute(minimum ? 'aria-valuemin' : 'aria-valuemax'));
        }
        const [start] = await settledHoldings(page, 'TSLA');
        const top = start.top + delta;
        expect(top).toBeGreaterThan(0);
        if (delta) await wheelHoldings(page, scroll, start.top, delta);
        const aria = await bar.getAttribute('aria-valuenow');
        const room = await scroll.evaluate(el => el.clientHeight);
        const stop = await watchSelectedHolding(page, 1_230);
        if (minimum || maximum) {
            await bar.press(minimum ? 'ArrowUp' : 'ArrowDown');
            await bar.press(minimum ? 'Home' : 'End');
        }
        if (!maximum) {
            const box = await bar.boundingBox();
            const x = box.x + box.width / 2;
            const y = box.y + (action === 'horizontal' ? box.height - 1 : box.height / 2);
            await page.mouse.move(x, y);
            await page.mouse.down();
            try {
                await expect(bar).toHaveClass(/is-resizing/);
                if (minimum) await page.mouse.move(x, 1);
                if (action === 'horizontal') await page.mouse.move(x + 60, y);
                for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(top);
            } finally {
                await page.mouse.up();
            }
            await expect(bar).not.toHaveClass(/is-resizing/);
        }
        const final = await settledHoldings(page, 'TSLA');
        for (const frame of await stop()) {
            expect(frame.top, JSON.stringify(frame)).toBe(top);
            expect(frame.room).toBe(room);
            expect(frame.aria).toBe(aria);
        }
        for (const frame of final) expect(frame.top).toBe(top);
        if (action === 'press') {
            for (const expanded of [true, false]) {
                for (const frame of await togglePortfolioOverview(page, expanded)) expect(frame.top).toBe(top);
            }
        }
    });
}

// This trace has no viewport filter. Keep pre-resize, input, and post-release samples together.
async function watchHoldingDivider(page) {
    const capture = await page.evaluateHandle(selector => {
        const scroll = document.querySelector(selector);
        const header = scroll.parentElement.querySelector(':scope > [data-table-header]');
        const bar = document.getElementById('investment_section_resizer');
        const card = document.querySelector('.investment-report-card');
        const row = scroll.querySelector('tr[data-investment-holdings-ticker="TSLA"]');
        const content = scroll.querySelector('.investment-holding-detail-content');
        const charts = [content.querySelector('.investment-stock-details-price-chart-canvas'),
            content.querySelector('[data-investment-stock-chips-canvas]')];
        const samples = [];
        window.holdingsDividerSamples = samples;
        let start;
        let dx = 0;
        let dy = 0;
        let released = false;
        const read = phase => {
            const bottom = scroll.getBoundingClientRect().top + scroll.clientTop + scroll.clientHeight;
            const top = header.getBoundingClientRect().bottom;
            const plots = charts.map(el => el.getBoundingClientRect());
            samples.push({
                phase, time: performance.now(), viewport: innerHeight, dx, dy, released,
                height: card.getBoundingClientRect().height, room: scroll.clientHeight,
                aria: Number(bar.getAttribute('aria-valuenow')), min: Number(bar.getAttribute('aria-valuemin')),
                max: Number(bar.getAttribute('aria-valuemax')), top: scroll.scrollTop,
                limit: scroll.scrollHeight - scroll.clientHeight, gap: row.getBoundingClientRect().top - top,
                detailBottom: bottom - content.getBoundingClientRect().bottom,
                chartBottom: bottom - Math.max(...plots.map(rect => rect.bottom)),
                chartTop: Math.min(...plots.map(rect => rect.top)) - top,
                chartHeight: Math.min(...plots.map(rect => rect.height)),
            });
        };
        const input = event => {
            if (event.type === 'pointerdown') start = event;
            if (event.type === 'pointermove') {
                if (start && !released) {
                    dx = event.clientX - start.clientX;
                    dy = event.clientY - start.clientY;
                }
                return;
            }
            if (event.type === 'pointerup') released = true;
            read(event.type);
        };
        const events = [[scroll, 'scroll'], [scroll, 'wheel'], [window, 'resize'],
            [window, 'pointerdown'], [window, 'pointermove'], [window, 'pointerup']];
        for (const [target, type] of events) target.addEventListener(type, input, {passive: true});
        const observer = new ResizeObserver(() => read('observer'));
        for (const el of [scroll, header, card, content]) observer.observe(el);
        let id;
        const next = () => {
            read('frame');
            id = requestAnimationFrame(next);
        };
        read('start');
        id = requestAnimationFrame(next);
        return () => {
            cancelAnimationFrame(id);
            observer.disconnect();
            for (const [target, type] of events) target.removeEventListener(type, input);
            return samples;
        };
    }, holdingsScroll);
    return async () => {
        const samples = await capture.evaluate(stop => stop());
        await capture.dispose();
        expect(samples.map(s => s.phase)).toEqual(expect.arrayContaining([
            'pointerdown', 'wheel', 'scroll', 'resize', 'observer', 'frame', 'pointerup',
        ]));
        expect(samples.filter(s => s.released && s.phase === 'frame').length).toBeGreaterThanOrEqual(4);
        return samples;
    };
}

function expectDividerGeometry(frame, height, room, start, aria = Math.round(height)) {
    const info = JSON.stringify(frame);
    expect(frame.height, info).toBe(height);
    expect(frame.aria, info).toBe(aria);
    expect(frame.room, info).toBe(room);
    expect(frame.gap + frame.top, info).toBeCloseTo(start.gap + start.top, 0);
}

function expectReachableHoldingChart(frame) {
    const info = JSON.stringify(frame);
    const required = Math.ceil(frame.top - frame.detailBottom);
    expect(frame.top, info).toBe(Math.min(frame.limit, Math.max(0, required)));
    expect(frame.chartHeight, info).toBeGreaterThan(0);
    expect(Math.min(frame.chartTop, frame.chartBottom), info).toBeGreaterThanOrEqual(-1);
}

for (const reducedMotion of ['no-preference', 'reduce']) {
    test(`keeps a Holdings wheel before the first effective divider move with ${reducedMotion} motion`, async ({page}) => {
        const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd', {reducedMotion});
        const bar = page.locator('#investment_section_resizer');
        await settledHoldings(page, 'TSLA');
        await bar.press('Home');
        const minimum = Number(await bar.getAttribute('aria-valuemin'));
        await expect(bar).toHaveAttribute('aria-valuenow', String(minimum));
        const [start] = await settledHoldings(page, 'TSLA');
        const box = await bar.boundingBox();
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        const target = start.top - 120;
        const stop = await watchHoldingDivider(page);
        await page.mouse.move(x, y);
        await page.mouse.down();
        try {
            await expect(bar).toHaveClass(/is-resizing/);
            // Moving into the table is clamped. No vertical adjustment has taken effect.
            await wheelHoldings(page, scroll, start.top, -120);
            await expect(bar).toHaveAttribute('aria-valuenow', String(minimum));
            for (const delta of [1, 24]) {
                await page.mouse.move(x, y + delta);
                await expect(bar).toHaveAttribute('aria-valuenow', String(minimum + delta));
                for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(target);
            }
        } finally {
            await page.mouse.up();
        }
        for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(target);

        const samples = await stop();
        const first = samples[0];
        let wheeled = false;
        for (const frame of samples) {
            const delta = Math.max(0, frame.dy);
            expectDividerGeometry(frame, minimum + delta, first.room + delta, first);
            if (frame.top === target) wheeled = true;
            expect(frame.top, JSON.stringify(frame)).toBe(wheeled || delta ? target : start.top);
        }
        expect(samples.some(frame => frame.dy === 1 && frame.phase === 'frame')).toBe(true);
        expect(samples.at(-1).dy).toBe(24);

        // A distinct drag can follow the chart again.
        await bar.hover();
        const next = await bar.boundingBox();
        await page.mouse.down();
        try {
            await page.mouse.move(x, next.y + next.height / 2 + 1);
            await expect(bar).toHaveAttribute('aria-valuenow', String(minimum + 25));
        } finally {
            await page.mouse.up();
        }
        for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(start.top);
    });

    for (const [blocked, verticalStep, peak] of [
        [0, 0, 1_300], [0, 1, 1_300],
        [1, 0, 1_000], [24, 0, 810], [24, 1, 1_000],
    ]) {
        const title = blocked
            ? `rebases a blocked Holdings divider (${blocked}px, ${verticalStep}px, ${reducedMotion})`
            : `uses resized Holdings height for a held divider (${verticalStep}px, ${reducedMotion})`;
        test(title, async ({page}) => {
            const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd', {
                reducedMotion, height: blocked ? 800 : 1_230,
            });
            const [start] = await settledHoldings(page, 'TSLA');
            const stop = await watchHoldingDivider(page);
            await wheelHoldings(page, scroll, start.top, -120);
            const bar = page.locator('#investment_section_resizer');
            const value = async () => Number(await bar.getAttribute('aria-valuenow'));
            const initial = await value();
            const box = await bar.boundingBox();
            const x = box.x + box.width / 2;
            const y = box.y + box.height / 2;
            const top = start.top - 120;
            let resized;
            let room;
            await page.mouse.move(x, y);
            await page.mouse.down();
            try {
                await expect(bar).toHaveClass(/is-resizing/);
                if (blocked) {
                    await expect(bar).toHaveAttribute('aria-valuemin', String(initial));
                    await expect(bar).toHaveAttribute('aria-valuemax', String(initial));
                    await page.mouse.move(x, y + blocked);
                    expect(await value()).toBe(initial);
                }
                await page.setViewportSize({width: 836, height: peak});
                for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(top);
                resized = await value();
                if (blocked) {
                    expect(resized).toBe(initial);
                    expect(Number(await bar.getAttribute('aria-valuemax'))).toBeGreaterThan(initial);
                } else {
                    expect(resized).toBeGreaterThan(initial);
                }
                room = await scroll.evaluate(el => el.clientHeight);
                await page.mouse.move(x + 40, y + blocked + verticalStep);
                const during = await settledHoldings(page, 'TSLA');
                expect(await value()).toBe(resized + verticalStep);
                for (const frame of during) {
                    if (verticalStep) expect(frame.top).toBeGreaterThan(top);
                    else expect(frame.top).toBe(top);
                }
            } finally {
                await page.mouse.up();
            }
            const final = await settledHoldings(page, 'TSLA');
            expect(await value()).toBe(resized + verticalStep);
            expect(await scroll.evaluate(el => el.clientHeight)).toBe(room + verticalStep);
            for (const frame of final) {
                if (verticalStep) expect(frame.top).toBeGreaterThan(top);
                else expect(frame.top).toBe(top);
            }
            const samples = await stop();
            const first = samples[0];
            expect(samples.some(f => f.phase === 'resize' && f.viewport === peak && !f.released)).toBe(true);
            expect(samples.some(f => f.phase === 'frame' && f.dx === 40 && !f.released)).toBe(true);
            let wheeled = false;
            let height = initial;
            let aria = initial;
            for (const frame of samples) {
                const moved = frame.dx === 40;
                const delta = moved ? verticalStep : 0;
                const grown = frame.viewport === peak;
                // CSS and ARIA can settle in separate callbacks. Each may advance exactly once
                // before the next pointer sample, never jump backward or use an intermediate value.
                if (grown && (moved || frame.height === resized)) height = resized;
                if (grown && (moved || frame.aria === resized)) aria = resized;
                expectDividerGeometry(frame, height + delta, height === resized ? room + delta : first.room,
                    first, aria + delta);
                if (frame.top === top) wheeled = true;
                if (delta) {
                    expect(frame.dy).toBe(blocked + verticalStep);
                    expectReachableHoldingChart(frame);
                } else {
                    expect(frame.top, JSON.stringify(frame)).toBe(wheeled || grown ? top : start.top);
                }
            }
        });
    }
}

for (const [cancel, delta] of [['lostpointercapture', 0], ['pointercancel', 24], ['blur', 24], ['visibilitychange', 0]]) {
    test(`cancels a Holdings divider at the resized proportion (${cancel})`, async ({page}) => {
        const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd');
        const bar = page.locator('#investment_section_resizer');
        const card = page.locator('.investment-report-card');
        const height = async () => (await card.boundingBox()).height;
        const [start] = await settledHoldings(page, 'TSLA');
        await wheelHoldings(page, scroll, start.top, -120);
        const initial = await height();
        await bar.evaluate(el => el.addEventListener('pointerdown', event => {
            window.heldDividerPointer = event.pointerId;
        }, {once: true}));
        await bar.hover();
        const box = await bar.boundingBox();
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        let resized;
        await page.mouse.down();
        try {
            await expect(bar).toHaveClass(/is-resizing/);
            await page.setViewportSize({width: 836, height: 1_300});
            await settledHoldings(page, 'TSLA');
            resized = await height();
            expect(resized).toBeGreaterThan(initial);
            await page.mouse.move(x + 10, y + delta);
            expect(await height()).toBe(resized + delta);
            await bar.evaluate((el, cancel) => {
                const pointerId = window.heldDividerPointer;
                if (cancel === 'lostpointercapture') el.releasePointerCapture(pointerId);
                if (cancel === 'pointercancel') el.dispatchEvent(new PointerEvent(cancel, {pointerId, bubbles: true}));
                if (cancel === 'blur') window.dispatchEvent(new Event(cancel));
                if (cancel === 'visibilitychange') {
                    Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'hidden'});
                    try {
                        document.dispatchEvent(new Event(cancel));
                    } finally {
                        delete document.visibilityState;
                    }
                }
            }, cancel);
            if (cancel === 'lostpointercapture') await page.mouse.move(x + 20, y);
            await expect(bar).not.toHaveClass(/is-resizing/);
        } finally {
            await page.mouse.up();
        }
        const final = await settledHoldings(page, 'TSLA');
        expect(await height()).toBe(resized);
        await expect(bar).toHaveAttribute('aria-valuenow', String(resized));
        for (const frame of final) expect(frame.top).toBe(start.top - 120);
        await bar.hover();
        const next = await bar.boundingBox();
        await page.mouse.down();
        try {
            await page.mouse.move(x, next.y + next.height / 2 + 1);
        } finally {
            await page.mouse.up();
        }
        await settledHoldings(page, 'TSLA');
        expect(await height()).toBe(resized + 1);
    });
}

for (const offset of [-4, 0, 4]) {
    test(`keeps a plain Holdings divider at its grab point (${offset}px)`, async ({page}) => {
        const scroll = await openScrollableHoldings(page, 'view=holdings');
        const bar = page.locator('#investment_section_resizer');
        const card = page.locator('.investment-report-card');
        const height = async () => (await card.boundingBox()).height;
        await settledHoldings(page);
        await expect(scroll.locator('tr[data-investment-holding-detail]')).toHaveCount(0);
        await wheelHoldings(page, scroll, 0, 80);
        const initial = await height();
        const box = await bar.boundingBox();
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2 + offset;
        await page.mouse.click(x, y);
        expect(await height()).toBe(initial);
        let resized;
        await page.mouse.down();
        try {
            await expect(bar).toHaveClass(/is-resizing/);
            expect(await height()).toBe(initial);
            await page.setViewportSize({width: 836, height: 1_300});
            await settledHoldings(page);
            resized = await height();
            expect(resized).toBeGreaterThan(initial);
            await page.mouse.move(x + 40, y);
            expect(await height()).toBe(resized);
            await page.mouse.move(x + 40, y + 1);
            expect(await height()).toBe(resized + 1);
        } finally {
            await page.mouse.up();
        }
        for (const frame of await settledHoldings(page)) expect(frame.top).toBe(80);
        expect(await height()).toBe(resized + 1);
        await bar.press('ArrowDown');
        expect(await height()).toBe(resized + 17);
        await bar.press('Shift+ArrowUp');
        expect(await height()).toBe(resized - 31);
        for (const [key, attr] of [['Home', 'aria-valuemin'], ['End', 'aria-valuemax']]) {
            await bar.press(key);
            await expect(bar).toHaveAttribute('aria-valuenow', await bar.getAttribute(attr));
        }
    });
}

test('respects a later Holdings wheel during a moving divider gesture', async ({page}) => {
    const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd', {height: 1_800});
    const bar = page.locator('#investment_section_resizer');
    await settledHoldings(page, 'TSLA');
    await bar.hover();
    const box = await bar.boundingBox();
    const x = box.x + box.width / 2;
    let target;
    await page.mouse.down();
    try {
        await expect(bar).toHaveClass(/is-resizing/);
        await page.mouse.move(x, 1, {steps: 4});
        await expect(bar).toHaveAttribute('aria-valuenow', await bar.getAttribute('aria-valuemin'));
        const [atMinimum] = await settledHoldings(page, 'TSLA');
        target = atMinimum.top - 120;
        await wheelHoldings(page, scroll, atMinimum.top, -120);
        const min = await bar.boundingBox();
        await page.mouse.move(x, min.y + min.height / 2 + 30);
        await expect(bar).not.toHaveAttribute('aria-valuenow', await bar.getAttribute('aria-valuemin'));
        for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(target);
    } finally {
        await page.mouse.up();
    }
    for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(target);
});

for (const input of ['pointer', 'keyboard']) {
    test(`follows a new Holdings divider command after a completed wheel round trip by ${input}`, async ({page}) => {
        const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd', {height: 1_800});
        const [start] = await settledHoldings(page, 'TSLA');
        await wheelHoldings(page, scroll, start.top, -120);
        await wheelHoldings(page, scroll, start.top - 120, 120);
        const bar = page.locator('#investment_section_resizer');
        const checkChart = async () => {
            const chart = scroll.locator('.investment-stock-details-price-chart-canvas');
            const {height, gap} = await chart.evaluate(canvas => {
                const el = canvas.closest('.investment-holdings-table-scroll');
                const header = el.parentElement.querySelector(':scope > [data-table-header]');
                const bounds = canvas.getBoundingClientRect();
                return {
                    height: bounds.height,
                    gap: Math.min(bounds.top - header.getBoundingClientRect().bottom,
                        el.getBoundingClientRect().top + el.clientTop + el.clientHeight - bounds.bottom),
                };
            });
            expect(height).toBeGreaterThan(0);
            expect(gap).toBeGreaterThanOrEqual(-1);
        };
        for (const end of ['max', 'min']) {
            try {
                if (input === 'keyboard') {
                    await bar.press(end === 'max' ? 'End' : 'Home');
                } else {
                    await bar.hover();
                    const box = await bar.boundingBox();
                    await page.mouse.down();
                    await expect(bar).toHaveClass(/is-resizing/);
                    await page.mouse.move(box.x + box.width / 2, end === 'max' ? 1_798 : 1, {steps: 5});
                }
                await expect(bar).toHaveAttribute('aria-valuenow', await bar.getAttribute('aria-value' + end));
                const [frame] = await settledHoldings(page, 'TSLA');
                if (end === 'max') expect(frame.max).toBe(0);
                else expect(frame.max).toBeGreaterThan(0);
                await checkChart();
            } finally {
                if (input === 'pointer') await page.mouse.up();
            }
            await settledHoldings(page, 'TSLA');
            await checkChart();
        }
        for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.below).toBeGreaterThanOrEqual(0);
    });
}

for (const resize of ['viewport', 'divider']) {
    test(`restores the selected Holdings row after a ${resize} scroll clamp`, async ({page}) => {
        const divider = resize === 'divider';
        await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd', {
            height: divider ? 1_800 : 1_230,
        });
        const [start] = await settledHoldings(page, 'TSLA');
        expect(start.top).toBeGreaterThan(0);
        if (divider) {
            const bar = page.locator('#investment_section_resizer');
            await bar.hover();
            const box = await bar.boundingBox();
            await page.mouse.down();
            try {
                await expect(bar).toHaveClass(/is-resizing/);
                await page.mouse.move(box.x + box.width / 2, 1_798);
            } finally {
                await page.mouse.up();
            }
        } else {
            await page.setViewportSize({width: 836, height: 2_800});
        }
        for (const frame of await settledHoldings(page, 'TSLA')) {
            expect(frame.max).toBe(0);
            expect(frame.top).toBe(0);
        }
        const height = divider ? 800 : 1_230;
        const stop = await watchSelectedHolding(page, height);
        await page.setViewportSize({width: 836, height});
        const final = await settledHoldings(page, 'TSLA');
        const during = await stop();
        for (const frame of final) {
            expect(frame.top).toBeGreaterThan(0);
            if (!divider) expect(frame.top).toBe(start.top);
            expect(Math.min(frame.gap, frame.below)).toBeGreaterThanOrEqual(-1);
        }
        for (const frame of during) {
            expect(frame.top, JSON.stringify(frame)).toBeGreaterThan(0);
            expect(Math.min(frame.gap, frame.below), JSON.stringify(frame)).toBeGreaterThanOrEqual(-1);
        }
    });
}

test('restores the selected Holdings row at a fixed chart height unless the user scrolled', async ({page}) => {
    const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd', {
        tickers: ['SIM1', 'SIM2', 'SIM3', ...scrollTickers],
    });
    const detail = scroll.locator('tr[data-investment-holding-detail="TSLA"]');
    const [start] = await settledHoldings(page, 'TSLA');
    expect(start.top).toBeGreaterThan(0);
    for (const userScrolled of [false, true]) {
        if (userScrolled) {
            const [current] = await settledHoldings(page, 'TSLA');
            await wheelHoldings(page, scroll, current.top, -120);
        }
        await page.setViewportSize({width: 836, height: 3_000});
        const [wide] = await settledHoldings(page, 'TSLA');
        expect(wide.max).toBe(0);
        const height = (await detail.boundingBox()).height;
        await page.setViewportSize({width: 836, height: 1_650});
        for (const frame of await settledHoldings(page, 'TSLA')) {
            expect(frame.max).toBeGreaterThan(0);
            if (userScrolled) {
                expect(frame.top).toBe(0);
            } else {
                expect(frame.top).toBeGreaterThan(120);
                expect(Math.min(frame.gap, frame.below)).toBeGreaterThanOrEqual(-1);
            }
        }
        expect((await detail.boundingBox()).height).toBe(height);
    }
});

for (const query of ['view=stock-details&ticker=TSLA', 'ticker=TSLA']) {
    test(`positions a deep Holdings row before releasing input for ${query}`, async ({page}) => {
        await page.addInitScript(() => {
            window.holdingsPosition = () => {
                const scroll = document.querySelector('#investment_holdings_panel .investment-holdings-table-scroll');
                const header = scroll.parentElement.querySelector(':scope > [data-table-header]');
                const row = scroll.querySelector('tr[data-investment-holdings-ticker="TSLA"]').getBoundingClientRect();
                return {
                    top: scroll.scrollTop,
                    above: row.top - header.getBoundingClientRect().bottom,
                    below: scroll.getBoundingClientRect().bottom - row.bottom,
                };
            };
            const observer = new MutationObserver(() => {
                if (document.getElementById('investment_startup_state')?.hidden && !window.holdingsCompletion) {
                    const indicator = document.getElementById('workspace_modal_overlay_icon');
                    window.holdingsCompletion = {
                        progress: indicator.dataset.loadingProgress,
                        blocked: document.querySelector('main.page').inert,
                    };
                }
                if (!document.getElementById('investment_startup')?.hidden
                    || !document.querySelector('main.page:not([inert])')) return;
                observer.disconnect();
                window.positionAtDismissal = window.holdingsPosition();
            });
            observer.observe(document, {subtree: true, attributes: true, attributeFilter: ['hidden', 'inert']});
        });
        const scroll = await openScrollableHoldings(page, query);
        expect(await page.evaluate(() => window.holdingsCompletion)).toEqual({progress: '100', blocked: true});
        expect(new URL(page.url()).searchParams.get('view')).toBe('holdings');
        await expect(scroll.locator('[data-investment-holding-detail="TSLA"]')).toBeVisible();
        await settledHoldings(page);
        const positions = await page.evaluate(() => [window.positionAtDismissal, window.holdingsPosition()]);
        for (const position of positions) {
            expect(position.top).toBeGreaterThan(0);
            expect(Math.min(position.above, position.below)).toBeGreaterThanOrEqual(-1);
        }
    });
}

for (const motion of ['reduce', 'no-preference']) {
    test(`fully reveals a clicked Holdings row clipped at either edge with ${motion} motion`, async ({page}) => {
        await page.setViewportSize({width: 856, height: 1_105});
        await page.emulateMedia({reducedMotion: motion});
        await mockStockDetails(page, Array.from({length: 36}, (_, index) => `POS${index + 1}`));
        await page.goto('/trade/investment?view=holdings');
        await setSidebarExpanded(page, false);
        await page.evaluate(() => document.fonts.ready);

        const scroll = page.locator('#investment_holdings_panel .investment-holdings-table-scroll');
        const rows = scroll.locator('tr[data-investment-holdings-ticker]');
        await expect(rows).toHaveCount(38);
        await expect(page.locator('#workspace_modal_overlay')).toBeHidden();
        const edges = motion === 'reduce' ? ['bottom', 'top', 'bottom'] : ['top', 'bottom', 'top'];
        for (const [index, edge] of edges.entries()) {
            const row = rows.nth(18 + index);
            const ticker = await row.getAttribute('data-investment-holdings-ticker');
            const hit = await row.evaluate((element, edge) => {
                const viewport = element.closest('[data-table-scroll]');
                const bounds = viewport.getBoundingClientRect();
                const top = viewport.parentElement.querySelector(':scope > [data-table-header]').getBoundingClientRect().bottom;
                const bottom = bounds.top + viewport.clientTop + viewport.clientHeight;
                const start = element.getBoundingClientRect();
                const targetTop = (edge === 'top' ? top : bottom) - start.height / 2;
                viewport.scrollBy({top: start.top - targetTop, behavior: 'instant'});
                const clipped = element.getBoundingClientRect();
                const x = bounds.left + viewport.clientWidth / 2;
                const y = (Math.max(top, clipped.top) + Math.min(bottom, clipped.bottom)) / 2;
                element.addEventListener('click', () => {
                    const panel = element.closest('#investment_holdings_panel');
                    const selector = `tr[data-investment-holdings-ticker="${element.dataset.investmentHoldingsTicker}"]`;
                    window.holdingsRowClearances = new Promise((resolve) => {
                        const gaps = [];
                        const started = performance.now();
                        const sample = (now) => {
                            const scroll = panel.querySelector('[data-table-scroll]');
                            const row = scroll.querySelector(selector).getBoundingClientRect();
                            const top = scroll.parentElement.querySelector(':scope > [data-table-header]').getBoundingClientRect().bottom;
                            const bottom = scroll.getBoundingClientRect().top + scroll.clientTop + scroll.clientHeight;
                            gaps.push(Math.min(row.top - top, bottom - row.bottom));
                            if (now - started < 650) requestAnimationFrame(sample);
                            else resolve(gaps);
                        };
                        requestAnimationFrame(sample);
                    });
                }, {once: true});
                return {
                    x, y,
                    clippedBy: edge === 'top' ? top - clipped.top : clipped.bottom - bottom,
                    hitsRow: element.contains(document.elementFromPoint(x, y)),
                };
            }, edge);
            expect(hit.clippedBy).toBeGreaterThan(1);
            expect(hit.hitsRow).toBe(true);
            // Clicking the visible strip avoids the automatic scrolling of locator.click().
            await page.mouse.click(hit.x, hit.y);
            const detail = scroll.locator('tr[data-investment-holding-detail]');
            await expect(detail).toHaveAttribute('data-investment-holding-detail', ticker);
            await expect(detail.locator('.investment-holding-detail-reveal')).toHaveCSS('overflow-y', 'visible');
            const gaps = await page.evaluate(() => window.holdingsRowClearances);
            expect(gaps.length).toBeGreaterThan(1);
            expect(Math.min(...gaps), `${ticker} must fit from the first opening frame through settlement at the ${edge} edge`)
                .toBeGreaterThanOrEqual(-1);
        }
    });
}

test('shows a translucent frosted tooltip over the Holdings chart in Dark mode', async ({page}) => {
    await page.setViewportSize({width: 806, height: 1_180});
    await page.emulateMedia({colorScheme: 'dark', reducedMotion: 'reduce'});
    await mockStockDetails(page);
    await page.goto('/trade/investment?view=holdings&ticker=DRAM&range=ytd');
    await setSidebarExpanded(page, false);
    const canvas = page.locator('#stock_panel .investment-stock-details-price-chart-canvas');
    await expect(canvas).toBeVisible();
    const size = await canvas.boundingBox();
    expect(size).not.toBeNull();
    await canvas.hover({position: {x: size.width / 2, y: size.height / 2}});
    const tooltip = page.locator('[data-investment-stock-details-tooltip="1"].is-visible');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.12)');
    await expect(tooltip).toHaveCSS('background-image', 'none');
    await expect(tooltip).toHaveCSS('backdrop-filter', 'saturate(1.6) blur(12px)');
    // The tooltip must blur the chart itself, including its high-frequency detail.
    const bounds = await tooltip.boundingBox();
    await canvas.evaluate((chart, {bounds, glassPattern}) => {
        const {x} = chart.getBoundingClientRect();
        chart.style.backgroundImage = glassPattern;
        chart.style.backgroundSize = `${bounds.width}px 100%`;
        chart.style.backgroundPosition = `${bounds.x - x}px 0`;
    }, {bounds, glassPattern});
    await expectFrostedBackdrop(tooltip, '[data-investment-stock-details-tooltip="1"]');
});


test('keeps the entire inline Holdings chart visible while dragging the divider in both directions', async ({page}) => {
    const height = 1_230;
    await page.setViewportSize({width: 836, height});
    await page.emulateMedia({reducedMotion: 'reduce'});
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await mockStockDetails(page, ['BOXX', 'EUV', 'GOOGL', 'META', 'MSFT', 'NVDA', 'QQQI', 'SGOV', 'SPY', 'TSLA']);
    await page.goto('/trade/investment?view=holdings&ticker=EUV&range=1y');
    await setSidebarExpanded(page, false);

    const scroll = page.locator('#investment_holdings_panel .investment-holdings-table-scroll');
    const detail = scroll.locator('tr[data-investment-holding-detail="EUV"]');
    const canvas = detail.locator('.investment-stock-details-price-chart-canvas');
    const resizer = page.locator('#investment_section_resizer');
    await expect(canvas).toBeVisible();
    await expect.poll(() => canvas.evaluate((element) => Boolean(window.Chart?.getChart(element)))).toBe(true);
    await page.evaluate(() => document.fonts.ready);
    const original = await scroll.evaluate((element) => {
        const selected = element.querySelector('tr[data-investment-holdings-ticker="EUV"]');
        const content = element.querySelector('.investment-holding-detail-content');
        return {rowIndex: selected.sectionRowIndex, unscrolledTop: content.getBoundingClientRect().top + element.scrollTop};
    });
    expect(original.rowIndex).toBeGreaterThanOrEqual(2);

    await resizer.hover();
    const handle = await resizer.boundingBox();
    const x = handle.x + handle.width / 2;
    const startY = handle.y + handle.height / 2;
    const moveAndMeasure = async (y) => {
        await page.mouse.move(x, y);
        const frames = await scroll.evaluate(async (element) => {
            const readLayout = () => {
                const viewportTop = element.parentElement.querySelector(':scope > [data-table-header]').getBoundingClientRect().bottom;
                const viewportBottom = element.getBoundingClientRect().top + element.clientTop + element.clientHeight;
                const content = element.querySelector('.investment-holding-detail-content');
                const bounds = [
                    content,
                    content.querySelector('.investment-stock-details-price-chart-canvas'),
                    content.querySelector('[data-investment-stock-chips-canvas]'),
                ].map((node) => node.getBoundingClientRect());
                return {
                    viewport: [viewportTop, viewportBottom],
                    bounds: bounds.map((rect) => [rect.top, rect.bottom]),
                    clipped: bounds.some((rect) => rect.top < viewportTop - 1 || rect.bottom > viewportBottom + 1),
                    contentTop: bounds[0].top,
                    precedingSpace: bounds[0].top - viewportTop,
                    gridHeight: content.querySelector('.investment-stock-details-overview').getBoundingClientRect().height,
                    chartHeight: bounds[1].height,
                };
            };
            // Inspect animation-frame geometry after the divider applies its layout.
            const frames = [];
            for (let index = 0; index < 2; index += 1) {
                await new Promise((resolve) => requestAnimationFrame(resolve));
                frames.push(readLayout());
            }
            return frames;
        });
        expect(frames.some((layout) => layout.clipped), `full chart at divider pointer Y=${y}: ${JSON.stringify({frames, errors})}`)
            .toBe(false);
        const layout = frames.at(-1);
        return layout;
    };
    await page.mouse.move(x, startY);
    await page.mouse.down();
    try {
        await expect(resizer).toHaveClass(/is-resizing/);
        const wide = await moveAndMeasure(height - 2);
        await expect.poll(() => resizer.evaluate((element) => (
            Number(element.getAttribute('aria-valuemax')) - Number(element.getAttribute('aria-valuenow'))
        ))).toBe(0);
        const minimum = await resizer.getAttribute('aria-valuemin');
        const maximum = await resizer.getAttribute('aria-valuemax');
        const wideHandle = await resizer.boundingBox();
        const maxY = wideHandle.y + wideHandle.height / 2;
        const minY = maxY - (Number(maximum) - Number(minimum));
        const intermediateY = [0.25, 0.5, 0.75].map((fraction) => minY + (maxY - minY) * fraction);
        const upper = await moveAndMeasure(intermediateY.at(-1));
        expect(upper.gridHeight).toBeCloseTo(wide.gridHeight, 0);
        expect(wide.precedingSpace).toBeGreaterThan(upper.precedingSpace + 4);
        for (const y of intermediateY.slice(0, -1).reverse()) await moveAndMeasure(y);
        const compact = await moveAndMeasure(1);
        expect(compact.gridHeight).toBeCloseTo(220, 0);
        expect(wide.gridHeight).toBeCloseTo(440, 0);
        expect(wide.precedingSpace).toBeGreaterThan(compact.precedingSpace + 4);
        expect(compact.chartHeight).toBeGreaterThanOrEqual(180);
        expect(wide.chartHeight).toBeGreaterThan(compact.chartHeight + 16);
        expect(compact.contentTop).toBeLessThan(original.unscrolledTop - 4);
        for (const y of intermediateY) await moveAndMeasure(y);
        const reopened = await moveAndMeasure(height - 2);
        expect(reopened.chartHeight).toBeCloseTo(wide.chartHeight, 0);
    } finally {
        await page.mouse.up();
    }
});

for (const [width, height] of [[836, 1_230], [1_280, 960]]) {
    for (const reducedMotion of ['no-preference', 'reduce']) {
        for (const phase of ['before', 'held', 'after', 'wheel', 'round trip']) {
            test(`recovers the Holdings owner after a font swap (${phase}, ${width}, ${reducedMotion})`, async ({page}) => {
                const bar = page.locator('#investment_section_resizer');
                const scroll = page.locator(holdingsScroll);
                const top = () => scroll.evaluate(el => el.scrollTop);
                const press = async () => {
                    await bar.hover();
                    await page.mouse.down();
                    await expect(bar).toHaveClass(/is-resizing/);
                };
                const release = async () => {
                    await page.mouse.up();
                    await expect(bar).not.toHaveClass(/is-resizing/);
                };
                let start;
                const userScrolled = phase === 'wheel' || phase === 'round trip';
                await withDelayedHoldingsFonts(page, async () => {
                    await page.setViewportSize({width, height});
                    await page.emulateMedia({reducedMotion});
                    await mockStockDetails(page, scrollTickers);
                    await page.goto('/trade/investment?view=holdings&ticker=TSLA&range=ytd', {waitUntil: 'commit'});
                    await expectHoldingsReady(page);
                    await expect(page.locator('#workspace_modal_overlay')).toBeHidden();
                    await page.waitForFunction(() => !document.querySelector('main.page').inert
                        && !document.getElementById('investment_view_surface').style.height
                        && Array.from(document.fonts).filter(face =>
                            face.family.includes('Univers Next for HSBC') && face.status === 'loading').length === 3);
                    await expect(scroll.locator('tr[data-investment-holding-detail="TSLA"]')).toBeVisible();
                    // Wait for the opening disclosure, without resolving the three font requests.
                    await page.waitForFunction(() => !Array.from(document.querySelectorAll(
                        '.investment-holding-detail-reveal')).some(el => el.getAnimations().length));
                    if (phase === 'round trip') await bar.press('Home');
                    start = await top();
                    expect(start).toBeGreaterThan(120);
                    if (phase === 'wheel') await wheelHoldings(page, scroll, start, -1);
                    if (phase !== 'before') await press();
                    if (phase === 'round trip') {
                        await wheelHoldings(page, scroll, start, -1);
                        await wheelHoldings(page, scroll, start - 1, 1);
                    }
                    if (phase === 'after') await release();
                });
                const expected = phase === 'wheel' ? start - 1 : start;
                for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(expected);
                if (phase === 'before') await press();
                if (phase !== 'after') await release();
                for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(expected);
                // Home lowers the latent split ratio. Grow far enough to exhaust that range too.
                await page.setViewportSize({width, height: phase === 'round trip' ? 3_200 : 2_800});
                await expect.poll(() => scroll.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
                for (const frame of await settledHoldings(page, 'TSLA')) {
                    expect(frame.max).toBe(0);
                    expect(frame.top).toBe(0);
                }
                await page.setViewportSize({width, height});
                await expect.poll(() => scroll.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThanOrEqual(start);
                for (const frame of await settledHoldings(page, 'TSLA')) {
                    expect(frame.max).toBeGreaterThanOrEqual(start);
                    expect(frame.top).toBe(userScrolled ? 0 : start);
                    if (!userScrolled) expect(Math.min(frame.gap, frame.below)).toBeGreaterThanOrEqual(-1);
                }
            });
        }
    }
}

for (const width of [390, 767, 768, 836]) {
    for (const reducedMotion of ['reduce', 'no-preference']) {
        test(`positions a stacked Holdings deep link across the breakpoint (${width}, ${reducedMotion})`, async ({page}) => {
            const height = 1_230;
            await page.setViewportSize({width, height});
            await page.emulateMedia({reducedMotion});
            await mockStockDetails(page, scrollTickers);
            await page.goto('/trade/investment?view=holdings&ticker=TSLA&range=ytd&summary=expanded');
            await expectHoldingsReady(page);
            const scroll = page.locator(holdingsScroll);
            const toggle = page.locator('[data-investment-holdings-overview-toggle]');
            await expect(toggle).toHaveAttribute('aria-expanded', 'true');
            const check = async () => {
                const frames = await settledHoldings(page, 'TSLA');
                for (const frame of frames) {
                    expect(Math.min(frame.gap, frame.below), JSON.stringify(frame)).toBeGreaterThanOrEqual(-1);
                }
                const chart = await scroll.evaluate(el => {
                    const canvas = el.querySelector('.investment-stock-details-price-chart-canvas').getBoundingClientRect();
                    const header = el.parentElement.querySelector(':scope > [data-table-header]').getBoundingClientRect();
                    const bottom = el.getBoundingClientRect().top + el.clientTop + el.clientHeight;
                    return {height: canvas.height, gap: Math.min(canvas.top - header.bottom, bottom - canvas.bottom)};
                });
                expect(chart.height).toBeGreaterThan(0);
                expect(chart.gap).toBeGreaterThanOrEqual(-1);
                return frames.at(-1).top;
            };
            const first = await check();
            if (width === 390) {
                const box = await scroll.boundingBox();
                await page.mouse.move(box.x + 24, box.y + box.height - 23);
                await page.mouse.wheel(54, 0);
                await expect.poll(() => scroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
                const left = await scroll.evaluate(el => el.scrollLeft);
                expect(await check()).toBe(first);
                expect(await scroll.evaluate(el => el.scrollLeft)).toBe(left);
                await page.mouse.wheel(-left, 0);
                await expect.poll(() => scroll.evaluate(el => el.scrollLeft)).toBe(0);
            }
            for (const expanded of [false, true]) {
                const stop = reducedMotion === 'reduce' ? await watchSelectedHolding(page, height, expanded) : null;
                await togglePortfolioOverview(page, expanded);
                if (stop) {
                    for (const frame of await stop()) {
                        expect(Math.min(frame.gap, frame.below), JSON.stringify(frame)).toBeGreaterThanOrEqual(-1);
                    }
                }
                await check();
            }
            await page.setViewportSize({width: width < 768 ? 768 : 767, height});
            await check();
            await page.setViewportSize({width, height});
            const top = await check();
            await wheelHoldings(page, scroll, top, -120);
            for (const expanded of [false, true]) {
                for (const frame of await togglePortfolioOverview(page, expanded)) expect(frame.top).toBe(top - 120);
            }
        });
    }
}

// Holdings v8.0.0. Framed runs and endpoint runs are separate test cases.
// Collect only fixture geometry, local paths and event metadata.
const holdingsDiagnosticsV8 = new WeakMap();

test.describe('Holdings v8.0.0', () => {
    test.beforeEach(async ({page}) => {
        const pending = new Set();
        const diagnostics = {pending, errors: [], warnings: [], failed: [], origins: new Set(), endpoints: []};
        holdingsDiagnosticsV8.set(page, diagnostics);
        page.on('pageerror', error => diagnostics.errors.push(error.message));
        page.on('console', entry => {
            if (entry.type() === 'warning') diagnostics.warnings.push(entry.text());
        });
        page.on('request', req => {
            pending.add(req);
            const url = new URL(req.url());
            if (/^https?:$/.test(url.protocol)) diagnostics.origins.add(url.origin);
        });
        page.on('requestfinished', req => pending.delete(req));
        page.on('requestfailed', req => {
            pending.delete(req);
            diagnostics.failed.push(new URL(req.url()).pathname);
        });
    });
    test.afterEach(async ({page}, info) => {
        const record = holdingsDiagnosticsV8.get(page);
        if (!record) return;
        if (record.recording && !page.isClosed()) await finishV8Frames(page);
        const extraOrigins = [...record.origins].filter(origin => origin !== new URL(page.url()).origin);
        const pending = [...record.pending].map(req => new URL(req.url()).pathname);
        await info.attach('holdings-endpoints.json', {
            body: JSON.stringify({...record, pending, origins: [...record.origins]}), contentType: 'application/json',
        });
        expect(record.errors).toEqual([]);
        expect(extraOrigins).toEqual([]);
        const failed = record.failed.filter(path => !(info.title.startsWith('detects ')
            && /^\/static\/assets\/fonts\/UniversNextforHSBC-(Regular|Medium|Bold)\.ttf$/.test(path)));
        expect(failed).toEqual([]);
        expect(pending).toEqual([]);
    });

    // Code version: v10.0.1
    // Keep this oracle independent of Playwright so synthetic frame sequences can exercise it.
    function assertHoldingsFramesV9(samples, ticker) {
        const groups = [];
        for (const sample of samples) {
            if (sample.phase) groups.push({input: sample, frames: [], checks: []});
            if (sample.event === 'frame') groups.at(-1).frames.push(sample);
            if (sample.event === 'check') groups.at(-1).checks.push(sample);
        }
        const require = (ok, field, sample) => {
            if (!ok) throw new Error('Holdings ' + field + ': ' + JSON.stringify(sample));
        };
        const checkInline = (f, mounting = false) => {
            const [left, right] = f.inline;
            require(left >= 0 && right <= f.width && right > left, 'inline viewport', f);
            if (!mounting || (f.price && f.chips)) {
                require(f.distinctPlots && f.price && f.chips, 'two distinct plots', f);
            }
            // Wide Holdings rows may scroll horizontally. The sticky disclosure and
            // each of its plots must still fit their own client area on every frame.
            const inside = (name, parent = {left, right}) => {
                const b = f[name];
                require(b?.width > 0 && b.right > b.left
                    && Math.min(b.left - Math.max(left, parent.left, b.clipLeft),
                        Math.min(right, parent.right, b.clipRight) - b.right) > -1, name + ' horizontal bounds', f);
            };
            inside('content');
            if (!mounting || f.actions) inside('actions', f.content);
            if (!mounting || f.overview || f.price || f.chips) inside('overview', f.content);
            for (const key of ['price', 'chips']) {
                if (mounting && !f[key]) continue;
                inside(key + 'Host', f.overview);
                inside(key, f[key + 'Host']);
            }
            if (f.price && f.chips) require(f.chips.left - f.price.right > -1, 'overlapping plots', f);
        };
        require(groups.some(g => g.checks.length), 'missing checkpoints', ticker);
        let previous;
        let opening = false;
        let held = false;
        let quiet;
        for (const {input, frames, checks} of groups) {
            const phase = input.phase;
            if (phase === 'open') {
                require(!checks.length, 'checkpoint before disclosure finish', checks);
                // The chips canvas can precede the asynchronous price canvas.
                // A running disclosure needs a sample, unlike a synchronous toggle.
                if (input.animated) require(frames.some(f => f.content), 'missing opening samples', input);
                for (const f of frames) {
                    if (f.content || f.actions || f.overview || f.price || f.chips) checkInline(f, true);
                }
                opening = true;
                previous = undefined;
                continue;
            }
            if (phase === 'disclosure finish') opening = false;
            if (phase === 'press') held = true;
            if (['release', 'cancel'].includes(phase)) held = false;
            // A continuous pointer path can deliver several moves in one render cycle.
            // Explicitly checked moves and every other required phase need their own samples.
            if (!checks.length && !frames.length && phase === 'drag' && input.coalescible) continue;
            require(frames.length >= (checks.length ? 2 : 1), 'missing frames for ' + phase, input);
            const last = frames.at(-1);
            require(last.aria && Number(last.aria[1]) === Math.round(last.actual), phase + ' final ARIA', last);
            for (const check of checks) {
                require((check.for === phase || check.for === 'current') && check.count >= 2, 'checkpoint ' + check.label, {input, check});
                for (const key of ['width', 'height', 'y', 'outer', 'x']) {
                    if (check[key] !== undefined) require(last[key] === check[key], key, {last, check});
                }
                if (check.actual !== undefined) {
                    require(Math.abs(last.actual - check.actual) < 0.5
                        && Number(last.aria[1]) === Math.round(check.actual), 'target height', {last, check});
                }
                if (check.quiet) {
                    require(phase === 'disclosure finish' && check.t - input.t >= 1_110
                        && frames.length >= 4 && last.t - frames[0].t >= 1_000, 'quiet interval', check);
                    quiet = last;
                }
            }
            if (phase === 'press' && quiet) {
                require(input.t - quiet.t >= 0, 'premature press', input);
                quiet = undefined;
            }
            // A wheel can be delivered before its compositor scroll. A resize or font
            // swap may update metrics in different callbacks. Only one old-to-new
            // transition per value is allowed. A reversion or third value fails.
            const changing = ['wheel', 'resize', 'font release'].includes(phase);
            const advanced = new Set();
            const stable = (key, value, target, old, tolerance = 0) => {
                if (Math.abs(value - target) <= tolerance) advanced.add(key);
                else require(changing && !advanced.has(key) && Math.abs(value - old) <= tolerance,
                    phase + ' ' + key, {value, target, old, t: input.t});
            };
            for (const f of frames) {
                const [min, now, max] = f.aria.map(Number);
                require(f.held === held && f.aria.every(v => v !== null && v !== '' && Number.isInteger(Number(v)))
                    && min > 0 && min <= now && now <= max && f.actual > 0, 'ARIA range or capture', f);
                require(f.width === last.width && f.height === last.height, 'viewport', f);
                for (const key of ['actual', 'outer', 'y', 'x']) stable(key, f[key], last[key], previous?.[key]);
                for (let i = 0; i < 3; i++) stable('aria' + i, +f.aria[i], +last.aria[i], Number(previous?.aria[i]));
                // CSS and ARIA may cross their resize boundaries in either order.
                // The per-value transition checks above constrain both to old or new.
                require(now === Math.round(f.actual) || (phase === 'resize' && previous), 'ARIA height', f);
                require(f.y >= 0 && f.y <= f.max + 1 && f.outer >= 0 && f.outer <= f.outerMax + 1,
                    'scroll bounds', f);
                require(f.owner === ticker && f.rowOwner === ticker && f.count === 1, 'selected row', f);
                checkInline(f);
                const boxes = ['row', 'actions', 'price', 'chips'];
                for (const key of boxes) {
                    const box = f[key];
                    require(box?.width > 0 && box.bottom > box.top, key + ' bounds', f);
                    // Compare all four clearances independently. A minimum alone can hide
                    // a clipped action or a jump in the other plot. Manual scroll positions
                    // can legitimately leave the row or a plot outside the visible area.
                    for (const [edge, side, sign] of [[0, 'top', 1], [1, 'bottom', -1]]) {
                        const gap = s => sign * (s[key][side] - s.screen[edge]);
                        stable(key + side, gap(f), gap(last), previous && gap(previous), 1);
                    }
                }
                require(Math.min(f.actions.top - f.row.bottom, f.price.top - f.actions.bottom,
                    f.chips.top - f.actions.bottom) >= -1, 'row and plot order', f);
                if (checks.some(check => check.plots) && (!changing || (f.y === last.y && f.outer === last.outer))) {
                    for (const b of [f.price, f.chips]) require(Math.min(b.top - f.screen[0],
                        f.screen[1] - b.bottom) >= -1, 'visible chart', f);
                }
                if (checks.some(check => check.quiet)) {
                    require(Math.min(f.row.top - f.screen[0], f.screen[1] - f.row.bottom,
                        f.actions.top - f.screen[0], f.screen[1] - f.actions.bottom) >= -1,
                    'visible disclosure', f);
                }
            }
            if (previous && (['press', 'release', 'font ready'].includes(phase) || (phase === 'font release' && held))) {
                for (const key of ['actual', 'x', 'y', 'outer']) {
                    require(previous[key] === last[key], phase + ' changed ' + key, {previous, last});
                }
            }
            previous = last;
        }
        require(!held && !opening && !quiet, 'unfinished input', {held, opening, quiet: !!quiet});
    }

    // A checkpoint labels the existing segment. It never starts one after an input,
    // which would omit an early transient. Endpoint runs install no frame observer.
    async function checkpointV9(page, phase, expected = {}) {
        if (!holdingsDiagnosticsV8.get(page)?.recording) return;
        await page.evaluate(({phase, expected}) => window.holdingsFramesV9.check(phase, expected), {phase, expected});
    }

    async function renderWithoutReadingV9(page) {
        await page.evaluate(async () => {
            for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
        });
    }

    async function trackedWheelV9(page, scroll, start, dy) {
        // Wheel targeting can also send a pointer move in the same rendering cycle.
        const recording = holdingsDiagnosticsV8.get(page)?.recording;
        if (recording) await page.evaluate(() => { window.holdingsFramesV9.coalescible = true; });
        await wheelHoldings(page, scroll, start, dy);
        if (recording) await page.evaluate(() => { window.holdingsFramesV9.coalescible = false; });
        await checkpointV9(page, 'wheel', {y: start + dy});
    }

    async function startV8Frames(page, ticker = 'TSLA', waitForClick = false) {
        // Click runs start before the disclosure exists and record partial mounts.
        if (!waitForClick) await expectHoldingPlotsV10(page, ticker);
        await page.evaluate(waitForClick => {
            const events = [];
            const controller = new AbortController();
            let current;
            let count;
            let held = false;
            let divider = false;
            const mark = (phase, input, animated = false) => {
                current = {phase, animated, event: input?.type || phase, t: performance.now(),
                    coalescible: !!window.holdingsFramesV9?.coalescible,
                    trusted: input?.isTrusted, x: input?.clientX, y: input?.clientY};
                count = 0;
                events.push(current);
            };
            const bar = document.getElementById('investment_section_resizer');
            const input = e => {
                const scroll = document.querySelector('#investment_holdings_panel .investment-holdings-table-scroll');
                events.push({event: 'input', type: e.type, t: performance.now(), input: {
                    trusted: e.isTrusted, hit: e.target instanceof Node && scroll.contains(e.target), id: e.pointerId,
                    x: e.clientX, y: e.clientY, dx: e.deltaX, dy: e.deltaY, key: e.key,
                }});
                switch (e.type) {
                case 'scroll':
                case 'keydown':
                    return;
                case 'pointerdown':
                    if (!bar.contains(e.target)) return;
                    divider = held = true;
                    return mark('press', e);
                case 'pointermove':
                    if (held && e.buttons) mark('drag', e);
                    return;
                case 'pointerup':
                    if (!divider) return;
                    divider = held = false;
                    return mark('release', e);
                case 'resize':
                    // The divider also dispatches a synchronous reflow on release.
                    // Keep that notification inside the release or cancel segment.
                    if (!e.isTrusted) return;
                    return mark('resize', e);
                case 'wheel':
                    return mark('wheel', e);
                default:
                    if (!held || (e.type === 'blur' && e.target !== window)) return;
                    held = false;
                    return mark('cancel', e);
                }
            };
            const box = node => node?.getBoundingClientRect().toJSON();
            const record = event => {
                const scroll = document.querySelector('#investment_holdings_panel .investment-holdings-table-scroll');
                if (!scroll) throw new Error('Missing Holdings scrollport');
                const outer = scroll.closest('.investment-workspace-header');
                const header = box(scroll.parentElement.querySelector(':scope > [data-table-header]'));
                const detail = scroll.querySelector('tr[data-investment-holding-detail]');
                const row = box(detail?.previousElementSibling);
                const priceCanvas = detail?.querySelector('.investment-stock-details-price-chart-canvas');
                const chipsCanvas = detail?.querySelector('[data-investment-stock-chips-canvas]');
                // Intersect all clipping ancestors. The price stage can move with
                // the canvas while the surrounding overflow-hidden card stays put.
                const clips = new WeakMap();
                const clip = el => {
                    if (!el) return {clipLeft: 0, clipRight: document.documentElement.clientWidth};
                    if (clips.has(el)) return clips.get(el);
                    let bounds = clip(el.parentElement);
                    const css = getComputedStyle(el);
                    if (css.display !== 'contents' && css.overflowX !== 'visible') {
                        const left = box(el).left + el.clientLeft;
                        bounds = {clipLeft: Math.max(bounds.clipLeft, left),
                            clipRight: Math.min(bounds.clipRight, left + el.clientWidth)};
                    }
                    clips.set(el, bounds);
                    return bounds;
                };
                const inlineBox = el => el ? {...box(el), ...clip(el.parentElement)} : undefined;
                const price = inlineBox(priceCanvas);
                const chips = inlineBox(chipsCanvas);
                const bar = document.getElementById('investment_section_resizer');
                const table = box(scroll);
                const viewport = box(outer);
                const end = table.top + scroll.clientTop + scroll.clientHeight;
                const outerLeft = viewport.left + outer.clientLeft;
                const innerLeft = table.left + scroll.clientLeft;
                events.push({
                    event, t: performance.now(), width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
                    owner: detail?.dataset.investmentHoldingDetail,
                    rowOwner: detail?.previousElementSibling?.dataset.investmentHoldingsTicker,
                    count: scroll.querySelectorAll('tr[data-investment-holding-detail]').length,
                    row, table, header, price, chips, viewport,
                    inline: [Math.max(0, outerLeft, innerLeft), Math.min(innerWidth, document.documentElement.clientWidth,
                        outerLeft + outer.clientWidth, innerLeft + scroll.clientWidth)],
                    distinctPlots: priceCanvas instanceof HTMLCanvasElement
                        && chipsCanvas instanceof HTMLCanvasElement && priceCanvas !== chipsCanvas,
                    content: inlineBox(detail?.querySelector('.investment-holding-detail-content')),
                    overview: inlineBox(detail?.querySelector('.investment-stock-details-overview')),
                    priceHost: inlineBox(priceCanvas?.parentElement), chipsHost: inlineBox(chipsCanvas?.parentElement),
                    actions: inlineBox(detail?.querySelector('.investment-holding-detail-actions')),
                    y: scroll.scrollTop, x: scroll.scrollLeft, max: scroll.scrollHeight - scroll.clientHeight,
                    client: scroll.clientHeight, top: row && row.top - header.bottom, below: row && end - row.bottom,
                    chartGap: price && chips && Math.min(price.top - header.bottom, chips.top - header.bottom,
                        end - price.bottom, end - chips.bottom),
                    outer: outer.scrollTop, outerMax: outer.scrollHeight - outer.clientHeight,
                    screen: [Math.max(0, viewport.top + outer.clientTop, header.bottom, table.top + scroll.clientTop),
                        Math.min(innerHeight, viewport.top + outer.clientTop + outer.clientHeight, end)],
                    actual: box(document.querySelector('.investment-report-card')).height,
                    aria: ['min', 'now', 'max'].map(k => bar.getAttribute('aria-value' + k)),
                    held: bar.classList.contains('is-resizing'),
                });
                count++;
            };
            const types = ['scroll', 'keydown', 'wheel', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel',
                'lostpointercapture', 'resize', 'visibilitychange', 'blur'];
            for (const type of types) window.addEventListener(type, input,
                {capture: true, passive: true, signal: controller.signal});
            let id;
            // Post a task from rAF. Capture listeners above only tag input. Read the
            // layout after the application's rAF and resize callbacks have run, and
            // discard a queued read if a newer input has already invalidated it.
            const channel = new MessageChannel();
            let generation = 0;
            const pending = new Map();
            channel.port1.onmessage = ({data}) => {
                if (pending.get(data) === current) record('frame');
                pending.delete(data);
            };
            const frame = () => {
                pending.set(++generation, current);
                channel.port2.postMessage(generation);
                if (events.length < 4_000) id = requestAnimationFrame(frame);
            };
            mark(waitForClick ? 'open' : 'start');
            id = requestAnimationFrame(frame);
            window.holdingsFramesV9 = {
                mark,
                get phase() { return current.phase; },
                async check(phase, expected) {
                    for (let n = 0; n < 3; n++) await new Promise(requestAnimationFrame);
                    events.push({event: 'check', for: phase, label: phase, ...expected, count, t: performance.now()});
                },
                finish() {
                    cancelAnimationFrame(id);
                    channel.port1.close();
                    channel.port2.close();
                    controller.abort();
                    return events;
                },
            };
        }, waitForClick);
        const diagnostics = holdingsDiagnosticsV8.get(page);
        diagnostics.recording = true;
        diagnostics.ticker = ticker;
        if (!waitForClick) await checkpointV9(page, 'start');
    }

    async function finishV8Frames(page) {
        const samples = await page.evaluate(() => {
            const result = window.holdingsFramesV9.finish();
            delete window.holdingsFramesV9;
            return result;
        });
        holdingsDiagnosticsV8.get(page).recording = false;
        await test.info().attach('holdings-frames.jsonl', {
            body: samples.map(row => JSON.stringify(row)).join('\n') + '\n', contentType: 'application/x-ndjson',
        });
        expect(samples.length).toBeLessThan(4000);
        assertHoldingsFramesV9(samples, holdingsDiagnosticsV8.get(page).ticker);
        return samples;
    }

    // Code version: v8.0.0
    // The same gestures run with and without a frame observer. Keep geometry reads out
    // of the endpoint-only limit path between the second pointerdown and pointerup.
    async function desktopDividerV8(page, reducedMotion, framed, run) {
        const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd', {reducedMotion});
        const bar = page.locator('#investment_section_resizer');
        const resize = async (width, height) => {
            await page.setViewportSize({width, height});
            await checkpointV9(page, 'resize', {width, height});
        };
        const check = async (height, top, allowSubpixel = false) => {
            const samples = await settledHoldings(page, 'TSLA');
            const state = await bar.evaluate(el => ({
                height: document.querySelector('.investment-report-card').getBoundingClientRect().height,
                aria: Number(el.getAttribute('aria-valuenow')),
                min: Number(el.getAttribute('aria-valuemin')),
                max: Number(el.getAttribute('aria-valuemax')),
            }));
            if (allowSubpixel) expect(state.height).toBeCloseTo(height, 0);
            else expect(state.height).toBe(height);
            expect(state.aria).toBe(Math.round(height));
            if (top !== undefined) for (const sample of samples) expect(sample.top).toBe(top);
            holdingsDiagnosticsV8.get(page).endpoints.push({state, samples});
            await checkpointV9(page, 'current', {actual: height, y: top ?? samples.at(-1).top});
            return state;
        };
        const press = async (inspect = true) => {
            const box = await bar.boundingBox();
            const x = Math.round(box.x + box.width / 2);
            const y = Math.round(box.y + box.height / 2);
            await bar.evaluate(el => el.addEventListener('pointerdown', e => {
                window.desktopDividerPointerV8 = e.pointerId;
            }, {once: true}));
            await page.mouse.move(x, y);
            await page.mouse.down();
            await checkpointV9(page, 'press');
            if (inspect) await expect(bar).toHaveClass(/is-resizing/);
            return {x, y};
        };
        const drag = async delta => {
            const {x, y} = await press();
            try {
                await page.mouse.move(x, y + delta);
                await checkpointV9(page, 'drag', {y: 499, plots: true});
            } finally {
                await page.mouse.up();
            }
            await checkpointV9(page, 'release');
            await expect(bar).not.toHaveClass(/is-resizing/);
        };
        const clamp = async () => {
            await resize(836, 2_800);
            for (const sample of await settledHoldings(page, 'TSLA')) {
                expect(sample.max).toBe(0);
                expect(sample.top).toBe(0);
            }
            await resize(836, 1_300);
        };
        await check(561, 493);
        if (framed) await startV8Frames(page);
        try {
            await run({scroll, bar, resize, check, press, drag, clamp});
        } finally {
            if (framed) await finishV8Frames(page);
        }
    }

    async function cancelDesktopDividerV8(page, bar, reason, x, y) {
        await expect(bar).toHaveClass(/is-resizing/);
        await bar.evaluate((el, reason) => {
            const pointerId = window.desktopDividerPointerV8;
            if (reason === 'lostpointercapture') el.releasePointerCapture(pointerId);
            if (reason === 'pointercancel') el.dispatchEvent(new PointerEvent(reason, {pointerId, bubbles: true}));
            if (reason === 'blur') window.dispatchEvent(new Event(reason));
            if (reason === 'visibilitychange') {
                Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'hidden'});
                try {
                    document.dispatchEvent(new Event(reason));
                } finally {
                    delete document.visibilityState;
                }
            }
        }, reason);
        if (reason === 'lostpointercapture') await page.mouse.move(x + 20, y);
        // A normal mouseup must not be what ends a canceled gesture.
        await expect(bar).not.toHaveClass(/is-resizing/);
        await checkpointV9(page, 'cancel');
    }

    async function reverseDesktopDividerV8(page, {bar, check, resize, drag}, {
        high, path, overshoot, control, mode,
    }) {
        if (!control) {
            await drag(24);
            await check(585, 499);
        }
        await resize(836, 1_300);
        const origin = control ? 596 : 621.484375;
        const start = await check(origin, 493);
        expect([start.min, start.max]).toEqual([480, 980]);
        // Use the fixture's fixed handle centerline, independent of any transient ARIA range.
        const limit = high ? 980 : 480;
        const top = high ? 219 : 499;
        const sign = high ? 1 : -1;
        const edge = 81 + limit;
        const turn = edge + sign * overshoot;
        const y = 81 + (path === 'continuous' ? origin : Math.round(origin));
        const partial = turn - sign * (overshoot === 10 ? 5 : 40);
        const move = async to => {
            await page.mouse.move(418, to);
            if (to === y) return;
            const actual = Math.min(start.max, Math.max(start.min, origin + to - y));
            await checkpointV9(page, 'drag', {actual, plots: true});
        };
        const pause = () => page.evaluate(async () => {
            for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
        });
        await bar.evaluate(el => {
            window.limitInputsV8 = [];
            for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
                el.addEventListener(type, event => {
                    if (type !== 'pointermove' || event.buttons) {
                        window.limitInputsV8.push({type, y: event.clientY, trusted: event.isTrusted});
                    }
                }, {capture: true});
            }
        });
        await move(y);
        await page.mouse.down();
        try {
            await pause();
            await checkpointV9(page, 'press', {actual: origin, y: 493});
            if (path === 'steps') {
                for (let k = y + sign * 15; sign * (edge - k) > 8; k += sign * 15) await move(k);
                await move(edge - sign * 3);
            }
            if (path === 'continuous') {
                const recording = holdingsDiagnosticsV8.get(page).recording;
                if (recording) await page.evaluate(() => { window.holdingsFramesV9.coalescible = true; });
                await page.mouse.move(418, turn, {steps: 12});
                if (recording) await page.evaluate(() => { window.holdingsFramesV9.coalescible = false; });
            } else await move(turn);
            await pause();
            await checkpointV9(page, 'drag', {label: 'overtravel', actual: limit, y: top, plots: true});
            if (mode === 'cross') await check(limit, top);
            await move(turn - sign);
            await pause();
            await checkpointV9(page, 'drag', {label: 'reverse one pixel', actual: limit, y: top, plots: true});
            if (mode === 'cross') await check(limit, top);
            await move(partial);
            await checkpointV9(page, 'drag', {label: 'partial reversal', actual: limit, y: top, plots: true});
            if (mode === 'cross' || mode === 'cross endpoint') {
                if (mode === 'cross') await check(limit, top);
                await move(edge);
                if (mode === 'cross') await check(limit, top);
                // Fractional grabs retain their offset. The first free pixel must change
                // both the rendered track and the integer value announced by the handle.
                await move(edge - sign);
                if (mode === 'cross') await check(limit - sign, undefined, !control && path !== 'continuous');
            }
        } finally {
            await page.mouse.up();
        }
        const crossed = mode === 'cross' || mode === 'cross endpoint';
        await checkpointV9(page, 'release', {actual: crossed ? limit - sign : limit,
            y: crossed && high ? top + 1 : top, plots: true});
        await check(crossed ? limit - sign : limit, crossed && high ? top + 1 : top,
            crossed && !control && path !== 'continuous');
        const inputs = await page.evaluate(() => window.limitInputsV8);
        expect(inputs[0]).toEqual({type: 'pointerdown', y, trusted: true});
        expect(inputs.at(-1)).toEqual({type: 'pointerup', y: crossed ? edge - sign : partial, trusted: true});
        const moves = inputs.slice(1, -1);
        expect(moves.every(e => e.type === 'pointermove' && e.trusted)).toBe(true);
        if (path !== 'continuous') expect(moves.every(e => Number.isInteger(e.y))).toBe(true);
        const tail = [turn, turn - sign, partial];
        if (crossed) tail.push(edge, edge - sign);
        expect(moves.slice(-tail.length).map(e => e.y)).toEqual(tail);
        if (path !== 'single') expect(moves.length).toBeGreaterThan(tail.length);
    }

    for (const deviceScaleFactor of [1, 1.25, 1.5, 2]) {
        test.describe(`Holdings divider travel at DPR ${deviceScaleFactor}`, () => {
            test.use({deviceScaleFactor});
            for (const [dpr, path, overshoot, mode, reducedMotion, control = false] of [
                [1, 'steps', 60, 'endpoint', 'no-preference'],
                [1, 'steps', 60, 'frames', 'no-preference'],
                [1, 'steps', 60, 'cross', 'no-preference'],
                [1, 'steps', 60, 'cross endpoint', 'no-preference'],
                [1, 'steps', 10, 'cross endpoint', 'reduce'],
                [1, 'steps', 60, 'cross endpoint', 'no-preference', true],
                [1.25, 'single', 10, 'cross endpoint', 'no-preference'],
                [1.5, 'continuous', 60, 'cross endpoint', 'reduce'],
                [1, 'single', 60, 'endpoint', 'no-preference'],
                [1, 'steps', 10, 'endpoint', 'no-preference'],
                [1, 'steps', 10, 'cross', 'reduce'],
                [1, 'steps', 60, 'cross', 'no-preference', true],
                [1.25, 'single', 10, 'cross', 'no-preference'],
                [1.5, 'continuous', 60, 'cross', 'reduce'],
                [2, 'steps', 60, 'endpoint', 'reduce'],
            ]) {
                if (dpr !== deviceScaleFactor) continue;
                for (const high of [false, true]) {
                    const start = control ? '596' : '621.484375';
                    const description = `${start}px, ${path}, ${overshoot}px, ${mode}, ${reducedMotion}`;
                    test(`consumes overtravel at the ${high ? 'maximum' : 'minimum'} (${description})`, async ({page}) => {
                        await desktopDividerV8(page, reducedMotion, !mode.endsWith('endpoint'), async helpers => {
                            expect(await page.evaluate(() => devicePixelRatio)).toBe(deviceScaleFactor);
                            await reverseDesktopDividerV8(page, helpers, {high, path, overshoot, control, mode});
                        });
                    });
                }
            }
        });
    }

    for (const [end, phase, framed, reducedMotion = 'no-preference'] of [
        ['lostpointercapture', 'move', false],
        ['lostpointercapture', 'move', true],
        ['pointercancel', 'move', true],
        ['blur', 'move', false],
        ['visibilitychange', 'move', true, 'reduce'],
        ['pointerup', 'move', true],
        ['lostpointercapture', 'still', false],
        ['pointercancel', 'follow', true],
        ['lostpointercapture', 'wheel', true],
        ['pointercancel', 'round trip', false],
        ['blur', 'clamp', true, 'reduce'],
        ['visibilitychange', 'breakpoint', true],
        ['pointerup', 'wheel', false],
    ]) {
        const description = `${end}, ${phase}, ${framed ? 'frames' : 'endpoint'}, ${reducedMotion}`;
        test(`restores or commits the Holdings split and scroll position (${description})`, async ({page}) => {
            await desktopDividerV8(page, reducedMotion, framed, async ({bar, scroll, press, drag, resize, check, clamp}) => {
                const manual = phase !== 'follow';
                const prePress = manual ? 373 : 493;
                const committed = end === 'pointerup';
                const moved = phase !== 'still';
                const wheel = phase === 'wheel' || phase === 'round trip';
                if (manual) await trackedWheelV9(page, scroll, 493, -120);
                const {x, y} = await press();
                const nextY = y + (moved ? 24 : 0);
                const finalHeight = committed && moved ? 620 : 596;
                const wheelTop = phase === 'round trip' ? 499 : 379;
                const finalTop = wheel ? wheelTop : committed && moved ? 499 : prePress;
                try {
                    await resize(836, 1_300);
                    await check(596, prePress);
                    if (moved) await page.mouse.move(x + 5, nextY);
                    await check(moved ? 620 : 596, moved ? 499 : prePress);
                    if (phase === 'clamp') {
                        await clamp();
                        await check(620, 499);
                    }
                    if (phase === 'breakpoint') {
                        await resize(767, 1_300);
                        await settledHoldings(page, 'TSLA');
                        await resize(836, 1_300);
                        await check(620, 499);
                    }
                    if (wheel) {
                        // Move well inside the scrollport before the trusted wheel. Moving
                        // back to the drag position must not take control of scrolling again.
                        await page.mouse.move(x + 5, 300);
                        await check(480, 499);
                        await trackedWheelV9(page, scroll, 499, -120);
                        if (phase === 'round trip') await trackedWheelV9(page, scroll, 379, 120);
                        await page.mouse.move(x + 5, nextY);
                        await check(620, wheelTop);
                    }
                    if (!committed) {
                        await cancelDesktopDividerV8(page, bar, end, x, nextY);
                        await check(finalHeight, finalTop);
                    }
                } finally {
                    await page.mouse.up();
                }
                await expect(bar).not.toHaveClass(/is-resizing/);
                await check(finalHeight, finalTop);
                // A full browser clamp distinguishes a restored follow flag from a
                // one-time scroll correction. Manual scrolling stays at the clamped top.
                await clamp();
                const follows = !wheel && (!manual || (committed && moved));
                await check(finalHeight, follows ? 493 : 0);
                await drag(1);
                await check(finalHeight + 1, 499);
            });
        });
    }

    for (const [phase, framed, reducedMotion = 'no-preference'] of [
        ['passive', false],
        ['passive', true],
        ['horizontal', true],
        ['release stacked', false],
        ['cancel stacked', true, 'reduce'],
        ['resume', true],
        ['cancel resumed', false],
        ['wheel', true, 'reduce'],
    ]) {
        const description = `${phase}, ${framed ? 'frames' : 'endpoint'}, ${reducedMotion}`;
        test(`keeps a custom Holdings split across the stacked breakpoint (${description})`, async ({page}) => {
            await desktopDividerV8(page, reducedMotion, framed, async ({bar, scroll, resize, check, press, drag}) => {
                await drag(80);
                await check(641, 499);
                await trackedWheelV9(page, scroll, 499, -120);
                const held = phase !== 'passive';
                const stackedEnd = phase === 'release stacked' || phase === 'cancel stacked';
                const resume = ['resume', 'cancel resumed', 'wheel'].includes(phase);
                const manualTop = phase === 'wheel' ? 259 : 379;
                const {x, y} = held ? await press() : {};
                let down = held;
                try {
                    if (held) {
                        await page.mouse.move(x + 3, y);
                        await checkpointV9(page, 'drag', {actual: 641, y: 379});
                    }
                    await resize(767, 1_230);
                    await check(552, 379);
                    if (held) {
                        await expect(bar).toHaveClass(/is-resizing/);
                        await page.mouse.move(x + 12, y);
                        await checkpointV9(page, 'drag', {actual: 552, y: 379});
                        if (phase === 'wheel') {
                            await trackedWheelV9(page, scroll, 379, -120);
                            await page.mouse.move(x + 12, y);
                        }
                        await check(552, manualTop);
                        if (stackedEnd) {
                            if (phase === 'cancel stacked') await cancelDesktopDividerV8(page, bar, 'lostpointercapture', x, y);
                            await page.mouse.up();
                            down = false;
                            await expect(bar).not.toHaveClass(/is-resizing/);
                            await check(552, manualTop);
                        }
                    }
                    await resize(836, 1_230);
                    await check(641, manualTop);
                    if (down) {
                        await expect(bar).toHaveClass(/is-resizing/);
                        await page.mouse.move(x + 30, y);
                        await check(641, manualTop);
                        if (resume) {
                            await page.mouse.move(x + 30, y + 1);
                            await check(642, phase === 'wheel' ? manualTop : 499);
                            if (phase === 'cancel resumed') {
                                await cancelDesktopDividerV8(page, bar, 'pointercancel', x, y + 1);
                                await check(641, manualTop);
                            }
                        }
                    }
                } finally {
                    if (down) await page.mouse.up();
                }
                await expect(bar).not.toHaveClass(/is-resizing/);
                const height = resume && phase !== 'cancel resumed' ? 642 : 641;
                const top = phase === 'resume' ? 499 : manualTop;
                await check(height, top);
                // A second round trip must use the last committed desktop split.
                if (phase === 'resume') await trackedWheelV9(page, scroll, top, -120);
                await resize(767, 1_230);
                await check(552, manualTop);
                await resize(836, 1_230);
                await check(height, manualTop);
            });
        });
    }

    test('restores a previously committed chart position on cancellation, then follows a resize', async ({page}) => {
        await desktopDividerV8(page, 'no-preference', true, async ({bar, press, drag, check, resize}) => {
            await drag(24);
            await check(585, 499);
            const {x, y} = await press();
            try {
                await page.mouse.move(x, y + 10);
                await check(595, 499);
                await cancelDesktopDividerV8(page, bar, 'lostpointercapture', x, y + 10);
            } finally {
                await page.mouse.up();
            }
            await check(585, 499);
            await resize(836, 1_300);
            await check(621.484375, 493);
        });
    });

    // Code version: v9.0.0
    // No observer, locator assertion or intermediate geometry read between press and
    // release. Wait for rendering opportunities without inspecting layout.
    for (const path of ['resize', 'stacked']) {
        for (const end of ['pointercancel', 'pointerup']) {
            test(`checks a held ${path} through ${end} without intermediate reads`, async ({page}) => {
                await desktopDividerV8(page, 'no-preference', false, async ({bar, drag, scroll, check, resize, press}) => {
                    const stacked = path === 'stacked';
                    if (stacked) {
                        await drag(80);
                        await check(641, 499);
                    }
                    const start = stacked ? 499 : 493;
                    await wheelHoldings(page, scroll, start, -120);
                    const pause = () => renderWithoutReadingV9(page);
                    const {x, y} = await press(false);
                    try {
                        if (stacked) {
                            await page.mouse.move(x + 3, y);
                            await resize(767, 1_230);
                            await pause();
                            await page.mouse.move(x + 12, y);
                            await resize(836, 1_230);
                            await pause();
                            await page.mouse.move(x + 30, y);
                            await page.mouse.move(x + 30, y + 1);
                        } else {
                            await resize(836, 1_300);
                            await pause();
                            await page.mouse.move(x + 5, y + 24);
                        }
                        await pause();
                        if (end === 'pointercancel') {
                            await bar.evaluate(el => el.dispatchEvent(new PointerEvent('pointercancel', {
                                pointerId: window.desktopDividerPointerV8, bubbles: true,
                            })));
                        }
                    } finally {
                        await page.mouse.up();
                    }
                    await expect(bar).not.toHaveClass(/is-resizing/);
                    const base = stacked ? 641 : 596;
                    const committed = end === 'pointerup';
                    await check(committed ? base + (stacked ? 1 : 24) : base, committed ? 499 : start - 120);
                });
            });
        }
    }

    // Code version: v8.0.0
    // Keep the endpoint runs free of per-frame observers and intermediate drag reads.
    async function openMobileHoldingV8(page, width, height, query, motion = 'no-preference') {
        await page.setViewportSize({width, height});
        await page.emulateMedia({reducedMotion: motion});
        await mockStockDetails(page, scrollTickers);
        await page.goto('/trade/investment?' + query, {waitUntil: 'domcontentloaded'});
        await expectHoldingsReady(page);
        await page.waitForFunction(() => document.querySelector('#workspace_modal_overlay')?.hidden
            && document.querySelector('main.page:not([inert])'));
        await page.evaluate(() => document.fonts.ready);
    }

    // A locator click can repair the scroll position before dispatching the input.
    async function clickMobileHoldingV8(page, ticker, {reduce = false, pause = false, fixed} = {}) {
        const point = await page.locator(holdingsScroll).evaluate((scroll, {ticker, pause, fixed}) => {
            const link = scroll.querySelector(`tr[data-investment-holdings-ticker="${ticker}"] [data-investment-stock-link]`);
            let x, y;
            if (fixed) {
                ({x, y} = fixed);
            } else {
                const rect = link.getBoundingClientRect();
                x = rect.left + Math.min(45, rect.width / 2);
                y = rect.top + rect.height / 2;
                if (!link.contains(document.elementFromPoint(x, y))) return null;
            }
            window.v8HoldingClick = null;
            document.addEventListener('click', event => {
                const detail = scroll.querySelector(`tr[data-investment-holding-detail="${ticker}"]`);
                const reveal = detail?.querySelector('.investment-holding-detail-reveal');
                const animation = reveal?.getAnimations().find(a => a.effect.getKeyframes().some(k => k.height));
                const frames = window.holdingsFramesV9;
                if (frames) {
                    frames.mark('open', undefined, Boolean(animation) && !pause);
                    if (animation) {
                        animation.addEventListener('finish', () => frames.mark('disclosure finish'), {once: true});
                    } else {
                        frames.mark('disclosure finish');
                    }
                }
                window.v8HoldingClick = {trusted: event.isTrusted && event.composedPath().includes(link), animated: !!animation};
                if (pause && animation) {
                    animation.pause();
                    animation.currentTime = animation.effect.getComputedTiming().duration / 2;
                    window.v8Opening = animation;
                }
            }, {once: true});
            return {x, y};
        }, {ticker, pause, fixed});
        expect(point, `${ticker} must already be clickable`).not.toBeNull();
        await page.mouse.click(point.x, point.y);
        expect(await page.evaluate(() => window.v8HoldingClick)).toEqual({trusted: true, animated: !reduce});
    }

    // Code version: v10.0.1
    // Evaluate against the current DOM on every read. Summary expansion is
    // independent of whether the transaction host belongs to Stock Details.
    function mobileHoldingSnapshotV10(scroll, ticker) {
        const workspace = scroll.closest('.investment-workspace-header');
        const box = el => el.getBoundingClientRect();
        const bottom = el => box(el).top + el.clientTop + el.clientHeight;
        const scrollable = el => ['auto', 'scroll', 'overlay'].includes(getComputedStyle(el).overflowY);
        const one = (root, selector) => {
            const nodes = root.querySelectorAll(selector);
            if (nodes.length !== 1) throw new Error('Expected one ' + selector + ', saw ' + nodes.length);
            return nodes[0];
        };
        const surface = one(workspace, '#investment_history_surface');
        const ordinary = one(surface, ':scope > #history_table_wrap');
        const stock = one(surface, ':scope > #investment_stock_details_table_host');
        const expanded = surface.classList.contains('is-stock-details-table-visible');
        const inactive = expanded ? ordinary : stock;
        if (expanded !== Boolean(ticker) || !inactive.hidden || inactive.getClientRects().length
            || Array.from(inactive.querySelectorAll('[data-table-header]')).some(el => el.getClientRects().length)) {
            throw new Error('Conflicting transaction hosts for ' + ticker);
        }
        const shell = expanded ? one(stock, ':scope > .investment-stock-details-table-shell') : ordinary;
        const history = one(shell, ':scope > [data-table-header]');
        if (!history.classList.contains(expanded ? 'investment-stock-details-table' : 'investment-ledger-table')
            || Array.from(surface.querySelectorAll('[data-table-header]')).some(el => el !== history && !inactive.contains(el))) {
            throw new Error('Unexpected transaction header');
        }
        const selected = '[data-investment-stock-link][aria-expanded="true"]';
        const disclosure = 'tr[data-investment-holding-detail]';
        const detail = expanded ? one(scroll, disclosure) : null;
        if (expanded) {
            const link = one(scroll, selected);
            const owner = detail.previousElementSibling;
            if (!owner?.contains(link) || link.dataset.investmentStockTicker !== ticker
                || detail.dataset.investmentHoldingDetail !== ticker || owner.dataset.investmentHoldingsTicker !== ticker
                || one(detail, '[data-investment-stock-allocation]').dataset.ticker !== ticker) {
                throw new Error('Inconsistent selected ticker ' + ticker);
            }
        } else if (scroll.querySelector(selected) || scroll.querySelector(disclosure)) {
            throw new Error('Unexpected selected ticker in ordinary History');
        }

        const rect = box(history);
        let x1 = Math.max(0, rect.left, box(workspace).left + workspace.clientLeft);
        let x2 = Math.min(innerWidth, document.documentElement.clientWidth, rect.right,
            box(workspace).left + workspace.clientLeft + workspace.clientWidth);
        let screenTop = Math.max(0, box(workspace).top + workspace.clientTop);
        let screenBottom = Math.min(innerHeight, bottom(workspace));
        for (let el = history; el; el = el.parentElement) {
            const css = getComputedStyle(el);
            if (!el.isConnected || el.hidden || el.inert || el.getAttribute('aria-hidden') === 'true'
                || css.display === 'none' || css.visibility !== 'visible' || Number(css.opacity) === 0
                || (css.display !== 'contents' && (!el.getClientRects().length || box(el).width <= 0 || box(el).height <= 0))) {
                throw new Error('Hidden transaction header or ancestor');
            }
            if (el === history || el === workspace || css.display === 'contents') continue;
            if (css.overflowY !== 'visible') {
                const top = box(el).top + el.clientTop;
                if (workspace.contains(el)) {
                    // These clips move with the header. Outer scroll cannot fix them.
                    if (Math.min(rect.top - top, bottom(el) - rect.bottom) < -1) {
                        throw new Error('Clipped transaction header');
                    }
                } else {
                    // Ancestors of the workspace restrict its usable viewport.
                    screenTop = Math.max(screenTop, top);
                    screenBottom = Math.min(screenBottom, bottom(el));
                }
            }
            if (css.overflowX !== 'visible') {
                const left = box(el).left + el.clientLeft;
                x1 = Math.max(x1, left);
                x2 = Math.min(x2, left + el.clientWidth);
            }
        }
        if (!(x2 > x1)) throw new Error('No exposed transaction columns');
        const transaction = {
            history: {...rect.toJSON(), inWorkspace: workspace.contains(history)},
            height: innerHeight, outerScrollable: scrollable(workspace), outer: workspace.scrollTop,
            outerMax: workspace.scrollHeight - workspace.clientHeight,
            screenTop, screenBottom,
        };
        if (rect.top >= transaction.screenTop && rect.bottom <= transaction.screenBottom
            && !history.contains(document.elementFromPoint((x1 + x2) / 2, (rect.top + rect.bottom) / 2))) {
            throw new Error('Obscured transaction header');
        }
        if (!expanded) return transaction;
        const header = scroll.parentElement.querySelector(':scope > [data-table-header]');
        const plots = [box(one(detail, '.investment-stock-details-price-chart-canvas')),
            box(one(detail, '[data-investment-stock-chips-canvas]'))];
        const actions = box(detail.querySelector('.investment-holding-detail-actions'));
        const row = box(detail.previousElementSibling);
        const overview = header.querySelector('.investment-chart-stack');
        const start = el => box(el).left + el.clientLeft;
        const end = el => start(el) + el.clientWidth;
        const left = Math.max(0, start(workspace), start(scroll));
        const right = Math.min(innerWidth, end(workspace), end(scroll));
        return {
            t: performance.now(), width: innerWidth, x: scroll.scrollLeft, y: scroll.scrollTop,
            owner: detail.dataset.investmentHoldingDetail, rowOwner: detail.previousElementSibling.dataset.investmentHoldingsTicker,
            count: scroll.querySelectorAll('tr[data-investment-holding-detail]').length,
            actual: box(document.querySelector('.investment-report-card')).height,
            ...transaction, max: scroll.scrollHeight - scroll.clientHeight,
            innerScrollable: scrollable(scroll),
            header: box(header).bottom, innerTop: Math.max(box(header).bottom, box(scroll).top + scroll.clientTop),
            innerBottom: bottom(scroll), rowTop: row.top, rowBottom: row.bottom,
            actionTop: actions.top, actionBottom: actions.bottom,
            price: plots[0].toJSON(), chips: plots[1].toJSON(),
            plotTop: Math.min(...plots.map(p => p.top)), plotBottom: Math.max(...plots.map(p => p.bottom)),
            plotSize: Math.min(...plots.flatMap(p => [p.height, p.width])),
            grid: box(detail.querySelector('.investment-stock-details-overview')).height,
            overview: overview && box(overview).height,
            horizontalGap: Math.min(...[actions, ...plots].flatMap(p => [p.left - left, right - p.right])),
            overflow: Math.max(document.documentElement.scrollWidth - innerWidth, workspace.scrollWidth - workspace.clientWidth),
        };
    }

    async function expectHoldingPlotsV10(page, ticker) {
        // A stable disclosure can still be waiting for the price host to stabilize.
        // Gate on the selected disclosure's DOM, never on a desired scroll position.
        const selected = page.locator(holdingsScroll).locator(
            `tr[data-investment-holding-detail="${ticker}"]`
            + ':has(canvas.investment-stock-details-price-chart-canvas):has(canvas[data-investment-stock-chips-canvas])',
        );
        await expect(selected, 'Both current plots must be mounted for ' + ticker).toBeAttached();
    }

    async function readMobileHoldingV8(page, ticker) {
        await expectHoldingPlotsV10(page, ticker);
        const samples = await settledHoldings(page, ticker);
        const state = await page.locator(holdingsScroll).evaluate(mobileHoldingSnapshotV10, ticker);
        expect(samples.map(s => s.top)).toEqual(samples.map(() => state.y));
        expect([state.count, state.owner, state.rowOwner]).toEqual([1, ticker, ticker]);
        holdingsDiagnosticsV8.get(page).endpoints.push(state);
        return state;
    }

    function expectReachableMobileV9(s) {
        const innerLeft = s.innerScrollable ? Math.max(0, s.max - s.y) : 0;
        const outerLeft = s.outerScrollable ? Math.max(0, s.outerMax - s.outer) : 0;
        const check = (target, top, bottom) => {
            // Only the inner scroll can clear the table edge. It also closes the
            // same distance on screen. The workspace moves the whole table.
            const inner = Math.min(innerLeft, Math.max(0, bottom - s.innerBottom, bottom - s.screenBottom - outerLeft));
            const outer = Math.min(outerLeft, Math.max(0, bottom - inner - s.screenBottom));
            const info = JSON.stringify({target, inner, outer, s});
            expect(Math.min(top - inner - s.innerTop, s.innerBottom - (bottom - inner),
                top - inner - outer - s.screenTop, s.screenBottom - (bottom - inner - outer)), info)
                .toBeGreaterThanOrEqual(-1);
            // Follow must already show the target if the owner can stay fully visible.
            if (s.rowTop - inner >= s.innerTop && s.rowTop - inner - outer >= s.screenTop) {
                expect(Math.min(s.innerBottom, s.screenBottom) - bottom, info).toBeGreaterThanOrEqual(-1);
            }
        };
        check('actions', s.actionTop, s.actionBottom);
        for (const [name, plot] of [['price', s.price], ['chips', s.chips]]) {
            expect(Math.min(plot.width, plot.height, plot.bottom - plot.top), name).toBeGreaterThan(0);
            check(name, plot.top, plot.bottom);
        }
        check('both plots', Math.min(s.price.top, s.chips.top), Math.max(s.price.bottom, s.chips.bottom));

        expectTransactionHeaderV10(s);
    }

    function expectTransactionHeaderV10(s) {
        // Neither transaction header can borrow travel from the Holdings table.
        const outerLeft = s.outerScrollable ? Math.max(0, s.outerMax - s.outer) : 0;
        const {top, bottom, width, inWorkspace} = s.history;
        const start = inWorkspace ? s.screenTop : 0;
        const end = inWorkspace ? s.screenBottom : s.height;
        const shift = inWorkspace && s.outerScrollable ? Math.max(-s.outer, Math.min(outerLeft, top - start)) : 0;
        expect(Math.min(width, bottom - top), JSON.stringify(s.history)).toBeGreaterThan(0);
        expect(Math.min(top - shift - start, end - (bottom - shift)), JSON.stringify(s)).toBeGreaterThanOrEqual(-1);
    }

    for (const motion of ['no-preference', 'reduce']) {
        test(`tracks the active transaction header through ticker changes and collapse (${motion})`, async ({page}) => {
            await openMobileHoldingV8(page, 390, 1_230, 'view=holdings', motion);
            const scroll = page.locator(holdingsScroll);
            const ordinary = async () => {
                await settledHoldings(page, 'META');
                expectTransactionHeaderV10(await scroll.evaluate(mobileHoldingSnapshotV10, null));
            };
            await ordinary();
            for (const ticker of ['META', 'EUV']) {
                await scroll.locator(`[data-investment-stock-link][data-investment-stock-ticker="${ticker}"]`).click();
                expectTransactionHeaderV10(await readMobileHoldingV8(page, ticker));
            }
            await scroll.locator('.investment-holding-detail-collapse').click();
            await ordinary();
            await scroll.locator('[data-investment-stock-link][data-investment-stock-ticker="META"]').click();
            expectTransactionHeaderV10(await readMobileHoldingV8(page, 'META'));
        });
    }

    function expectMobileHoldingV8(s, expanded) {
        const info = JSON.stringify(s);
        expect(s.overflow, info).toBeLessThanOrEqual(1);
        expect(s.horizontalGap, info).toBeGreaterThanOrEqual(-1);
        expect(s.grid, info).toBeGreaterThanOrEqual(220);
        if (expanded) expect(s.overview, info).toBeGreaterThanOrEqual(220);
        else expect(s.overview, info).toBeNull();
        expect(s.plotSize, info).toBeGreaterThan(0);
        expect(Math.min(s.header - s.screenTop, s.rowBottom - s.rowTop, s.actionBottom - s.actionTop), info).toBeGreaterThan(0);
        expect(Math.min(s.rowTop - Math.max(s.innerTop, s.screenTop), s.innerBottom - s.rowBottom,
            s.screenBottom - s.rowBottom, s.actionTop - s.rowBottom, s.innerBottom - s.actionBottom,
            s.plotTop - s.actionBottom), info).toBeGreaterThanOrEqual(-1);

        // These stacked screens can reserve the chart floor inside the table. The outer
        // scrollport may be shorter, so compute its remaining usable travel separately.
        const innerRoom = s.innerBottom - s.innerTop;
        if (s.width < 768 || s.plotBottom - s.rowTop <= innerRoom) {
            expect(s.innerBottom - s.plotBottom, info).toBeGreaterThanOrEqual(-1);
        }
        for (const edge of [s.actionBottom, s.plotBottom]) {
            const usable = Math.min(s.outerMax - s.outer, s.rowTop - s.screenTop);
            expect(Math.min(edge - s.screenBottom, usable), info).toBeLessThanOrEqual(1);
        }
        expectReachableMobileV9(s);
    }


    async function pressMobileDividerV8(page, dx = 0) {
        const {x, y} = await page.locator('#investment_section_resizer').evaluate(bar => {
            const rect = bar.getBoundingClientRect();
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            if (!bar.contains(document.elementFromPoint(x, y))) throw new Error('Divider is obscured');
            window.v8Press = [];
            for (const type of ['pointerdown', 'pointerup']) {
                document.addEventListener(type, e => window.v8Press.push({
                    type, trusted: e.isTrusted, bar: bar.contains(e.target), x: e.clientX, y: e.clientY,
                }), {capture: true, once: true});
            }
            return {x, y};
        });
        await page.mouse.move(x, y);
        await page.mouse.down();
        try {
            await checkpointV9(page, 'press');
            if (dx) await page.mouse.move(x + dx, y);
            await page.waitForTimeout(155);
        } finally {
            await page.mouse.up();
        }
        await checkpointV9(page, 'release');
        const [down, up] = await page.evaluate(() => window.v8Press);
        expect(down).toMatchObject({type: 'pointerdown', trusted: true, bar: true});
        expect(up).toEqual({...down, type: 'pointerup', x: down.x + dx});
    }

    function expectStillMobileV8(before, after) {
        for (const key of ['x', 'y', 'outer', 'actual']) expect(after[key], key).toBe(before[key]);
    }

    const mobileClickCasesV8 = [
        [390, 'META'], [767, 'MSFT'], [768, 'NVDA'], [836, 'NVDA'],
        [390, 'META', 'reduce'], [767, 'MSFT', 'reduce'],
        [390, 'DRAM', 'no-preference', true], [767, 'DRAM', 'reduce', true],
    ];
    for (const [width, ticker, motion = 'no-preference', expanded = false] of mobileClickCasesV8) {
        const primary = width < 768 && !expanded && motion === 'no-preference';
        for (const framed of primary ? [false, true] : [false]) {
            test(`settles a visible ${ticker} click before a stationary divider (${width}, ${motion}, ${framed ? 'frames' : 'endpoints'})`,
                async ({page}) => {
                    await openMobileHoldingV8(page, width, 1_230, 'view=holdings' + (expanded ? '&summary=expanded' : ''), motion);
                    await settledHoldings(page, ticker);
                    if (framed) await startV8Frames(page, ticker, true);
                    let before, after, frames;
                    try {
                        await clickMobileHoldingV8(page, ticker, {reduce: motion === 'reduce'});
                        if (framed) await page.waitForFunction(() => window.holdingsFramesV9.phase === 'disclosure finish');
                        // Match the independent reproduction's quiet interval before touching the divider.
                        await page.waitForTimeout(1_110);
                        before = await readMobileHoldingV8(page, ticker);
                        await checkpointV9(page, 'disclosure finish', {quiet: true, plots: true,
                            actual: before.actual, y: before.y, x: before.x, outer: before.outer});
                        await pressMobileDividerV8(page);
                        after = await readMobileHoldingV8(page, ticker);
                    } finally {
                        if (framed) frames = await finishV8Frames(page);
                    }
                    expectStillMobileV8(before, after);
                    expectMobileHoldingV8(before, expanded);
                    expectMobileHoldingV8(after, expanded);
                    if (framed) {
                        const held = frames.filter(f => f.event === 'frame' && f.t >= before.t && f.t <= after.t);
                        expect(held.length).toBeGreaterThanOrEqual(4);
                        for (const f of held) {
                            expect([f.owner, f.y, f.actual]).toEqual([ticker, before.y, before.actual]);
                            expect(Math.min(f.top, f.chartGap)).toBeGreaterThanOrEqual(-1);
                        }
                        return;
                    }
                    const bar = page.locator('#investment_section_resizer');
                    await pressMobileDividerV8(page, 40);
                    expectStillMobileV8(before, await readMobileHoldingV8(page, ticker));
                    if (width < 768) {
                        await bar.press('Home');
                        expectStillMobileV8(before, await readMobileHoldingV8(page, ticker));
                    }
                    await page.setViewportSize({width, height: 1_231});
                    const taller = await readMobileHoldingV8(page, ticker);
                    expect(taller.y).toBe(before.y);
                    expectMobileHoldingV8(taller, expanded);
                    if (width >= 768) {
                        await bar.press('Home');
                        const minimum = await readMobileHoldingV8(page, ticker);
                        expect(minimum.actual).toBeLessThan(taller.actual);
                        expect(minimum.innerBottom - minimum.plotBottom).toBeGreaterThanOrEqual(-1);
                        await bar.press('Home');
                        expectStillMobileV8(minimum, await readMobileHoldingV8(page, ticker));
                    }
                    if (primary) {
                        await page.setViewportSize({width, height: 1_230});
                        await page.goto(`/trade/investment?view=holdings&ticker=${ticker}&range=ytd`);
                        await expectHoldingsReady(page);
                        const linked = await readMobileHoldingV8(page, ticker);
                        expectMobileHoldingV8(linked, false);
                        expect(linked.y).toBe(before.y);
                    }
                });
        }
    }

    for (const [width, ticker, timing, deltas] of [
        [390, 'META', 'after', [1]], [390, 'META', 'during', [1]], [767, 'MSFT', 'during', [1, -1]],
    ]) {
        test(`honors a trusted ${deltas.join('/')}px wheel ${timing} ${ticker} expansion at ${width}px`, async ({page}) => {
            await openMobileHoldingV8(page, width, 1_230, 'view=holdings');
            await settledHoldings(page, ticker);
            const scroll = page.locator(holdingsScroll);
            const pause = timing === 'during';
            await clickMobileHoldingV8(page, ticker, {pause});
            if (pause) await page.waitForFunction(() => window.v8Opening.playState === 'paused');
            else await settledHoldings(page, ticker);
            let y = await scroll.evaluate(el => el.scrollTop);
            for (const dy of deltas) {
                await trackedWheelV9(page, scroll, y, dy);
                y += dy;
            }
            if (pause) await page.evaluate(() => window.v8Opening.play());
            const before = await readMobileHoldingV8(page, ticker);
            expect(before.y).toBe(y);
            await pressMobileDividerV8(page);
            expectStillMobileV8(before, await readMobileHoldingV8(page, ticker));
            await page.setViewportSize({width, height: 1_231});
            expect((await readMobileHoldingV8(page, ticker)).y).toBe(y);
        });
    }

    test('ignores a stale animation when a second visible ticker replaces META', async ({page}) => {
        await openMobileHoldingV8(page, 390, 1_230, 'view=holdings');
        await settledHoldings(page, 'META');
        await clickMobileHoldingV8(page, 'META', {pause: true});
        await clickMobileHoldingV8(page, 'EUV');
        await page.evaluate(() => window.v8Opening.finish());
        const before = await readMobileHoldingV8(page, 'EUV');
        expectMobileHoldingV8(before, false);
        await pressMobileDividerV8(page);
        expectStillMobileV8(before, await readMobileHoldingV8(page, 'EUV'));
    });

    // Only target a visible part of the correct scrollport. On a short screen the
    // usual point near the table's bottom can hit the workspace or miss it entirely.
    async function wheelMobileV8(page, {outer = false, dx = 0, dy = 0}) {
        const point = await page.locator(holdingsScroll).evaluate((scroll, outer) => {
            const workspace = scroll.closest('.investment-workspace-header');
            const edge = scroll.parentElement.querySelector(':scope > [data-table-header]').getBoundingClientRect().bottom;
            const box = workspace.getBoundingClientRect();
            const x = Math.round(box.left + box.width / 3);
            const start = Math.ceil(Math.max(0, box.top, outer ? 0 : edge)) + 12;
            const end = Math.min(innerHeight, box.bottom, outer ? edge : scroll.getBoundingClientRect().bottom);
            const hits = target => workspace.contains(target) && scroll.contains(target) !== outer;
            for (let y = start; y < end; y += 12) {
                if (!hits(document.elementFromPoint(x, y))) continue;
                window.v8MobileWheel = null;
                document.addEventListener('wheel', e => {
                    window.v8MobileWheel = {matched: e.isTrusted && hits(e.target), dx: e.deltaX, dy: e.deltaY};
                }, {capture: true, passive: true, once: true});
                return {x, y};
            }
            return null;
        }, outer);
        expect(point).not.toBeNull();
        await page.mouse.move(point.x, point.y);
        await page.mouse.wheel(dx, dy);
        await expect.poll(() => page.evaluate(() => window.v8MobileWheel)).toEqual({matched: true, dx, dy});
        await checkpointV9(page, 'wheel');
    }

    // Measure before and after the gesture on separate runs from the frame recorder.
    for (const height of [568, 600, 667, 844, 915]) {
        for (const reason of ['pointercancel', 'lostpointercapture', 'visibilitychange', 'blur', 'pointerup']) {
            for (const framed of [false, true]) {
                const label = [height, reason, framed ? 'frames' : 'endpoints'].join(', ');
                test(`keeps the resized outer viewport after a stationary split (${label})`, async ({page}) => {
                    await openMobileHoldingV8(page, 390, 1_030, 'view=holdings&ticker=TSLA&range=ytd&summary=expanded');
                    const bar = page.locator('#investment_section_resizer');
                    const start = await readMobileHoldingV8(page, 'TSLA');
                    expectMobileHoldingV8(start, true);
                    const {x, y} = await bar.evaluate(el => {
                        const r = el.getBoundingClientRect();
                        const x = r.left + r.width / 2;
                        const y = r.top + r.height / 2;
                        if (!el.contains(document.elementFromPoint(x, y))) throw new Error('Divider is obscured');
                        window.resizedSplitPressV10 = false;
                        el.addEventListener('pointerdown', e => {
                            window.desktopDividerPointerV8 = e.pointerId;
                            window.resizedSplitPressV10 = e.isTrusted && e.button === 0 && e.composedPath().includes(el);
                        }, {once: true});
                        return {x, y};
                    });
                    if (framed) await startV8Frames(page);
                    await page.mouse.move(x, y);
                    await page.mouse.down();
                    let held;
                    try {
                        await checkpointV9(page, 'press', {y: start.y, outer: start.outer});
                        await page.setViewportSize({width: 390, height});
                        if (framed) {
                            await checkpointV9(page, 'resize', {width: 390, height, y: start.y});
                            held = await readMobileHoldingV8(page, 'TSLA');
                            expectMobileHoldingV8(held, true);
                        } else await renderWithoutReadingV9(page);
                        if (reason !== 'pointerup') await cancelDesktopDividerV8(page, bar, reason, x, y);
                    } finally {
                        await page.mouse.up();
                    }
                    expect(await page.evaluate(() => window.resizedSplitPressV10)).toBe(true);
                    const end = await readMobileHoldingV8(page, 'TSLA');
                    await checkpointV9(page, 'release', {y: end.y, outer: end.outer});
                    if (framed) {
                        await finishV8Frames(page);
                        expectStillMobileV8(held, end);
                    }
                    expect(end.y).toBe(start.y);
                    expect(end.outer).toBeGreaterThan(start.outer);
                    expectMobileHoldingV8(end, true);
                    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
                    expectStillMobileV8(end, await readMobileHoldingV8(page, 'TSLA'));
                });
            }
        }
    }

    const mobileScreensV8 = [
        [390, 568], [390, 667], [375, 812], [390, 844], [390, 915], [428, 926], [600, 844],
        [767, 600], [767, 820], [768, 820], [836, 1_230],
        [390, 844, 'view=stock-details&', 'reduce'], [767, 600, '', 'reduce'],
    ];
    for (const [width, height, route = 'view=holdings&', motion = 'no-preference'] of mobileScreensV8) {
        const primary = motion === 'no-preference' && (width === 390 && [568, 844].includes(height)
            || width === 767 && height === 600);
        for (const framed of primary ? [false, true] : [false]) {
            test(`shows a deep TSLA row and reachable plots at ${width}x${height} (${motion}, ${framed ? 'frames' : 'endpoints'})`,
                async ({page}) => {
                    await openMobileHoldingV8(page, width, height, route + 'ticker=TSLA&range=ytd&summary=expanded', motion);
                    expect(new URL(page.url()).searchParams.get('view')).toBe('holdings');
                    if (framed) await startV8Frames(page);
                    try {
                        let s = await readMobileHoldingV8(page, 'TSLA');
                        expectMobileHoldingV8(s, true);
                        await checkpointV9(page, 'start', {y: s.y, outer: s.outer, actual: s.actual});
                        if (width === 390 && height === 844) {
                            await wheelMobileV8(page, {dx: 54});
                            const shifted = await readMobileHoldingV8(page, 'TSLA');
                            expect([shifted.x, shifted.y, shifted.outer]).toEqual([s.x + 54, s.y, s.outer]);
                            expectMobileHoldingV8(shifted, true);
                        }
                        // If both ends cannot fit, the user must be able to reach the
                        // far end of both plots without sacrificing their minimum size.
                        if (s.plotBottom > s.screenBottom + 1) {
                            const dy = Math.ceil(s.plotBottom - s.screenBottom);
                            await wheelMobileV8(page, {outer: true, dy});
                            const moved = await readMobileHoldingV8(page, 'TSLA');
                            expect(moved.outer).toBeGreaterThan(s.outer);
                            expect(moved.y).toBe(s.y);
                            s = moved;
                        }
                        if (s.plotBottom > s.innerBottom + 1) {
                            await wheelMobileV8(page, {dy: Math.ceil(s.plotBottom - s.innerBottom)});
                            const moved = await readMobileHoldingV8(page, 'TSLA');
                            expect(moved.y).toBeGreaterThan(s.y);
                            s = moved;
                        }
                        await checkpointV9(page, 'current', {y: s.y, outer: s.outer, actual: s.actual, plots: true});
                        expect(Math.min(s.plotTop - Math.max(s.screenTop, s.innerTop),
                            Math.min(s.screenBottom, s.innerBottom) - s.plotBottom), JSON.stringify(s)).toBeGreaterThanOrEqual(-1);
                    } finally {
                        if (framed) await finishV8Frames(page);
                    }
                });
        }
    }

    test('respects a real workspace wheel on a short screen through a passive resize', async ({page}) => {
        const width = 390;
        await openMobileHoldingV8(page, width, 568, 'view=holdings&ticker=TSLA&range=ytd&summary=expanded');
        const start = await readMobileHoldingV8(page, 'TSLA');
        expectMobileHoldingV8(start, true);
        expect(start.outer).toBeGreaterThan(48);
        await wheelMobileV8(page, {outer: true, dy: -48});
        for (const height of [568, 569, 568]) {
            if (page.viewportSize().height !== height) await page.setViewportSize({width, height});
            const user = await readMobileHoldingV8(page, 'TSLA');
            expect([user.outer, user.y]).toEqual([start.outer - 48, start.y]);
        }
        await wheelMobileV8(page, {outer: true, dy: 48});
        const returned = await readMobileHoldingV8(page, 'TSLA');
        expectStillMobileV8(start, returned);
        expectMobileHoldingV8(returned, true);
    });

    for (const framed of [true, false]) {
        const suffix = framed ? '' : ' (observer-free endpoint)';
        for (const [width, ticker] of [[390, 'META'], [767, 'MSFT']]) {
            test(`reverses a live ${ticker} disclosure without undoing a one-pixel wheel at ${width}px${suffix}`, async ({page}) => {
                await openMobileHoldingV8(page, width, 1_230, 'view=holdings');
                const scroll = page.locator(holdingsScroll);
                await settledHoldings(page, ticker);
                if (framed) await startV8Frames(page, ticker, true);
                await clickMobileHoldingV8(page, ticker, {pause: true});
                await page.waitForFunction(() => window.v8Opening.playState === 'paused');
                const start = await scroll.evaluate(el => el.scrollTop);
                if (framed) await page.evaluate(() => window.holdingsFramesV9.mark('paused'));
                await checkpointV9(page, 'paused', {y: start});
                let fixed;
                if (framed) {
                    await trackedWheelV9(page, scroll, start, 1);
                } else {
                    fixed = await scroll.evaluate((el, ticker) => {
                        const link = el.querySelector(`tr[data-investment-holdings-ticker="${ticker}"] [data-investment-stock-link]`);
                        const box = link.getBoundingClientRect();
                        window.holdingsWheel = null;
                        el.addEventListener('wheel', e => { window.holdingsWheel = [e.isTrusted, e.deltaY]; },
                            {passive: true, once: true, capture: true});
                        return {x: box.left + Math.min(45, box.width / 2), y: box.top + box.height / 2};
                    }, ticker);
                    await page.mouse.move(fixed.x, fixed.y);
                    await page.mouse.wheel(0, 1);
                    await renderWithoutReadingV9(page);
                }
                await clickMobileHoldingV8(page, ticker, {pause: true, fixed});
                await page.waitForFunction(() => window.v8Opening.playState === 'paused');
                await clickMobileHoldingV8(page, ticker, {fixed});
                const end = await readMobileHoldingV8(page, ticker);
                expect(end.y).toBe(start + 1);
                if (!framed) expect(await page.evaluate(() => window.holdingsWheel)).toEqual([true, 1]);
                await checkpointV9(page, 'disclosure finish', {actual: end.actual, y: start + 1, outer: end.outer});
                if (framed) await finishV8Frames(page);
            });
        }

        for (const [height, motion, expanded] of [[568, 'reduce', true], [844, 'no-preference', false]]) {
            test(`reserves the stacked scrollports after delayed fonts at 390x${height}${suffix}`, async ({page}) => {
                await withDelayedHoldingsFonts(page, async () => {
                    await page.setViewportSize({width: 390, height});
                    await page.emulateMedia({reducedMotion: motion});
                    await mockStockDetails(page, scrollTickers);
                    await page.goto('/trade/investment?view=stock-details&ticker=TSLA&range=ytd'
                        + (expanded ? '&summary=expanded' : ''), {waitUntil: 'commit'});
                    await expectHoldingsReady(page);
                    await page.waitForFunction(() => !document.querySelector('main.page').inert
                        && Array.from(document.fonts).filter(f => f.family.includes('Univers Next for HSBC')
                            && f.status === 'loading').length === 3);
                    if (framed) {
                        await startV8Frames(page);
                        await page.evaluate(() => window.holdingsFramesV9.mark('font release'));
                    }
                });
                if (!framed) {
                    const render = () => renderWithoutReadingV9(page);
                    await render();
                    await page.setViewportSize({width: 768, height: 1_230});
                    await render();
                    await page.setViewportSize({width: 390, height});
                    expectMobileHoldingV8(await readMobileHoldingV8(page, 'TSLA'), expanded);
                    return;
                }
                await checkpointV9(page, 'font release');
                await page.evaluate(() => window.holdingsFramesV9.mark('font ready'));
                const after = await readMobileHoldingV8(page, 'TSLA');
                expectMobileHoldingV8(after, expanded);
                await checkpointV9(page, 'font ready', {actual: after.actual, y: after.y, outer: after.outer});
                await page.setViewportSize({width: 768, height: 1_230});
                await checkpointV9(page, 'resize', {width: 768, height: 1_230});
                expectMobileHoldingV8(await readMobileHoldingV8(page, 'TSLA'), expanded);
                await page.setViewportSize({width: 390, height});
                await checkpointV9(page, 'resize', {width: 390, height, actual: after.actual, y: after.y, outer: after.outer});
                expectMobileHoldingV8(await readMobileHoldingV8(page, 'TSLA'), expanded);
                if (framed) await finishV8Frames(page);
            });
        }
    }

    // Code version: v8.0.0
    const v8HoldingFonts = [
        ['Regular', '400'], ['Medium', '500 600'], ['Bold', '700 900'],
    ];

    async function withV8HoldingFonts(page, reducedMotion, interact, {abort = [], early = false} = {}) {
        const paths = v8HoldingFonts.map(([name]) => '/static/assets/fonts/UniversNextforHSBC-' + name + '.ttf');
        const requests = [];
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        await page.route('**/static/assets/fonts/UniversNextforHSBC-*.ttf*', async route => {
            const request = route.request();
            const path = new URL(request.url()).pathname;
            requests.push({path, request});
            const fail = abort.includes(v8HoldingFonts[paths.indexOf(path)]?.[0]);
            if (!early || !fail) await gate;
            return fail ? route.abort('failed') : route.fallback();
        });

        let faces;
        try {
            const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd', {reducedMotion});
            await expect(scroll.locator('tr[data-investment-holding-detail="TSLA"]')).toBeVisible();
            await page.waitForFunction(() => !document.getElementById('investment_view_surface').style.height
                && !Array.from(document.querySelectorAll('.investment-holding-detail-reveal')).some(el => el.getAnimations().length));
            await expect.poll(() => requests.map(r => r.path).sort()).toEqual([...paths].sort());
            faces = await page.evaluateHandle(() => Array.from(document.fonts)
                .filter(face => face.family.includes('Univers Next for HSBC') && face.status !== 'unloaded')
                .sort((a, b) => a.weight.localeCompare(b.weight)));
            const states = () => faces.evaluate(list => list.map(face => [face.weight, face.status]));
            const held = v8HoldingFonts.map(([name, weight]) => [weight, early && abort.includes(name) ? 'error' : 'loading']);
            await expect.poll(states).toEqual(held);
            holdingsDiagnosticsV8.get(page).endpoints.push({phase: 'before-release', faces: await states()});
            await interact(scroll);
            expect(await states()).toEqual(held);
        } finally {
            release();
        }

        // ready resolves on both success and failure. Check the same faces and their actual network responses.
        const failed = await faces.evaluate(async list => {
            const outcomes = await Promise.allSettled(list.map(face => face.loaded));
            await document.fonts.ready;
            return list.filter((face, index) => {
                const result = outcomes[index];
                if (result.status === 'rejected') {
                    if (result.reason.name !== 'NetworkError' || face.status !== 'error') throw result.reason;
                    return true;
                }
                if (result.value !== face || face.status !== 'loaded' || !document.fonts.has(face)) {
                    throw new Error('Missing loaded Holdings face ' + face.weight);
                }
                return false;
            }).map(face => face.weight);
        });
        holdingsDiagnosticsV8.get(page).endpoints.push({
            phase: 'finished', failed, faces: await faces.evaluate(list => list.map(face => [face.weight, face.status])),
        });
        await faces.dispose();
        expect(requests.map(r => r.path).sort()).toEqual([...paths].sort());
        for (const {path, request} of requests) {
            const response = await request.response();
            const [, weight] = v8HoldingFonts[paths.indexOf(path)];
            if (failed.includes(weight)) {
                expect(response).toBeNull();
                expect(request.failure()).not.toBeNull();
            } else {
                expect(response?.status(), path).toBe(200);
                expect(request.failure()).toBeNull();
            }
        }
        if (failed.length) throw new Error('Failed held Holdings font weights: ' + failed.join(', '));
    }

    for (const early of [true, false]) {
        for (const abort of [['Regular'], ['Regular', 'Medium', 'Bold']]) {
            test(`detects ${early ? 'early' : 'delayed'} Holdings font failures (${abort.join(', ')})`, async ({page}) => {
                const attempt = withV8HoldingFonts(page, 'no-preference', async () => {
                    if (!early) await page.waitForTimeout(150);
                }, {abort, early});
                const weights = abort.length === 1 ? '400' : '400, 500 600, 700 900';
                await expect(attempt).rejects.toThrow(new RegExp('^Failed held Holdings font weights: ' + weights + '$'));
            });
        }
    }

    // Code version: v10.0.1
    // Event-only runs establish routing and receipt order. The matching
    // observed runs below independently verify the signed displacement.
    function assertHoldingInputsV10(events, deltas) {
        let index = 0;
        const next = (type, target, phase = 'held') => {
            const e = events[index++];
            if (!e?.trusted || e.type !== type || e.phase !== phase || e.target !== target) {
                throw new Error('Expected ' + type + ' on ' + target + ' during ' + phase + ': ' + JSON.stringify(events));
            }
            return e;
        };
        const down = next('pointerdown', 'divider', 'start');
        for (const dy of deltas) {
            const e = next('wheel', 'table');
            if (e.dx !== 0 || e.dy !== dy) throw new Error('Unexpected wheel vector ' + JSON.stringify(e));
            if (events[index]?.type !== 'scroll' || events[index]?.phase === 'after') {
                throw new Error('Inconclusive held scroll delivery ' + JSON.stringify(events));
            }
            next('scroll', 'table');
        }
        const up = next('pointerup', 'divider');
        if (!Number.isInteger(down.id) || up.id !== down.id || index !== events.length) {
            throw new Error('Unexpected pointer sequence ' + JSON.stringify(events));
        }
        return {receipts: deltas.length, signedTravel: 'unobserved'};
    }

    function assertObservedHoldingTravelV10(start, deltas, positions) {
        let target = start;
        if (positions.length !== deltas.length || deltas.some((dy, index) => {
            target += dy;
            return positions[index] !== target;
        })) throw new Error('Unexpected observed wheel path ' + JSON.stringify({start, deltas, positions}));
    }

    function assertHoldingIntentV10(deltas, start, clamped, limit, recovered, available) {
        if (clamped !== 0 || limit !== 0 || !(available >= start) || recovered !== (deltas.length ? 0 : start)) {
            throw new Error('Unexpected scroll ownership ' + JSON.stringify({deltas, start, clamped, limit, recovered, available}));
        }
    }

    // Position the pointer and prepare event-only evidence before pointerdown.
    // The held interval has no frame recorder, scroll probes or locator checks.
    for (const motion of ['no-preference', 'reduce']) {
        for (const [delay, wheel] of [[0, 'still'], [450, 'still'], [0, '1px'], [450, 'round trip']]) {
            test(`checks font release without held layout reads (${motion}, ${delay}, ${wheel})`, async ({page}) => {
                const bar = page.locator('#investment_section_resizer');
                const deltas = wheel === 'still' ? [] : wheel === '1px' ? [-1] : [-1, 1];
                let baseline;
                let held = false;
                try {
                    await withV8HoldingFonts(page, motion, async scroll => {
                        if (deltas.length) {
                            await bar.press('Home');
                            await expect(bar).toHaveAttribute('aria-valuenow', await bar.getAttribute('aria-valuemin'));
                        }
                        await bar.hover();
                        baseline = await scroll.evaluate(el => {
                            const box = el.getBoundingClientRect();
                            const divider = document.getElementById('investment_section_resizer');
                            const events = [];
                            let phase = 'start';
                            const controller = new AbortController();
                            let receipts = 0;
                            let complete;
                            let interrupted = false;
                            // Wait for delivery before sending another command. The test
                            // timeout bounds a missing receipt. No scroll offset is read.
                            window.waitHoldingReceiptV10 = count => {
                                if (interrupted || receipts >= count) return;
                                return new Promise(resolve => { complete = resolve; });
                            };
                            const record = e => {
                                if (e.type === 'lostpointercapture' && phase === 'after') return;
                                if (e.type === 'scroll' && (phase !== 'held' || e.target !== el)) return;
                                const hit = e.composedPath();
                                const target = hit.includes(divider) ? 'divider' : hit.includes(el) ? 'table' : 'outside';
                                events.push({type: e.type, trusted: e.isTrusted, target, phase,
                                    id: e.pointerId, dx: e.deltaX, dy: e.deltaY});
                                if (e.type === 'scroll') receipts++;
                                if ((e.type === 'wheel' && target !== 'table')
                                    || e.type === 'pointercancel' || e.type === 'lostpointercapture') interrupted = true;
                                if (e.type === 'scroll' || interrupted) {
                                    complete?.();
                                    complete = undefined;
                                }
                                if (e.type === 'pointerdown') phase = 'held';
                                if (e.type === 'pointerup') phase = 'after';
                            };
                            for (const type of ['pointerdown', 'pointerup', 'wheel', 'scroll', 'pointercancel', 'lostpointercapture']) {
                                window.addEventListener(type, record, {passive: true, capture: true, signal: controller.signal});
                            }
                            window.finishHoldingInputsV10 = () => {
                                controller.abort();
                                delete window.finishHoldingInputsV10;
                                delete window.waitHoldingReceiptV10;
                                return events;
                            };
                            return {y: el.scrollTop, outer: el.closest('.investment-workspace-header').scrollTop,
                                height: document.querySelector('.investment-report-card').getBoundingClientRect().height,
                                point: [box.left + 24, box.bottom - 23]};
                        });
                        expect(baseline.y).toBeGreaterThan(120);
                        await page.mouse.down();
                        held = true;
                        if (deltas.length) await page.mouse.move(...baseline.point);
                        for (const [index, dy] of deltas.entries()) {
                            await page.mouse.wheel(0, dy);
                            await renderWithoutReadingV9(page);
                            await page.evaluate(count => window.waitHoldingReceiptV10(count), index + 1);
                        }
                        await renderWithoutReadingV9(page);
                    });
                    if (delay) await page.waitForTimeout(delay);
                    else await renderWithoutReadingV9(page);
                } finally {
                    if (held) await page.mouse.up();
                }
                const target = baseline.y + deltas.reduce((a, b) => a + b, 0);
                for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(target);
                await expect(bar).not.toHaveClass(/is-resizing/);
                const events = await page.evaluate(() => window.finishHoldingInputsV10());
                const endpoint = {baseline, events, wheel, motion, delay};
                holdingsDiagnosticsV8.get(page).endpoints.push(endpoint);
                endpoint.routing = assertHoldingInputsV10(events, deltas);
                expect(await bar.evaluate(el => [
                    document.querySelector('.investment-report-card').getBoundingClientRect().height,
                    Number(el.getAttribute('aria-valuenow')),
                    document.querySelector('#investment_holdings_panel .investment-holdings-table-scroll')
                        .closest('.investment-workspace-header').scrollTop,
                ])).toEqual([baseline.height, Math.round(baseline.height), baseline.outer]);

                // Only after release, collapse the available travel and restore it.
                // A real wheel round trip leaves follow off even at the original y.
                const scroll = page.locator(holdingsScroll);
                const range = () => scroll.evaluate(el => el.scrollHeight - el.clientHeight);
                await page.setViewportSize({width: 836, height: deltas.length ? 3_200 : 2_800});
                await expect.poll(range).toBe(0);
                const clamped = await settledHoldings(page, 'TSLA');
                for (const frame of clamped) expect([frame.top, frame.max]).toEqual([0, 0]);
                await page.setViewportSize({width: 836, height: 1_230});
                await expect.poll(range).toBeGreaterThanOrEqual(baseline.y);
                const restored = await settledHoldings(page, 'TSLA');
                holdingsDiagnosticsV8.get(page).endpoints.push({clamped, restored});
                for (const frame of restored) {
                    assertHoldingIntentV10(deltas, baseline.y, clamped.at(-1).top, clamped.at(-1).max, frame.top, frame.max);
                }
            });
        }
    }

    async function expectV8HeldFrames(scroll, top) {
        const samples = await scroll.evaluate(async el => {
            const result = [];
            const card = document.querySelector('.investment-report-card');
            for (let i = 0; i < 4; i++) {
                await new Promise(requestAnimationFrame);
                result.push([el.scrollTop, el.clientHeight, el.scrollHeight, card.getBoundingClientRect().height]);
            }
            return result;
        });
        expect(samples[0][0]).toBe(top);
        for (const sample of samples) expect(sample).toEqual(samples[0]);
    }

    for (const reducedMotion of ['no-preference', 'reduce']) {
        for (const [before, after, wheel] of [
            [0, 0], [0, 450], [150, 0], [150, 450], ['frames', 0], ['frames', 450],
            ['frames', 0, '1px'], ['frames', 450, 'round trip'],
        ]) {
            const label = [before, after, wheel || 'stationary', reducedMotion].join(', ');
            test(`holds the TSLA divider through local font loading at 836px (${label})`, async ({page}) => {
                const bar = page.locator('#investment_section_resizer');
                const scroll = page.locator(holdingsScroll);
                const range = () => scroll.evaluate(el => el.scrollHeight - el.clientHeight);
                let start;
                let target;
                let pressed = false;
                let pointer;
                try {
                    await withV8HoldingFonts(page, reducedMotion, async () => {
                        // At the lower stop we can move into the table without changing the split.
                        if (wheel) {
                            await bar.press('Home');
                            await expect(bar).toHaveAttribute('aria-valuenow', await bar.getAttribute('aria-valuemin'));
                        }
                        await bar.hover();
                        start = await scroll.evaluate(el => el.scrollTop);
                        expect(start).toBeGreaterThan(120);
                        target = wheel === '1px' ? start - 1 : start;
                        pointer = await bar.evaluateHandle(el => {
                            const events = [];
                            const record = e => events.push({trusted: e.isTrusted, y: e.clientY});
                            el.addEventListener('pointerdown', record, {once: true, capture: true});
                            window.addEventListener('pointerup', record, {once: true, capture: true});
                            return events;
                        });
                        if (before === 'frames') await startV8Frames(page);
                        await page.mouse.down();
                        pressed = true;
                        await expect(bar).toHaveClass(/is-resizing/);
                        await checkpointV9(page, 'press', {y: start});
                        if (wheel) {
                            const deltas = wheel === 'round trip' ? [-1, 1] : [-1];
                            const positions = [];
                            holdingsDiagnosticsV8.get(page).endpoints.push({
                                start, deltas, positions, wheel, motion: reducedMotion, delay: after,
                            });
                            let from = start;
                            for (const dy of deltas) {
                                await trackedWheelV9(page, scroll, from, dy);
                                positions.push(await scroll.evaluate(el => el.scrollTop));
                                from += dy;
                            }
                            assertObservedHoldingTravelV10(start, deltas, positions);
                            await expect(bar).toHaveAttribute('aria-valuenow', await bar.getAttribute('aria-valuemin'));
                        }
                        // Keep the timed reproduction independent of the frame recorder.
                        if (before === 'frames') {
                            await expectV8HeldFrames(scroll, target);
                            await checkpointV9(page, 'current', {y: target});
                            await page.evaluate(() => window.holdingsFramesV9.mark('font release'));
                        } else if (before) await page.waitForTimeout(before);
                    });
                    if (before === 'frames') {
                        await checkpointV9(page, 'font release', {y: target});
                        await page.evaluate(() => window.holdingsFramesV9.mark('font ready'));
                    }
                    for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(target);
                    await checkpointV9(page, 'font ready', {y: target});
                    if (after) await page.waitForTimeout(after);
                    await expect(bar).toHaveClass(/is-resizing/);
                    expect(await scroll.evaluate(el => el.scrollTop)).toBe(target);
                } finally {
                    if (pressed) await page.mouse.up();
                }
                await expect(bar).not.toHaveClass(/is-resizing/);
                const events = await pointer.jsonValue();
                holdingsDiagnosticsV8.get(page).endpoints.push({start, target, events, released: await scroll.evaluate(el => el.scrollTop)});
                await pointer.dispose();
                expect(events.map(event => event.trusted)).toEqual([true, true]);
                if (!wheel) expect(events[1].y).toBe(events[0].y);
                for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(target);
                if (before === 'frames') {
                    await checkpointV9(page, 'release', {y: target});
                    const frames = (await finishV8Frames(page)).filter(sample => sample.event === 'frame');
                    expect(frames.length).toBeGreaterThanOrEqual(8);
                    for (const frame of frames) {
                        expect([start, target, ...(wheel ? [start - 1] : [])], JSON.stringify(frame)).toContain(frame.y);
                    }
                }

                await page.setViewportSize({width: 836, height: wheel ? 3_200 : 2_800});
                await expect.poll(range).toBe(0);
                for (const frame of await settledHoldings(page, 'TSLA')) {
                    expect(frame.max).toBe(0);
                    expect(frame.top).toBe(0);
                }
                await page.setViewportSize({width: 836, height: 1_230});
                await expect.poll(range).toBeGreaterThanOrEqual(start);
                for (const frame of await settledHoldings(page, 'TSLA')) {
                    expect(frame.top).toBe(wheel ? 0 : start);
                    if (!wheel) expect(Math.min(frame.gap, frame.below)).toBeGreaterThanOrEqual(-1);
                }
            });
        }
    }
});
