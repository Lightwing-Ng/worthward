/* Code version: v1.0.10 */
import {
    expect,
    test,
    readFile,
    openBacktestParameterOverlay,
    fixturePath,
    requireChipFallback,
    setSidebarExpanded,
    tapAtCenter,
    readPriceLogoThemeAlignment,
    recordCostDistributionGuideStrokes,
    fulfillInertPriceLiveResponse,
    mockInvestmentReadApis,
    assertCompleteStandardInvestmentExportPayload,
} from './support.mjs';
test('syncs the overview donut to the hovered 1W and 1M valuation point', async ({page}) => {
    const tradingDays = [
        '2026-06-15', '2026-06-16', '2026-06-17', '2026-06-18', '2026-06-19',
        '2026-06-22', '2026-06-23', '2026-06-24', '2026-06-25', '2026-06-26',
        '2026-06-29', '2026-06-30', '2026-07-01', '2026-07-02', '2026-07-03',
        '2026-07-06', '2026-07-07', '2026-07-08', '2026-07-09', '2026-07-10',
        '2026-07-13', '2026-07-14', '2026-07-15',
    ];
    await mockInvestmentReadApis(page, {
        transactions: [
            {broker: 'ibkr', date: '2026-06-01', type: 'buy', ticker: 'QQQ', currency: 'USD', quantity: 20, price: 100, amount: -2000},
            {broker: 'ibkr', date: '2026-06-01', type: 'buy', ticker: 'SPY', currency: 'USD', quantity: 20, price: 100, amount: -2000},
        ],
        tradingDays,
        intradayRows: (url) => {
            const ticker = String(url.searchParams.get('ticker') || '');
            const requestedDays = String(url.searchParams.get('days') || '').split(',').filter(Boolean);
            return requestedDays.flatMap((day, dayIndex) => Array.from({length: 390}, (_, minuteOffset) => {
                const totalMinutes = (9 * 60) + 30 + minuteOffset;
                const hours = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
                const minutes = String(totalMinutes % 60).padStart(2, '0');
                const close = ticker === 'QQQ'
                    ? 100 + (dayIndex * 8) + (minuteOffset * 0.5)
                    : 300 - (dayIndex * 4) - (minuteOffset * 0.4);
                return {date: `${day} ${hours}:${minutes}`, open: close, high: close, low: close, close};
            }));
        },
    });
    await page.setViewportSize({width: 919, height: 1_090});
    await page.goto('/trade/investment?view=holdings&summary=expanded');

    const moveToChartPoint = async (index) => {
        const point = await page.evaluate((pointIndex) => {
            const canvas = document.querySelector('#investmentEquityChart');
            const chart = window.Chart?.getChart(canvas);
            const element = chart?.getDatasetMeta(0)?.data?.[pointIndex];
            if (!canvas || !element) return null;
            const center = element.getCenterPoint();
            const rect = canvas.getBoundingClientRect();
            return {x: rect.left + center.x, y: rect.top + center.y};
        }, index);
        expect(point).not.toBeNull();
        await page.mouse.move(point.x, point.y);
        await expect.poll(() => page.locator(
            '[data-investment-chart-tooltip="1"] .chart-tooltip-label',
        ).evaluateAll((labels) => labels.slice(-3).map((label) => label.textContent))).toEqual([
            'Realized P&L',
            'Unrealized P&L',
            'Cumulative P&L',
        ]);
        await expect(page.locator(
            '[data-investment-chart-tooltip="1"] .chart-tooltip-label',
        ).filter({hasText: /^P&L$/})).toHaveCount(0);
        return expect.poll(() => page.locator('#investment_dummy_donut').evaluate((donut) => (
            donut.style.getPropertyValue('--portfolio-donut-fill')
        ))).not.toBe('');
    };

    for (const [range, dayCount] of [['1w', 5], ['1m', 23]]) {
        await page.locator(`label[for="investment_equity_range_${range}"]`).click();
        await expect.poll(() => page.evaluate(() => (
            window.Chart?.getChart(document.querySelector('#investmentEquityChart'))?.data?.datasets?.[0]?.data
                ?.filter(Number.isFinite).length || 0
        )), {timeout: 30_000}).toBe(dayCount * 390);
        await moveToChartPoint(0);
        const openingFill = await page.locator('#investment_dummy_donut').evaluate((donut) => (
            donut.style.getPropertyValue('--portfolio-donut-fill')
        ));
        await moveToChartPoint((dayCount * 390) - 1);
        await expect.poll(() => page.locator('#investment_dummy_donut').evaluate((donut) => (
            donut.style.getPropertyValue('--portfolio-donut-fill')
        ))).not.toBe(openingFill);
    }
});

test('shows hovered total equity in the shared blue y-axis badge across every Overview range', async ({page}) => {
    const dailyHistory = Array.from({length: 590}, (_, index) => {
        const date = new Date(Date.UTC(2025, 0, 1 + index));
        return {
            date: date.toISOString().slice(0, 10),
            close: 100 + (index * 0.1),
        };
    });
    const tradingDays = Array.from({length: 23}, (_, index) => {
        const date = new Date(Date.UTC(2026, 6, 13 + index));
        return date.toISOString().slice(0, 10);
    });
    await mockInvestmentReadApis(page, {
        transactions: [
            {broker: 'ibkr', date: '2025-01-02', type: 'buy', ticker: 'QQQ', currency: 'USD', quantity: 10, price: 100, amount: -1_000},
        ],
        tradingDays,
        priceHistoryByTicker: {QQQ: dailyHistory},
        intradayRows: (url) => String(url.searchParams.get('days') || '')
            .split(',')
            .filter(Boolean)
            .flatMap((day, dayIndex) => [
                {date: `${day} 09:30`, open: 150 + dayIndex, high: 150 + dayIndex, low: 150 + dayIndex, close: 150 + dayIndex},
                {date: `${day} 15:59`, open: 151 + dayIndex, high: 151 + dayIndex, low: 151 + dayIndex, close: 151 + dayIndex},
            ]),
    });
    await page.setViewportSize({width: 1_024, height: 863});
    await page.goto('/trade/investment?view=overview&range=1m');

    const waitForRenderedRange = async (range) => {
        if (range === '1w' || range === '1m') {
            await expect.poll(() => page.evaluate(() => (
                window.Chart?.getChart(document.querySelector('#investmentEquityChart'))
                    ?.data?.datasets?.[0]?.data?.filter(Number.isFinite).length || 0
            )), {timeout: 30_000}).toBe((range === '1w' ? 5 : 23) * 390);
            return;
        }
        const firstDate = {
            '3m': '2026-05-13',
            ytd: '2026-01-01',
            '1y': '2025-08-13',
            max: '2025-01-02',
        }[range];
        const expectedDates = dailyHistory
            .filter(({date}) => date >= firstDate)
            .map(({date}) => date);
        await expect.poll(() => page.evaluate(() => {
            const chart = window.Chart?.getChart(document.querySelector('#investmentEquityChart'));
            return {
                dates: chart?.data?.rawLabels || [],
                finitePoints: chart?.data?.datasets?.[0]?.data?.filter(Number.isFinite).length || 0,
            };
        }), {timeout: 30_000}).toEqual({dates: expectedDates, finitePoints: expectedDates.length});
    };
    await waitForRenderedRange('1m');

    for (const range of ['1w', '1m', '3m', 'ytd', '1y', 'max']) {
        await page.locator(`label[for="investment_equity_range_${range}"]`).click();
        await expect(page.locator(`#investment_equity_range_${range}`)).toBeChecked();
        await waitForRenderedRange(range);

        const readBadge = () => page.evaluate(() => {
            const canvas = document.querySelector('#investmentEquityChart');
            const chart = window.Chart?.getChart(canvas);
            const dataset = chart?.data?.datasets?.[0]?.data || [];
            const finiteIndexes = dataset
                .map((value, index) => Number.isFinite(value) ? index : -1)
                .filter((index) => index >= 0);
            const index = finiteIndexes[Math.floor(finiteIndexes.length / 2)];
            const point = chart?.getDatasetMeta(0)?.data?.[index];
            if (!canvas || !chart || !Number.isInteger(index) || !point) return null;
            const center = point.getCenterPoint();
            chart.setActiveElements([{datasetIndex: 0, index}]);
            chart.tooltip?.setActiveElements(
                [{datasetIndex: 0, index}],
                {x: center.x, y: center.y},
            );
            chart.update('none');
            const bounds = chart._activeInvestmentEquityGuideBounds;
            const horizontalGuide = chart._activeInvestmentEquityHorizontalGuideBounds;
            const equity = Number(dataset[index]);
            if (!bounds || !horizontalGuide || !Number.isFinite(equity)) return null;
            return {
                allocationBadgeRadius: getComputedStyle(canvas)
                    .getPropertyValue('--investment-holdings-allocation-badge-radius').trim(),
                badgeCoversAxis: bounds.badgeLeft < chart.chartArea.left
                    && bounds.badgeRight > chart.chartArea.left - 4,
                badgeWithinCanvas: bounds.badgeLeft >= 0 && bounds.badgeRight <= canvas.clientWidth,
                equityDelta: Math.abs(bounds.equity - equity),
                formattedEquity: bounds.formattedEquity,
                expectedFormattedEquity: new Intl.NumberFormat('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                }).format(equity),
                horizontalGuideSpansPlot: horizontalGuide.left === chart.chartArea.left
                    && horizontalGuide.right === chart.chartArea.right,
                horizontalGuideYDelta: Math.abs(
                    horizontalGuide.y - chart.scales.y.getPixelForValue(equity),
                ),
                yDelta: Math.abs(bounds.y - chart.scales.y.getPixelForValue(equity)),
                yWithinPlot: bounds.y >= chart.chartArea.top && bounds.y <= chart.chartArea.bottom,
            };
        });
        let badge = null;
        await expect.poll(async () => {
            badge = await readBadge();
            return badge;
        }, {timeout: 30_000}).not.toBeNull();
        expect(badge).toEqual({
            allocationBadgeRadius: '2px',
            badgeCoversAxis: true,
            badgeWithinCanvas: true,
            equityDelta: 0,
            formattedEquity: badge?.expectedFormattedEquity,
            expectedFormattedEquity: badge?.expectedFormattedEquity,
            horizontalGuideSpansPlot: true,
            horizontalGuideYDelta: 0,
            yDelta: 0,
            yWithinPlot: true,
        });
    }
});

test('reuses Frosted Glass Overview Tooltip DOM on one valuation point', async ({page}) => {
    await mockInvestmentReadApis(page, {
        transactions: [
            {broker: 'ibkr', date: '2026-06-01', type: 'buy', ticker: 'QQQ', currency: 'USD', quantity: 1, price: 100, amount: -100},
        ],
        priceHistoryByTicker: {
            QQQ: [{date: '2026-06-01', close: 100}],
        },
    });
    await page.goto('/trade/investment?view=holdings&summary=expanded');
    await expect(page.locator('#workspace_modal_overlay')).toBeHidden();
    const canvas = page.locator('#investmentEquityChart');
    const tooltip = page.locator('[data-investment-chart-tooltip="1"]');
    await expect(canvas).toHaveAttribute('data-investment-chart-ready', '1');
    await canvas.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    const readPoint = () => canvas.evaluate((node) => {
        const chart = window.Chart?.getChart(node);
        const element = chart?.getDatasetMeta(0)?.data?.[0];
        if (!element || !chart.width || !chart.height) return null;
        const center = element.getCenterPoint();
        const rect = node.getBoundingClientRect();
        const x = rect.left + center.x * rect.width / chart.width;
        const y = rect.top + center.y * rect.height / chart.height;
        return document.elementFromPoint(x, y) === node ? {x, y} : null;
    });
    let point = null;
    await expect.poll(async () => {
        point = await readPoint();
        if (!point) return false;
        await page.mouse.move(point.x, point.y);
        return (await tooltip.count()) > 0 && (await tooltip.getAttribute('class'))?.includes('is-visible');
    }).toBe(true);
    await expect(tooltip).toHaveClass(/is-visible/);
    const hoverLine = page.locator('#investment_equity_chart [data-investment-equity-hover-line]');
    const hoverDateLabel = page.locator('#investment_equity_chart [data-investment-equity-hover-date-label]');
    await expect(hoverLine).toHaveClass(/is-visible/);
    await expect(hoverDateLabel).toHaveClass(/is-visible/);
    await expect(hoverDateLabel.locator('[data-investment-hover-date-line="primary"]')).toHaveText('1 Jun');
    await expect(hoverDateLabel.locator('[data-investment-hover-date-line="secondary"]')).toHaveText('2026');
    const expectedFontFamily = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    await expect.poll(() => hoverDateLabel.evaluate((element) => {
        const style = getComputedStyle(element);
        const axis = window.Chart?.getChart(document.querySelector('#investmentEquityChart'))
            ?.options?.plugins?.investmentXAxisLabels || {};
        return {
            axisFontFamily: axis.fontFamily,
            axisFontSize: `${axis.fontSize}px`,
            axisFontWeight: String(axis.fontWeight),
            axisLineHeight: `${axis.lineHeight}px`,
            backgroundColor: style.backgroundColor,
            color: style.color,
            fontFamily: style.fontFamily,
            fontSize: style.fontSize,
            fontWeight: style.fontWeight,
            lineHeight: style.lineHeight,
            minWidth: style.minWidth,
            textAlign: style.textAlign,
        };
    })).toMatchObject({
        axisFontFamily: expectedFontFamily,
        axisFontSize: '12px',
        axisFontWeight: '400',
        axisLineHeight: '10px',
        backgroundColor: 'rgb(0, 85, 204)',
        color: 'rgb(255, 255, 255)',
        fontFamily: expectedFontFamily,
        fontSize: '12px',
        fontWeight: '400',
        lineHeight: '10px',
        minWidth: '42px',
        textAlign: 'center',
    });

    await expect(tooltip).toHaveAttribute('data-investment-pnl-state', 'ready');
    await page.evaluate(async () => {
        // Let the settled P&L tooltip finish its positioning draw first.
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const chart = window.Chart?.getChart(document.querySelector('#investmentEquityChart'));
        if (!chart) return;
        const originalUpdate = chart.update.bind(chart);
        const originalDraw = chart.draw.bind(chart);
        const calls = {draw: 0, update: 0};
        chart.update = (...args) => {
            calls.update += 1;
            return originalUpdate(...args);
        };
        chart.draw = (...args) => {
            calls.draw += 1;
            return originalDraw(...args);
        };
        window.__investmentSamePointHoverCalls = () => ({...calls});
        window.__restoreInvestmentSamePointHoverCalls = () => {
            chart.update = originalUpdate;
            chart.draw = originalDraw;
        };
    });
    for (const offset of [1, 2, 3]) {
        await page.mouse.move(point.x + offset, point.y);
    }
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.__investmentSamePointHoverCalls?.())).toEqual({
        draw: 0,
        update: 0,
    });
    await page.evaluate(() => window.__restoreInvestmentSamePointHoverCalls?.());
    expect(await tooltip.locator('.chart-tooltip-label').evaluateAll((labels) => (
        labels.slice(-3).map((label) => label.textContent)
    ))).toEqual([
        'Realized P&L',
        'Unrealized P&L',
        'Cumulative P&L',
    ]);
    await expect(tooltip.locator('.chart-tooltip-label').filter({hasText: /^P&L$/})).toHaveCount(0);
    await expect.poll(() => tooltip.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
            backdropFilter: style.backdropFilter || style.webkitBackdropFilter,
            transform: style.transform,
            willChange: style.willChange,
        };
    })).toMatchObject({
        backdropFilter: expect.stringContaining('blur'),
        transform: expect.not.stringMatching(/^none$/),
        willChange: expect.stringContaining('transform'),
    });

    await page.evaluate(() => {
        const list = document.querySelector('[data-investment-chart-tooltip="1"] .chart-tooltip-list');
        let mutationCount = 0;
        const observer = new MutationObserver((records) => {
            mutationCount += records.length;
        });
        observer.observe(list, {childList: true});
        window.__investmentTooltipMutationCount = () => mutationCount;
    });
    for (const offset of [-3, -1, 1, 3]) {
        await page.mouse.move(point.x + offset, point.y);
    }
    await page.waitForTimeout(100);
    await expect.poll(() => page.evaluate(() => (
        window.__investmentTooltipMutationCount?.() || 0
    ))).toBeLessThan(2);

    await page.mouse.move(0, 0);
    await expect(hoverLine).not.toHaveClass(/is-visible/);
    await expect(hoverDateLabel).not.toHaveClass(/is-visible/);
    await page.evaluate(() => {
        const chart = window.Chart?.getChart(document.querySelector('#investmentEquityChart'));
        if (!chart) return;
        const originalUpdate = chart.update.bind(chart);
        const originalDraw = chart.draw.bind(chart);
        const calls = {draw: 0, update: 0};
        chart.update = (...args) => {
            calls.update += 1;
            return originalUpdate(...args);
        };
        chart.draw = (...args) => {
            calls.draw += 1;
            return originalDraw(...args);
        };
        window.__investmentHoverChartCalls = () => ({...calls});
    });
    await page.locator('#investment_history tr[data-investment-history-row]').first().hover();
    await expect.poll(() => page.evaluate(() => (
        window.__investmentHoverChartCalls?.() || {draw: 0, update: 0}
    ))).toMatchObject({
        draw: expect.any(Number),
        update: 0,
    });
    await expect.poll(() => page.evaluate(() => (
        window.__investmentHoverChartCalls?.().draw || 0
    ))).toBeGreaterThan(0);
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => (
        window.__investmentHoverChartCalls?.().draw || 0
    ))).toBeLessThanOrEqual(2);
    await expect.poll(() => page.locator(
        '#investment_history tr[data-investment-history-row].is-metric-hover-target',
    ).first().evaluate((row) => getComputedStyle(row).animationName)).toBe('none');

    for (const range of ['3m', 'ytd', '1y', 'max']) {
        await page.locator(`label[for="investment_equity_range_${range}"]`).click();
        const readLastPoint = () => page.evaluate(() => {
            const canvas = document.querySelector('#investmentEquityChart');
            const chart = window.Chart?.getChart(canvas);
            const elements = chart?.getDatasetMeta(0)?.data || [];
            const element = elements[elements.length - 1];
            if (!canvas || !element) return null;
            const center = element.getCenterPoint();
            const rect = canvas.getBoundingClientRect();
            return {x: rect.left + center.x, y: rect.top + center.y};
        });
        await expect.poll(readLastPoint).not.toBeNull();
        const lastPoint = await readLastPoint();
        await page.mouse.move(lastPoint.x, lastPoint.y);
        await expect.poll(() => tooltip.locator('.chart-tooltip-label').evaluateAll((labels) => (
            labels.slice(-3).map((label) => label.textContent)
        ))).toEqual([
            'Realized P&L',
            'Unrealized P&L',
            'Cumulative P&L',
        ]);
    }
});

test('keeps verified unrealized tooltip P&L when a closed ticker lacks realized coverage', async ({page}) => {
    await mockInvestmentReadApis(page, {
        transactions: [
            {broker: 'ibkr', date: '2026-05-01', type: 'buy', ticker: 'QQQ', currency: 'USD', quantity: 10, price: 100, amount: -1000},
            {broker: 'ibkr', date: '2026-05-01', type: 'buy', ticker: 'OLD', currency: 'USD', quantity: 1, price: 10, amount: -10},
            {broker: 'ibkr', date: '2026-06-01', type: 'sell', ticker: 'OLD', currency: 'USD', quantity: 1, price: 12, amount: 12},
        ],
        summary: {security_transfer_reconciliation: {pnl_unavailable_tickers: ['OLD'], pnl_unavailable_reason: 'cost_basis_unverified'}},
        priceHistoryByTicker: {
            QQQ: [{date: '2026-05-01', close: 100}, {date: '2026-06-01', close: 120}, {date: '2026-08-01', close: 130}],
            OLD: [{date: '2026-05-01', close: 10}, {date: '2026-06-01', close: 12}],
        },
    });
    await page.goto('/trade/investment?view=overview&range=max');
    await expect.poll(() => page.evaluate(() => {
        const chart = window.Chart?.getChart(document.querySelector('#investmentEquityChart'));
        return chart?.data.labels.findIndex((date) => String(date).startsWith('2026-06-01')) ?? -1;
    })).toBeGreaterThanOrEqual(0);
    await page.evaluate(() => {
        const chart = window.Chart.getChart(document.querySelector('#investmentEquityChart'));
        const index = chart.data.labels.findIndex((date) => String(date).startsWith('2026-06-01'));
        const point = chart.getDatasetMeta(0).data[index];
        chart.setActiveElements([{datasetIndex: 0, index}]);
        chart.tooltip.setActiveElements([{datasetIndex: 0, index}], {x: point.x, y: point.y});
        chart.update('none');
    });
    const tooltip = page.locator('[data-investment-chart-tooltip="1"]');
    await expect(tooltip).toHaveAttribute('data-investment-pnl-state', 'ready');
    await expect(tooltip.locator('[data-investment-tooltip-pnl="realizedPnl"] .chart-tooltip-value')).toHaveText('Unavailable');
    await expect(tooltip.locator('[data-investment-tooltip-pnl="unrealizedPnl"] .chart-tooltip-value')).toHaveText('200.00');
    await expect(tooltip.locator('[data-investment-tooltip-pnl="cumulativePnl"] .chart-tooltip-value')).toHaveText('Unavailable');
    await expect(page.locator('.investment-report-card').first()).toHaveCSS('padding-bottom', '0px');
});

test('keeps current broker snapshots out of historical Overview hover P&L', async ({page}) => {
    await mockInvestmentReadApis(page, {
        transactions: [
            {
                broker: 'ibkr',
                account: 'IBKR-TEST',
                date: '2026-05-01',
                type: 'buy',
                ticker: 'QQQ',
                currency: 'USD',
                quantity: 10,
                price: 100,
                amount: -1_000,
            },
            {
                broker: 'ibkr',
                account: 'IBKR-TEST',
                date: '2026-07-01',
                type: 'sell',
                ticker: 'QQQ',
                currency: 'USD',
                quantity: 5,
                price: 120,
                amount: 600,
            },
        ],
        priceHistoryByTicker: {
            QQQ: [
                {date: '2026-05-01', close: 100},
                {date: '2026-06-01', close: 110},
                {date: '2026-07-01', close: 120},
                {date: '2026-08-01', close: 150},
            ],
        },
        brokerSummaries: {
            ibkr: {
                broker: 'ibkr',
                account_id: 'IBKR-TEST',
                performance_snapshot_authoritative: true,
                performance_snapshot_as_of: '2026-08-01',
                performance_snapshot: {
                    QQQ: {currency: 'USD', realized_total: '999'},
                },
                position_snapshot_authoritative: true,
                position_snapshot_as_of: '2026-08-01',
                position_snapshot: {
                    QQQ: {
                        quantity: '5',
                        cost_basis_status: 'known',
                        cost_price: '80',
                        market_value: '750',
                        last_price: '150',
                    },
                },
            },
        },
    });
    await page.goto('/trade/investment?view=overview&range=max');
    await expect.poll(() => page.evaluate(() => {
        const chart = window.Chart?.getChart(document.querySelector('#investmentEquityChart'));
        return chart?.data.labels.findIndex((date) => String(date).startsWith('2026-06-01')) ?? -1;
    })).toBeGreaterThanOrEqual(0);
    await page.evaluate(() => {
        const chart = window.Chart.getChart(document.querySelector('#investmentEquityChart'));
        const index = chart.data.labels.findIndex((date) => String(date).startsWith('2026-06-01'));
        const point = chart.getDatasetMeta(0).data[index];
        chart.setActiveElements([{datasetIndex: 0, index}]);
        chart.tooltip.setActiveElements([{datasetIndex: 0, index}], {x: point.x, y: point.y});
        chart.update('none');
    });

    const tooltip = page.locator('[data-investment-chart-tooltip="1"]');
    await expect(tooltip).toHaveAttribute('data-investment-pnl-state', 'ready');
    await expect(
        tooltip.locator('[data-investment-tooltip-pnl="realizedPnl"] .chart-tooltip-value'),
    ).toHaveText('0.00');
    await expect(
        tooltip.locator('[data-investment-tooltip-pnl="unrealizedPnl"] .chart-tooltip-value'),
    ).toHaveText('100.00');
    await expect(
        tooltip.locator('[data-investment-tooltip-pnl="cumulativePnl"] .chart-tooltip-value'),
    ).toHaveText('100.00');
});

test('reconciles undated realized adjustments at the closed-market Holdings endpoint', async ({page}) => {
    await page.clock.setFixedTime(new Date('2026-12-06T08:00:00Z'));
    const scope = {broker: 'longbridge_hk', account: 'H99999999', ticker: 'QQQ', currency: 'USD'};
    await mockInvestmentReadApis(page, {
        brokers: [scope.broker],
        transactions: [
            {...scope, ledger_no: 1, date: '2026-11-02', type: 'buy', quantity: 10, price: 100, amount: -1_000},
            {...scope, ledger_no: 2, date: '2026-11-09', type: 'sell', quantity: 5, price: 105, amount: 525},
            {...scope, ledger_no: 3, date: '2026-11-16', type: 'sell', quantity: 5, price: 120, amount: 600},
            {...scope, ledger_no: 4, date: '2026-11-16', type: 'dividend', amount: 25},
            {...scope, ledger_no: 5, date: '2026-12-04', type: 'buy', ticker: 'SPY', quantity: 1, price: 150, amount: -150},
        ],
        priceHistoryByTicker: {QQQ: [
            {date: '2026-11-02', close: 100}, {date: '2026-11-09', close: 105}, {date: '2026-11-16', close: 120},
            {date: '2026-12-04', close: 150},
        ], SPY: [{date: '2026-12-04', close: 150}]},
        intradayRows: () => [],
        brokerSummaries: {[scope.broker]: {
            broker: scope.broker,
            account: scope.account,
            performance_snapshot_authoritative: true,
            performance_snapshot: {QQQ: {
                currency: 'USD', realized_total: '123.45', realized_total_includes_nonperformance: true,
                calibration_source: 'user_confirmed_broker_performance_calibration', unrealized_total: '0',
            }},
        }},
    });
    await page.goto('/trade/investment?view=holdings&summary=expanded&summary-range=3m');
    await expect(page.locator('#workspace_modal_overlay')).toBeHidden();
    await expect(page.locator('#investmentEquityChart')).toHaveAttribute('data-investment-chart-ready', '1');
    const tooltip = page.locator('[data-investment-chart-tooltip="1"]');
    const tooltipValue = (key) => tooltip.locator(`[data-investment-tooltip-pnl="${key}"] .chart-tooltip-value`);
    async function hoverDate(date) {
        await expect.poll(() => page.evaluate((day) => (
            window.Chart?.getChart(document.getElementById('investmentEquityChart'))
                ?.data.labels.findIndex((label) => String(label).startsWith(day)) ?? -1
        ), date)).toBeGreaterThanOrEqual(0);
        const pointLocation = await page.evaluate((day) => {
            const chart = window.Chart.getChart(document.getElementById('investmentEquityChart'));
            const index = chart.data.labels.findIndex((label) => String(label).startsWith(day));
            const point = chart.getDatasetMeta(0).data[index];
            const canvas = chart.canvas.getBoundingClientRect();
            return {x: canvas.left + point.x, y: canvas.top + point.y};
        }, date);
        await page.mouse.move(pointLocation.x, pointLocation.y);
        await expect(tooltip).toHaveAttribute('data-investment-pnl-state', 'ready');
    }

    const realizedLabel = tooltip.locator('[data-investment-tooltip-pnl="realizedPnl"] .chart-tooltip-label');
    await hoverDate('2026-11-09');
    await expect(realizedLabel).toHaveText('Realized P&L (ledger)');
    await expect(tooltipValue('realizedPnl')).toHaveText('25.00');
    await expect(tooltipValue('cumulativePnl')).toHaveText('50.00');

    await hoverDate('2026-11-16');
    await expect(realizedLabel).toHaveText('Realized P&L');
    await expect(tooltipValue('realizedPnl')).toHaveText('123.45');
    await expect(tooltipValue('cumulativePnl')).toHaveText('123.45');

    await hoverDate('2026-12-04');
    await expect(page.locator('[data-investment-live-field="summary_realized_pnl"]')).toHaveText('123.45');
    await expect(tooltipValue('realizedPnl')).toHaveText('123.45');
    await expect(tooltipValue('unrealizedPnl')).toHaveText('0.00');
    await expect(tooltipValue('cumulativePnl')).toHaveText('123.45');
});

test('Overview hover recognizes timed sales during the session and date-only sales at the next opening', async ({page}) => {
    await page.clock.setFixedTime(new Date('2026-11-22T18:00:00Z'));
    const scope = {broker: 'ibkr', account: 'TEST-001', ticker: 'QQQ', currency: 'USD'};
    const tradingDays = Array.from({length: 35}, (_, index) => new Date(Date.UTC(2026, 9, 19 + index)))
        .filter((date) => date.getUTCDay() !== 0 && date.getUTCDay() !== 6)
        .map((date) => date.toISOString().slice(0, 10));
    await mockInvestmentReadApis(page, {
        tradingDays,
        transactions: [
            {...scope, ledger_no: 1, date: '2026-10-19', type: 'buy', quantity: 10, price: 100, amount: -1_000},
            {
                ...scope, ledger_no: 2, date: '2026-11-18', datetime: '2026-11-18 10:15:00',
                source: {datetime_precision: 'second', source_has_intraday_timestamp: true},
                type: 'sell', quantity: 4, price: 120, amount: 480,
            },
            {
                ...scope, ledger_no: 3, date: '2026-11-18', datetime: '2026-11-18 20:00:00',
                source: {datetime_precision: 'day', source_has_intraday_timestamp: false},
                type: 'sell', quantity: 3, price: 130, amount: 390,
            },
        ],
        priceHistoryByTicker: {QQQ: tradingDays.map((date) => ({date, close: 120}))},
        intradayRows: (url) => String(url.searchParams.get('days') || '').split(',').filter(Boolean)
            .map((day) => ({date: `${day} 09:30`, open: 120, high: 120, low: 120, close: 120})),
    });
    await page.setViewportSize({width: 1_440, height: 960});
    await page.goto('/trade/investment?view=holdings&summary=expanded&summary-range=1m');
    await expect(page.locator('#workspace_modal_overlay')).toBeHidden();
    await expect.poll(() => page.locator('#investment_view_surface').evaluate((surface) => ({
        height: surface.style.height,
        overflow: surface.style.overflow,
    }))).toEqual({height: '', overflow: ''});
    await expect(page.locator('#investmentEquityChart')).toHaveAttribute('data-investment-chart-ready', '1');
    const tooltip = page.locator('[data-investment-chart-tooltip="1"]');
    async function checkPnl(minute, expectedDay, values) {
        await expect.poll(() => page.evaluate((key) => (
            window.Chart?.getChart(document.getElementById('investmentEquityChart'))
                ?.data.labels.includes(key) ?? false
        ), minute)).toBe(true);
        const pointer = await page.evaluate((key) => {
            const chart = window.Chart.getChart(document.getElementById('investmentEquityChart'));
            const index = chart.data.labels.indexOf(key);
            const point = chart.getDatasetMeta(0).data[index];
            const canvas = chart.canvas.getBoundingClientRect();
            return {x: canvas.left + point.x, y: canvas.top + point.y};
        }, minute);
        await page.mouse.move(pointer.x, pointer.y);
        await expect(tooltip.locator('.chart-tooltip-date')).toContainText(expectedDay);
        await expect(tooltip).toHaveAttribute('data-investment-pnl-state', 'ready');
        for (const [key, value] of Object.entries(values)) {
            await expect(tooltip.locator(`[data-investment-tooltip-pnl="${key}"] .chart-tooltip-value`))
                .toHaveText(value);
        }
    }

    await checkPnl('2026-11-18 10:00', '18 Nov 2026', {
        realizedPnl: '0.00', unrealizedPnl: '200.00', cumulativePnl: '200.00',
    });
    await checkPnl('2026-11-18 12:00', '18 Nov 2026', {
        realizedPnl: '80.00', unrealizedPnl: '120.00', cumulativePnl: '200.00',
    });
    await checkPnl('2026-11-19 12:00', '19 Nov 2026', {
        realizedPnl: '170.00', unrealizedPnl: '60.00', cumulativePnl: '230.00',
    });
});

test('serves cached 3M historical P&L immediately across back-and-forth summary chart hovers', async ({page}) => {
    await page.clock.setFixedTime(new Date('2026-08-03T18:00:00Z'));
    await mockInvestmentReadApis(page, {
        transactions: [
            {broker: 'ibkr', ledger_no: 1, date: '2026-05-01', type: 'buy', ticker: 'QQQ', currency: 'USD', quantity: 10, price: 100, amount: -1_000},
            {broker: 'ibkr', ledger_no: 2, date: '2026-06-01', type: 'sell', ticker: 'QQQ', currency: 'USD', quantity: 2, price: 120, amount: 240},
        ],
        priceHistoryByTicker: {
            QQQ: [
                {date: '2026-05-01', close: 105},
                {date: '2026-06-01', close: 120},
                {date: '2026-07-01', close: 130},
                {date: '2026-08-01', close: 140},
            ],
        },
    });
    await page.goto('/trade/investment?view=holdings&summary=expanded&summary-range=3m');
    await expect(page.locator('#workspace_modal_overlay')).toBeHidden();
    await expect(page.locator('#investment_equity_range_3m')).toBeChecked();
    const summaryCanvas = page.locator(
        '#investment_holdings_panel thead tr.investment-holdings-summary-group td canvas#investmentEquityChart',
    );
    await expect(summaryCanvas).toBeVisible();
    await expect(summaryCanvas).toHaveAttribute('data-investment-chart-ready', '1');

    const hoverSweep = await page.evaluate(() => {
        const chart = window.Chart?.getChart(document.querySelector('#investmentEquityChart'));
        const metaPoints = chart?.getDatasetMeta(0)?.data || [];
        const labels = chart?.data?.labels || [];
        if (!chart || metaPoints.length < 3) return null;

        const targetDates = ['2026-05-15', '2026-06-15', '2026-07-15'];
        const indexes = targetDates.map((day) => labels.findIndex((label) => String(label).startsWith(day)));
        if (indexes.some((index) => index < 0)) return null;

        const sequence = [indexes[0], indexes[1], indexes[2], indexes[1], indexes[0], indexes[2]];
        let rowMutations = 0;
        let observer = null;
        const snapshots = [];

        sequence.forEach((index, stepIndex) => {
            const center = metaPoints[index].getCenterPoint();
            chart.setActiveElements([{datasetIndex: 0, index}]);
            chart.tooltip?.setActiveElements(
                [{datasetIndex: 0, index}],
                {x: center.x, y: center.y},
            );
            chart.update('none');
            const tooltip = document.querySelector('[data-investment-chart-tooltip="1"]');
            const list = tooltip?.querySelector('.chart-tooltip-list');
            if (stepIndex === 0 && list) {
                observer = new MutationObserver((records) => {
                    rowMutations += records.filter((record) => record.type === 'childList').length;
                });
                observer.observe(list, {childList: true});
            }
            const pnlRows = Array.from(tooltip?.querySelectorAll('[data-investment-tooltip-pnl]') || []);
            snapshots.push({
                label: labels[index],
                pnlState: tooltip?.dataset.investmentPnlState || '',
                pnlValues: pnlRows.map((row) => row.querySelector('.chart-tooltip-value')?.textContent || ''),
            });
        });
        observer?.disconnect();
        return {rowMutations, snapshots};
    });

    expect(hoverSweep).not.toBeNull();
    expect(hoverSweep.rowMutations).toBe(0);
    for (const snapshot of hoverSweep.snapshots) {
        expect(snapshot.pnlState).toBe('ready');
        expect(snapshot.pnlValues).not.toContain('--');
        const numeric = snapshot.pnlValues.map((text) => Number(text.replace(/[^0-9.-]/g, '')));
        expect(numeric[2]).toBe(Number((numeric[0] + numeric[1]).toFixed(2)));
    }
    expect(hoverSweep.snapshots[0].pnlValues).toEqual(['0.00', '50.00', '50.00']);
    expect(hoverSweep.snapshots[1].pnlValues).toEqual(['40.00', '160.00', '200.00']);
    expect(hoverSweep.snapshots[2].pnlValues).toEqual(['40.00', '240.00', '280.00']);
    expect(hoverSweep.snapshots[3].pnlValues).toEqual(hoverSweep.snapshots[1].pnlValues);
    expect(hoverSweep.snapshots[4].pnlValues).toEqual(hoverSweep.snapshots[0].pnlValues);
    expect(hoverSweep.snapshots[5].pnlValues).toEqual(hoverSweep.snapshots[2].pnlValues);
});

test('defers a 3M replay when a later split can change earlier quantities', async ({page}) => {
    await page.clock.setFixedTime(new Date('2026-08-03T18:00:00Z'));
        await mockInvestmentReadApis(page, {
        transactions: [
            {broker: 'ibkr', date: '2026-05-01', type: 'buy', ticker: 'QQQ', currency: 'USD', quantity: 10, price: 100, amount: -1_000},
            {broker: 'ibkr', date: '2026-06-01', type: 'sell', ticker: 'QQQ', currency: 'USD', quantity: 2, price: 120, amount: 240},
        ],
        priceHistoryByTicker: {
            QQQ: [
                {date: '2026-05-01', close: 105},
                {date: '2026-06-01', close: 60},
                {date: '2026-07-01', close: 130},
                {date: '2026-08-01', close: 140},
            ],
        },
    });
    await page.goto('/trade/investment?view=overview&range=3m');
    await expect(page.locator('#investment_equity_range_3m')).toBeChecked();
    await expect.poll(() => page.evaluate(() => (
        window.Chart?.getChart(document.querySelector('#investmentEquityChart'))
            ?.getDatasetMeta(0)?.data?.length || 0
    ))).toBeGreaterThan(1);

    const initialState = await page.evaluate(() => {
        const chart = window.Chart?.getChart(document.querySelector('#investmentEquityChart'));
        const element = chart?.getDatasetMeta(0)?.data?.[0];
        if (!chart || !element) return null;
        const nativeSetTimeout = window.setTimeout.bind(window);
        let pendingPnlCallback = null;
        window.setTimeout = (callback, delay, ...args) => {
            if (delay === 48 && typeof callback === 'function') {
                pendingPnlCallback = () => callback(...args);
                return 9_000_001;
            }
            return nativeSetTimeout(callback, delay, ...args);
        };
        window.__runPendingInvestmentPnl = () => {
            window.setTimeout = nativeSetTimeout;
            pendingPnlCallback?.();
        };
        const center = element.getCenterPoint();
        chart.setActiveElements([{datasetIndex: 0, index: 0}]);
        chart.tooltip?.setActiveElements(
            [{datasetIndex: 0, index: 0}],
            {x: center.x, y: center.y},
        );
        chart.update('none');
        const tooltip = document.querySelector('[data-investment-chart-tooltip="1"]');
        return {
            pnlState: tooltip?.dataset.investmentPnlState || '',
            pnlValues: Array.from(tooltip?.querySelectorAll(
                '[data-investment-tooltip-pnl] .chart-tooltip-value',
            ) || []).map((value) => value.textContent),
            hasPendingCallback: typeof pendingPnlCallback === 'function',
        };
    });
    expect(initialState).toEqual({
        pnlState: 'pending',
        pnlValues: ['--', '--', '--'],
        hasPendingCallback: true,
    });

    await page.evaluate(() => window.__runPendingInvestmentPnl?.());
    const tooltip = page.locator('[data-investment-chart-tooltip="1"]');
    await expect(tooltip).toHaveAttribute('data-investment-pnl-state', 'ready');
    const pnlValues = await tooltip.locator('[data-investment-tooltip-pnl] .chart-tooltip-value')
        .evaluateAll((values) => values.map((value) => Number(
            String(value.textContent || '').replace(/[^0-9.-]/g, ''),
        )));
    expect(pnlValues[2]).toBe(Number((pnlValues[0] + pnlValues[1]).toFixed(2)));
});

test('filters stock-details rows by currency, one day, or one calendar month while retaining closed-broker metrics', async ({page}) => {
    await page.addInitScript(() => {
        const RealDate = Date;
        const fixedTimestamp = new RealDate('2026-07-20T12:00:00Z').valueOf();
        class FixedDate extends RealDate {
            constructor(...args) {
                super(...(args.length ? args : [fixedTimestamp]));
            }

            static now() {
                return fixedTimestamp;
            }
        }
        window.Date = FixedDate;
    });
    const transactions = [
        {ledger_no: 1, broker: 'hsbc', date: '2026-07-10', type: 'buy', ticker: 'GOOGL', currency: 'HKD', quantity: 1, price: 340, amount: -340, commission: 0.11},
        {ledger_no: 2, broker: 'longbridge_hk', date: '2026-07-10', type: 'buy', ticker: 'GOOGL', currency: 'CNH', quantity: 1, price: 341, amount: -341, commission: 0.12},
        {ledger_no: 3, broker: 'hsbc', date: '2026-07-11', type: 'sell', ticker: 'GOOGL', currency: 'HKD', quantity: 1, price: 342, amount: 342, commission: 0.13},
        {ledger_no: 4, broker: 'longbridge_hk', date: '2026-07-11', type: 'sell', ticker: 'GOOGL', currency: 'CNH', quantity: 1, price: 343, amount: 343, commission: 0.14},
        {ledger_no: 5, broker: 'ibkr', date: '2026-07-12', type: 'buy', ticker: 'GOOGL', currency: 'USD', quantity: 1, price: 344, amount: -344, commission: 0.15},
        {ledger_no: 6, broker: 'ibkr', date: '2026-08-01', type: 'buy', ticker: 'GOOGL', currency: 'USD', quantity: 1, price: 345, amount: -345, commission: 0.16},
    ];
    await mockInvestmentReadApis(page, {
        transactions,
        brokers: ['ibkr', 'hsbc', 'longbridge_hk'],
        priceHistoryByTicker: {
            GOOGL: [
                {date: '2026-07-10', close: 340},
                {date: '2026-07-11', close: 343},
                {date: '2026-07-12', close: 344},
                {date: '2026-08-01', close: 345},
            ],
        },
    });
    await page.setViewportSize({width: 920, height: 720});
    await page.goto('/trade/investment?ticker=GOOGL#stock_panel');

    const stockTable = page.locator('#investment_stock_details_table_host');
    const detailRows = stockTable.locator('tr[data-investment-stock-detail-ledger]');
    await expect(detailRows).toHaveCount(6);

    const totalTradesCard = page.locator('.investment-stock-details-metric-card').filter({hasText: 'Total trades'});
    await expect(totalTradesCard).toContainText('HSBC');
    await expect(totalTradesCard).toContainText('Longbridge (HK)');
    const totalCommissionCard = page.locator('.investment-stock-details-metric-card').filter({hasText: 'Total commission'});
    await expect(totalCommissionCard).toContainText('HSBC');
    await expect(totalCommissionCard).toContainText('Longbridge (HK)');

    const currencyHeader = stockTable.locator('th[aria-label="Currency"]');
    // A tall Holdings panel can leave the currency header near the viewport bottom.
    await currencyHeader.evaluate((header) => header.scrollIntoView({block: 'end', inline: 'nearest'}));
    await currencyHeader.hover();
    await currencyHeader.getByRole('button', {name: 'Currency filter: All'}).click();
    const currencyOptions = page.locator('[data-investment-currency-filter-dropdown] [data-investment-currency-filter-option]');
    await expect(currencyOptions).toHaveText(['All', 'CNH', 'HKD', 'USD']);
    await expect(page.getByRole('listbox', {name: 'Currency filter'})).toBeInViewport({ratio: 1});
    await page.getByRole('option', {name: 'HKD'}).click();
    await expect(detailRows).toHaveCount(2);
    await expect(detailRows.locator('td:nth-child(6)')).toHaveText(['HKD', 'HKD']);

    await currencyHeader.hover();
    await currencyHeader.getByRole('button', {name: 'Currency filter: HKD'}).click();
    await page.getByRole('option', {name: 'All'}).click();
    await expect(detailRows).toHaveCount(6);

    const timeHeader = stockTable.locator('th[aria-label="Time"]');
    await timeHeader.hover();
    const timeFilterTrigger = timeHeader.getByRole('button', {name: 'Time filter: All dates'});
    await timeFilterTrigger.click();
    const datePanel = page.getByRole('dialog', {name: 'Transaction date filter'});
    await expect(datePanel.getByText('Start date', {exact: true})).toHaveCount(0);
    await expect(datePanel.getByText('End date', {exact: true})).toHaveCount(0);
    await expect(datePanel.getByText('Transaction date', {exact: true})).toHaveCount(0);
    await expect(datePanel.getByRole('textbox', {name: 'Transaction date'})).toHaveCount(1);
    const datePopover = page.locator('[data-date-popover]:not([hidden])');
    await expect(datePopover).toBeVisible();
    await expect.poll(() => timeFilterTrigger.evaluate((trigger) => {
        const rect = trigger.getBoundingClientRect();
        const hitTarget = document.elementFromPoint(
            rect.left + (rect.width / 2),
            rect.top + (rect.height / 2),
        );
        return hitTarget === trigger || trigger.contains(hitTarget);
    })).toBe(true);
    await timeFilterTrigger.click();
    await expect(datePanel).toBeHidden();
    await timeFilterTrigger.click();
    await expect(datePanel).toBeInViewport({ratio: 1});
    await expect(datePopover).toBeVisible();
    const feedback = page.locator('#investment_stock_details_date_start_feedback');
    await expect(feedback).toHaveText(
        'Choose a day, or select July 2026 for a whole month.',
    );
    const readDatePickerFrame = () => datePopover.evaluate((popover) => {
        const readRect = (element) => {
            const rect = element.getBoundingClientRect();
            return {
                bottom: rect.bottom,
                height: rect.height,
                left: rect.left,
                right: rect.right,
                top: rect.top,
                width: rect.width,
            };
        };
        const feedbackElement = popover.querySelector('[data-date-feedback]');
        const title = popover.querySelector('[data-date-title]');
        const previous = popover.querySelector('[data-date-nav="-1"]');
        const next = popover.querySelector('[data-date-nav="1"]');
        const feedbackStyle = getComputedStyle(feedbackElement);
        const popoverStyle = getComputedStyle(popover);
        return {
            backdropFilter: popoverStyle.backdropFilter,
            backgroundColor: popoverStyle.backgroundColor,
            feedbackColor: feedbackStyle.color,
            feedbackFontSize: feedbackStyle.fontSize,
            frame: readRect(popover),
            guidance: readRect(feedbackElement),
            next: readRect(next),
            previous: readRect(previous),
            title: readRect(title),
            titleColor: getComputedStyle(title).color,
            uiSmallFontSize: getComputedStyle(document.documentElement).getPropertyValue('--font-ui-sm').trim(),
        };
    });
    await page.waitForTimeout(300);
    const dayViewFrame = await readDatePickerFrame();
    expect(dayViewFrame.feedbackColor).toBe(dayViewFrame.titleColor);
    expect(dayViewFrame.feedbackFontSize).toBe(dayViewFrame.uiSmallFontSize);
    expect(dayViewFrame.backgroundColor).toMatch(/^rgb\(/);
    expect(dayViewFrame.backdropFilter).toBe('none');

    await page.locator('[data-date-popover]:not([hidden]) .date-picker-day[data-value="2026-07-10"]').click();
    await expect(datePopover).toBeVisible();
    await expect(detailRows).toHaveCount(2);
    await expect(timeHeader.getByRole('button', {name: 'Time filter: 10 Jul 2026'})).toBeVisible();
    await expect(feedback).toHaveText(
        '10 Jul 2026 selected. Choose another day, or select July 2026 for a whole month.',
    );

    await datePopover.locator('[data-date-title]').click();
    const monthGrid = datePopover.locator('[data-date-month-grid]:not([hidden])');
    await expect(monthGrid).toBeVisible();
    await expect(feedback).toHaveText('Choose a calendar month in 2026.');
    await page.waitForTimeout(300);
    const monthViewFrame = await readDatePickerFrame();
    for (const region of ['frame', 'guidance', 'previous', 'title', 'next']) {
        for (const edge of ['bottom', 'height', 'left', 'right', 'top', 'width']) {
            expect(
                Math.abs(monthViewFrame[region][edge] - dayViewFrame[region][edge]),
                `${region}.${edge} should remain stable between day and month views`,
            ).toBeLessThanOrEqual(0.5);
        }
    }
    await monthGrid.locator('[data-month-value="2026-07"]').click();
    await expect(datePopover).toBeVisible();
    await expect(monthGrid.locator('[data-month-value="2026-07"]')).toHaveClass(/is-selected/);
    await expect(detailRows).toHaveCount(5);
    await expect(timeHeader.getByRole('button', {name: 'Time filter: Jul 2026'})).toBeVisible();
    await expect(feedback).toHaveText('July 2026 selected. Choose another calendar month.');

    await page.getByRole('button', {name: 'Clear date filter'}).click();
    await expect(detailRows).toHaveCount(6);
});

test('leaves an average-price chart gap while a split-adjusted historical position is closed', async ({page}) => {
    const transactions = [
        // The price history is split-adjusted 20:1, while the imported 2023 buy is not.
        {ledger_no: 1, broker: 'ibkr', date: '2023-01-03', type: 'buy', ticker: 'GOOGL', currency: 'USD', quantity: 1, price: 2000, amount: -2000},
        {ledger_no: 2, broker: 'ibkr', date: '2023-02-03', type: 'sell', ticker: 'GOOGL', currency: 'USD', quantity: 20, price: 100, amount: 2000},
        // This unrelated transaction keeps the intermediate market-history date within the shared chart range.
        {ledger_no: 3, broker: 'ibkr', date: '2024-01-03', type: 'buy', ticker: 'MSFT', currency: 'USD', quantity: 1, price: 100, amount: -100},
        {ledger_no: 4, broker: 'ibkr', date: '2026-07-12', type: 'buy', ticker: 'GOOGL', currency: 'USD', quantity: 1, price: 344, amount: -344},
    ];
    await mockInvestmentReadApis(page, {
        transactions,
        priceHistoryByTicker: {
            GOOGL: [
                {date: '2023-01-03', close: 100},
                {date: '2023-02-03', close: 100},
                {date: '2024-01-03', close: 100},
                {date: '2026-07-12', close: 344},
            ],
        },
    });
    await page.setViewportSize({width: 920, height: 900});
    await page.goto('/trade/investment?ticker=GOOGL#stock_panel');
    await page.locator('label[for="investment_stock_details_range_max"]').click();

    await expect.poll(() => page.evaluate(() => {
        const canvas = document.querySelector('.investment-stock-details-price-chart-canvas');
        const chart = window.Chart?.getChart?.(canvas);
        const labels = chart?.data?.labels || [];
        const averagePrices = chart?.data?.datasets?.[1]?.data || [];
        const closedGapIndex = labels.indexOf('2024-01-03');
        return closedGapIndex >= 0 ? averagePrices[closedGapIndex] : undefined;
    })).toBeNull();
});

for (const viewportWidth of [1_024, 820, 646, 390]) {
test(`draws the exact-price horizontal hover guide across every stock-details range at ${viewportWidth}px`, async ({page}) => {
    const dailyHistory = Array.from({length: 566}, (_, index) => {
        const date = new Date(Date.UTC(2025, 0, 1 + index));
        const close = 100 + (index * 0.25);
        return {
            date: date.toISOString().slice(0, 10),
            close,
        };
    });
    const tradingDays = ['2026-07-14', '2026-07-15', '2026-07-16', '2026-07-17', '2026-07-20'];
    await mockInvestmentReadApis(page, {
        transactions: [
            {ledger_no: 1, broker: 'ibkr', date: '2025-01-02', type: 'buy', ticker: 'QQQ', currency: 'USD', quantity: 10, price: 100, amount: -1000},
        ],
        tradingDays,
        priceHistoryByTicker: {QQQ: dailyHistory},
        intradayRows: (url) => String(url.searchParams.get('days') || '')
            .split(',')
            .filter(Boolean)
            .flatMap((day, dayIndex) => [
                {date: `${day} 09:30`, open: 200 + dayIndex, high: 201 + dayIndex, low: 199 + dayIndex, close: 200.25 + dayIndex},
                {date: `${day} 15:59`, open: 201 + dayIndex, high: 202 + dayIndex, low: 200 + dayIndex, close: 201.25 + dayIndex},
            ]),
    });
    await page.setViewportSize({width: viewportWidth, height: 863});
    await page.goto('/trade/investment?ticker=QQQ#stock_panel');

    const expandedRow = page.locator('tr[data-investment-holding-detail="QQQ"]');
    const canvas = expandedRow.locator('.investment-stock-details-price-chart-canvas');
    await expect.poll(() => canvas.evaluate((element) => Boolean(element._investmentStockDetailsChart))).toBe(true);
    const stockPriceAxisSamples = await canvas.evaluate((element) => {
        const chart = element._investmentStockDetailsChart;
        const callback = chart.options.scales.y.ticks.callback;
        return [1234, 567, 12.5, 5.5].map((value) => callback(value, 1, [{}, {}, {}]));
    });
    expect(stockPriceAxisSamples).toEqual(['1,234', '567', '12.50', '5.50']);
    const ranges = ['1w', '3m', 'ytd', '1y', 'max', 'auto'];
    for (const range of ranges) {
        await canvas.evaluate((element) => {
            const chart = element._investmentStockDetailsChart;
            if (chart) chart._e2ePreviousRangeChart = true;
        });
        await page.locator(`label[for="investment_stock_details_range_${range}"]`).click();
        await expect(page.locator(`#investment_stock_details_range_${range}`)).toBeChecked();
        await expect.poll(() => canvas.evaluate((element) => {
            const chart = element._investmentStockDetailsChart;
            return Boolean(
                chart?.chartArea
                && chart?.data?.labels?.length
                && !chart._e2ePreviousRangeChart
            );
        }), {timeout: 30_000}).toBe(true);
        await canvas.scrollIntoViewIfNeeded();
        const layout = await canvas.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const chartCard = element.closest('.investment-stock-details-price-chart-card');
            const card = chartCard.getBoundingClientRect();
            const range = chartCard.querySelector('.investment-stock-details-range-shell');
            const rangeStyle = getComputedStyle(range);
            const rangeHeight = range.getBoundingClientRect().height
                + Number.parseFloat(rangeStyle.marginBlockStart) + Number.parseFloat(rangeStyle.marginBlockEnd);
            const panel = document.querySelector('#stock_panel').getBoundingClientRect();
            const allocation = document.querySelector('[data-investment-stock-allocation]').getBoundingClientRect();
            return {
                cardHeight: card.height,
                availableHeightDelta: Math.abs(rect.height - (card.height - rangeHeight)),
                insideCard: rect.top >= card.top - 1 && rect.bottom <= card.bottom + 1,
                insidePanel: rect.top >= panel.top - 1 && rect.bottom <= panel.bottom + 1,
                allocationOverlaps: allocation.left < rect.right && allocation.right > rect.left
                    && allocation.top < rect.bottom && allocation.bottom > rect.top,
            };
        });
        expect(layout.cardHeight).toBeGreaterThanOrEqual(219);
        expect(layout.availableHeightDelta).toBeLessThanOrEqual(1);
        expect(layout.insideCard).toBe(true);
        expect(layout.insidePanel).toBe(true);
        if (viewportWidth <= 767) {
            const scrollReachability = await canvas.evaluate((element) => {
                const scrollport = element.closest('.investment-holdings-table-scroll');
                const previousScrollTop = scrollport.scrollTop;
                const viewportTop = scrollport.getBoundingClientRect().top + scrollport.clientTop;
                const viewportBottom = viewportTop + scrollport.clientHeight;
                const reachEdge = (edge) => {
                    const target = edge === 'top' ? viewportTop : viewportBottom;
                    scrollport.scrollBy({top: element.getBoundingClientRect()[edge] - target, behavior: 'instant'});
                    const position = element.getBoundingClientRect()[edge];
                    return position >= viewportTop - 1 && position <= viewportBottom + 1;
                };
                const topReachable = reachEdge('top');
                const bottomReachable = reachEdge('bottom');
                scrollport.scrollTo({top: previousScrollTop, behavior: 'instant'});
                return {
                    topReachable,
                    bottomReachable,
                    overflow: scrollport.scrollHeight - scrollport.clientHeight,
                    overflowY: getComputedStyle(scrollport).overflowY,
                };
            });
            expect(scrollReachability.topReachable).toBe(true);
            expect(scrollReachability.bottomReachable).toBe(true);
            if (scrollReachability.overflow > 1) expect(scrollReachability.overflowY).toBe('auto');
        }
        expect(layout.allocationOverlaps).toBe(false);

        const hoverOffset = await canvas.evaluate((element) => {
            const chart = element._investmentStockDetailsChart;
            const rect = element.getBoundingClientRect();
            element.addEventListener('mousemove', (event) => {
                element._e2eHoverPoint = {x: event.clientX, y: event.clientY};
            }, {once: true});
            return {
                x: ((chart.chartArea.left + chart.chartArea.right) / 2) * rect.width / chart.width,
                y: ((chart.chartArea.top + chart.chartArea.bottom) / 2) * rect.height / chart.height,
                deltaY: Math.max(1, Math.min(25, Math.floor(chart.chartArea.height * rect.height / chart.height / 4))),
            };
        });
        await canvas.hover({position: {x: hoverOffset.x, y: hoverOffset.y}, timeout: 5_000});
        await expect.poll(() => canvas.evaluate((element) => (
            element._investmentStockDetailsChart?._activeInvestmentStockDetailsGuideBounds?.formattedPrice || ''
        ))).toMatch(/^-?\d{1,3}(?:,\d{3})*\.\d{2,}$/);

        const dateBadge = page.locator('[data-investment-stock-details-hover-date-label]');
        await expect(dateBadge).toHaveCount(1);
        await expect(dateBadge).toBeVisible();
        await expect(dateBadge).toHaveClass(/trade-chart-hover-date-label investment-equity-hover-date-label/);
        const badgeState = await canvas.evaluate((element) => {
            const chart = element._investmentStockDetailsChart;
            const badge = element.parentElement.querySelector('[data-investment-stock-details-hover-date-label]');
            const date = new Date(`${chart.data.labels[chart._activeInvestmentStockDetailsGuideIndex].slice(0, 10)}T12:00:00Z`);
            const rect = badge.getBoundingClientRect();
            const canvasRect = element.getBoundingClientRect();
            const style = getComputedStyle(badge);
            return {
                text: Array.from(badge.children).map((line) => line.textContent),
                expected: [`${date.getUTCDate()} ${date.toLocaleString('en-US', {month: 'short', timeZone: 'UTC'})}`, `${date.getUTCFullYear()}`],
                topDelta: Math.abs(rect.top - (canvasRect.top + chart.chartArea.bottom * canvasRect.height / chart.height)),
                background: style.backgroundColor,
                color: style.color,
                height: style.height,
                fontSize: style.fontSize,
            };
        });
        expect(badgeState.text).toEqual(badgeState.expected);
        expect(badgeState.topDelta).toBeLessThan(1);
        expect(badgeState).toMatchObject({background: 'rgb(0, 85, 204)', color: 'rgb(255, 255, 255)', height: '20px', fontSize: '12px'});

        const readIntersection = () => canvas.evaluate((element) => {
            const chart = element._investmentStockDetailsChart;
            return {
                x: chart._activeInvestmentStockDetailsGuideX,
                y: chart._activeInvestmentStockDetailsGuideY,
            };
        });
        const initialIntersection = await readIntersection();
        const hoverPoint = await canvas.evaluate((element) => element._e2eHoverPoint);
        const expectedIntersection = await canvas.evaluate((element, pointerX) => {
            const chart = element._investmentStockDetailsChart;
            const x = (pointerX - element.getBoundingClientRect().left)
                * chart.width / element.getBoundingClientRect().width;
            const points = chart.getDatasetMeta(0).data;
            const rightIndex = points.findIndex((point) => point.x >= x);
            const right = points[Math.max(0, rightIndex)];
            const left = points[Math.max(0, rightIndex - 1)];
            const fraction = right.x > left.x ? (x - left.x) / (right.x - left.x) : 0;
            return {x, y: left.y + (right.y - left.y) * fraction};
        }, hoverPoint.x);
        expect(initialIntersection.x).toBeCloseTo(expectedIntersection.x, 1);
        expect(initialIntersection.y).toBeCloseTo(expectedIntersection.y, 1);
        await page.mouse.move(hoverPoint.x, hoverPoint.y + hoverOffset.deltaY);
        expect(await readIntersection()).toEqual(initialIntersection);

        await expect.poll(() => canvas.evaluate((element, injectFractionalTick) => {
            const chart = element._investmentStockDetailsChart;
            const initialBounds = chart?._activeInvestmentStockDetailsGuideBounds;
            const yScale = chart?.scales?.y;
            if (
                !chart
                || !initialBounds
                || !Array.isArray(yScale?._labelItems)
            ) return null;
            const hoverPlugin = chart.config.plugins.find((plugin) => plugin.id === 'investmentStockDetailsHoverGuidePlugin');
            const sourceAxisLabelItem = yScale._labelItems
                .find((item) => String(item?.label ?? '').trim());
            const syntheticFractionalLabelItem = injectFractionalTick && sourceAxisLabelItem
                ? {...sourceAxisLabelItem, label: '19.21'}
                : null;
            if (syntheticFractionalLabelItem) {
                yScale._labelItems.push(syntheticFractionalLabelItem);
                hoverPlugin.afterDatasetsDraw(chart);
            }
            const bounds = chart._activeInvestmentStockDetailsGuideBounds;
            const visibleAxisLabelItems = yScale._labelItems
                .filter((item) => String(item?.label ?? '').trim());
            const axisLabelItem = visibleAxisLabelItems
                .find((item) => String(item?.label ?? '').includes('.'))
                || visibleAxisLabelItems[0];
            const axisLabelOptions = axisLabelItem.options;
            const axisTickCopy = String(axisLabelItem.label);
            const context = element.getContext('2d');
            context.save();
            context.font = axisLabelItem.font.string;
            const axisTickWidth = context.measureText(axisTickCopy).width;
            const axisLabelTranslationX = Number(axisLabelOptions.translation[0]);
            const axisTextAlign = String(axisLabelOptions.textAlign || 'right');
            const expectedAxisLabelRight = axisLabelTranslationX + (
                axisTextAlign === 'center'
                    ? axisTickWidth / 2
                    : (axisTextAlign === 'left' || axisTextAlign === 'start' ? axisTickWidth : 0)
            );
            const axisTickDecimalIndex = axisTickCopy.lastIndexOf('.');
            const axisFractionCopy = axisTickDecimalIndex >= 0
                ? axisTickCopy.slice(axisTickDecimalIndex)
                : '';
            const expectedDecimalAnchor = expectedAxisLabelRight - context.measureText(axisFractionCopy).width;
            context.restore();
            const result = {
                axisAnchorDelta: Math.abs(bounds.decimalAnchor - expectedDecimalAnchor),
                axisLabelRightDelta: Math.abs(bounds.axisLabelRight - expectedAxisLabelRight),
                axisTickHasFraction: axisTickDecimalIndex >= 0,
                badgeCoversAxis: bounds.badgeLeft < chart.chartArea.left && bounds.badgeRight > chart.chartArea.left - 4,
                exactPriceDelta: Math.abs(bounds.price - chart.scales.y.getValueForPixel(bounds.y)),
                hasLayeredHooks: typeof hoverPlugin?.beforeDatasetsDraw === 'function'
                    && typeof hoverPlugin?.afterDatasetsDraw === 'function',
                leftDelta: Math.abs(bounds.left - chart.chartArea.left),
                rightDelta: Math.abs(bounds.right - chart.chartArea.right),
                yWithinPlot: bounds.y >= chart.chartArea.top && bounds.y <= chart.chartArea.bottom,
            };
            if (syntheticFractionalLabelItem) yScale._labelItems.pop();
            return result;
        }, range === '1w')).toEqual({
            axisAnchorDelta: 0,
            axisLabelRightDelta: 0,
            axisTickHasFraction: range === '1w',
            badgeCoversAxis: true,
            exactPriceDelta: 0,
            hasLayeredHooks: true,
            leftDelta: 0,
            rightDelta: 0,
            yWithinPlot: true,
        });
        await page.mouse.move(0, 0);
        await expect.poll(readIntersection).toEqual({x: null, y: null});
        await expect(dateBadge).toBeHidden();
        expect(await canvas.evaluate((element) => (
            element._investmentStockDetailsChart._activeInvestmentStockDetailsGuideBounds
        ))).toBeNull();

    }
});

}

test('keeps stock details as the only visible transaction table and preserves exact row hover', async ({page}) => {
    const transactions = Array.from({length: 20}, (_, index) => ({
        ledger_no: 7000 + index,
        broker: 'ibkr',
        date: `2026-06-${String(index + 1).padStart(2, '0')}`,
        type: 'buy',
        ticker: index % 2 === 0 ? 'DRAM' : 'MSFT',
        currency: 'USD',
        quantity: 1,
        price: 50 + index,
        amount: -(50 + index),
    }));
    await mockInvestmentReadApis(page, {transactions});
    await page.setViewportSize({width: 920, height: 900});
    await page.goto('/trade/investment?ticker=DRAM#stock_panel');
    await expect(page.locator('#investment_stock_details_table_host')).toBeVisible();
    await expect(page.locator('tr[data-investment-stock-detail-ledger]')).toHaveCount(10);
    const stockDates = await page.locator('tr[data-investment-stock-detail-ledger]').evaluateAll((rows) => (
        rows.map((row) => Date.parse(row.cells.item(2)?.textContent?.trim() || ''))
    ));
    expect(stockDates).toEqual([...stockDates].sort((left, right) => right - left));
    await expect(page.locator('#history_table_wrap')).toBeHidden();
    await expect(page.locator('#investment_history_surface .investment-history-table-shell:visible')).toHaveCount(1);
    await expect(page.locator('#investment_history_pagination')).toBeHidden();

    const upperLedger = page.locator('tr[data-investment-stock-detail-ledger]').first();
    await expect(upperLedger).toHaveAttribute('data-stock-history-bound', '1');
    await upperLedger.hover();
    await expect(upperLedger).toHaveClass(/is-metric-hover-active/);
});

