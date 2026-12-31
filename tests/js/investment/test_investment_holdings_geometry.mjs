/* Code version: v13.0.1. Synthetic scrollports, real disclosure and divider controllers. */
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

function table({width = 390, screen = 1030, expanded = true, summaryHeight, liveTrack = false} = {}) {
    const [window, document, outer, card, bar, scroll, header, shell, row, owner, detail, actions, badge, number] =
        Array.from({length: 14}, () => new Surface());
    const initial = expanded ? 493 : width === 390 ? 223 : 268;
    let client = expanded ? 752 : width === 390 ? 520 : 510;
    let head = expanded ? 448 : width === 390 ? 216 : 177;
    const fraction = width === 390 ? 0.171875 : 0.078125;
    let offset = 0;
    let origin = width === 390 ? 160 : 170;
    const summary = summaryHeight === undefined ? null : new Surface();
    let onSummaryResize, onWorkspaceResize;
    if (summary) {
        // At the desktop floor the auto-sized title can move the entire table
        // while the report and both client heights stay fixed.
        if (width >= 768) {
            head = 134;
            client = 438;
        }
        summary.getBoundingClientRect = () => box(64 - outer.scrollTop, summaryHeight);
        window.ResizeObserver = class {
            constructor(fn) { this.notify = fn; }
            observe(node, options) {
                if (node === outer) onWorkspaceResize = () => this.notify([{target: outer}]);
                if (node === summary && options?.box === 'border-box') {
                    onSummaryResize = () => this.notify([{target: summary}]);
                }
            }
            disconnect() { onSummaryResize = onWorkspaceResize = undefined; }
        };
    }
    let notify, cardOptions;
    let serial = 0;
    const frames = new Map();
    window.requestAnimationFrame = fn => { frames.set(++serial, fn); return serial; };
    window.cancelAnimationFrame = id => frames.delete(id);
    window.getComputedStyle = node => node.style;
    window.WORTHWARD_RESPONSIVE = {media: () => ({matches: width < 768})};
    window.MutationObserver = class {
        constructor(fn) { notify = fn; }
        observe(node, options) { if (node === card) cardOptions = options; }
        disconnect() {}
    };
    runInNewContext(resizer, {window, document, HTMLElement: Surface});
    const flush = () => {
        for (let count = 0; count < 6 && frames.size; count++) {
            for (const [id, fn] of [...frames]) if (frames.delete(id)) fn();
        }
        assert.equal(frames.size, 0, 'layout must drain');
    };
    const outerBox = () => summary ? box(64, screen - 64) : box(90, screen - 100);
    const start = () => origin - outer.scrollTop;
    const layout = () => {
        window.innerHeight = screen;
        outer.clientHeight = outerBox().height;
        if (liveTrack) {
            const px = key => parseFloat(outer.style.getPropertyValue('--investment-' + key)) || 0;
            const available = outer.clientHeight - summaryHeight - 10;
            const requested = px('overview-track') || available / 2;
            client = Math.max(px('overview-min-height'), Math.min(requested, available - 212)) - 42;
        }
        if (summary) origin = outerBox().top + summaryHeight + 21;
        const extent = summary ? summaryHeight + client + 42 + 10 + 212 : 1065;
        outer.scrollHeight = Math.max(outer.clientHeight, Math.round(extent));
        scroll.clientHeight = scroll.offsetHeight = client;
        scroll.scrollHeight = client + 499;
        header.offsetHeight = head;
        return extent;
    };
    if (liveTrack) {
        // Model the grid following the real binding's CSS writes during capture.
        outer.style.setProperty('--investment-default-overview-share', '0.5');
        const set = outer.style.setProperty;
        outer.style.setProperty = (key, value) => {
            set(key, value);
            if (key === '--investment-overview-track' || key === '--investment-overview-min-height') layout();
        };
    }
    layout();
    document.fonts = new Surface();
    owner.closest = q => q.includes('data-investment-holdings-ticker') ? owner : null;
    outer.getBoundingClientRect = outerBox;
    outer.querySelector = q => q.includes('table-scroll') ? scroll : q.includes('summary-card') ? summary : null;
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
        initial, scroll, outer, sample, flush,
        end() {
            if (process.env.HOLDINGS_MODEL_TRACE) console.log('V9TABLE ' + JSON.stringify(trace));
            unbind();
            assert.equal(onSummaryResize, undefined);
            send(document.fonts, 'loadingdone');
            assert.equal(frames.size, 0, 'a detached binding must not schedule layout');
        },
        input(type, clientY = y, drain = true) {
            if (type === 'hidden') {
                document.visibilityState = 'hidden';
                send(document, 'visibilitychange');
            } else {
                const target = ['pointerdown', 'lostpointercapture'].includes(type) ? bar : window;
                send(target, type, {clientY, button: 0, pointerId: 1});
            }
            if (drain) flush();
            return sample(type);
        },
        // A layout change can constrain the physical offset before either
        // scroll or resize is delivered. The exposed extent rounds separately.
        clampBeforeDelivery(h, {rounded = false, queueObserver = false} = {}) {
            screen = h;
            const extent = layout();
            const limit = Math.max(0, (rounded ? outer.scrollHeight : extent) - outer.clientHeight);
            outer.scrollTop = Math.min(outer.scrollTop, limit);
            if (queueObserver) onWorkspaceResize();
            return sample('clamp');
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
        growTitle(amount, source) {
            summaryHeight += amount;
            layout();
            if (source === 'font') send(document.fonts, 'loadingdone');
            else if (source === 'padding') onSummaryResize?.();
            else send(window, 'resize');
            flush();
            return sample(source);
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
            } else if (source === 'characterData') {
                if (cardOptions?.characterData) notify([{target: {parentElement: owner}, type: source}]);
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

for (const manual of [false, true]) {
    test(`a stacked header returns only its extra travel, manual input ${manual}`, t => {
        const f = table({screen: 568});
        t.after(f.end);
        const initial = f.sample('stable header');
        f.move(79, 'origin');
        const provisional = f.resize();
        assert.equal(provisional.outer, initial.outer + 79);
        if (manual) f.wheel('outer', -1);
        f.move(-79, 'origin');
        const settled = f.resize();
        assert.equal(settled.outer, manual ? provisional.outer - 1 : initial.outer);
        assert.equal(settled.top, initial.top);
        assert.equal(f.resize().writes, settled.writes);
    });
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

for (const width of [767, 768, 836]) {
    for (const source of ['badge', 'text', 'characterData', 'loadingdone', 'resize']) {
        for (const intent of ['auto', 'one', 'return']) {
            test(`constant extent at ${width} after ${source} with ${intent} scroll`, t => {
                const f = table({width, screen: 1230, expanded: false});
                t.after(f.end);
                if (intent !== 'auto') f.wheel('inner', -1);
                if (intent === 'return') f.wheel('inner', 1);
                const start = f.sample('before');
                const shifted = f.move(11, source);
                assert.equal(shifted.extent, start.extent);
                assert.equal(shifted.client, start.client);
                assert.equal(shifted.top, start.top + (intent === 'auto' ? 11 : 0));
                if (intent === 'auto') assert.equal(shifted.innerGap, 2);
                assert.equal(f.resize().writes, shifted.writes);
            });
        }
    }
}

for (const width of [767, 768, 836, 1152]) {
    for (const source of ['font', 'padding', 'resize']) {
        test(`a taller title moves the followed table at ${width} after ${source}`, t => {
            const f = table({width, screen: 536, summaryHeight: 62});
            t.after(f.end);
            const base = width < 768 ? 363 : 49;
            const before = f.sample('before');
            assert.equal(before.outer, base);
            assert.equal(before.outerGap, 2);
            const moved = f.growTitle(11, source);
            assert.equal(moved.client, before.client);
            assert.equal(moved.top, 493);
            assert.equal(moved.outer, base + 11);
            assert.equal(moved.outerGap, 2);
            assert.equal(moved.innerGap, 2);
            assert.equal(f.growTitle(0, source).writes, moved.writes);
            for (let i = 0; i < 3; i++) assert.equal(f.resize().writes, moved.writes);
        });
    }
}

for (const intent of ['inner', 'outer', 'outer round trip']) {
    test(`a title change leaves ${intent} intent intact on a short desktop`, t => {
        const f = table({width: 836, screen: 536, summaryHeight: 62});
        t.after(f.end);
        f.wheel(intent === 'inner' ? 'inner' : 'outer', -1);
        if (intent === 'outer round trip') f.wheel('outer', 1);
        const before = f.sample('manual');
        f.growTitle(11, 'padding');
        f.growTitle(5, 'font');
        const end = f.resize();
        assert.equal(end.writes, before.writes);
        assert.equal(end.top, before.top);
        assert.equal(end.outer, before.outer);
    });
}

test('a taller title requires no scrolling when the desktop has room', t => {
    const f = table({width: 836, screen: 850, summaryHeight: 62});
    t.after(f.end);
    const before = f.sample('before');
    const end = f.growTitle(11, 'font');
    assert.equal(end.outer, 0);
    assert.equal(end.top, before.top);
    assert.equal(end.writes, before.writes);
    assert.ok(end.outerGap > 0);
});

function dragTable(t, width = 836) {
    const f = table({width, screen: 1258, summaryHeight: 62, liveTrack: true});
    t.after(f.end);
    const start = f.input('pointerdown', 692);
    assert.deepEqual([start.client, start.top, start.outer], [519, 493, 0]);
    return f;
}

function checkFollowedChart(state, outer = 49) {
    assert.deepEqual([state.client, state.top, state.outer], [438, 493, outer], state.phase);
    assert.deepEqual([state.innerGap, state.outerGap], [2, 2], state.phase);
    assert.ok(state.gap >= 0 && state.ownerBelow >= 0, state.phase);
}

for (const width of [768, 836, 1152]) {
    for (const path of ['direct', 'one pixel', 'pending frame', 'last move', 'font', 'padding']) {
        test(`follow both scrollports when a desktop shrinks during a drag at ${width}, ${path}`, t => {
            const f = dragTable(t, width);
            const moved = f.input('pointermove', path === 'one pixel' ? 691 : 611, path !== 'pending frame');
            assert.equal(moved.top, 499);
            const short = f.resize(536);
            checkFollowedChart(short);
            const title = path === 'font' || path === 'padding';
            const outer = title ? 60 : 49;
            if (title) checkFollowedChart(f.growTitle(11, path), outer);
            if (path === 'last move') checkFollowedChart(f.input('pointermove', 528), outer);
            const end = f.input('pointerup', 528);
            checkFollowedChart(end, outer);
            checkFollowedChart(f.growTitle(0, 'font'), outer);
            assert.equal(f.resize().writes, end.writes);
        });
    }
}

for (const path of ['press only', 'earlier release', 'cancel']) {
    test(`desktop reachability at the chart floor, ${path}`, t => {
        const f = dragTable(t);
        if (path !== 'press only') f.input('pointermove', 611);
        if (path === 'earlier release') f.input('pointerup', 611);
        f.resize(536);
        if (path !== 'earlier release') f.input(path === 'cancel' ? 'pointercancel' : 'pointerup', 528);
        checkFollowedChart(f.resize());
    });
}

for (const where of ['inner', 'outer']) {
    for (const roundTrip of [false, true]) {
        test(`a manual ${where} scroll during a drag supersedes automatic following, round trip ${roundTrip}`, t => {
            const f = dragTable(t);
            f.input('pointermove', 611);
            if (where === 'outer') f.resize(536);
            const delta = where === 'outer' ? 1 : -1;
            f.wheel(where, delta);
            if (roundTrip) f.wheel(where, -delta);
            const saved = f.sample('manual');
            f.resize(536);
            f.growTitle(11, 'padding');
            f.input('pointerup', 528);
            const idle = f.resize();
            assert.deepEqual([idle.top, idle.outer, idle.writes], [saved.top, saved.outer, saved.writes]);
        });
    }
}

function shortDesktop(t, summaryHeight, held = false) {
    const f = table({width: 836, screen: held ? 1258 : 536, summaryHeight, liveTrack: true});
    t.after(f.end);
    if (held) {
        f.input('pointerdown', 692);
        f.input('pointermove', 610);
        f.resize(536);
    }
    const start = f.sample('short desktop');
    assert.deepEqual([start.client, start.top, start.outer], [438, 493, 49]);
    return f;
}

function checkAfterClamp(f, held, lateScroll = false) {
    const short = f.resize(515);
    if (lateScroll) send(f.outer, 'scroll');
    if (held) f.input('pointerup', 500);
    const idle = f.growTitle(0, 'font');
    for (const state of [short, idle, f.resize()]) {
        assert.equal(state.top, 493, state.phase);
        assert.equal(state.innerGap, 2, state.phase);
        assert.ok(state.outerGap >= 2 && state.outerGap < 3, state.phase + ' gap ' + state.outerGap);
    }
}

for (const held of [false, true]) {
    for (const [height, delivery, expected, limit] of [
        [778, 'scroll', 49, 50], [779, 'scroll', 48.5, 49], [779, 'resize', 48.5, 49],
        [779, 'rounded', 49, 49], [780, 'scroll', 47.5, 48],
    ]) {
        test(`outer clamp at fractional title, height ${height}, ${delivery}, held ${held}`, t => {
            const f = shortDesktop(t, 61.5, held);
            const clamped = f.clampBeforeDelivery(height, {rounded: delivery === 'rounded'});
            assert.equal(f.outer.scrollHeight - f.outer.clientHeight, limit);
            assert.equal(clamped.outer, expected);
            if (delivery === 'scroll' && expected !== 49) send(f.outer, 'scroll');
            f.resize();
            checkAfterClamp(f, held);
        });
    }

    for (const settle of [false, true]) {
        test(`a second half-pixel move after a rounded clamp, settled ${settle}, held ${held}`, t => {
            const f = shortDesktop(t, 61.5, held);
            assert.equal(f.clampBeforeDelivery(780, {rounded: true}).outer, 48);
            send(f.outer, 'scroll');
            if (settle) f.resize();
            assert.equal(f.clampBeforeDelivery(780).outer, 47.5);
            send(f.outer, 'scroll');
            if (settle) {
                // Once the intermediate layout settled, the same delta is independent.
                assert.equal(f.resize(515).outer, 47.5);
                if (held) f.input('pointerup', 500);
                assert.equal(f.resize().outer, 47.5);
            } else {
                f.resize();
                checkAfterClamp(f, held);
            }
        });
    }

    for (const delivery of ['scroll first', 'resize first', 'observer pending', 'late scroll', 'silent']) {
        test(`outer clamp between two desktop sizes, ${delivery}, held ${held}`, t => {
            const f = shortDesktop(t, 62, held);
            const clamped = f.clampBeforeDelivery(780, {queueObserver: delivery === 'observer pending'});
            assert.equal(clamped.outer, 48);
            assert.equal(f.outer.scrollHeight - f.outer.clientHeight, 48);
            if (delivery === 'scroll first') send(f.outer, 'scroll');
            if (delivery === 'resize first') f.resize();
            checkAfterClamp(f, held, delivery === 'late scroll');
            assert.equal(f.outer.scrollTop, 70);
        });
    }
}

for (const [type, data, delta = -1, queued = false] of [
    ['wheel', {deltaY: -1}], ['touchmove', {}], ['keydown', {key: 'ArrowUp'}],
    ['pointerdown', {button: 0}], ['wheel', {deltaY: -30}, -30],
    ['wheel', {deltaY: -1}, -1, true], ['wheel', {deltaY: -30}, -30, true],
]) {
    test(`a manual ${delta}px outer move after ${type} survives delayed scroll, queued resize ${queued}`, t => {
        const f = shortDesktop(t, 62);
        send(f.outer, type, data);
        f.outer.scrollBy({top: delta});
        const before = f.sample('before resize');
        if (queued) {
            f.clampBeforeDelivery(515, {queueObserver: true});
            f.flush();
        } else f.resize(515);
        send(f.outer, 'scroll');
        const after = f.growTitle(0, 'font');
        assert.deepEqual([after.outer, after.writes], [49 + delta, before.writes]);
    });
}

for (const delta of [-1, -0.5]) {
    test(`a ${delta}px scroll from a stable outer limit still takes precedence`, t => {
        const f = shortDesktop(t, 62);
        f.resize(779);
        assert.equal(f.outer.scrollHeight - f.outer.clientHeight, 49);
        const manual = f.wheel('outer', delta);
        const after = f.resize(515);
        assert.deepEqual([after.outer, after.writes], [49 + delta, manual.writes]);
    });
}

for (const prior of ['horizontal wheel', 'horizontal key', 'earlier wheel without motion']) {
    test(`a passive outer clamp still recovers after ${prior}`, t => {
        const f = shortDesktop(t, 62);
        if (prior === 'horizontal wheel') send(f.outer, 'wheel', {deltaX: 12, deltaY: 0});
        else if (prior === 'horizontal key') send(f.outer, 'keydown', {key: 'ArrowLeft'});
        else {
            send(f.outer, 'wheel', {deltaY: -1});
            f.flush();
        }
        assert.equal(f.clampBeforeDelivery(780).outer, 48);
        checkAfterClamp(f, false, true);
    });
}
