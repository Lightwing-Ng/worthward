/**
 * Align the visible Holdings portfolio and ticker plots in screen coordinates.
 *
 * Code version: v1.1.0
 */

import {holdingsCalendar} from './holdings-timeline.js?v=investment-holdings-timeline-v1.0.0';
import {setHoldingsPeer} from './holdings-cursor.js?v=investment-holdings-cursor-v1.0.0';

const chartLayouts = new Map();
let alignmentFrame = 0;

const readPadding = (padding) => Object.fromEntries(
    ['top', 'right', 'bottom', 'left'].map((side) => [
        side,
        Number(typeof padding === 'number' ? padding : padding?.[side]) || 0,
    ]),
);

export function requestInvestmentHoldingsPlotAlignment() {
    if (alignmentFrame) return;
    alignmentFrame = window.requestAnimationFrame(() => {
        alignmentFrame = 0;
        const groups = new Map();
        const adjustments = new Map();
        chartLayouts.forEach((layout, chart) => {
            adjustments.set(chart, {left: 0, right: 0});
            const canvas = chart.canvas;
            const holdings = canvas?.closest('#investment_holdings_panel');
            if (!holdings || !canvas.isConnected || canvas.closest('[hidden]') || !layout.natural) return;
            const bounds = canvas.getBoundingClientRect();
            if (!(bounds.width > 0 && bounds.height > 0 && chart.width > 0)) return;
            const scale = bounds.width / chart.width;
            const entry = {chart, layout, bounds, scale};
            if (!groups.has(holdings)) groups.set(holdings, []);
            groups.get(holdings).push(entry);
        });
        groups.forEach((entries) => {
            if (entries.length !== 2) return;
            const left = Math.max(...entries.map(({layout, bounds, scale}) => (
                bounds.left + layout.natural.left * scale
            )));
            const right = Math.min(...entries.map(({layout, bounds, scale}) => (
                bounds.right - layout.natural.right * scale
            )));
            if (right <= left) return;
            const domain = holdingsCalendar(
                entries.map(({chart}) => chart.scales?.x?.observations),
                entries[0].chart.scales?.x?.holdingsDomain,
            );
            entries.forEach(({chart, layout, bounds, scale}, index) => {
                adjustments.set(chart, {
                    domain,
                    peer: domain && entries[1 - index].chart,
                    left: Math.max(0, (left - bounds.left) / scale - layout.natural.left),
                    right: Math.max(0, (bounds.right - right) / scale - layout.natural.right),
                });
            });
        });
        const changed = [];
        adjustments.forEach((next, chart) => {
            const layout = chartLayouts.get(chart);
            const axis = chart.scales?.x;
            const previous = axis?.holdingsDomain;
            const reproject = previous?.start !== next.domain?.start || previous?.end !== next.domain?.end;
            setHoldingsPeer(chart, next.peer, reproject);
            if (reproject) axis.holdingsDomain = next.domain;
            if (!reproject && Math.abs(next.left - layout.adjustment.left) < 0.1
                && Math.abs(next.right - layout.adjustment.right) < 0.1) return;
            layout.adjustment = next;
            chart.options.layout.padding = {
                ...layout.padding,
                left: layout.padding.left + next.left,
                right: layout.padding.right + next.right,
            };
            changed.push(chart);
        });
        changed.forEach((chart) => chart.update('none'));
    });
}

export const investmentHoldingsChartAlignmentPlugin = {
    id: 'investmentHoldingsPlotAlignment',
    beforeInit(chart) {
        chartLayouts.set(chart, {
            padding: readPadding(chart.options.layout?.padding),
            adjustment: {left: 0, right: 0},
            natural: null,
        });
    },
    afterLayout(chart) {
        const layout = chartLayouts.get(chart);
        if (!layout || !chart.chartArea) return;
        // Remove our previous compensation before measuring intrinsic axis space.
        layout.natural = {
            left: chart.chartArea.left - layout.adjustment.left,
            right: chart.width - chart.chartArea.right - layout.adjustment.right,
        };
        requestInvestmentHoldingsPlotAlignment();
    },
    afterDraw(chart) {
        const cursor = chart.$holdingsCursor;
        if (!cursor || cursor.index >= 0) return;
        // The comparison can start before this security has any history.
        // Show the shared cursor without selecting a future price or cost lot.
        const {ctx, chartArea: area} = chart;
        const left = cursor.x < (area.left + area.right) / 2;
        ctx.save();
        ctx.strokeStyle = ctx.fillStyle = chart.options.scales.y.ticks.color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cursor.x, area.top);
        ctx.lineTo(cursor.x, area.bottom);
        ctx.stroke();
        ctx.font = `12px ${chart.options.plugins.investmentXAxisLabels.fontFamily}`;
        ctx.textAlign = left ? 'left' : 'right';
        ctx.fillText('No earlier data', cursor.x + (left ? 8 : -8), area.top + 12);
        ctx.restore();
    },
    beforeDestroy(chart) {
        setHoldingsPeer(chart, null);
    },
    afterDestroy(chart) {
        chartLayouts.delete(chart);
        requestInvestmentHoldingsPlotAlignment();
    },
};
