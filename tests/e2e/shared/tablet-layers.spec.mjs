/* Code version: v1.0.2 */
import {expect, expectInvestmentReady, mockInvestmentReadApis, test} from '../critical_flows/support.mjs';

test.use({isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: 'reduce'});

const ownsCenter = (target, owner) => target.evaluate((node, selector) => {
    const {x, y, width, height} = node.getBoundingClientRect();
    const hit = document.elementFromPoint(x + width / 2, y + height / 2);
    return selector ? Boolean(hit?.closest(selector)) : node.contains(hit);
}, owner);

async function openHoldings(page) {
    await mockInvestmentReadApis(page, {transactions: []});
    await page.goto('/trade/investment?view=holdings');
    await expect(page.locator('#toggle_form_button')).toBeVisible();
    await expectInvestmentReady(page);
}

test('tablet rotation preserves sidebar ownership, safe areas and modal hit targets', async ({page}) => {
    await openHoldings(page);
    await page.addStyleTag({content: `:root {
        --layout-page-inset-top: 24px;
        --layout-page-inset-right: 20px;
        --layout-page-inset-left: 18px;
    }`});
    const toggle = page.locator('#sidebar_toggle');
    const theme = page.locator('#global_theme_toggle');
    const dock = page.locator('.sidebar-dock');
    const workspace = page.locator('#workspace_panel');
    const backdrop = page.locator('#sidebar_backdrop');
    const setDialogVisible = visible => page.evaluate(open => {
        window.WORTHWARD_BOOTSTRAP.setWorkspaceModalVisible(open);
        return document.querySelector('main.page').inert;
    }, visible);
    const add = page.locator('#toggle_form_button');

    for (const [width, height] of [[768, 1024], [1024, 768], [820, 1180], [1194, 834], [834, 1194]]) {
        await page.setViewportSize({width, height});
        const overlay = width <= 900;
        if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.tap();
        await expect(workspace).toHaveJSProperty('inert', overlay);
        await expect(dock).toHaveJSProperty('inert', false);
        await expect(backdrop).toBeVisible({visible: overlay});
        await expect.poll(() => page.evaluate(() => {
            const [side, button, theme, dock] = ['#app_sidebar', '#sidebar_toggle',
                '#global_theme_toggle', '.sidebar-dock'].map(id => document.querySelector(id).getBoundingClientRect());
            return [side.right - button.right, button.top - side.top, button.top - theme.top,
                dock.left + dock.width / 2 - side.left - side.width / 2, side.bottom - dock.bottom].map(Math.round);
        })).toEqual([10, 10, 0, 0, 10]);
        expect(await ownsCenter(toggle)).toBe(true);
        await expect.poll(() => ownsCenter(theme)).toBe(true);
        if (overlay) expect(await ownsCenter(add, '#sidebar_backdrop')).toBe(true);

        // Show the real waiting card without initiating a remote refresh.
        expect(await setDialogVisible(true)).toBe(true);
        for (const control of [toggle, theme, dock]) {
            expect(await ownsCenter(control, '#workspace_modal_overlay')).toBe(true);
        }
        expect(await setDialogVisible(false)).toBe(false);
        if (overlay) await page.touchscreen.tap(width - 75, height / 2);
        else await toggle.tap();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(dock).toHaveJSProperty('inert', true);
        await expect(dock).toHaveAttribute('aria-hidden', 'true');
        await expect(workspace).toHaveJSProperty('inert', false);
        await add.tap();
        const close = page.locator('#investment_import_close_button');
        await expect(close).toBeVisible();
        await expect.poll(() => ownsCenter(theme)).toBe(true);
        await close.tap();
        await expect(close).toBeHidden();
        await toggle.tap();
    }
});

test('tablet parameters and global navigation cannot expose overlapping menus', async ({page}) => {
    await page.setViewportSize({width: 834, height: 1194});
    await page.goto('/workspaces/backtest');
    await page.locator('[data-dismissible-notice]').evaluateAll(nodes => nodes.forEach(node => { node.hidden = true; }));
    const controls = page.locator('[data-workspace-controls-toggle]');
    const results = page.locator('.workspace-mode-main');
    const sidebar = page.locator('#sidebar_toggle');
    await controls.tap();
    await expect(results).toHaveJSProperty('inert', true);
    const period = page.locator('#period_panel [data-shared-select-trigger]');
    await period.tap();
    await expect(period).toHaveAttribute('aria-expanded', 'true');
    await sidebar.tap();
    await expect(controls).toBeHidden();
    await expect(period).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-shared-select-overlay] [role="listbox"]:visible')).toHaveCount(0);
    await sidebar.tap();
    await expect(results).toHaveJSProperty('inert', false);
    await controls.tap();
    await controls.tap();
    await expect(results).toHaveJSProperty('inert', false);
});

// Read an unobstructed strip in the card's padding and compare it with
// the actual foreground ink. A CSS blur declaration alone is insufficient.
async function readTabletGlass(surface, sampleY = 8) {
    const page = surface.page();
    const rect = await surface.boundingBox();
    const inset = 26;
    const clip = {
        x: Math.round(rect.x + inset), y: Math.round(rect.y),
        width: Math.floor(rect.width - 2 * inset), height: Math.min(140, Math.floor(rect.height)),
    };
    const png = await page.screenshot({clip, scale: 'css'});
    return page.evaluate(async ([encoded, y]) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + encoded;
        await image.decode();
        const {width, height} = image;
        const context = new OffscreenCanvas(width, height).getContext('2d');
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, width, height).data;
        const gray = index => pixels[index * 4 + 1];
        const stripes = Array.from({length: width - 4}, (_, x) => (
            Math.abs(gray(y * width + x) - gray(y * width + x + 4))
        ));
        let min = 255;
        let max = 0;
        for (let i = 1; i < pixels.length; i += 4) {
            min = Math.min(min, pixels[i]);
            max = Math.max(max, pixels[i]);
        }
        return {stripe: Math.max(...stripes), contrast: max - min};
    }, [png.toString('base64'), sampleY]);
}

for (const colorScheme of ['dark', 'light']) {
    test(`tablet ${colorScheme} glass keeps type distinct from striped backgrounds`, async ({page}) => {
        await page.emulateMedia({colorScheme});
        await page.setViewportSize({width: 834, height: 1194});
        await page.goto('/settings/style-tokens');
        await page.evaluate(() => document.fonts.ready);
        const touchWebKit = await page.evaluate(() => (
            CSS.supports('-webkit-backdrop-filter', 'blur(1px)') && matchMedia('(any-pointer: coarse)').matches
        ));
        const expected = touchWebKit ? '97%' : '62%';
        for (const token of ['--frosted-glass-surface-opacity', '--shared-select-dropdown-surface-opacity']) {
            expect(await page.evaluate(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
                token)).toBe(expected);
        }
        const tokens = await page.evaluate(() => {
            const root = getComputedStyle(document.documentElement);
            const value = name => root.getPropertyValue(name).trim();
            return {
                panel: value('--panel-strong'),
                theme: value('--theme-panel-strong'),
                glass: value('--glass-surface-background-strong'),
            };
        });
        expect(tokens.panel).toBe(touchWebKit ? tokens.glass : tokens.theme);
        const stripes = 'repeating-linear-gradient(90deg, black 0 4px, white 4px 8px)';
        const check = async (surface, y, blur) => {
            await expect(surface).toBeVisible();
            await expect.poll(() => surface.evaluate(node => getComputedStyle(node).backdropFilter))
                .toContain(`blur(${blur}px)`);
            const sample = await readTabletGlass(surface, y);
            expect(sample.contrast).toBeGreaterThan(85);
            if (touchWebKit) expect(sample.stripe).toBeLessThanOrEqual(9);
        };

        for (const [width, height] of [[834, 1194], [1194, 834]]) {
            await page.setViewportSize({width, height});
            const sidebar = page.locator('#app_sidebar');
            const toggle = page.locator('#sidebar_toggle');
            if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.tap();
            const pattern = await page.addStyleTag({content: `
                .app-shell, #sidebar_backdrop, #workspace_modal_overlay { background: ${stripes} !important; }
            `});
            await expect.poll(() => sidebar.evaluate(node => node.getBoundingClientRect().x)).toBe(10);
            await check(sidebar, 9, 18);
            const modal = page.locator('#workspace_modal_overlay');
            await page.evaluate(() => window.WORTHWARD_BOOTSTRAP.setWorkspaceModalVisible(true));
            await check(modal.locator('.workspace-modal-dialog'), 8, 18);
            await page.evaluate(() => window.WORTHWARD_BOOTSTRAP.setWorkspaceModalVisible(false));
            await pattern.evaluate(node => node.remove());
            await toggle.tap();
            const trigger = page.locator('[data-style-token-card="shared-select-dropdown"] [data-shared-select-trigger]');
            await trigger.tap();
            const menu = page.locator('#' + await trigger.getAttribute('aria-controls'));
            await expect(menu).toBeVisible();
            await menu.evaluate(node => Promise.allSettled(node.getAnimations().map(animation => animation.finished)));
            const underlay = await menu.evaluateHandle((node, stripes) => {
                const probe = document.createElement('div');
                Object.assign(probe.style, {
                    position: 'absolute', left: node.offsetLeft + 'px', top: node.offsetTop + 'px',
                    width: node.offsetWidth + 'px', height: node.offsetHeight + 'px',
                    pointerEvents: 'none', background: stripes,
                });
                node.before(probe);
                return probe;
            }, stripes);
            await check(menu, 5, 12);
            await underlay.evaluate(node => node.remove());
            await trigger.tap();
        }

        // Holdings uses a non-filtered panel and independent theme-specific rows.
        await openHoldings(page);
        await page.addStyleTag({content: '#investment_holdings_panel { background: ' + stripes + ' !important; }'});
        const table = page.locator('.investment-holdings-table-shell').first();
        await expect(table).toBeVisible();
        const rows = await table.evaluate(node => {
            const probe = document.createElement('span');
            node.append(probe);
            const colors = ['background', 'background-alt'].map(role => {
                probe.style.background = 'var(--investment-holdings-row-' + role + ')';
                return getComputedStyle(probe).backgroundColor;
            });
            probe.remove();
            return colors;
        });
        expect(rows[0]).not.toBe(rows[1]);
        const sample = await readTabletGlass(table, 118);
        if (touchWebKit) expect(sample.stripe).toBeLessThanOrEqual(9);
    });
}
