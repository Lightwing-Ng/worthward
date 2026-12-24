/* Code version: v1.0.1 */
import {expect, test} from '@playwright/test';
import {mockInvestmentReadApis} from '../critical_flows/support.mjs';
import {expectBlurredLabel} from '../support/frosted-glass.mjs';

// Recolor only the text of the actual rows. Differencing two renders cancels
// the menu's own labels, icons and background, leaving the underlying glyphs.
async function readGlyphs(menu, body, surface, clear = false) {
    const capture = async color => {
        const style = `${body} :is(td, td *) { -webkit-text-fill-color: ${color} !important; }
            ${clear ? surface + ' {backdrop-filter: none !important; -webkit-backdrop-filter: none !important;}' : ''}`;
        return (await menu.screenshot({style, scale: 'css', animations: 'disabled'})).toString('base64');
    };
    return menu.page().evaluate(async images => {
        const [red, blue] = await Promise.all(images.map(async encoded => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + encoded;
            await image.decode();
            const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
            ctx.drawImage(image, 0, 0);
            return ctx.getImageData(0, 0, image.width, image.height).data;
        }));
        const delta = [];
        for (let i = 0; i < red.length; i += 4) {
            delta.push(Math.max(0, red[i] - blue[i] + blue[i + 2] - red[i + 2]));
        }
        delta.sort((a, b) => a - b);
        return {peak: delta[Math.floor(delta.length * 0.99)], mean: delta.reduce((a, b) => a + b) / delta.length};
    }, [await capture('red'), await capture('blue')]);
}

for (const [field, shell, attribute] of [
    ['Type', '[data-style-token-table-filter-demo]', 'style-token-table-filter'],
    ['Side', '#history_table_wrap', 'investment-side-filter'],
    ['Broker', '#history_table_wrap', 'investment-broker-filter'],
    ['Currency', '#history_table_wrap', 'investment-currency-filter'],
    ['Description', '#history_table_wrap', 'investment-description-filter'],
    ['Time', '.investment-stock-details-table-shell', 'investment-stock-details-time-filter'],
]) {
    test(`the ${field} menu blurs text from the table below it`, async ({page}) => {
        await page.setViewportSize({width: 1280, height: 1180});
        if (field === 'Type') {
            await page.goto('/settings/style-tokens');
        } else {
            await mockInvestmentReadApis(page, {
                transactions: Array.from({length: 24}, (_, i) => field === 'Description' ? {
                    ledger_no: i + 1, broker: i % 2 ? 'hsbc' : 'ibkr', currency: 'USD',
                    date: '2026-02-02', type: i % 2 ? 'deposit' : 'withdrawal', amount: i % 2 ? 200 : -200,
                    description: `Transfer reference ${i + 1}`,
                } : {
                    ledger_no: i + 1, broker: 'ibkr', ticker: 'DRAM', currency: 'USD',
                    date: '2026-02-02', type: 'buy', quantity: 1, price: 20, amount: -20,
                }),
                priceHistoryByTicker: {DRAM: [{date: '2026-02-02', close: 20}, {date: '2026-02-03', close: 21}]},
                intradayRows: () => [],
            });
            await page.goto('/trade/investment?view=holdings' + (field === 'Time' ? '&ticker=DRAM&range=ytd' : ''));
        }
        const trigger = page.locator(`${shell} [data-${attribute}-trigger]`);
        await trigger.evaluate(el => el.scrollIntoView({block: 'center', behavior: 'instant'}));
        await trigger.hover({force: true});
        await trigger.click();
        const surface = `body > [data-${attribute}-${field === 'Time' ? 'panel' : 'dropdown'}]`;
        const menu = page.locator(surface);
        await expect(menu).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const body = shell + ' .scrollable-data-table-scroll';
        const glass = await readGlyphs(menu, body, surface);
        const clear = await readGlyphs(menu, body, surface, true);
        expect(clear.peak).toBeGreaterThan(20);
        expect(glass.mean).toBeGreaterThan(0.1);
        expect(glass.peak).toBeLessThan(clear.peak / 3);
    });
}

for (const colorScheme of ['light', 'dark']) {
    test(`Broker menu blurs the import method in ${colorScheme} mode`, async ({page}) => {
        await page.setViewportSize({width: 865, height: 1180});
        await page.emulateMedia({colorScheme});
        await mockInvestmentReadApis(page, {transactions: []});
        await page.goto('/trade/investment?view=holdings');
        await page.locator('#toggle_form_button').click();
        await page.locator('[aria-controls="investment_import_broker_dropdown"]').click();
        const menu = page.locator('#investment_import_broker_dropdown');
        await expect(menu).toBeVisible();
        await menu.evaluate(node => Promise.all(node.getAnimations().map(a => a.finished)));
        await expectBlurredLabel(menu, '#investment_import_hsbc_mode_label');
    });
}
