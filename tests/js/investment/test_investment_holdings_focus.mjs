/* Code version: v11.0.0. Synthetic focus, scroll limits and disclosure events. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {bindInvestmentSectionResizer} from '../../../app/web/static/assets/js/investment/layout.js';
import {createInvestmentHoldingsWorkspaceRuntime}
    from '../../../app/web/static/assets/js/investment/runtime/holdings-workspace.js';

function collapse(t, {
    reduced, dy = 48, tail = 720, keyboard, replace, moveFocus, outer = 0,
    dx, panDuringClose, split = false, scrollAfterClose = false,
}) {
    let button, animation, reveal, mounted = false;
    class Box extends EventTarget {
        dataset = {};
        fields = new Map();
        style = {
            getPropertyValue: key => this.fields.get(key) ?? '',
            setProperty: (key, value) => this.fields.set(key, value),
            removeProperty: key => this.fields.delete(key),
        };
        children = [];
        getAttribute(key) { return this.fields.get(key); }
        hasAttribute(key) { return this.fields.has(key); }
        removeAttribute(key) { this.fields.delete(key); }
        isConnected = true;
        append(...nodes) { for (const node of nodes) node.parentElement = this; }
        setAttribute(key, value) { this.fields.set(key, value); }
        querySelector() { return null; }
        closest() { return null; }
        animate() {
            animation = new EventTarget();
            animation.cancel = () => {};
            return animation;
        }
        focus(options) {
            assert.deepEqual(options, {preventScroll: true});
            assert.ok(this.isConnected);
            document.activeElement = this;
        }
    }
    const [holdings, panel, body, row, cell, table, header, scroll, workspace, other] =
        Array.from({length: 10}, () => new Box());
    const frames = [];
    const globals = {
        Element: Box, getComputedStyle: () => ({height: '340px'}),
        window: {innerHeight: 820, requestAnimationFrame: fn => frames.push(fn), matchMedia: () => ({matches: reduced})},
        document: {
            body, activeElement: body, querySelectorAll: () => [],
            getElementById: id => id === 'investment_holdings_panel' ? holdings : body,
            createElement: tag => tag === 'button' ? (button = new Box()) : new Box(),
        },
    };
    for (const [key, value] of Object.entries(globals)) {
        const previous = globalThis[key];
        t.after(() => {
            if (previous === undefined) delete globalThis[key];
            else globalThis[key] = previous;
        });
        globalThis[key] = value;
    }
    const rect = (top, height) => ({top, height, bottom: top + height});
    const origin = () => (split ? 232 : 100) - workspace.scrollTop;
    const clamp = y => Math.max(0, Math.min(y, 134 + 494 + 45 + (mounted ? 340 : 0) + tail - scroll.clientHeight));
    const writes = [];
    Object.assign(workspace, {
        scrollTop: 0, scrollHeight: 900, clientHeight: 600, clientTop: 0,
        getBoundingClientRect: () => rect(100, 600),
        scrollBy: ({top}) => { workspace.scrollTop += top; },
    });
    Object.assign(scroll, {
        parentElement: table, scrollTop: 0, clientTop: 0, clientHeight: 519,
        clientWidth: 390, scrollWidth: 656, scrollLeft: 0, clientLeft: 1,
        getBoundingClientRect: () => ({...rect(origin(), scroll.clientHeight), left: 7}),
        querySelectorAll: () => [owner], querySelector: () => mounted ? row : null,
        closest: () => workspace,
        scrollBy: ({top = 0, left = 0}) => {
            if (top) writes.push(top);
            scroll.scrollTop = clamp(scroll.scrollTop + top);
            scroll.scrollLeft = Math.min(266, Math.max(0, scroll.scrollLeft + left));
        },
    });
    header.getBoundingClientRect = () => rect(origin(), 134.171875);
    table.querySelector = () => header;
    holdings.querySelector = q => q.includes('table-scroll') ? scroll : null;
    holdings.contains = () => true;
    panel.closest = () => mounted ? row : null;
    const newOwner = () => {
        const item = new Box();
        const link = new Box();
        item.cells = [{}];
        item.dataset.investmentHoldingsTicker = 'XYZ';
        item.getBoundingClientRect = () => rect(origin() + 628 - scroll.scrollTop, 45);
        link.getBoundingClientRect = () => ({
            ...rect(item.getBoundingClientRect().top + 9, 27),
            width: 128, left: 40 - scroll.scrollLeft, right: 168 - scroll.scrollLeft,
        });
        link.closest = q => q.includes('holdings-ticker') ? item : q.includes('stock-link') ? link : null;
        item.querySelector = () => link;
        return item;
    };
    let owner = newOwner();
    owner.parentElement = {insertRow() {
        owner.nextElementSibling = row;
        row.previousElementSibling = owner;
        mounted = true;
        return row;
    }};
    row.insertCell = () => cell;
    row.querySelector = () => reveal;
    row.getBoundingClientRect = () => rect(owner.getBoundingClientRect().bottom, 340);
    row.remove = () => {
        row.isConnected = mounted = false;
        scroll.scrollTop = clamp(scroll.scrollTop);
    };
    const state = {activeInvestmentView: 'stock_details', selectedInvestmentStockTicker: 'XYZ'};
    const api = createInvestmentHoldingsWorkspaceRuntime({
        state, investmentStockDetailsPanel: panel, segmentedControl: {closest: () => body},
        normalizeInvestmentTicker: String, syncInvestmentShareActionsPosition() {},
        setInvestmentView(view) {
            state.activeInvestmentView = view;
            api.mountInvestmentHoldingsStockDetails();
        },
    });
    api.bindHoldingsStockDetailsLinks(holdings);
    reveal = panel.parentElement.parentElement;
    let notify;
    if (split) {
        // Removing the chart releases the 480 floor. The saved share of 700 is 350.
        const [report, bar, summary] = [new Box(), new Box(), new Box()];
        const height = () => Number.parseFloat(workspace.style.getPropertyValue('--investment-overview-track')) || 350;
        Object.defineProperty(scroll, 'clientHeight', {get: () => height() - 42});
        workspace.scrollHeight = workspace.clientHeight = 810;
        workspace.querySelector = q => q.includes('summary-card') ? summary : scroll;
        summary.getBoundingClientRect = () => rect(90, 100);
        workspace.style.setProperty('--investment-default-overview-share', '0.5');
        bar.getBoundingClientRect = () => rect(190 + height(), 10);
        report.getBoundingClientRect = () => rect(190, height());
        report.querySelector = q => q === '#investment_holdings_panel' ? holdings : null;
        const windowRef = Object.assign(new Box(), {
            innerHeight: 910, getComputedStyle: el => el.style, requestAnimationFrame: window.requestAnimationFrame,
            WORTHWARD_RESIZER: {bind: () => () => {}},
            MutationObserver: class {
                constructor(callback) { notify = callback; }
                observe() {}
                disconnect() {}
            },
        });
        t.after(bindInvestmentSectionResizer({
            workspaceHeader: workspace, reportCard: report, historySurface: new Box(), sectionResizer: bar,
            getOverviewStageMinimum: () => mounted ? 480 : 148,
            windowRef, documentRef: document, HTMLElementClass: Box,
        }));
    }
    const drain = () => {
        for (let i = 0; frames.length && i < 5; i++) frames.splice(0).forEach(fn => fn());
        assert.equal(frames.length, 0);
    };
    drain();
    if (split) assert.equal(scroll.clientHeight, 438);
    assert.equal(scroll.scrollTop, 493);
    scroll.scrollTop += dy;
    scroll.scrollLeft = dx ?? 0;
    workspace.scrollTop = outer;
    scroll.dispatchEvent(new Event('scroll'));
    writes.length = 0;
    if (keyboard) {
        // Enter on an already focused anchor generates a click with detail zero.
        document.activeElement = owner.querySelector();
        const click = new Event('click', {cancelable: true});
        Object.defineProperty(click, 'target', {value: document.activeElement});
        holdings.dispatchEvent(Object.assign(click, {detail: 0}));
        assert.ok(click.defaultPrevented);
    } else {
        document.activeElement = button;
        button.dispatchEvent(new Event('click'));
    }
    assert.equal(document.activeElement, owner.querySelector());
    if (moveFocus) document.activeElement = other;
    if (panDuringClose !== undefined) {
        scroll.scrollLeft = panDuringClose;
        scroll.dispatchEvent(new Event('scroll'));
    }
    if (replace) {
        row.isConnected = owner.isConnected = owner.querySelector().isConnected = false;
        owner = newOwner();
        if (!moveFocus) document.activeElement = body;
        api.mountInvestmentHoldingsStockDetails();
    }
    animation?.dispatchEvent(new Event('finish'));
    assert.equal(state.activeInvestmentView, 'holdings');
    assert.equal(document.activeElement, moveFocus ? other : owner.querySelector());
    if (scrollAfterClose) {
        scroll.scrollTop = 292;
        scroll.scrollLeft = 260;
        scroll.dispatchEvent(new Event('scroll'));
    }
    notify?.([{type: 'childList', target: table, addedNodes: [], removedNodes: [row]}]);
    drain();
    if (split) assert.equal(scroll.clientHeight, 308);
    const result = {y: scroll.scrollTop, writes, outer: workspace.scrollTop};
    if (dx !== undefined) result.x = scroll.scrollLeft;
    return result;
}

for (const reduced of [false, true]) {
    for (const keyboard of [false, true]) {
        test(`collapse exposes only the focused anchor, reduced=${reduced}, keyboard=${keyboard}`, t => {
            assert.deepEqual(collapse(t, {reduced, keyboard}), {y: 502, writes: [-39], outer: 0});
        });
    }
    test(`no movement for a visible anchor over a partly covered row, reduced=${reduced}`, t => {
        assert.deepEqual(collapse(t, {reduced, dy: 9}), {y: 502, writes: [], outer: 0});
    });
    test(`closing a short table clamps the link into view, reduced=${reduced}`, t => {
        assert.deepEqual(collapse(t, {reduced, tail: 90}), {y: 244, writes: [], outer: 0});
    });
}
test('a refresh during collapse returns focus to the new ticker exactly once', t => {
    assert.deepEqual(collapse(t, {replace: true}), {y: 502, writes: [-39], outer: 0});
});
for (const replace of [false, true]) {
    test(`later focus wins during collapse, replacement=${replace}`, t => {
        assert.deepEqual(collapse(t, {moveFocus: true, replace}), {y: 541, writes: [], outer: 0});
    });
}
test('an outer scrollport can also obscure the focused anchor', t => {
    assert.deepEqual(collapse(t, {dy: 0, outer: 180}), {y: 493, writes: [], outer: 144});
});

for (const reduced of [false, true]) {
    for (const start of [298, 356, 493]) {
        test(`focused ticker after the split shrinks from 438 to 308, y=${start}, reduced=${reduced}`, t => {
            const actual = collapse(t, {reduced, split: true, dy: start - 493});
            assert.equal(actual.y, Math.max(start, 356));
            assert.deepEqual(actual.writes, start === 298 ? [58] : []);
        });
    }
    for (const dx of [0, 32, 33, 160, 266]) {
        test(`collapse checks ticker visibility after a pan to ${dx}, reduced=${reduced}`, t => {
            const actual = collapse(t, {reduced, dx, dy: 0});
            assert.equal(actual.y, 493);
            assert.equal(actual.x, dx >= 160 ? 32 : dx);
        });
    }
}
test('both axes are measured after the split releases its floor', t => {
    assert.deepEqual(collapse(t, {split: true, dy: -195, dx: 266}), {x: 32, y: 356, writes: [58], outer: 0});
});
test('a replacement link is revealed on both axes', t => {
    assert.deepEqual(collapse(t, {replace: true, dx: 266}), {x: 32, y: 502, writes: [-39], outer: 0});
});
for (const replace of [false, true]) {
    test(`newer focus prevents adjustments on either axis, replacement=${replace}`, t => {
        const actual = collapse(t, {replace, moveFocus: true, dx: 266, dy: -195, split: true});
        assert.deepEqual(actual, {x: 266, y: 298, writes: [], outer: 0});
    });
    test(`a later horizontal pan during collapse wins, replacement=${replace}`, t => {
        const actual = collapse(t, {replace, dx: 32, panDuringClose: 266});
        assert.deepEqual(actual, {x: 266, y: 502, writes: [-39], outer: 0});
    });
}
test('layout delivery after a new scroll cannot replay the focus correction', t => {
    const actual = collapse(t, {split: true, dy: -195, dx: 266, scrollAfterClose: true});
    assert.equal(actual.y, 292);
    assert.equal(actual.x, 260);
});
