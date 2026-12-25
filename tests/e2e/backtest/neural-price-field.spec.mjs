/* Neural Price Field UI integration. Code version: v1.7.3 */
import {expect, test} from '@playwright/test';
import {
    closeBacktestParameterOverlay,
    openBacktestParameterOverlay,
} from '../support/backtest-parameter-overlay-helper.mjs';

const architectures = ['patchtst', 'tsmixer', 'nhits', 'timexer'];
const urlFor = (architecture) => `/workspaces/backtest?ticker=NVDA&strategy=${architecture}-price-field`
    + '&range=exact&from=2024-07-14&to=2026-07-14&period=2y&interval=1d&show_trade_details=0'
    + '&compute_backend=CPU&epochs=1&lookback=8&hidden_size=8&training_window=64&retrain_interval=20&cell_display_threshold=0';

for (const width of [1024, 390]) {
    test(`four neural strategies share training and complete direct-horizon detail at ${width}px`, {tag: '@ml'}, async ({page}, testInfo) => {
        test.setTimeout(120_000);
        await page.setViewportSize({width, height: 1100});
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.route('**/api/price-field-training?*', (route) => route.fulfill({json: {success: true, protocol_version: 3, runs: []}}));
        for (const architecture of architectures) {
            await page.goto(urlFor(architecture));
            await openBacktestParameterOverlay(page);
            const menu = page.locator('[data-strategy-action-slot="price-field-training"] [data-lstm-training-menu]');
            await expect(menu.getByRole('button', {name: 'Start training', exact: true})).toBeEnabled();
            const contract = await page.evaluate(() => {
                const result = window.WORTHWARD_APP.backtestResult;
                const presentation = result.strategy_presentation;
                return {kind: presentation.distribution_kind, horizon: presentation.max_horizon,
                    score: presentation.diagnostics.probability_score_pct,
                    skill: presentation.diagnostics.crps_skill_score,
                    count: presentation.diagnostics.valid_pairs, backend: presentation.device.resolved,
                    fields: document.querySelectorAll('[data-strategy-param-input]').length,
                    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth};
            });
            expect(contract.kind).toBe('direct-normal-horizon');
            expect(contract.horizon).toBe(20);
            expect(Number.isFinite(contract.skill)).toBe(true);
            expect(contract.count).toBeGreaterThan(0);
            expect(contract.backend).toBe('cpu');
            expect(contract.fields).toBeGreaterThan(50);
            expect(contract.overflow).toBeLessThanOrEqual(1);
            const skill = page.locator('[data-backtest-metric="probability-field-distribution-skill"]');
            const evidence = page.locator('[data-backtest-metric="probability-field-forecast-evidence"]');
            await expect(skill.locator('.trade-metric-label')).toHaveText('CRPS skill vs baseline');
            await expect(skill).toHaveAttribute('data-probability-field-metric', 'standardized-1-20d-crps-skill-vs-causal-baseline');
            await expect(skill).toHaveAttribute('title', /Equal-weighted mean of historical causal walk-forward CRPS skill/);
            await expect(skill).toHaveAttribute('title', /all 20 horizons and every eligible forecast pair/);
            await expect(evidence.locator('.trade-metric-label')).toHaveText('1–20d forecast coverage');
            await expect(evidence).toHaveAttribute('data-probability-field-metric', 'standardized-1-20d-coverage-and-calibration');
            await expect(evidence).toHaveAttribute('title', /not a count of independent observations/);
            const detailOverflow = await page.locator('.trade-metric-card--diagnostic .trade-metric-detail').evaluateAll(
                (details) => details.map((detail) => detail.scrollWidth - detail.clientWidth),
            );
            expect(detailOverflow.every((overflow) => overflow <= 1)).toBe(true);
            await expect(page.locator('[data-backtest-metric="probability-field-probability-score"]')).toHaveCount(0);
            await expect(page.locator('[data-backtest-metric="probability-field-direction-hit-rate"]')).toHaveCount(0);
            await closeBacktestParameterOverlay(page);
            await page.locator('label[for="backtest_history_probability"]').click();
            await expect(page.locator('[data-backtest-probability-detail-status]')).toContainText('Direct close-price forecasts: 1–20 trading days');
            await expect(page.locator('[data-backtest-probability-detail-status]')).toContainText('Log-price scale');
            await expect.poll(() => page.locator('[data-backtest-probability-detail-grid] [data-horizon]').evaluateAll(
                (cells) => new Set(cells.map((cell) => Number(cell.dataset.horizon))).size,
            )).toBe(20);
            const detailDomain = await page.locator('#backtest_probability_detail_panel').evaluate((panel) => {
                const grid = panel.querySelector('[data-backtest-probability-detail-grid]');
                const firstCell = grid?.querySelector('[data-horizon]');
                const upperAnchorCell = grid?.querySelector('[data-row="11"][data-column="0"]');
                const lowerAnchorCell = grid?.querySelector('[data-row="12"][data-column="0"]');
                const gridRect = grid?.getBoundingClientRect();
                const cellRect = firstCell?.getBoundingClientRect();
                const gridStyle = grid ? getComputedStyle(grid) : null;
                return {
                    kind: panel.dataset.priceDomain,
                    scale: panel.dataset.priceScale,
                    lower: Number(panel.dataset.priceDomainLower),
                    upper: Number(panel.dataset.priceDomainUpper),
                    anchor: Number(panel.querySelector('[data-backtest-probability-detail-anchor]')?.dataset.price),
                    upperAnchorBoundary: Number(upperAnchorCell?.dataset.lowerPrice),
                    lowerAnchorBoundary: Number(lowerAnchorCell?.dataset.upperPrice),
                    gridWidth: Number(gridRect?.width),
                    gridHeight: Number(gridRect?.height),
                    cellWidth: Number(cellRect?.width),
                    cellHeight: Number(cellRect?.height),
                    columnGap: Number.parseFloat(gridStyle?.columnGap || ''),
                    rowGap: Number.parseFloat(gridStyle?.rowGap || ''),
                };
            });
            expect(detailDomain.kind).toBe('direct-forecast-log');
            expect(detailDomain.scale).toBe('symmetric-log-return');
            expect(detailDomain.lower).toBeLessThan(detailDomain.anchor);
            expect(detailDomain.upper).toBeGreaterThan(detailDomain.anchor);
            expect(Math.abs(
                Math.log(detailDomain.lower / detailDomain.anchor)
                + Math.log(detailDomain.upper / detailDomain.anchor),
            )).toBeLessThan(1e-9);
            expect(detailDomain.upperAnchorBoundary).toBeCloseTo(detailDomain.anchor, 9);
            expect(detailDomain.lowerAnchorBoundary).toBeCloseTo(detailDomain.anchor, 9);
            expect(detailDomain.columnGap).toBeCloseTo(2, 6);
            expect(detailDomain.rowGap).toBeCloseTo(2, 6);
            expect(
                (detailDomain.gridWidth + detailDomain.columnGap)
                / (detailDomain.gridHeight + detailDomain.rowGap),
            ).toBeCloseTo(20 / 24, 3);
            expect(Math.abs(detailDomain.cellWidth - detailDomain.cellHeight)).toBeLessThanOrEqual(0.25);
            if (architecture === 'timexer') await page.screenshot({path: testInfo.outputPath(`neural-price-field-${width}.png`), fullPage: true});
        }
        expect(errors).toEqual([]);
    });
}

test('completed probability history is model-scoped and restores its exact saved configuration', {tag: '@ml'}, async ({page}) => {
    test.setTimeout(60_000);
    let runs = [];
    const queries = [];
    await page.route('**/api/price-field-training?*', async (route) => {
        queries.push(new URL(route.request().url()).searchParams.get('strategy'));
        await route.fulfill({json: {success: true, protocol_version: 3, runs}});
    });
    await page.goto(urlFor('nhits').replace('show_trade_details=0', 'show_trade_details=1'));
    const configuration = await page.evaluate(() => {
        const form = document.querySelector('[data-backtest-parameter-form]');
        const field = (name) => form.querySelector(`[name="${name}"]:checked`) || form.querySelector(`[name="${name}"]`);
        return {strategy: 'nhits-price-field', ticker: 'NVDA', period: '2y', interval: '1d',
            range: field('range').value, from: field('from').value, to: field('to').value,
            initial_capital: Number(field('capital').value.replaceAll(',', '')),
            price_only: field('price_only').checked, reinvest_dividends: field('dividends').checked,
            stop_loss: field('stop_loss').checked, show_trade_details: field('show_trade_details').checked,
            params: Object.fromEntries([...form.querySelectorAll('[data-strategy-param-input][name]')].map(
                (input) => [input.name, input.type === 'checkbox' ? input.checked : input.value],
            ))};
    });
    const completed = {id: 'price-field-bbbbbbbbbbbbbbbbbbbbbbbb', strategy: 'nhits-price-field',
        ticker: 'NVDA', period: '2y', interval: '1d', started_at: '2026-09-07T00:00:00Z',
        status: 'completed', active: false, probability_score_pct: 55.21,
        probability_score_label: 'Complete-grid probability score', configuration, files: [],
        device: {resolved: 'mps', optimizer_steps: 1200, train_ms: 1250, infer_ms: 240}};
    runs = [completed, {...completed, id: 'price-field-cccccccccccccccccccccccc', strategy: 'tsmixer-price-field', ticker: 'QQQ'}];
    const menu = page.locator('[data-lstm-training-menu]');
    await expect(menu.locator('.lstm-training-history-select')).toHaveCount(1, {timeout: 10_000});
    await expect(menu.locator('.lstm-training-accuracy')).toHaveText('55.21%');
    await expect(menu.locator('.lstm-training-accuracy')).toHaveAttribute('title', 'Complete-grid probability score');
    await expect(page.locator('#backtest_history_surface')).toHaveAttribute('data-active-view', 'transactions');
    await expect(page.locator('#backtest_history_transactions')).toBeChecked();
    await page.evaluate(() => { window.__savedConfigurationDocument = true; });
    await menu.locator('.lstm-training-history-select').click();
    await expect(page).toHaveURL(/price_field_training_run=price-field-bbbbbbbbbbbbbbbbbbbbbbbb/);
    await expect.poll(() => page.evaluate(() => Boolean(window.__savedConfigurationDocument))).toBe(false);
    await expect(menu.locator('.lstm-training-history-select')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('label[for="backtest_history_probability"] span')).toHaveText('Price field');
    await expect(page.locator('#backtest_history_surface')).toHaveAttribute('data-active-view', 'probability');
    await expect(page.locator('#backtest_history_probability')).toBeChecked();
    await expect(page.locator('#backtest_history_transactions')).not.toBeChecked();
    await expect(page.locator('#backtest_probability_detail_panel')).toBeVisible();
    await expect.poll(() => page.locator('[data-backtest-probability-detail-grid] [data-horizon]').evaluateAll(
        (cells) => new Set(cells.map((cell) => Number(cell.dataset.horizon))).size,
    )).toBe(20);
    await menu.locator('.lstm-training-history-select').click();
    await expect(menu.locator('.lstm-training-history-details')).toContainText('Backend mps · 1,200 optimizer steps · 1.25 s training · 0.24 s inference');
    expect(queries.every((strategy) => strategy === 'nhits-price-field')).toBe(true);
    await page.goto(urlFor('tsmixer'));
    await expect(menu.locator('.lstm-training-history-select')).toHaveCount(1);
    await expect(menu.locator('.lstm-training-history-run')).toHaveText('QQQ');
    await expect(menu.locator('.lstm-training-history-select')).toHaveAttribute('aria-pressed', 'false');
});

test('a newly completed training run dismisses its progress and automatically restores its probability grid', {
    tag: ['@ml', '@task-progress'],
}, async ({page}) => {
    test.setTimeout(120_000);
    let runs = [];
    let startRequests = 0;
    let completedRun;
    const runId = 'price-field-dddddddddddddddddddddddd';
    await page.route('**/api/price-field-training?*', (route) => route.fulfill({
        json: {success: true, protocol_version: 3, runs},
    }));
    await page.route('**/api/price-field-training/start', async (route) => {
        startRequests += 1;
        const request = route.request().postDataJSON();
        const running = {
            id: runId, strategy: request.strategy, ticker: request.ticker,
            period: request.period, interval: request.interval,
            started_at: '2026-09-09T00:00:00Z', status: 'running', active: true,
            progress: {completed: 99_999_999, total: 100_000_000, percent: 100}, files: [],
        };
        runs = [running];
        completedRun = {
            ...running,
            status: 'completed',
            active: false,
            completed_at: '2026-09-09T01:00:00Z',
            progress: {completed: 100_000_000, total: 100_000_000, percent: 100},
            probability_score_pct: 56.25,
            probability_score_label: 'Complete-grid probability score',
            configuration: {
                ...request.configuration,
                strategy: request.strategy,
                ticker: request.ticker,
                period: request.period,
                interval: request.interval,
                params: request.params,
            },
        };
        await route.fulfill({status: 202, json: {success: true, run: running}});
    });

    await page.goto(urlFor('nhits'));
    const menu = page.locator('[data-lstm-training-menu]');
    const action = menu.getByRole('button', {name: 'Start training', exact: true});
    await expect(action).toBeEnabled();
    await page.evaluate(() => { window.__beforeAutomaticTrainingApply = true; });
    await action.click();
    const progress = menu.getByRole('progressbar');
    const label = menu.locator('.lstm-training-progress-label');
    const fill = menu.locator('.lstm-training-progress-fill');
    const expectIncompleteProgress = async () => {
        await expect(progress).toBeVisible();
        await expect(progress).toHaveAttribute('aria-valuenow', '99.9');
        await expect(progress).toHaveAttribute('aria-valuetext', 'Running · 99.9%');
        await expect(label).toHaveText('Running · 99.9%');
        expect(await fill.evaluate((node) => node.parentElement.clientWidth
            - node.getBoundingClientRect().width)).toBeGreaterThanOrEqual(0.9);
    };
    await expectIncompleteProgress();

    const previousProgress = await progress.elementHandle();
    const finalizingUpdate = page.waitForResponse(async (response) => {
        if (!new URL(response.url()).pathname.endsWith('/api/price-field-training') || !response.ok()) return false;
        const payload = await response.json();
        return payload.runs?.[0]?.active && payload.runs[0].progress.completed === 100_000_000;
    });
    runs = [{...runs[0], progress: completedRun.progress}];
    await finalizingUpdate;
    await page.waitForFunction((node) => !node.isConnected, previousProgress);
    await expectIncompleteProgress();

    runs = [completedRun];
    await expect(page).toHaveURL(new RegExp(`price_field_training_run=${runId}`), {timeout: 20_000});
    await expect.poll(() => page.evaluate(() => Boolean(window.__beforeAutomaticTrainingApply))).toBe(false);
    await expect(progress).toHaveCount(0);
    await expect(label).toHaveCount(0);
    await expect(fill).toHaveCount(0);
    await expect(action).toBeEnabled();
    await expect(menu.locator('.lstm-training-history-select')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#backtest_history_surface')).toHaveAttribute('data-active-view', 'probability');
    await expect(page.locator('#backtest_history_probability')).toBeChecked();
    await expect(page.locator('#backtest_probability_detail_panel')).toBeVisible();
    await expect.poll(() => page.locator('[data-backtest-probability-detail-grid] [data-horizon]').evaluateAll(
        (cells) => new Set(cells.map((cell) => Number(cell.dataset.horizon))).size,
    )).toBe(20);
    expect(startRequests).toBe(1);
});

for (const width of [1024, 390]) {
    test(`training actions preserve model identity and stopped state at ${width}px`, {tag: '@ml'}, async ({page}) => {
        test.setTimeout(60_000);
        await page.setViewportSize({width, height: 1100});
        let runs = [];
        let request;
        let releaseStart;
        const startPending = new Promise((resolve) => { releaseStart = resolve; });
        const run = {id: 'price-field-aaaaaaaaaaaaaaaaaaaaaaaa', strategy: 'tsmixer-price-field', ticker: 'NVDA',
            period: '2y', interval: '1d', started_at: '2026-09-07T00:00:00Z', status: 'running', active: true,
            progress: {percent: 40}, files: []};
        await page.route('**/api/price-field-training?*', async (route) => {
            expect(new URL(route.request().url()).searchParams.get('strategy')).toBe('tsmixer-price-field');
            await route.fulfill({json: {success: true, protocol_version: 3, runs}});
        });
        await page.route('**/api/price-field-training/start', async (route) => {
            request = route.request().postDataJSON();
            expect(route.request().headers()['x-csrf-token']).toBeTruthy();
            await startPending;
            runs = [run];
            await route.fulfill({status: 202, json: {success: true, run}});
        });
        await page.route('**/api/price-field-training/stop', async (route) => {
            expect(route.request().postDataJSON()).toEqual({run_id: run.id});
            runs = [{...run, status: 'stopped', active: false, configuration: null, result_available: false}];
            await route.fulfill({json: {success: true, run: runs[0]}});
        });
        await page.goto(urlFor('tsmixer'));
        await openBacktestParameterOverlay(page);
        const menu = page.locator('[data-lstm-training-menu]');
        const action = menu.locator('[data-lstm-training-action]');
        await expect(action).toBeEnabled();
        await action.click();
        await expect(action).toHaveText('Starting training…');
        await expect(action).toBeDisabled();
        releaseStart();
        await expect(action).toHaveText('Stop training');
        expect(request.strategy).toBe('tsmixer-price-field');
        expect(request.ticker).toBe('NVDA');
        expect(request.period).toBe('2y');
        expect(request.params.epochs).toBe('1');
        expect(request.params.lstm_epochs).toBeUndefined();
        await expect(menu.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
        await action.click();
        await expect(action).toHaveText('Start training');
        await expect(menu.locator('.lstm-training-history-entry')).toContainText('Stopped');
        await expect(menu.locator('.lstm-training-accuracy')).toHaveCount(0);
        await expect(menu.locator('.lstm-training-history-select')).toHaveAttribute('aria-pressed', 'false');
    });
}
