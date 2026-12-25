/* Holdings quote fallback and overnight rollover. Code version: v1.3.3 */

import {expect, test} from '@playwright/test';
import {mockInvestmentReadApis} from '../critical_flows/support.mjs';

for (const scenario of [
    {name: 'Friday after post-market close', now: '2026-10-31T00:30:00Z', sessionDate: '2026-10-30'},
    {name: 'Saturday', now: '2026-10-31T16:00:00Z', sessionDate: '2026-10-31'},
]) {
    test(`Holdings uses the latest closed-session quote on ${scenario.name}`, async ({page}) => {
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addInitScript((timestamp) => {
            const RealDate = Date;
            const now = new RealDate(timestamp).valueOf();
            window.Date = class FixedDate extends RealDate {
                constructor(...args) {
                    super(...(args.length ? args : [now]));
                }

                static now() {
                    return now;
                }
            };
        }, scenario.now);
        const transactions = [{
            ledger_no: 1, broker: 'ibkr', date: '2026-10-29', type: 'buy',
            ticker: 'QQQ', currency: 'USD', quantity: 10, price: 100, amount: -1_000,
        }];
        await mockInvestmentReadApis(page, {
            startingCash: 10_000,
            transactions,
            priceHistoryByTicker: {
                QQQ: [{date: '2026-10-29', close: 100}, {date: '2026-10-30', close: 120}],
            },
            marketSession: {
                session: 'off', session_date: scenario.sessionDate,
                is_trading_day: scenario.sessionDate === '2026-10-30', is_realtime_allowed: false,
            },
            realtimeQuotes: [],
            intradayRows: () => [],
        });
        const quoteRequests = [];
        await page.route('**/api/investment/realtime-quotes?*', async (route) => {
            const requestedTickers = new URL(route.request().url()).searchParams.getAll('ticker');
            quoteRequests.push(requestedTickers);
            await route.fulfill({json: {
                success: true,
                quotes: [{
                    ticker: 'QQQ', price: 123.45, timestamp: '2026-10-30 19:59',
                    observed_at: '2026-10-30T19:59:34-04:00', status: 'market_closed',
                    session: 'post', session_date: '2026-10-30', market: 'US', source: 'longbridge',
                }],
            }});
        });
        await page.goto('/trade/investment?view=holdings');
        const panel = page.locator('#investment_holdings_panel:not([hidden])');
        const row = panel.locator('.investment-holdings-table-scroll tr[data-investment-holdings-ticker="QQQ"]');
        const last = row.locator('[data-investment-live-field="last"]');
        await expect(last).toHaveText('123.45');
        await expect(last).toHaveAttribute('data-quote-status', 'market_closed');
        await expect(last).toHaveAttribute('title', /Market closed.*Longbridge.*30 Oct 2026 19:59:34 ET/);
        await expect(row.locator('[data-investment-live-field="market_value"]')).toHaveText('1,234.50');
        await expect(panel.locator('[data-investment-live-field="summary_cash_balance"]')).toHaveText('9,000.00');
        await expect(panel.locator('[data-investment-live-field="summary_market_value"]')).toHaveText('1,234.50');
        await expect(panel.locator('[data-investment-live-field="summary_total_equity"]')).toHaveText('10,234.50');
        await expect(row.locator('.investment-holdings-daily-pnl-badge:visible')).toHaveCount(0);
        await expect(panel.locator('.is-investment-realtime-pulse')).toHaveCount(0);
        await expect(page.locator('#investment_history tr[data-investment-history-row]')).toHaveCount(1);
        expect(await page.evaluate(() => window.WORTHWARD_INVESTMENT_DATA.transactions))
            .toEqual(transactions.map((transaction) => expect.objectContaining(transaction)));
        expect(quoteRequests).toContainEqual(['QQQ']);
        expect(errors).toEqual([]);
    });
}

test('Holdings wakes across Sunday open and revalues before closed rows finish', async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.setFixedTime(new Date('2026-12-21T00:59:58Z'));
    let active = false;
    let price = 121;
    let missing = false;
    const heldRequests = [];
    let releaseOther;
    const other = new Promise(resolve => { releaseOther = resolve; });
    let waiting = false;
    await mockInvestmentReadApis(page, {
        transactions: [
            {ledger_no: 1, broker: 'ibkr', date: '2026-12-16', type: 'buy', ticker: 'QQQ', currency: 'USD', quantity: 10, price: 100, amount: -1_000},
            {ledger_no: 2, broker: 'ibkr', date: '2026-12-16', type: 'buy', ticker: 'SPY', currency: 'USD', quantity: 1, price: 100, amount: -100},
            {ledger_no: 3, broker: 'ibkr', date: '2026-12-17', type: 'sell', ticker: 'SPY', currency: 'USD', quantity: 1, price: 100, amount: 100},
        ],
        priceHistoryByTicker: Object.fromEntries(['QQQ', 'SPY'].map(ticker => [
            ticker, [{date: '2026-12-16', close: 100}, {date: '2026-12-17', close: 110}, {date: '2026-12-18', close: 120}],
        ])),
        marketSession: () => ({
            session: active ? 'overnight' : 'off', session_date: active ? '2026-12-21' : '2026-12-20',
            is_trading_day: active, is_realtime_allowed: active, exchange_overnight_phase: active ? 'pre_exchange' : '',
            next_status_change_at: active ? '2026-12-20T21:00:00-05:00' : '2026-12-20T20:00:00-05:00',
        }),
        intradayRows: () => [],
    });
    await page.route('**/api/investment/realtime-quotes?*', async route => {
        const params = new URL(route.request().url()).searchParams;
        const tickers = params.getAll('ticker');
        if (tickers.includes('SPY')) {
            waiting = true;
            await other;
            await route.fulfill({json: {success: false, quotes: []}});
            return;
        }
        heldRequests.push({tickers, refresh: params.get('refresh')});
        const timing = active ? {
            session: 'overnight', session_date: '2026-12-21', status: 'live',
            timestamp: '2026-12-20 20:00', observed_at: '2026-12-20T20:00:04-05:00',
        } : {
            session: 'post', session_date: '2026-12-18', status: 'market_closed',
            timestamp: '2026-12-18 19:59', observed_at: '2026-12-18T19:59:59-05:00',
        };
        await route.fulfill({json: {
            success: !missing, quotes: missing ? [] : [{ticker: 'QQQ', market: 'US', source: 'longbridge', price, ...timing}],
        }});
    });
    try {
        await page.goto('/trade/investment?view=holdings');
        const panel = page.locator('#investment_holdings_panel');
        const equity = panel.locator('[data-investment-live-field="summary_total_equity"]');
        const last = panel.locator('.investment-holdings-table-scroll tr[data-investment-holdings-ticker="QQQ"] [data-investment-live-field="last"]');
        await expect(equity).toHaveText('10,210.00');
        await expect(last).toHaveAttribute('data-quote-status', 'market_closed');
        await expect.poll(() => waiting).toBe(true);
        active = true;
        price = 124;
        await page.clock.setFixedTime(new Date('2026-12-21T01:00:05Z'));
        await page.evaluate(() => {
            document.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new Event('focus'));
        });
        await expect(equity).toHaveText('10,240.00');
        await expect(last).toHaveAttribute('title', /Live.*Longbridge.*before exchange open.*20 Dec 2026 20:00:04 ET/);
        await expect(equity).toHaveAttribute('title', /^QQQ · Live.*20:00:04 ET$/);
        expect(heldRequests).toHaveLength(2);
        releaseOther();
        missing = true;
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect(last).toHaveAttribute('data-quote-status', 'last_available');
        await expect(equity).toHaveAttribute('aria-description', /QQQ · Last available.*20:00:04 ET.*Latest refresh unavailable/);
        await expect(equity).toHaveText('10,240.00');
        missing = false;
        price = 125;
        await page.evaluate(() => {
            window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted: true}));
            window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}));
        });
        await expect(last).toHaveAttribute('data-quote-status', 'live');
        await expect(equity).toHaveText('10,250.00');
        await expect(panel.locator('[data-investment-live-field="summary_cash_balance"]')).toHaveText('9,000.00');
        expect(heldRequests).toEqual(Array(4).fill({tickers: ['QQQ'], refresh: '1'}));
        expect(errors).toEqual([]);
    } finally {
        releaseOther();
    }
});

test('Holdings marks a fresh Yahoo Chart pre-market recovery with its actual observation time', async ({page}) => {
    await page.clock.setFixedTime(new Date('2026-12-18T13:44:00Z'));
    await mockInvestmentReadApis(page, {
        startingCash: 10_000,
        transactions: [{
            ledger_no: 1, broker: 'schwab', date: '2026-12-16', type: 'buy',
            ticker: 'QQQ', currency: 'USD', quantity: 10, price: 100, amount: -1_000,
        }],
        priceHistoryByTicker: {QQQ: [{date: '2026-12-16', close: 100}, {date: '2026-12-17', close: 120}]},
        marketSession: {
            session: 'pre', session_date: '2026-12-18', is_trading_day: true, is_realtime_allowed: true,
        },
        realtimeQuotes: [],
        intradayRows: () => [],
    });
    await page.route('**/api/investment/realtime-quotes?*', route => route.fulfill({json: {
        success: true,
        quotes: [{
            ticker: 'QQQ', price: 124.56, timestamp: '2026-12-18 08:43',
            observed_at: '2026-12-18T08:43:56-05:00', status: 'live',
            session: 'pre', session_date: '2026-12-18', market: 'US', source: 'yahoo_chart',
        }],
    }}));
    await page.goto('/trade/investment?view=holdings');
    const panel = page.locator('#investment_holdings_panel:not([hidden])');
    const row = panel.locator('.investment-holdings-table-scroll tr[data-investment-holdings-ticker="QQQ"]');
    await expect(row.locator('[data-investment-live-field="last"]')).toHaveText('124.56');
    await expect(row.locator('[data-investment-live-field="market_value"]')).toHaveText('1,245.60');
    await expect(panel.locator('[data-investment-live-field="summary_total_equity"]')).toHaveText('10,245.60');
    await expect(panel).not.toContainText(/yahoo|longbridge|fallback/i);
    const last = row.locator('[data-investment-live-field="last"]');
    await expect(last).toHaveAttribute('data-quote-status', 'live');
    await expect(last).toHaveAttribute('title', /Live.*Yahoo Chart.*18 Dec 2026 08:43:56 ET/);
    await expect(row.locator('.investment-holdings-daily-pnl-badge:visible')).not.toHaveCount(0);
});

test('Holdings restores the baseline when a later overnight response omits a ticker', async ({page}) => {
    await page.addInitScript(() => {
        const RealDate = Date;
        window.testQuoteTime = '2026-12-04T04:30:00Z';
        window.Date = class extends RealDate {
            constructor(...args) {
                super(...(args.length ? args : [window.testQuoteTime]));
            }
            static now() {
                return new RealDate(window.testQuoteTime).valueOf();
            }
        };
        const setTimeout = window.setTimeout.bind(window);
        window.setTimeout = (callback, delay, ...args) => {
            if (delay === 15_000 && typeof callback === 'function') {
                window.testPollQuotes = () => callback(...args);
                return 0;
            }
            return setTimeout(callback, delay, ...args);
        };
    });
    const tickers = ['QQQ', 'SPY'];
    let sessionDate = '2026-12-04';
    const oldQqqQuote = {
        ticker: 'QQQ', price: 123.45, session: 'overnight', market: 'US', source: 'longbridge',
        session_date: sessionDate, timestamp: '2026-12-03 23:29',
    };
    let quotes = [oldQqqQuote];
    await mockInvestmentReadApis(page, {
        startingCash: 10_000,
        transactions: tickers.map((ticker, index) => ({
            ledger_no: index + 1, broker: 'ibkr', date: '2026-12-02', type: 'buy',
            ticker, currency: 'USD', quantity: 10, price: 100, amount: -1_000,
        })),
        priceHistoryByTicker: Object.fromEntries(tickers.map((ticker) => [
            ticker, [{date: '2026-12-02', close: 100}, {date: '2026-12-03', close: 120}],
        ])),
        marketSession: () => ({
            session: 'overnight', session_date: sessionDate, is_trading_day: true, is_realtime_allowed: true,
        }),
        realtimeQuotes: [oldQqqQuote],
        intradayRows: () => [],
    });
    await page.route('**/api/investment/realtime-quotes?*', async (route) => {
        await route.fulfill({json: {success: Boolean(quotes.length), quotes}});
    });
    await page.goto('/trade/investment?view=holdings');
    const panel = page.locator('#investment_holdings_panel:not([hidden])');
    const rowFor = (ticker) => panel.locator(`.investment-holdings-table-scroll tr[data-investment-holdings-ticker="${ticker}"]`);
    const qqq = rowFor('QQQ');
    const spy = rowFor('SPY');
    const value = (row, field) => row.locator(`[data-investment-live-field="${field}"]`);
    const badges = (row) => row.locator('.investment-holdings-daily-pnl-badge:visible');
    const poll = async () => {
        await expect.poll(() => page.evaluate(() => typeof window.testPollQuotes)).toBe('function');
        const response = page.waitForResponse('**/api/investment/realtime-quotes?*');
        await page.evaluate(() => {
            const runPoll = window.testPollQuotes;
            delete window.testPollQuotes;
            runPoll();
        });
        await response;
    };

    await expect(value(qqq, 'last')).toHaveAttribute('data-investment-live-number', '123.45');
    await expect(badges(qqq)).not.toHaveCount(0);
    sessionDate = '2026-12-07';
    quotes = [{
        ...oldQqqQuote, ticker: 'SPY', price: 125, session_date: sessionDate, timestamp: '2026-12-06 21:08',
    }];
    await page.evaluate(() => { window.testQuoteTime = '2026-12-07T02:09:00Z'; });
    await poll();
    await expect(value(qqq, 'last')).toHaveAttribute('data-investment-live-number', '120');
    await expect(value(qqq, 'last')).toHaveAttribute('data-quote-status', 'unavailable');
    await expect(value(qqq, 'market_value')).toHaveAttribute('data-investment-live-number', '1200');
    await expect(badges(qqq)).toHaveCount(0);
    await expect(value(spy, 'last')).toHaveAttribute('data-investment-live-number', '125');
    await expect(badges(spy)).not.toHaveCount(0);

    // The evening has the same trading date but is too old for a live badge after midnight.
    quotes = [...quotes, {...oldQqqQuote, session_date: sessionDate, timestamp: ''}];
    await page.evaluate(() => { window.testQuoteTime = '2026-12-07T05:10:00Z'; });
    await poll();
    await expect(value(spy, 'last')).toHaveAttribute('data-investment-live-number', '125');
    await expect(badges(spy)).toHaveCount(0);
    await expect(value(spy, 'last')).toHaveAttribute('data-quote-status', 'delayed');
    await expect(value(spy, 'last')).toHaveAttribute('title', /Delayed.*6 Dec 2026 21:08 ET/);
    await expect(value(qqq, 'last')).toHaveAttribute('data-investment-live-number', '120');
    await expect(badges(qqq)).toHaveCount(0);

    quotes = [];
    await poll();
    await expect(value(spy, 'last')).toHaveAttribute('data-investment-live-number', '120');
    await expect(value(spy, 'market_value')).toHaveAttribute('data-investment-live-number', '1200');
    await expect(badges(spy)).toHaveCount(0);
});

test('Holdings shows dated daily P&L for a quiet overnight holding and its mixed summary', async ({page}) => {
    await page.clock.setFixedTime(new Date('2026-12-21T04:27:00Z'));
    const tickers = ['QQQI', 'DRAM', 'EUV'];
    const session = {session: 'overnight', session_date: '2026-12-21'};
    const quote = (ticker, price, time, status = 'live') => ({
        ...session, ticker, price, status, source: 'longbridge', market: 'US',
        timestamp: '2026-12-20 ' + time.slice(0, 5), observed_at: '2026-12-20T' + time + '-05:00',
    });
    const fresh = [
        quote('QQQI', 101, '23:26:01'),
        {...quote('DRAM', 102, '23:26:22'), previous_close: 100},
    ];
    let quotes = [...fresh, quote('EUV', 99, '22:31:33', 'delayed')];
    await mockInvestmentReadApis(page, {
        startingCash: 10_000,
        transactions: tickers.map((ticker, index) => ({
            ledger_no: index + 1, broker: 'ibkr', date: '2026-12-17', type: 'buy',
            ticker, currency: 'USD', quantity: 10, price: 90, amount: -900,
        })),
        priceHistoryByTicker: Object.fromEntries(tickers.map(ticker => [
            // DRAM's missing Friday close would turn a gain into a loss if Thursday were used.
            ticker, ticker === 'DRAM'
                ? [{date: '2026-12-17', close: 105}]
                : [{date: '2026-12-17', close: 90}, {date: '2026-12-18', close: 100}],
        ])),
        marketSession: {
            ...session, is_trading_day: true, is_realtime_allowed: true,
            trading_days: ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'],
        },
        realtimeQuotes: [], intradayRows: () => [],
    });
    await page.route('**/api/investment/realtime-quotes?*', route => route.fulfill({json: {success: true, quotes}}));
    await page.goto('/trade/investment?view=holdings');
    const panel = page.locator('#investment_holdings_panel');
    const row = (ticker) => panel.locator(`.investment-holdings-table-scroll tr[data-investment-holdings-ticker="${ticker}"]`);
    const badge = (root, field) => root.locator(`.investment-holdings-daily-pnl-badge:has([data-investment-live-field="${field}"])`);
    const daily = (ticker) => badge(row(ticker), 'daily_unrealized_pnl');
    const total = badge(panel, 'summary_daily_unrealized_pnl');
    const expectAmount = async (element, amount) => {
        await expect(element).toBeVisible();
        await expect(element.locator('[data-investment-live-number]')).toHaveAttribute('data-investment-live-number', String(amount));
    };
    const last = row('EUV').locator('[data-investment-live-field="last"]');
    await expect(last).toHaveAttribute('data-quote-status', 'delayed');
    await expectAmount(daily('QQQI'), 10);
    await expectAmount(badge(row('DRAM'), 'daily_last_price'), 2);
    await expectAmount(daily('DRAM'), 20);
    await expectAmount(daily('EUV'), -10);
    await expectAmount(badge(row('EUV'), 'daily_last_price'), -1);
    await expectAmount(total, 20);
    await expect(total).toHaveAttribute('title', /EUV · Delayed.*22:31:33 ET/);
    await expect(daily('EUV')).toHaveAttribute('aria-description', /Delayed.*22:31:33 ET/);
    for (const item of [daily('EUV'), total]) {
        await expect(item).toHaveAttribute('data-quote-status', 'delayed');
        const layout = await item.evaluate(el => {
            const css = getComputedStyle(el);
            const clock = getComputedStyle(el, '::before');
            const valueWidth = el.querySelector('[data-investment-live-number]').getBoundingClientRect().width;
            return {
                mask: clock.maskImage,
                extra: el.getBoundingClientRect().width - valueWidth
                    - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
            };
        });
        expect(layout.mask).toContain('clock');
        expect(Math.abs(layout.extra)).toBeLessThan(1);
    }
    await expect(panel.locator('.is-investment-realtime-pulse')).toHaveCount(0);
    await expect(panel.locator('[data-investment-equity-live-marker]:visible')).toHaveCount(0);
    quotes = [...fresh, quote('EUV', 103, '23:26:59')];
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(last).toHaveAttribute('data-quote-status', 'live');
    await expectAmount(daily('EUV'), 30);
    await expectAmount(total, 60);
    for (const item of [daily('EUV'), total]) {
        await expect(item).not.toHaveAttribute('data-quote-status', 'delayed');
        await expect(item).not.toHaveAttribute('title', /Delayed/);
    }
});
