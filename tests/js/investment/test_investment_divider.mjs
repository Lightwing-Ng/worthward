/* Holdings adapter and shared resizer event tests. Code version: v1.9.2 */

import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {
    bindInvestmentSectionResizer,
    revealInvestmentHoldingRow,
    settleInvestmentHoldingRow,
    trackInvestmentHoldingPosition,
} from '../../../app/web/static/assets/js/investment/layout.js';

const resizer = readFileSync(new URL('../../../app/web/static/assets/js/resizer.js', import.meta.url), 'utf8');

// Keep the real pointer lifecycle, range calculations, scroll tracking and ratio logic.
// The synthetic DOM models a fixed chart floor and an independently sized history surface.
function split({space = 1122, holdings = true, expanded = holdings, setup} = {}) {
    class Element extends EventTarget {
        children = [];
        attributes = new Map();
        classList = {add() {}, remove() {}};
        style = {
            getPropertyValue: (key) => this.attributes.get(key) ?? '',
            setProperty: (key, value) => this.attributes.set(key, value),
            removeProperty: (key) => this.attributes.delete(key),
        };
        getBoundingClientRect() { return {top: 0, height: 0}; }
        getClientRects() { return [{}]; }
        querySelector() { return null; }
        hasAttribute(key) { return this.attributes.has(key); }
        getAttribute(key) { return this.attributes.get(key); }
        setAttribute(key, value) { this.attributes.set(key, value); }
        removeAttribute(key) { this.attributes.delete(key); }
    }
    const document = new EventTarget();
    const window = new EventTarget();
    const frames = new Map();
    let id = 0;
    window.requestAnimationFrame = (callback) => {
        frames.set(++id, callback);
        return id;
    };
    window.cancelAnimationFrame = (key) => frames.delete(key);
    window.getComputedStyle = (element) => element.style;
    runInNewContext(resizer, {window, document, HTMLElement: Element});
    const frame = () => {
        for (const [key, callback] of [...frames]) {
            if (frames.delete(key)) callback();
        }
    };
    const header = new Element();
    const card = new Element();
    const handle = new Element();
    header.clientHeight = space + 10;
    header.style.setProperty('--investment-default-overview-share', '0.5');
    const height = () => parseFloat(header.style.getPropertyValue('--investment-overview-track')) || 0;
    card.getBoundingClientRect = () => ({top: 0, height: height(), width: 800});
    handle.getBoundingClientRect = () => ({top: height(), height: 10});
    const scroll = new Element();
    scroll.clientTop = 0;
    scroll.scrollTop = 493;
    Object.defineProperty(scroll, 'clientHeight', {get: height, configurable: true});
    Object.defineProperty(scroll, 'scrollHeight', {get: () => height() + 499, configurable: true});
    scroll.scrollTo = ({top}) => { scroll.scrollTop = top; };
    scroll.scrollBy = ({top}) => { scroll.scrollTop += top; };
    const row = new Element();
    row.isConnected = true;
    row.previousElementSibling = {getBoundingClientRect: () => ({top: 493 - scroll.scrollTop})};
    row.closest = () => scroll;
    const detail = new Element();
    detail.style.setProperty('--investment-holding-chart-min-height', '480px');
    detail.parentElement = {getAnimations: () => []};
    detail.getBoundingClientRect = () => ({
        top: 538 - scroll.scrollTop, bottom: 499 + height() - scroll.scrollTop, height: height() - 39,
    });
    detail.closest = (selector) => selector.startsWith('tr') ? row : scroll;
    detail.querySelector = (selector) => selector.includes('.investment-chart-stack') ? {} : null;
    scroll.querySelector = (selector) => {
        if (!expanded) return null;
        return selector.endsWith('content') ? detail : row;
    };
    card.querySelector = (selector) => {
        if (!holdings || !selector.startsWith('#investment_holdings_panel')) return null;
        return selector.includes('table-shell') ? null : scroll;
    };
    const history = new Element();
    setup?.({window, document, header, card, history, scroll, row, detail, Element});
    if (expanded) trackInvestmentHoldingPosition(scroll, row);
    const cleanup = bindInvestmentSectionResizer({
        workspaceHeader: header, reportCard: card, sectionResizer: handle, historySurface: history,
        windowRef: window, documentRef: document, HTMLElementClass: Element,
        getAdditionalHistoryMinimumHeight: () => 212,
    });
    frame();
    const send = (target, type, fields = {}) => target.dispatchEvent(Object.assign(new Event(type), fields));
    return {
        height, frame, handle, scroll, card, window, document, header, frames, send, cleanup,
        expand() {
            expanded = true;
            trackInvestmentHoldingPosition(scroll, row);
            send(window, 'resize');
            frame();
        },
        close() {
            expanded = false;
            send(header, 'investment:holding-detail-closed');
        },
        resize(available) {
            header.clientHeight = available + 10;
            send(window, 'resize');
            frame();
        },
        userScroll(top) {
            scroll.scrollTop = top;
            send(scroll, 'scroll');
        },
        key(key, shiftKey = false) { send(handle, 'keydown', {key, shiftKey}); },
        pointer(type, clientY) {
            const target = ['pointerdown', 'lostpointercapture'].includes(type) ? handle : window;
            send(target, type, {clientY, pointerId: 1, button: 0});
        },
        hide() {
            document.visibilityState = 'hidden';
            send(document, 'visibilitychange');
        },
    };
}

for (const blocked of [1, 24]) {
    for (const delta of [0, 1]) {
        test(`range expansion drops ${blocked}px of blocked travel before a new ${delta}px step`, () => {
            const s = split({space: 692});
            s.userScroll(373);
            s.pointer('pointerdown', 485);
            s.pointer('pointermove', 485 + blocked);
            s.resize(892);
            assert.equal(s.height(), 480);
            assert.equal(s.handle.getAttribute('aria-valuemax'), '680');
            s.pointer('pointermove', 485 + blocked + delta);
            s.pointer('pointerup', 485 + blocked + delta);
            s.frame();
            assert.equal(s.height(), 480 + delta);
            assert.equal(s.scroll.scrollTop, delta ? 499 : 373);
        });
    }
}

test('a release-only vertical step is not lost when it matches an earlier blocked raw height', () => {
    const s = split({space: 692});
    s.pointer('pointerdown', 485);
    s.pointer('pointermove', 486);
    s.resize(892);
    s.pointer('pointerup', 487);
    assert.equal(s.height(), 481);
});

test('fixed boundaries retain overtravel, then accept a reversed step and the release coordinate', () => {
    const s = split();
    s.pointer('pointerdown', 566);
    for (const [y, expected] of [[410, 480], [462, 480], [486, 481], [960, 910], [915, 910], [914, 909]]) {
        s.pointer('pointermove', y);
        assert.equal(s.height(), expected);
    }
    s.pointer('pointerup', 912);
    assert.equal(s.height(), 907);
});

test('scroll round trip after pressing wins across range changes and ends with the gesture', () => {
    const s = split({space: 692});
    s.userScroll(373);
    s.pointer('pointerdown', 485);
    s.pointer('pointermove', 509);
    s.userScroll(372);
    s.userScroll(373);
    s.resize(892);
    s.pointer('pointermove', 510);
    s.pointer('pointerup', 510);
    assert.equal(s.scroll.scrollTop, 373);
    assert.equal(s.height(), 481);
    s.pointer('pointerdown', 486);
    s.pointer('pointermove', 487);
    s.pointer('pointerup', 487);
    assert.equal(s.height(), 482);
    assert.equal(s.scroll.scrollTop, 499);
});

for (const end of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur', 'visibilitychange']) {
    for (const delta of [0, 33]) {
        test(`${end} after a ${delta}px drag and resize uses the current workspace`, () => {
            const s = split();
            s.pointer('pointerdown', 566);
            if (delta) s.pointer('pointermove', 566 + delta);
            s.resize(1192);
            const expected = end === 'pointerup' ? ((561 + delta) / 1122) * 1192 : 596;
            if (end === 'visibilitychange') s.hide();
            else s.pointer(end, 566 + delta);
            s.frame();
            assert.equal(s.height(), expected);
            assert.equal(Number(s.handle.getAttribute('aria-valuenow')), Math.round(expected));
            s.pointer('pointerdown', expected + 5);
            s.pointer('pointerup', expected + 6);
            assert.equal(s.height(), expected + 1);
        });
    }
}

test('cancellation restores the latent ratio even when the starting height was clamped', () => {
    const s = split({space: 692});
    s.pointer('pointerdown', 485);
    s.resize(892);
    s.pointer('pointermove', 510);
    assert.equal(s.height(), 505);
    s.pointer('pointercancel');
    assert.equal(s.height(), 480);
    s.resize(1192);
    assert.equal(s.height(), 596);
});

for (const offset of [-4, 4]) {
    test(`unexpanded Holdings retains a ${offset}px grab offset and accepts keyboard commands`, () => {
        const s = split({expanded: false});
        s.pointer('pointerdown', 566 + offset);
        assert.equal(s.height(), 561);
        s.resize(1192);
        s.pointer('pointermove', 566 + offset);
        assert.equal(s.height(), 596);
        s.pointer('pointerup', 567 + offset);
        assert.equal(s.height(), 597);
        s.key('ArrowUp');
        assert.equal(s.height(), 581);
        s.key('ArrowDown', true);
        assert.equal(s.height(), 629);
        s.key('Home');
        assert.equal(s.height(), 132);
        s.key('End');
        assert.equal(s.height(), 980);
    });
}

test('unexpanded Holdings cancels to its original proportion after growth', () => {
    const s = split({expanded: false});
    s.pointer('pointerdown', 566);
    s.pointer('pointermove', 600);
    s.resize(1192);
    s.pointer('pointercancel');
    s.frame();
    assert.equal(s.height(), 596);
    assert.equal(s.handle.getAttribute('aria-valuenow'), '596');
});

test('a non-Holdings consumer retains its center-based coordinate and pixel cancellation contract', () => {
    const s = split({holdings: false});
    s.pointer('pointerdown', 570);
    assert.equal(s.height(), 565);
    s.resize(1192);
    s.pointer('pointercancel');
    s.frame();
    assert.equal(s.height(), 561);
});

test('a non-Holdings release with the same raw height does not reapply a blocked step', () => {
    let top = 0;
    const s = split({
        holdings: false,
        setup: ({card}) => {
            const measure = card.getBoundingClientRect;
            card.getBoundingClientRect = () => ({...measure(), top});
        },
    });
    s.pointer('pointerdown', 566);
    s.pointer('pointermove', 930);
    assert.equal(s.height(), 910);
    s.resize(1192);
    const resized = s.height();
    top = 4;
    s.pointer('pointerup', 934);
    assert.equal(s.height(), resized);
});

test('an empty Holdings panel retains its grab offset, proportional cancellation and next drag', () => {
    const s = split({
        expanded: false,
        setup: ({card, Element}) => {
            const panel = new Element();
            card.querySelector = (selector) => selector === '#investment_holdings_panel:not([hidden])' ? panel : null;
        },
    });
    s.pointer('pointerdown', 562);
    assert.equal(s.height(), 561);
    s.resize(1192);
    s.pointer('pointermove', 562);
    assert.equal(s.height(), 596);
    s.pointer('pointermove', 563);
    assert.equal(s.height(), 597);
    s.pointer('lostpointercapture');
    assert.equal(s.height(), 596);
    s.pointer('pointerdown', 605);
    s.pointer('pointerup', 606);
    assert.equal(s.height(), 597);
});

for (const key of ['Home', 'End']) {
    test(`an ineffective ${key} at a compressed Holdings limit preserves the prior ratio`, () => {
        const s = split({expanded: false, space: 320});
        const initial = s.height();
        s.key(key);
        assert.equal(s.height(), initial);
        s.resize(1192);
        assert.equal(s.height(), 596);
    });
}

test('stacked Holdings reserves the live header and fits a deep link until a vertical scroll', () => {
    let shell;
    let panel;
    let onStyleChange;
    let overview = true;
    const padding = () => parseFloat(shell.style.getPropertyValue('--scrollable-data-table-header-height'));
    const s = split({setup({window, header, card, scroll, row, detail, Element}) {
        window.WORTHWARD_RESPONSIVE = {media: () => ({matches: true})};
        panel = header;
        window.MutationObserver = class {
            constructor(notify) { this.notify = notify; }
            observe(target, options) {
                if (target === shell && options.attributeFilter?.includes('style')) {
                    onStyleChange = () => this.notify([{type: 'attributes', target, attributeName: 'style'}]);
                }
            }
        };
        const tableHeader = new Element();
        Object.defineProperty(tableHeader, 'offsetHeight', {get: () => overview ? 448 : 216});
        tableHeader.getBoundingClientRect = () => ({height: tableHeader.offsetHeight, bottom: tableHeader.offsetHeight});
        shell = new Element();
        shell.style.setProperty('--scrollable-data-table-header-height', '216px');
        shell.querySelector = () => tableHeader;
        scroll.parentElement = shell;
        scroll.scrollTop = 73;
        scroll.scrollLeft = 54;
        Object.defineProperty(scroll, 'clientHeight', {get: () => overview ? 753 : 521});
        card.getBoundingClientRect = () => ({height: scroll.clientHeight + 42});
        card.style.setProperty('margin-top', '8px');
        const select = card.querySelector;
        card.querySelector = selector => selector.includes('overview-row') ? overview : select(selector);
        const rowTop = () => padding() + 494 - scroll.scrollTop;
        row.previousElementSibling.getBoundingClientRect = () => ({top: rowTop(), height: 45});
        detail.style.setProperty('--investment-holding-chart-min-height', '220px');
        detail.style.setProperty('--investment-holding-chart-context-height', '40px');
        detail.style.setProperty('padding-top', '4px');
        detail.style.setProperty('padding-bottom', '8px');
        detail.getBoundingClientRect = () => ({height: 264, bottom: rowTop() + 45 + 264});
        detail.querySelector = selector => selector.includes('actions') ? {offsetHeight: 32} : {};
        detail.closest = selector => selector.includes('table-shell') ? shell : selector.startsWith('tr') ? row : scroll;
    }});
    assert.equal(s.scroll.scrollTop, 494);
    assert.equal(padding(), 448);
    assert.equal(s.scroll.scrollLeft, 54);
    assert.equal(panel.style.getPropertyValue('--investment-overview-min-height'), '802px');
    assert.equal(panel.style.getPropertyValue('--investment-history-min-height'), '212px');
    // The table finishes aligning its columns after the resize callback and before paint.
    overview = false;
    onStyleChange();
    assert.equal(padding(), 216);
    overview = true;
    onStyleChange();
    assert.equal(padding(), 448);
    assert.equal(s.scroll.scrollTop, 494);
    s.userScroll(493);
    overview = false;
    s.resize(1122);
    assert.equal(padding(), 216);
    assert.equal(s.scroll.scrollTop, 493);
    overview = true;
    s.resize(1122);
    assert.equal(padding(), 448);
    assert.equal(s.scroll.scrollTop, 493);
    assert.equal(s.scroll.scrollLeft, 54);
});

// v8.0.0. Model real fractional layout boxes separately from integral CSSOM client metrics.
function sampleSplit(s, phase) {
    const {handle, scroll} = s;
    const owner = scroll.querySelector('tr[data-investment-holding-detail]')?.previousElementSibling;
    const gap = owner && owner.getBoundingClientRect().top
        - (scroll.parentElement?.querySelector(':scope > [data-table-header]')?.getBoundingClientRect().bottom || 0);
    const sample = {
        phase, gap, top: scroll.scrollTop, left: scroll.scrollLeft, client: scroll.clientHeight,
        max: scroll.scrollHeight - scroll.clientHeight, actual: s.card.getBoundingClientRect().height,
        aria: ['min', 'now', 'max'].map(k => Number(handle.getAttribute('aria-value' + k))),
    };
    if (process.env.HOLDINGS_MODEL_TRACE) console.log('V8TRACE ' + JSON.stringify(sample));
    return sample;
}

function fractionalSplit() {
    return split({setup({scroll, card, detail}) {
        const box = card.getBoundingClientRect;
        card.getBoundingClientRect = () => ({...box(), height: Math.floor(box().height * 64) / 64});
        const inner = () => Math.max(0, card.getBoundingClientRect().height - 42);
        scroll.getBoundingClientRect = () => ({top: 0, height: inner(), bottom: inner()});
        const extent = () => Math.min(scroll.clientHeight + 499, 1157);
        Object.defineProperty(scroll, 'scrollHeight', {get: extent});
        scroll.scrollTo = ({top}) => { scroll.scrollTop = Math.min(top, extent() - scroll.clientHeight); };
        scroll.scrollBy = ({top}) => scroll.scrollTo({top: scroll.scrollTop + top});
        detail.getBoundingClientRect = () => ({
            top: 538 - scroll.scrollTop, bottom: extent() - scroll.scrollTop, height: extent() - 538,
        });
        for (const key of ['offsetHeight', 'clientHeight']) {
            Object.defineProperty(scroll, key, {get: () => Math.round(inner())});
        }
        detail.style.setProperty('--investment-holding-chart-min-height', '438px');
    }});
}

for (const direction of [-1, 1]) {
    for (const mode of ['integer', 'direct', 'continuous', 'small']) {
        test(`fixed ${direction < 0 ? 'lower' : 'upper'} stop consumes ${mode} overtravel`, () => {
            const s = fractionalSplit();
            if (mode !== 'integer') {
                s.pointer('pointerdown', 642);
                s.pointer('pointerup', 666);
                assert.equal(s.height(), 585);
            }
            s.resize(1192);
            const start = Math.floor(s.height() * 64) / 64;
            assert.equal(start, mode === 'integer' ? 596 : 621.484375);
            assert.equal(s.scroll.clientHeight, Math.round(start - 42));
            const down = Math.round(81 + start);
            const edge = direction < 0 ? 480 : 980;
            const stop = 81 + edge;
            const turn = stop + direction * (mode === 'small' ? 10 : 60);
            const move = y => {
                s.pointer('pointermove', y);
                s.frame();
                return sampleSplit(s, 'move ' + y);
            };
            s.pointer('pointerdown', down);
            sampleSplit(s, mode + ' press ' + down);
            if (mode === 'continuous' || mode === 'small') {
                for (let y = down + direction * 15; direction * (stop - y) > 8; y += direction * 15) move(y);
                move(stop - direction * 3);
            }
            const samples = [move(turn), move(turn - direction), move(turn - direction * (mode === 'small' ? 5 : 40))];
            assert.deepEqual(samples.map(x => x.actual), [edge, edge, edge]);
            for (const sample of samples) assert.deepEqual(sample.aria, [480, edge, 980]);
            s.pointer('pointerup', stop - direction * 2);
            s.frame();
            assert.equal(s.height(), start + (stop - direction * 2 - down));
        });
    }
}

test('an external header increase consumes blocked travel even at the opposite stop', () => {
    let change;
    const s = split({setup({detail}) {
        change = () => detail.style.setProperty('padding-top', '1px');
    }});
    s.pointer('pointerdown', 566);
    s.pointer('pointermove', 980);
    change();
    s.pointer('pointermove', 980);
    assert.equal(s.height(), 910);
    s.pointer('pointerup', 979);
    assert.equal(s.height(), 909);
    assert.equal(s.handle.getAttribute('aria-valuemin'), '481');
});

for (const end of ['pointercancel', 'lostpointercapture', 'blur', 'visibilitychange', 'pointerup']) {
    for (const intent of ['manual', 'follow', 'newer', 'roundtrip']) {
        test(`${end} restores or commits the ${intent} scroll owner after a real drag`, () => {
            const s = split();
            if (intent !== 'follow') s.userScroll(373);
            s.pointer('pointerdown', 642);
            s.resize(1192);
            sampleSplit(s, end + ' ' + intent);
            s.pointer('pointermove', 666);
            s.frame();
            assert.equal(s.height(), 620);
            assert.equal(sampleSplit(s, 'moved').top, 499);
            if (intent === 'newer' || intent === 'roundtrip') {
                s.userScroll(498);
                if (intent === 'roundtrip') s.userScroll(499);
            }
            if (end === 'visibilitychange') s.hide();
            else s.pointer(end, 666);
            s.frame();
            s.pointer('pointermove', 731);
            s.frame();
            const committed = end === 'pointerup';
            const result = sampleSplit(s, 'settled');
            const target = intent === 'newer' ? 498 : committed || intent === 'roundtrip' ? 499
                : intent === 'manual' ? 373 : 493;
            assert.equal(result.top, target);
            assert.equal(result.actual, committed ? 620 : 596);
            assert.equal(result.aria[1], result.actual);
            s.resize(1200);
            assert.equal(s.scroll.scrollTop, committed && ['manual', 'follow'].includes(intent) ? 493 : target);
            s.pointer('pointerdown', 670);
            s.pointer('pointerup', 671);
            assert.equal(s.scroll.scrollTop, 499);
        });
    }
}

// Both the old and new manual target can be temporarily unreachable while resizing.
for (const moved of [false, true]) {
    for (const newer of [false, true]) {
        test(`cancel restores reachable intent across a full clamp (moved ${moved}, newer ${newer})`, () => {
            let limit = 499;
            const s = split({setup({scroll}) {
                Object.defineProperty(scroll, 'scrollHeight', {get: () => scroll.clientHeight + limit});
                scroll.scrollTo = ({top}) => { scroll.scrollTop = Math.min(top, limit); };
                scroll.scrollBy = ({top}) => scroll.scrollTo({top: scroll.scrollTop + top});
            }});
            s.userScroll(373);
            s.pointer('pointerdown', 642);
            if (moved) s.pointer('pointermove', 666);
            if (newer) s.userScroll(372);
            limit = 0;
            s.scroll.scrollTo({top: 499});
            s.scroll.dispatchEvent(new Event('scroll'));
            s.resize(2692);
            assert.equal(s.scroll.scrollTop, 0);
            limit = 499;
            s.resize(1192);
            s.pointer('pointercancel');
            s.frame();
            assert.equal(s.height(), 596);
            assert.equal(s.scroll.scrollTop, newer ? 372 : 373);
        });
    }
}

// Use the real workspace click listener and finish callback. Only the animation clock and
// layout boxes are synthetic. Initial action clearance differs from final chart clearance.
const workspaceSource = readFileSync(new URL(
    '../../../app/web/static/assets/js/investment/runtime/holdings-workspace.js', import.meta.url,
), 'utf8').replace(/^import .*;$/gm, '').replace('export function', 'function');

function openSyntheticHolding(width, reduced, remaining = 0) {
    let finish, click, disconnect, reverse;
    const narrow = width === 390;
    const s = split({setup({window, header, scroll, row, card, detail, Element}) {
        const shell = new Element();
        const heading = new Element();
        const owner = new Element();
        const panel = new Element();
        const reveal = new Element();
        const actions = new Element();
        const ticker = narrow ? 'META' : 'MSFT';
        let animation;
        let ready = false;
        const top = () => (narrow ? 600 : 616) - scroll.scrollTop;
        const height = () => ready && narrow ? 520 : 510;
        scroll.scrollTop = 0;
        scroll.parentElement = shell;
        Object.defineProperty(scroll, 'scrollHeight', {
            get: () => Math.round(scroll.clientHeight + 499 - (animation ? remaining : 0)),
        });
        Object.defineProperty(scroll, 'clientHeight', {get: height});
        scroll.getBoundingClientRect = () => ({top: narrow ? 160 : 170, height: height()});
        scroll.closest = () => header;
        header.scrollTop = 0;
        header.clientTop = 0;
        header.scrollHeight = header.clientHeight;
        card.getBoundingClientRect = () => ({height: height() + 42});
        const end = narrow ? 376.171875 : 347.078125;
        heading.getBoundingClientRect = () => ({bottom: end, height: end - scroll.getBoundingClientRect().top});
        heading.offsetHeight = Math.round(heading.getBoundingClientRect().height);
        shell.querySelector = () => heading;
        owner.getBoundingClientRect = () => ({top: top(), bottom: top() + 45, height: 45});
        owner.closest = selector => selector.includes('tr[') ? owner : selector.startsWith('.investment-holdings-table-scroll') ? scroll : null;
        owner.dataset = {investmentHoldingsTicker: ticker};
        owner.nextElementSibling = row;
        row.dataset = {investmentHoldingDetail: ticker};
        row.previousElementSibling = owner;
        row.querySelector = () => reveal;
        reveal.firstElementChild = detail;
        reveal.querySelector = () => actions;
        detail.parentElement = reveal;
        detail.closest = selector => selector.includes('table-shell') ? shell : selector.startsWith('tr') ? row : scroll;
        detail.style.setProperty('--investment-holding-chart-min-height', '220px');
        detail.getBoundingClientRect = () => ({
            top: top() + 45, height: narrow ? 264 : 293, bottom: top() + (narrow ? 309 : 338),
        });
        row.getBoundingClientRect = detail.getBoundingClientRect;
        actions.getBoundingClientRect = () => ({bottom: top() + 81});
        reveal.getAnimations = () => animation ? [animation] : [];
        reveal.animate = () => {
            const next = new EventTarget();
            animation = next;
            next.cancel = () => { if (animation === next) animation = null; };
            return next;
        };
        window.WORTHWARD_RESPONSIVE = {media: () => ({matches: true})};
        window.matchMedia = () => ({matches: reduced});
        panel.dataset = {};
        panel.contains = () => true;
        panel.addEventListener = (_, listener) => {
            click = () => listener({target: owner, preventDefault() {}});
        };
        const create = runInNewContext(workspaceSource + '\ncreateInvestmentHoldingsWorkspaceRuntime', {
            revealInvestmentHoldingRow, settleInvestmentHoldingRow, trackInvestmentHoldingPosition, window, Element,
            getComputedStyle: () => ({height: '264px'}), document: {querySelectorAll: () => [], getElementById: () => null},
        });
        const state = {};
        create({
            state, revealInvestmentHoldingRow, normalizeInvestmentTicker: value => value,
            selectInvestmentStockTicker: () => {
                state.activeInvestmentView = 'stock_details';
                state.selectedInvestmentStockTicker = ticker;
            },
        }).bindHoldingsStockDetailsLinks(panel);
        click();
        ready = true;
        finish = () => animation?.dispatchEvent(new Event('finish'));
        disconnect = () => { row.isConnected = false; };
        reverse = () => {
            const stale = animation;
            click();
            click();
            stale.dispatchEvent(new Event('finish'));
        };
    }});
    return {s, finish, reverse, disconnect};
}

for (const width of [390, 767]) {
    for (const path of ['animate', 'reduce', 'reverse', 'one pixel', 'round trip', 'detached']) {
        test(`opens and settles the ${width}px disclosure before an unrelated press (${path})`, () => {
            const {s, finish, reverse, disconnect} = openSyntheticHolding(width, path === 'reduce');
            if (path === 'reverse') reverse();
            const before = sampleSplit(s, path + ' opening ' + width);
            const manual = path === 'one pixel' || path === 'round trip';
            if (manual) s.userScroll(before.top + 1);
            if (path === 'round trip') s.userScroll(before.top);
            if (path === 'detached') disconnect();
            s.scroll.scrollLeft = width === 390 ? 54 : 0;
            finish();
            const opened = sampleSplit(s, 'finish');
            s.pointer('pointerdown', 697);
            s.pointer('pointerup', 697);
            s.resize(1123);
            const after = sampleSplit(s, 'release');
            const expected = manual || path === 'detached'
                ? before.top + Number(path === 'one pixel') : width === 390 ? 223 : 268;
            assert.equal(opened.top, expected);
            assert.equal(after.top, expected);
            assert.equal(after.left, width === 390 ? 54 : 0);
            if (!manual && path !== 'detached') assert.ok(opened.gap >= 0 && opened.gap < 1);
        });
    }
}

test('stacked History reserves its wrapped transaction heading and two rows before outer scrolling', t => {
    let headingHeight = 153;
    const s = split({setup({window, history, Element}) {
        window.WORTHWARD_RESPONSIVE = {media: () => ({matches: true})};
        const shell = new Element();
        const heading = new Element();
        heading.getBoundingClientRect = () => ({height: headingHeight});
        shell.querySelector = selector => selector === '[data-table-header]' ? heading : null;
        shell.matches = () => true;
        shell.querySelectorAll = () => [];
        history.children = [shell];
        history.querySelector = selector => selector.includes('stock_details_table_host') ? shell : null;
    }});
    t.after(s.cleanup);
    const minimum = () => s.header.style.getPropertyValue('--investment-history-min-height');
    assert.equal(minimum(), '234px');
    headingHeight = 63;
    s.resize(800);
    assert.equal(minimum(), '212px', 'the additional History floor still applies after unwrapping');
});

for (const screen of [568, 667, 844, 915, 1230]) {
    test(`stacked detail honors the table and workspace scrollports at ${screen}px`, () => {
        let outer, content, owner, innerBottom;
        const s = split({setup({window, header, scroll, card, row, detail, Element}) {
            window.WORTHWARD_RESPONSIVE = {media: () => ({matches: true})};
            window.innerHeight = screen;
            outer = header;
            outer.scrollTop = 0;
            outer.clientTop = 0;
            outer.clientHeight = screen - 100;
            outer.scrollHeight = Math.max(outer.clientHeight, 971);
            outer.scrollBy = ({top}) => { outer.scrollTop += top; };
            outer.getBoundingClientRect = () => ({top: 90, bottom: screen - 10, height: outer.clientHeight});
            scroll.closest = () => outer;
            outer.querySelector = selector => selector.includes('table-scroll') ? scroll : null;
            const shell = new Element();
            const heading = new Element();
            const floor = () => parseFloat(header.style.getPropertyValue('--investment-overview-min-height')) || 0;
            const origin = () => 160 - outer.scrollTop;
            // A compressed track wraps the header differently before final layout.
            const headerHeight = () => floor() ? 448 : 430;
            heading.getBoundingClientRect = () => ({height: headerHeight(), bottom: origin() + headerHeight() + 0.171875});
            Object.defineProperty(heading, 'offsetHeight', {get: headerHeight});
            shell.querySelector = () => heading;
            scroll.parentElement = shell;
            Object.defineProperty(scroll, 'scrollHeight', {get: () => 1251});
            const client = () => Math.max(screen >= 915 ? 753 : 735, floor() - 50);
            Object.defineProperty(scroll, 'clientHeight', {get: client});
            scroll.getBoundingClientRect = () => ({top: origin(), height: client()});
            card.getBoundingClientRect = () => ({height: client() + 42});
            card.style.setProperty('margin-top', '8px');
            innerBottom = () => origin() + client();
            owner = () => origin() + 448 + 494 - scroll.scrollTop;
            row.previousElementSibling.getBoundingClientRect = () => ({top: owner(), height: 45, bottom: owner() + 45});
            detail.style.setProperty('--investment-holding-chart-min-height', '220px');
            detail.style.setProperty('--investment-holding-chart-context-height', '40px');
            detail.style.setProperty('padding-top', '4px');
            detail.style.setProperty('padding-bottom', '8px');
            detail.querySelector = selector => selector.includes('actions') ? {offsetHeight: 32} : {};
            detail.closest = selector => selector.includes('table-shell') ? shell : selector.startsWith('tr') ? row : scroll;
            content = () => owner() + 45 + 264;
            detail.getBoundingClientRect = () => ({height: 264, top: owner() + 45, bottom: content()});
        }});
        s.resize(screen - 110);
        sampleSplit(s, 'screen ' + screen);
        assert.ok(owner() >= 90 && owner() + 45 <= screen - 10);
        assert.ok(content() - 8 <= innerBottom(), 'both charts fit inside the table');
        assert.ok(content() - 8 <= screen - 10, 'the workspace can expose both charts');
        assert.equal(s.scroll.scrollTop, 493);
        if (screen < 915) {
            outer.scrollTop -= 1;
            outer.dispatchEvent(new Event('scroll'));
            const manual = outer.scrollTop;
            s.resize(screen - 111);
            assert.equal(outer.scrollTop, manual);
        }
    });
}

// A stacked grid is free to size its own rows without committing a desktop ratio.
for (const scenario of ['passive', 'held', 'horizontal', 'release', 'cancel', 'cancel stacked', 'new step', 'wheel', 'different height']) {
    test(`desktop ratio survives stacked layout with ${scenario}`, () => {
        const media = {matches: false};
        const s = split({setup({window}) { window.WORTHWARD_RESPONSIVE = {media: () => media}; }});
        s.pointer('pointerdown', 642);
        s.pointer('pointerup', 722);
        assert.equal(s.height(), 641);
        s.userScroll(379);
        const held = !['passive', 'different height'].includes(scenario);
        if (held) s.pointer('pointerdown', 722);
        if (scenario.startsWith('cancel')) s.pointer('pointermove', 741);
        media.matches = true;
        s.resize(1122);
        if (scenario === 'horizontal') s.pointer('pointermove', 722);
        if (scenario === 'release') s.pointer('pointerup', 722);
        if (scenario === 'cancel stacked') s.pointer('pointercancel');
        if (scenario === 'wheel') s.userScroll(378);
        media.matches = false;
        const available = scenario === 'different height' ? 1192 : 1122;
        s.resize(available);
        if (held && !['release', 'cancel stacked'].includes(scenario)) {
            if (scenario === 'cancel') s.pointer('lostpointercapture');
            else s.pointer('pointerup', scenario === 'new step' || scenario === 'wheel' ? 723 : 722);
        }
        s.frame();
        const expected = scenario === 'new step' || scenario === 'wheel' ? 642 : 641 / 1122 * available;
        const result = sampleSplit(s, scenario);
        assert.equal(result.actual, expected);
        assert.equal(result.top, scenario === 'new step' ? 499 : scenario === 'wheel' ? 378 : 379);
        media.matches = true;
        s.resize(available);
        media.matches = false;
        s.resize(available);
        assert.equal(s.height(), expected);
    });
}

for (const width of [390, 767]) {
    test(`reversing the ${width}px disclosure cannot take back a manual one-pixel scroll`, () => {
        const {s, reverse, finish} = openSyntheticHolding(width, false);
        const target = s.scroll.scrollTop + 1;
        s.userScroll(target);
        reverse();
        finish();
        s.resize(1123);
        assert.equal(s.scroll.scrollTop, target);
    });
}

test('a stationary press in a stacked grid cannot remove its floor or announce a desktop step', () => {
    let header;
    const s = split({setup({window, header: workspace, card, scroll}) {
        header = workspace;
        window.WORTHWARD_RESPONSIVE = {media: () => ({matches: true})};
        card.getBoundingClientRect = () => ({height: 562, width: 370, top: 0});
        Object.defineProperty(scroll, 'clientHeight', {get: () => 520});
    }});
    const initial = header.style.getPropertyValue('--investment-overview-min-height');
    assert.ok(initial);
    s.pointer('pointerdown', 697);
    assert.equal(header.style.getPropertyValue('--investment-overview-min-height'), initial);
    s.pointer('pointerup', 697);
    for (const key of ['Home', 'End', 'ArrowUp', 'ArrowDown']) {
        s.key(key);
        assert.equal(s.handle.getAttribute('aria-valuenow'), '562');
        assert.equal(header.style.getPropertyValue('--investment-overview-min-height'), initial);
    }
});

test('cancel restores a previous committed chart position before following a later resize', () => {
    const s = split();
    s.pointer('pointerdown', 642);
    s.pointer('pointerup', 666);
    assert.equal(s.scroll.scrollTop, 499);
    s.pointer('pointerdown', 666);
    s.pointer('pointermove', 676);
    s.pointer('pointercancel');
    s.frame();
    assert.equal(s.height(), 585);
    assert.equal(s.scroll.scrollTop, 499);
    s.resize(1192);
    assert.equal(s.scroll.scrollTop, 493);
});

// v9.0.0. Neither scrollport may turn the other one's temporary clamp into a new target.
for (const end of ['pointercancel', 'pointerup']) {
    for (const mode of ['inner', 'outer', 'alternate', 'round trip', 'prior outer', 'both clamped']) {
        test(`independent scroll targets across a full clamp, ${mode}, ${end}`, () => {
            let outer;
            let limit = 499;
            const media = {matches: false};
            const s = split({setup({window, header, scroll, card}) {
                outer = header;
                header.scrollTop = 0;
                header.clientTop = 0;
                header.querySelector = q => q.includes('table-scroll') ? scroll : null;
                Object.defineProperty(header, 'scrollHeight', {get: () => Math.max(700, header.clientHeight)});
                header.scrollTo = ({top}) => { header.scrollTop = Math.min(top, header.scrollHeight - header.clientHeight); };
                header.scrollBy = ({top}) => header.scrollTo({top: header.scrollTop + top});
                scroll.closest = () => header;
                const rect = card.getBoundingClientRect;
                card.getBoundingClientRect = () => media.matches ? {height: 552, width: 731, top: 76} : rect();
                Object.defineProperty(scroll, 'scrollHeight', {get: () => scroll.clientHeight + limit});
                scroll.scrollTo = ({top}) => { scroll.scrollTop = Math.min(top, limit); };
                window.WORTHWARD_RESPONSIVE = {media: () => media};
            }});
            const moveOuter = value => {
                outer.scrollTo({top: value});
                outer.dispatchEvent(new Event('scroll'));
            };
            const stack = () => {
                limit = 499;
                media.matches = true;
                s.resize(500);
            };
            const clamp = () => {
                limit = 0;
                s.scroll.scrollTo({top: 0});
                s.scroll.dispatchEvent(new Event('scroll'));
                media.matches = false;
                s.resize(2692);
            };
            s.userScroll(373);
            s.pointer('pointerdown', 642);
            s.pointer('pointermove', 666);
            assert.equal(s.scroll.scrollTop, 499);
            if (mode !== 'outer') s.userScroll(379);
            if (mode === 'prior outer' || mode === 'both clamped') {
                stack();
                moveOuter(10);
                moveOuter(0);
                moveOuter(10);
            }
            clamp();
            assert.equal(s.scroll.scrollTop, 0);
            stack();
            if (mode !== 'inner' && mode !== 'both clamped') moveOuter(10);
            if (mode === 'alternate') {
                s.userScroll(380);
                moveOuter(12);
            }
            if (mode === 'round trip') {
                moveOuter(11);
                moveOuter(10);
            }
            if (mode === 'both clamped') s.userScroll(380);
            const before = [s.scroll.scrollTop, outer.scrollTop];
            s.pointer(end, 666);
            s.frame();
            const innerTarget = ['alternate', 'both clamped'].includes(mode) ? 380 : mode === 'outer' ? 373 : 379;
            const outerTarget = mode === 'inner' ? 0 : mode === 'alternate' ? 12 : 10;
            const expected = end === 'pointerup' ? before : [innerTarget, outerTarget];
            const actual = [s.scroll.scrollTop, outer.scrollTop];
            if (process.env.HOLDINGS_MODEL_TRACE) console.log('V9INTENT ' + JSON.stringify({mode, end, before, actual, expected}));
            assert.deepEqual(actual, expected);
        });
    }
}

// A tab change hides the same panel without replacing its desktop binding.
for (const state of ['empty', 'expanded']) {
    for (const route of ['visible', 'before', 'during', 'desktop', 'new height', 'held', 'disabled keys', 'repeated']) {
        test(`desktop split after Metrics, ${state}, ${route}`, () => {
            let visible = true;
            const media = {matches: false};
            const s = split({expanded: state === 'expanded', setup({window, card, Element}) {
                window.WORTHWARD_RESPONSIVE = {media: () => media};
                const panel = new Element();
                const rect = card.getBoundingClientRect;
                const find = card.querySelector;
                card.getBoundingClientRect = () => media.matches ? {height: 552, width: 731, top: 76} : rect();
                card.querySelector = q => {
                    if (!q.startsWith('#investment_holdings_panel')) return null;
                    if (q.includes(':not([hidden])') && !visible) return null;
                    if (!q.includes(' ')) return panel;
                    return state === 'expanded' ? find(q) : null;
                };
            }});
            const path = [];
            const change = (stacked, show, available = 1122) => {
                visible = show;
                media.matches = stacked;
                s.resize(available);
                path.push([stacked, show, available, s.card.getBoundingClientRect().height]);
            };
            s.pointer('pointerdown', 642);
            s.pointer('pointerup', 722);
            assert.equal(s.height(), 641);
            if (route === 'held') s.pointer('pointerdown', 722);
            if (route === 'before') change(false, false);
            if (route !== 'desktop') change(true, visible);
            if (route !== 'visible') change(route !== 'desktop', false);
            if (route === 'disabled keys') for (const key of ['Home', 'End', 'ArrowUp', 'ArrowDown']) s.key(key);
            if (route === 'held') s.pointer('pointermove', 722);
            if (route === 'repeated') {
                change(true, true);
                change(true, false);
            }
            change(route !== 'desktop', true);
            const available = route === 'new height' ? 1192 : 1122;
            change(false, true, available);
            if (route === 'held') s.pointer('pointerup', 723);
            const expected = 641 / 1122 * available + Number(route === 'held');
            if (process.env.HOLDINGS_MODEL_TRACE) {
                console.log('V9TAB ' + JSON.stringify({state, route, path, expected, actual: s.height()}));
            }
            assert.equal(s.height(), expected);
            change(true, true, available);
            change(false, true, available);
            assert.equal(s.height(), expected);
        });
    }
}

test('a non-Holdings stacked consumer still resets its desktop default', () => {
    const media = {matches: false};
    const s = split({holdings: false, setup({window}) {
        window.WORTHWARD_RESPONSIVE = {media: () => media};
    }});
    s.key('ArrowDown');
    assert.equal(s.height(), 577);
    media.matches = true;
    s.resize(1122);
    media.matches = false;
    s.resize(1122);
    assert.equal(s.height(), 561);
});

// v9.0.0. Hypothetical horizontal scrollbars with independently rounded CSSOM measurements.
function measuredInsetSplit(inset, {space = 1122, expanded = true, setup} = {}) {
    let heading;
    const s = split({space, expanded, setup({window, document, card, history, header, scroll, row, detail, Element}) {
        const measure = card.getBoundingClientRect;
        card.getBoundingClientRect = () => {
            const floor = parseFloat(header.style.getPropertyValue('--investment-overview-min-height')) || 0;
            const height = Math.max(floor, measure().height || space / 2);
            return {top: 76, width: 800, height: Math.floor(height * 64) / 64};
        };
        const box = () => card.getBoundingClientRect().height - 42;
        const origin = 118;
        scroll.getBoundingClientRect = () => ({top: origin, height: box(), bottom: origin + box()});
        let top = scroll.scrollTop;
        Object.defineProperties(scroll, {
            offsetHeight: {get: () => Math.round(box())},
            clientHeight: {get: () => Math.round(box() - inset)},
            scrollHeight: {get: () => Math.min(scroll.clientHeight + 499, 1157)},
            scrollTop: {
                get: () => (top = Math.min(top, scroll.scrollHeight - scroll.clientHeight)),
                set: value => { top = Math.max(0, value); },
            },
        });
        const shell = new Element();
        heading = new Element();
        heading.offsetHeight = 28;
        heading.getBoundingClientRect = () => ({height: heading.offsetHeight, bottom: origin + heading.offsetHeight});
        shell.querySelector = selector => selector.includes('table-header') ? heading : null;
        scroll.parentElement = shell;
        const owner = () => origin + heading.offsetHeight + 493 - scroll.scrollTop;
        row.previousElementSibling.getBoundingClientRect = () => ({top: owner(), height: 45});
        detail.closest = selector => selector.includes('table-shell') ? shell : selector.startsWith('tr') ? row : scroll;
        detail.style.setProperty('--investment-holding-chart-min-height', '410px');
        detail.getBoundingClientRect = () => ({
            top: owner() + 45, bottom: origin + scroll.scrollHeight - scroll.scrollTop,
            height: scroll.scrollHeight - heading.offsetHeight - 538,
        });
        setup?.({window, document, header, card, history, heading, detail, Element});
    }});
    return {s, heading, changeInset(value) { inset = value; }};
}

for (const pendingAtStartup of [true, false]) {
    test(`a loaded face updates the inset before the next frame, pending at startup ${pendingAtStartup}`, async () => {
        const first = Promise.withResolvers();
        const late = Promise.withResolvers();
        const faces = [
            {status: pendingAtStartup ? 'loading' : 'unloaded', loaded: first.promise},
            {status: 'loading', loaded: late.promise},
        ];
        const {s, heading} = measuredInsetSplit(0, {setup({document}) {
            document.fonts = new EventTarget();
            document.fonts[Symbol.iterator] = () => faces[Symbol.iterator]();
        }});
        const inset = () => s.scroll.parentElement.style.getPropertyValue('--scrollable-data-table-header-height');
        assert.equal(inset(), '28px');
        if (!pendingAtStartup) {
            faces[0].status = 'loading';
            s.send(s.document.fonts, 'loading');
        }
        heading.offsetHeight = 34;
        faces[0].status = 'loaded';
        first.resolve();
        await first.promise;
        assert.equal(inset(), '34px');
        assert.equal(s.handle.getAttribute('aria-valuemin'), '486');
        s.cleanup();
        assert.equal(getEventListeners(s.document.fonts, 'loading').length, 0);
        heading.offsetHeight = 40;
        late.resolve();
        await late.promise;
        assert.equal(inset(), '34px', 'a retired split must ignore later face completion');
        assert.equal(s.frames.size, 0);
    });
}

test('a column adjustment updates the stacked floor before the next frame', t => {
    let notify;
    // The split begins at its 480 px floor so wrapping the header moves the track.
    const {s, heading} = measuredInsetSplit(0, {space: 960, setup({window}) {
        window.WORTHWARD_RESPONSIVE = {media: () => ({matches: true})};
        window.MutationObserver = class {
            constructor(callback) { notify = callback; }
            observe() {}
            disconnect() {}
        };
    }});
    t.after(s.cleanup);
    const initial = Number(s.handle.getAttribute('aria-valuenow'));
    assert.equal(initial, 480);
    const shell = s.scroll.parentElement;
    heading.offsetHeight += 39;
    shell.style.setProperty('--scrollable-data-table-header-height', heading.offsetHeight + 'px');
    notify([{target: shell, type: 'attributes', attributeName: 'style'}]);
    assert.equal(Number(s.handle.getAttribute('aria-valuenow')), initial + 39);
});

function insetSplit(inset) {
    const fixture = measuredInsetSplit(inset);
    const {s} = fixture;
    s.pointer('pointerdown', 642);
    s.pointer('pointerup', 666);
    s.resize(1192);
    return fixture;
}

function checkInsetGrab(inset, direction, distance, path) {
    const {s, heading} = insetSplit(inset);
    const start = sampleSplit(s, 'inset before press');
    const [low, , high] = start.aria;
    const edge = direction < 0 ? low : high;
    const down = 81 + (path === 'fractional' ? start.actual : Math.round(start.actual));
    const stop = 81 + edge;
    const turn = stop + direction * distance;
    const trace = [];
    const point = (type, y, expected, minimum = low) => {
        s.pointer(type, y);
        s.frame();
        const {actual, aria, top, max} = sampleSplit(s, type + ' ' + y);
        trace.push({type, y, expected, minimum, actual, aria, top, max});
    };
    point('pointerdown', down, start.actual);
    if (path === 'integer' || path === 'fractional') {
        const step = direction * (path === 'integer' ? 15 : 15.25);
        for (let y = down + step; direction * (stop - y) > 8; y += step) {
            point('pointermove', y, start.actual + (y - down));
        }
        const near = stop - direction * 3;
        point('pointermove', near, start.actual + (near - down));
    }
    point('pointermove', turn, edge);
    if (path === 'header') {
        // A real change at the opposite boundary must consume the blocked travel.
        heading.offsetHeight += 1;
        point('pointermove', turn, edge, low + 1);
        point('pointerup', turn - 1, edge - 1, low + 1);
    } else {
        point('pointermove', turn - direction, edge);
        const outside = stop + direction * (distance === 10 ? 5 : 20);
        if (path === 'direct') {
            point('pointerup', outside, edge);
            point('pointerdown', stop, edge);
            point('pointerup', stop - direction, edge - direction);
        } else {
            point('pointermove', outside, edge);
            const inside = stop - direction * 2;
            point('pointerup', inside, start.actual + (inside - down));
        }
    }
    if (process.env.HOLDINGS_MODEL_TRACE) console.log('V9INSET ' + JSON.stringify({
        inset, direction, distance, path, start: start.aria, edge,
        tail: trace.slice(-5).map(p => [p.y, p.expected, p.actual, p.aria[0], p.top]),
    }));
    assert.equal(start.actual, 621.484375);
    assert.equal(high, 980);
    assert.ok(low >= 480 + Math.floor(inset) && low <= 480 + Math.ceil(inset));
    for (const {type, y, expected, minimum, actual, aria, top, max} of trace) {
        const label = type + ' at ' + y;
        assert.equal(actual, expected, label);
        assert.deepEqual(aria, [minimum, Math.round(expected), high], label);
        if (expected === edge) assert.equal(top, max, label + ' retains chart alignment');
    }
}

for (const inset of [0, 15, 14.4, 14.5, 14 + 2 / 3, 15.2, 15.5, 15.6]) {
    for (const direction of [-1, 1]) {
        for (const distance of [10, 60]) {
            for (const path of ['direct', 'integer', 'fractional']) {
                const side = direction < 0 ? 'lower' : 'upper';
                test(`fixed ${inset}px inset at the ${side} stop with ${distance}px overtravel (${path})`,
                    () => checkInsetGrab(inset, direction, distance, path));
            }
        }
    }
    test(`a 1px header change at the upper stop consumes overtravel with a ${inset}px inset`,
        () => checkInsetGrab(inset, 1, 60, 'header'));
}

for (const inset of [0, 14.5, 15, 15.6]) {
    test(`a real one-pixel inset increase at fixed height consumes old travel from ${inset}`, () => {
        const {s, changeInset} = insetSplit(inset);
        s.pointer('pointerdown', 702);
        s.pointer('pointermove', 1121);
        const before = sampleSplit(s, 'blocked at maximum');
        assert.equal(before.actual, 980);
        changeInset(inset + 1);
        s.pointer('pointermove', 1121);
        const changed = sampleSplit(s, 'only inset changed');
        assert.equal(changed.actual, 980);
        assert.equal(changed.aria[0], before.aria[0] + 1);
        s.pointer('pointerup', 1120);
        assert.equal(sampleSplit(s, 'fresh pixel').actual, 979);
    });
}

// A half-pixel start and an integer stop can yield the same rounded reservation
// even though the client lost a pixel at the unchanged stop.
for (const delta of [0, 1, 2, -1]) {
    test(`reversing at a fixed box after a ${delta}px inset change from a half-pixel start`, () => {
        const {s, changeInset} = measuredInsetSplit(14.5, {space: 1123});
        assert.equal(s.scroll.getBoundingClientRect().height, 519.5);
        assert.equal(s.scroll.clientHeight, 505);
        s.key('End');
        s.pointer('pointerdown', 992);
        s.pointer('pointermove', 1052);
        assert.equal(s.scroll.clientHeight, 855);
        changeInset(14.5 + delta);
        assert.equal(s.scroll.getBoundingClientRect().height, 869);
        assert.equal(s.scroll.clientHeight, 855 - delta);
        s.pointer('pointermove', 1052);
        assert.equal(s.height(), 911);
        s.pointer('pointermove', 1051);
        const reverse = s.height();
        s.pointer('pointerup', 1012);
        assert.deepEqual([reverse, s.height()], delta ? [910, 871] : [911, 911]);
    });
}

for (const inset of [0, 14.4, 14.5, 14 + 2 / 3, 15, 15.2, 15.5, 15.6]) {
    test(`opening on a fractional track with a ${inset}px inset preserves the chart floor`, () => {
        for (let y = 702; y < 703; y += 0.125) {
            const {s, heading} = measuredInsetSplit(inset, {expanded: false});
            s.pointer('pointerdown', 642);
            s.pointer('pointerup', y);
            assert.equal(s.card.getBoundingClientRect().height, y - 81);
            s.expand();
            s.key('Home');
            const floor = s.height();
            for (let i = 0; i < 3; i++) {
                const sample = sampleSplit(s, 'chart floor');
                assert.equal(sample.actual, floor);
                assert.equal(sample.aria[0], floor);
                assert.ok(sample.client - heading.offsetHeight >= 410, `short chart at y=${y}`);
                if (i < 2) s.resize(1122);
            }
        }
    });
}

for (const inset of [0, 0.6]) {
    test(`recheck a rounded-zero inset at the settled floor, actual inset ${inset}`, () => {
        const {s, heading} = measuredInsetSplit(inset, {expanded: false});
        s.pointer('pointerdown', 642);
        s.pointer('pointerup', 702.25);
        s.expand();
        assert.equal(s.scroll.offsetHeight, s.scroll.clientHeight);
        s.key('Home');
        for (let i = 0; i < 2; i++) {
            s.resize(1122);
            assert.equal(s.scroll.clientHeight - heading.offsetHeight, 410);
            const floor = inset ? 481 : 480;
            assert.deepEqual(sampleSplit(s, 'idle').aria, [floor, floor, 910]);
        }
    });
}

for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) {
    test(`a captured ${key} reports the changed floor without accepting the command`, () => {
        const {s, changeInset} = insetSplit(14);
        s.key('Home');
        assert.equal(sampleSplit(s, 'before').actual, 494);
        s.pointer('pointerdown', 575);
        changeInset(15);
        s.key(key);
        for (const phase of ['synchronous', 'frame']) {
            const {actual, aria} = sampleSplit(s, phase);
            assert.equal(actual, 495);
            assert.deepEqual(aria, [495, 495, 980]);
            assert.equal(s.handle.getAttribute('aria-valuetext'), 'Overview 42 percent');
            s.frame();
        }
        s.pointer('pointercancel', 575);
    });
}

test('an unrelated key does not perform a layout-changing range read', () => {
    const {s, changeInset} = insetSplit(14);
    s.key('Home');
    changeInset(15);
    s.key('Escape');
    assert.equal(sampleSplit(s, 'unrelated command').actual, 494);
    s.resize(1192);
    assert.equal(sampleSplit(s, 'after resize').actual, 495);
});

test('a passive floor clamp refines its inset before the next observer and preserves the ratio', () => {
    const {s} = measuredInsetSplit(15.6, {expanded: false});
    s.pointer('pointerdown', 642);
    s.pointer('pointerup', 702.25);
    s.expand();
    s.resize(1122);
    assert.equal(sampleSplit(s, 'open').actual, 621.25);
    s.resize(890);
    const stop = sampleSplit(s, 'first clamp');
    assert.equal(stop.client - 28, 410);
    assert.equal(stop.actual, 496);
    assert.deepEqual(stop.aria, [496, 496, 678]);
    s.resize(1122);
    assert.equal(sampleSplit(s, 'restored').actual, 621.25);
});

test('collapse releases the chart floor synchronously before the focus visibility check', () => {
    const {s} = measuredInsetSplit(0, {expanded: false});
    s.resize(592);
    s.expand();
    s.resize(592);
    assert.equal(s.scroll.clientHeight, 438);
    s.close();
    assert.equal(s.scroll.clientHeight, 254);
    assert.equal(s.card.getBoundingClientRect().height, 296);
    assert.equal(s.handle.getAttribute('aria-valuenow'), '296');
    s.frame();
    assert.equal(s.scroll.clientHeight, 254);
});

for (const grabbing of [false, true]) {
    test(`two persisted returns retain one working split, active capture ${grabbing}`, () => {
        const observers = [];
        const s = split({expanded: false, setup({window, document}) {
            document.fonts = new EventTarget();
            window.ResizeObserver = window.MutationObserver = class {
                constructor(notify) { this.notify = notify; observers.push(this); }
                observe() {}
                disconnect() { this.disconnected = true; }
            };
        }});
        const listeners = (node, type) => getEventListeners(node, type).length;
        const check = height => {
            assert.ok(Math.abs(s.height() - height) < 1e-9, `expected ${height}, got ${s.height()}`);
            assert.equal(s.handle.getAttribute('aria-valuenow'), String(Math.round(height)));
        };
        let captured = null;
        s.handle.setPointerCapture = id => { captured = id; };
        s.handle.releasePointerCapture = () => { captured = null; };
        for (const round of [0, 1]) {
            const prior = s.height();
            if (grabbing) {
                s.pointer('pointerdown', 566);
                s.pointer('pointermove', 596);
                check(prior + 30);
                assert.equal(captured, 1);
            }
            s.send(s.window, 'pagehide', {persisted: true});
            assert.equal(captured, null);
            assert.equal(listeners(s.window, 'pointermove'), 0);
            s.send(s.document.fonts, 'loadingdone');
            s.send(s.window, 'resize');
            assert.equal(s.frames.size, 0);
            const available = round ? 1192 : 1122;
            s.header.clientHeight = available + 10;
            s.send(s.window, 'pageshow', {persisted: true});
            s.send(s.window, 'pageshow', {persisted: true});
            s.send(s.window, 'focus');
            s.frame();
            const start = prior / 1122 * available;
            check(start);
            for (const event of ['keydown', 'pointerdown', 'lostpointercapture']) {
                assert.equal(listeners(s.handle, event), 1);
            }
            assert.equal(listeners(s.window, 'resize'), 1);
            assert.equal(listeners(s.document.fonts, 'loadingdone'), 1);
            s.key('ArrowDown');
            check(start + 16);
            s.pointer('pointerdown', 582);
            s.pointer('pointerup', 606);
            s.frame();
            check(start + 40);
            const active = observers.filter(observer => !observer.disconnected);
            assert.equal(active.length, 2);
            for (const observer of observers.filter(observer => observer.disconnected)) {
                observer.notify([{target: s.card, type: 'attributes', attributeName: 'hidden'}]);
                assert.equal(s.frames.size, 0, 'a retired observer cannot schedule layout');
            }
            for (const observer of active) {
                observer.notify([{target: s.card, type: 'attributes', attributeName: 'hidden'}]);
                assert.equal(s.frames.size, 1);
                s.frame();
            }
            s.send(s.document.fonts, 'loadingdone');
            assert.equal(s.frames.size, 1);
            s.frame();
        }
        const last = s.height();
        s.pointer('pointerdown', 650);
        s.pointer('pointermove', 690);
        s.send(s.window, 'pagehide', {persisted: false});
        s.send(s.window, 'pageshow', {persisted: true});
        s.send(s.document.fonts, 'loadingdone');
        for (const observer of observers) observer.notify([{target: s.card, type: 'attributes'}]);
        assert.equal(s.frames.size, 0);
        s.key('Home');
        s.resize(900);
        check(last);
        assert.equal(captured, null);
        assert.ok(observers.every(observer => observer.disconnected));
        for (const type of ['pagehide', 'pageshow', 'resize', 'pointermove']) {
            assert.equal(listeners(s.window, type), 0);
        }
        assert.equal(listeners(s.document.fonts, 'loadingdone'), 0);
        assert.equal(listeners(s.handle, 'keydown'), 0);
        s.cleanup();
        assert.equal(s.frames.size, 0);
    });
}

function responsiveSplit(show) {
    const media = {matches: false};
    let visible = true;
    const s = split({expanded: false, setup({window, card}) {
        window.WORTHWARD_RESPONSIVE = {media: () => media};
        const measure = card.getBoundingClientRect;
        const find = card.querySelector;
        card.getBoundingClientRect = () => media.matches ? {height: 561, width: 731, top: 76}
            : {height: measure().height || 561, width: 800, top: 76};
        card.querySelector = q => !visible && q.includes(':not([hidden])') ? null : find(q);
    }});
    s.pointer('pointerdown', 642);
    s.pointer('pointerup', 722);
    assert.equal(s.height(), 641);
    s.change = (stacked, holdings = show, resize = true) => {
        visible = holdings;
        media.matches = stacked;
        if (resize) s.resize(1122);
    };
    return s;
}

for (const show of [false, true]) {
    test(`stacked keys keep all ARIA values measured, Holdings visible ${show}`, () => {
        const s = responsiveSplit(show);
        s.change(true);
        for (const key of ['Home', 'End', 'ArrowUp', 'ArrowDown']) {
            s.key(key);
            assert.deepEqual(sampleSplit(s, key).aria, [561, 561, 561]);
            assert.equal(s.handle.getAttribute('aria-valuetext'), 'Overview 50 percent');
            assert.equal(s.card.getBoundingClientRect().height, 561);
        }
        s.frame();
        s.frame();
        assert.deepEqual(sampleSplit(s, 'idle').aria, [561, 561, 561]);
        s.change(false, true);
        assert.equal(s.height(), 641);
    });

    test(`release before the first desktop resize, Holdings visible ${show}`, () => {
        const s = responsiveSplit(show);
        s.change(true);
        s.pointer('pointerdown', 642);
        s.change(false, show, false);
        s.pointer('pointerup', 643);
        s.frame();
        assert.equal(s.height(), 642);
        s.change(false, true);
        assert.equal(s.height(), 642);
    });

    for (const fromStack of [false, true]) {
        for (const end of ['pointerup', 'release step', 'move step', 'pointercancel', 'lostpointercapture', 'blur', 'hidden']) {
            test(`crossing from stacked ${fromStack}, visible ${show}, ${end}`, () => {
                const s = responsiveSplit(show);
                s.change(fromStack);
                s.pointer('pointerdown', 642);
                if (!fromStack) s.pointer('pointermove', 662);
                s.change(!fromStack);
                if (end === 'move step') s.pointer('pointermove', 643);
                if (end === 'hidden') s.hide();
                else if (end.endsWith('step')) s.pointer('pointerup', 643);
                else s.pointer(end, 642);
                s.frame();
                const release = end === 'pointerup' || end.endsWith('step');
                const delta = fromStack ? Number(end.endsWith('step')) : 20;
                const expected = 641 + (release ? delta : 0);
                if (fromStack) assert.equal(s.height(), expected);
                s.change(false, true);
                assert.equal(s.height(), expected);
                assert.equal(s.handle.getAttribute('aria-valuenow'), String(expected));
                s.pointer('pointerdown', 700);
                s.pointer('pointerup', 701);
                assert.equal(s.height(), expected + 1);
            });
        }
    }
}

for (const width of [390, 767]) {
    for (const order of ['finish first', 'cancel first', 'pointercancel', 'lostpointercapture', 'blur',
        'hidden', 'release', 'manual', 'round trip', 'larger remainder', 'reduced']) {
        test(`disclosure finish during capture at ${width}, ${order}`, () => {
            const remaining = order === 'larger remainder' ? 16 : 0.25;
            const {s, finish} = openSyntheticHolding(width, order === 'reduced', remaining);
            const expected = width === 390 ? 223 : 268;
            if (order === 'finish first') finish();
            const extent = s.scroll.scrollHeight;
            s.pointer('pointerdown', 697);
            if (order === 'cancel first') s.pointer('pointercancel');
            finish();
            assert.equal(s.scroll.scrollTop, expected);
            if (remaining < 1) assert.equal(s.scroll.scrollHeight, extent);
            if (['manual', 'round trip'].includes(order)) s.userScroll(expected - 5);
            if (order === 'round trip') s.userScroll(expected);
            if (order === 'hidden') s.hide();
            else if (order !== 'cancel first') {
                const end = ['lostpointercapture', 'blur'].includes(order) ? order
                    : order === 'release' ? 'pointerup' : 'pointercancel';
                s.pointer(end, 697);
            }
            const target = order === 'manual' ? expected - 5 : expected;
            assert.equal(s.scroll.scrollTop, target);
            s.resize(1122);
            assert.equal(s.scroll.scrollTop, target);
        });
    }
}

// v11.0.0. Compare a new input before the desktop resize callback with the same input after it.
for (const show of [false, true]) {
    for (const action of ['step', 'release', 'cancel', 'ArrowDown', 'ArrowUp', 'Home', 'End']) {
        test(`fresh desktop ${action} retains the saved split across resize ordering, Holdings visible ${show}`, () => {
            function run(early) {
                const s = responsiveSplit(show);
                s.change(true);
                s.change(false, show, !early);
                const y = s.card.getBoundingClientRect().height + 81;
                if (['step', 'release', 'cancel'].includes(action)) {
                    s.pointer('pointerdown', y);
                    const pressed = sampleSplit(s, 'press');
                    s.pointer(action === 'cancel' ? 'pointercancel' : 'pointerup', y + Number(action === 'step'));
                    assert.equal(sampleSplit(s, 'end').actual, expected[action]);
                    assert.equal(pressed.actual, 641);
                    assert.equal(pressed.aria[1], 641);
                } else {
                    s.key(action);
                }
                s.frame();
                const after = sampleSplit(s, 'input');
                s.change(false, true);
                const restored = sampleSplit(s, 'restored');
                assert.equal(restored.actual, after.actual);
                assert.equal(restored.aria[1], restored.actual);
                s.cleanup();
                return restored.actual;
            }
            const expected = {step: 642, release: 641, cancel: 641, ArrowDown: 657, ArrowUp: 625, Home: 132, End: 910};
            assert.equal(run(false), expected[action]);
            assert.equal(run(true), expected[action]);
        });
    }
    for (const delta of [0, -0.25, -0.5, 0.25]) {
        test(`fractional pointer delta ${delta} publishes measured height while held, Holdings visible ${show}`, () => {
            const s = split({space: 1123, expanded: false, setup({card}) {
                const find = card.querySelector;
                card.querySelector = q => !show && q.includes(':not([hidden])') ? null : find(q);
            }});
            const check = (phase, expected) => {
                const {actual, aria} = sampleSplit(s, phase);
                assert.equal(aria[1], Math.round(actual), phase);
                assert.equal(actual, expected, phase);
            };
            s.pointer('pointerdown', 566.5);
            check('press', 561.5);
            s.pointer('pointermove', 566.5 + delta);
            const height = Math.abs(delta) < 0.5 ? 561.5 : 561.5 + delta;
            for (const phase of ['move', 'next frame', 'held']) {
                check(phase, height);
                s.frame();
            }
            s.pointer('pointerup', 566.5 + delta);
            check('release', height);
        });
    }
}

for (const increase of [0, 1, 2]) {
    for (const reverse of [1, 5, 40]) {
        test(`lower limit rises by ${increase}, reverse ${reverse} on release with or without resampling`, () => {
            function run(path) {
                const {s, changeInset} = measuredInsetSplit(15);
                s.key('Home');
                assert.equal(sampleSplit(s, 'home').actual, 495);
                s.pointer('pointerdown', 576);
                s.pointer('pointermove', 516);
                changeInset(15 + increase);
                assert.equal(s.scroll.clientHeight, 438 - increase);
                if (path === 'stationary') s.pointer('pointermove', 516);
                if (path === 'resize') s.resize(1122);
                if (path === 'move') s.pointer('pointermove', 516 + reverse);
                s.pointer('pointerup', 516 + reverse);
                const released = sampleSplit(s, 'release');
                s.resize(1122);
                const settled = sampleSplit(s, 'resize');
                assert.equal(released.actual, settled.actual);
                assert.equal(settled.aria[1], settled.actual);
                s.cleanup();
                return settled.actual;
            }
            const expected = increase ? 495 + increase + reverse : 495;
            const paths = ['stationary', 'resize', 'direct', 'move'];
            assert.deepEqual(paths.map(run), paths.map(() => expected), paths.join(', '));
        });
    }
}

for (const show of [true, false]) {
    test(`fractional drag across the next higher ARIA integer, Holdings visible ${show}`, () => {
        const s = split({expanded: false, setup({card}) {
            const measure = card.getBoundingClientRect;
            card.getBoundingClientRect = () => {
                const rect = measure();
                return {...rect, height: Math.floor(rect.height * 64) / 64};
            };
            const find = card.querySelector;
            card.querySelector = q => !show && q.includes(':not([hidden])') ? null : find(q);
        }});
        s.pointer('pointerdown', 566);
        s.pointer('pointerup', 590);
        s.resize(1192);
        const start = sampleSplit(s, 'resized');
        assert.equal(start.actual, 621.484375);
        s.pointer('pointerdown', start.actual + 5);
        s.pointer('pointermove', start.actual + 5.25);
        s.frame();
        const held = sampleSplit(s, 'held');
        assert.equal(held.aria[1], Math.round(held.actual));
        assert.equal(held.actual, start.actual);
        s.pointer('pointerup', start.actual + 5.25);
        assert.equal(sampleSplit(s, 'released').aria[1], 621);
    });
}

// v12.0.0. A desktop press, key or final drag step may precede the observer or its queued frame.
for (const source of ['workspace', 'title', 'font']) {
    for (const action of ['ArrowDown', 'ArrowUp', 'step', 'held', 'cancel', 'stationary', 'idle']) {
        test(`desktop ${action} after a ${source} change preserves the split across frame order`, () => {
            const space = source === 'workspace' ? 1190 : 1105;
            const restored = source === 'workspace' ? 700 : 650;
            const delta = {ArrowDown: 16, ArrowUp: -16, step: 1, held: 1}[action] ?? 0;
            const expected = restored + delta;
            function run(order) {
                let titleHeight = 62;
                let notify;
                const s = split({space: 1184, expanded: false, setup({header, window, document, Element}) {
                    const title = new Element();
                    title.getBoundingClientRect = () => ({height: titleHeight});
                    header.querySelector = query => query.includes('workspace-summary-card') ? title : null;
                    document.fonts = new EventTarget();
                    window.ResizeObserver = class {
                        constructor(callback) { this.callback = callback; }
                        observe(node) {
                            if (node === (source === 'workspace' ? header : title)) notify = this.callback;
                        }
                        disconnect() {}
                    };
                }});
                const signal = () => source === 'font' ? s.send(s.document.fonts, 'loadingdone') : notify();
                const center = () => s.handle.getBoundingClientRect().top + 5;
                const start = center();
                s.pointer('pointerdown', start);
                s.pointer('pointerup', start + 99);
                s.frame();
                assert.equal(s.height(), 660);
                const heldY = center();
                if (action === 'held') s.pointer('pointerdown', heldY);
                if (source === 'workspace') s.header.clientHeight += 68;
                else titleHeight = 79;
                if (order !== 'before signal') {
                    signal();
                    assert.equal(s.frames.size, 1);
                    if (order === 'after frame') s.frame();
                }
                if (action.startsWith('Arrow')) s.key(action);
                else if (action !== 'idle') {
                    const y = action === 'held' ? heldY : center();
                    if (action !== 'held') s.pointer('pointerdown', y);
                    if (action === 'cancel') s.pointer('pointermove', y + 8);
                    s.pointer(action === 'cancel' ? 'pointercancel' : 'pointerup', y + delta);
                }
                if (order === 'before signal') signal();
                s.frame();
                const after = sampleSplit(s, order);
                assert.equal(after.actual, expected, order);
                assert.equal(after.aria[1], expected);
                assert.equal(s.handle.getAttribute('aria-valuetext'), `Overview ${Math.round(expected / space * 100)} percent`);
                s.send(s.window, 'resize');
                s.frame();
                assert.deepEqual(sampleSplit(s, order), after);
                s.cleanup();
            }
            for (const order of ['after frame', 'queued', 'before signal']) run(order);
        });
    }
}

// v13.0.0. Releasing a measured bound leaves the available height unchanged.
// Check the split again at the original size to expose a lost ratio after Home.
function changeBound(lower, drop, action, free, order) {
    let historyControls = 103;
    let notify;
    const {s, heading} = measuredInsetSplit(0, {setup({window, document, header, card, history, heading, detail, Element}) {
        // Keep the explicit track until the ratio is reapplied, respecting the CSS History minimum.
        const measure = card.getBoundingClientRect;
        card.getBoundingClientRect = () => {
            const box = measure();
            const reserved = parseFloat(header.style.getPropertyValue('--investment-history-min-height')) || 0;
            return {...box, height: Math.min(box.height, header.clientHeight - 10 - reserved)};
        };
        // With 42 px of report chrome and 304 px for the detail, the initial minimum is 480 px.
        heading.offsetHeight = 134;
        detail.style.setProperty('--investment-holding-chart-min-height', '304px');
        // The default 28 px History header, two 40 px rows and divider reserve 109 px.
        const shell = new Element();
        shell.matches = () => false;
        shell.querySelectorAll = () => [];
        const controls = new Element();
        controls.getBoundingClientRect = () => ({height: historyControls});
        history.children = [shell, controls];
        history.querySelector = selector => selector === '#history_table_wrap' ? shell : null;
        document.fonts = new EventTarget();
        window.ResizeObserver = class {
            constructor(callback) { this.callback = callback; }
            observe(node) { if (node === history) notify = this.callback; }
            disconnect() {}
        };
    }});
    const signal = () => lower ? s.send(s.document.fonts, 'loadingdone') : notify();
    const center = () => s.card.getBoundingClientRect().height + 81;
    const saved = lower ? 660 : free ? 825 : 891;
    const space = lower ? (free ? 867 : 764) : 1190;
    const start = center();
    s.pointer('pointerdown', start);
    s.pointer('pointerup', start + saved - 561);
    assert.equal(center() - 81, saved);
    if (!lower) historyControls = 147;
    s.resize(space);
    const held = center();
    assert.equal(held - 81, free ? (lower ? 510 : 875) : (lower ? 480 : 934));
    if (action === 'held') {
        s.pointer('pointerdown', held);
        s.userScroll(123);
    }
    if (lower) heading.offsetHeight -= drop;
    else historyControls -= drop;
    if (order !== 'before signal') {
        signal();
        if (order === 'frame first') s.frame();
    }
    if (['step', 'held', 'stationary', 'cancel'].includes(action)) {
        const y = action === 'held' ? held : center();
        if (action !== 'held') s.pointer('pointerdown', y);
        const next = y + (lower ? 1 : -1);
        if (action === 'cancel') s.pointer('pointermove', next);
        s.pointer(action === 'cancel' ? 'pointercancel' : 'pointerup', action === 'stationary' ? y : next);
    } else if (action !== 'idle') s.key(action);
    if (order === 'before signal') signal();
    s.frame();
    const after = sampleSplit(s, order);
    assert.equal(after.aria[lower ? 0 : 2], lower ? 480 - drop : 934 + drop, order);
    assert.equal(after.aria[1], after.actual, order);
    if (action === 'held') assert.equal(after.top, 123, order);
    s.resize(space);
    assert.equal(center() - 81, after.actual, order);
    historyControls = 103;
    heading.offsetHeight = 134;
    s.resize(1122);
    const restored = sampleSplit(s, order);
    assert.equal(restored.aria[1], Math.round(restored.actual), order);
    s.cleanup();
    return [after.actual, restored.actual];
}

for (const lower of [true, false]) {
    const bound = lower ? 'Holdings header' : 'History controls';
    const key = lower ? 'ArrowDown' : 'ArrowUp';
    const baseline = lower ? 660 : 891;
    const height = lower ? 469 : 945;
    const step = lower ? 470 : 944;
    const boundary = lower ? 'Home' : 'End';
    for (const [drop, action, expected, restored, free = false] of [
        [11, key, lower ? 485 : 929, lower ? 712 : 876],
        [11, 'step', step, lower ? 690 : 890],
        [11, 'held', step, lower ? 690 : 890],
        [11, boundary, height, baseline],
        [11, lower ? 'ArrowUp' : 'ArrowDown', height, baseline],
        [11, 'stationary', height, baseline],
        [11, 'cancel', height, baseline],
        [11, 'idle', height, baseline],
        [1, key, lower ? 495 : 919, lower ? 727 : 866],
        [1, boundary, lower ? 479 : 935, baseline],
        [0, key, lower ? 496 : 918, lower ? 728 : 866],
        [-1, key, lower ? 497 : 917, lower ? 730 : 865],
        [11, key, lower ? 526 : 859, lower ? 681 : 810, true],
    ]) {
        const mode = free ? 'unconstrained' : 'clamped';
        test(`${mode} split after ${bound} height changes by ${-drop}px, ${action} across frame orders`, () => {
            const run = order => changeBound(lower, drop, action, free, order);
            const reference = run('frame first');
            assert.deepEqual(reference.map(Math.round), [expected, restored]);
            const queued = run('queued');
            const early = run('before signal');
            assert.deepEqual(queued, reference, 'before the queued frame');
            assert.deepEqual(early, reference, 'before notification');
        });
    }
}
