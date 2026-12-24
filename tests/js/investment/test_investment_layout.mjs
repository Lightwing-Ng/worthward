/* Tests for shared workspace split-layout calculations. Code version: v1.3.3 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    INVESTMENT_LAYOUT_MODULE_VERSION,
    getInvestmentTableViewport,
    revealInvestmentHoldingRow,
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
