/* Code version: v13.0.3
 * Exercise the actual E2E checkpoints on synthetic boxes and input transcripts.
 * Only the selected functions and test declarations run, without a browser.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {
    assertHoldingInputsV10, assertHoldingIntentV10, assertHoldingsFramesV9,
} from '../../e2e/investment/holdings-frame-assertions.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const spec = read('../../e2e/investment/holdings-interactions.mjs');
const resizer = read('../../../app/web/static/assets/js/resizer.js');
const filters = read('../../../app/web/static/assets/js/investment/runtime/stock-history-filters.js');
function section(source, from, to) {
    const start = source.indexOf(from);
    const end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, from);
    return source.slice(start, end);
}
const checks = [
    section(filters, 'function syncInvestmentStockDetailsTableVisibility()', 'function scheduleInvestmentStockDetailsVisibleLayoutSync()'),
    section(spec, 'function mobileHoldingSnapshotV10(', 'async function expectHoldingPlotsV10('),
    section(spec, 'async function readMobileHoldingV8(', 'async function pressMobileDividerV8('),
    section(spec, 'function expectStillMobileV8(', 'const mobileClickCasesV8'),
    section(spec, 'async function cancelDesktopDividerV8(', 'async function reverseDesktopDividerV8('),
    section(spec, 'for (const height of [568, 600, 667, 844, 915])', 'const mobileScreensV8'),
    section(spec, '// Position the pointer and prepare event-only evidence', 'async function expectV8HeldFrames('),
    '({sync: syncInvestmentStockDetailsTableVisibility, read: readMobileHoldingV8, mobile: expectMobileHoldingV8, transaction: expectTransactionHeaderV10})',
].join('\n');
const expect = actual => ({
    toBe: value => assert.equal(actual, value),
    toEqual: value => assert.deepEqual(structuredClone(actual), structuredClone(value)),
    toBeGreaterThan: value => assert.ok(actual > value, actual + ' > ' + value),
    toBeGreaterThanOrEqual: value => assert.ok(actual >= value, actual + ' >= ' + value),
    toBeLessThanOrEqual: value => assert.ok(actual <= value, actual + ' <= ' + value),
    toHaveAttribute: (name, value) => assert.equal(actual.getAttribute(name), value),
    toHaveClass: () => assert.ok(actual.held),
    not: {toHaveClass: () => assert.ok(!actual.held)},
});
expect.poll = readValue => ({
    toBe: async n => expect(await readValue()).toBe(n),
    toBeGreaterThanOrEqual: async n => expect(await readValue()).toBeGreaterThanOrEqual(n),
});

function rect(top, bottom, left = 12, width = 300) {
    return {top, bottom, height: bottom - top, left, right: left + width, width};
}
const frameBox = (top, bottom, left, width) => ({
    ...rect(top, bottom, left, width), clipLeft: 8, clipRight: 370,
});
function transient(change, extra = () => []) {
    const frame = {
        event: 'frame', width: 390, height: 568, x: 0, y: 493, max: 550, outer: 0, outerMax: 250,
        screen: [90, 568], inline: [8, 370], owner: 'TSLA', rowOwner: 'TSLA', count: 1,
        actual: 480, aria: ['480', '480', '980'], held: false, row: rect(95, 130), distinctPlots: true,
        content: frameBox(130, 420, 8, 362), actions: frameBox(131, 170), overview: frameBox(175, 410, 8, 362),
        priceHost: frameBox(180, 400, 8, 180), chipsHost: frameBox(180, 400, 188, 182),
        price: frameBox(180, 400, 8, 180), chips: frameBox(180, 400, 188, 182),
    };
    const check = {event: 'check', count: 3, for: 'current', plots: true, y: 493, outer: 0, x: 0, actual: 480};
    assertHoldingsFramesV9([
        {phase: 'start'}, frame, frame, frame, check,
        {phase: 'press'}, ...[{}, change, {}].map(v => ({...frame, held: true, ...v})), check,
        {phase: 'release'}, frame, frame, frame, check,
        ...extra(frame, check),
    ], 'TSLA');
}

test('stable frames allow subpixel edge rounding and reject transient vertical or height changes', () => {
    transient({chips: frameBox(180, 400, 188, 182.5)});
    assert.throws(() => transient({chips: frameBox(180, 400, 188, 183)}), /chips horizontal/);
    assert.throws(() => transient({actual: 521, aria: ['480', '521', '980']}), /press actual/);
    assert.throws(() => transient({chips: frameBox(180, 590, 188, 182)}), /chipsbottom/);
});
test('a viewport change between callbacks needs a trusted resize and matching rendered frames', () => {
    const pending = {event: 'viewport pending', requested: {width: 390, height: 568}, width: 768, height: 1230};
    const replay = ({trusted = true, width = 768, actual = 480} = {}) => transient({}, (frame, check) => {
        const resized = {...frame, width, height: 1230};
        return [pending, {phase: 'resize', trusted}, {...resized, actual}, resized, resized, check];
    });
    replay();
    assert.throws(() => transient({}, () => [pending]), /missing resize/);
    assert.throws(() => replay({trusted: false}), /matching resize frame/);
    assert.throws(() => replay({width: 767}), /matching resize frame/);
    assert.throws(() => replay({actual: 474}), /resize actual/);
});

for (const [item, left, width] of [['actions', 8, 362], ['price', 8, 180], ['chips', 188, 182]]) {
    test(item + ' must fit inside both horizontal edges throughout a gesture', () => {
        const box = x => item === 'actions' ? frameBox(131, 170, x, width) : frameBox(180, 400, x, width);
        transient({[item]: box(left)});
        for (const delta of [-19, -2, 2, 30]) {
            assert.throws(() => transient({[item]: box(left + delta)}), new RegExp(item + ' horizontal'));
        }
    });
}

class Element {
    hidden = false;
    isConnected = true;
    dataset = {};
    clientLeft = 0;
    clientTop = 0;
    clientWidth = 390;
    scrollWidth = 390;
    scrollLeft = 0;
    listeners = {};
    style = {removeProperty() {}};
    classes = new Set();
    classList = {
        add: key => this.classes.add(key), remove: key => this.classes.delete(key),
        contains: key => this.classes.has(key),
        toggle: (key, on) => on ? this.classes.add(key) : this.classes.delete(key),
    };
    get held() { return this.classList.contains('is-resizing'); }
    constructor(bounds, fields = {}) {
        this.bounds = bounds;
        this.clientHeight = bounds?.height;
        this.parentElement = fields.parent;
        Object.assign(this, fields);
    }
    setPointerCapture(id) { this.capture = id; }
    releasePointerCapture() { this.capture = null; }
    hasPointerCapture(id) { return this.capture === id; }
    setAttribute(key, value) { this[key] = value; }
    getAttribute(key) { return this[key] ?? null; }
    getBoundingClientRect() {
        const box = this.hidden || this.parent?.hidden ? rect(0, 0, 0, 0) : this.bounds;
        return {...box, toJSON: () => box};
    }
    getClientRects() { return this.getBoundingClientRect().width ? [this.bounds] : []; }
    evaluate(fn, arg) { return fn(this, arg); }
    addEventListener(type, fn, {capture, signal} = {}) {
        const key = capture ? 'capture:' + type : type;
        (this.listeners[key] ??= new Set()).add(fn);
        signal?.addEventListener('abort', () => this.listeners[key].delete(fn), {once: true});
    }
    removeEventListener(type, fn) { this.listeners[type]?.delete(fn); }
    fire(event, capture = false) {
        for (const fn of this.listeners[(capture ? 'capture:' : '') + event.type] || []) fn(event);
    }
    contains(node) {
        for (let item = node; item; item = item.parentElement) if (item === this) return true;
        return false;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    querySelectorAll(selector) { return this.children?.[selector] || []; }
}

// Keep the inactive box at zero. The production visibility function switches the two hosts.
function fixture(fault = '') {
    const trace = [];
    const outer = new Element(rect(0, 1030, 0, 390), {scrollTop: 0, clientHeight: 1030, scrollHeight: 1400});
    const surface = new Element(rect(620, 920, 0, 390), {parent: outer});
    surface.style.overflowX = surface.style.overflowY = 'visible';
    const ordinary = new Element(rect(760, 920), {parent: surface});
    const host = new Element(rect(620, 750, 20, 330), {parent: surface, clientWidth: 330, textContent: ''});
    const shell = new Element(host.bounds, {parent: host, clientWidth: 330});
    const inactive = new Element(rect(760, 796), {parent: ordinary});
    const history = new Element(rect(620, 656, 20), {parent: shell});
    history.classList.add('investment-stock-details-table');
    inactive.classList.add('investment-ledger-table');
    outer.children = {'#investment_history_surface': [surface]};
    surface.children = {
        ':scope > #history_table_wrap': [ordinary], ':scope > #investment_stock_details_table_host': [host],
        '[data-table-header]': [history, inactive],
    };
    ordinary.children = {'[data-table-header]': [inactive], ':scope > [data-table-header]': [inactive]};
    shell.children = {':scope > [data-table-header]': [history]};
    host.children = {'.investment-stock-details-table-shell': [shell],
        ':scope > .investment-stock-details-table-shell': [shell], '[data-table-header]': [history]};
    const runtime = {
        investmentHistorySurface: surface,
        investmentStockDetailsTableHost: host, historyTable: ordinary, state: {activeInvestmentView: 'holdings'},
        attachStockDetailsTableAlignmentSync() {}, mountInvestmentHistoryPagination() {}, teardownStockDetailsTableAlignmentSync() {},
    };
    const detail = new Element(rect(130, 400), {
        dataset: {investmentHoldingDetail: 'TSLA'},
        previousElementSibling: new Element(rect(95, 130), {dataset: {investmentHoldingsTicker: 'TSLA'}}),
        children: {
            '[data-investment-stock-allocation]': [new Element(rect(131, 170), {dataset: {ticker: 'TSLA'}})],
            '.investment-stock-details-price-chart-canvas': [new Element(rect(180, 400))],
            '[data-investment-stock-chips-canvas]': [new Element(rect(180, 400))],
            '.investment-holding-detail-actions': [new Element(rect(131, 170))],
            '.investment-stock-details-overview': [new Element(rect(180, 400))],
        },
    });
    const link = new Element(rect(95, 130), {parent: detail.previousElementSibling, dataset: {investmentStockTicker: 'TSLA'}});
    const header = new Element(rect(50, 90), {children: {'.investment-chart-stack': [new Element(rect(0, 220))]}});
    const scroll = new Element(rect(90, 720, 0, 390), {
        closest: () => outer, clientHeight: 630, scrollHeight: 1180,
        children: {'tr[data-investment-holding-detail]': [detail],
            '[data-investment-stock-link][aria-expanded="true"]': [link]},
        parentElement: new Element(null, {children: {':scope > [data-table-header]': [header]}}),
    });
    const bar = new Element(rect(500, 510), {
        hover() {}, press() {}, getAttribute: () => '480',
        dispatchEvent(e) { assert.equal(e.pointerId, 4); input(e.type, this); },
    });
    const card = new Element(rect(0, 480));
    const window = new Element();
    window.dispatchEvent = () => {};
    const holdingsScroll = '#investment_holdings_panel .investment-holdings-table-scroll';
    const document = new Element(null, {
        documentElement: {scrollWidth: 390, clientWidth: 390},
        elementFromPoint: (_, y) => y >= history.bounds.top && y < history.bounds.bottom ? history : bar,
        getElementById: id => id === 'investment_section_resizer' ? bar : null,
        children: {
            [holdingsScroll]: [scroll], '#investment_section_resizer': [bar], '.investment-report-card': [card],
            '#history_table_wrap': [ordinary], '#history_table_wrap > [data-table-header]': [inactive],
            '#investment_stock_details_table_host': [host],
        },
    });
    let top = 493;
    let manual = false;
    let pressed = false;
    const input = (type, target, dy, pointerId = 4) => {
        trace.push(type);
        if (type === 'pointerdown') pressed = true;
        const e = {type, target, isTrusted: true, pointerId, deltaY: dy, deltaX: 0, composedPath: () => [target],
            button: 0, clientY: 505, preventDefault() {}};
        // The capture observer sees pointerup before the shared window handler stops the drag.
        window.fire(e, true);
        if (target !== window) target.fire(e);
        if (target === window || type !== 'blur') window.fire(e);
        if (type === 'pointerup') pressed = false;
    };
    if (fault === 'no capture') bar.setPointerCapture = () => {};
    runInNewContext(resizer, {window, document, HTMLElement: Element});
    const bind = () => window.WORTHWARD_RESIZER.bind(bar, {
        root: outer, axis: 'block', getRange: () => ({minimum: 480, maximum: 900}),
        getValue: () => 480, valueFromPointer: () => 480,
    });
    const unbind = fault === 'unbound' ? null : bind();
    Object.defineProperty(scroll, 'scrollTop', {get() {
        assert.ok(!pressed, 'no intermediate scroll reads');
        return top;
    }});
    for (const node of [card, scroll, outer, bar]) {
        const box = node.getBoundingClientRect.bind(node);
        node.getBoundingClientRect = () => {
            assert.ok(!pressed, 'no intermediate box reads');
            return box();
        };
    }
    const page = {
        locator: selector => document.querySelector(selector),
        evaluate(fn, arg) {
            const result = fn(arg);
            // The fixture delivers a scroll synchronously or the receipt is missing.
            if (fault === 'ignored wheel' && arg === 1) assert.ok(!result?.then, 'missing scroll receipt');
            return result;
        },
        waitForTimeout() {
            if (fault === 'release during wait') input('pointerup', bar);
        },
        mouse: {
            move() {},
            down() {
                if (fault === 'rebind') {
                    unbind();
                    bind();
                }
                input('pointerdown', fault === 'wrong press' ? outer : bar);
                if (fault === 'lostpointercapture' || fault === 'restored capture') {
                    bar.releasePointerCapture();
                    input('lostpointercapture', bar);
                    if (fault === 'restored capture') {
                        // Matching endpoints alone must not hide an interruption in the middle.
                        bar.classList.add('is-resizing');
                        bar.setPointerCapture(4);
                        window.addEventListener('pointerup', () => {
                            bar.classList.remove('is-resizing');
                            bar.releasePointerCapture();
                        });
                    }
                }
                if (fault === 'pointercancel') input('pointercancel', bar);
                if (fault === 'blur') input('blur', window);
                if (fault === 'hidden') {
                    document.visibilityState = 'hidden';
                    input('visibilitychange', document);
                    document.visibilityState = 'visible';
                }
                if (fault === 'other cancellation') input('pointercancel', bar, undefined, 7);
                if (fault === 'child blur') input('blur', scroll);
            },
            up() {
                // An earlier release may leave no pressed button for this request.
                if (!pressed && fault !== 'duplicate release') return;
                input('pointerup', fault === 'wrong release' ? outer : bar, undefined, fault === 'other pointer' ? 5 : 4);
                if (fault === 'normal capture loss') input('lostpointercapture', bar);
            },
            wheel(_, dy) {
                const hit = fault !== 'wrong wheel';
                input('wheel', hit ? scroll : outer, dy);
                if (hit && fault !== 'ignored wheel') {
                    top += dy;
                    manual = true;
                    window.fire({type: 'scroll', target: scroll, isTrusted: true, composedPath: () => [scroll]}, true);
                }
            },
        },
        setViewportSize({height}) {
            trace.push(height);
            if (height === 568) { outer.scrollTop = 70; outer.clientHeight = height; return; }
            scroll.clientHeight = height > 1230 ? scroll.scrollHeight : 630;
            top = height > 1230 || manual ? 0 : 493;
        },
    };
    const cases = new Map();
    const api = runInNewContext(checks, {
        expect, test: (name, fn) => cases.set(name, fn), runtime, HTMLElement: Element, window, document,
        PointerEvent: class { constructor(type, {pointerId}) { Object.assign(this, {type, pointerId}); } },
        Event, AbortController, innerWidth: 390, innerHeight: 1030, performance, holdingsScroll,
        assertHoldingInputsV10, assertHoldingIntentV10, expectHoldingPlotsV10() {},
        getComputedStyle: node => ({overflowY: 'auto', overflowX: 'hidden', visibility: 'visible', ...node.style}),
        holdingsDiagnosticsV8: new Map([[page, {endpoints: []}]]),
        settledHoldings: () => [{top: scroll.scrollTop, max: scroll.scrollHeight - scroll.clientHeight, gap: 2, below: 8}],
        openMobileHoldingV8() {}, checkpointV9() {}, renderWithoutReadingV9() {},
        async withV8HoldingFonts(_, motion, interact) {
            await interact(scroll);
            if (fault === 'release before fonts' || fault === 'duplicate release') input('pointerup', bar);
        },
    });
    api.sync();
    assert.equal(inactive.getBoundingClientRect().width, 300);
    assert.ok(host.hidden);
    runtime.state.activeInvestmentView = 'stock_details';
    api.sync();
    assert.equal(inactive.getBoundingClientRect().width, 0);
    assert.equal(history.getBoundingClientRect().width, 300);
    const headers = shell.children[':scope > [data-table-header]'];
    if (fault === 'missing') headers.length = 0;
    if (fault === 'duplicate') headers.push(new Element(history.bounds));
    if (fault === 'hidden') history.hidden = true;
    if (fault === 'hidden host') host.hidden = true;
    if (fault === 'missing sibling') {
        document.children['#history_table_wrap'] = [];
        surface.children[':scope > #history_table_wrap'] = [];
    }
    if (fault === 'duplicate host') document.children['#investment_stock_details_table_host'].push(host);
    if (fault === 'both visible') ordinary.hidden = false;
    if (fault === 'wrong ticker') detail.previousElementSibling.dataset.investmentHoldingsTicker = 'META';
    if (fault === 'unreachable') {
        host.bounds = shell.bounds = rect(1390, 1520, 20, 330);
        history.bounds = rect(1390, 1426, 20);
    }
    return {trace, api, page, history, shell, host, outer, run: title => cases.get(title)({page})};
}

test('reachable active boxes pass while zero size and unreachable boxes fail', async () => {
    const {api, page, history} = fixture();
    const s = await api.read(page, 'TSLA');
    const active = {...history.bounds, inWorkspace: true};
    api.mobile({...s, history: active}, true);
    assert.throws(() => api.mobile({...s, history: {...active, width: 0}}, true), /0 > 0/);
    assert.throws(() => api.mobile({...s, history: {...active, top: 1390, bottom: 1426}}, true), />= -1/);
    assert.throws(() => api.mobile({...s, history: active, screenBottom: 256, outerMax: 0, max: 493}, true), /-144 >= -1/);
});

const cancel = 'keeps the resized outer viewport after a stationary split (568, pointercancel, endpoints)';
test('the active transaction header lets the resize test reach pointer cancellation', async () => {
    const {trace, run} = fixture();
    await run(cancel);
    assert.deepEqual(trace, ['pointerdown', 568, 'pointercancel', 'pointerup']);
});
for (const [fault, expected] of [
    ['missing', /data-table-header.*saw 0/], ['duplicate', /data-table-header.*saw 2/],
    ['hidden', /Hidden or clipped transaction header/], ['hidden host', /Hidden or clipped transaction header/],
    ['missing sibling', /#history_table_wrap, saw 0/], ['duplicate host', /#investment_stock_details_table_host, saw 2/],
    ['both visible', /Conflicting transaction hosts/], ['wrong ticker', /Inconsistent selected ticker/],
    ['unreachable', />= -1/],
]) {
    test('mobile transaction header rejects ' + fault + ' before pressing', async () => {
        const {trace, run} = fixture(fault);
        await assert.rejects(run(cancel), expected);
        assert.deepEqual(trace, []);
    });
}

// The header's own 300 by 36 box can remain intact behind an ancestor's clip.
for (const [name, change] of [
    ['empty host', ({host}) => { host.bounds = rect(620, 620, 20, 330); host.clientHeight = 0; }],
    ['short host', ({host}) => { host.bounds = rect(620, 630, 20, 330); host.clientHeight = 10; }],
    ['two clipped pixels', ({host}) => { host.clientHeight = 34; }],
    ['clipped ancestor', ({host, outer}) => {
        host.parentElement = new Element(rect(620, 632, 0, 390), {parent: outer});
        host.parentElement.style.overflowY = 'clip';
    }],
    ['clipped top', ({shell}) => { shell.clientTop = 2; }],
    ['hidden by shell', ({shell}) => { shell.clientWidth = 0; }],
    ['left of viewport', ({history}) => { history.bounds = rect(620, 656, -310); }],
    ['beside host', ({history}) => { history.bounds = rect(620, 656, 350); }],
    ['outside workspace', ({outer, history}) => {
        outer.clientWidth = outer.scrollWidth = 320;
        history.bounds = rect(620, 656, 320);
    }],
]) {
    test('mobile transaction header rejects ' + name + ' before pressing', async () => {
        const model = fixture();
        change(model);
        await assert.rejects(model.run(cancel), /clipped transaction header/i);
        assert.deepEqual(model.trace, []);
    });
}
test('a wide panned header can use outer travel when the clipping host still fits its height', async () => {
    const {history, host, trace, run} = fixture();
    history.bounds = rect(620, 656, -150, 760);
    host.clientHeight = 35; // One pixel of rounding tolerance for a 36-pixel header.
    await run(cancel);
    assert.deepEqual(trace, ['pointerdown', 568, 'pointercancel', 'pointerup']);
});
test('visible overflow does not clip the transaction header', async () => {
    const {shell, run} = fixture();
    shell.clientHeight = 10;
    shell.style.overflowY = shell.style.overflowX = 'visible';
    await run(cancel);
});

async function checkHeaderClip(model, visible) {
    if (visible) {
        await model.run(cancel);
        assert.deepEqual(model.trace, ['pointerdown', 568, 'pointercancel', 'pointerup']);
    } else {
        await assert.rejects(model.run(cancel), /clipped transaction header/i);
        assert.deepEqual(model.trace, []);
    }
}

// All three widths round to the same clientWidth. Touching edges have no overlap.
for (const [width, left, visible] of [
    [329.625, 349.625, false], [329.625, 349.75, false], [329.625, 350, false],
    [330, 349.75, true], [330, 350, false],
    [330.375, 350, true], [330.375, 350.125, true], [330.375, 350.375, false],
]) {
    test(`transaction header at ${left} with a ${width}-pixel clip`, async () => {
        const model = fixture();
        model.shell.bounds = model.host.bounds = rect(620, 750, 20, width);
        model.history.bounds = rect(620, 656, left);
        await checkHeaderClip(model, visible);
    });
}

for (const [border, left, visible] of [
    ['borderLeftWidth', -279.75, false], ['borderLeftWidth', -279.5, true],
    ['borderRightWidth', 349.75, false], ['borderRightWidth', 349.5, true],
]) {
    test(`transaction header at ${left} behind fractional ${border}`, async () => {
        const model = fixture();
        model.shell.style[border] = '0.375px';
        model.history.bounds = rect(620, 656, left);
        await checkHeaderClip(model, visible);
    });
}

for (const [edge, overflowX, visible] of [
    [10, 'hidden', false], [12, 'clip', false], [13, 'hidden', true], [10, 'visible', true],
]) {
    test(`transaction header ends at ${edge} with overflow-x ${overflowX} above the workspace`, async () => {
        const model = fixture();
        const parent = new Element(rect(0, 1030, 12, 366), {clientWidth: 366});
        parent.style.overflowX = overflowX;
        model.outer.parentElement = parent;
        model.shell.bounds = model.host.bounds = rect(620, 750, 0, 330);
        model.history.bounds = rect(620, 656, edge - 300);
        await checkHeaderClip(model, visible);
    });
}

for (const [height, reachable] of [[284, false], [285, true], [286, true]]) {
    test(`transaction header can use only the workspace travel inside an outer clip of ${height}`, async () => {
        const {outer, api, page, trace, run} = fixture();
        // At maximum travel the header occupies 250 through 286. A fixed
        // ancestor also obscures the plots, regardless of header reachability.
        outer.parentElement = new Element(rect(0, height, 0, 390));
        const state = await api.read(page, 'TSLA');
        if (reachable) api.transaction(state);
        else assert.throws(() => api.transaction(state), /-2 >= -1/);
        assert.equal(state.screenBottom, height);
        assert.ok(state.plotBottom - state.screenBottom > state.rowTop - state.screenTop);
        await assert.rejects(run(cancel), /95 <= 1/);
        assert.deepEqual(trace, []);
    });
}

// The original 620–656 header can move up by at most 180 pixels. Count
// missing pixels once across the moving host and the fixed ancestor.
for (const [topLoss, bottomLoss, fixedEnd, reachable] of [
    [0, 0, 476, true], [1, 0, 476, true], [0, 0, 475, true],
    [1, 0, 475, false], [0, 1, 475, true], [0, 0, 474, false],
]) {
    test(`transaction header with moving losses ${topLoss}/${bottomLoss} and fixed bottom ${fixedEnd}`, async () => {
        const {outer, host, trace, run} = fixture();
        outer.scrollHeight = 1210;
        outer.parentElement = new Element(rect(0, fixedEnd, 0, 390));
        host.bounds = rect(620 + topLoss, 656 - bottomLoss, 20, 330);
        host.clientHeight = host.bounds.height;
        if (reachable) {
            await run(cancel);
            assert.deepEqual(trace, ['pointerdown', 568, 'pointercancel', 'pointerup']);
        } else {
            await assert.rejects(run(cancel), /-2 >= -1/);
            assert.deepEqual(trace, []);
        }
    });
}

for (const offset of [0, 1]) {
    test(`transaction header with a clipped bottom can scroll back ${offset} pixels`, async () => {
        const {api, page, outer, host} = fixture();
        host.clientHeight = 35;
        outer.parentElement = new Element(rect(621, 1030, 0, 390));
        outer.scrollTop = offset;
        const state = await api.read(page, 'TSLA');
        if (offset) api.transaction(state);
        else assert.throws(() => api.transaction(state), /-2 >= -1/);
        // The clipped transaction header can recover, but the selected row cannot.
        assert.ok(state.rowBottom < state.screenTop);
        assert.throws(() => api.mobile(state, true), /-531 > 0/);
    });
}

// Keep the same integer client width on either side of the gutter edge.
// Widen other clips so the tested edge alone decides visibility.
for (const wall of ['workspace', 'host']) {
    for (const [fraction, distance, visible] of [
        [-0.375, -0.375, false], [-0.375, -0.25, false], [0, -0.25, true],
        [0, 0, false], [0.375, 0.125, true], [0.375, 0.375, false],
    ]) {
        test(`transaction header at ${wall} gutter edge ${fraction} with offset ${distance}`, async () => {
            const model = fixture();
            const {outer, host, shell, history} = model;
            const clip = wall === 'workspace' ? outer : host;
            const left = clip.bounds.left;
            const width = (clip === outer ? 385 : 330) + fraction;
            shell.bounds = host.bounds = rect(620, 750, 20, 358);
            shell.clientWidth = host.clientWidth = 358;
            clip.bounds = rect(clip.bounds.top, clip.bounds.bottom, left, width);
            clip.clientWidth = clip.scrollWidth = Math.round(width - 15);
            clip.style.scrollbarGutter = 'stable';
            history.bounds = rect(620, 656, left + clip.clientWidth + distance);
            await checkHeaderClip(model, visible);
        });
    }
}

for (const [end, visible] of [[35.25, false], [35.375, false], [35.5, true]]) {
    test(`transaction header ending at ${end} behind a left gutter and fractional border`, async () => {
        const model = fixture();
        model.host.style.borderLeftWidth = '0.375px';
        model.host.style.scrollbarGutter = 'stable';
        model.host.clientLeft = 15;
        model.host.clientWidth = 315;
        model.history.bounds = rect(620, 656, end - 300);
        await checkHeaderClip(model, visible);
    });
}

// A rounded width of zero can also describe a positive subpixel clip.
for (const width of [0, 0.375]) {
    test(`transaction header inside a ${width}-pixel clip without a gutter`, async () => {
        const model = fixture();
        model.host.bounds = rect(620, 750, 20, width);
        model.host.clientWidth = 0;
        await checkHeaderClip(model, width > 0);
    });
}

const fontCase = (delay, wheel) => 'checks font release without held layout reads (reduce, ' + delay + ', ' + wheel + ')';
test('a trusted round trip hits the table and returns to the initial offset', async () => {
    const {trace, run} = fixture();
    await run(fontCase(450, 'round trip'));
    assert.deepEqual(trace.slice(0, 4), ['pointerdown', 'wheel', 'wheel', 'pointerup']);
});
for (const [delay, wheel] of [[0, 'still'], [0, '1px'], [450, 'round trip']]) {
    test('font release runs clamp and recovery for ' + wheel, async () => {
        const {trace, run} = fixture();
        await run(fontCase(delay, wheel));
        assert.deepEqual(trace.slice(-3), ['pointerup', wheel === 'still' ? 2800 : 3200, 1230]);
    });
}
for (const fault of ['wrong press', 'wrong release', 'other pointer', 'wrong wheel', 'ignored wheel']) {
    test('a matching final scroll offset cannot mask ' + fault, async () => {
        const {run} = fixture(fault);
        await assert.rejects(run(fontCase(450, 'round trip')), {name: 'AssertionError'});
    });
}

for (const fault of ['lostpointercapture', 'restored capture', 'pointercancel', 'blur', 'hidden', 'unbound', 'no capture']) {
    test('stationary font release rejects ' + fault + ' even when the same pointer hits the divider', async () => {
        const {trace, run} = fixture(fault);
        await assert.rejects(run(fontCase(450, 'still')), {name: 'AssertionError'});
        assert.equal(trace.at(-1), 'pointerup');
    });
}
for (const control of ['normal capture loss', 'other cancellation', 'child blur']) {
    test('stationary font release accepts ' + control, async () => {
        const {trace, run} = fixture(control);
        await run(fontCase(450, 'still'));
        assert.deepEqual(trace.slice(-2), [2800, 1230]);
    });
}

for (const wheel of ['still', 'round trip']) {
    const title = fontCase(450, wheel);
    for (const fault of ['release before fonts', 'release during wait', 'duplicate release']) {
        test(wheel + ' rejects ' + fault + ' even if the first release has capture', async () => {
            const {trace, run} = fixture(fault);
            await assert.rejects(run(title), error => {
                // Verify the captured release itself so an unrelated assertion cannot pass the case.
                assert.equal(error.name, 'AssertionError');
                const releases = error.actual.filter(event => event[0] === 'before release');
                assert.deepEqual(releases[0], ['before release', 4, true, true]);
                assert.equal(releases.length, fault === 'duplicate release' ? 2 : 1);
                if (fault !== 'duplicate release') {
                    const phase = fault === 'release before fonts' ? 'fonts ready' : 'request release';
                    const firstInactive = error.actual.find(event => event[1] === null);
                    assert.deepEqual(firstInactive, [phase, null, false, false]);
                }
                return true;
            });
            assert.equal(trace.at(-1), 'pointerup');
        });
    }
    test(wheel + ' stays held after rebinding the divider before press', async () => {
        const {trace, run} = fixture('rebind');
        await run(title);
        assert.deepEqual(trace.slice(-3), ['pointerup', wheel === 'still' ? 2800 : 3200, 1230]);
    });
}
