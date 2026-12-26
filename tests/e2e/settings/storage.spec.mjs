/* Inspect the Storage controls with browser-local responses. Code version: v1.2.1 */
import {expect, test} from '@playwright/test';

const initial = {
    local_root: '/Private/Current', active_root: '/Private/Current',
    backup_root: '/Volumes/Backups', local_editable: true, restart_required: false,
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
    const local = form.getByLabel('Local data folder', {exact: true});
    const backup = form.getByLabel('Backup folder', {exact: true});
    await expect(local).toHaveValue(initial.local_root);
    await expect(backup).toHaveValue(initial.backup_root);
    await expect(form.locator('[data-storage-count]')).toHaveText('1,200');
    await expect(form.locator('[data-storage-date]')).toHaveText('14 Dec 2026');
    await expect(form.locator('[data-storage-latest]')).toHaveText('worthward.tar.zst.gpg');
    await local.fill('/bad');
    await expect(form.locator('[data-storage-count]')).toBeVisible();
    await backup.fill('/Volumes/Draft');
    await expect(form.locator('[data-storage-count]')).toBeHidden();
    await expect(form.locator('[data-storage-latest]')).toBeHidden();
    await form.getByRole('button', {name: 'Save paths'}).click();
    await expect(form.getByRole('status')).toHaveText('<b>Invalid folder</b>');
    await expect(form.locator('b')).toHaveCount(0);
    await expect(backup).toHaveValue('/Volumes/Draft');
    await expect(form.locator('[data-storage-inventory]')).toBeHidden();
    await backup.fill(initial.backup_root);
    await expect(form.locator('[data-storage-count]')).toBeVisible();
    await expect(form.locator('[data-storage-count]')).toHaveText('1,200');
    await expect(form.getByRole('status')).toHaveText('Unsaved changes.');
    await local.fill(initial.local_root);
    await expect(form.locator('[data-storage-feedback]')).toBeHidden();
    await local.fill('/Private/New');
    await local.press('Enter');
    await expect(form.getByRole('status')).toHaveText('Paths saved.');
    await expect(form.locator('[data-storage-local-state]')).toContainText('/Private/Current');
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual({local_root: '/Private/New', backup_root: initial.backup_root});
    await backup.fill('/Volumes/Draft');
    await expect(form.locator('[data-storage-inventory]')).toBeHidden();
    data = {...initial, local_editable: false, backup_available: false, snapshot_count: 0, latest_snapshot: ''};
    await form.getByRole('button', {name: 'Refresh'}).click();
    await expect(backup).toHaveValue(initial.backup_root);
    await expect(form.locator('[data-storage-empty]')).toBeVisible();
    await expect(form.locator('[data-storage-empty]')).toHaveText('Backup folder unavailable.');
    await expect(local).not.toBeEditable();
    await expect(backup).toBeEditable();
    await expect(form.getByRole('button', {name: 'Choose local data folder'})).toBeDisabled();
    await expect(form.getByRole('button', {name: 'Choose backup folder'})).toBeEnabled();
    await expect(form.locator('[data-storage-latest]')).toBeEmpty();
});

test('Browse folders, cancel or select without saving, then submit both paths explicitly', async ({page}) => {
    const saves = [];
    const browsed = [];
    await page.setViewportSize({width: 390, height: 844});
    await page.route('**/api/settings/storage', async (route) => {
        const request = route.request();
        expect(request.headers()['x-csrf-token']).toBeTruthy();
        if (request.method() === 'GET') return route.fulfill({json: initial});
        const payload = request.postDataJSON();
        if ('browse' in payload) {
            browsed.push(payload.browse);
            if (payload.browse === '/missing') {
                return route.fulfill({status: 400, json: {error: 'Cannot browse this folder.'}});
            }
            const path = payload.browse || '/Home';
            const parent = path.slice(0, path.lastIndexOf('/')) || '/';
            const directories = path === '/Volumes' ? [{name: 'USB', path: '/Volumes/USB'}] : [];
            return route.fulfill({json: {path, parent, directories}});
        }
        saves.push(payload);
        return route.fulfill({json: {...initial, ...payload, snapshot_count: 0, latest_snapshot: ''}});
    });
    await page.goto('/settings/storage');
    const form = page.locator('[data-project-storage]');
    const local = form.getByLabel('Local data folder', {exact: true});
    const backup = form.getByLabel('Backup folder', {exact: true});
    const picker = page.getByRole('dialog');
    const openBackup = form.getByRole('button', {name: 'Choose backup folder'});
    await openBackup.click();
    await expect(picker).toHaveAccessibleName('Choose backup folder');
    await picker.getByRole('button', {name: 'Up', exact: true}).click();
    await picker.getByRole('button', {name: 'USB'}).click();
    await expect(picker.getByRole('status')).toHaveText('/Volumes/USB');
    await picker.getByRole('button', {name: 'Select current folder'}).click();
    await expect(backup).toHaveValue('/Volumes/USB');
    await expect(openBackup).toBeFocused();
    await expect(form.locator('[data-storage-count]')).toBeHidden();
    await expect(form.locator('[data-storage-latest]')).toBeHidden();
    await expect(form.getByRole('status')).toHaveText('Unsaved changes.');
    await local.fill('/missing');
    await form.getByRole('button', {name: 'Choose local data folder'}).click();
    await expect(picker.getByRole('status')).toHaveText('Cannot browse this folder.');
    await expect(picker.getByRole('button', {name: 'Select current folder'})).toBeDisabled();
    await picker.getByRole('button', {name: 'Home folder'}).click();
    await expect(picker.getByRole('status')).toHaveText('/Home');
    await picker.getByRole('button', {name: 'Cancel'}).click();
    await expect(local).toHaveValue('/missing');
    await expect(form.locator('[data-storage-inventory]')).toBeHidden();
    expect(browsed).toEqual([initial.backup_root, '/Volumes', '/Volumes/USB', '/missing', '']);
    expect(saves).toHaveLength(0);
    await local.fill(initial.local_root);
    await form.getByRole('button', {name: 'Save paths'}).click();
    await expect(form.getByRole('status')).toHaveText('Paths saved.');
    expect(saves).toEqual([{local_root: initial.local_root, backup_root: '/Volumes/USB'}]);
    await expect(form.locator('[data-storage-count]')).toHaveText('0');
    await expect(form.locator('[data-storage-empty]')).toHaveText('No encrypted snapshots found.');
    await openBackup.click();
    await picker.getByRole('button', {name: 'Up', exact: true}).click();
    await expect(picker.getByRole('status')).toHaveText('/Volumes');
    await picker.getByRole('button', {name: 'Cancel'}).click();
    await expect(backup).toHaveValue('/Volumes/USB');
    await expect(form.locator('[data-storage-empty]')).toBeVisible();
    await backup.fill(initial.backup_root);
    await expect(form.locator('[data-storage-empty]')).toBeHidden();
    await backup.fill('/Volumes/USB');
    await expect(form.locator('[data-storage-empty]')).toBeVisible();
    await expect(form.locator('[data-storage-feedback]')).toBeHidden();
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
            for (const button of await form.locator('[data-storage-choose]').all()) {
                await expect(button).toHaveCSS('width', '32px');
                await expect(button).toHaveCSS('height', '32px');
                await expect(button.locator('.icon')).toHaveCSS('width', '18px');
                await expect(button.locator('.icon')).toHaveCSS('height', '18px');
            }
            await expect(form.locator('[name=backup_root]')).toHaveCSS('text-overflow', 'ellipsis');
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
