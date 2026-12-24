/* Pointer hit testing for Stock details. Code version: v1.0.0 */

const TRADE_MARKER_SNAP_HORIZONTAL_BARS = 3;
const TRADE_MARKER_SNAP_HORIZONTAL_PX = 20;
const TRADE_MARKER_SNAP_VERTICAL_PX = 20;

export function resolveStockDetailsHover(chart, event, {
    canvasRect, pointCount, hasLedgerTail, livePointIndex, intersectPolylineAtX,
    markerCandidates, resolveTradeMarkerPixelPosition,
}) {
    const chartArea = chart?.chartArea;
    if (!chartArea || !pointCount) return null;
    if (!canvasRect || !(canvasRect.width > 0) || !(canvasRect.height > 0)) return null;
    const relativeX = (event.clientX - canvasRect.left) * chart.width / canvasRect.width;
    const relativeY = (event.clientY - canvasRect.top) * chart.height / canvasRect.height;
    if (!Number.isFinite(relativeX) || !Number.isFinite(relativeY)
        || relativeX < chartArea.left || relativeX > chart.width
        || relativeY < chartArea.top || relativeY > chartArea.bottom) return null;
    // The endpoint is only half a sample wide. Its reserved right padding is also a hit target.
    if (relativeX > chartArea.right + 1) {
        if (hasLedgerTail) return {index: pointCount - 1, markerType: 'ledger', guideX: chartArea.right};
        if (livePointIndex < 0) return null;
    }
    const points = chart.getDatasetMeta(0)?.data || [];
    const intersection = intersectPolylineAtX?.(points, relativeX);
    if (!intersection) return null;
    const nearestIndex = intersection.index;
    const guideX = intersection.x;
    const guideY = intersection.y;
    if (nearestIndex === livePointIndex) {
        return {index: nearestIndex, guideIndex: nearestIndex, guideX, guideY};
    }
    let snappedMarker = null;
    let snappedMarkerDistance = Number.POSITIVE_INFINITY;
    markerCandidates.forEach((marker) => {
        if (!marker || !Number.isInteger(marker.index) || !Number.isFinite(marker.y)) return;
        if (Math.abs(marker.index - nearestIndex) > TRADE_MARKER_SNAP_HORIZONTAL_BARS) return;
        const markerPosition = resolveTradeMarkerPixelPosition(chart, marker);
        const markerX = Number(markerPosition?.x);
        const markerY = Number(markerPosition?.y);
        if (!Number.isFinite(markerX) || !Number.isFinite(markerY)) return;
        if (Math.abs(markerY - relativeY) >= TRADE_MARKER_SNAP_VERTICAL_PX) return;
        const markerDistance = Math.abs(markerX - relativeX);
        if (markerDistance >= TRADE_MARKER_SNAP_HORIZONTAL_PX) return;
        if (markerDistance < snappedMarkerDistance) {
            snappedMarkerDistance = markerDistance;
            snappedMarker = {
                ...marker,
                pixelX: markerX,
                pixelY: markerY,
            };
        }
    });
    if (snappedMarker && Number.isInteger(snappedMarker.index)) {
        return {
            index: snappedMarker.index,
            markerType: String(snappedMarker.type || ''),
            guideIndex: nearestIndex,
            guideX,
            guideY,
            markerPosition: {
                x: snappedMarker.pixelX,
                y: snappedMarker.pixelY,
            },
        };
    }
    return { index: nearestIndex, guideIndex: nearestIndex, markerType: '', guideX, guideY };
}
