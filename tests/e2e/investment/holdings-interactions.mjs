/* Code version: v10.0.6 */
import {expect, test} from '@playwright/test';
import {
    assertHoldingInputsV10,
    assertHoldingIntentV10,
    assertHoldingsFramesV9,
    assertObservedHoldingTravelV10,
} from './holdings-frame-assertions.mjs';
import {
    expectHoldingsReady,
    holdingsScroll,
    mockStockDetails,
    openScrollableHoldings,
    scrollTickers,
    settledHoldings,
    wheelHoldings,
    withDelayedHoldingsFonts,
} from './holdings-fixtures.mjs';

// Holdings v8.0.0. Framed runs and endpoint runs are separate test cases.
// Collect only fixture geometry, local paths and event metadata.
const holdingsDiagnosticsV8 = new WeakMap();

export function registerHoldingsInteractions() {
    test.beforeEach(async ({page}) => {
        const pending = new Set();
        const diagnostics = {pending, errors: [], warnings: [], failed: [], origins: new Set(), endpoints: []};
        holdingsDiagnosticsV8.set(page, diagnostics);
        page.on('pageerror', error => diagnostics.errors.push(error.message));
        page.on('console', entry => {
            if (entry.type() === 'warning') diagnostics.warnings.push(entry.text());
        });
        page.on('request', req => {
            pending.add(req);
            const url = new URL(req.url());
            if (/^https?:$/.test(url.protocol)) diagnostics.origins.add(url.origin);
        });
        page.on('requestfinished', req => pending.delete(req));
        page.on('requestfailed', req => {
            pending.delete(req);
            diagnostics.failed.push(new URL(req.url()).pathname);
        });
    });
    test.afterEach(async ({page}, info) => {
        const record = holdingsDiagnosticsV8.get(page);
        if (!record) return;
        if (record.recording && !page.isClosed()) await finishV8Frames(page);
        const extraOrigins = [...record.origins].filter(origin => origin !== new URL(page.url()).origin);
        const pending = [...record.pending].map(req => new URL(req.url()).pathname);
        await info.attach('holdings-endpoints.json', {
            body: JSON.stringify({...record, pending, origins: [...record.origins]}), contentType: 'application/json',
        });
        expect(record.errors).toEqual([]);
        expect(extraOrigins).toEqual([]);
        const failed = record.failed.filter(path => !(info.title.startsWith('detects ')
            && /^\/static\/assets\/fonts\/UniversNextforHSBC-(Regular|Medium|Bold)\.ttf$/.test(path)));
        expect(failed).toEqual([]);
        expect(pending).toEqual([]);
    });

    // A checkpoint labels the existing segment. It never starts one after an input,
    // which would omit an early transient. Endpoint runs install no frame observer.
    async function checkpointV9(page, phase, expected = {}) {
        if (!holdingsDiagnosticsV8.get(page)?.recording) return;
        await page.evaluate(({phase, expected}) => window.holdingsFramesV9.check(phase, expected), {phase, expected});
    }

    async function renderWithoutReadingV9(page) {
        await page.evaluate(async () => {
            for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
        });
    }

    async function trackedWheelV9(page, scroll, start, dy) {
        // Wheel targeting can also send a pointer move in the same rendering cycle.
        const recording = holdingsDiagnosticsV8.get(page)?.recording;
        if (recording) await page.evaluate(() => { window.holdingsFramesV9.coalescible = true; });
        await wheelHoldings(page, scroll, start, dy);
        if (recording) await page.evaluate(() => { window.holdingsFramesV9.coalescible = false; });
        await checkpointV9(page, 'wheel', {y: start + dy});
    }

    async function startV8Frames(page, ticker = 'TSLA', waitForClick = false) {
        // Click runs start before the disclosure exists and record partial mounts.
        if (!waitForClick) await expectHoldingPlotsV10(page, ticker);
        await page.evaluate(waitForClick => {
            const events = [];
            const controller = new AbortController();
            let current;
            let count;
            let held = false;
            let divider = false;
            const mark = (phase, input, animated = false) => {
                current = {phase, animated, event: input?.type || phase, t: performance.now(),
                    coalescible: !!window.holdingsFramesV9?.coalescible,
                    trusted: input?.isTrusted, x: input?.clientX, y: input?.clientY};
                count = 0;
                events.push(current);
            };
            const bar = document.getElementById('investment_section_resizer');
            const input = e => {
                const scroll = document.querySelector('#investment_holdings_panel .investment-holdings-table-scroll');
                events.push({event: 'input', type: e.type, t: performance.now(), input: {
                    trusted: e.isTrusted, hit: e.target instanceof Node && scroll.contains(e.target), id: e.pointerId,
                    x: e.clientX, y: e.clientY, dx: e.deltaX, dy: e.deltaY, key: e.key,
                }});
                switch (e.type) {
                case 'scroll':
                case 'keydown':
                    return;
                case 'pointerdown':
                    if (!bar.contains(e.target)) return;
                    divider = held = true;
                    return mark('press', e);
                case 'pointermove':
                    if (held && e.buttons) mark('drag', e);
                    return;
                case 'pointerup':
                    if (!divider) return;
                    divider = held = false;
                    return mark('release', e);
                case 'resize':
                    // The divider also dispatches a synchronous reflow on release.
                    // Keep that notification inside the release or cancel segment.
                    if (!e.isTrusted) return;
                    return mark('resize', e);
                case 'wheel':
                    return mark('wheel', e);
                default:
                    if (!held || (e.type === 'blur' && e.target !== window)) return;
                    held = false;
                    return mark('cancel', e);
                }
            };
            const box = node => node?.getBoundingClientRect().toJSON();
            const record = (event, requested) => {
                const scroll = document.querySelector('#investment_holdings_panel .investment-holdings-table-scroll');
                if (!scroll) throw new Error('Missing Holdings scrollport');
                const outer = scroll.closest('.investment-workspace-header');
                const header = box(scroll.parentElement.querySelector(':scope > [data-table-header]'));
                const detail = scroll.querySelector('tr[data-investment-holding-detail]');
                const row = box(detail?.previousElementSibling);
                const priceCanvas = detail?.querySelector('.investment-stock-details-price-chart-canvas');
                const chipsCanvas = detail?.querySelector('[data-investment-stock-chips-canvas]');
                // Intersect all clipping ancestors. The price stage can move with
                // the canvas while the surrounding overflow-hidden card stays put.
                const clips = new WeakMap();
                const clip = el => {
                    if (!el) return {clipLeft: 0, clipRight: document.documentElement.clientWidth};
                    if (clips.has(el)) return clips.get(el);
                    let bounds = clip(el.parentElement);
                    const css = getComputedStyle(el);
                    if (css.display !== 'contents' && css.overflowX !== 'visible') {
                        const left = box(el).left + el.clientLeft;
                        bounds = {clipLeft: Math.max(bounds.clipLeft, left),
                            clipRight: Math.min(bounds.clipRight, left + el.clientWidth)};
                    }
                    clips.set(el, bounds);
                    return bounds;
                };
                const inlineBox = el => el ? {...box(el), ...clip(el.parentElement)} : undefined;
                const price = inlineBox(priceCanvas);
                const chips = inlineBox(chipsCanvas);
                const bar = document.getElementById('investment_section_resizer');
                const table = box(scroll);
                const viewport = box(outer);
                const end = table.top + scroll.clientTop + scroll.clientHeight;
                const outerLeft = viewport.left + outer.clientLeft;
                const innerLeft = table.left + scroll.clientLeft;
                events.push({
                    event, requested, t: performance.now(), width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
                    owner: detail?.dataset.investmentHoldingDetail,
                    rowOwner: detail?.previousElementSibling?.dataset.investmentHoldingsTicker,
                    count: scroll.querySelectorAll('tr[data-investment-holding-detail]').length,
                    row, table, header, price, chips, viewport,
                    inline: [Math.max(0, outerLeft, innerLeft), Math.min(innerWidth, document.documentElement.clientWidth,
                        outerLeft + outer.clientWidth, innerLeft + scroll.clientWidth)],
                    distinctPlots: priceCanvas instanceof HTMLCanvasElement
                        && chipsCanvas instanceof HTMLCanvasElement && priceCanvas !== chipsCanvas,
                    content: inlineBox(detail?.querySelector('.investment-holding-detail-content')),
                    overview: inlineBox(detail?.querySelector('.investment-stock-details-overview')),
                    priceHost: inlineBox(priceCanvas?.parentElement), chipsHost: inlineBox(chipsCanvas?.parentElement),
                    actions: inlineBox(detail?.querySelector('.investment-holding-detail-actions')),
                    y: scroll.scrollTop, x: scroll.scrollLeft, max: scroll.scrollHeight - scroll.clientHeight,
                    client: scroll.clientHeight, top: row && row.top - header.bottom, below: row && end - row.bottom,
                    chartGap: price && chips && Math.min(price.top - header.bottom, chips.top - header.bottom,
                        end - price.bottom, end - chips.bottom),
                    outer: outer.scrollTop, outerMax: outer.scrollHeight - outer.clientHeight,
                    screen: [Math.max(0, viewport.top + outer.clientTop, header.bottom, table.top + scroll.clientTop),
                        Math.min(innerHeight, viewport.top + outer.clientTop + outer.clientHeight, end)],
                    actual: box(document.querySelector('.investment-report-card')).height,
                    aria: ['min', 'now', 'max'].map(k => bar.getAttribute('aria-value' + k)),
                    held: bar.classList.contains('is-resizing'),
                });
                if (event === 'frame') count++;
            };
            const types = ['scroll', 'keydown', 'wheel', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel',
                'lostpointercapture', 'resize', 'visibilitychange', 'blur'];
            for (const type of types) window.addEventListener(type, input,
                {capture: true, passive: true, signal: controller.signal});
            let id;
            // Post a task from rAF. Capture listeners above only tag input. Read the
            // layout after the application's rAF and resize callbacks have run, and
            // discard a queued read if a newer input has already invalidated it.
            const channel = new MessageChannel();
            let generation = 0;
            const pending = new Map();
            channel.port1.onmessage = ({data}) => {
                const {phase, width, height} = pending.get(data);
                pending.delete(data);
                if (phase !== current) return;
                // Chromium can change the viewport between rAF and this task, before
                // the resize event. Retain that read without counting it as a painted frame.
                if (innerWidth !== width || innerHeight !== height) record('viewport pending', {width, height});
                else record('frame');
            };
            const frame = () => {
                pending.set(++generation, {phase: current, width: innerWidth, height: innerHeight});
                channel.port2.postMessage(generation);
                if (events.length < 4_000) id = requestAnimationFrame(frame);
            };
            mark(waitForClick ? 'open' : 'start');
            id = requestAnimationFrame(frame);
            window.holdingsFramesV9 = {
                mark,
                get phase() { return current.phase; },
                async check(phase, expected) {
                    for (let n = 0; n < 3; n++) await new Promise(requestAnimationFrame);
                    // Animation callbacks schedule the reads. A busy renderer can deliver
                    // their MessageChannel tasks later, even after the third callback.
                    const segment = current;
                    const deadline = performance.now() + 2_000;
                    while (count < 2) {
                        if (performance.now() >= deadline) throw new Error('Missing Holdings frame samples for ' + phase);
                        await new Promise(requestAnimationFrame);
                        if (current !== segment) throw new Error('Holdings input changed while sampling ' + phase);
                    }
                    events.push({event: 'check', for: phase, label: phase, ...expected, count, t: performance.now()});
                },
                finish() {
                    cancelAnimationFrame(id);
                    channel.port1.close();
                    channel.port2.close();
                    controller.abort();
                    return events;
                },
            };
        }, waitForClick);
        const diagnostics = holdingsDiagnosticsV8.get(page);
        diagnostics.recording = true;
        diagnostics.ticker = ticker;
        if (!waitForClick) await checkpointV9(page, 'start');
    }

    async function finishV8Frames(page) {
        const samples = await page.evaluate(() => {
            const result = window.holdingsFramesV9.finish();
            delete window.holdingsFramesV9;
            return result;
        });
        holdingsDiagnosticsV8.get(page).recording = false;
        await test.info().attach('holdings-frames.jsonl', {
            body: samples.map(row => JSON.stringify(row)).join('\n') + '\n', contentType: 'application/x-ndjson',
        });
        expect(samples.length).toBeLessThan(4000);
        assertHoldingsFramesV9(samples, holdingsDiagnosticsV8.get(page).ticker);
        return samples;
    }

    // Code version: v8.0.0
    // The same gestures run with and without a frame observer. Keep geometry reads out
    // of the endpoint-only limit path between the second pointerdown and pointerup.
    async function desktopDividerV8(page, reducedMotion, framed, run) {
        const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd', {reducedMotion});
        const bar = page.locator('#investment_section_resizer');
        const resize = async (width, height) => {
            await page.setViewportSize({width, height});
            await checkpointV9(page, 'resize', {width, height});
        };
        const check = async (height, top, allowSubpixel = false) => {
            const samples = await settledHoldings(page, 'TSLA');
            const state = await bar.evaluate((el, selector) => {
                const table = document.querySelector(selector);
                const style = getComputedStyle(table);
                return {
                    height: document.querySelector('.investment-report-card').getBoundingClientRect().height,
                    aria: Number(el.getAttribute('aria-valuenow')),
                    min: Number(el.getAttribute('aria-valuemin')),
                    max: Number(el.getAttribute('aria-valuemax')),
                    inset: parseFloat(style.paddingBlockStart),
                    padding: parseFloat(style.scrollPaddingBlockStart),
                    header: table.parentElement.querySelector(':scope > [data-table-header]').offsetHeight,
                };
            }, holdingsScroll);
            expect([state.inset, state.padding]).toEqual([state.header, state.header]);
            if (allowSubpixel) expect(state.height).toBeCloseTo(height, 0);
            else expect(state.height).toBe(height);
            expect(state.aria).toBe(Math.round(height));
            if (top !== undefined) for (const sample of samples) expect(sample.top).toBe(top);
            holdingsDiagnosticsV8.get(page).endpoints.push({state, samples});
            await checkpointV9(page, 'current', {actual: height, y: top ?? samples.at(-1).top});
            return state;
        };
        const press = async (inspect = true) => {
            const box = await bar.boundingBox();
            const x = Math.round(box.x + box.width / 2);
            const y = Math.round(box.y + box.height / 2);
            await bar.evaluate(el => el.addEventListener('pointerdown', e => {
                window.desktopDividerPointerV8 = e.pointerId;
            }, {once: true}));
            await page.mouse.move(x, y);
            await page.mouse.down();
            await checkpointV9(page, 'press');
            if (inspect) await expect(bar).toHaveClass(/is-resizing/);
            return {x, y};
        };
        const drag = async delta => {
            const {x, y} = await press();
            try {
                await page.mouse.move(x, y + delta);
                await checkpointV9(page, 'drag', {y: 499, plots: true});
            } finally {
                await page.mouse.up();
            }
            await checkpointV9(page, 'release');
            await expect(bar).not.toHaveClass(/is-resizing/);
        };
        const clamp = async () => {
            await resize(836, 2_800);
            for (const sample of await settledHoldings(page, 'TSLA')) {
                expect(sample.max).toBe(0);
                expect(sample.top).toBe(0);
            }
            await resize(836, 1_300);
        };
        await check(561, 493);
        if (framed) await startV8Frames(page);
        try {
            await run({scroll, bar, resize, check, press, drag, clamp});
        } finally {
            if (framed) await finishV8Frames(page);
        }
    }

    async function cancelDesktopDividerV8(page, bar, reason, x, y) {
        await expect(bar).toHaveClass(/is-resizing/);
        await bar.evaluate((el, reason) => {
            const pointerId = window.desktopDividerPointerV8;
            if (reason === 'lostpointercapture') el.releasePointerCapture(pointerId);
            if (reason === 'pointercancel') el.dispatchEvent(new PointerEvent(reason, {pointerId, bubbles: true}));
            if (reason === 'blur') window.dispatchEvent(new Event(reason));
            if (reason === 'visibilitychange') {
                Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'hidden'});
                try {
                    document.dispatchEvent(new Event(reason));
                } finally {
                    delete document.visibilityState;
                }
            }
        }, reason);
        if (reason === 'lostpointercapture') await page.mouse.move(x + 20, y);
        // A normal mouseup must not be what ends a canceled gesture.
        await expect(bar).not.toHaveClass(/is-resizing/);
        await checkpointV9(page, 'cancel');
    }

    async function reverseDesktopDividerV8(page, {bar, check, resize, drag}, {
        high, path, overshoot, control, mode,
    }) {
        if (!control) {
            await drag(24);
            await check(585, 499);
        }
        await resize(836, 1_300);
        const origin = control ? 596 : 621.484375;
        const start = await check(origin, 493);
        expect([start.min, start.max]).toEqual([480, 980]);
        // Use the fixture's fixed handle centerline, independent of any transient ARIA range.
        const limit = high ? 980 : 480;
        const top = high ? 219 : 499;
        const sign = high ? 1 : -1;
        const edge = 81 + limit;
        const turn = edge + sign * overshoot;
        const y = 81 + (path === 'continuous' ? origin : Math.round(origin));
        const partial = turn - sign * (overshoot === 10 ? 5 : 40);
        const move = async to => {
            await page.mouse.move(418, to);
            if (to === y) return;
            const actual = Math.min(start.max, Math.max(start.min, origin + to - y));
            await checkpointV9(page, 'drag', {actual, plots: true});
        };
        const pause = () => page.evaluate(async () => {
            for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
        });
        await bar.evaluate(el => {
            window.limitInputsV8 = [];
            for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
                el.addEventListener(type, event => {
                    if (type !== 'pointermove' || event.buttons) {
                        window.limitInputsV8.push({type, y: event.clientY, trusted: event.isTrusted});
                    }
                }, {capture: true});
            }
        });
        await move(y);
        await page.mouse.down();
        try {
            await pause();
            await checkpointV9(page, 'press', {actual: origin, y: 493});
            if (path === 'steps') {
                for (let k = y + sign * 15; sign * (edge - k) > 8; k += sign * 15) await move(k);
                await move(edge - sign * 3);
            }
            if (path === 'continuous') {
                const recording = holdingsDiagnosticsV8.get(page).recording;
                if (recording) await page.evaluate(() => { window.holdingsFramesV9.coalescible = true; });
                await page.mouse.move(418, turn, {steps: 12});
                if (recording) await page.evaluate(() => { window.holdingsFramesV9.coalescible = false; });
            } else await move(turn);
            await pause();
            await checkpointV9(page, 'drag', {label: 'overtravel', actual: limit, y: top, plots: true});
            if (mode === 'cross') await check(limit, top);
            await move(turn - sign);
            await pause();
            await checkpointV9(page, 'drag', {label: 'reverse one pixel', actual: limit, y: top, plots: true});
            if (mode === 'cross') await check(limit, top);
            await move(partial);
            await checkpointV9(page, 'drag', {label: 'partial reversal', actual: limit, y: top, plots: true});
            if (mode === 'cross' || mode === 'cross endpoint') {
                if (mode === 'cross') await check(limit, top);
                await move(edge);
                if (mode === 'cross') await check(limit, top);
                // Fractional grabs retain their offset. The first free pixel must change
                // both the rendered track and the integer value announced by the handle.
                await move(edge - sign);
                if (mode === 'cross') await check(limit - sign, undefined, !control && path !== 'continuous');
            }
        } finally {
            await page.mouse.up();
        }
        const crossed = mode === 'cross' || mode === 'cross endpoint';
        await checkpointV9(page, 'release', {actual: crossed ? limit - sign : limit,
            y: crossed && high ? top + 1 : top, plots: true});
        await check(crossed ? limit - sign : limit, crossed && high ? top + 1 : top,
            crossed && !control && path !== 'continuous');
        const inputs = await page.evaluate(() => window.limitInputsV8);
        expect(inputs[0]).toEqual({type: 'pointerdown', y, trusted: true});
        expect(inputs.at(-1)).toEqual({type: 'pointerup', y: crossed ? edge - sign : partial, trusted: true});
        const moves = inputs.slice(1, -1);
        expect(moves.every(e => e.type === 'pointermove' && e.trusted)).toBe(true);
        if (path !== 'continuous') expect(moves.every(e => Number.isInteger(e.y))).toBe(true);
        const tail = [turn, turn - sign, partial];
        if (crossed) tail.push(edge, edge - sign);
        expect(moves.slice(-tail.length).map(e => e.y)).toEqual(tail);
        if (path !== 'single') expect(moves.length).toBeGreaterThan(tail.length);
    }

    for (const deviceScaleFactor of [1, 1.25, 1.5, 2]) {
        test.describe(`Holdings divider travel at DPR ${deviceScaleFactor}`, () => {
            test.use({deviceScaleFactor});
            for (const [dpr, path, overshoot, mode, reducedMotion, control = false] of [
                [1, 'steps', 60, 'endpoint', 'no-preference'],
                [1, 'steps', 60, 'frames', 'no-preference'],
                [1, 'steps', 60, 'cross', 'no-preference'],
                [1, 'steps', 60, 'cross endpoint', 'no-preference'],
                [1, 'steps', 10, 'cross endpoint', 'reduce'],
                [1, 'steps', 60, 'cross endpoint', 'no-preference', true],
                [1.25, 'single', 10, 'cross endpoint', 'no-preference'],
                [1.5, 'continuous', 60, 'cross endpoint', 'reduce'],
                [1, 'single', 60, 'endpoint', 'no-preference'],
                [1, 'steps', 10, 'endpoint', 'no-preference'],
                [1, 'steps', 10, 'cross', 'reduce'],
                [1, 'steps', 60, 'cross', 'no-preference', true],
                [1.25, 'single', 10, 'cross', 'no-preference'],
                [1.5, 'continuous', 60, 'cross', 'reduce'],
                [2, 'steps', 60, 'endpoint', 'reduce'],
            ]) {
                if (dpr !== deviceScaleFactor) continue;
                for (const high of [false, true]) {
                    const start = control ? '596' : '621.484375';
                    const description = `${start}px, ${path}, ${overshoot}px, ${mode}, ${reducedMotion}`;
                    test(`consumes overtravel at the ${high ? 'maximum' : 'minimum'} (${description})`, async ({page}) => {
                        await desktopDividerV8(page, reducedMotion, !mode.endsWith('endpoint'), async helpers => {
                            expect(await page.evaluate(() => devicePixelRatio)).toBe(deviceScaleFactor);
                            await reverseDesktopDividerV8(page, helpers, {high, path, overshoot, control, mode});
                        });
                    });
                }
            }
        });
    }

    for (const [end, phase, framed, reducedMotion = 'no-preference'] of [
        ['lostpointercapture', 'move', false],
        ['lostpointercapture', 'move', true],
        ['pointercancel', 'move', true],
        ['blur', 'move', false],
        ['visibilitychange', 'move', true, 'reduce'],
        ['pointerup', 'move', true],
        ['lostpointercapture', 'still', false],
        ['pointercancel', 'follow', true],
        ['lostpointercapture', 'wheel', true],
        ['pointercancel', 'round trip', false],
        ['blur', 'clamp', true, 'reduce'],
        ['visibilitychange', 'breakpoint', true],
        ['pointerup', 'wheel', false],
    ]) {
        const description = `${end}, ${phase}, ${framed ? 'frames' : 'endpoint'}, ${reducedMotion}`;
        test(`restores or commits the Holdings split and scroll position (${description})`, async ({page}) => {
            await desktopDividerV8(page, reducedMotion, framed, async ({bar, scroll, press, drag, resize, check, clamp}) => {
                const manual = phase !== 'follow';
                const prePress = manual ? 373 : 493;
                const committed = end === 'pointerup';
                const moved = phase !== 'still';
                const wheel = phase === 'wheel' || phase === 'round trip';
                if (manual) await trackedWheelV9(page, scroll, 493, -120);
                const {x, y} = await press();
                const nextY = y + (moved ? 24 : 0);
                const finalHeight = committed && moved ? 620 : 596;
                const wheelTop = phase === 'round trip' ? 499 : 379;
                const finalTop = wheel ? wheelTop : committed && moved ? 499 : prePress;
                try {
                    await resize(836, 1_300);
                    await check(596, prePress);
                    if (moved) await page.mouse.move(x + 5, nextY);
                    await check(moved ? 620 : 596, moved ? 499 : prePress);
                    if (phase === 'clamp') {
                        await clamp();
                        await check(620, 499);
                    }
                    if (phase === 'breakpoint') {
                        await resize(767, 1_300);
                        await settledHoldings(page, 'TSLA');
                        await resize(836, 1_300);
                        await check(620, 499);
                    }
                    if (wheel) {
                        // Move well inside the scrollport before the trusted wheel. Moving
                        // back to the drag position must not take control of scrolling again.
                        await page.mouse.move(x + 5, 300);
                        await check(480, 499);
                        await trackedWheelV9(page, scroll, 499, -120);
                        if (phase === 'round trip') await trackedWheelV9(page, scroll, 379, 120);
                        await page.mouse.move(x + 5, nextY);
                        await check(620, wheelTop);
                    }
                    if (!committed) {
                        await cancelDesktopDividerV8(page, bar, end, x, nextY);
                        await check(finalHeight, finalTop);
                    }
                } finally {
                    await page.mouse.up();
                }
                await expect(bar).not.toHaveClass(/is-resizing/);
                await check(finalHeight, finalTop);
                // A full browser clamp distinguishes a restored follow flag from a
                // one-time scroll correction. Manual scrolling stays at the clamped top.
                await clamp();
                const follows = !wheel && (!manual || (committed && moved));
                await check(finalHeight, follows ? 493 : 0);
                await drag(1);
                await check(finalHeight + 1, 499);
            });
        });
    }

    for (const [phase, framed, reducedMotion = 'no-preference'] of [
        ['passive', false],
        ['passive', true],
        ['horizontal', true],
        ['release stacked', false],
        ['cancel stacked', true, 'reduce'],
        ['resume', true],
        ['cancel resumed', false],
        ['wheel', true, 'reduce'],
    ]) {
        const description = `${phase}, ${framed ? 'frames' : 'endpoint'}, ${reducedMotion}`;
        test(`keeps a custom Holdings split across the stacked breakpoint (${description})`, async ({page}) => {
            await desktopDividerV8(page, reducedMotion, framed, async ({bar, scroll, resize, check, press, drag}) => {
                await drag(80);
                await check(641, 499);
                await trackedWheelV9(page, scroll, 499, -120);
                const held = phase !== 'passive';
                const stackedEnd = phase === 'release stacked' || phase === 'cancel stacked';
                const resume = ['resume', 'cancel resumed', 'wheel'].includes(phase);
                const manualTop = phase === 'wheel' ? 259 : 379;
                const {x, y} = held ? await press() : {};
                let down = held;
                try {
                    if (held) {
                        await page.mouse.move(x + 3, y);
                        await checkpointV9(page, 'drag', {actual: 641, y: 379});
                    }
                    await resize(767, 1_230);
                    await check(552, 379);
                    if (held) {
                        await expect(bar).toHaveClass(/is-resizing/);
                        await page.mouse.move(x + 12, y);
                        await checkpointV9(page, 'drag', {actual: 552, y: 379});
                        if (phase === 'wheel') {
                            await trackedWheelV9(page, scroll, 379, -120);
                            await page.mouse.move(x + 12, y);
                        }
                        await check(552, manualTop);
                        if (stackedEnd) {
                            if (phase === 'cancel stacked') await cancelDesktopDividerV8(page, bar, 'lostpointercapture', x, y);
                            await page.mouse.up();
                            down = false;
                            await expect(bar).not.toHaveClass(/is-resizing/);
                            await check(552, manualTop);
                        }
                    }
                    await resize(836, 1_230);
                    await check(641, manualTop);
                    if (down) {
                        await expect(bar).toHaveClass(/is-resizing/);
                        await page.mouse.move(x + 30, y);
                        await check(641, manualTop);
                        if (resume) {
                            await page.mouse.move(x + 30, y + 1);
                            await check(642, phase === 'wheel' ? manualTop : 499);
                            if (phase === 'cancel resumed') {
                                await cancelDesktopDividerV8(page, bar, 'pointercancel', x, y + 1);
                                await check(641, manualTop);
                            }
                        }
                    }
                } finally {
                    if (down) await page.mouse.up();
                }
                await expect(bar).not.toHaveClass(/is-resizing/);
                const height = resume && phase !== 'cancel resumed' ? 642 : 641;
                const top = phase === 'resume' ? 499 : manualTop;
                await check(height, top);
                // A second round trip must use the last committed desktop split.
                if (phase === 'resume') await trackedWheelV9(page, scroll, top, -120);
                await resize(767, 1_230);
                await check(552, manualTop);
                await resize(836, 1_230);
                await check(height, manualTop);
            });
        });
    }

    test('restores a previously committed chart position on cancellation, then follows a resize', async ({page}) => {
        await desktopDividerV8(page, 'no-preference', true, async ({bar, press, drag, check, resize}) => {
            await drag(24);
            await check(585, 499);
            const {x, y} = await press();
            try {
                await page.mouse.move(x, y + 10);
                await check(595, 499);
                await cancelDesktopDividerV8(page, bar, 'lostpointercapture', x, y + 10);
            } finally {
                await page.mouse.up();
            }
            await check(585, 499);
            await resize(836, 1_300);
            await check(621.484375, 493);
        });
    });

    // Code version: v9.0.0
    // No observer, locator assertion or intermediate geometry read between press and
    // release. Wait for rendering opportunities without inspecting layout.
    for (const path of ['resize', 'stacked']) {
        for (const end of ['pointercancel', 'pointerup']) {
            test(`checks a held ${path} through ${end} without intermediate reads`, async ({page}) => {
                await desktopDividerV8(page, 'no-preference', false, async ({bar, drag, scroll, check, resize, press}) => {
                    const stacked = path === 'stacked';
                    if (stacked) {
                        await drag(80);
                        await check(641, 499);
                    }
                    const start = stacked ? 499 : 493;
                    await wheelHoldings(page, scroll, start, -120);
                    const pause = () => renderWithoutReadingV9(page);
                    const {x, y} = await press(false);
                    try {
                        if (stacked) {
                            await page.mouse.move(x + 3, y);
                            await resize(767, 1_230);
                            await pause();
                            await page.mouse.move(x + 12, y);
                            await resize(836, 1_230);
                            await pause();
                            await page.mouse.move(x + 30, y);
                            await page.mouse.move(x + 30, y + 1);
                        } else {
                            await resize(836, 1_300);
                            await pause();
                            await page.mouse.move(x + 5, y + 24);
                        }
                        await pause();
                        if (end === 'pointercancel') {
                            await bar.evaluate(el => el.dispatchEvent(new PointerEvent('pointercancel', {
                                pointerId: window.desktopDividerPointerV8, bubbles: true,
                            })));
                        }
                    } finally {
                        await page.mouse.up();
                    }
                    await expect(bar).not.toHaveClass(/is-resizing/);
                    const base = stacked ? 641 : 596;
                    const committed = end === 'pointerup';
                    await check(committed ? base + (stacked ? 1 : 24) : base, committed ? 499 : start - 120);
                });
            });
        }
    }

    // Code version: v8.0.0
    // Keep the endpoint runs free of per-frame observers and intermediate drag reads.
    async function openMobileHoldingV8(page, width, height, query, motion = 'no-preference') {
        await page.setViewportSize({width, height});
        await page.emulateMedia({reducedMotion: motion});
        await mockStockDetails(page, scrollTickers);
        await page.goto('/trade/investment?' + query, {waitUntil: 'domcontentloaded'});
        await expectHoldingsReady(page);
        await page.waitForFunction(() => document.querySelector('#workspace_modal_overlay')?.hidden
            && document.querySelector('main.page:not([inert])'));
        await page.evaluate(() => document.fonts.ready);
    }

    // A locator click can repair the scroll position before dispatching the input.
    async function clickMobileHoldingV8(page, ticker, {reduce = false, pause = false, fixed} = {}) {
        const point = await page.locator(holdingsScroll).evaluate((scroll, {ticker, pause, fixed}) => {
            const link = scroll.querySelector(`tr[data-investment-holdings-ticker="${ticker}"] [data-investment-stock-link]`);
            let x, y;
            if (fixed) {
                ({x, y} = fixed);
            } else {
                const rect = link.getBoundingClientRect();
                x = rect.left + Math.min(45, rect.width / 2);
                y = rect.top + rect.height / 2;
                if (!link.contains(document.elementFromPoint(x, y))) return null;
            }
            window.v8HoldingClick = null;
            document.addEventListener('click', event => {
                const detail = scroll.querySelector(`tr[data-investment-holding-detail="${ticker}"]`);
                const reveal = detail?.querySelector('.investment-holding-detail-reveal');
                const animation = reveal?.getAnimations().find(a => a.effect.getKeyframes().some(k => k.height));
                const frames = window.holdingsFramesV9;
                if (frames) {
                    frames.mark('open', undefined, Boolean(animation) && !pause);
                    if (animation) {
                        animation.addEventListener('finish', () => frames.mark('disclosure finish'), {once: true});
                    } else {
                        frames.mark('disclosure finish');
                    }
                }
                window.v8HoldingClick = {trusted: event.isTrusted && event.composedPath().includes(link), animated: !!animation};
                if (pause && animation) {
                    animation.pause();
                    animation.currentTime = animation.effect.getComputedTiming().duration / 2;
                    window.v8Opening = animation;
                }
            }, {once: true});
            return {x, y};
        }, {ticker, pause, fixed});
        expect(point, `${ticker} must already be clickable`).not.toBeNull();
        await page.mouse.click(point.x, point.y);
        expect(await page.evaluate(() => window.v8HoldingClick)).toEqual({trusted: true, animated: !reduce});
    }

    // Code version: v13.0.1
    // Evaluate against the current DOM on every read. Summary expansion is
    // independent of whether the transaction host belongs to Stock Details.
    function mobileHoldingSnapshotV10(scroll, ticker) {
        const workspace = scroll.closest('.investment-workspace-header');
        const box = el => el.getBoundingClientRect();
        const bottom = el => box(el).top + el.clientTop + el.clientHeight;
        const scrollable = el => ['auto', 'scroll', 'overlay'].includes(getComputedStyle(el).overflowY);
        const one = (root, selector) => {
            const nodes = root.querySelectorAll(selector);
            if (nodes.length !== 1) throw new Error('Expected one ' + selector + ', saw ' + nodes.length);
            return nodes[0];
        };
        const surface = one(workspace, '#investment_history_surface');
        const ordinary = one(surface, ':scope > #history_table_wrap');
        const stock = one(surface, ':scope > #investment_stock_details_table_host');
        if (one(document, '#history_table_wrap') !== ordinary
            || one(document, '#investment_stock_details_table_host') !== stock) {
            throw new Error('Conflicting transaction header hosts');
        }
        const expanded = surface.classList.contains('is-stock-details-table-visible');
        const inactive = expanded ? ordinary : stock;
        if (expanded !== Boolean(ticker) || !inactive.hidden || inactive.getClientRects().length
            || Array.from(inactive.querySelectorAll('[data-table-header]')).some(el => el.getClientRects().length)) {
            throw new Error('Conflicting transaction hosts for ' + ticker);
        }
        const shell = expanded ? one(stock, ':scope > .investment-stock-details-table-shell') : ordinary;
        const history = one(shell, ':scope > [data-table-header]');
        if (!history.classList.contains(expanded ? 'investment-stock-details-table' : 'investment-ledger-table')
            || Array.from(surface.querySelectorAll('[data-table-header]')).some(el => el !== history && !inactive.contains(el))) {
            throw new Error('Unexpected transaction header');
        }
        const selected = '[data-investment-stock-link][aria-expanded="true"]';
        const disclosure = 'tr[data-investment-holding-detail]';
        const detail = expanded ? one(scroll, disclosure) : null;
        if (expanded) {
            const link = one(scroll, selected);
            const owner = detail.previousElementSibling;
            if (!owner?.contains(link) || link.dataset.investmentStockTicker !== ticker
                || detail.dataset.investmentHoldingDetail !== ticker || owner.dataset.investmentHoldingsTicker !== ticker
                || one(detail, '[data-investment-stock-allocation]').dataset.ticker !== ticker) {
                throw new Error('Inconsistent selected ticker ' + ticker);
            }
        } else if (scroll.querySelector(selected) || scroll.querySelector(disclosure)) {
            throw new Error('Unexpected selected ticker in ordinary History');
        }

        const rect = box(history);
        let x1 = Math.max(0, rect.left);
        let x2 = Math.min(innerWidth, document.documentElement.clientWidth, rect.right);
        let clippedTop = rect.top;
        let clippedBottom = rect.bottom;
        let clipTop = 0;
        let clipBottom = innerHeight;
        for (let el = history; el; el = el.parentElement) {
            const css = getComputedStyle(el);
            if (!el.isConnected || el.hidden || el.inert || el.getAttribute('aria-hidden') === 'true'
                || css.display === 'none' || css.visibility !== 'visible' || Number(css.opacity) === 0
                || (css.display !== 'contents' && (!el.getClientRects().length || box(el).width <= 0 || box(el).height <= 0))) {
                throw new Error('Hidden or clipped transaction header or ancestor');
            }
            if (el === history || css.display === 'contents') continue;
            if (el === workspace || css.overflowX !== 'visible') {
                // Subtract the reserved whole-pixel gutters from the fractional border box.
                const bounds = box(el);
                const border = Number.parseFloat(css.borderLeftWidth) || 0;
                const left = bounds.left + border + Math.max(0, el.clientLeft - Math.round(border));
                const right = bounds.right - (Number.parseFloat(css.borderRightWidth) || 0);
                const gutter = Math.max(0, Math.round(right - left) - el.clientWidth);
                x1 = Math.max(x1, left);
                x2 = Math.min(x2, right - gutter);
            }
            if (el === workspace || css.overflowY === 'visible') continue;
            const top = box(el).top + el.clientTop;
            if (workspace.contains(el)) {
                // These clips travel with the header. Scrolling cannot restore the lost pixels.
                clippedTop = Math.max(clippedTop, top);
                clippedBottom = Math.min(clippedBottom, bottom(el));
            } else {
                clipTop = Math.max(clipTop, top);
                clipBottom = Math.min(clipBottom, bottom(el));
            }
        }
        if (!(x2 > x1 && clippedBottom > clippedTop && clippedBottom - clippedTop >= rect.height - 1)) {
            throw new Error('Clipped transaction header ' + JSON.stringify({rect, x1, x2, clippedTop, clippedBottom}));
        }
        const transaction = {
            history: {...rect.toJSON(), inWorkspace: workspace.contains(history), clipTop, clipBottom, clippedTop, clippedBottom},
            height: innerHeight, outerScrollable: scrollable(workspace), outer: workspace.scrollTop,
            outerMax: workspace.scrollHeight - workspace.clientHeight,
            screenTop: Math.max(clipTop, box(workspace).top + workspace.clientTop),
            screenBottom: Math.min(clipBottom, bottom(workspace)),
        };
        if (rect.top >= transaction.screenTop && rect.bottom <= transaction.screenBottom
            && !history.contains(document.elementFromPoint((x1 + x2) / 2, (rect.top + rect.bottom) / 2))) {
            throw new Error('Obscured transaction header');
        }
        if (!expanded) return transaction;
        const header = scroll.parentElement.querySelector(':scope > [data-table-header]');
        const plots = [box(one(detail, '.investment-stock-details-price-chart-canvas')),
            box(one(detail, '[data-investment-stock-chips-canvas]'))];
        const actions = box(detail.querySelector('.investment-holding-detail-actions'));
        const row = box(detail.previousElementSibling);
        const overview = header.querySelector('.investment-chart-stack');
        const start = el => box(el).left + el.clientLeft;
        const end = el => start(el) + el.clientWidth;
        const left = Math.max(0, start(workspace), start(scroll));
        const right = Math.min(innerWidth, end(workspace), end(scroll));
        return {
            t: performance.now(), width: innerWidth, x: scroll.scrollLeft, y: scroll.scrollTop,
            owner: detail.dataset.investmentHoldingDetail, rowOwner: detail.previousElementSibling.dataset.investmentHoldingsTicker,
            count: scroll.querySelectorAll('tr[data-investment-holding-detail]').length,
            actual: box(document.querySelector('.investment-report-card')).height,
            ...transaction, max: scroll.scrollHeight - scroll.clientHeight,
            innerScrollable: scrollable(scroll),
            header: box(header).bottom, innerTop: Math.max(box(header).bottom, box(scroll).top + scroll.clientTop),
            innerBottom: bottom(scroll), rowTop: row.top, rowBottom: row.bottom,
            actionTop: actions.top, actionBottom: actions.bottom,
            price: plots[0].toJSON(), chips: plots[1].toJSON(),
            plotTop: Math.min(...plots.map(p => p.top)), plotBottom: Math.max(...plots.map(p => p.bottom)),
            plotSize: Math.min(...plots.flatMap(p => [p.height, p.width])),
            grid: box(detail.querySelector('.investment-stock-details-overview')).height,
            overview: overview && box(overview).height,
            horizontalGap: Math.min(...[actions, ...plots].flatMap(p => [p.left - left, right - p.right])),
            overflow: Math.max(document.documentElement.scrollWidth - innerWidth, workspace.scrollWidth - workspace.clientWidth),
        };
    }

    async function expectHoldingPlotsV10(page, ticker) {
        // A stable disclosure can still be waiting for the price host to stabilize.
        // Gate on the selected disclosure's DOM, never on a desired scroll position.
        const selected = page.locator(holdingsScroll).locator(
            `tr[data-investment-holding-detail="${ticker}"]`
            + ':has(canvas.investment-stock-details-price-chart-canvas):has(canvas[data-investment-stock-chips-canvas])',
        );
        await expect(selected, 'Both current plots must be mounted for ' + ticker).toBeAttached();
    }

    async function readMobileHoldingV8(page, ticker) {
        await expectHoldingPlotsV10(page, ticker);
        const samples = await settledHoldings(page, ticker);
        const state = await page.locator(holdingsScroll).evaluate(mobileHoldingSnapshotV10, ticker);
        expect(samples.map(s => s.top)).toEqual(samples.map(() => state.y));
        expect([state.count, state.owner, state.rowOwner]).toEqual([1, ticker, ticker]);
        holdingsDiagnosticsV8.get(page).endpoints.push(state);
        return state;
    }

    function expectReachableMobileV9(s) {
        const innerLeft = s.innerScrollable ? Math.max(0, s.max - s.y) : 0;
        const outerLeft = s.outerScrollable ? Math.max(0, s.outerMax - s.outer) : 0;
        const check = (target, top, bottom) => {
            // Only the inner scroll can clear the table edge. It also closes the
            // same distance on screen. The workspace moves the whole table.
            const inner = Math.min(innerLeft, Math.max(0, bottom - s.innerBottom, bottom - s.screenBottom - outerLeft));
            const outer = Math.min(outerLeft, Math.max(0, bottom - inner - s.screenBottom));
            const info = JSON.stringify({target, inner, outer, s});
            expect(Math.min(top - inner - s.innerTop, s.innerBottom - (bottom - inner),
                top - inner - outer - s.screenTop, s.screenBottom - (bottom - inner - outer)), info)
                .toBeGreaterThanOrEqual(-1);
            // Follow must already show the target if the owner can stay fully visible.
            if (s.rowTop - inner >= s.innerTop && s.rowTop - inner - outer >= s.screenTop) {
                expect(Math.min(s.innerBottom, s.screenBottom) - bottom, info).toBeGreaterThanOrEqual(-1);
            }
        };
        check('actions', s.actionTop, s.actionBottom);
        for (const [name, plot] of [['price', s.price], ['chips', s.chips]]) {
            expect(Math.min(plot.width, plot.height, plot.bottom - plot.top), name).toBeGreaterThan(0);
            check(name, plot.top, plot.bottom);
        }
        check('both plots', Math.min(s.price.top, s.chips.top), Math.max(s.price.bottom, s.chips.bottom));

        expectTransactionHeaderV10(s);
    }

    function expectTransactionHeaderV10(s) {
        // Neither transaction header can borrow travel from the Holdings table.
        const outerLeft = s.outerScrollable ? Math.max(0, s.outerMax - s.outer) : 0;
        const {top, bottom, width, inWorkspace, clippedTop = top, clippedBottom = bottom} = s.history;
        const start = inWorkspace ? Math.max(s.screenTop, s.history.clipTop ?? 0) : 0;
        const end = inWorkspace ? Math.min(s.screenBottom, s.history.clipBottom ?? s.height) : s.height;
        // One pixel of rounding applies across both fixed and moving clips together.
        const shift = inWorkspace && s.outerScrollable ? Math.max(-s.outer, Math.min(outerLeft, clippedTop - start)) : 0;
        const visible = Math.min(end, clippedBottom - shift) - Math.max(start, clippedTop - shift);
        expect(Math.min(width, bottom - top), JSON.stringify(s.history)).toBeGreaterThan(0);
        expect(visible - (bottom - top), JSON.stringify(s)).toBeGreaterThanOrEqual(-1);
        expect(visible, JSON.stringify(s.history)).toBeGreaterThan(0);
        expect(Math.min(top - shift - start, end - (bottom - shift)), JSON.stringify(s)).toBeGreaterThanOrEqual(-1);
    }

    for (const motion of ['no-preference', 'reduce']) {
        test(`tracks the active transaction header through ticker changes and collapse (${motion})`, async ({page}) => {
            await openMobileHoldingV8(page, 390, 1_230, 'view=holdings', motion);
            const scroll = page.locator(holdingsScroll);
            const ordinary = async () => {
                await settledHoldings(page, 'META');
                expectTransactionHeaderV10(await scroll.evaluate(mobileHoldingSnapshotV10, null));
            };
            await ordinary();
            for (const ticker of ['META', 'EUV']) {
                await scroll.locator(`[data-investment-stock-link][data-investment-stock-ticker="${ticker}"]`).click();
                expectTransactionHeaderV10(await readMobileHoldingV8(page, ticker));
            }
            await scroll.locator('.investment-holding-detail-collapse').click();
            await ordinary();
            await scroll.locator('[data-investment-stock-link][data-investment-stock-ticker="META"]').click();
            expectTransactionHeaderV10(await readMobileHoldingV8(page, 'META'));
        });
    }

    function expectMobileHoldingV8(s, expanded) {
        const info = JSON.stringify(s);
        expect(s.overflow, info).toBeLessThanOrEqual(1);
        expect(s.horizontalGap, info).toBeGreaterThanOrEqual(-1);
        expect(s.grid, info).toBeGreaterThanOrEqual(220);
        if (expanded) expect(s.overview, info).toBeGreaterThanOrEqual(220);
        else expect(s.overview, info).toBeNull();
        expect(s.plotSize, info).toBeGreaterThan(0);
        expect(Math.min(s.header - s.screenTop, s.rowBottom - s.rowTop, s.actionBottom - s.actionTop), info).toBeGreaterThan(0);
        expect(Math.min(s.rowTop - Math.max(s.innerTop, s.screenTop), s.innerBottom - s.rowBottom,
            s.screenBottom - s.rowBottom, s.actionTop - s.rowBottom, s.innerBottom - s.actionBottom,
            s.plotTop - s.actionBottom), info).toBeGreaterThanOrEqual(-1);

        // These stacked screens can reserve the chart floor inside the table. The outer
        // scrollport may be shorter, so compute its remaining usable travel separately.
        const innerRoom = s.innerBottom - s.innerTop;
        if (s.width < 768 || s.plotBottom - s.rowTop <= innerRoom) {
            expect(s.innerBottom - s.plotBottom, info).toBeGreaterThanOrEqual(-1);
        }
        for (const edge of [s.actionBottom, s.plotBottom]) {
            const usable = Math.min(s.outerMax - s.outer, s.rowTop - s.screenTop);
            expect(Math.min(edge - s.screenBottom, usable), info).toBeLessThanOrEqual(1);
        }
        expectReachableMobileV9(s);
    }


    async function pressMobileDividerV8(page, dx = 0) {
        const {x, y} = await page.locator('#investment_section_resizer').evaluate(bar => {
            const rect = bar.getBoundingClientRect();
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            if (!bar.contains(document.elementFromPoint(x, y))) throw new Error('Divider is obscured');
            window.v8Press = [];
            for (const type of ['pointerdown', 'pointerup']) {
                document.addEventListener(type, e => window.v8Press.push({
                    type, trusted: e.isTrusted, bar: bar.contains(e.target), x: e.clientX, y: e.clientY,
                }), {capture: true, once: true});
            }
            return {x, y};
        });
        await page.mouse.move(x, y);
        await page.mouse.down();
        try {
            await checkpointV9(page, 'press');
            if (dx) await page.mouse.move(x + dx, y);
            await page.waitForTimeout(155);
        } finally {
            await page.mouse.up();
        }
        await checkpointV9(page, 'release');
        const [down, up] = await page.evaluate(() => window.v8Press);
        expect(down).toMatchObject({type: 'pointerdown', trusted: true, bar: true});
        expect(up).toEqual({...down, type: 'pointerup', x: down.x + dx});
    }

    function expectStillMobileV8(before, after) {
        for (const key of ['x', 'y', 'outer', 'actual']) expect(after[key], key).toBe(before[key]);
    }

    const mobileClickCasesV8 = [
        [390, 'META'], [767, 'MSFT'], [768, 'NVDA'], [836, 'NVDA'],
        [390, 'META', 'reduce'], [767, 'MSFT', 'reduce'],
        [390, 'DRAM', 'no-preference', true], [767, 'DRAM', 'reduce', true],
    ];
    for (const [width, ticker, motion = 'no-preference', expanded = false] of mobileClickCasesV8) {
        const primary = width < 768 && !expanded && motion === 'no-preference';
        for (const framed of primary ? [false, true] : [false]) {
            test(`settles a visible ${ticker} click before a stationary divider (${width}, ${motion}, ${framed ? 'frames' : 'endpoints'})`,
                async ({page}) => {
                    await openMobileHoldingV8(page, width, 1_230, 'view=holdings' + (expanded ? '&summary=expanded' : ''), motion);
                    await settledHoldings(page, ticker);
                    if (framed) await startV8Frames(page, ticker, true);
                    let before, after, frames;
                    try {
                        await clickMobileHoldingV8(page, ticker, {reduce: motion === 'reduce'});
                        if (framed) await page.waitForFunction(() => window.holdingsFramesV9.phase === 'disclosure finish');
                        // Match the independent reproduction's quiet interval before touching the divider.
                        await page.waitForTimeout(1_110);
                        before = await readMobileHoldingV8(page, ticker);
                        await checkpointV9(page, 'disclosure finish', {quiet: true, plots: true,
                            actual: before.actual, y: before.y, x: before.x, outer: before.outer});
                        await pressMobileDividerV8(page);
                        after = await readMobileHoldingV8(page, ticker);
                    } finally {
                        if (framed) frames = await finishV8Frames(page);
                    }
                    expectStillMobileV8(before, after);
                    expectMobileHoldingV8(before, expanded);
                    expectMobileHoldingV8(after, expanded);
                    if (framed) {
                        const held = frames.filter(f => f.event === 'frame' && f.t >= before.t && f.t <= after.t);
                        expect(held.length).toBeGreaterThanOrEqual(4);
                        for (const f of held) {
                            expect([f.owner, f.y, f.actual]).toEqual([ticker, before.y, before.actual]);
                            expect(Math.min(f.top, f.chartGap)).toBeGreaterThanOrEqual(-1);
                        }
                        return;
                    }
                    const bar = page.locator('#investment_section_resizer');
                    await pressMobileDividerV8(page, 40);
                    expectStillMobileV8(before, await readMobileHoldingV8(page, ticker));
                    if (width < 768) {
                        await bar.press('Home');
                        expectStillMobileV8(before, await readMobileHoldingV8(page, ticker));
                    }
                    await page.setViewportSize({width, height: 1_231});
                    const taller = await readMobileHoldingV8(page, ticker);
                    expect(taller.y).toBe(before.y);
                    expectMobileHoldingV8(taller, expanded);
                    if (width >= 768) {
                        await bar.press('Home');
                        const minimum = await readMobileHoldingV8(page, ticker);
                        expect(minimum.actual).toBeLessThan(taller.actual);
                        expect(minimum.innerBottom - minimum.plotBottom).toBeGreaterThanOrEqual(-1);
                        await bar.press('Home');
                        expectStillMobileV8(minimum, await readMobileHoldingV8(page, ticker));
                    }
                    if (primary) {
                        await page.setViewportSize({width, height: 1_230});
                        await page.goto(`/trade/investment?view=holdings&ticker=${ticker}&range=ytd`);
                        await expectHoldingsReady(page);
                        const linked = await readMobileHoldingV8(page, ticker);
                        expectMobileHoldingV8(linked, false);
                        expect(linked.y).toBe(before.y);
                    }
                });
        }
    }

    for (const [width, ticker, timing, deltas] of [
        [390, 'META', 'after', [1]], [390, 'META', 'during', [1]], [767, 'MSFT', 'during', [1, -1]],
    ]) {
        test(`honors a trusted ${deltas.join('/')}px wheel ${timing} ${ticker} expansion at ${width}px`, async ({page}) => {
            await openMobileHoldingV8(page, width, 1_230, 'view=holdings');
            await settledHoldings(page, ticker);
            const scroll = page.locator(holdingsScroll);
            const pause = timing === 'during';
            await clickMobileHoldingV8(page, ticker, {pause});
            if (pause) await page.waitForFunction(() => window.v8Opening.playState === 'paused');
            else await settledHoldings(page, ticker);
            let y = await scroll.evaluate(el => el.scrollTop);
            for (const dy of deltas) {
                await trackedWheelV9(page, scroll, y, dy);
                y += dy;
            }
            if (pause) await page.evaluate(() => window.v8Opening.play());
            const before = await readMobileHoldingV8(page, ticker);
            expect(before.y).toBe(y);
            await pressMobileDividerV8(page);
            expectStillMobileV8(before, await readMobileHoldingV8(page, ticker));
            await page.setViewportSize({width, height: 1_231});
            expect((await readMobileHoldingV8(page, ticker)).y).toBe(y);
        });
    }

    test('ignores a stale animation when a second visible ticker replaces META', async ({page}) => {
        await openMobileHoldingV8(page, 390, 1_230, 'view=holdings');
        await settledHoldings(page, 'META');
        await clickMobileHoldingV8(page, 'META', {pause: true});
        await clickMobileHoldingV8(page, 'EUV');
        await page.evaluate(() => window.v8Opening.finish());
        const before = await readMobileHoldingV8(page, 'EUV');
        expectMobileHoldingV8(before, false);
        await pressMobileDividerV8(page);
        expectStillMobileV8(before, await readMobileHoldingV8(page, 'EUV'));
    });

    // Only target a visible part of the correct scrollport. On a short screen the
    // usual point near the table's bottom can hit the workspace or miss it entirely.
    async function wheelMobileV8(page, {outer = false, dx = 0, dy = 0}) {
        const point = await page.locator(holdingsScroll).evaluate((scroll, outer) => {
            const workspace = scroll.closest('.investment-workspace-header');
            const edge = scroll.parentElement.querySelector(':scope > [data-table-header]').getBoundingClientRect().bottom;
            const box = workspace.getBoundingClientRect();
            const x = Math.round(box.left + box.width / 3);
            const start = Math.ceil(Math.max(0, box.top, outer ? 0 : edge)) + 12;
            const end = Math.min(innerHeight, box.bottom, outer ? edge : scroll.getBoundingClientRect().bottom);
            const hits = target => workspace.contains(target) && scroll.contains(target) !== outer;
            for (let y = start; y < end; y += 12) {
                if (!hits(document.elementFromPoint(x, y))) continue;
                window.v8MobileWheel = null;
                document.addEventListener('wheel', e => {
                    window.v8MobileWheel = {matched: e.isTrusted && hits(e.target), dx: e.deltaX, dy: e.deltaY};
                }, {capture: true, passive: true, once: true});
                return {x, y};
            }
            return null;
        }, outer);
        expect(point).not.toBeNull();
        await page.mouse.move(point.x, point.y);
        await page.mouse.wheel(dx, dy);
        await expect.poll(() => page.evaluate(() => window.v8MobileWheel)).toEqual({matched: true, dx, dy});
        await checkpointV9(page, 'wheel');
    }

    // Measure before and after the gesture on separate runs from the frame recorder.
    for (const height of [568, 600, 667, 844, 915]) {
        for (const reason of ['pointercancel', 'lostpointercapture', 'visibilitychange', 'blur', 'pointerup']) {
            for (const framed of [false, true]) {
                const label = [height, reason, framed ? 'frames' : 'endpoints'].join(', ');
                test(`keeps the resized outer viewport after a stationary split (${label})`, async ({page}) => {
                    await openMobileHoldingV8(page, 390, 1_030, 'view=holdings&ticker=TSLA&range=ytd&summary=expanded');
                    const bar = page.locator('#investment_section_resizer');
                    const start = await readMobileHoldingV8(page, 'TSLA');
                    expectMobileHoldingV8(start, true);
                    const {x, y} = await bar.evaluate(el => {
                        const r = el.getBoundingClientRect();
                        const x = r.left + r.width / 2;
                        const y = r.top + r.height / 2;
                        if (!el.contains(document.elementFromPoint(x, y))) throw new Error('Divider is obscured');
                        window.resizedSplitPressV10 = false;
                        el.addEventListener('pointerdown', e => {
                            window.desktopDividerPointerV8 = e.pointerId;
                            window.resizedSplitPressV10 = e.isTrusted && e.button === 0 && e.composedPath().includes(el);
                        }, {once: true});
                        return {x, y};
                    });
                    if (framed) await startV8Frames(page);
                    await page.mouse.move(x, y);
                    await page.mouse.down();
                    let held;
                    try {
                        await checkpointV9(page, 'press', {y: start.y, outer: start.outer});
                        await page.setViewportSize({width: 390, height});
                        if (framed) {
                            await checkpointV9(page, 'resize', {width: 390, height, y: start.y});
                            held = await readMobileHoldingV8(page, 'TSLA');
                            expectMobileHoldingV8(held, true);
                        } else await renderWithoutReadingV9(page);
                        if (reason !== 'pointerup') await cancelDesktopDividerV8(page, bar, reason, x, y);
                    } finally {
                        await page.mouse.up();
                    }
                    expect(await page.evaluate(() => window.resizedSplitPressV10)).toBe(true);
                    const end = await readMobileHoldingV8(page, 'TSLA');
                    await checkpointV9(page, 'release', {y: end.y, outer: end.outer});
                    if (framed) {
                        await finishV8Frames(page);
                        expectStillMobileV8(held, end);
                    }
                    expect(end.y).toBe(start.y);
                    expect(end.outer).toBeGreaterThan(start.outer);
                    expectMobileHoldingV8(end, true);
                    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
                    expectStillMobileV8(end, await readMobileHoldingV8(page, 'TSLA'));
                });
            }
        }
    }

    const mobileScreensV8 = [
        [390, 568], [390, 667], [375, 812], [390, 844], [390, 915], [428, 926], [600, 844],
        [767, 600], [767, 820], [768, 820], [836, 1_230],
        [390, 844, 'view=stock-details&', 'reduce'], [767, 600, '', 'reduce'],
    ];
    for (const [width, height, route = 'view=holdings&', motion = 'no-preference'] of mobileScreensV8) {
        const primary = motion === 'no-preference' && (width === 390 && [568, 844].includes(height)
            || width === 767 && height === 600);
        for (const framed of primary ? [false, true] : [false]) {
            test(`shows a deep TSLA row and reachable plots at ${width}x${height} (${motion}, ${framed ? 'frames' : 'endpoints'})`,
                async ({page}) => {
                    await openMobileHoldingV8(page, width, height, route + 'ticker=TSLA&range=ytd&summary=expanded', motion);
                    expect(new URL(page.url()).searchParams.get('view')).toBe('holdings');
                    if (framed) await startV8Frames(page);
                    try {
                        let s = await readMobileHoldingV8(page, 'TSLA');
                        expectMobileHoldingV8(s, true);
                        await checkpointV9(page, 'start', {y: s.y, outer: s.outer, actual: s.actual});
                        if (width === 390 && height === 844) {
                            await wheelMobileV8(page, {dx: 54});
                            const shifted = await readMobileHoldingV8(page, 'TSLA');
                            expect([shifted.x, shifted.y, shifted.outer]).toEqual([s.x + 54, s.y, s.outer]);
                            expectMobileHoldingV8(shifted, true);
                        }
                        // If both ends cannot fit, the user must be able to reach the
                        // far end of both plots without sacrificing their minimum size.
                        if (s.plotBottom > s.screenBottom + 1) {
                            const dy = Math.ceil(s.plotBottom - s.screenBottom);
                            await wheelMobileV8(page, {outer: true, dy});
                            const moved = await readMobileHoldingV8(page, 'TSLA');
                            expect(moved.outer).toBeGreaterThan(s.outer);
                            expect(moved.y).toBe(s.y);
                            s = moved;
                        }
                        if (s.plotBottom > s.innerBottom + 1) {
                            await wheelMobileV8(page, {dy: Math.ceil(s.plotBottom - s.innerBottom)});
                            const moved = await readMobileHoldingV8(page, 'TSLA');
                            expect(moved.y).toBeGreaterThan(s.y);
                            s = moved;
                        }
                        await checkpointV9(page, 'current', {y: s.y, outer: s.outer, actual: s.actual, plots: true});
                        expect(Math.min(s.plotTop - Math.max(s.screenTop, s.innerTop),
                            Math.min(s.screenBottom, s.innerBottom) - s.plotBottom), JSON.stringify(s)).toBeGreaterThanOrEqual(-1);
                    } finally {
                        if (framed) await finishV8Frames(page);
                    }
                });
        }
    }

    test('respects a real workspace wheel on a short screen through a passive resize', async ({page}) => {
        const width = 390;
        await openMobileHoldingV8(page, width, 568, 'view=holdings&ticker=TSLA&range=ytd&summary=expanded');
        const start = await readMobileHoldingV8(page, 'TSLA');
        expectMobileHoldingV8(start, true);
        expect(start.outer).toBeGreaterThan(48);
        await wheelMobileV8(page, {outer: true, dy: -48});
        for (const height of [568, 569, 568]) {
            if (page.viewportSize().height !== height) await page.setViewportSize({width, height});
            const user = await readMobileHoldingV8(page, 'TSLA');
            expect([user.outer, user.y]).toEqual([start.outer - 48, start.y]);
        }
        await wheelMobileV8(page, {outer: true, dy: 48});
        const returned = await readMobileHoldingV8(page, 'TSLA');
        expectStillMobileV8(start, returned);
        expectMobileHoldingV8(returned, true);
    });

    for (const framed of [true, false]) {
        const suffix = framed ? '' : ' (observer-free endpoint)';
        for (const [width, ticker] of [[390, 'META'], [767, 'MSFT']]) {
            test(`reverses a live ${ticker} disclosure without undoing a one-pixel wheel at ${width}px${suffix}`, async ({page}) => {
                await openMobileHoldingV8(page, width, 1_230, 'view=holdings');
                const scroll = page.locator(holdingsScroll);
                await settledHoldings(page, ticker);
                if (framed) await startV8Frames(page, ticker, true);
                await clickMobileHoldingV8(page, ticker, {pause: true});
                await page.waitForFunction(() => window.v8Opening.playState === 'paused');
                const start = await scroll.evaluate(el => el.scrollTop);
                if (framed) {
                    // Pausing the height animation does not pause asynchronous plot mounting.
                    // Keep checking the opening frames until both canvases are attached.
                    await expectHoldingPlotsV10(page, ticker);
                    await page.evaluate(() => window.holdingsFramesV9.mark('paused'));
                }
                await checkpointV9(page, 'paused', {y: start});
                let fixed;
                if (framed) {
                    await trackedWheelV9(page, scroll, start, 1);
                } else {
                    fixed = await scroll.evaluate((el, ticker) => {
                        const link = el.querySelector(`tr[data-investment-holdings-ticker="${ticker}"] [data-investment-stock-link]`);
                        const box = link.getBoundingClientRect();
                        window.holdingsWheel = null;
                        el.addEventListener('wheel', e => { window.holdingsWheel = [e.isTrusted, e.deltaY]; },
                            {passive: true, once: true, capture: true});
                        return {x: box.left + Math.min(45, box.width / 2), y: box.top + box.height / 2};
                    }, ticker);
                    await page.mouse.move(fixed.x, fixed.y);
                    await page.mouse.wheel(0, 1);
                    await renderWithoutReadingV9(page);
                }
                await clickMobileHoldingV8(page, ticker, {pause: true, fixed});
                await page.waitForFunction(() => window.v8Opening.playState === 'paused');
                await clickMobileHoldingV8(page, ticker, {fixed});
                const end = await readMobileHoldingV8(page, ticker);
                expect(end.y).toBe(start + 1);
                if (!framed) expect(await page.evaluate(() => window.holdingsWheel)).toEqual([true, 1]);
                await checkpointV9(page, 'disclosure finish', {actual: end.actual, y: start + 1, outer: end.outer});
                if (framed) await finishV8Frames(page);
            });
        }

        for (const [height, motion, expanded] of [[568, 'reduce', true], [844, 'no-preference', false]]) {
            test(`reserves the stacked scrollports after delayed fonts at 390x${height}${suffix}`, async ({page}) => {
                await withDelayedHoldingsFonts(page, async () => {
                    await page.setViewportSize({width: 390, height});
                    await page.emulateMedia({reducedMotion: motion});
                    await mockStockDetails(page, scrollTickers);
                    await page.goto('/trade/investment?view=stock-details&ticker=TSLA&range=ytd'
                        + (expanded ? '&summary=expanded' : ''), {waitUntil: 'commit'});
                    await expectHoldingsReady(page);
                    await page.waitForFunction(() => !document.querySelector('main.page').inert
                        && Array.from(document.fonts).filter(f => f.family.includes('Univers Next for HSBC')
                            && f.status === 'loading').length === 3);
                    if (framed) {
                        await startV8Frames(page);
                        await page.evaluate(() => window.holdingsFramesV9.mark('font release'));
                    }
                });
                if (!framed) {
                    const render = () => renderWithoutReadingV9(page);
                    await render();
                    await page.setViewportSize({width: 768, height: 1_230});
                    await render();
                    await page.setViewportSize({width: 390, height});
                    expectMobileHoldingV8(await readMobileHoldingV8(page, 'TSLA'), expanded);
                    return;
                }
                await checkpointV9(page, 'font release');
                await page.evaluate(() => window.holdingsFramesV9.mark('font ready'));
                const after = await readMobileHoldingV8(page, 'TSLA');
                expectMobileHoldingV8(after, expanded);
                await checkpointV9(page, 'font ready', {actual: after.actual, y: after.y, outer: after.outer});
                await page.setViewportSize({width: 768, height: 1_230});
                await checkpointV9(page, 'resize', {width: 768, height: 1_230});
                expectMobileHoldingV8(await readMobileHoldingV8(page, 'TSLA'), expanded);
                await page.setViewportSize({width: 390, height});
                await checkpointV9(page, 'resize', {width: 390, height, actual: after.actual, y: after.y, outer: after.outer});
                expectMobileHoldingV8(await readMobileHoldingV8(page, 'TSLA'), expanded);
                const samples = await finishV8Frames(page);
                // The same stacked viewport must retain its header through the swap and the return from desktop.
                const heights = samples.filter(s => s.event === 'frame' && s.width === 390).map(s => s.header.height);
                expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
            });
        }
    }

    // Code version: v8.0.0
    const v8HoldingFonts = [
        ['Regular', '400'], ['Medium', '500 600'], ['Bold', '700 900'],
    ];

    async function withV8HoldingFonts(page, reducedMotion, interact, {abort = [], early = false} = {}) {
        const paths = v8HoldingFonts.map(([name]) => '/static/assets/fonts/UniversNextforHSBC-' + name + '.ttf');
        const requests = [];
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        await page.route('**/static/assets/fonts/UniversNextforHSBC-*.ttf*', async route => {
            const request = route.request();
            const path = new URL(request.url()).pathname;
            requests.push({path, request});
            const fail = abort.includes(v8HoldingFonts[paths.indexOf(path)]?.[0]);
            if (!early || !fail) await gate;
            return fail ? route.abort('failed') : route.fallback();
        });

        let faces;
        try {
            const scroll = await openScrollableHoldings(page, 'view=holdings&ticker=TSLA&range=ytd', {reducedMotion});
            await expect(scroll.locator('tr[data-investment-holding-detail="TSLA"]')).toBeVisible();
            await page.waitForFunction(() => !document.getElementById('investment_view_surface').style.height
                && !Array.from(document.querySelectorAll('.investment-holding-detail-reveal')).some(el => el.getAnimations().length));
            await expect.poll(() => requests.map(r => r.path).sort()).toEqual([...paths].sort());
            faces = await page.evaluateHandle(() => Array.from(document.fonts)
                .filter(face => face.family.includes('Univers Next for HSBC') && face.status !== 'unloaded')
                .sort((a, b) => a.weight.localeCompare(b.weight)));
            const states = () => faces.evaluate(list => list.map(face => [face.weight, face.status]));
            const held = v8HoldingFonts.map(([name, weight]) => [weight, early && abort.includes(name) ? 'error' : 'loading']);
            await expect.poll(states).toEqual(held);
            holdingsDiagnosticsV8.get(page).endpoints.push({phase: 'before-release', faces: await states()});
            await interact(scroll);
            expect(await states()).toEqual(held);
        } finally {
            release();
        }

        // ready resolves on both success and failure. Check the same faces and their actual network responses.
        const failed = await faces.evaluate(async list => {
            const outcomes = await Promise.allSettled(list.map(face => face.loaded));
            await document.fonts.ready;
            return list.filter((face, index) => {
                const result = outcomes[index];
                if (result.status === 'rejected') {
                    if (result.reason.name !== 'NetworkError' || face.status !== 'error') throw result.reason;
                    return true;
                }
                if (result.value !== face || face.status !== 'loaded' || !document.fonts.has(face)) {
                    throw new Error('Missing loaded Holdings face ' + face.weight);
                }
                return false;
            }).map(face => face.weight);
        });
        holdingsDiagnosticsV8.get(page).endpoints.push({
            phase: 'finished', failed, faces: await faces.evaluate(list => list.map(face => [face.weight, face.status])),
        });
        await faces.dispose();
        expect(requests.map(r => r.path).sort()).toEqual([...paths].sort());
        for (const {path, request} of requests) {
            const response = await request.response();
            const [, weight] = v8HoldingFonts[paths.indexOf(path)];
            if (failed.includes(weight)) {
                expect(response).toBeNull();
                expect(request.failure()).not.toBeNull();
            } else {
                expect(response?.status(), path).toBe(200);
                expect(request.failure()).toBeNull();
            }
        }
        if (failed.length) throw new Error('Failed held Holdings font weights: ' + failed.join(', '));
    }

    for (const early of [true, false]) {
        for (const abort of [['Regular'], ['Regular', 'Medium', 'Bold']]) {
            test(`detects ${early ? 'early' : 'delayed'} Holdings font failures (${abort.join(', ')})`, async ({page}) => {
                const attempt = withV8HoldingFonts(page, 'no-preference', async () => {
                    if (!early) await page.waitForTimeout(150);
                }, {abort, early});
                const weights = abort.length === 1 ? '400' : '400, 500 600, 700 900';
                await expect(attempt).rejects.toThrow(new RegExp('^Failed held Holdings font weights: ' + weights + '$'));
            });
        }
    }

    // Code version: v13.0.1
    // Position the pointer and prepare event-only evidence before pointerdown.
    // The held interval has no frame recorder, scroll probes or locator checks.
    for (const motion of ['no-preference', 'reduce']) {
        for (const [delay, wheel] of [[0, 'still'], [450, 'still'], [0, '1px'], [450, 'round trip']]) {
            test(`checks font release without held layout reads (${motion}, ${delay}, ${wheel})`, async ({page}) => {
                const bar = page.locator('#investment_section_resizer');
                const deltas = wheel === 'still' ? [] : wheel === '1px' ? [-1] : [-1, 1];
                const scroll = page.locator(holdingsScroll);
                let baseline;
                let held = false;
                try {
                    await withV8HoldingFonts(page, motion, async () => {
                        if (deltas.length) {
                            await bar.press('Home');
                            await expect(bar).toHaveAttribute('aria-valuenow', await bar.getAttribute('aria-valuemin'));
                        }
                        await bar.hover();
                        baseline = await scroll.evaluate(el => {
                            const box = el.getBoundingClientRect();
                            const divider = document.querySelector('#investment_section_resizer');
                            const events = [];
                            const routing = [];
                            const controller = new AbortController();
                            const signal = controller.signal;
                            let phase = 'start';
                            let receipts = 0;
                            let complete;
                            let interrupted = false;
                            // Each trusted wheel must produce a scroll on its own table before the next input.
                            window.waitHoldingReceiptV10 = count => {
                                if (interrupted || receipts >= count) return;
                                return new Promise(resolve => { complete = resolve; });
                            };
                            const record = e => {
                                const path = e.composedPath();
                                const target = path.includes(divider) ? 'divider' : path.includes(el) ? 'table' : 'outside';
                                routing.push({type: e.type, trusted: e.isTrusted, target, phase,
                                    id: e.pointerId, dx: e.deltaX, dy: e.deltaY});
                                if (e.type === 'scroll') receipts++;
                                if (e.type === 'wheel' && target !== 'table') interrupted = true;
                                if (e.type === 'scroll' || interrupted) {
                                    complete?.();
                                    complete = undefined;
                                }
                            };
                            window.addEventListener('scroll', e => {
                                if (phase === 'held' && e.target === el) record(e);
                            }, {passive: true, capture: true, signal});
                            let active = null;
                            const capture = (phase, id) => events.push([phase, id,
                                divider.classList.contains('is-resizing'), id !== null && divider.hasPointerCapture(id)]);
                            window.markHoldingsDragV12 = phase => capture(phase, active);
                            // Bubbling follows every handle listener even if the binding was replaced.
                            window.addEventListener('pointerdown', e => capture('start', e.pointerId), {once: true, signal});
                            for (const type of ['pointerdown', 'pointerup', 'wheel']) {
                                window.addEventListener(type, e => {
                                    record(e);
                                    const wheel = e.type === 'wheel';
                                    const hit = e.composedPath().includes(wheel ? el : divider);
                                    events.push([e.type, e.isTrusted, hit, wheel ? e.deltaY : e.pointerId]);
                                    if (e.type === 'pointerdown') {
                                        active = e.pointerId;
                                        phase = 'held';
                                    }
                                    if (e.type === 'pointerup') {
                                        capture('before release', e.pointerId);
                                        phase = 'after';
                                        active = null;
                                    }
                                }, {passive: true, capture: true, signal});
                            }
                            // An interruption of the active pointer invalidates the entire interval.
                            const interrupt = type => {
                                if (active === null) return;
                                events.push([type, active]);
                                interrupted = true;
                                complete?.();
                            };
                            for (const type of ['lostpointercapture', 'pointercancel']) {
                                window.addEventListener(type, e => {
                                    if (e.pointerId === active) interrupt(type);
                                }, {capture: true, signal});
                            }
                            window.addEventListener('blur', () => interrupt('blur'), {signal});
                            document.addEventListener('visibilitychange', () => {
                                if (document.visibilityState === 'hidden') interrupt('hidden');
                            }, {signal});
                            window.finishHoldingInputsV10 = () => {
                                controller.abort();
                                delete window.finishHoldingInputsV10;
                                delete window.waitHoldingReceiptV10;
                                delete window.markHoldingsDragV12;
                                return {events, routing};
                            };
                            return {y: el.scrollTop, outer: el.closest('.investment-workspace-header').scrollTop,
                                height: document.querySelector('.investment-report-card').getBoundingClientRect().height,
                                point: [box.left + 24, box.bottom - 23]};
                        });
                        expect(baseline.y).toBeGreaterThan(120);
                        await page.mouse.down();
                        held = true;
                        if (deltas.length) await page.mouse.move(...baseline.point);
                        for (const [index, dy] of deltas.entries()) {
                            await page.mouse.wheel(0, dy);
                            await renderWithoutReadingV9(page);
                            await page.evaluate(count => window.waitHoldingReceiptV10(count), index + 1);
                        }
                        await renderWithoutReadingV9(page);
                        // Bracket font delivery and the wait without reading layout. A single
                        // early pointerup can otherwise look identical to the requested release.
                        await page.evaluate(() => window.markHoldingsDragV12('before fonts'));
                    });
                    await page.evaluate(() => window.markHoldingsDragV12('fonts ready'));
                    if (delay) await page.waitForTimeout(delay);
                    else await renderWithoutReadingV9(page);
                    await page.evaluate(() => window.markHoldingsDragV12('request release'));
                } finally {
                    if (held) await page.mouse.up();
                }
                const target = baseline.y + deltas.reduce((a, b) => a + b, 0);
                for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(target);
                await expect(bar).not.toHaveClass(/is-resizing/);
                const {events, routing} = await page.evaluate(() => window.finishHoldingInputsV10());
                const endpoint = {baseline, events, routing, wheel, motion, delay};
                holdingsDiagnosticsV8.get(page).endpoints.push(endpoint);
                const pointer = events[0]?.[3];
                expect(Number.isInteger(pointer)).toBe(true);
                expect(events).toEqual([
                    ['pointerdown', true, true, pointer], ['start', pointer, true, true],
                    ...deltas.map(dy => ['wheel', true, true, dy]),
                    ['before fonts', pointer, true, true], ['fonts ready', pointer, true, true],
                    ['request release', pointer, true, true],
                    ['pointerup', true, true, pointer], ['before release', pointer, true, true],
                ]);
                endpoint.delivery = assertHoldingInputsV10(routing, deltas);
                expect(await bar.evaluate(el => [
                    document.querySelector('.investment-report-card').getBoundingClientRect().height,
                    Number(el.getAttribute('aria-valuenow')),
                    document.querySelector('#investment_holdings_panel .investment-holdings-table-scroll')
                        .closest('.investment-workspace-header').scrollTop,
                ])).toEqual([baseline.height, Math.round(baseline.height), baseline.outer]);
                await expectFontScrollRecovery(page, scroll, baseline.y, deltas);
            });
        }
    }

    // A missed round trip and a real one have the same endpoint. Only the
    // manual scroll should stay at zero after clamping and restoring the range.
    async function expectFontScrollRecovery(page, scroll, start, deltas) {
        const manual = deltas.length > 0;
        const range = () => scroll.evaluate(el => el.scrollHeight - el.clientHeight);
        await page.setViewportSize({width: 836, height: manual ? 3_200 : 2_800});
        await expect.poll(range).toBe(0);
        const clamped = await settledHoldings(page, 'TSLA');
        for (const frame of clamped) {
            expect(frame.max).toBe(0);
            expect(frame.top).toBe(0);
        }
        await page.setViewportSize({width: 836, height: 1_230});
        await expect.poll(range).toBeGreaterThanOrEqual(start);
        const restored = await settledHoldings(page, 'TSLA');
        holdingsDiagnosticsV8.get(page).endpoints.push({clamped, restored});
        for (const frame of restored) {
            assertHoldingIntentV10(deltas, start, clamped.at(-1).top, clamped.at(-1).max, frame.top, frame.max);
            expect(frame.top).toBe(manual ? 0 : start);
            if (!manual) expect(Math.min(frame.gap, frame.below)).toBeGreaterThanOrEqual(-1);
        }
    }

    async function expectV8HeldFrames(scroll, top) {
        const samples = await scroll.evaluate(async el => {
            const result = [];
            const card = document.querySelector('.investment-report-card');
            for (let i = 0; i < 4; i++) {
                await new Promise(requestAnimationFrame);
                result.push([el.scrollTop, el.clientHeight, el.scrollHeight, card.getBoundingClientRect().height]);
            }
            return result;
        });
        expect(samples[0][0]).toBe(top);
        for (const sample of samples) expect(sample).toEqual(samples[0]);
    }

    for (const reducedMotion of ['no-preference', 'reduce']) {
        for (const [before, after, wheel] of [
            [0, 0], [0, 450], [150, 0], [150, 450], ['frames', 0], ['frames', 450],
            ['frames', 0, '1px'], ['frames', 450, 'round trip'],
        ]) {
            const label = [before, after, wheel || 'stationary', reducedMotion].join(', ');
            test(`holds the TSLA divider through local font loading at 836px (${label})`, async ({page}) => {
                const bar = page.locator('#investment_section_resizer');
                const scroll = page.locator(holdingsScroll);
                let start;
                let target;
                let pressed = false;
                let pointer;
                try {
                    await withV8HoldingFonts(page, reducedMotion, async () => {
                        // At the lower stop we can move into the table without changing the split.
                        if (wheel) {
                            await bar.press('Home');
                            await expect(bar).toHaveAttribute('aria-valuenow', await bar.getAttribute('aria-valuemin'));
                        }
                        await bar.hover();
                        start = await scroll.evaluate(el => el.scrollTop);
                        expect(start).toBeGreaterThan(120);
                        target = wheel === '1px' ? start - 1 : start;
                        pointer = await bar.evaluateHandle(el => {
                            const events = [];
                            const record = e => events.push({trusted: e.isTrusted, y: e.clientY});
                            el.addEventListener('pointerdown', record, {once: true, capture: true});
                            window.addEventListener('pointerup', record, {once: true, capture: true});
                            return events;
                        });
                        if (before === 'frames') await startV8Frames(page);
                        await page.mouse.down();
                        pressed = true;
                        await expect(bar).toHaveClass(/is-resizing/);
                        await checkpointV9(page, 'press', {y: start});
                        if (wheel) {
                            const deltas = wheel === 'round trip' ? [-1, 1] : [-1];
                            const positions = [];
                            holdingsDiagnosticsV8.get(page).endpoints.push({
                                start, deltas, positions, wheel, motion: reducedMotion, delay: after,
                            });
                            let from = start;
                            for (const dy of deltas) {
                                await trackedWheelV9(page, scroll, from, dy);
                                positions.push(await scroll.evaluate(el => el.scrollTop));
                                from += dy;
                            }
                            assertObservedHoldingTravelV10(start, deltas, positions);
                            await expect(bar).toHaveAttribute('aria-valuenow', await bar.getAttribute('aria-valuemin'));
                        }
                        // Keep the timed reproduction independent of the frame recorder.
                        if (before === 'frames') {
                            await expectV8HeldFrames(scroll, target);
                            await checkpointV9(page, 'current', {y: target});
                            await page.evaluate(() => window.holdingsFramesV9.mark('font release'));
                        } else if (before) await page.waitForTimeout(before);
                    });
                    if (before === 'frames') {
                        await checkpointV9(page, 'font release', {y: target});
                        await page.evaluate(() => window.holdingsFramesV9.mark('font ready'));
                    }
                    for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(target);
                    await checkpointV9(page, 'font ready', {y: target});
                    if (after) await page.waitForTimeout(after);
                    await expect(bar).toHaveClass(/is-resizing/);
                    expect(await scroll.evaluate(el => el.scrollTop)).toBe(target);
                } finally {
                    if (pressed) await page.mouse.up();
                }
                await expect(bar).not.toHaveClass(/is-resizing/);
                const events = await pointer.jsonValue();
                holdingsDiagnosticsV8.get(page).endpoints.push({start, target, events, released: await scroll.evaluate(el => el.scrollTop)});
                await pointer.dispose();
                expect(events.map(event => event.trusted)).toEqual([true, true]);
                if (!wheel) expect(events[1].y).toBe(events[0].y);
                for (const frame of await settledHoldings(page, 'TSLA')) expect(frame.top).toBe(target);
                if (before === 'frames') {
                    await checkpointV9(page, 'release', {y: target});
                    const frames = (await finishV8Frames(page)).filter(sample => sample.event === 'frame');
                    expect(frames.length).toBeGreaterThanOrEqual(8);
                    for (const frame of frames) {
                        expect([start, target, ...(wheel ? [start - 1] : [])], JSON.stringify(frame)).toContain(frame.y);
                    }
                }

                await expectFontScrollRecovery(page, scroll, start, wheel === 'round trip' ? [-1, 1] : wheel ? [-1] : []);
            });
        }
    }
}
