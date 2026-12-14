/* Browser write and suggestion security regressions. Code version: v1.0.2 */
import {expect, test} from '@playwright/test';

test('native Settings submissions and the global language toggle retain session proof', async ({page}) => {
    await page.goto('/settings/general');
    const form = page.locator('.settings-date-format-form');
    await expect(form.locator('[name="csrf_token"]')).not.toHaveValue('');
    const response = page.waitForResponse((response) => response.url().endsWith('/settings/general/action') && response.request().method() === 'POST');
    await Promise.all([
        page.waitForEvent('domcontentloaded'),
        form.evaluate((form) => form.requestSubmit()),
    ]);
    expect((await response).status()).toBe(303);
    await page.waitForLoadState('domcontentloaded');
    await expect(page.locator('#global_language_toggle')).toHaveAttribute('data-bound-language-toggle', '1');
    const originalLanguage = await page.evaluate(() => window.WORTHWARD_APP.language.code);
    await page.locator('#global_quick_actions').hover();
    await expect(page.locator('#global_language_toggle')).toHaveCSS('opacity', '1');
    try {
        // The toggle reloads the page after consuming the response body.
        const [cycle] = await Promise.all([
            page.waitForResponse('**/api/settings/language/cycle'),
            page.waitForEvent('domcontentloaded'),
            page.locator('#global_language_toggle').click(),
        ]);
        expect(cycle.request().headers()['x-csrf-token']).toBeTruthy();
        expect(cycle.status()).toBe(200);
        expect(await page.evaluate(() => window.WORTHWARD_APP.language.code)).not.toBe(originalLanguage);
    } finally {
        // The shared E2E store must be restored even if a navigation assertion fails.
        const restored = await page.evaluate(async (language) => {
            const response = await fetch('/api/settings/language', {
                method: 'POST',
                headers: {'Content-Type': 'application/json', 'X-CSRF-Token': window.WORTHWARD_APP.security.investmentCsrfToken},
                body: JSON.stringify({language}),
            });
            return {status: response.status, language: (await response.json()).language};
        }, originalLanguage);
        expect(restored).toEqual({status: 200, language: originalLanguage});
    }
});

for (const workspace of ['comparison', 'live-trading']) {
    test(`${workspace} suggestions render hostile provider fields as text`, async ({page}) => {
        const name = '<img src=x onerror="window.__suggestionInjected=1">';
        const symbol = 'X" data-injected="yes';
        await page.route('**/api/symbol-search**', (route) => route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify([{source: 'remote', symbol, name, logo_url: '/missing" onerror="window.__suggestionInjected=1'}]),
        }));
        if (workspace === 'live-trading') {
            await page.route('**/api/live-trading/positions**', (route) => route.fulfill({
                contentType: 'application/json', body: JSON.stringify({success: true, positions: []}),
            }));
            const response = await page.context().request.post('/trade/live-trading/unlock', {
                form: {pin: process.env.WORTHWARD_LIVE_TRADING_PIN || '123456'},
            });
            expect(response.status()).toBe(200);
            await page.goto('/trade/live-trading');
        } else {
            await page.goto('/workspaces/compare');
        }
        const input = page.locator(workspace === 'live-trading' ? '#live_trading_ticker' : '#ticker_1');
        await input.fill('XYZ');
        const suggestion = page.locator('.suggestion-item').first();
        await expect(suggestion).toBeVisible();
        await expect(suggestion.locator('.suggestion-name')).toHaveText(name);
        await expect(suggestion).toHaveAttribute('data-symbol', symbol);
        await expect(suggestion.locator('[onerror], [data-injected]')).toHaveCount(0);
        expect(await page.evaluate(() => window.__suggestionInjected)).toBeUndefined();
    });
}
