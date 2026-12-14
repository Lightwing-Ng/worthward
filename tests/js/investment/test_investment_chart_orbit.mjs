/* Investment donut animation regressions. Code version: v1.0.0 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    getInvestmentDonutOrbitAnimationState,
    syncInvestmentDonutOrbitLogos,
} from '../../../app/web/static/assets/js/investment/chart-orbit.js';

function createOrbit(t, {motion = false} = {}) {
    let now = 0;
    let frame = null;
    let diameter = 120;
    class Element {
        children = [];
        isConnected = true;
        dataset = {};
        classList = {add() {}, remove() {}};
        writes = 0;
        style = {setProperty: () => { this.writes += 1; }};
        closest() { return this; }
        querySelector() { return {getBoundingClientRect: () => ({width: diameter, height: diameter})}; }
        querySelectorAll() { return this.children.filter((child) => child.isConnected); }
        appendChild(child) { this.children.push(child); }
        remove() { this.isConnected = false; }
    }
    class Image extends Element {
        sources = [];
        getAttribute(name) { return name === 'src' ? this.sources.at(-1) : null; }
        get src() { return new URL(this.getAttribute('src'), 'https://example.test').href; }
        set src(value) { this.sources.push(value); }
    }
    const windowRef = {
        requestAnimationFrame(callback) {
            frame = callback;
            return 1;
        },
    };
    if (motion) {
        windowRef.WorthwardMotion = {scheduler: {
            frame(key, step) {
                const tick = (time, reduced) => {
                    if (step(time, reduced)) frame = tick;
                };
                frame = tick;
                return () => { frame = null; };
            },
        }};
    }
    const globals = {
        HTMLElement: Element, HTMLImageElement: Image, window: windowRef,
        document: {createElement: () => new Image()},
        getComputedStyle: () => ({getPropertyValue: () => ''}),
    };
    for (const [name, value] of Object.entries(globals)) {
        const original = Object.getOwnPropertyDescriptor(globalThis, name);
        t.after(() => {
            if (original) Object.defineProperty(globalThis, name, original);
            else delete globalThis[name];
        });
        globalThis[name] = value;
    }
    t.mock.method(performance, 'now', () => now);
    const layer = new Element();
    return {
        sync(angle, url = '/B.svg') {
            const items = [{ticker: 'A', midAngle: 10, logoUrl: '/A.svg'}];
            if (angle !== null) items.push({ticker: 'B', midAngle: angle, logoUrl: url});
            syncInvestmentDonutOrbitLogos(layer, items);
        },
        tick(time, reduced = false) {
            now = time;
            const callback = frame;
            frame = null;
            callback?.(now, reduced);
        },
        pending: () => frame !== null,
        resize(size) { diameter = size; },
        entry: (ticker) => getInvestmentDonutOrbitAnimationState(layer).logos.get(ticker),
    };
}

for (const motion of [false, true]) {
    test(`staggered logos finish independently with ${motion ? 'Motion Core' : 'requestAnimationFrame'}`, (t) => {
        const orbit = createOrbit(t, {motion});
        orbit.sync(170);
        orbit.tick(160);
        orbit.sync(200);
        orbit.tick(560);
        const settledWrites = orbit.entry('A').element.writes;
        assert.equal(orbit.pending(), true);
        orbit.tick(720);
        assert.equal(orbit.pending(), false);
        assert.equal(orbit.entry('A').element.writes, settledWrites);
        assert.equal(orbit.entry('B').currentAngle, 200);
    });
}

test('unchanged relative URLs are assigned once and replacement URLs still load', (t) => {
    const orbit = createOrbit(t);
    orbit.sync(170);
    orbit.tick(560);
    orbit.sync(170);
    orbit.sync(170, '/B.svg?v=2');
    assert.deepEqual(orbit.entry('A').element.sources, ['/A.svg']);
    assert.deepEqual(orbit.entry('B').element.sources, ['/B.svg', '/B.svg?v=2']);
    assert.equal(orbit.pending(), false);
});

test('repeated targets keep their original deadlines, including exits', (t) => {
    const orbit = createOrbit(t);
    orbit.sync(170);
    orbit.tick(560);
    orbit.sync(200);
    orbit.tick(840);
    orbit.sync(200);
    orbit.tick(1120);
    assert.equal(orbit.entry('B').currentAngle, 200);
    orbit.sync(null);
    orbit.tick(1200);
    orbit.sync(null);
    orbit.tick(1280);
    assert.equal(orbit.entry('B'), undefined);
    assert.equal(orbit.pending(), false);
});

test('a returning logo interrupts its exit and settles on a reduced-motion frame', (t) => {
    const orbit = createOrbit(t, {motion: true});
    orbit.sync(170);
    orbit.tick(10, true);
    orbit.sync(null);
    orbit.tick(90);
    orbit.sync(220);
    orbit.tick(100, true);
    assert.equal(orbit.entry('B').currentAngle, 220);
    assert.equal(orbit.entry('B').currentOpacity, 1);
    assert.equal(orbit.pending(), false);
});

test('settled logos follow a resized orbit without restarting animation', (t) => {
    const orbit = createOrbit(t);
    orbit.sync(170);
    orbit.tick(560);
    const logo = orbit.entry('A').element;
    const settledWrites = logo.writes;
    orbit.resize(160);
    orbit.sync(170);
    assert.ok(logo.writes > settledWrites);
    assert.equal(orbit.pending(), false);
});
