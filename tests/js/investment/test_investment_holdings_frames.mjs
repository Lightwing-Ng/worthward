// Code version: v1.0.1
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {assertHoldingsFramesV9} from '../../e2e/investment/holdings-frame-assertions.mjs';

const box = (left, right, top, bottom) => ({
    left, right, top, bottom, width: right - left, clipLeft: 0, clipRight: 390,
});
const frame = {
    event: 'frame', width: 390, height: 568, x: 0, y: 493, max: 550, outer: 0, outerMax: 250,
    screen: [90, 568], inline: [8, 370], owner: 'TSLA', rowOwner: 'TSLA', count: 1,
    actual: 480, aria: ['480', '480', '980'], held: false, distinctPlots: true,
    row: box(10, 366, 90, 130), content: box(10, 366, 130, 420), actions: box(12, 364, 131, 170),
    overview: box(12, 364, 175, 410), priceHost: box(12, 188, 180, 400), chipsHost: box(188, 364, 180, 400),
    price: box(12, 188, 180, 400), chips: box(188, 364, 180, 400),
};
const pending = {event: 'viewport pending', requested: {width: 390, height: 568}, width: 768, height: 1230};
const check = {event: 'check', for: 'current', count: 2};
const resized = {...frame, width: 768, height: 1230};
const resize = {phase: 'resize', trusted: true};
const replay = (...tail) => assertHoldingsFramesV9([{phase: 'start'}, frame, frame, check, ...tail], 'TSLA');

test('a read during a viewport change requires a trusted resize and the matching first frame', () => {
    replay(pending, resize, resized, resized, check);
    assert.throws(() => replay(pending), /missing resize/);
    assert.throws(() => replay(pending, frame, resize, resized, resized, check), /before matching resize/);
    assert.throws(() => replay(pending, {...resize, trusted: false}, resized, resized, check), /matching resize frame/);
    assert.throws(() => replay(pending, resize, {...resized, width: 767}, resized, check), /matching resize frame/);
    assert.throws(() => replay({...pending, requested: resized}, resize, resized, resized, check), /matching resize frame/);
});

test('a read during a viewport change cannot replace a rendered frame or hide a bad first layout', () => {
    assert.throws(() => replay(pending, resize, resized, check), /missing frames/);
    assert.throws(() => replay(pending, resize, {...resized, actual: 474}, resized, check), /resize actual/);
    assert.throws(() => replay(pending, resize, {...resized, row: box(10, 366, 96, 136)}, resized, check), /resize rowtop/);
});

// Exercise the actual in-page checkpoint with independent animation and delivery clocks.
function checkpoint(deliver) {
    const source = readFileSync(new URL('../../e2e/investment/holdings-interactions.mjs', import.meta.url), 'utf8');
    const start = source.indexOf('async check(phase, expected) {');
    const end = source.indexOf('finish() {', start);
    assert.ok(start >= 0 && end > start);
    let ticks = 0;
    const context = {
        current: {phase: 'press'}, count: 0, events: [],
        performance: {now: () => ticks * 100},
        requestAnimationFrame(callback) {
            deliver(++ticks, context);
            callback();
        },
    };
    const recorder = runInNewContext('({' + source.slice(start, end) + '})', context);
    return recorder.check('press', {}).then(() => context.events);
}

test('a late second posted read completes the same press without reducing its sample count', async () => {
    const events = await checkpoint((tick, state) => {
        if (tick === 2 || tick === 5) state.count++;
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].count, 2);
    assert.equal(events[0].t, 500);
});

test('missing reads and a replacement press cannot satisfy an earlier checkpoint', async () => {
    await assert.rejects(checkpoint((_, state) => { state.count = 1; }), /Missing Holdings frame samples/);
    await assert.rejects(checkpoint((tick, state) => {
        if (tick === 4) {
            state.current = {phase: 'press'};
            state.count = 2;
        }
    }), /input changed while sampling/);
});
