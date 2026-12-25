/* Recovery from interrupted ticker image requests. Code version: v1.0.1 */
import {expect, test} from '@playwright/test';
import {mockInvestmentReadApis} from '../critical_flows/support.mjs';

test('Holdings retries interrupted logos after reconnect without reloading healthy images', async ({page}) => {
    const tickers = ['DRAM', 'QQQI', 'EUV'];
    const url = ticker => '/market-store/logos/' + ticker + '.svg?v=test';
    const loads = {};
    let restored = false;
    await mockInvestmentReadApis(page, {
        transactions: tickers.map((ticker, i) => ({
            ledger_no: i + 1, date: '2026-12-17', ticker, type: 'buy', broker: 'ibkr',
            currency: 'USD', price: 50, quantity: 1, amount: -50,
        })),
        tickerProfiles: Object.fromEntries(tickers.map(ticker => [ticker, {logo_url: url(ticker)}])),
        priceHistoryByTicker: Object.fromEntries(tickers.map(ticker => [ticker, [{date: '2026-12-17', close: 50}]])),
        intradayRows: () => [],
    });
    await page.route('**/market-store/logos/*', route => {
        const ticker = new URL(route.request().url()).pathname.split('/').at(-1).split('.')[0];
        loads[ticker] = (loads[ticker] || 0) + 1;
        if ((ticker === 'DRAM' && !restored) || (ticker === 'EUV' && loads.EUV === 1)) {
            return route.abort('connectionreset');
        }
        return route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="10"/></svg>',
        });
    });
    await page.goto('/trade/investment?view=holdings');
    await expect(page.locator('#investment_startup')).toHaveJSProperty('hidden', true);
    await expect(page.locator('#investment_holdings_panel .investment-holdings-summary-row')).toBeVisible();
    const logo = ticker => page.locator('.investment-holdings-table-scroll img[data-investment-logo-image][data-ticker="' + ticker + '"]');
    await expect(logo('QQQI')).toBeVisible();
    await expect(logo('DRAM')).toHaveAttribute('data-loaded', '0');
    await expect(logo('DRAM')).not.toHaveAttribute('src');
    await expect(logo('EUV')).toBeVisible();
    const healthyLoads = loads.QQQI;
    restored = true;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(logo('DRAM')).toBeVisible();
    await expect(logo('DRAM')).toHaveAttribute('src', url('DRAM'));
    expect(await logo('DRAM').evaluate(el => el.naturalWidth)).toBe(20);
    expect(loads.QQQI).toBe(healthyLoads);
});
