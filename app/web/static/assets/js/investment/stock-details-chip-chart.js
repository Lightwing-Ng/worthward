/**
 * Personal remaining-lot distribution presentation.
 * Code version: v1.5.4
 */

const quantityFormatter = new Intl.NumberFormat('en-US', {maximumFractionDigits: 6});
const priceFormatter = new Intl.NumberFormat('en-US', {maximumFractionDigits: 4});
const dateFormatter = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});

function formatSnapshotDate(value) {
    const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
    if (!match) return '';
    const date = new Date(`${match[1]}T00:00:00Z`);
    if (!Number.isFinite(date.valueOf())) return '';
    return `${dateFormatter.format(date)}${match[2] ? ` ${match[2]}` : ''}`;
}

export function applyInvestmentStockDetailsHorizontalGuideStyle(context, theme = {}) {
    context.strokeStyle = theme.mutedSoft || theme.muted;
    context.lineWidth = 1;
    context.setLineDash([]);
}

export function createInvestmentStockDetailsChipChart(card, {resolveTheme, getPriceChart} = {}) {
    const canvas = card?.querySelector('[data-investment-stock-chips-canvas]');
    if (!canvas) return null;
    const emptyLabel = card.querySelector('[data-investment-stock-chips-empty]');
    let activeSnapshot = null;
    let destroyed = false;
    let lastAriaLabel = null;
    let cachedFontFamily = '';
    let cachedTextColor = '';
    let cachedTheme = null;
    let cachedCanvasRect = null;
    let cachedSourceRect = null;
    const invalidateRectCache = () => {
        cachedCanvasRect = null;
        cachedSourceRect = null;
    };

    const syncCardMetadata = (snapshot, masked) => {
        const ready = snapshot?.status === 'ready';
        const nextDate = snapshot?.date || '';
        const nextStatus = snapshot?.status || 'unavailable';
        if (card.dataset.date !== nextDate) card.dataset.date = nextDate;
        if (card.dataset.status !== nextStatus) card.dataset.status = nextStatus;
        if (emptyLabel.hidden !== ready) emptyLabel.hidden = ready;
        const nextEmptyText = snapshot?.status === 'empty'
            ? 'No open lots at this time.'
            : 'Cost history unavailable.';
        if (emptyLabel.textContent !== nextEmptyText) emptyLabel.textContent = nextEmptyText;
        if (masked) {
            if ('totalQuantity' in card.dataset) delete card.dataset.totalQuantity;
        } else {
            const nextTotalQuantity = String(snapshot?.totalQuantity || 0);
            if (card.dataset.totalQuantity !== nextTotalQuantity) {
                card.dataset.totalQuantity = nextTotalQuantity;
            }
        }
        const nextAriaLabel = ready
            ? masked ? 'Personal cost-lot distribution' : `Cost distribution on ${formatSnapshotDate(snapshot.date)}. ${snapshot.bins.map((bin) => (
                `${quantityFormatter.format(bin.quantity)} ${bin.side} shares at ${snapshot.currency} ${priceFormatter.format(bin.price)}${['carried-basis', 'cost-basis'].includes(bin.priceOrigin) ? ' (cost-basis anchor; original purchase price unavailable)' : ''}`
            )).join('; ')}.${Number.isFinite(snapshot.price) ? ` Reference line: last price ${priceFormatter.format(snapshot.price)}.` : ''}`
            : nextEmptyText;
        if (nextAriaLabel !== lastAriaLabel) {
            lastAriaLabel = nextAriaLabel;
            canvas.setAttribute('aria-label', nextAriaLabel);
        }
    };

    const draw = (providedChart) => {
        if (destroyed) return;
        const masked = Boolean(card.closest('.is-share-sensitive-masked'));
        const snapshot = activeSnapshot;
        if (!canvas.isConnected) {
            syncCardMetadata(snapshot, masked);
            return;
        }
        const rect = cachedCanvasRect || (cachedCanvasRect = canvas.getBoundingClientRect());
        if (rect.width <= 0 || rect.height <= 0) {
            cachedCanvasRect = null;
            syncCardMetadata(snapshot, masked);
            return;
        }
        const ratio = Math.max(1, window.devicePixelRatio || 1);
        const targetWidth = Math.round(rect.width * ratio);
        const targetHeight = Math.round(rect.height * ratio);
        if (canvas.width !== targetWidth) canvas.width = targetWidth;
        if (canvas.height !== targetHeight) canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            syncCardMetadata(snapshot, masked);
            return;
        }
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.clearRect(0, 0, rect.width, rect.height);
        canvas._investmentChipGeometry = {bins: [], labels: [], referenceLine: null};
        if (activeSnapshot?.status !== 'ready') {
            syncCardMetadata(snapshot, masked);
            return;
        }

        const chart = providedChart?.scales?.y ? providedChart : getPriceChart?.();
        const yScale = chart?.scales?.y;
        const chartArea = chart?.chartArea;
        if (!yScale || !chartArea || !chart.canvas?.isConnected || !(chart.height > 0)) {
            syncCardMetadata(snapshot, masked);
            return;
        }
        const sourceRect = cachedSourceRect || (cachedSourceRect = chart.canvas.getBoundingClientRect());
        const sourceScale = sourceRect.height / chart.height;
        const priceY = (price) => sourceRect.top + yScale.getPixelForValue(price) * sourceScale - rect.top;
        const top = Math.max(0, sourceRect.top + chartArea.top * sourceScale - rect.top);
        const bottom = Math.min(rect.height, sourceRect.top + chartArea.bottom * sourceScale - rect.top);
        const minimum = Math.min(yScale.min, yScale.max);
        const maximum = Math.max(yScale.min, yScale.max);
        const geometry = {bins: [], labels: [], referenceLine: null, top, bottom, minimum, maximum, canvasTop: rect.top};
        canvas._investmentChipGeometry = geometry;
        if (!(bottom > top)) {
            syncCardMetadata(snapshot, masked);
            return;
        }

        const theme = cachedTheme || (cachedTheme = resolveTheme?.() || {});
        if (!cachedFontFamily || !cachedTextColor) {
            const style = getComputedStyle(card);
            cachedFontFamily = style.fontFamily;
            cachedTextColor = style.color;
        }
        ctx.font = `11px ${cachedFontFamily}`;
        const bins = activeSnapshot.bins.filter((bin) => bin.price >= minimum && bin.price <= maximum);
        const currentPrice = activeSnapshot.price;
        const rows = new Map();
        bins.forEach((bin) => {
            const row = rows.get(bin.price) || {price: bin.price, quantity: 0, bins: []};
            row.quantity += bin.quantity;
            row.bins.push(bin);
            rows.set(bin.price, row);
        });
        const labels = [...rows.values()].map((row) => quantityFormatter.format(row.quantity));
        const labelWidth = Math.min(rect.width * 0.45, Math.max(0, ...labels.map((label) => ctx.measureText(label).width)) + 8);
        const left = labelWidth;
        const right = Math.max(left + 1, rect.width - 2);
        const paintedRows = [...rows.values()].map((row) => ({...row, y: priceY(row.price)}))
            .sort((a, b) => a.y - b.y);
        const maxPaintedQuantity = Math.max(1e-9, ...paintedRows.map((row) => row.quantity));
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, top, rect.width, bottom - top);
        ctx.clip();
        // Quantity changes only bar width; every price level has the same thickness.
        const barHeight = 1;
        paintedRows.forEach((row) => {
            let x = left;
            row.bins.forEach((bin) => {
                const width = (bin.quantity / maxPaintedQuantity) * (right - left);
                ctx.fillStyle = bin.profitable === null
                    ? theme.muted
                    : bin.profitable ? theme.accentPositive : theme.accentSecondary;
                ctx.fillRect(x, row.y - barHeight / 2, width, barHeight);
                geometry.bins.push({
                    price: bin.price, quantity: bin.quantity, side: bin.side,
                    x, y: row.y, pageY: rect.top + row.y, width, height: barHeight,
                });
                x += width;
            });
        });
        if (!masked) {
            ctx.fillStyle = theme.muted || cachedTextColor;
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            const labeledRows = [];
            [...rows.values()].sort((a, b) => b.quantity - a.quantity || b.price - a.price).forEach((row) => {
                const y = priceY(row.price);
                if (labeledRows.some((previousY) => Math.abs(previousY - y) < 15)) return;
                const text = quantityFormatter.format(row.quantity);
                ctx.fillText(text, left - 6, y, Math.max(1, labelWidth - 8));
                geometry.labels.push({text, quantity: row.quantity, price: row.price, x: left - 6, y, align: ctx.textAlign});
                labeledRows.push(y);
            });
        }
        if (Number.isFinite(currentPrice)) {
            const y = priceY(currentPrice);
            applyInvestmentStockDetailsHorizontalGuideStyle(ctx, theme);
            ctx.beginPath();
            ctx.moveTo(left, y);
            ctx.lineTo(right, y);
            ctx.stroke();
            geometry.referenceLine = {color: ctx.strokeStyle, lineWidth: ctx.lineWidth, dash: ctx.getLineDash(), left, right, y};
        }
        ctx.restore();
        syncCardMetadata(snapshot, masked);
    };

    const render = (snapshot) => {
        if (destroyed || snapshot === activeSnapshot) return;
        activeSnapshot = snapshot;
        canvas._investmentChipSnapshot = snapshot;
        draw();
    };
    const handleResize = () => {
        cachedFontFamily = '';
        cachedTextColor = '';
        cachedTheme = null;
        invalidateRectCache();
        draw();
    };
    const resizeObserver = window.ResizeObserver ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(canvas);
    if (!resizeObserver) window.addEventListener('resize', handleResize);

    return {
        render,
        redraw: (providedChart) => {
            cachedFontFamily = '';
            cachedTextColor = '';
            cachedTheme = null;
            invalidateRectCache();
            draw(providedChart);
        },
        destroy() {
            render(null);
            destroyed = true;
            resizeObserver?.disconnect();
            if (!resizeObserver) window.removeEventListener('resize', handleResize);
            canvas._investmentChipSnapshot = null;
            canvas._investmentChipGeometry = null;
        },
    };
}
