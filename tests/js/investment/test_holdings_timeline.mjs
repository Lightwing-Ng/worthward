/* Calendar coordinates for paired Holdings charts. Code version: v1.1.0 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    holdingsCalendar,
    holdingsScaleType,
    holdingsTime,
    nearestHoldingsSample,
} from '../../../app/web/static/assets/js/investment/holdings-timeline.js';

test('exchange dates, midnight, minutes, and seconds share a wall-clock time base', () => {
    const midnight = Date.UTC(2028, 1, 29);
    assert.equal(holdingsTime('2028-02-29'), midnight);
    assert.equal(holdingsTime('2028-02-29 00:00'), midnight);
    assert.equal(holdingsTime('2028-02-29T00:00:01'), midnight + 1_000);
    assert.equal(holdingsTime('2028-02-29T09:30'), Date.UTC(2028, 1, 29, 9, 30));
    assert.equal(holdingsTime('2028-02-29 23:59:59'), holdingsTime('2028-03-01') - 1_000);
});

test('invalid or ambiguous labels cannot roll over to a different observation', () => {
    for (const label of [
        null, undefined, '', '2026-02-29', '2026-04-31', '2026-13-01', '2026-00-01', '2026-01-00',
        '2026-1-01', '2026-01-01 24:00', '2026-01-01T01:60', '2026-01-01 01:02:60',
        '2026-01-01T09:30:00Z', '2026-01-01 09:30-05:00',
    ]) assert.ok(Number.isNaN(holdingsTime(label)), String(label));
});

test('Friday to Monday spans three full calendar days across daylight saving time', () => {
    const equity = ['2026-03-06', '2026-03-09'].map(holdingsTime);
    const stock = ['2026-03-09', '2026-03-10'].map(holdingsTime);
    const calendar = holdingsCalendar([equity, stock]);
    assert.equal(calendar.end - calendar.start, 4 * 86_400_000);
    assert.deepEqual(calendar.dates, ['2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10']);
    assert.deepEqual(calendar.fractions, [0, 0.25, 0.5, 0.75, 1]);
    assert.deepEqual(holdingsCalendar([stock, equity]), calendar);
});

test('one chart or an unusable extent leaves the category axis in place', () => {
    for (const series of [[], [[1]], [[1], []], [undefined, [1]], [[NaN], [2]], [[1], [Infinity]], [[3, 2], [4, 1]]]) {
        assert.equal(holdingsCalendar(series), null);
    }
});

test('a shared intraday extent retains exact seconds even with one date label', () => {
    const start = holdingsTime('2027-01-02 00:00:01');
    const end = holdingsTime('2027-01-02 00:01:01');
    assert.deepEqual(holdingsCalendar([[start], [end]]), {
        start, end, dates: ['2027-01-02'], fractions: [0.5],
    });
});

test('nearest sample clamps outside the range and resolves a midpoint to the later sample', () => {
    const times = [100, 125, 725];
    assert.deepEqual(
        [0, 100, 125, 424, 425, 426, 900].map(target => nearestHoldingsSample(times, target)),
        [0, 0, 1, 1, 2, 2, 2],
    );
    assert.equal(nearestHoldingsSample([100], 200), 0);
});

function chartStub() {
    class CategoryScale {
        constructor(rawLabels) {
            this.chart = {data: {rawLabels}};
        }
        determineDataLimits() { this.max = this.chart.data.rawLabels.length - 1; }
        parse(label) { return this.chart.data.rawLabels.indexOf(label); }
        getPixelForDecimal(fraction) { return 20 + fraction * 400; }
        getDecimalForPixel(pixel) { return (pixel - 20) / 400; }
        getPixelForValue(index) { return this.getPixelForDecimal(index / this.max); }
        getValueForPixel(pixel) { return Math.round(this.getDecimalForPixel(pixel) * this.max); }
    }
    const scales = new Map([['category', CategoryScale]]);
    return {
        registry: {getScale: id => scales.get(id)},
        register(Scale) {
            assert.ok(!scales.has(Scale.id), 'Each scale should be registered once per Chart instance');
            scales.set(Scale.id, Scale);
        },
    };
}

function createAxis(labels) {
    const Chart = chartStub();
    const Scale = Chart.registry.getScale(holdingsScaleType(Chart));
    const axis = new Scale(labels);
    axis.determineDataLimits();
    return axis;
}

test('Chart.js registers the calendar once per registry and falls back without the scale API', () => {
    assert.equal(holdingsScaleType(undefined), 'category');
    assert.equal(holdingsScaleType({registry: {}}), 'category');
    for (const Chart of [chartStub(), chartStub()]) {
        assert.equal(holdingsScaleType(Chart), 'holdingsCalendar');
        assert.equal(holdingsScaleType(Chart), 'holdingsCalendar');
        assert.ok(Chart.registry.getScale('holdingsCalendar').prototype instanceof Chart.registry.getScale('category'));
    }
});

test('future weekend samples keep their indexes and align with daily data on either side', () => {
    const stock = createAxis(['2027-01-01', '2027-01-04', '2027-01-05']);
    const equity = createAxis(['2027-01-02 12:00', '2027-01-03', '2027-01-04']);
    const domain = holdingsCalendar([stock.observations, equity.observations]);
    stock.holdingsDomain = equity.holdingsDomain = domain;
    assert.equal(equity.getPixelForValue(0), 170);
    assert.equal(equity.getPixelForValue('2027-01-03'), 220);
    assert.equal(stock.getPixelForValue(1), 320);
    assert.equal(equity.getPixelForValue(2), stock.getPixelForValue(1));
    assert.equal(equity.getValueForPixel(220), 1);
    assert.equal(stock.getValueForPixel(169), 0);
    assert.equal(stock.getValueForPixel(171), 1);
    assert.ok(Number.isNaN(stock.getPixelForValue(3)));

    stock.holdingsDomain = holdingsCalendar([stock.observations]);
    assert.equal(stock.getPixelForValue(1), 220);
    assert.equal(stock.getValueForPixel(169), 1);
});

test('intraday pixels round-trip seconds and center a single shared timestamp', () => {
    const axis = createAxis(['2027-01-02 00:00', '2027-01-02 00:00:15', '2027-01-02 00:01']);
    const instant = createAxis(['2027-01-02 00:00:15']);
    axis.holdingsDomain = holdingsCalendar([axis.observations, instant.observations]);
    assert.equal(axis.getPixelForValue(1), 120);
    assert.equal(axis.getValueForPixel(120), 1);
    instant.holdingsDomain = holdingsCalendar([instant.observations, instant.observations]);
    assert.equal(instant.getPixelForValue(0), 220);
    assert.equal(instant.getValueForPixel(420), 0);
});

test('thinning labels on a long range leaves every source observation addressable', () => {
    const axis = createAxis(['2020-01-01', '2020-01-02', '2030-01-01']);
    const domain = holdingsCalendar([axis.observations, [holdingsTime('2028-02-29')]]);
    assert.equal(domain.dates[0], '2020-01-01');
    assert.equal(domain.dates.at(-1), '2030-01-01');
    assert.ok(domain.dates.length <= 513);
    assert.equal(domain.dates.length, domain.fractions.length);
    assert.ok(!domain.dates.includes('2020-01-02'));
    axis.holdingsDomain = domain;
    assert.equal(axis.getValueForPixel(axis.getPixelForValue(1)), 1);
});

test('a bad or out-of-order replacement series clears the previous calendar coordinates', () => {
    const axis = createAxis(['2026-06-01', '2026-06-02']);
    const original = axis.observations;
    assert.equal(original.length, 2);
    for (const labels of [['2026-06-01', 'invalid'], ['2026-06-02', '2026-06-01']]) {
        axis.chart.data.rawLabels = labels;
        axis.determineDataLimits();
        assert.deepEqual(axis.observations, []);
        assert.equal(holdingsCalendar([original, axis.observations]), null);
    }
});

test('regular daily updates share the portfolio date without losing the quote timestamp', () => {
    const axis = createAxis(['2027-01-01', '2027-01-04 11:47']);
    axis.chart.data.regularLiveDay = '2027-01-04';
    axis.determineDataLimits();
    assert.equal(axis.intraday, false);
    assert.equal(axis.observations.at(-1), holdingsTime('2027-01-04'));
    assert.equal(axis.chart.data.rawLabels.at(-1), '2027-01-04 11:47');
    delete axis.chart.data.regularLiveDay;
    axis.chart.data.rawLabels = ['2027-01-01', '2027-01-04', '2027-01-04 17:01'];
    axis.determineDataLimits();
    assert.equal(axis.observations.at(-1), holdingsTime('2027-01-04 17:01'));
    assert.equal(axis.intraday, false);
});

test('candle gaps use observation cadence and disappear on single-chart layouts', () => {
    const axis = createAxis(['2027-01-01 23:59', '2027-01-02 00:00', '2027-01-04 09:30']);
    const domain = holdingsCalendar([axis.observations, axis.observations]);
    axis.width = 500;
    assert.equal(axis.isCalendarGap(2), false);
    axis.holdingsDomain = domain;
    assert.equal(axis.intraday, true);
    assert.equal(axis.isCalendarGap(1), false);
    assert.equal(axis.isCalendarGap(2), true);
    assert.ok(axis.columnWidth < 1);
    assert.equal(holdingsCalendar([axis.observations, axis.observations], domain), domain);
});
