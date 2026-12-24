/**
 * Shared Investment chart pointer and viewport lifecycle.
 *
 * Code version: v1.0.1
 */

const chartDisposals = new WeakMap();

export function attachInvestmentChartLifecycle(chart, {
    windowRef = window,
    onHover,
    onLeave,
    onResize,
    onScroll,
    resizeTargets = [],
    scrollTarget = null,
    shouldClearOnScroll = () => true,
    shouldHandleScroll = () => true,
    settleMs = 0,
} = {}) {
    chartDisposals.get(chart)?.();
    const canvas = chart.canvas;
    const Controller = windowRef.AbortController || globalThis.AbortController;
    const controller = new Controller();
    let disposed = false;
    let pendingPointer = null;
    let hoverFrame = null;
    let resizeFrame = null;
    let scrollFrame = null;
    let settleTimer = null;
    let resizeObserver = null;

    const cancelHover = () => {
        pendingPointer = null;
        if (hoverFrame === null) return;
        windowRef.cancelAnimationFrame(hoverFrame);
        hoverFrame = null;
    };
    const leave = () => {
        if (disposed) return;
        cancelHover();
        onLeave?.();
    };
    const queueResizeFrame = () => {
        if (disposed || typeof onResize !== 'function' || resizeFrame !== null) return;
        resizeFrame = windowRef.requestAnimationFrame(() => {
            resizeFrame = null;
            if (!disposed) onResize();
        });
    };
    const scheduleResize = () => {
        if (disposed || typeof onResize !== 'function') return;
        queueResizeFrame();
        if (settleTimer !== null) windowRef.clearTimeout(settleTimer);
        settleTimer = null;
        if (!(Number(settleMs) > 0)) return;
        settleTimer = windowRef.setTimeout(() => {
            settleTimer = null;
            queueResizeFrame();
        }, Number(settleMs));
    };
    const pointerMove = (event) => {
        if (disposed || typeof onHover !== 'function') return;
        pendingPointer = {clientX: event.clientX, clientY: event.clientY};
        if (hoverFrame !== null) return;
        hoverFrame = windowRef.requestAnimationFrame(() => {
            hoverFrame = null;
            const pointer = pendingPointer;
            pendingPointer = null;
            if (!disposed && pointer) onHover(pointer);
        });
    };
    const scroll = (event) => {
        if (disposed) return;
        if (shouldClearOnScroll(event)) leave();
        if (typeof onScroll !== 'function' || !shouldHandleScroll(event) || scrollFrame !== null) return;
        scrollFrame = windowRef.requestAnimationFrame(() => {
            scrollFrame = null;
            if (!disposed) onScroll(event);
        });
    };
    const listenerOptions = {signal: controller.signal};
    canvas?.addEventListener('mousemove', pointerMove, listenerOptions);
    canvas?.addEventListener('mouseleave', leave, listenerOptions);
    scrollTarget?.addEventListener('scroll', scroll, {
        ...listenerOptions,
        capture: true,
        passive: true,
    });
    if (typeof onResize === 'function') {
        const targets = [...new Set(resizeTargets)].filter((target) => (
            target && typeof target === 'object'
            && (typeof windowRef.Element !== 'function' || target instanceof windowRef.Element)
        ));
        if (typeof windowRef.ResizeObserver === 'function' && targets.length) {
            resizeObserver = new windowRef.ResizeObserver(scheduleResize);
            targets.forEach((target) => resizeObserver.observe(target));
        } else {
            windowRef.addEventListener('resize', scheduleResize, listenerOptions);
        }
        scheduleResize();
    }

    const dispose = () => {
        if (disposed) return;
        disposed = true;
        controller.abort();
        cancelHover();
        if (resizeFrame !== null) windowRef.cancelAnimationFrame(resizeFrame);
        if (scrollFrame !== null) windowRef.cancelAnimationFrame(scrollFrame);
        if (settleTimer !== null) windowRef.clearTimeout(settleTimer);
        resizeFrame = null;
        scrollFrame = null;
        settleTimer = null;
        resizeObserver?.disconnect();
        resizeObserver = null;
        if (chartDisposals.get(chart) === dispose) chartDisposals.delete(chart);
    };
    chartDisposals.set(chart, dispose);
    return {
        cancelHover,
        hasPendingHover: () => !disposed && hoverFrame !== null,
        scheduleResize,
        dispose,
    };
}

export const investmentChartLifecyclePlugin = {
    id: 'investmentChartLifecycle',
    afterDestroy(chart) {
        chartDisposals.get(chart)?.();
    },
};
