/* Tests for shared workspace split-layout calculations. Code version: v1.3.6 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    INVESTMENT_LAYOUT_MODULE_VERSION,
    getInvestmentTableViewport,
    revealInvestmentHoldingRow,
    settleInvestmentHoldingRow,
    trackInvestmentHoldingPosition,
    resolveInvestmentOverviewHeight,
    resolveInvestmentTrackRange,
} from '../../../app/web/static/assets/js/investment/layout.js';
import {createInvestmentShareLinkedHoverRuntime} from '../../../app/web/static/assets/js/investment/runtime/share-linked-hover.js';

test('module exposes a semantic cache-busting version', () => {
    assert.match(INVESTMENT_LAYOUT_MODULE_VERSION, /^v\d+\.\d+\.\d+$/);
});

const box = (top, bottom) => ({getBoundingClientRect: () => ({top, bottom}), offsetTop: top});

function tableScroll(headerBottom) {
    return {
        ...box(98, 416),
        clientTop: 2,
        clientHeight: 300,
        parentElement: {querySelector: () => box(100, headerBottom)},
    };
}

test('an expanded Holdings header reduces the readable area without moving the bottom edge', () => {
    const scroll = tableScroll(160);
    assert.deepEqual(getInvestmentTableViewport(scroll), {top: 160, bottom: 400, height: 240});
    scroll.parentElement.querySelector = () => box(100, 225);
    assert.deepEqual(getInvestmentTableViewport(scroll), {top: 225, bottom: 400, height: 175});
    const moves = [];
    scroll.scrollBy = (move) => moves.push(move);
    revealInvestmentHoldingRow(scroll, box(210, 250), box(250, 390));
    revealInvestmentHoldingRow(scroll, box(255, 295), box(295, 470));
    revealInvestmentHoldingRow(scroll, box(260, 300), box(300, 400));
    assert.deepEqual(moves, [{top: -15, behavior: 'instant'}, {top: 30, behavior: 'instant'}]);
});

test('only the current disclosure can continue its own vertical positioning', () => {
    const moves = [];
    const scroll = {
        ...tableScroll(160),
        scrollTop: 0,
        addEventListener() {},
        scrollBy({top}) {
            moves.push(top);
            this.scrollTop += top;
        },
    };
    const detail = {...box(295, 470), previousElementSibling: box(255, 295), isConnected: true};
    trackInvestmentHoldingPosition(scroll, detail);
    settleInvestmentHoldingRow(scroll, detail);
    scroll.scrollLeft = 20;
    settleInvestmentHoldingRow(scroll, detail, box(295, 410));
    assert.deepEqual(moves, [70, 10]);

    scroll.scrollTop = 120;
    settleInvestmentHoldingRow(scroll, detail);
    scroll.scrollTop = 80;
    settleInvestmentHoldingRow(scroll, detail);
    assert.deepEqual(moves, [70, 10]);

    const reopened = {...detail};
    trackInvestmentHoldingPosition(scroll, reopened);
    settleInvestmentHoldingRow(scroll, reopened);
    reopened.isConnected = false;
    settleInvestmentHoldingRow(scroll, reopened);
    assert.deepEqual(moves, [70, 10, 70]);
});

test('a shrinking startup header returns only the outer travel consumed by the current disclosure', () => {
    const workspace = Object.assign(new EventTarget(), box(0, 300), {
        clientTop: 0, clientHeight: 300, scrollTop: 24, scrollHeight: 600,
        scrollBy({top}) { this.scrollTop += top; },
    });
    const scroll = Object.assign(new EventTarget(), tableScroll(160), {
        scrollTop: 0, scrollHeight: 600,
        closest: () => workspace,
        scrollBy({top}) { this.scrollTop += top; },
    });
    const detail = {...box(255, 360), previousElementSibling: box(215, 255), isConnected: true};
    trackInvestmentHoldingPosition(scroll, detail);
    settleInvestmentHoldingRow(scroll, detail);
    assert.equal(workspace.scrollTop, 84);
    settleInvestmentHoldingRow(scroll, detail, box(255, 270));
    assert.equal(workspace.scrollTop, 84, 'desktop does not return the provisional offset');
    settleInvestmentHoldingRow(scroll, detail, box(255, 270), {stacked: true});
    assert.equal(workspace.scrollTop, 54);
    settleInvestmentHoldingRow(scroll, detail, box(228, 250), {stacked: true});
    assert.equal(workspace.scrollTop, 24);
    workspace.scrollTop = 33;
    settleInvestmentHoldingRow(scroll, detail);
    assert.equal(workspace.scrollTop, 33);
});

test('a temporary scroll clamp preserves positioning, but an independent scroll relinquishes it', () => {
    const detail = {...box(295, 470), previousElementSibling: box(255, 295), isConnected: true};
    const scroll = Object.assign(new EventTarget(), tableScroll(160), {
        scrollHeight: 600,
        scrollTop: 180,
        querySelector: () => detail,
        scrollBy({top}) { this.scrollTop += top; },
    });
    const move = (height, top) => {
        scroll.scrollHeight = height;
        scroll.scrollTop = top;
        scroll.dispatchEvent(new Event('scroll'));
    };
    trackInvestmentHoldingPosition(scroll, detail);
    move(400, 100);
    move(300, 0);
    scroll.scrollHeight = 600;
    settleInvestmentHoldingRow(scroll, detail);
    assert.equal(scroll.scrollTop, 70);

    // Moving off the previous top, even briefly, must survive a later clamp and rebound.
    move(600, 150);
    move(370, 70);
    scroll.scrollHeight = 600;
    settleInvestmentHoldingRow(scroll, detail);
    assert.equal(scroll.scrollTop, 70);
});

test('linked history reveals covered rows and leaves visible groups in place', (t) => {
    const previous = globalThis.HTMLElement;
    t.after(() => {
        if (previous === undefined) delete globalThis.HTMLElement;
        else globalThis.HTMLElement = previous;
    });
    globalThis.HTMLElement = class {};
    const moves = [];
    const scroll = Object.assign(new HTMLElement(), tableScroll(150), {
        dataset: {investmentScrollIntentBound: '1'},
        scrollTop: 100,
        scrollTo: (move) => moves.push(move),
    });
    const runtime = createInvestmentShareLinkedHoverRuntime({
        investmentHistorySurface: {querySelector: () => scroll},
        investmentScrollIntentState: {},
    });
    runtime.scrollInvestmentHistoryRowsIntoView([box(125, 165)], 'auto');
    runtime.scrollInvestmentHistoryRowsIntoView([box(300, 340), box(205, 245)]);
    runtime.scrollInvestmentHistoryRowsIntoView([box(365, 405), box(325, 365)]);
    assert.deepEqual(moves, [{top: 55, behavior: 'auto'}, {top: 255, behavior: 'smooth'}]);
});

test('track range reserves both desired minimums when space permits', () => {
    assert.deepEqual(resolveInvestmentTrackRange({
        availableHeight: 700,
        baselineMinimum: 132,
        desiredOverviewMinimum: 300,
        desiredHistoryMinimum: 220,
    }), {
        minimum: 300,
        layoutMinimum: 300,
        maximum: 480,
        historyMinimum: 220,
    });
});

test('track range proportionally compresses extra minimum height in constrained viewports', () => {
    const range = resolveInvestmentTrackRange({
        availableHeight: 400,
        baselineMinimum: 132,
        desiredOverviewMinimum: 300,
        desiredHistoryMinimum: 220,
    });
    assert.equal(Math.round(range.minimum + range.historyMinimum), 400);
    assert.ok(range.minimum >= 132);
    assert.ok(range.historyMinimum >= 132);
});

test('preferOverviewMinimum keeps the overview budget when history also wants extra space', () => {
    const constrained = {
        availableHeight: 650,
        baselineMinimum: 132,
        desiredOverviewMinimum: 441,
        desiredHistoryMinimum: 306,
    };
    const compressed = resolveInvestmentTrackRange(constrained);
    assert.equal(Math.round(compressed.minimum), 379);
    assert.equal(Math.round(compressed.layoutMinimum), 379);
    const range = resolveInvestmentTrackRange({
        ...constrained,
        preferOverviewMinimum: true,
    });
    assert.equal(range.minimum, 441);
    assert.equal(Math.round(range.layoutMinimum), 379);
    assert.equal(range.historyMinimum, 132);
    assert.equal(range.maximum, 518);
});

test('preferHistoryMinimum protects a detail surface from the resizer endpoint', () => {
    const range = resolveInvestmentTrackRange({
        availableHeight: 650,
        baselineMinimum: 132,
        desiredOverviewMinimum: 441,
        desiredHistoryMinimum: 306,
        preferHistoryMinimum: true,
    });
    assert.deepEqual(range, {
        minimum: 344,
        layoutMinimum: 344,
        maximum: 344,
        historyMinimum: 306,
    });
});

test('overview height clamps ratios to the measured range', () => {
    const range = {minimum: 250, maximum: 500};
    assert.equal(resolveInvestmentOverviewHeight(800, 0.2, range), 250);
    assert.equal(resolveInvestmentOverviewHeight(800, 0.9, range), 500);
    assert.equal(resolveInvestmentOverviewHeight(800, 0.5, range), 400);
});
