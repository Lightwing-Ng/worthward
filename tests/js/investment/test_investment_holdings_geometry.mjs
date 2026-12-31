/* Code version: v9.0.0. Synthetic scrollports, real disclosure and divider controllers. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {bindInvestmentSectionResizer, trackInvestmentHoldingPosition}
    from '../../../app/web/static/assets/js/investment/layout.js';
import {createInvestmentHoldingsLiveRuntime}
    from '../../../app/web/static/assets/js/investment/runtime/holdings-live.js';

const resizer = readFileSync(new URL('../../../app/web/static/assets/js/resizer.js', import.meta.url), 'utf8');
const live = createInvestmentHoldingsLiveRuntime({
    formatSignedHoldingsMoney: String, parseInvestmentOptionalNumber: Number,
    renderWorkspaceMetricValueContent: String, INVESTMENT_DAILY_PNL_DISPLAY_EPSILON: 0.005,
});
const box = (top, height) => ({top, height, bottom: top + height});
const send = (node, type, data = {}) => node.dispatchEvent(Object.assign(new Event(type), data));

class Surface extends EventTarget {
    dataset = {};
    fields = new Map();
    style = {
        setProperty: (k, v) => this.fields.set(k, v),
        removeProperty: k => this.fields.delete(k),
        getPropertyValue: k => this.fields.get(k) ?? '',
    };
    classList = {add() {}, remove() {}, toggle() {}};
    isConnected = true;
    children = [];
    clientTop = 0;
    scrollTop = 0;
    scrollLeft = 0;
    writes = 0;
    hasAttribute(k) { return this.fields.has(k); }
    getAttribute(k) { return this.fields.get(k); }
    setAttribute(k, v) { this.fields.set(k, v); }
    removeAttribute(k) { this.fields.delete(k); }
    querySelector() { return null; }
    getBoundingClientRect() { return box(0, 0); }
    getClientRects() { return [this.getBoundingClientRect()]; }
    getAnimations() { return []; }
    scrollTo({top}) {
        this.writes++;
        this.scrollTop = Math.min(Math.max(0, top), this.scrollHeight - this.clientHeight);
    }
    scrollBy({top}) { this.scrollTo({top: this.scrollTop + top}); }
}

function table({width = 390, screen = 1030, expanded = true} = {}) {
    const [window, document, outer, card, bar, scroll, header, shell, row, owner, detail, actions, badge, number] =
        Array.from({length: 14}, () => new Surface());
    const initial = expanded ? 493 : width === 390 ? 223 : 268;
    let client = expanded ? 752 : width === 390 ? 520 : 510;
    let head = expanded ? 448 : width === 390 ? 216 : 177;
    const fraction = width === 390 ? 0.171875 : 0.078125;
    let offset = 0;
    let origin = width === 390 ? 160 : 170;
    let notify;
    let serial = 0;
    const frames = new Map();
    window.requestAnimationFrame = fn => { frames.set(++serial, fn); return serial; };
    window.cancelAnimationFrame = id => frames.delete(id);
    window.getComputedStyle = node => node.style;
    window.WORTHWARD_RESPONSIVE = {media: () => ({matches: true})};
    window.MutationObserver = class {
        constructor(fn) { notify = fn; }
        observe() {}
        disconnect() {}
    };
    runInNewContext(resizer, {window, document, HTMLElement: Surface});
    const flush = () => {
        for (let count = 0; count < 6 && frames.size; count++) {
            for (const [id, fn] of [...frames]) if (frames.delete(id)) fn();
        }
        assert.equal(frames.size, 0, 'layout must drain');
    };
    const outerBox = () => box(90, screen - 100);
    const start = () => origin - outer.scrollTop;
    const layout = () => {
        window.innerHeight = screen;
        outer.clientHeight = screen - 100;
        outer.scrollHeight = Math.max(outer.clientHeight, 1065);
        scroll.clientHeight = scroll.offsetHeight = client;
        scroll.scrollHeight = client + 499;
        header.offsetHeight = head;
    };
    layout();
    document.fonts = new Surface();
    owner.closest = q => q.includes('data-investment-holdings-ticker') ? owner : null;
    outer.getBoundingClientRect = outerBox;
    outer.querySelector = q => q.includes('table-scroll') ? scroll : null;
    card.getBoundingClientRect = () => ({...box(start() - 21, client + 42), width});
    card.querySelector = q => q.includes('table-shell') ? shell : q.startsWith('#investment_holdings_panel') ? scroll : null;
    card.style.setProperty('margin-top', '8px');
    bar.getBoundingClientRect = () => box(card.getBoundingClientRect().bottom, 10);
    scroll.ownerDocument = {defaultView: window};
    scroll.closest = () => outer;
    scroll.parentElement = shell;
    scroll.querySelector = q => q.includes('content') ? detail : row;
    scroll.getBoundingClientRect = shell.getBoundingClientRect = () => box(start(), client);
    shell.querySelector = q => q.includes('table-header') ? header : q.includes('detail') ? detail : null;
    shell.querySelectorAll = () => [owner];
    header.getBoundingClientRect = () => box(start() + fraction, head);
    owner.matches = () => true;
    row.previousElementSibling = owner;
    row.closest = () => scroll;
    owner.getBoundingClientRect = () => box(start() + head + initial + 1 + offset - scroll.scrollTop, 45);
    actions.offsetHeight = 32;
    detail.parentElement = new Surface();
    detail.closest = q => q.startsWith('tr') ? row : q.includes('shell') ? shell : scroll;
    detail.querySelector = q => q.includes('actions') ? actions : {};
    detail.getBoundingClientRect = () => box(owner.getBoundingClientRect().bottom, client - head - 40);
    detail.style.setProperty('padding-top', '4px');
    detail.style.setProperty('padding-bottom', '8px');
    detail.style.setProperty('--investment-holding-chart-min-height', '220px');
    detail.style.setProperty('--investment-holding-chart-context-height', '40px');
    trackInvestmentHoldingPosition(scroll, row);
    const unbind = bindInvestmentSectionResizer({
        workspaceHeader: outer, reportCard: card, historySurface: new Surface(), sectionResizer: bar,
        windowRef: window, documentRef: document, HTMLElementClass: Surface, getAdditionalHistoryMinimumHeight: () => 212,
    });
    flush();
    const trace = [];
    const sample = phase => {
        const ownerBox = owner.getBoundingClientRect();
        const end = detail.getBoundingClientRect().bottom - 8;
        const s = {
            phase, screen, width, client, extent: scroll.scrollHeight, head, offset, origin,
            top: scroll.scrollTop, outer: outer.scrollTop, gap: ownerBox.top - header.getBoundingClientRect().bottom,
            ownerBelow: outerBox().bottom - ownerBox.bottom, innerGap: start() + client - end,
            outerGap: outerBox().bottom - end, writes: scroll.writes + outer.writes,
        };
        trace.push(s);
        return s;
    };
    const startState = sample('initial');
    assert.equal(startState.top, initial);
    const y = bar.getBoundingClientRect().top + 5;
    return {
        initial, scroll, outer, sample,
        end() {
            if (process.env.HOLDINGS_MODEL_TRACE) console.log('V9TABLE ' + JSON.stringify(trace));
            unbind();
            send(document.fonts, 'loadingdone');
            assert.equal(frames.size, 0, 'a detached binding must not schedule layout');
        },
        input(type) {
            if (type === 'hidden') {
                document.visibilityState = 'hidden';
                send(document, 'visibilitychange');
            } else {
                const target = ['pointerdown', 'lostpointercapture'].includes(type) ? bar : window;
                send(target, type, {clientY: y, button: 0, pointerId: 1});
            }
            flush();
            return sample(type);
        },
        resize(h = screen, inside = client) {
            screen = h;
            client = inside;
            layout();
            send(window, 'resize');
            flush();
            return sample('resize');
        },
        wheel(where, delta) {
            const node = where === 'outer' ? outer : scroll;
            node.scrollBy({top: delta});
            send(node, 'scroll');
            return sample(where + ' ' + delta);
        },
        move(amount, source) {
            if (source === 'origin') origin += amount;
            else offset += amount;
            if (source === 'badge') {
                number.closest = () => badge;
                badge.hidden = amount > 0;
                const previous = globalThis.HTMLElement;
                try {
                    globalThis.HTMLElement = Surface;
                    live.updateInvestmentHoldingsDailyPnlBadge(number, amount > 0 ? 1 : 0, {hideZeroValue: true});
                } finally {
                    if (previous === undefined) delete globalThis.HTMLElement;
                    else globalThis.HTMLElement = previous;
                }
                assert.equal(badge.hidden, amount < 0);
                notify([{target: badge, type: 'attributes', attributeName: 'hidden'}]);
            } else if (source === 'content') {
                notify([{target: owner, type: 'childList', addedNodes: [new Surface()], removedNodes: []}]);
            } else if (source === 'loadingdone') send(document.fonts, source);
            else if (source === 'text') {
                notify([{target: owner, type: 'childList', addedNodes: [{nodeType: 3}], removedNodes: []}]);
            } else send(window, 'resize');
            flush();
            return sample(source);
        },
    };
}

for (const height of [568, 600, 667, 844, 915]) {
    for (const input of ['passive', 'pointerup', 'pointercancel', 'lostpointercapture', 'blur', 'hidden']) {
        for (const change of [0, 1]) {
            test(`outer-only resize to ${height}, ${input}, inner delta ${change}`, t => {
                const f = table();
                t.after(f.end);
                if (input !== 'passive') f.input('pointerdown');
                const held = f.resize(height, 752 + change);
                assert.equal(held.outerGap, 2);
                assert.equal(held.top, 493);
                const end = input === 'passive' ? held : f.input(input);
                const idle = f.resize();
                assert.equal(end.outer, held.outer);
                assert.equal(idle.outer, held.outer);
                assert.equal(idle.writes, end.writes);
                assert.ok(idle.ownerBelow >= 0 && idle.outerGap >= 0 && idle.innerGap >= 0);
            });
        }
    }
}

for (const intent of ['outer', 'inner', 'round trip', 'none']) {
    test(`successive outer resizes respect ${intent} intent on cancellation`, t => {
        const f = table();
        t.after(f.end);
        f.input('pointerdown');
        for (const h of [915, 844, 667, 600, 568]) f.resize(h);
        if (intent === 'outer') f.wheel('outer', -48);
        if (intent === 'inner') f.wheel('inner', -1);
        if (intent === 'round trip') {
            f.wheel('outer', -1);
            f.wheel('outer', 1);
        }
        f.input('pointercancel');
        const end = f.resize();
        assert.equal(end.top, intent === 'inner' ? 492 : 493);
        assert.equal(end.outer, intent === 'outer' ? 306 : 354);
    });
}

for (const width of [390, 767]) {
    for (const delta of [-24, -11, -6, -3, -2, 2, 3, 6, 11, 24]) {
        for (const intent of ['auto', 'one', 'manual', 'return']) {
            test(`constant extent at ${width}, offset ${delta}, ${intent}`, t => {
                const f = table({width, screen: 1230, expanded: false});
                t.after(f.end);
                if (intent !== 'auto') f.wheel('inner', intent === 'manual' ? -36 : -1);
                if (intent === 'return') f.wheel('inner', 1);
                const start = f.sample('before mutation');
                const source = Math.abs(delta) === 11 ? 'badge' : Math.abs(delta) === 3 ? 'content' : 'font reflow';
                const shifted = f.move(delta, source);
                f.resize();
                f.input('pointerdown');
                const end = f.input('pointerup');
                const idle = f.resize();
                assert.equal(start.extent, end.extent);
                assert.equal(start.client, end.client);
                const expected = intent === 'auto' ? f.initial + delta : start.top;
                assert.equal(shifted.top, expected);
                assert.equal(end.top, expected);
                assert.equal(idle.writes, shifted.writes);
                if (intent === 'auto') assert.ok(idle.gap >= 0 && idle.gap < 1 && idle.innerGap >= 0);
            });
        }
    }
}

for (const intent of ['auto', 'outer', 'inner', 'return']) {
    test(`table origin moves 18px with ${intent} intent`, t => {
        const f = table({screen: 568});
        t.after(f.end);
        if (intent === 'outer') f.wheel('outer', -1);
        if (intent === 'inner') f.wheel('inner', -1);
        if (intent === 'return') {
            f.wheel('inner', -1);
            f.wheel('inner', 1);
        }
        const start = f.sample('prior');
        f.move(18, 'origin');
        const end = f.resize();
        assert.equal(end.outer, start.outer + (intent === 'auto' ? 18 : 0));
        assert.equal(end.top, start.top);
        if (intent === 'auto') assert.equal(end.outerGap, 2);
    });
}

for (const source of ['loadingdone', 'text']) {
    for (const intent of ['auto', 'one', 'return']) {
        test(`same-size ${source} reflow without a window resize, ${intent}`, t => {
            const f = table({screen: 1230, expanded: false});
            t.after(f.end);
            if (intent !== 'auto') f.wheel('inner', -1);
            if (intent === 'return') f.wheel('inner', 1);
            const start = f.sample('prior');
            const moved = f.move(6, source);
            assert.equal(moved.top, start.top + (intent === 'auto' ? 6 : 0));
            assert.equal(f.move(0, source).writes, moved.writes);
        });
    }
}

for (const intent of ['auto', 'inner', 'outer']) {
    test(`a table shift during capture survives cancellation, ${intent}`, t => {
        const f = table({screen: 568});
        t.after(f.end);
        f.input('pointerdown');
        f.move(18, 'origin');
        if (intent !== 'auto') f.wheel(intent, -1);
        const state = f.input('pointercancel');
        assert.equal(state.outer, intent === 'outer' ? 371 : 372);
        assert.equal(state.top, intent === 'inner' ? 492 : 493);
        f.input('pointerdown');
        assert.equal(f.input('pointerup').outer, state.outer);
    });
}
