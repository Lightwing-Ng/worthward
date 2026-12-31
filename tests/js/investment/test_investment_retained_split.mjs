/* Code version: v1.0.3. Exercise the real split and Backtest adapters without a renderer. */
import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {bindInvestmentSectionResizer} from '../../../app/web/static/assets/js/investment/layout.js';

const resizer = readFileSync(new URL('../../../app/web/static/assets/js/resizer.js', import.meta.url), 'utf8');
const emit = (target, type, fields) => target.dispatchEvent(Object.assign(new Event(type), fields));
const listeners = (target, name) => getEventListeners(target, name).length;

function checkWorkspaceInputs(root, count) {
    for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
        assert.equal(listeners(root, type), count, type);
    }
}

function split(backtest = false) {
    class Element extends EventTarget {
        children = [];
        dataset = {};
        values = new Map();
        captured = new Set();
        classList = {add() {}, remove() {}};
        style = {
            getPropertyValue: k => this.values.get(k) ?? '',
            setProperty: (k, v) => this.values.set(k, v),
            removeProperty: k => this.values.delete(k),
        };
        querySelector() { return null; }
        getAttribute(k) { return this.values.get(k); }
        setAttribute(k, v) { this.values.set(k, v); }
        removeAttribute(k) { this.values.delete(k); }
        hasAttribute(k) { return this.values.has(k); }
        setPointerCapture(id) { this.captured.add(id); }
        releasePointerCapture(id) { assert.ok(this.captured.delete(id)); }
        getBoundingClientRect() { return {top: 0, height: 0, width: 800}; }
    }
    const observers = [];
    class Observer {
        constructor(callback) {
            this.callback = callback;
            this.targets = new Set();
            observers.push(this);
        }
        observe(element) { this.targets.add(element); }
        disconnect() { this.targets.clear(); }
    }
    const [root, card, history, bar] = Array.from({length: 4}, () => new Element());
    const document = new EventTarget();
    const window = new EventTarget();
    const media = new EventTarget();
    document.fonts = new EventTarget();
    document.getElementById = id => id === 'backtest_section_resizer' ? bar : null;
    document.querySelector = () => root;
    root.querySelector = q => q.includes('trade-performance-card') ? card : q.includes('history_surface') ? history : null;
    if (!backtest) card.querySelector = q => q === '#investment_holdings_panel' ? card : null;
    root.clientHeight = 1132;
    root.style.setProperty('--investment-default-overview-share', '0.5');
    const height = () => parseFloat(root.style.getPropertyValue('--investment-overview-track')) || 561;
    const pair = () => [height(), Number(bar.getAttribute('aria-valuenow'))];
    card.getBoundingClientRect = () => ({top: 76, height: height(), width: 800});
    bar.getBoundingClientRect = () => ({top: 76 + height(), height: 10});
    const frames = new Map();
    let serial = 0;
    const flush = () => {
        for (let i = 0; i < 5 && frames.size; i++) {
            for (const [id, callback] of [...frames]) if (frames.delete(id)) callback();
        }
        assert.equal(frames.size, 0);
    };
    window.requestAnimationFrame = callback => { frames.set(++serial, callback); return serial; };
    window.cancelAnimationFrame = id => frames.delete(id);
    window.WORTHWARD_RESPONSIVE = {media: () => media};
    window.getComputedStyle = element => element.style;
    window.ResizeObserver = window.MutationObserver = Observer;
    runInNewContext(resizer, {window, document, HTMLElement: Element});
    const bind = () => bindInvestmentSectionResizer({
        workspaceHeader: root, reportCard: card, historySurface: history, sectionResizer: bar,
        windowRef: window, documentRef: document, HTMLElementClass: Element,
    });
    const cleanup = backtest ? null : bind();
    flush();
    const key = (key = 'ArrowDown') => emit(bar, 'keydown', {key});
    const pointer = (type, y, pointerId = 8) => emit(type === 'pointerdown' ? bar : window, type, {
        clientY: y, pointerId, button: 0,
    });
    const restore = () => {
        emit(window, 'pageshow', {persisted: true});
        emit(window, 'focus');
        flush();
    };
    return {window, document, media, bar, root, card, history, bind, frames, observers, pair, key, pointer, flush, restore, cleanup, Element};
}

for (const route of ['focus', 'visible', 'retained', 'double', 'held', 'permanent']) {
    test(`split ownership on ${route} page transition`, () => {
        const s = split();
        const {window, document, bar, root, key, pointer} = s;
        assert.deepEqual(s.pair(), [561, 561]);
        if (route === 'held') {
            pointer('pointerdown', 642);
            pointer('pointermove', 672);
            assert.deepEqual(s.pair(), [591, 591]);
            assert.equal(bar.captured.size, 1);
        }
        if (route === 'visible') {
            for (const visibilityState of ['hidden', 'visible']) {
                document.visibilityState = visibilityState;
                emit(document, 'visibilitychange');
            }
        }
        if (['retained', 'double', 'held', 'permanent'].includes(route)) {
            for (let i = 0; i < (route === 'double' ? 2 : 1); i++) {
                checkWorkspaceInputs(root, 1);
                const beforeInput = new Set(s.frames.keys());
                emit(root, 'wheel', {deltaY: 1});
                const pending = [...s.frames].filter(([id]) => !beforeInput.has(id));
                assert.equal(pending.length, 1);
                const [[, retiredInput]] = pending;
                emit(window, 'pagehide', {persisted: route !== 'permanent'});
                checkWorkspaceInputs(root, 0);
                assert.equal(bar.captured.size, 0);
                assert.equal(s.frames.size, 0);
                for (const type of ['pointermove', 'pointerup', 'pointercancel', 'blur']) {
                    assert.equal(listeners(window, type), 0);
                }
                assert.equal(listeners(document, 'visibilitychange'), 0);
                assert.equal(s.observers.filter(o => o.targets.size).length, 0);
                s.restore();
                checkWorkspaceInputs(root, Number(route !== 'permanent'));
                // A live input callback would queue another frame while a resize is pending.
                emit(s.media, 'change');
                const current = [...s.frames.keys()];
                assert.equal(current.length, Number(route !== 'permanent'));
                retiredInput();
                assert.deepEqual([...s.frames.keys()], current, 'the prior input callback must stay retired');
                s.flush();
            }
        }
        emit(window, 'focus');
        pointer('pointerup', 701);
        s.flush();
        assert.deepEqual(s.pair(), [561, 561]);
        const active = Number(route !== 'permanent');
        for (const [target, name] of [[bar, 'keydown'], [bar, 'pointerdown'], [bar, 'lostpointercapture'],
            [window, 'resize'], [s.media, 'change'], [document.fonts, 'loading'], [document.fonts, 'loadingdone']]) {
            assert.equal(listeners(target, name), active, name);
        }
        assert.equal(s.observers.filter(o => o.targets.size).length, active * 2);
        key();
        assert.deepEqual(s.pair(), active ? [577, 577] : [561, 561]);
        pointer('pointerdown', 658);
        pointer('pointerup', 682);
        s.flush();
        assert.deepEqual(s.pair(), active ? [601, 601] : [561, 561]);
        root.clientHeight = 2254;
        emit(window, 'resize');
        s.flush();
        assert.deepEqual(s.pair(), active ? [1202, 1202] : [561, 561]);
        s.cleanup();
        s.cleanup();
        checkWorkspaceInputs(root, 0);
        assert.equal(listeners(window, 'pagehide') + listeners(window, 'pageshow'), 0);
    });
}

for (const detached of [false, true]) {
    test(`a pending font updates only the live Holdings binding (detached: ${detached})`, async t => {
        const s = split();
        t.after(s.cleanup);
        s.card.querySelector = selector => selector === '#investment_holdings_panel:not([hidden])' ? s.card : null;
        const face = Promise.withResolvers();
        const fonts = s.document.fonts;
        fonts[Symbol.iterator] = function* () { yield {status: 'loading', loaded: face.promise}; };
        emit(fonts, 'loading');
        if (detached) emit(s.window, 'pagehide', {persisted: true});
        s.root.clientHeight = 2254;
        face.resolve();
        await face.promise;
        assert.deepEqual(s.pair(), detached ? [561, 561] : [1122, 1122]);
        if (detached) assert.equal(s.frames.size, 0);
    });
}

test('a retained, resized page restores the committed ratio and discards stale work', () => {
    const s = split();
    s.pointer('pointerdown', 642);
    s.pointer('pointerup', 722);
    assert.deepEqual(s.pair(), [641, 641]);
    const pending = [...s.frames.values()];
    assert.ok(pending.length);
    const retired = [...s.observers];
    emit(s.window, 'pagehide', {persisted: true});
    s.root.clientHeight = 2254;
    s.restore();
    s.restore();
    assert.deepEqual(s.pair(), [1282, 1282]);
    for (const callback of pending) callback();
    for (const observer of retired) observer.callback([{type: 'attributes', target: s.root}]);
    assert.equal(s.frames.size, 0);
    s.key();
    assert.deepEqual(s.pair(), [1298, 1298]);
    emit(s.window, 'pagehide', {persisted: true});
    s.cleanup();
    s.restore();
    s.key();
    assert.deepEqual(s.pair(), [1298, 1298]);
    assert.equal(listeners(s.window, 'resize'), 0);
});

test('Backtest initialization replaces a binding and preserves its own key and restoration behavior', async () => {
    const s = split(true);
    const saved = new Map(['window', 'document', 'HTMLElement'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
    try {
        Object.assign(globalThis, {window: s.window, document: s.document, HTMLElement: s.Element});
        const {initBacktestLayout} = await import('../../../app/web/static/assets/js/backtest/layout.js');
        const dispose = initBacktestLayout();
        s.flush();
        assert.equal(listeners(s.bar, 'keydown'), 1);
        assert.equal(listeners(s.document.fonts, 'loadingdone'), 0);
        s.pointer('pointerdown', 642);
        s.key();
        assert.deepEqual(s.pair(), [577, 577]);
        s.pointer('pointercancel', 642);
        emit(s.window, 'pagehide', {persisted: true});
        s.restore();
        s.key();
        assert.deepEqual(s.pair(), [577, 577]);
        assert.equal(listeners(s.root, 'worthward:backtest-probability-stage-minimum-change'), 1);
        dispose();
        assert.equal(listeners(s.bar, 'keydown'), 0);
    } finally {
        for (const [k, descriptor] of saved) {
            if (descriptor) Object.defineProperty(globalThis, k, descriptor);
            else delete globalThis[k];
        }
    }
});

for (const route of ['media', 'silent', 'move', 'cancel', 'stationary', 'press', 'key']) {
    test(`restore the pending desktop share before the first Metrics sample (${route})`, () => {
        const s = split();
        s.pointer('pointerdown', 642);
        s.pointer('pointerup', 722);
        assert.deepEqual(s.pair(), [641, 641]);
        s.media.matches = true;
        emit(s.window, 'resize');
        s.flush();
        assert.deepEqual(s.pair(), [561, 561]);
        if (!['press', 'key'].includes(route)) s.pointer('pointerdown', 642);
        s.media.matches = false;
        if (route !== 'silent') emit(s.media, 'change');
        if (route === 'key') {
            s.key();
            assert.deepEqual(s.pair(), [657, 657]);
            s.flush();
            assert.deepEqual(s.pair(), [657, 657]);
            s.cleanup();
            return;
        }
        if (route === 'press') s.pointer('pointerdown', 642);
        if (route === 'move') s.pointer('pointermove', 643);
        s.pointer(route === 'cancel' ? 'pointercancel' : 'pointerup', route === 'stationary' ? 642 : 643);
        const expected = ['cancel', 'stationary'].includes(route) ? 641 : 642;
        assert.deepEqual(s.pair(), [expected, expected]);
        s.flush();
        emit(s.window, 'resize');
        assert.deepEqual(s.pair(), [expected, expected]);
        s.cleanup();
    });
}

test('a replacement retires old listeners and a removed restore callback cannot revive them', () => {
    const s = split();
    const retired = getEventListeners(s.window, 'pageshow')[0];
    s.pointer('pointerdown', 642);
    const dispose = s.bind();
    s.flush();
    assert.equal(s.bar.captured.size, 0);
    assert.equal(listeners(s.window, 'pageshow'), 1);
    assert.equal(listeners(s.root, 'investment:holding-detail-closed'), 1);
    s.cleanup();
    retired({persisted: true});
    assert.equal(listeners(s.bar, 'keydown'), 1);
    s.key();
    assert.deepEqual(s.pair(), [577, 577]);
    const last = getEventListeners(s.window, 'pageshow')[0];
    dispose();
    last({persisted: true});
    assert.equal(listeners(s.root, 'investment:holding-detail-closed'), 0);
    assert.equal(listeners(s.bar, 'keydown'), 0);
    assert.equal(s.frames.size, 0);
});

test('a retired Backtest disposer cannot remove a newer history minimum', async () => {
    const s = split(true);
    const detail = new s.Element();
    detail.style.minHeight = '325px';
    detail.getClientRects = () => [{}];
    s.history.querySelector = q => q.includes('probability-detail-panel') ? detail : null;
    const saved = new Map(['window', 'document', 'HTMLElement'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
    try {
        Object.assign(globalThis, {window: s.window, document: s.document, HTMLElement: s.Element});
        const {initBacktestLayout} = await import('../../../app/web/static/assets/js/backtest/layout.js');
        const old = initBacktestLayout();
        const current = initBacktestLayout();
        s.flush();
        const minimum = () => s.history.style.getPropertyValue('--backtest-probability-history-min-height');
        assert.equal(minimum(), '325px');
        old();
        assert.equal(minimum(), '325px');
        current();
        assert.equal(minimum(), '');
    } finally {
        for (const [k, descriptor] of saved) {
            if (descriptor) Object.defineProperty(globalThis, k, descriptor);
            else delete globalThis[k];
        }
    }
});

test('a retired restore callback stays inert after permanent teardown', () => {
    const s = split();
    const restore = getEventListeners(s.window, 'pageshow')[0];
    emit(s.window, 'pagehide', {persisted: false});
    restore({persisted: true});
    assert.equal(listeners(s.bar, 'pointerdown'), 0);
    assert.equal(listeners(s.bar, 'keydown'), 0);
    assert.equal(s.frames.size, 0);
});
