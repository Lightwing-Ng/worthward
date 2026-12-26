/* Code version: v1.0.0 */
import {expect} from '@playwright/test';

// Only the isolated E2E launcher configures this value. Never read a host PIN.
export const testTradingPin = '123456';

export async function unlockTradingFixture(page) {
    const orderRequests = [];
    await page.route('**/api/live-trading/orders**', (route) => {
        orderRequests.push(route.request().url());
        return route.abort();
    });
    await page.route('**/api/live-trading/positions**', (route) => route.fulfill({
        json: {success: true, account_balances: [], positions: []},
    }));
    const response = await page.request.post('/trade/live-trading/unlock', {
        form: {pin: testTradingPin},
    });
    expect(response.status()).toBe(200);
    return orderRequests;
}
