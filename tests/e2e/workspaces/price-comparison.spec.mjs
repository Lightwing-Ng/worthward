/* Code version: v0.3.8 */
import {expect, test} from '@playwright/test';

test('breathes for open US market sessions in Prices, including overnight', async ({page}) => {
    await page.clock.install({time: new Date('2026-07-14T03:00:00Z')});
    await page.emulateMedia({reducedMotion: 'no-preference'});

    let session = 'overnight';
    let exchangeOvernightPhase;
    let sessionUnavailable = false;
    await page.route('**/api/market-session/us-equity?*', async (route) => {
        await route.fulfill({
            status: sessionUnavailable ? 503 : 200,
            json: {
                success: !sessionUnavailable,
                session,
                exchange_overnight_phase: exchangeOvernightPhase,
                is_realtime_allowed: session !== 'off',
            },
        });
    });

    const markerSelector = '[data-price-market-session-marker]';
    const markerFor = (ticker) => page.locator(`[data-price-subplot][data-ticker="${ticker}"] ${markerSelector}`);
    const ringAnimation = (marker) => marker.evaluate((element) => (
        getComputedStyle(element, '::before').animationName
    ));
    await page.goto('/workspaces/prices?ticker=AAPL&ticker=NVDA&ticker=000660.KS');
    await expect(page.locator('[data-price-subplot][data-ticker="000660.KS"]')).toBeVisible();
    const checkOvernightMarkers = async () => {
        await expect(page.locator(`${markerSelector}:visible`)).toHaveCount(2);
        for (const ticker of ['AAPL', 'NVDA']) {
            const marker = markerFor(ticker);
            await expect(marker).toBeVisible();
            await expect(marker).toHaveAccessibleName(`${ticker}: US overnight session is open`);
            expect(await ringAnimation(marker)).toBe('live-marker-breath');
        }
    };
    await checkOvernightMarkers();
    await expect(markerFor('000660.KS')).toBeHidden();

    await page.emulateMedia({reducedMotion: 'reduce'});
    await expect(markerFor('NVDA')).toBeVisible();
    await expect.poll(() => ringAnimation(markerFor('NVDA'))).toBe('none');
    await page.emulateMedia({reducedMotion: 'no-preference'});

    for (const [phase, label] of [
        ['pre_exchange', 'US overnight ATS hours'],
        ['exchange_session', 'US exchange overnight hours'],
    ]) {
        exchangeOvernightPhase = phase;
        await page.clock.fastForward(60_000);
        await expect(markerFor('NVDA')).toHaveAccessibleName(`NVDA: ${label}`);
        await expect(markerFor('NVDA')).toHaveAttribute('title', `NVDA: ${label}`);
    }
    exchangeOvernightPhase = undefined;

    for (const activeSession of ['pre', 'intraday', 'post']) {
        session = activeSession;
        const nextSessionResponse = page.waitForResponse('**/api/market-session/us-equity?*');
        await page.clock.fastForward(60_000);
        const response = await nextSessionResponse;
        expect((await response.json()).session).toBe(activeSession);
        await expect(page.locator(`${markerSelector}:visible`)).toHaveCount(2);
        await expect(markerFor('NVDA')).toHaveAccessibleName('NVDA: US market session is open');
    }

    session = 'off';
    await page.clock.fastForward(60_000);
    await expect(page.locator(`${markerSelector}:visible`)).toHaveCount(0);

    session = 'overnight';
    await page.clock.fastForward(60_000);
    await checkOvernightMarkers();

    sessionUnavailable = true;
    await page.clock.fastForward(60_000);
    await expect(page.locator(`${markerSelector}:visible`)).toHaveCount(0);

    sessionUnavailable = false;
    await page.goto('/workspaces/prices?metric=market-cap&ticker=AAPL&ticker=NVDA');
    await expect(page.getByRole('heading', {name: 'Market cap history', exact: true})).toBeVisible();
    await expect(page.locator(markerSelector)).toHaveCount(0);
});

test('refreshes the overnight marker at the exchange boundary and hides stale status while waiting', async ({page}) => {
    const launch = Date.parse('2026-12-07T02:00:00Z');
    await page.clock.install({time: new Date(launch - 10_000)});
    await page.clock.pauseAt(new Date(launch - 4_000));
    let boundaryRequested = false;
    let releaseStatus;
    const waitForRelease = new Promise((resolve) => { releaseStatus = resolve; });
    await page.route('**/api/market-session/us-equity?*', async (route) => {
        const requestTime = await page.evaluate(() => Date.now());
        const endpoint = new URL(route.request().url());
        endpoint.searchParams.set('as_of', new Date(requestTime).toISOString());
        const response = await route.fetch({url: endpoint.href});
        if (requestTime >= launch) {
            boundaryRequested = true;
            await waitForRelease;
        }
        await route.fulfill({response});
    });

    const marker = page.locator('[data-price-subplot][data-ticker="AAPL"] [data-price-market-session-marker]');
    await page.goto('/workspaces/prices?ticker=AAPL&ticker=NVDA');
    await page.clock.runFor(200);
    await expect(marker).toHaveAccessibleName('AAPL: US overnight ATS hours');
    const untilLaunch = launch - await page.evaluate(() => Date.now());
    await page.clock.runFor(untilLaunch - 1);
    await expect(marker).toHaveAccessibleName('AAPL: US overnight ATS hours');
    expect(boundaryRequested).toBe(false);

    await page.clock.runFor(501);
    try {
        await expect.poll(() => boundaryRequested).toBe(true);
        await expect(marker).toBeHidden();
    } finally {
        releaseStatus();
    }
    await expect(marker).toHaveAccessibleName('AAPL: US exchange overnight hours');
});

for (const overlay of [
    {name: 'global sidebar', toggle: '#sidebar_toggle', backdrop: '#sidebar_backdrop'},
    {
        name: 'workspace controls',
        toggle: '[data-workspace-controls-toggle]',
        backdrop: '[data-workspace-controls-backdrop]',
    },
]) {
    test(`keeps the ${overlay.name} dismissal backdrop over the full viewport on hover`, async ({page}) => {
        const viewport = {width: 751, height: 912};
        await page.setViewportSize(viewport);
        await page.addInitScript(() => {
            window.sessionStorage.setItem('worthward:sidebar-open', 'false');
            window.sessionStorage.setItem('worthward:price-comparison-controls-open', 'false');
        });
        await page.goto('/workspaces/prices?ticker=AAPL&ticker=NVDA&range=1d');
        await page.locator('[data-dismissible-notice]').evaluateAll((notices) => {
            notices.forEach((notice) => { notice.hidden = true; });
        });
        const toggle = page.locator(overlay.toggle);
        const backdrop = page.locator(overlay.backdrop);
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(backdrop).toBeVisible();
        const readBounds = () => backdrop.evaluate((element) => {
            const {left, top, right, bottom, width, height} = element.getBoundingClientRect();
            return {left, top, right, bottom, width, height};
        });
        const expectedBounds = {
            left: 0, top: 0, right: viewport.width, bottom: viewport.height, ...viewport,
        };
        await expect.poll(readBounds).toEqual(expectedBounds);

        await backdrop.hover({position: {x: viewport.width - 4, y: viewport.height / 2}});
        await expect.poll(() => backdrop.evaluate((element) => element.matches(':hover'))).toBe(true);
        // Read the settled geometry, including any inherited button transition.
        await backdrop.evaluate((element) => Promise.all(
            element.getAnimations().map((animation) => animation.finished),
        ));
        expect(await readBounds()).toEqual(expectedBounds);
        const bottomEdge = {x: viewport.width - 4, y: viewport.height - 1};
        expect(await backdrop.evaluate((element, point) => (
            document.elementFromPoint(point.x, point.y) === element
        ), bottomEdge)).toBe(true);
        await page.mouse.click(bottomEdge.x, bottomEdge.y);
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(backdrop).toBeHidden();
    });
}

test('reuses the Backtest controls-overlay contract for the second Prices sidebar', async ({page}) => {
    await page.addInitScript(() => {
        window.sessionStorage.setItem('worthward:sidebar-open', 'false');
        window.sessionStorage.removeItem('worthward:price-comparison-controls-open');
    });
    await page.setViewportSize({width: 751, height: 912});
    await page.goto('/workspaces/prices?ticker=000660.KS&ticker=SKHY&range=1d');
    await page.locator('[data-dismissible-notice]').evaluateAll((notices) => {
        notices.forEach((notice) => { notice.hidden = true; });
    });

    const shell = page.locator('[data-workspace-controls-shell]');
    const layout = shell.locator(':scope > .workspace-mode-layout');
    const main = layout.locator(':scope > .workspace-mode-main');
    const panel = page.locator('[data-workspace-controls-panel]');
    const toggle = page.locator('[data-workspace-controls-toggle]');
    const backdrop = page.locator('[data-workspace-controls-backdrop]');
    const globalToggle = page.locator('#sidebar_toggle');

    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveAttribute('aria-controls', 'price_compare_controls_panel');
    await expect(toggle.locator('.icon-workspace-controls')).toHaveCSS(
        'mask-image',
        /arrowtriangle\.forward\.inset\.filled\.trailingthird\.rectangle\.svg/,
    );
    await expect(panel).toHaveAttribute('aria-hidden', 'true');
    await expect(panel).toBeHidden();
    await expect(backdrop).toBeHidden();

    const collapsedGeometry = await page.evaluate(() => {
        const layoutElement = document.querySelector('[data-workspace-controls-shell] > .workspace-mode-layout');
        const mainElement = layoutElement.querySelector(':scope > .workspace-mode-main');
        const panelElement = document.querySelector('[data-workspace-controls-panel]');
        const toggleElement = document.querySelector('[data-workspace-controls-toggle]');
        const titleElement = document.querySelector('#ticker_comparison_heading');
        const layoutBox = layoutElement.getBoundingClientRect();
        const mainBox = mainElement.getBoundingClientRect();
        const panelBox = panelElement.getBoundingClientRect();
        const toggleBox = toggleElement.getBoundingClientRect();
        const titleBox = titleElement.getBoundingClientRect();
        return {
            columns: getComputedStyle(layoutElement).gridTemplateColumns,
            layout: {left: layoutBox.left, right: layoutBox.right, width: layoutBox.width},
            main: {left: mainBox.left, right: mainBox.right, width: mainBox.width},
            panel: {right: panelBox.right, position: getComputedStyle(panelElement).position},
            toggle: {width: toggleBox.width, height: toggleBox.height, right: toggleBox.right},
            titleLeft: titleBox.left,
            horizontalOverflow: document.documentElement.scrollWidth - window.innerWidth,
        };
    });
    expect(collapsedGeometry.columns).toBe(`${collapsedGeometry.layout.width}px`);
    expect(Math.abs(collapsedGeometry.main.left - collapsedGeometry.layout.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(collapsedGeometry.main.right - collapsedGeometry.layout.right)).toBeLessThanOrEqual(1);
    expect(collapsedGeometry.panel.position).toBe('fixed');
    expect(collapsedGeometry.panel.right).toBeLessThanOrEqual(0);
    expect(collapsedGeometry.toggle.width).toBe(32);
    expect(collapsedGeometry.toggle.height).toBe(32);
    expect(collapsedGeometry.titleLeft).toBeGreaterThanOrEqual(collapsedGeometry.toggle.right + 8);
    expect(collapsedGeometry.horizontalOverflow).toBeLessThanOrEqual(1);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(panel).toHaveAttribute('aria-hidden', 'false');
    await expect(panel).toBeVisible();
    await expect(backdrop).toBeVisible();
    await expect(shell).toHaveClass(/is-controls-overlay-open/);
    await expect.poll(() => panel.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const styles = getComputedStyle(element);
        return {
            insideViewport: box.left >= 0 && box.right <= window.innerWidth,
            overflowY: styles.overflowY,
        };
    })).toEqual({insideViewport: true, overflowY: 'auto'});
    await expect.poll(() => page.evaluate(() => (
        window.sessionStorage.getItem('worthward:price-comparison-controls-open')
    ))).toBe('true');

    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toBeHidden();
    await expect(toggle).toBeFocused();

    await toggle.click();
    await expect(panel).toBeVisible();
    await globalToggle.click();
    await expect(globalToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toBeHidden();
    await expect(panel).toBeHidden();
    await globalToggle.click();
    await expect(globalToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await page.setViewportSize({width: 901, height: 912});
    await expect(toggle).toBeHidden();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('aria-hidden', 'false');
    await expect.poll(() => layout.evaluate((element) => (
        getComputedStyle(element).gridTemplateColumns
    ))).toMatch(/^312px /);
    await expect(main).toBeVisible();
});

test('accepts SMH as a selectable ETF ticker', async ({page}) => {
    await page.route('**/api/symbol-search?q=SMH*', async (route) => {
        await route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify([{
                symbol: 'SMH',
                name: 'VanEck Semiconductor ETF',
                logo_url: '',
                source: 'local',
            }]),
        });
    });
    await page.goto('/workspaces/prices?ticker=QQQ&ticker=JEPQ&period=1y');

    const input = page.locator('#ticker_2');
    await input.fill('SMH');

    const suggestion = page.locator('#ticker_2_suggestions .suggestion-item[data-symbol="SMH"]');
    await expect(suggestion).toBeVisible();
    await expect(input).toHaveValue('SMH');
    await expect(input).not.toHaveClass(/is-invalid/);
});

test('separates wide market-cap magnitudes without transforming their absolute values', async ({page}) => {
    await page.goto('/workspaces/compare?ticker=QQQ&ticker=JEPQ&period=6mo');
    await page.waitForFunction(() => Boolean(window.Chart?.getChart?.(document.querySelector('#returnsChart'))));

    const chartState = await page.evaluate(() => {
        const state = window.WORTHWARD_APP;
        const rawDates = ['2026-01-01 00:00', '2026-01-02 00:00', '2026-01-03 00:00'];
        const terminalValues = [5_500_000_000_000, 1_300_000_000_000, 900_000_000_000, 600_000_000_000, 350_000_000_000];
        state.currentView = 'prices';
        state.comparisonMetric = 'market-cap';
        state.chart = {
            ...state.chart,
            profiles: [],
            series: terminalValues.map((terminalValue, index) => ({
                ticker: `CAP${index + 1}`,
                dates: rawDates,
                raw_dates: rawDates,
                normalized_returns: [0, 0, 0],
                market_caps: index === 4
                    ? [0, 0, terminalValue]
                    : [terminalValue * 0.9, terminalValue * 0.95, terminalValue],
                color: ['#7f3fbf', '#ff2f92', '#0055cc', '#2fff9c', '#ff6b35'][index],
            })),
        };
        window.WORTHWARD_BOOTSTRAP.initChartWorkspace();
        const canvas = document.querySelector('#returnsChart');
        const chart = window.Chart.getChart(canvas);
        const terminalPixels = terminalValues.map((value) => chart.scales.y.getPixelForValue(value));
        const sortedPixels = [...terminalPixels].sort((left, right) => left - right);
        const pixelGaps = sortedPixels.slice(1).map((value, index) => value - sortedPixels[index]);
        const wideScaleType = chart.scales.y.type;
        const wideScaleContract = canvas.dataset.marketCapScale;
        const renderedTerminalValues = chart.data.datasets.map((dataset) => dataset.data.at(-1));
        const missingMarketCapGaps = chart.data.datasets.at(-1).data.slice(0, 2);

        state.chart = {
            ...state.chart,
            series: [1_000_000_000_000, 1_100_000_000_000].map((terminalValue, index) => ({
                ticker: `PEER${index + 1}`,
                dates: rawDates,
                raw_dates: rawDates,
                normalized_returns: [0, 0, 0],
                market_caps: [terminalValue * 0.98, terminalValue * 0.99, terminalValue],
                color: index === 0 ? '#0055cc' : '#ff2f92',
            })),
        };
        window.WORTHWARD_BOOTSTRAP.initChartWorkspace();
        const peerChart = window.Chart.getChart(canvas);

        return {
            wideScaleType,
            wideScaleContract,
            terminalValues,
            renderedTerminalValues,
            missingMarketCapGaps,
            pixelGaps,
            peerScaleType: peerChart.scales.y.type,
            peerScaleContract: canvas.dataset.marketCapScale,
        };
    });

    expect(chartState.wideScaleType).toBe('logarithmic');
    expect(chartState.wideScaleContract).toBe('logarithmic');
    expect(chartState.renderedTerminalValues).toEqual(chartState.terminalValues);
    expect(chartState.missingMarketCapGaps).toEqual([null, null]);
    expect(Math.min(...chartState.pixelGaps)).toBeGreaterThan(20);
    expect(chartState.peerScaleType).toBe('linear');
    expect(chartState.peerScaleContract).toBe('linear');
});

test('uses the primary-blue token for Price curves while preserving the Market cap palette', async ({page}) => {
    await page.goto('/workspaces/prices?ticker=AAPL&ticker=NVDA&range=2y&chips=1');
    await page.waitForFunction(() => (
        document.querySelectorAll('[data-price-subplot-canvas]').length === 2
        && [...document.querySelectorAll('[data-price-subplot-canvas]')]
            .every((canvas) => Boolean(window.Chart?.getChart?.(canvas)))
    ));

    const priceState = await page.evaluate(() => {
        const state = window.WORTHWARD_APP;
        const primary = getComputedStyle(document.body).getPropertyValue('--theme-accent-primary').trim();
        const canvases = [...document.querySelectorAll('[data-price-subplot-canvas]')];
        return {
            primary,
            tickers: canvases.map((canvas) => canvas.closest('[data-price-subplot]')?.dataset.ticker || ''),
            canvasColors: canvases.map((canvas) => canvas.dataset.seriesColor),
            chartColors: canvases.map((canvas) => window.Chart.getChart(canvas).data.datasets[0].borderColor),
            comparisonMetric: state.comparisonMetric,
            comparisonChips: state.comparisonChips,
        };
    });

    expect(priceState.tickers).toEqual(['AAPL', 'NVDA']);
    expect(priceState.comparisonMetric).toBe('price');
    expect(priceState.comparisonChips).toBe(true);
    expect(priceState.canvasColors).toEqual([priceState.primary, priceState.primary]);
    expect(priceState.chartColors).toEqual([priceState.primary, priceState.primary]);

    await page.goto('/workspaces/prices?metric=market-cap&ticker=AAPL&ticker=NVDA&range=2y');
    await page.waitForFunction(() => Boolean(window.Chart?.getChart?.(document.querySelector('#returnsChart'))));
    const marketCapState = await page.evaluate(() => {
        const state = window.WORTHWARD_APP;
        const chart = window.Chart.getChart(document.querySelector('#returnsChart'));
        return {
            seriesColors: state.chart.series.map((item) => item.color),
            chartColors: chart.data.datasets.map((dataset) => dataset.borderColor),
            primary: state.theme.accent_primary,
            secondary: state.theme.accent_secondary,
        };
    });

    expect(marketCapState.chartColors).toEqual(marketCapState.seriesColors);
    expect(marketCapState.chartColors).toEqual([
        marketCapState.primary,
        marketCapState.secondary,
    ]);
});

test('keeps mixed-market Price Y axes currency-free while retaining tooltip currencies', async ({page}) => {
    await page.goto('/workspaces/prices?ticker=AAPL&ticker=NVDA&ticker=MSFT&range=1y');
    await page.waitForFunction(() => (
        document.querySelectorAll('[data-price-subplot-canvas]').length === 3
        && [...document.querySelectorAll('[data-price-subplot-canvas]')]
            .every((canvas) => Boolean(window.Chart?.getChart?.(canvas)))
    ));

    const axisState = await page.evaluate(() => {
        const tickers = ['000660.KS', '7709.HK', 'DRAM'];
        window.WORTHWARD_APP.chart.series.forEach((item, index) => {
            item.ticker = tickers[index];
        });
        window.WORTHWARD_APP.chart.profiles.forEach((profile, index) => {
            profile.ticker = tickers[index];
        });
        document.querySelectorAll('[data-price-subplot]').forEach((section, index) => {
            section.dataset.ticker = tickers[index];
        });
        window.WORTHWARD_BOOTSTRAP.initPriceCompareWorkspace();

        const canvases = [...document.querySelectorAll('[data-price-subplot-canvas]')];
        const axes = canvases.map((canvas) => {
            const chart = window.Chart.getChart(canvas);
            const ticks = chart.scales.y.ticks;
            const callback = chart.options.scales.y.ticks.callback;
            return {
                width: Number(canvas.dataset.sharedYAxisWidth),
                labels: ticks.map((tick, index) => String(
                    callback.call(chart.scales.y, tick.value, index, ticks),
                )),
            };
        });
        const sourceCanvas = canvases[0];
        const sourceChart = window.Chart.getChart(sourceCanvas);
        const dataIndex = window.WORTHWARD_APP.chart.series[0].prices.findLastIndex((_price, index) => (
            window.WORTHWARD_APP.chart.series.every((item) => Number.isFinite(Number(item.prices[index])))
        ));
        const point = sourceChart.getDatasetMeta(0).data[dataIndex];
        const rect = sourceCanvas.getBoundingClientRect();
        return {
            axes,
            pointer: {
                x: rect.left + ((point.x / sourceChart.width) * rect.width),
                y: rect.top + ((point.y / sourceChart.height) * rect.height),
            },
        };
    });

    expect(axisState.axes.every((axis) => axis.labels.length > 0)).toBe(true);
    expect(axisState.axes.flatMap((axis) => axis.labels)).not.toContainEqual(
        expect.stringMatching(/^(?:KRW|HKD|USD)\s/),
    );
    expect(new Set(axisState.axes.map((axis) => axis.width)).size).toBe(1);

    await page.mouse.move(axisState.pointer.x, axisState.pointer.y);
    await expect(page.locator('.price-shared-tooltip')).toHaveClass(/is-visible/);
    await expect(page.locator('.price-shared-tooltip .chart-tooltip-value')).toHaveText([
        /^KRW\s/,
        /^HKD\s/,
        /^USD\s/,
    ]);
});

test('keeps the three HSBC listings on their actual current-day Prices timeline', async ({page}) => {
    await page.setViewportSize({width: 1_280, height: 1_000});
    const tradingDate = '2026-12-07';
    let asOf = new Date('2026-12-07T08:38:00Z');
    await page.clock.install({time: asOf});

    // The shared axis uses New York wall time. In winter, Hong Kong opens on
    // the previous wall date and London opens at the Hong Kong closing boundary.
    const start = Date.parse('2026-12-06T20:00:00Z');
    const rawDates = Array.from({length: 1_440}, (_, minute) => (
        new Date(start + minute * 60_000).toISOString().slice(0, 16).replace('T', ' ')
    ));
    const usSessionWindows = [
        {kind: 'pre_open', start: '2026-12-06 20:00', end: '2026-12-06 21:00'},
        {
            kind: 'exchange_overnight', start: '2026-12-06 21:00', end: '2026-12-07 04:00',
            venue_closes: {NASDAQ: '2026-12-07 03:55', NYSE_ARCA: '2026-12-07 04:00'},
        },
    ];
    const fixtures = [
        {
            ticker: 'HSBA.L', currency: 'GBX', shares: 1,
            prices: {'2026-12-07 03:00': 1_262.60, '2026-12-07 03:37': 1_265.40},
        },
        {
            ticker: '5.HK', currency: 'HKD', shares: 1,
            prices: {
                '2026-12-06 20:30': 129.80, '2026-12-06 22:59': 127.60,
                '2026-12-07 00:00': 128.00, '2026-12-07 02:59': 128.50,
            },
        },
        {
            ticker: 'HSBC', currency: 'USD', shares: 5,
            prices: {
                '2026-12-06 20:00': 82.98, '2026-12-06 20:30': 83.02,
                '2026-12-07 03:00': 83.50, '2026-12-07 03:37': 84.02,
            },
        },
    ];
    const buildSeries = (usPending) => fixtures.map(({ticker, currency, shares, prices}) => {
        const values = rawDates.map((date) => usPending && ticker === 'HSBC' ? null : prices[date] ?? null);
        const candles = values.map((close, index) => ({
            x: index,
            o: close,
            h: close,
            l: close,
            c: close,
            v: close === null ? null : 100,
            synthetic: false,
        }));
        return {
            ticker,
            quote_currency: currency,
            ordinary_shares_per_unit: shares,
            raw_dates: rawDates,
            dates: rawDates,
            prices: values,
            candlestick_prices: candles,
        };
    });
    const seededTickers = {AAPL: 'HSBA.L', NVDA: '5.HK', MSFT: 'HSBC'};

    await page.route('**/workspaces/prices?*', async (route) => {
        const request = new URL(route.request().url());
        const seedPage = new URL('/workspaces/prices?ticker=AAPL&ticker=NVDA&ticker=MSFT&range=1y', request);
        const response = await route.fetch({url: seedPage.href});
        const seededHtml = (await response.text())
            .replace(/\b(AAPL|NVDA|MSFT)\b/g, (ticker) => seededTickers[ticker]);
        if (request.searchParams.get('range') !== '1d' && request.searchParams.get('period') !== '1d') {
            await route.fulfill({response, body: seededHtml});
            return;
        }
        const overnight = request.searchParams.get('overnight') !== '0';
        const html = seededHtml
            .replace(/(<option value="1y")\s+selected/, '$1')
            .replace('<option value="1d"', '<option value="1d" selected')
            .replace(/(<div\b[^>]*data-one-day-overnight-field[^>]*)>/, (_match, field) => (
                field.replace('data-overnight-source-ready="0"', 'data-overnight-source-ready="1"').replace(/\s+hidden$/, '') + '>'
            ))
            .replace(/(<input id="include_overnight_hours"[^>]*)>/, (_match, input) => (
                input.replace(/\s+(disabled|checked)\b/g, '') + (overnight ? ' checked>' : '>')
            ))
            .replace('data-overnight-opt-out disabled', 'data-overnight-opt-out')
            .replace(/<article\b[^>]*price-subplots-surface[^>]*>/, (article) => (
                article.replace(/ data-price-compare-(?:range-mode|period|trading-date|overnight)="[^"]*"/g, '')
                    .replace(/>$/, ` data-price-compare-range-mode="exact" data-price-compare-period="1d" data-price-compare-trading-date="${tradingDate}" data-price-compare-overnight="${Number(overnight)}">`)
            ))
            .replace(/(data-price-compare-axis-timezone) hidden/, '$1')
            .replace(/(<script[^>]*id="worthward_state"[^>]*>)([\s\S]*?)(<\/script>)/,
                (_match, prefix, original, suffix) => {
                    const state = JSON.parse(original);
                    state.comparisonCurrentDate = tradingDate;
                    state.chart.tradingDate = tradingDate;
                    state.chart.series = buildSeries(true);
                    state.chart.usSessionWindows = usSessionWindows;
                    state.chart.profiles = fixtures.map(({ticker}) => ({ticker, company_name: 'HSBC Holdings plc'}));
                    return prefix + JSON.stringify(state).replaceAll('<', '\\u003c') + suffix;
                });
        await route.fulfill({response, body: html});
    });
    const observedSessions = [];
    await page.route('**/api/market-session/us-equity?*', async (route) => {
        const endpoint = new URL(route.request().url());
        endpoint.searchParams.set('as_of', asOf.toISOString());
        const response = await route.fetch({url: endpoint.href});
        observedSessions.push((await response.json()).session);
        await route.fulfill({response});
    });

    const liveRequests = [];
    let usPending = false;
    let releaseLiveResponse;
    const liveResponseGate = new Promise((resolve) => { releaseLiveResponse = resolve; });
    await page.route('**/api/compare/live?*', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        liveRequests.push(params);
        const usExcluded = params.get('overnight') === '0';
        await liveResponseGate;
        const asOfNewYork = new Date(asOf.getTime() - 5 * 60 * 60_000).toISOString().slice(0, 19) + '-05:00';
        await route.fulfill({
            json: {
                success: true,
                period: '1d',
                axisDate: tradingDate,
                currentComparisonDate: tradingDate,
                liveDate: tradingDate,
                liveSessionActive: true,
                sources: {'HSBA.L': 'local', '5.HK': 'local', HSBC: usExcluded ? 'excluded' : usPending ? 'pending' : 'longbridge'},
                usSessionWindows,
                marketSessions: {
                    'HSBA.L': {
                        session: 'intraday', session_date: tradingDate, as_of: asOfNewYork,
                        session_start: '2026-12-07 03:00', session_end: '2026-12-07 11:30',
                        is_realtime_allowed: true,
                    },
                    '5.HK': {
                        session: 'off', session_date: tradingDate, as_of: asOfNewYork,
                        is_realtime_allowed: false,
                    },
                },
                series: buildSeries(usPending || usExcluded),
            },
        });
    });

    const subplot = (ticker) => page.locator(`[data-price-subplot][data-ticker="${ticker}"]`);
    const usSubplot = subplot('HSBC');
    const usMarker = usSubplot.locator('[data-price-market-session-marker]');
    const usNoData = usSubplot.locator('[data-price-subplot-no-data]');
    const londonMarker = subplot('HSBA.L').locator('[data-price-market-session-marker]');
    const londonStatus = subplot('HSBA.L').locator('[data-price-subplot-market-status]');
    try {
        await page.goto('/workspaces/prices?ticker=HSBA.L&ticker=0005.HK&ticker=HSBC&range=1d');
        await expect.poll(() => liveRequests.length).toBeGreaterThan(0);
        expect(liveRequests[0].getAll('ticker')).toEqual(['HSBA.L', '5.HK', 'HSBC']);
        expect(liveRequests[0].get('axis_date')).toBe(tradingDate);
        expect(liveRequests[0].get('live_date')).toBe(tradingDate);
        expect(liveRequests[0].get('overnight')).toBe('1');
        await expect(usNoData).toContainText('No minute prices for this trading date');
        await expect(usNoData).toBeVisible();
        await expect(usMarker).toBeHidden();
        const schedule = page.getByRole('list', {name: 'US exchange schedule in New York time'});
        await expect(schedule).toBeVisible();
        await expect(schedule.locator('[data-price-us-window="pre_open"]')).toContainText(/Before exchange open\s+20:00–21:00/);
        await expect(schedule.locator('[data-price-us-window="maintenance"]')).toBeHidden();
        await expect(schedule.locator('[data-price-us-window="exchange_overnight"]')).toContainText(/21:00–04:00\s+Nasdaq 03:55/);
        const scales = await page.locator('[data-price-subplot-canvas]').evaluateAll((canvases) => (
            canvases.map((canvas) => {
                const chart = window.Chart.getChart(canvas);
                return {left: chart.scales.x.left, right: chart.scales.x.right, ticks: chart.data.labels.length};
            })
        ));
        expect(scales).toHaveLength(3);
        for (const scale of scales) {
            expect(scale.ticks).toBe(rawDates.length);
            expect(scale.left).toBeCloseTo(scales[0].left, 0);
            expect(scale.right).toBeCloseTo(scales[0].right, 0);
        }
    } finally {
        releaseLiveResponse();
    }
    await expect(usNoData).toBeHidden();
    await expect(usMarker).toBeVisible();
    await expect(londonMarker).toBeVisible();
    await expect(subplot('5.HK').locator('[data-price-market-session-marker]')).toBeHidden();
    const usUnit = usSubplot.locator('[data-price-listing-unit]');
    await expect(usUnit).toContainText('USD per ADS');
    await expect(usUnit).toHaveAttribute('title', '1 ADS = 5 ordinary shares');
    await expect(page.locator('[data-price-compare-axis-timezone]')).toHaveText('New York time');

    const canvasFor = (ticker) => subplot(ticker).locator('canvas');
    const plot = (ticker) => canvasFor(ticker).evaluate((canvas) => {
        const chart = window.Chart.getChart(canvas);
        return chart.data.labels.flatMap((label, index) => {
            const value = chart.data.datasets[0].data[index];
            return Number.isFinite(value) ? [{label, value}] : [];
        });
    });
    for (const fixture of fixtures) {
        expect(await plot(fixture.ticker)).toEqual(
            Object.entries(fixture.prices).map(([label, value]) => ({label, value})),
        );
    }
    // A 24-hour axis has more minute indices than horizontal pixels, so give
    // the Chart.js hover callback the exact index for these tooltip assertions.
    const hoverAt = (ticker, date) => canvasFor(ticker).evaluate((canvas, timestamp) => {
        const chart = window.Chart.getChart(canvas);
        const index = chart.data.labels.indexOf(timestamp);
        chart.options.onHover({y: chart.chartArea.top}, [{index}], chart);
    }, date);
    const tooltip = page.locator('.price-shared-tooltip');

    await hoverAt('5.HK', '2026-12-06 20:30');
    await expect(tooltip).toContainText('09:30 HKT');
    await expect(tooltip).toContainText('01:30 GMT');
    await expect(tooltip).toContainText('20:30 EST (-1)');
    await expect(tooltip).toContainText('HKD 129.80');

    await hoverAt('HSBA.L', '2026-12-07 03:00');
    await expect(tooltip).toContainText('08:00 GMT');
    await expect(tooltip).toContainText('GBX 1,262.60');
    await expect(tooltip).toContainText('USD 83.50');

    await page.setViewportSize({width: 600, height: 841});
    const sidebar = page.locator('#sidebar_toggle');
    if (await sidebar.getAttribute('aria-expanded') === 'true') await sidebar.click();
    await expect(sidebar).toHaveAttribute('aria-expanded', 'false');
    const controls = page.locator('#price_compare_controls_toggle');
    if (await controls.getAttribute('aria-expanded') === 'true') await controls.click();
    await expect(controls).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-price-compare-axis-timezone]')).toBeVisible();
    for (const fixture of fixtures) {
        await expect(subplot(fixture.ticker).locator('[data-price-listing-unit]')).toBeVisible();
    }
    await expect(page.getByRole('list', {name: 'US exchange schedule in New York time'})).toBeVisible();
    const positions = await canvasFor('HSBC').evaluate((canvas) => {
        const chart = window.Chart.getChart(canvas);
        const boundary = (timestamp) => chart.scales.x.getPixelForValue(chart.data.labels.indexOf(timestamp));
        return {
            bands: chart.$priceUsSessionBands,
            preOpen: boundary('2026-12-06 20:00'),
            officialOpen: boundary('2026-12-06 21:00'),
            officialClose: boundary('2026-12-07 04:00'),
        };
    });
    expect(positions.bands).toEqual([
        {kind: 'pre_open', left: positions.preOpen, right: positions.officialOpen},
        {kind: 'exchange_overnight', left: positions.officialOpen, right: positions.officialClose},
    ]);
    const markerPosition = (ticker) => subplot(ticker).evaluate((panel) => {
        const canvas = panel.querySelector('canvas');
        const chart = window.Chart.getChart(canvas);
        const index = chart.data.labels.indexOf('2026-12-07 03:37');
        const value = chart.data.datasets[0].data[index];
        const canvasRect = canvas.getBoundingClientRect();
        const markerRect = panel.querySelector('[data-price-market-session-marker]').getBoundingClientRect();
        const markerX = markerRect.left + markerRect.width / 2 - canvasRect.left;
        const markerY = markerRect.top + markerRect.height / 2 - canvasRect.top;
        const expectedX = chart.scales.x.getPixelForValue(index) * canvasRect.width / chart.width;
        const expectedY = chart.scales.y.getPixelForValue(value) * canvasRect.height / chart.height;
        return {
            error: Math.hypot(markerX - expectedX, markerY - expectedY),
            horizontalFraction: markerX / canvasRect.width,
        };
    });
    for (const ticker of ['HSBA.L', 'HSBC']) {
        await expect.poll(async () => (await markerPosition(ticker)).error).toBeLessThanOrEqual(1);
        expect((await markerPosition(ticker)).horizontalFraction).toBeLessThan(0.65);
    }

    // Retain the same-date overnight history during a pending provider result.
    // Once premarket starts, the 03:37 overnight bar is still just three minutes
    // old but can no longer light the current-session indicator.
    usPending = true;
    const overnightAsOf = asOf;
    asOf = new Date('2026-12-07T09:00:00Z');
    await page.clock.fastForward(asOf.getTime() - overnightAsOf.getTime());
    await expect.poll(() => observedSessions.at(-1)).toBe('pre');
    await expect(usMarker).toBeHidden();
    await page.evaluate(() => window.WORTHWARD_BOOTSTRAP.refreshPriceCompareLive());
    await expect(usNoData).toBeHidden();
    expect((await plot('HSBC')).at(-1)).toEqual({label: '2026-12-07 03:37', value: 84.02});
    await expect(londonMarker).toBeVisible();
    await expect(londonMarker).toHaveAttribute('data-marker-state', 'delayed');
    await expect(londonMarker).toHaveAccessibleName('HSBA.L: Latest price delayed');
    await expect.poll(async () => (await markerPosition('HSBA.L')).error).toBeLessThanOrEqual(1);
    expect(await londonMarker.evaluate((marker) => getComputedStyle(marker, '::before').content)).toBe('none');
    await expect(londonStatus).toHaveAttribute('data-state', 'delayed');
    await expect(londonStatus).toHaveText('Market open · Latest minute delayed');
    expect((await plot('HSBA.L')).at(-1)).toEqual({label: '2026-12-07 03:37', value: 1_265.40});

    const controlsToggle = page.locator('[data-workspace-controls-toggle]');
    if (await controlsToggle.getAttribute('aria-expanded') === 'false') await controlsToggle.click();
    const overnightSwitch = page.getByRole('checkbox', {name: 'Overnight'});
    await expect(overnightSwitch).toBeChecked();
    expect(new URL(page.url()).searchParams.has('overnight')).toBe(false);
    await overnightSwitch.uncheck();
    await expect(page).toHaveURL(/overnight=0/);
    await expect.poll(() => liveRequests.at(-1)?.get('overnight')).toBe('0');
    await expect(page.locator('[data-price-compare-overnight]')).toHaveAttribute('data-price-compare-overnight', '0');

    const setPeriod = (period) => page.locator('#period').evaluate((select, value) => {
        select.value = value;
        select.dispatchEvent(new Event('change', {bubbles: true}));
    }, period);
    await setPeriod('1y');
    await expect(page.locator('[data-price-compare-period]')).toHaveAttribute('data-price-compare-period', '1y');
    expect(new URL(page.url()).searchParams.get('overnight')).toBe('0');
    await setPeriod('1d');
    await expect(page.locator('[data-price-compare-period]')).toHaveAttribute('data-price-compare-period', '1d');
    await expect(overnightSwitch).toBeVisible();
    await expect(overnightSwitch).not.toBeChecked();
    expect(new URL(page.url()).searchParams.get('overnight')).toBe('0');

    await overnightSwitch.check();
    await expect(page).toHaveURL(/overnight=1/);
    await expect.poll(() => liveRequests.at(-1)?.get('overnight')).toBe('1');
});

test('retries a transient per-ticker chip error without discarding successful profiles', async ({page}) => {
    const requests = [];
    const buildOhlcv = (tickerIndex) => Array.from({length: 12}, (_, rowIndex) => {
        const close = 100 + (tickerIndex * 50) + rowIndex;
        return {
            t: `2026-07-${String(rowIndex + 1).padStart(2, '0')} 00:00`,
            o: close - 1,
            h: close + 2,
            l: close - 2,
            c: close,
            v: 100_000 + (rowIndex * 1_000),
        };
    });
    await page.route('**/api/compare/chips**', async (route) => {
        const tickers = new URL(route.request().url()).searchParams.getAll('ticker');
        requests.push(tickers);
        const recovered = requests.length > 1;
        await route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
                success: true,
                series: tickers
                    .filter((ticker) => recovered || ticker !== 'NVDA')
                    .map((ticker) => ({
                        ticker,
                        source: 'longbridge-daily-ohlcv',
                        ohlcv: buildOhlcv(ticker === 'NVDA' ? 1 : 0),
                    })),
                errors: recovered ? {} : {NVDA: 'Temporary Longbridge failure.'},
            }),
        });
    });

    await page.goto('/workspaces/prices?ticker=AAPL&ticker=NVDA&range=1y');
    await page.evaluate(() => {
        window.WORTHWARD_APP.chart.series.forEach((item) => {
            item.ohlcv = [];
        });
        window.WORTHWARD_BOOTSTRAP.initPriceCompareWorkspace();
    });
    await page.locator('label[for="show_chips"]').click();

    await expect.poll(() => requests.length).toBeGreaterThanOrEqual(2);
    expect(requests[0]).toEqual(['AAPL', 'NVDA']);
    expect(requests[1]).toEqual(['NVDA', 'AAPL']);
    await expect(page.locator('[data-price-subplot-canvas][data-chip-source="ohlcv-estimate"]')).toHaveCount(2);
    await expect(page.locator('[data-chips-chart-status]')).toBeEmpty();
});

test('does not request a Longbridge fallback for a ticker with usable local OHLCV', async ({page}) => {
    const requests = [];
    const buildOhlcv = (basePrice) => Array.from({length: 12}, (_, rowIndex) => {
        const close = basePrice + rowIndex;
        return {
            t: `2026-08-${String(rowIndex + 1).padStart(2, '0')} 00:00`,
            o: close - 1,
            h: close + 2,
            l: close - 2,
            c: close,
            v: 100_000 + (rowIndex * 1_000),
        };
    });
    await page.route('**/api/compare/chips**', async (route) => {
        const tickers = new URL(route.request().url()).searchParams.getAll('ticker');
        requests.push(tickers);
        await route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
                success: true,
                series: tickers.map((ticker, index) => ({
                    ticker,
                    source: 'longbridge-daily-ohlcv',
                    ohlcv: buildOhlcv(100 + (index * 50)),
                })),
                errors: {},
            }),
        });
    });

    await page.goto('/workspaces/prices?ticker=AAPL&ticker=NVDA&ticker=MSFT&range=1y');
    await page.evaluate((localOhlcv) => {
        const tickers = ['000660.KS', '7709.HK', 'DRAM'];
        window.WORTHWARD_APP.chart.series.forEach((item, index) => {
            item.ticker = tickers[index];
            item.ohlcv = index === 0 ? localOhlcv : [];
        });
        window.WORTHWARD_APP.chart.profiles.forEach((profile, index) => {
            profile.ticker = tickers[index];
        });
        document.querySelectorAll('[data-price-subplot]').forEach((section, index) => {
            section.dataset.ticker = tickers[index];
        });
        window.WORTHWARD_BOOTSTRAP.initPriceCompareWorkspace();
    }, buildOhlcv(280_000));
    await page.locator('label[for="show_chips"]').click();

    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0]).toEqual(['7709.HK', 'DRAM']);
    await expect(page.locator('[data-price-subplot-canvas][data-chip-source="ohlcv-estimate"]')).toHaveCount(3);
    await expect(page.locator('[data-chips-chart-status]')).toBeEmpty();
});
