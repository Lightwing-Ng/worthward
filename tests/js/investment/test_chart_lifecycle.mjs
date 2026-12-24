/* Code version: v1.0.0 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    attachInvestmentChartLifecycle,
    investmentChartLifecyclePlugin,
} from '../../../app/web/static/assets/js/investment/chart-lifecycle.js';

function createLifecycleEnvironment({observer = true} = {}) {
    class Element extends EventTarget {
        listeners = [];

        addEventListener(type, listener, options) {
            this.listeners.push({type, listener, options});
            super.addEventListener(type, listener, options);
        }
    }
    const windowRef = new Element();
    const frames = new Map();
    const timers = new Map();
    const observers = [];
    let serial = 0;
    Object.assign(windowRef, {
        Element,
        AbortController,
        requestAnimationFrame(callback) {
            frames.set(++serial, callback);
            return serial;
        },
        cancelAnimationFrame(id) { frames.delete(id); },
        setTimeout(callback, delay) {
            timers.set(++serial, {callback, delay});
            return serial;
        },
        clearTimeout(id) { timers.delete(id); },
    });
    if (observer) {
        windowRef.ResizeObserver = class {
            targets = [];
            disconnected = false;

            constructor(callback) {
                this.callback = callback;
                observers.push(this);
            }

            observe(target) { this.targets.push(target); }
            disconnect() { this.disconnected = true; }
        };
    }
    const canvas = new Element();
    return {
        windowRef,
        canvas,
        chart: {canvas},
        frames,
        timers,
        observers,
        flushFrames() {
            const callbacks = [...frames.values()];
            frames.clear();
            callbacks.forEach((callback) => callback());
        },
        flushTimers() {
            const callbacks = [...timers.values()];
            timers.clear();
            callbacks.forEach(({callback}) => callback());
        },
    };
}

function dispatch(target, type, properties = {}) {
    target.dispatchEvent(Object.assign(new Event(type), properties));
}

test('coalesces hover to the latest pointer and cancels a pending hover on leave', () => {
    const environment = createLifecycleEnvironment();
    const {windowRef, chart, canvas, frames} = environment;
    const pointers = [];
    let leaves = 0;
    const lifecycle = attachInvestmentChartLifecycle(chart, {
        windowRef,
        onHover: (pointer) => pointers.push(pointer),
        onLeave: () => { leaves += 1; },
    });
    dispatch(canvas, 'mousemove', {clientX: 10, clientY: 20});
    dispatch(canvas, 'mousemove', {clientX: 30, clientY: 40});
    assert.equal(frames.size, 1);
    assert.equal(lifecycle.hasPendingHover(), true);
    environment.flushFrames();
    assert.deepEqual(pointers, [{clientX: 30, clientY: 40}]);
    assert.equal(lifecycle.hasPendingHover(), false);
    dispatch(canvas, 'mousemove', {clientX: 50, clientY: 60});
    dispatch(canvas, 'mouseleave');
    environment.flushFrames();
    assert.equal(pointers.length, 1);
    assert.equal(leaves, 1);
    lifecycle.dispose();
});

test('dismisses hover only for accepted captured scroll events', () => {
    const environment = createLifecycleEnvironment();
    const {windowRef, chart, canvas} = environment;
    const scrollTarget = new windowRef.Element();
    let leaves = 0;
    const lifecycle = attachInvestmentChartLifecycle(chart, {
        windowRef,
        onHover: () => assert.fail('The accepted scroll must cancel the hover frame.'),
        onLeave: () => { leaves += 1; },
        scrollTarget,
        shouldClearOnScroll: (event) => event.accepted,
    });
    const listener = scrollTarget.listeners.find(({type}) => type === 'scroll');
    assert.equal(listener.options.capture, true);
    assert.equal(listener.options.passive, true);
    dispatch(canvas, 'mousemove', {clientX: 1, clientY: 2});
    dispatch(scrollTarget, 'scroll', {accepted: false});
    assert.equal(lifecycle.hasPendingHover(), true);
    assert.equal(leaves, 0);
    dispatch(scrollTarget, 'scroll', {accepted: true});
    assert.equal(lifecycle.hasPendingHover(), false);
    assert.equal(leaves, 1);
    environment.flushFrames();
    lifecycle.dispose();
    dispatch(scrollTarget, 'scroll', {accepted: true});
    assert.equal(leaves, 1);
});

test('refreshes scrolled geometry independently of hover and cancels it on destruction', () => {
    const environment = createLifecycleEnvironment();
    const {windowRef, chart, frames} = environment;
    const positions = [];
    let viewportTop = 10;
    attachInvestmentChartLifecycle(chart, {
        windowRef,
        scrollTarget: windowRef,
        shouldClearOnScroll: () => false,
        onLeave: () => assert.fail('A geometry refresh must not dismiss an unrelated hover.'),
        onScroll: () => positions.push(viewportTop),
    });
    dispatch(windowRef, 'scroll');
    viewportTop = 30;
    dispatch(windowRef, 'scroll');
    assert.equal(frames.size, 1);
    environment.flushFrames();
    assert.deepEqual(positions, [30]);

    dispatch(windowRef, 'scroll');
    const staleCallbacks = [...frames.values()];
    investmentChartLifecyclePlugin.afterDestroy(chart);
    assert.equal(frames.size, 0);
    staleCallbacks.forEach((callback) => callback());
    dispatch(windowRef, 'scroll');
    environment.flushFrames();
    assert.deepEqual(positions, [30]);
});

test('coalesces observed resize and settle work and releases everything on chart destruction', () => {
    const environment = createLifecycleEnvironment();
    const {windowRef, chart, canvas, frames, timers, observers} = environment;
    const host = new windowRef.Element();
    let resizes = 0;
    let hovers = 0;
    let leaves = 0;
    const lifecycle = attachInvestmentChartLifecycle(chart, {
        windowRef,
        onHover: () => { hovers += 1; },
        onLeave: () => { leaves += 1; },
        onResize: () => { resizes += 1; },
        resizeTargets: [canvas, host, canvas, null, {}],
        settleMs: 200,
    });
    assert.deepEqual(observers[0].targets, [canvas, host]);
    assert.equal(frames.size, 1);
    assert.equal(timers.size, 1);
    observers[0].callback();
    lifecycle.scheduleResize();
    assert.equal(frames.size, 1);
    assert.equal(timers.size, 1);
    environment.flushFrames();
    assert.equal(resizes, 1);
    environment.flushTimers();
    assert.equal(frames.size, 1);
    environment.flushFrames();
    assert.equal(resizes, 2);
    assert.equal(timers.size, 0);

    lifecycle.scheduleResize();
    dispatch(canvas, 'mousemove', {clientX: 3, clientY: 4});
    const staleCallbacks = [...frames.values()];
    chart.canvas = null;
    investmentChartLifecyclePlugin.afterDestroy(chart);
    lifecycle.dispose();
    assert.equal(observers[0].disconnected, true);
    assert.equal(frames.size, 0);
    assert.equal(timers.size, 0);
    assert.equal(lifecycle.hasPendingHover(), false);
    staleCallbacks.forEach((callback) => callback());
    observers[0].callback();
    dispatch(canvas, 'mousemove', {clientX: 5, clientY: 6});
    dispatch(canvas, 'mouseleave');
    lifecycle.scheduleResize();
    environment.flushFrames();
    environment.flushTimers();
    assert.deepEqual({resizes, hovers, leaves}, {resizes: 2, hovers: 0, leaves: 0});
    assert.equal(frames.size, 0);
});

test('releases the window resize fallback and replaces an existing chart binding', () => {
    const environment = createLifecycleEnvironment({observer: false});
    const {windowRef, chart, canvas, frames} = environment;
    let oldHovers = 0;
    let newHovers = 0;
    let resizes = 0;
    attachInvestmentChartLifecycle(chart, {
        windowRef,
        onHover: () => { oldHovers += 1; },
        onResize: () => { resizes += 1; },
    });
    environment.flushFrames();
    assert.equal(resizes, 1);
    dispatch(windowRef, 'resize');
    dispatch(canvas, 'mousemove', {clientX: 7, clientY: 8});
    const replacement = attachInvestmentChartLifecycle(chart, {
        windowRef,
        onHover: () => { newHovers += 1; },
    });
    assert.equal(frames.size, 0);
    dispatch(windowRef, 'resize');
    dispatch(canvas, 'mousemove', {clientX: 9, clientY: 10});
    environment.flushFrames();
    assert.deepEqual({oldHovers, newHovers, resizes}, {oldHovers: 0, newHovers: 1, resizes: 1});
    replacement.dispose();
    dispatch(windowRef, 'resize');
    assert.equal(frames.size, 0);
});
