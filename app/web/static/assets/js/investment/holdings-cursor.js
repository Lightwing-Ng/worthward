/* Shared time cursor for paired Holdings charts. Code version: v1.0.0 */

import {nearestHoldingsSample} from './holdings-timeline.js?v=investment-holdings-timeline-v1.0.0';

const handlers = new WeakMap();
const DAY = 86_400_000;

function clear(chart) {
    const peer = handlers.get(chart)?.peer;
    for (const target of [chart, peer]) {
        if (!target?.$holdingsCursor) continue;
        const empty = target.$holdingsCursor.index < 0;
        target.$holdingsCursor = null;
        handlers.get(target)?.leave();
        if (empty) target.draw();
    }
}

export function setHoldingsPeer(chart, peer, reproject = false) {
    const binding = handlers.get(chart);
    if (!binding || (!reproject && binding.peer === peer)) return;
    clear(chart);
    if (binding.peer && binding.peer !== peer && handlers.get(binding.peer)?.peer === chart) {
        handlers.get(binding.peer).peer = null;
    }
    binding.peer = peer;
}

// Select one exchange-clock instant, even in a gap shared by both series.
// Within a day, snap to a real observation only within half a pixel of it.
export function holdingsCursorTime(axis, other, x) {
    const {start, end} = axis.holdingsDomain;
    const target = start + axis.getDecimalForPixel(x) * (end - start);
    let time;
    if (axis.intraday || other.intraday) {
        const nearest = [axis, other].map(({observations}) => observations[nearestHoldingsSample(observations, target)])
            .sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
        time = Math.abs(nearest - target) <= (end - start) / (2 * axis.width)
            ? nearest : Math.floor(target / 1000) * 1000;
    } else {
        time = Math.round(target / DAY) * DAY;
        // An extended-hours print may follow a regular close on the same day.
        if (end % DAY && Math.abs(end - target) < Math.abs(time - target)) time = end;
    }
    return Math.min(end, Math.max(start, time));
}

export function holdingsCursorAt(chart, time, mirrored) {
    const axis = chart.scales.x;
    const {start, end} = axis.holdingsDomain;
    const x = axis.getPixelForDecimal(end === start ? 0.5 : (time - start) / (end - start));
    const times = axis.observations;
    let index = nearestHoldingsSample(times, time);
    if (times[index] > time) index -= 1;
    while (times[index + 1] <= time) index += 1;
    const points = chart.getDatasetMeta(0).data;
    while (index >= 0 && (!points[index] || points[index].skip)) index -= 1;
    return {x, time, index, mirrored, date: new Date(time).toISOString().slice(0, 10), asOf: times[index] !== time};
}

export function holdingsPointerHandlers(chart, hover, leave) {
    const binding = {hover, leave, peer: null};
    handlers.set(chart, binding);
    return {
        onHover(pointer) {
            const {peer} = binding;
            const axis = chart.scales.x;
            if (!peer || !axis.holdingsDomain || !peer.scales.x.holdingsDomain || !peer.canvas?.isConnected) {
                hover(pointer);
                return;
            }
            const bounds = chart.canvas.getBoundingClientRect();
            const area = chart.chartArea;
            const x = (pointer.clientX - bounds.left) * chart.width / bounds.width;
            const y = (pointer.clientY - bounds.top) * chart.height / bounds.height;
            if (x < area.left - 1 || x > area.right + 1 || y < area.top - 1 || y > area.bottom + 1) {
                clear(chart);
                return;
            }
            const time = holdingsCursorTime(axis, peer.scales.x, x);
            // Invoke the two local renderers directly. No synthetic pointer events
            // or feedback loops, and only the origin may drive table highlights.
            for (const target of [chart, peer]) {
                const cursor = holdingsCursorAt(target, time, target !== chart);
                const previous = target.$holdingsCursor;
                if (previous?.time === time && previous.x === cursor.x && previous.mirrored === cursor.mirrored
                    && previous.index === cursor.index) continue;
                target.$holdingsCursor = cursor;
                const handler = handlers.get(target);
                if (cursor.index < 0) {
                    if (previous?.index >= 0) handler.leave();
                    target.draw();
                } else {
                    handler.hover(pointer);
                }
            }
        },
        onLeave() {
            if (chart.$holdingsCursor) clear(chart);
            else leave();
        },
    };
}

// Keep the tooltip between the plot and its side panel, within the viewport.
export function holdingsTooltipPosition({canvasRect, sideRect, viewportWidth, viewportHeight}, size, x, y) {
    const padding = 12;
    const gap = 28;
    const anchor = canvasRect.left + x;
    const right = Math.min(viewportWidth - padding, sideRect?.left > padding ? sideRect.left - 14 : Infinity);
    const preferRight = right - anchor >= size.width + gap || right - anchor >= anchor - padding;
    const left = preferRight ? anchor + gap : anchor - size.width - gap;
    const top = canvasRect.top + y - size.height / 2;
    return {
        left: Math.round(Math.max(padding, Math.min(right - size.width, left))),
        top: Math.round(Math.max(padding, Math.min(viewportHeight - size.height - padding, top))),
    };
}
