/* Shared calendar geometry for the two open Holdings charts. Code version: v1.0.0 */

const DAY = 86_400_000;
const SCALE = 'holdingsCalendar';
const registered = new WeakSet();

// The supplied dates and times already use the exchange's wall clock. UTC
// arithmetic keeps each civil day the same width across client time zones.
export function holdingsTime(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(value));
    if (!match) return NaN;
    const [, year, month, day, hour = '0', minute = '0', second = '0'] = match;
    const time = Date.UTC(+year, month - 1, +day, +hour, +minute, +second);
    const date = new Date(time);
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === +day
        && +hour < 24 && +minute < 60 && +second < 60 ? time : NaN;
}

export function holdingsCalendar(series, previous) {
    if (series.length !== 2 || series.some((times) => !times?.length)) return null;
    const start = Math.min(...series.map((times) => times[0]));
    const end = Math.max(...series.map((times) => times.at(-1)));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
    if (previous?.start === start && previous.end === end) return previous;
    const firstDay = Math.floor(start / DAY);
    const lastDay = Math.floor(end / DAY);
    // Only these candidates are sampled. Every real observation keeps its own coordinate.
    const stride = Math.max(1, Math.ceil((lastDay - firstDay) / 512));
    const dates = [];
    const fractions = [];
    for (let day = firstDay; ; day = Math.min(day + stride, lastDay)) {
        dates.push(new Date(day * DAY).toISOString().slice(0, 10));
        const time = day === firstDay ? start : day === lastDay ? end : day * DAY;
        fractions.push(firstDay === lastDay ? 0.5 : (time - start) / (end - start));
        if (day === lastDay) break;
    }
    return {start, end, dates, fractions};
}

export function nearestHoldingsSample(times, target) {
    let low = 0;
    let high = times.length - 1;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (times[middle] < target) low = middle + 1;
        else high = middle;
    }
    return low && target - times[low - 1] < times[low] - target ? low - 1 : low;
}

// Keep Chart.js data indexes intact for cost lots, trade markers, and tooltips.
// A single chart retains the normal category scale, including its session gaps.
export function holdingsScaleType(Chart) {
    if (!Chart?.registry?.getScale || !Chart.register) return 'category';
    if (registered.has(Chart)) return SCALE;
    class HoldingsCalendarScale extends Chart.registry.getScale('category') {
        static id = SCALE;
        determineDataLimits() {
            super.determineDataLimits();
            const {rawLabels = [], regularLiveDay} = this.chart.data;
            const times = rawLabels.map(holdingsTime);
            // A regular-session live price belongs to the same daily slot as
            // its valuation. Preserve a separate extended-hours observation
            // after an existing close and never truncate the tooltip timestamp.
            if (regularLiveDay && times.length) {
                const day = holdingsTime(regularLiveDay);
                if (day > (times.at(-2) ?? -Infinity)) times[times.length - 1] = day;
            }
            this.observations = times.every((t, i) => Number.isFinite(t) && (!i || t >= times[i - 1]))
                ? times : [];
            this.intraday = !regularLiveDay && rawLabels.some((label, i) => (
                String(label).length > 10 && (rawLabels.length === 1 || i < rawLabels.length - 1)
            ));
            this.interval = this.observations.reduce((step, time, i) => {
                const delta = time - times[i - 1];
                return delta > 0 ? Math.min(step, delta) : step;
            }, Infinity);
        }
        isCalendarGap(index) {
            return Boolean(this.holdingsDomain)
                && this.observations[index] - this.observations[index - 1] > Math.min(DAY, this.interval * 1.5);
        }
        get columnWidth() {
            const domain = this.holdingsDomain;
            if (!domain || domain.start === domain.end || !Number.isFinite(this.interval)) return null;
            return this.width * this.interval / (domain.end - domain.start);
        }
        getPixelForValue(value) {
            const domain = this.holdingsDomain;
            if (!domain) return super.getPixelForValue(value);
            const index = typeof value === 'number' ? value : this.parse(value);
            const time = this.observations[index];
            if (!Number.isFinite(time)) return NaN;
            return this.getPixelForDecimal(domain.end === domain.start ? 0.5
                : (time - domain.start) / (domain.end - domain.start));
        }
        getValueForPixel(pixel) {
            const domain = this.holdingsDomain;
            if (!domain) return super.getValueForPixel(pixel);
            const time = domain.start + this.getDecimalForPixel(pixel) * (domain.end - domain.start);
            return nearestHoldingsSample(this.observations, time);
        }
    }
    Chart.register(HoldingsCalendarScale);
    registered.add(Chart);
    return SCALE;
}
