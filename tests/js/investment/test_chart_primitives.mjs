/* Shared chart geometry and date-label invariants. Code version: v1.0.0 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildPixelPaddedValueScale,
    createInvestmentDateAxisLabelPlugin,
    measureInvestmentValueAxisWidth,
} from '../../../app/web/static/assets/js/investment/chart-primitives.js';

test('value padding protects requested pixel distances without changing source bounds', () => {
    const scale = buildPixelPaddedValueScale([-50, 150], {
        height: 300, paddingTop: 20, paddingBottom: 10,
    });
    const pixelsPerValue = 300 / (scale.max - scale.min);
    assert.ok(Math.abs((scale.max - 150) * pixelsPerValue - 20) < 1e-9);
    assert.ok(Math.abs((-50 - scale.min) * pixelsPerValue - 10) < 1e-9);
    assert.equal(scale.rawMin, -50);
    assert.equal(scale.rawMax, 150);
    const resized = buildPixelPaddedValueScale([-50, 150], {
        height: 600, paddingTop: 20, paddingBottom: 10,
    });
    assert.ok(resized.max < scale.max);
    assert.ok(resized.min > scale.min);
});

test('empty and constant series remain finite without inventing a source range', () => {
    assert.deepEqual(buildPixelPaddedValueScale([NaN, Infinity]), {});
    for (const value of [0, -100, 100]) {
        const scale = buildPixelPaddedValueScale([value, value]);
        assert.ok(Number.isFinite(scale.min) && Number.isFinite(scale.max));
        assert.ok(scale.min < value && scale.max > value);
        assert.equal(scale.rawMin, scale.rawMax);
    }
});

test('value-axis sizing reserves the widest drawn label and badge, including a hidden peak', () => {
    const scale = {
        width: 20,
        ticks: [{label: ''}, {label: '900'}, {label: ''}],
        ctx: {save() {}, restore() {}, measureText: (text) => ({width: text.length * 6})},
    };
    assert.equal(measureInvestmentValueAxisWidth(scale, {
        extraLabels: ['1,234'], tickPadding: 8, badgePadding: 5,
    }), 43);
    assert.equal(measureInvestmentValueAxisWidth({...scale, ticks: []}), 20);
});

function createDrawingProbe() {
    const drawn = [];
    const chart = {
        width: 200,
        chartArea: {bottom: 100},
        scales: {x: {getPixelForValue: (index) => 20 + index * 60}},
        options: {plugins: {investmentXAxisLabels: {fontFamily: 'Test font', lineHeight: 11}}},
        ctx: {
            save() {}, restore() {},
            measureText: (text) => ({width: text.length * 5}),
            fillText(text, x, y) { drawn.push({text, x, y, align: this.textAlign}); },
        },
    };
    return {chart, drawn};
}

test('date rendering delegates collision selection and preserves shared edge alignment', () => {
    const {chart, drawn} = createDrawingProbe();
    let formatterCalls = 0;
    const plugin = createInvestmentDateAxisLabelPlugin({
        id: 'dates',
        getDates: () => ['a', 'b', 'c'],
        getDateLines: (date) => { formatterCalls += 1; return [date, '2026']; },
        getColor: () => '#111',
        axis: {layoutDateAxisTicks(options) {
            assert.equal(options.count, 3);
            assert.equal(options.boundsLeft, 0);
            assert.equal(options.boundsRight, 200);
            assert.equal(options.measureWidth(0), 20);
            assert.equal(options.getKey(0), 'a|2026');
            return [{index: 0, x: 0, align: 'left'}, {index: 2, x: 200, align: 'right'}];
        }},
    });
    plugin.afterDraw(chart);
    assert.equal(formatterCalls, 2);
    assert.deepEqual(drawn, [
        {text: 'a', x: 0, y: 100, align: 'left'},
        {text: '2026', x: 0, y: 111, align: 'left'},
        {text: 'c', x: 200, y: 100, align: 'right'},
        {text: '2026', x: 200, y: 111, align: 'right'},
    ]);
});

test('intraday date labels stay centered over their own session span', () => {
    const {chart, drawn} = createDrawingProbe();
    createInvestmentDateAxisLabelPlugin({
        id: 'sessions',
        getDates: () => ['a', 'b', 'c'],
        getColor: () => '#111',
        getCenteredTicks: () => [{firstIndex: 0, lastIndex: 2, labelIndex: 1, lines: ['3 Dec', '2026']}],
        axis: {layoutDateAxisTicks() { throw new Error('Session labels must retain their group.'); }},
    }).afterDraw(chart);
    assert.equal(drawn.length, 2);
    assert.equal(drawn[0].x, 80);
    assert.equal(drawn[0].align, 'center');
});
