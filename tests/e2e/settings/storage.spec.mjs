/* Inspect the Storage controls with browser-local responses. Code version: v1.1.0 */
import {expect, test} from '@playwright/test';

const initial = {
    local_root: '/Private/Current', active_root: '/Private/Current',
    backup_root: '/OneDrive/Backups', local_editable: true, restart_required: false,
    backup_available: true, snapshot_count: 1200, latest_snapshot: '2026-12-14/worthward.tar.zst.gpg',
};

test('Storage survives navigation, validates edits, and refreshes the saved paths', async ({page}) => {
    const posts = [];
    let data = {...initial};
    await page.route('**/api/settings/storage', async (route) => {
        const request = route.request();
        expect(request.headers()['x-csrf-token']).toBeTruthy();
        if (request.method() === 'POST') {
            const changes = request.postDataJSON();
            posts.push(changes);
            if (changes.local_root === '/bad') {
                await route.fulfill({status: 400, json: {error: '<b>Invalid folder</b>'}});
                return;
            }
            data = {...data, ...changes, restart_required: true};
        }
        await route.fulfill({json: data});
    });
    await page.goto('/settings/about');
    await page.locator('a[href="/settings/storage"]').click();
    await expect(page).toHaveURL(/\/settings\/storage$/);
    const form = page.locator('[data-project-storage]');
    const local = form.getByLabel('Local data folder');
    const backup = form.getByLabel('OneDrive backup folder');
    await expect(local).toHaveValue(initial.local_root);
    await expect(backup).toHaveValue(initial.backup_root);
    await expect(form.locator('[data-storage-count]')).toHaveText('1,200');
    await expect(form.locator('[data-storage-date]')).toHaveText('14 Dec 2026');
    await expect(form.locator('[data-storage-latest]')).toHaveText('worthward.tar.zst.gpg');
    await local.fill('/bad');
    await form.getByRole('button', {name: 'Save paths'}).click();
    await expect(form.getByRole('status')).toHaveText('<b>Invalid folder</b>');
    await expect(form.locator('b')).toHaveCount(0);
    await local.fill('/Private/New');
    await local.press('Enter');
    await expect(form.getByRole('status')).toHaveText('Paths saved.');
    await expect(form.locator('[data-storage-local-state]')).toContainText('/Private/Current');
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual({local_root: '/Private/New', backup_root: initial.backup_root});
    data = {...initial, local_editable: false, backup_available: false, snapshot_count: 0, latest_snapshot: ''};
    await form.getByRole('button', {name: 'Refresh'}).click();
    await expect(form.locator('[data-storage-empty]')).toHaveText('Backup folder unavailable.');
    await expect(local).not.toBeEditable();
    await expect(backup).toBeEditable();
    await expect(form.locator('[data-storage-latest]')).toBeEmpty();
});

for (const width of [1280, 820, 390]) {
    for (const theme of ['light', 'dark']) {
        test('Storage fits ' + width + ' in ' + theme, async ({page}) => {
            await page.setViewportSize({width, height: 844});
            await page.emulateMedia({colorScheme: theme});
            await page.route('**/api/settings/storage', (route) => route.fulfill({
                json: {...initial, restart_required: true, active_root: '/Private/' + 'a'.repeat(230)},
            }));
            await page.goto('/settings/storage');
            const form = page.locator('[data-project-storage]');
            await expect(form.locator('[name=local_root]')).toHaveValue(initial.local_root);
            await expect(form.getByRole('button', {name: 'Save paths'})).toBeEnabled();
            await expect(form.locator('[data-storage-latest]')).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            const cdp = await page.context().newCDPSession(page);
            await cdp.send('DOM.enable');
            await cdp.send('CSS.enable');
            const {root} = await cdp.send('DOM.getDocument');
            for (const control of ['[name=local_root]', '[name=backup_root]', '[type=submit]', '[data-storage-refresh]']) {
                const {nodeId} = await cdp.send('DOM.querySelector', {
                    nodeId: root.nodeId, selector: '[data-project-storage] ' + control,
                });
                const {fonts} = await cdp.send('CSS.getPlatformFontsForNode', {nodeId});
                const used = fonts.filter((font) => font.glyphCount > 0);
                expect(used.length, control).toBeGreaterThan(0);
                expect(used.every((font) => font.isCustomFont && font.familyName === 'Univers Next for HSBC'), control)
                    .toBe(true);
            }
            await cdp.detach();
            const bounds = await form.evaluate((node) => ({
                viewport: document.documentElement.clientWidth,
                documentWidth: document.documentElement.scrollWidth,
                form: node.getBoundingClientRect().width,
                controls: Array.from(node.querySelectorAll('input[type=text]')).map(input => input.offsetWidth),
                overflow: node.scrollWidth - node.clientWidth,
            }));
            expect(bounds.documentWidth).toBeLessThanOrEqual(bounds.viewport + 1);
            expect(bounds.form).toBeLessThanOrEqual(641);
            expect(Math.max(...bounds.controls)).toBeLessThanOrEqual(385);
            expect(bounds.overflow).toBeLessThanOrEqual(1);
        });
    }
}
