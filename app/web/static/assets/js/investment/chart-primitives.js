/**
 * Shared rendering primitives for the portfolio and ticker charts.
 *
 * Code version: v1.1.0
 */

export function hideInvestmentChartTooltip(dataAttribute) {
    document.querySelector(`[${dataAttribute}="1"]`)?.classList.remove('is-visible');
}

export function getOrCreateInvestmentChartTooltip(dataAttribute) {
    const existing = document.querySelector(`[${dataAttribute}="1"]`);
    if (existing) return existing;

    const tooltip = document.createElement('div');
    tooltip.className = 'chart-tooltip';
    tooltip.setAttribute(dataAttribute, '1');
    tooltip.style.position = 'fixed';
    tooltip.style.left = '0px';
    tooltip.style.top = '0px';
    tooltip.innerHTML = '<p class="chart-tooltip-date"></p><div class="chart-tooltip-list"></div>';
    document.body.appendChild(tooltip);
    return tooltip;
}

export function renderInvestmentChartTooltipRows(list, rows) {
    if (!list) return;
    while (list.children.length > rows.length) list.lastElementChild.remove();
    rows.forEach(({pnlKey, color, label, formattedValue, value, valueClass}, index) => {
        let element = list.children[index];
        if (!element) {
            element = document.createElement('div');
            element.className = 'chart-tooltip-row';
            element.innerHTML = '<span class="chart-tooltip-dot" aria-hidden="true"></span>'
                + '<span aria-hidden="true"></span><span class="chart-tooltip-label"></span>'
                + '<span class="chart-tooltip-value"></span>';
            list.appendChild(element);
        }
        const [dot, , labelElement, valueElement] = element.children;
        if (pnlKey) {
            if (element.dataset.investmentTooltipPnl !== pnlKey) {
                element.dataset.investmentTooltipPnl = pnlKey;
            }
        } else {
            delete element.dataset.investmentTooltipPnl;
        }
        if (dot.style.backgroundColor !== color) dot.style.backgroundColor = color;
        if (labelElement.textContent !== label) labelElement.textContent = label;
        const valueText = formattedValue ?? value;
        if (valueElement.textContent !== valueText) valueElement.textContent = valueText;
        const className = valueClass ? `chart-tooltip-value ${valueClass}` : 'chart-tooltip-value';
        if (valueElement.className !== className) valueElement.className = className;
    });
}

export function buildPixelPaddedValueScale(values, {
    height = 80,
    paddingTop = 0,
    paddingBottom = 0,
} = {}) {
    const finiteValues = values.filter((value) => Number.isFinite(value));
    if (!finiteValues.length) return {};
    const rawMin = Math.min(...finiteValues);
    const rawMax = Math.max(...finiteValues);
    if (rawMin === rawMax) {
        const padding = Math.abs(rawMin || 1) * 0.02 || 1;
        return {min: rawMin - padding, max: rawMax + padding, rawMin, rawMax};
    }
    const top = Math.max(0, paddingTop);
    const bottom = Math.max(0, paddingBottom);
    const usableHeight = Math.max(Math.max(height, 80) - top - bottom, 1);
    const range = rawMax - rawMin;
    return {
        min: rawMin - range * bottom / usableHeight,
        max: rawMax + range * top / usableHeight,
        rawMin,
        rawMax,
    };
}

export function measureInvestmentValueAxisWidth(scale, {
    font,
    extraLabels = [],
    tickPadding = 0,
    badgePadding = 5,
} = {}) {
    const context = scale?.ctx || scale?.chart?.ctx;
    const ticks = Array.isArray(scale?.ticks) ? scale.ticks : [];
    if (!context || !ticks.length) return scale?.width;
    context.save();
    if (font) context.font = font;
    const labels = [...ticks.map((tick) => tick?.label ?? ''), ...extraLabels];
    const widest = labels.reduce((width, label) => (
        Math.max(width, context.measureText(String(label)).width)
    ), 0);
    context.restore();
    return Math.ceil(tickPadding + widest + badgePadding);
}

export function parseInvestmentChartLabel(value) {
    if (typeof value !== 'string') return null;
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    if (!match) return null;
    return {
        year: Number(match[1]),
        monthIndex: Number(match[2]) - 1,
        day: Number(match[3]),
        hours: match[4] ? Number(match[4]) : null,
        minutes: match[5] ? Number(match[5]) : null,
    };
}

export function createInvestmentDateAxisLabelPlugin({
    id,
    axis,
    getDates,
    getDateLines,
    getColor,
    getKey,
    getCenteredTicks = () => [],
}) {
    let cachedBodyFontFamily = '';
    let cachedLayoutKey = '';
    let cachedLayoutDatesRef = null;
    let cachedLayoutTicks = null;
    let cachedLayoutLineCache = null;

    return {
        id,
        afterDraw(chart) {
            const {ctx, chartArea, scales} = chart;
            const xScale = scales?.x;
            const calendar = xScale?.holdingsDomain;
            const dates = calendar?.dates || getDates();
            if (!chartArea || !xScale || !dates.length) return;
            const options = chart.options?.plugins?.investmentXAxisLabels || {};
            const fontSize = Number.parseFloat(options.fontSize) || 12;
            const lineHeight = Number.parseFloat(options.lineHeight) || 10;
            const family = options.fontFamily || cachedBodyFontFamily || (
                cachedBodyFontFamily = getComputedStyle(document.body).fontFamily
            );
            const weight = options.fontWeight || '400';
            const font = `${weight} ${fontSize}px ${family}`;
            const baseline = chartArea.bottom;
            ctx.save();
            ctx.fillStyle = getColor();
            ctx.font = font;
            ctx.textBaseline = 'top';
            const drawLines = (lines, x, align) => {
                if (!lines) return;
                ctx.textAlign = align;
                lines.slice(0, 2).forEach((line, index) => {
                    ctx.fillText(String(line ?? ''), x, baseline + lineHeight * index);
                });
            };
            const centeredTicks = calendar ? [] : getCenteredTicks();
            if (centeredTicks.length) {
                centeredTicks.forEach((tick) => {
                    const left = xScale.getPixelForValue(tick.firstIndex);
                    const right = xScale.getPixelForValue(tick.lastIndex);
                    const x = Number.isFinite(left) && Number.isFinite(right)
                        ? (left + right) / 2
                        : xScale.getPixelForValue(tick.labelIndex);
                    if (Number.isFinite(x)) drawLines(tick.lines, x, 'center');
                });
            } else {
                const specialKey = Array.isArray(options.specialIndexes)
                    ? options.specialIndexes.join(',')
                    : '';
                const layoutKey = `${dates.length}|${dates[0] ?? ''}|${dates[dates.length - 1] ?? ''}|${chart.width}|${chartArea.left}|${chartArea.right}|${font}|${specialKey}|${options.includeSpecialIndexes === true ? 1 : 0}|${globalThis.document?.fonts?.status || ''}`;
                const linesAt = (index) => {
                    if (!cachedLayoutLineCache.has(index)) cachedLayoutLineCache.set(index, getDateLines(dates[index]));
                    return cachedLayoutLineCache.get(index);
                };
                if (cachedLayoutDatesRef !== dates || cachedLayoutKey !== layoutKey || !cachedLayoutTicks) {
                    cachedLayoutLineCache = new Map();
                    cachedLayoutTicks = axis.layoutDateAxisTicks({
                        count: dates.length,
                        getPixel: (index) => calendar
                            ? xScale.getPixelForDecimal(calendar.fractions[index])
                            : xScale.getPixelForValue(index),
                        measureWidth: (index) => Math.max(0, ...(linesAt(index) || []).map((line) => (
                            ctx.measureText(String(line ?? '')).width
                        ))),
                        boundsLeft: calendar ? chartArea.left : 0,
                        boundsRight: calendar ? chartArea.right : chart.width,
                        getKey: (index) => {
                            const lines = linesAt(index);
                            return lines ? (getKey?.(dates[index], lines) ?? lines.join('|')) : '';
                        },
                        specialIndexes: options.specialIndexes,
                        includeSpecialIndexes: options.includeSpecialIndexes === true,
                    });
                    cachedLayoutDatesRef = dates;
                    cachedLayoutKey = layoutKey;
                }
                cachedLayoutTicks.forEach((tick) => drawLines(linesAt(tick.index), tick.x, tick.align));
            }
            ctx.restore();
        },
    };
}
