/* Code version: v1.4.12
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
    // Releasing the temporary surface height queues a splitter reflow that
    // can reveal DRAM again. Let it finish before the one manual scroll.
    await expect.poll(() => page.evaluate(async () => {
        const surface = document.querySelector('#investment_view_surface');
        const detail = surface.querySelector('tr[data-investment-holding-detail="DRAM"]');
        const reveal = detail?.querySelector('.investment-holding-detail-reveal');
        const canvas = detail?.querySelector('.investment-stock-details-price-chart-canvas');
        const ready = () => !surface.style.height && !surface.style.overflow
            && canvas?.isConnected && window.Chart?.getChart(canvas)
            && reveal?.getAnimations().length === 0;
        if (!ready()) return false;
        const height = detail.getBoundingClientRect().height;
        for (let frame = 0; frame < 2; frame++) {
            await new Promise(requestAnimationFrame);
            if (!ready() || detail.getBoundingClientRect().height !== height) return false;
        }
        return true;
    })).toBe(true);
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
