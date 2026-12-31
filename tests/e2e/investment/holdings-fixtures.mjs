/* Code version: v10.0.2 */
import {expect} from '@playwright/test';
import {mockInvestmentReadApis} from '../critical_flows/support.mjs';

export async function expectHoldingsReady(page) {
    await expect(page.locator('#investment_startup')).toHaveJSProperty('hidden', true);
    await expect(page.locator('#investment_holdings_panel .investment-holdings-summary-row')).toBeVisible();
}

export const mockStockDetails = async (page, extraTickers = []) => {
    await mockInvestmentReadApis(page, {
        startingCash: 1000,
        brokers: ['ibkr'],
        transactions: [
            {ledger_no: 1, broker: 'ibkr', date: '2026-02-02', type: 'buy', ticker: 'DRAM', currency: 'USD', quantity: 10, price: 20, amount: -200},
            {ledger_no: 2, broker: 'ibkr', date: '2026-02-02', type: 'buy', ticker: 'AAPL', currency: 'USD', quantity: 1, price: 100, amount: -100},
            ...extraTickers.map((ticker, index) => ({
                ledger_no: index + 3, broker: 'ibkr', date: '2026-02-02', type: 'buy',
                ticker, currency: 'USD', quantity: 1, price: 10, amount: -10,
            })),
        ],
        tickerProfiles: {
            DRAM: {ticker: 'DRAM', company_name: 'Roundhill Memory ETF'},
            AAPL: {ticker: 'AAPL', company_name: 'Apple Inc.'},
        },
        priceHistoryByTicker: {
            DRAM: [{date: '2026-02-02', close: 20}, {date: '2026-02-03', close: 21}],
            AAPL: [{date: '2026-02-02', close: 100}, {date: '2026-02-03', close: 101}],
            ...Object.fromEntries(extraTickers.map((ticker) => [
                ticker, [{date: '2026-02-02', close: 10}, {date: '2026-02-03', close: 11}],
            ])),
        },
        intradayRows: () => [],
    });
};

export const scrollTickers = ['BOXX', 'EUV', 'GOOGL', 'META', 'MSFT', 'NVDA', 'QQQI', 'SGOV', 'SPY', 'TSLA'];
export const holdingsScroll = '#investment_holdings_panel .investment-holdings-table-scroll';

export async function openScrollableHoldings(page, query, {
    reducedMotion = 'no-preference', height = 1_230, tickers = scrollTickers,
} = {}) {
    await page.setViewportSize({width: 836, height});
    await page.emulateMedia({reducedMotion});
    await mockStockDetails(page, tickers);
    await page.goto('/trade/investment?' + query, {waitUntil: 'commit'});
    await page.waitForFunction(() => document.getElementById('investment_startup')?.hidden
        && document.getElementById('workspace_modal_overlay')?.hidden
        && document.querySelector('main.page:not([inert])'));
    return page.locator(holdingsScroll);
}

export async function wheelHoldings(page, scroll, start = 0, delta = 120) {
    expect(await scroll.evaluate(element => {
        window.holdingsWheel = null;
        element.addEventListener('wheel', event => {
            window.holdingsWheel = {trusted: event.isTrusted, delta: event.deltaY};
        }, {once: true, passive: true, capture: true});
        return element.scrollTop;
    })).toBe(start);
    const box = await scroll.boundingBox();
    await page.mouse.move(box.x + 24, box.y + box.height - 23);
    await page.mouse.wheel(0, delta);
    await page.waitForFunction(([selector, top]) => window.holdingsWheel && document.querySelector(selector).scrollTop === top,
        [holdingsScroll, start + delta]);
    expect(await page.evaluate(() => window.holdingsWheel)).toEqual({trusted: true, delta});
}

// Wait for the actual sources of layout work, then sample without correcting the scroll position.
export async function settledHoldings(page, ticker = 'AAPL') {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => !document.getElementById('investment_view_surface').style.height
        && !Array.from(document.querySelectorAll('.investment-holding-detail-reveal')).some(el => el.getAnimations().length));
    return page.evaluate(async ([selector, ticker]) => {
        const frames = [];
        for (let i = 0; i < 4; i++) {
            await new Promise(requestAnimationFrame);
            const scroll = document.querySelector(selector);
            const header = scroll.parentElement.querySelector(':scope > [data-table-header]');
            const row = scroll.querySelector(`tr[data-investment-holdings-ticker="${ticker}"]`).getBoundingClientRect();
            frames.push({
                top: scroll.scrollTop, max: scroll.scrollHeight - scroll.clientHeight,
                gap: row.top - header.getBoundingClientRect().bottom,
                below: scroll.getBoundingClientRect().bottom - row.bottom,
            });
        }
        return frames;
    }, [holdingsScroll, ticker]);
}

export async function withDelayedHoldingsFonts(page, interact) {
    let pending;
    let release;
    const fonts = new Promise(resolve => { release = resolve; });
    await page.route('**/static/assets/fonts/UniversNextforHSBC-*.ttf*', async route => {
        await fonts;
        await route.fallback();
    });
    try {
        await interact();
        // FontFaceSet.ready also resolves after a failed font request. Track the actual pending faces.
        pending = await page.evaluateHandle(() => Array.from(document.fonts).filter(
            face => face.family.includes('Univers Next for HSBC') && face.status === 'loading',
        ));
        expect(await pending.evaluate(faces => faces.length)).toBeGreaterThan(0);
    } finally {
        release();
    }
    await pending.evaluate(faces => Promise.all(faces.map(face => face.loaded)));
    // A failed face may already have left the pending set before the interaction.
    const failed = await page.evaluate(async () => {
        await document.fonts.ready;
        return Array.from(document.fonts)
            .filter(face => face.family.includes('Univers Next for HSBC') && face.status === 'error')
            .map(face => face.weight);
    });
    if (failed.length) throw new Error('Failed Holdings font weights: ' + failed.join(', '));
}
