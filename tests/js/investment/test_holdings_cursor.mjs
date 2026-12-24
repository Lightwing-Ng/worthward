/* Linked Holdings cursor behavior. Code version: v1.0.0 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
    holdingsCursorAt,
    holdingsCursorTime,
    holdingsPointerHandlers,
    setHoldingsPeer,
} from '../../../app/web/static/assets/js/investment/holdings-cursor.js';
import {holdingsCalendar, holdingsTime} from '../../../app/web/static/assets/js/investment/holdings-timeline.js';

function plots(a, b) {
    const series = [a.map(holdingsTime), b.map(holdingsTime)];
    const domain = holdingsCalendar(series);
    return series.map((observations, i) => {
        const width = i === 0 ? 300 : 600;
        const data = observations.map(() => ({skip: false}));
        const x = {
            width, observations, holdingsDomain: domain,
            intraday: observations.some((value) => value % 86_400_000 !== 0),
            getDecimalForPixel: (px) => px / width,
            getPixelForDecimal: (fraction) => fraction * width,
        };
        return {
            scales: {x}, width, height: 80,
            chartArea: {left: 0, right: width, top: 0, bottom: 80},
            canvas: {
                isConnected: true,
                getBoundingClientRect: () => ({left: 30, top: i * 100, height: 80, width: 300}),
            },
            getDatasetMeta: () => ({data}),
            draw() {},
        };
    });
}

test('weekend cursors use the last available close, including when the next quote is closer', () => {
    const [equity, price] = plots(['2027-01-01', '2027-01-03', '2027-01-04'], ['2027-01-01', '2027-01-04']);
    const time = holdingsCursorTime(price.scales.x, equity.scales.x, 402);
    assert.equal(time, holdingsTime('2027-01-03'));
    const a = holdingsCursorAt(equity, time, true);
    const b = holdingsCursorAt(price, time, false);
    assert.equal(a.index, 1);
    assert.equal(a.asOf, false);
    assert.equal(b.index, 0);
    assert.equal(b.asOf, true);
    assert.equal(a.x, b.x / 2);
    price.getDatasetMeta(0).data[0].skip = true;
    assert.equal(holdingsCursorAt(price, time, false).index, -1);
});

test('a new Saturday midnight observation is hoverable without a weekday or session assumption', () => {
    const [equity, price] = plots(
        ['2027-01-01 23:59', '2027-01-02 00:02'],
        ['2027-01-02 00:00', '2027-01-02 00:02'],
    );
    const time = holdingsCursorTime(equity.scales.x, price.scales.x, 100);
    assert.equal(time, holdingsTime('2027-01-02 00:00'));
    assert.equal(holdingsCursorAt(price, time, true).asOf, false);
    assert.equal(holdingsCursorAt(equity, time, false).asOf, true);
    assert.equal(holdingsCursorAt(price, time - 1_000, true).index, -1);
});

test('one frame drives both local renderers, then unpairing clears both without forwarding later input', () => {
    const dates = ['2027-01-01', '2027-01-04'];
    const [a, b] = plots(dates, dates);
    const events = [];
    const bind = (chart, key) => holdingsPointerHandlers(chart,
        () => events.push(key), () => events.push('-' + key));
    const top = bind(a, 'a');
    bind(b, 'b');
    setHoldingsPeer(a, b);
    setHoldingsPeer(b, a);
    top.onHover({clientX: 130, clientY: 35});
    top.onHover({clientX: 131, clientY: 35});
    assert.deepEqual(events, ['a', 'b']);
    assert.equal(a.$holdingsCursor.mirrored, false);
    assert.equal(b.$holdingsCursor.mirrored, true);
    setHoldingsPeer(b, null);
    assert.deepEqual(events, ['a', 'b', '-b', '-a']);
    assert.equal(a.$holdingsCursor, null);
    assert.equal(b.$holdingsCursor, null);
    top.onHover({clientX: 130, clientY: 35});
    assert.deepEqual(events.slice(4), ['a']);
});
