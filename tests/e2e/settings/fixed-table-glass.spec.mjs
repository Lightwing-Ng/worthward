/* Code version: v1.0.0 */
import {expect, test} from '@playwright/test';
import {expectFrostedBackdrop, glassPattern} from '../support/frosted-glass.mjs';

const language = '.settings-language-panel.is-active .settings-language-table-shell';
const strategy = '.settings-strategy-card[open] .settings-strategy-params-table-shell';

async function expectSingleHeader(shell) {
    const header = shell.locator(':scope > [data-table-header]');
    await expect(header).toBeVisible();
    await expect(header).toHaveCSS('backdrop-filter', 'blur(12px)');
    await expect.poll(() => shell.evaluate(node => {
        const title = node.querySelector(':scope > [data-table-header]').getBoundingClientRect();
        const port = node.querySelector(':scope > .scrollable-data-table-scroll');
        const body = port.querySelector('table').getBoundingClientRect();
        return Math.max(
            Math.abs(port.getBoundingClientRect().top - title.top),
            Math.abs(body.top + port.scrollTop - title.bottom),
        );
    })).toBeLessThanOrEqual(1);
}

for (const colorScheme of ['light', 'dark']) {
    test(`Settings tables reserve a single frosted header in ${colorScheme} mode`, async ({page}) => {
        await page.setViewportSize({width: 1_280, height: 900});
        await page.emulateMedia({colorScheme, reducedMotion: 'reduce'});
        await page.goto('/settings/general');
        const shell = page.locator(language);
        await expectSingleHeader(shell);
        // Limit the real scrollport so the same check works with a short translations page.
        const scroll = shell.locator('.scrollable-data-table-scroll');
        await scroll.evaluate((port, pattern) => {
            port.style.maxHeight = '180px';
            const row = port.querySelector('tbody tr');
            row.style.background = pattern;
            row.style.height = '400px';
            port.scrollTop = 115;
        }, glassPattern);
        await expect.poll(() => scroll.evaluate(port => port.scrollTop)).toBeGreaterThan(80);
        await expectFrostedBackdrop(shell.locator('[data-table-header]'), `${language} > [data-table-header]`);
        await page.locator('[data-language-tab="history"]').click();
        await expect(shell.locator('.settings-language-history-table[data-table-header]')).toBeVisible();
        await expectSingleHeader(shell);
        await page.goto('/settings/local-market-store');
        await expectSingleHeader(page.locator('#local_store_region'));
        await page.goto('/settings/strategies');
        if (!await page.locator(strategy).count()) {
            await page.locator('.settings-strategy-card:has(.settings-strategy-params-table-shell) > summary').first().click();
        }
        await expectSingleHeader(page.locator(strategy).first());
        await page.setViewportSize({width: 390, height: 844});
        const mobile = page.locator(strategy).first();
        await expect(mobile.locator('[data-table-header]')).toBeHidden();
        await expect(mobile.locator('.scrollable-data-table-scroll > table')).toHaveCSS('margin-top', '0px');
    });
}
