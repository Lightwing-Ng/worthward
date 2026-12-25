/**
 * Shared investment and workspace split-layout and resizer helpers.
 *
 * Code version: v1.8.2
 * - Fixed: Size paired Holdings charts from their minimum heights without a resize loop.
 * - Fixed: Keep rows and expanded charts clear of the overlaid table header.
 * - Fixed: Keep the expanded Overview within the Holdings split at its chart minimum.
 * - Fixed: Fit the selected Holdings row before its chart during passive layout.
 * - Fixed: Follow the measured chart bounds while dragging the Holdings divider.
 * - Fixed: Keep Stock-details effects visible until real workspace scrolling is required.
 */

export const INVESTMENT_LAYOUT_MODULE_VERSION = 'v1.8.2';

export function getInvestmentTableViewport(scroll) {
    // The real rows scroll behind the header. Only the area below it is readable.
    const origin = scroll.getBoundingClientRect().top + scroll.clientTop;
    const bottom = origin + scroll.clientHeight;
    const header = scroll.parentElement?.querySelector(':scope > [data-table-header]');
    const top = Math.max(origin, header?.getBoundingClientRect().bottom ?? origin);
    return {top, bottom, height: Math.max(0, bottom - top)};
}

export function revealInvestmentHoldingRow(scroll, row, content, preferredShift = 0) {
    const viewport = getInvestmentTableViewport(scroll);
    const rowTop = row.getBoundingClientRect().top;
    // Fit as much detail as the viewport allows while keeping its owner fully visible.
    const shift = Math.min(
        Math.floor(rowTop - viewport.top),
        Math.max(Math.round(preferredShift), Math.ceil(content.getBoundingClientRect().bottom - viewport.bottom)),
    );
    if (shift !== 0) scroll.scrollBy({top: shift, behavior: 'instant'});
}

export function resolveInvestmentTrackRange({
    availableHeight,
    baselineMinimum,
    desiredOverviewMinimum,
    desiredHistoryMinimum,
    preferOverviewMinimum = false,
    preferHistoryMinimum = false,
}) {
    const safeAvailableHeight = Math.max(0, Number(availableHeight) || 0);
    const safeBaseline = Math.min(
        Math.max(0, Number(baselineMinimum) || 0),
        safeAvailableHeight / 2,
    );
    const safeOverviewMinimum = Math.max(safeBaseline, Number(desiredOverviewMinimum) || 0);
    const safeHistoryMinimum = Math.max(safeBaseline, Number(desiredHistoryMinimum) || 0);
    const desiredExtraHeight = (
        (safeOverviewMinimum - safeBaseline)
        + (safeHistoryMinimum - safeBaseline)
    );
    const availableExtraHeight = Math.max(0, safeAvailableHeight - (safeBaseline * 2));
    const minimumScale = desiredExtraHeight > 0
        ? Math.min(1, availableExtraHeight / desiredExtraHeight)
        : 1;
    const layoutMinimum = safeBaseline + ((safeOverviewMinimum - safeBaseline) * minimumScale);
    const compressedHistoryMinimum = safeBaseline
        + ((safeHistoryMinimum - safeBaseline) * minimumScale);
    if (preferHistoryMinimum) {
        const historyMinimum = Math.min(
            safeHistoryMinimum,
            Math.max(safeBaseline, safeAvailableHeight - safeBaseline),
        );
        const maximum = Math.max(safeBaseline, safeAvailableHeight - historyMinimum);
        const minimum = Math.min(layoutMinimum, maximum);
        return {
            minimum,
            layoutMinimum: minimum,
            maximum,
            historyMinimum,
        };
    }
    if (preferOverviewMinimum) {
        // Home keeps the published 12-row-per-side plot. The live split still uses the
        // compressed floor so Price Field detail is not collapsed until the
        // user actually moves the resizer to that minimum.
        const overviewCap = Math.max(safeBaseline, safeAvailableHeight - safeBaseline);
        const minimum = Math.min(safeOverviewMinimum, overviewCap);
        return {
            minimum,
            layoutMinimum: Math.min(layoutMinimum, minimum),
            maximum: Math.max(minimum, safeAvailableHeight - safeBaseline),
            historyMinimum: safeBaseline,
        };
    }
    return {
        minimum: layoutMinimum,
        layoutMinimum,
        maximum: Math.max(layoutMinimum, safeAvailableHeight - compressedHistoryMinimum),
        historyMinimum: compressedHistoryMinimum,
    };
}

export function resolveInvestmentOverviewHeight(availableHeight, overviewRatio, range) {
    const requestedHeight = (Number(availableHeight) || 0) * (Number(overviewRatio) || 0);
    return Math.min(Math.max(requestedHeight, range.minimum), range.maximum);
}

export function bindInvestmentSectionResizer({
    workspaceHeader,
    reportCard,
    historySurface,
    sectionResizer,
    minVisibleRows = 2,
    getChartInstance = () => null,
    getChartInstances = null,
    historyTableSelector = '#history_table_wrap',
    reservePrimaryHistoryMinimum = false,
    overviewStageSelector = '.investment-equity-chart-stage',
    getOverviewStageMinimum = () => 0,
    getAdditionalHistoryMinimumHeight = () => 0,
    preferOverviewMinimum = false,
    preferHistoryMinimum = false,
    overviewMinimumChangeEvent = null,
    ignoreMutationSelector = null,
    observeHistorySurfaceResize = true,
    onChartsResized = null,
    windowRef = globalThis.window,
    documentRef = globalThis.document,
    HTMLElementClass = globalThis.HTMLElement,
} = {}) {
    const isElement = (value) => (
        typeof HTMLElementClass === 'function' && value instanceof HTMLElementClass
    );
    const setInlineStyleIfChanged = (element, propertyName, value) => {
        if (!isElement(element) || element.style.getPropertyValue(propertyName) === value) return false;
        element.style.setProperty(propertyName, value);
        return true;
    };
    const removeInlineStyleIfPresent = (element, propertyName) => {
        if (!isElement(element) || !element.style.getPropertyValue(propertyName)) return false;
        element.style.removeProperty(propertyName);
        return true;
    };
    if (
        !isElement(workspaceHeader)
        || !isElement(reportCard)
        || !isElement(historySurface)
        || !isElement(sectionResizer)
        || typeof windowRef?.WORTHWARD_RESIZER?.bind !== 'function'
    ) return () => {};

    const stackedLayoutMedia = typeof windowRef?.WORTHWARD_RESPONSIVE?.media === 'function'
        ? windowRef.WORTHWARD_RESPONSIVE.media('contentStackMax')
        : null;
    const isStackedLayout = () => Boolean(stackedLayoutMedia?.matches);

    let overviewRatio = Number.NaN;
    let resizeFrame = 0;
    let chartResizeFrame = 0;
    let inlineDetailFollowFrame = 0;
    const inlineDetailHeights = new WeakMap();
    let overviewChromeHeight = 0;
    const summaryCard = workspaceHeader.querySelector(':scope > .workspace-summary-card');
    const readPixelProperty = (element, propertyName, fallback = 0) => {
        if (!isElement(element)) return fallback;
        const value = Number.parseFloat(windowRef.getComputedStyle(element).getPropertyValue(propertyName));
        return Number.isFinite(value) ? value : fallback;
    };
    const resolveBooleanOption = (option) => (
        typeof option === 'function' ? Boolean(option()) : Boolean(option)
    );
    const getBaselineMinimumHeight = () => {
        const value = readPixelProperty(workspaceHeader, '--investment-section-min-height', 132);
        return Number.isFinite(value) ? value : 132;
    };
    const isVisibleElement = (element) => (
        isElement(element)
        && element.getClientRects().length > 0
        && windowRef.getComputedStyle(element).display !== 'none'
        && windowRef.getComputedStyle(element).visibility !== 'hidden'
    );
    const getHoldingsHeaderMetrics = (headerTable) => {
        const headerHeight = Math.max(0, headerTable.getBoundingClientRect().height);
        const overviewReveal = headerTable.querySelector('[data-investment-holdings-overview-row]');
        const overviewDetail = overviewReveal?.querySelector('.investment-holdings-overview-content');
        const fixedHeaderHeight = headerHeight - (overviewReveal?.getBoundingClientRect().height || 0);
        const overviewMinimum = isVisibleElement(overviewDetail)
            ? getInlineDetailControlsHeight(overviewDetail)
                + readPixelProperty(overviewDetail, '--investment-holding-chart-min-height')
            : 0;
        return {fixedHeaderHeight, overviewMinimum};
    };
    const getHoldingsMinimumHeight = (baselineMinimum) => {
        const tableShell = reportCard.querySelector(
            '#investment_holdings_panel:not([hidden]) .investment-holdings-table-shell',
        );
        if (!isVisibleElement(tableShell)) return baselineMinimum;

        const headerTable = tableShell.querySelector('[data-table-header]');
        const rows = Array.from(tableShell.querySelectorAll(
            '.investment-holdings-table-scroll tbody > tr:not([data-table-empty-row])',
        ));
        const firstDataRow = rows.find((row) => row.matches('[data-investment-holdings-ticker]'))
            || rows[0];
        if (!isVisibleElement(headerTable)) return baselineMinimum;

        const reportHeight = reportCard.getBoundingClientRect().height;
        const shellHeight = tableShell.getBoundingClientRect().height;
        const reportChromeHeight = reportHeight > 0 && shellHeight > 0
            ? Math.max(0, reportHeight - shellHeight)
            : 0;
        const fallbackRowHeight = readPixelProperty(
            workspaceHeader,
            '--investment-history-row-min-height',
            40,
        );
        const firstDataRowHeight = isVisibleElement(firstDataRow)
            ? Math.max(firstDataRow.getBoundingClientRect().height, fallbackRowHeight)
            : 0;
        const {fixedHeaderHeight, overviewMinimum} = getHoldingsHeaderMetrics(headerTable);
        const tickerDetail = tableShell.querySelector('[data-investment-holding-detail] .investment-holding-detail-content');
        const tickerMinimum = isVisibleElement(tickerDetail)
            ? getInlineDetailControlsHeight(tickerDetail)
                + readPixelProperty(tickerDetail, '--investment-holding-chart-min-height')
            : 0;
        const overviewChromeHeight = fixedHeaderHeight + firstDataRowHeight + tickerMinimum + 1;
        const overviewChromeValue = `${overviewChromeHeight}px`;
        if (tableShell.style.getPropertyValue('--investment-holdings-overview-chrome-height') !== overviewChromeValue) {
            tableShell.style.setProperty('--investment-holdings-overview-chrome-height', overviewChromeValue);
        }
        return Math.max(
            baselineMinimum,
            reportChromeHeight + fixedHeaderHeight + overviewMinimum + firstDataRowHeight + 1,
        );
    };
    const getInlineHoldingsDetail = () => {
        const scroll = reportCard.querySelector('#investment_holdings_panel:not([hidden]) .investment-holdings-table-scroll');
        return scroll?.querySelector('tr[data-investment-holding-detail] .investment-holding-detail-content');
    };
    const getInlineHoldingsDetailGrid = (detail) => detail?.querySelector(
        '.investment-stock-details-overview, .investment-chart-stack',
    );
    const getInlineDetailControlsHeight = (detail) => (
        (detail.querySelector('.investment-holding-detail-actions')?.offsetHeight || 0)
        + readPixelProperty(detail, 'padding-top')
        + readPixelProperty(detail, 'padding-bottom')
    );
    const getStockDetailsMinimumHeight = (detail) => {
        if (!isVisibleElement(detail)) return 0;
        const scroll = detail.closest('.investment-holdings-table-scroll');
        if (!scroll) return 0;
        // The scroll padding includes the responsive chart's previous height.
        // Feeding that height back into the splitter makes the charts trade
        // space on successive frames. Reserve only the fixed header and the
        // minimum overview, even while the disclosure is animating.
        const header = scroll.parentElement?.querySelector(':scope > [data-table-header]');
        const metrics = isVisibleElement(header) ? getHoldingsHeaderMetrics(header) : null;
        const reservation = metrics?.overviewMinimum
            ? Math.ceil(metrics.fixedHeaderHeight + metrics.overviewMinimum)
            : readPixelProperty(scroll, 'padding-block-start');
        const reportChrome = reportCard.getBoundingClientRect().height - scroll.clientHeight + reservation;
        return Math.ceil(reportChrome
            + getInlineDetailControlsHeight(detail)
            + readPixelProperty(detail, '--investment-holding-chart-min-height')
            + readPixelProperty(detail, '--investment-holding-chart-context-height'));
    };
    const layoutInlineStockDetail = (detail, followDivider = false) => {
        const scroll = detail?.closest('.investment-holdings-table-scroll');
        const grid = getInlineHoldingsDetailGrid(detail);
        if (!scroll?.clientHeight || !grid) return;
        // The container query sizes both charts before paint, using the actual scrollport.
        const bounds = detail.getBoundingClientRect();
        const previousHeight = inlineDetailHeights.get(detail);
        inlineDetailHeights.set(detail, bounds.height);
        if (!followDivider && bounds.height === previousHeight) return;
        const tickerRow = detail.closest('tr[data-investment-holding-detail]')?.previousElementSibling;
        if (tickerRow && !followDivider) {
            revealInvestmentHoldingRow(scroll, tickerRow, detail);
            return;
        }
        const viewport = getInvestmentTableViewport(scroll);
        const minimumScroll = Math.max(0, Math.ceil(scroll.scrollTop + bounds.bottom - viewport.bottom));
        const maximumScroll = Math.max(minimumScroll, Math.floor(scroll.scrollTop + bounds.top - viewport.top));
        const nextScroll = followDivider
            ? minimumScroll
            : Math.min(maximumScroll, Math.max(minimumScroll, scroll.scrollTop));
        if (nextScroll !== scroll.scrollTop) scroll.scrollTo({top: nextScroll, behavior: 'instant'});
    };
    const getOverviewMinimumHeight = (baselineMinimum) => {
        const holdingsMinimumHeight = getHoldingsMinimumHeight(baselineMinimum);
        const declaredContentMinimum = readPixelProperty(
            workspaceHeader,
            '--investment-overview-content-min-height',
            0,
        );
        const requestedDynamicStageMinimum = typeof getOverviewStageMinimum === 'function'
            ? Number(getOverviewStageMinimum())
            : 0;
        const dynamicStageMinimum = Number.isFinite(requestedDynamicStageMinimum)
            ? Math.max(0, requestedDynamicStageMinimum)
            : 0;
        const stage = reportCard.querySelector(overviewStageSelector);
        if (!isVisibleElement(stage) || stage.closest('.investment-holdings-overview-content')) {
            return Math.max(
                holdingsMinimumHeight,
                declaredContentMinimum,
                dynamicStageMinimum,
            );
        }
        const reportHeight = reportCard.getBoundingClientRect().height;
        const stageHeight = stage.getBoundingClientRect().height;
        if (reportHeight > 0 && stageHeight > 0 && reportHeight >= stageHeight) {
            overviewChromeHeight = Math.max(overviewChromeHeight, reportHeight - stageHeight);
        }
        const stageMinimum = Math.max(
            readPixelProperty(
                stage,
                'min-height',
                readPixelProperty(workspaceHeader, '--investment-equity-stage-min-height', 180),
            ),
            dynamicStageMinimum,
        );
        return Math.max(
            holdingsMinimumHeight,
            declaredContentMinimum,
            overviewChromeHeight + stageMinimum,
        );
    };
    const getHistoryMinimumHeight = (baselineMinimum) => {
        const primaryTableShell = historySurface.querySelector(historyTableSelector);
        const stockDetailsTableShell = historySurface.querySelector(
            '#investment_stock_details_table_host:not([hidden]) .investment-stock-details-table-shell',
        );
        const tableShells = [primaryTableShell, stockDetailsTableShell].filter((tableShell) => (
            isVisibleElement(tableShell)
            || (reservePrimaryHistoryMinimum && tableShell === primaryTableShell && isElement(tableShell))
        ));
        const fallbackRowHeight = readPixelProperty(
            workspaceHeader,
            '--investment-history-row-min-height',
            40,
        );
        const surfaceStyles = windowRef.getComputedStyle(historySurface);
        const visibleFlowChildren = Array.from(historySurface.children).filter((child) => {
            if (!isElement(child) || child.getClientRects().length === 0) return false;
            const styles = windowRef.getComputedStyle(child);
            return styles.display !== 'none'
                && styles.visibility !== 'hidden'
                && styles.position !== 'absolute';
        });
        const tableFlowChildren = new Set(tableShells.map((tableShell) => (
            visibleFlowChildren.find((child) => child === tableShell || child.contains(tableShell))
        )).filter(Boolean));
        const chromeHeight = visibleFlowChildren.reduce((total, child) => {
            if (tableFlowChildren.has(child)) return total;
            const styles = windowRef.getComputedStyle(child);
            return total
                + child.getBoundingClientRect().height
                + (Number.parseFloat(styles.marginTop) || 0)
                + (Number.parseFloat(styles.marginBottom) || 0);
        }, (
            (Number.parseFloat(surfaceStyles.paddingTop) || 0)
            + (Number.parseFloat(surfaceStyles.paddingBottom) || 0)
            + ((Number.parseFloat(surfaceStyles.rowGap) || 0) * Math.max(0, visibleFlowChildren.length - 1))
        ));
        const tableMinimumHeight = tableShells.reduce((total, tableShell) => {
            const headerTable = tableShell?.querySelector('[data-table-header]');
            const rows = tableShell?.matches('.investment-stock-details-table-shell')
                ? Array.from(tableShell.querySelectorAll('tbody > tr:not([data-table-empty-row])')).slice(0, minVisibleRows)
                : Array.from(tableShell?.querySelectorAll('#investment_history > tr:not([data-table-empty-row])') || [])
                    .slice(0, minVisibleRows);
            const visibleRowsHeight = rows.reduce(
                (rowTotal, row) => rowTotal + Math.max(row.getBoundingClientRect().height, fallbackRowHeight),
                fallbackRowHeight * (minVisibleRows - rows.length),
            );
            const measuredHeaderHeight = isVisibleElement(headerTable)
                ? headerTable.getBoundingClientRect().height
                : 0;
            const headerHeight = measuredHeaderHeight > 0
                ? measuredHeaderHeight
                : readPixelProperty(tableShell, '--scrollable-data-table-header-height', 28);
            return total + Math.max(0, headerHeight) + visibleRowsHeight + 1;
        }, 0);
        const requestedAdditionalMinimum = typeof getAdditionalHistoryMinimumHeight === 'function'
            ? Number(getAdditionalHistoryMinimumHeight())
            : 0;
        const additionalMinimum = Number.isFinite(requestedAdditionalMinimum)
            ? Math.max(0, requestedAdditionalMinimum)
            : 0;
        return Math.max(
            baselineMinimum,
            chromeHeight + tableMinimumHeight,
            additionalMinimum,
        );
    };
    const getAvailableTrackHeight = () => {
        const styles = windowRef.getComputedStyle(workspaceHeader);
        const rowGap = Number.parseFloat(styles.rowGap) || 0;
        const paddingTop = Number.parseFloat(styles.paddingTop) || 0;
        const paddingBottom = Number.parseFloat(styles.paddingBottom) || 0;
        const summaryHeight = isElement(summaryCard) ? summaryCard.getBoundingClientRect().height : 0;
        const resizerHeight = sectionResizer.getBoundingClientRect().height;
        const availableHeight = (
            workspaceHeader.clientHeight
            - paddingTop
            - paddingBottom
            - summaryHeight
            - resizerHeight
            - (rowGap * 3)
        );
        if (availableHeight > 0) return availableHeight;
        return reportCard.getBoundingClientRect().height + historySurface.getBoundingClientRect().height;
    };
    const clearInlineSplitLayoutStyles = () => {
        removeInlineStyleIfPresent(workspaceHeader, '--investment-overview-track');
        removeInlineStyleIfPresent(workspaceHeader, '--investment-overview-min-height');
        removeInlineStyleIfPresent(workspaceHeader, '--investment-history-min-height');
        workspaceHeader.removeAttribute('data-investment-stock-chart-minimum');
        workspaceHeader.removeAttribute('data-investment-workspace-scrollable');
    };
    const getRange = () => {
        const detail = isStackedLayout() ? null : getInlineHoldingsDetail();
        const stockDetailsMinimum = getStockDetailsMinimumHeight(detail);
        const stockDetailsActive = stockDetailsMinimum > 0;
        if (stockDetailsActive && !workspaceHeader.hasAttribute('data-investment-stock-chart-minimum')) {
            workspaceHeader.setAttribute('data-investment-stock-chart-minimum', '');
        } else if (!stockDetailsActive && workspaceHeader.hasAttribute('data-investment-stock-chart-minimum')) {
            workspaceHeader.removeAttribute('data-investment-stock-chart-minimum');
        }
        const availableHeight = getAvailableTrackHeight();
        const baselineMinimum = Math.min(getBaselineMinimumHeight(), availableHeight / 2);
        const overviewMinimum = Math.max(getOverviewMinimumHeight(baselineMinimum), stockDetailsMinimum);
        const historyMinimum = getHistoryMinimumHeight(baselineMinimum);
        const overviewExpanded = isVisibleElement(
            reportCard.querySelector('.investment-holdings-summary-group .investment-holdings-overview-content'),
        );
        const chartMinimumActive = stockDetailsActive || overviewExpanded;
        const needsWorkspaceScroll = chartMinimumActive
            && overviewMinimum + historyMinimum > availableHeight + 1;
        if (needsWorkspaceScroll && !workspaceHeader.hasAttribute('data-investment-workspace-scrollable')) {
            workspaceHeader.setAttribute('data-investment-workspace-scrollable', '');
        } else if (!needsWorkspaceScroll && workspaceHeader.hasAttribute('data-investment-workspace-scrollable')) {
            workspaceHeader.removeAttribute('data-investment-workspace-scrollable');
        }
        // A short desktop scrolls the workspace instead of flattening the
        // chart or removing the history table's minimum visible rows.
        const range = chartMinimumActive ? {
            minimum: overviewMinimum,
            layoutMinimum: overviewMinimum,
            maximum: Math.max(overviewMinimum, availableHeight - historyMinimum),
            historyMinimum,
        } : resolveInvestmentTrackRange({
            availableHeight,
            baselineMinimum,
            desiredOverviewMinimum: overviewMinimum,
            desiredHistoryMinimum: historyMinimum,
            preferOverviewMinimum: resolveBooleanOption(preferOverviewMinimum),
            preferHistoryMinimum: resolveBooleanOption(preferHistoryMinimum),
        });
        const liveMinimum = Number.isFinite(range.layoutMinimum)
            ? range.layoutMinimum
            : range.minimum;
        if (!isStackedLayout()) {
            setInlineStyleIfChanged(workspaceHeader, '--investment-overview-min-height', `${liveMinimum}px`);
            setInlineStyleIfChanged(workspaceHeader, '--investment-history-min-height', `${range.historyMinimum}px`);
        }
        return {
            minimum: range.minimum,
            maximum: range.maximum,
            layoutMinimum: liveMinimum,
            historyMinimum: range.historyMinimum,
        };
    };
    const getValue = () => reportCard.getBoundingClientRect().height;
    const scheduleOverviewChartResize = () => {
        if (chartResizeFrame) return;
        chartResizeFrame = windowRef.requestAnimationFrame(() => {
            chartResizeFrame = 0;
            const chartInstances = typeof getChartInstances === 'function'
                ? getChartInstances()
                : [getChartInstance()];
            const resizedCharts = (Array.isArray(chartInstances) ? chartInstances : [chartInstances])
                .filter((chartInstance) => chartInstance?.canvas?.isConnected)
                .map((chartInstance) => {
                    chartInstance.resize();
                    return chartInstance;
                });
            if (typeof onChartsResized === 'function') onChartsResized(resizedCharts);
        });
    };
    const setValue = (height) => {
        if (isStackedLayout()) {
            overviewRatio = Number.NaN;
            clearInlineSplitLayoutStyles();
            scheduleOverviewChartResize();
            return;
        }
        const availableHeight = getAvailableTrackHeight();
        if (!(availableHeight > 0)) return;
        const detail = getInlineHoldingsDetail();
        overviewRatio = height / availableHeight;
        setInlineStyleIfChanged(workspaceHeader, '--investment-overview-track', `${height}px`);
        layoutInlineStockDetail(detail, true);
        scheduleOverviewChartResize();
        const ariaValueText = `Overview ${Math.round(overviewRatio * 100)} percent`;
        if (sectionResizer.getAttribute('aria-valuetext') !== ariaValueText) {
            sectionResizer.setAttribute('aria-valuetext', ariaValueText);
        }
    };
    const syncSectionResizerAria = (range) => {
        const availableHeight = getAvailableTrackHeight();
        const value = getValue();
        if (!(availableHeight > 0) || !(value > 0)) return;
        const resolvedRange = range || getRange();
        const roundedValue = Math.round(value);
        const minimum = Math.min(Math.round(resolvedRange.minimum), roundedValue);
        const maximum = Math.max(Math.round(resolvedRange.maximum), roundedValue);
        const attributes = {
            'aria-valuemin': String(minimum),
            'aria-valuemax': String(maximum),
            'aria-valuenow': String(roundedValue),
            'aria-valuetext': `Overview ${Math.round((value / availableHeight) * 100)} percent`,
        };
        Object.entries(attributes).forEach(([name, nextValue]) => {
            if (sectionResizer.getAttribute(name) !== nextValue) sectionResizer.setAttribute(name, nextValue);
        });
    };
    const valueFromPointer = (clientY) => {
        const reportRect = reportCard.getBoundingClientRect();
        const handleRect = sectionResizer.getBoundingClientRect();
        const rowGap = Number.parseFloat(windowRef.getComputedStyle(workspaceHeader).rowGap) || 0;
        return clientY - reportRect.top - rowGap - (handleRect.height / 2);
    };
    const reflowRatio = () => {
        resizeFrame = 0;
        if (isStackedLayout()) {
            overviewRatio = Number.NaN;
            clearInlineSplitLayoutStyles();
            if (reportCard.querySelector('.investment-holdings-summary-group [data-investment-holdings-overview-row]')) {
                const minimum = Math.max(
                    getHoldingsMinimumHeight(getBaselineMinimumHeight()),
                    getStockDetailsMinimumHeight(getInlineHoldingsDetail()),
                );
                setInlineStyleIfChanged(workspaceHeader, '--investment-overview-min-height', `${minimum}px`);
            }
            scheduleOverviewChartResize();
            syncSectionResizerAria();
            return;
        }
        const availableHeight = getAvailableTrackHeight();
        const range = getRange();
        const defaultOverviewShare = Math.min(0.8, Math.max(
            0.2,
            Number.parseFloat(
                windowRef.getComputedStyle(workspaceHeader).getPropertyValue('--investment-default-overview-share'),
            ) || 0.44,
        ));
        if (!Number.isFinite(overviewRatio)) overviewRatio = defaultOverviewShare;
        const nextHeight = resolveInvestmentOverviewHeight(availableHeight, overviewRatio, {
            minimum: Number.isFinite(range.layoutMinimum) ? range.layoutMinimum : range.minimum,
            maximum: range.maximum,
        });
        const trackChanged = Math.abs(nextHeight - getValue()) >= 0.5;
        if (trackChanged) setInlineStyleIfChanged(workspaceHeader, '--investment-overview-track', `${nextHeight}px`);
        const detail = getInlineHoldingsDetail();
        if (detail && !inlineDetailFollowFrame) {
            if (detail.parentElement.getAnimations().length) {
                // Measure the content while its parent reveals it, without moving the row.
                inlineDetailHeights.set(detail, detail.getBoundingClientRect().height);
            } else {
                layoutInlineStockDetail(detail);
            }
        }
        if (trackChanged) scheduleOverviewChartResize();
        syncSectionResizerAria(range);
    };
    const scheduleRatioReflow = () => {
        if (resizeFrame) return;
        resizeFrame = windowRef.requestAnimationFrame(reflowRatio);
    };
    const onStackedLayoutChange = () => scheduleRatioReflow();
    if (typeof stackedLayoutMedia?.addEventListener === 'function') {
        stackedLayoutMedia.addEventListener('change', onStackedLayoutChange);
    } else if (typeof stackedLayoutMedia?.addListener === 'function') {
        stackedLayoutMedia.addListener(onStackedLayoutChange);
    }
    const followInlineDetail = () => {
        layoutInlineStockDetail(getInlineHoldingsDetail(), true);
        inlineDetailFollowFrame = windowRef.requestAnimationFrame(followInlineDetail);
    };
    const unbind = windowRef.WORTHWARD_RESIZER.bind(sectionResizer, {
        axis: 'block',
        root: workspaceHeader,
        getRange,
        getValue,
        setValue,
        valueFromPointer,
        step: 16,
        largeStep: 48,
        onStart: () => {
            const scroll = getInlineHoldingsDetail()?.closest('.investment-holdings-table-scroll');
            if (scroll && !inlineDetailFollowFrame) {
                inlineDetailFollowFrame = windowRef.requestAnimationFrame(followInlineDetail);
            }
        },
        onEnd: () => {
            if (inlineDetailFollowFrame) windowRef.cancelAnimationFrame(inlineDetailFollowFrame);
            inlineDetailFollowFrame = 0;
            windowRef.dispatchEvent(new Event('resize'));
        },
    });
    const ResizeObserverClass = windowRef.ResizeObserver || globalThis.ResizeObserver;
    const MutationObserverClass = windowRef.MutationObserver || globalThis.MutationObserver;
    const observer = typeof ResizeObserverClass === 'function'
        ? new ResizeObserverClass(scheduleRatioReflow)
        : null;
    observer?.observe(workspaceHeader);
    observer?.observe(reportCard);
    if (observeHistorySurfaceResize) observer?.observe(historySurface);
    const hoverOverlaySelector = '.trade-chart-hover-date-label, .chart-tooltip, .live-marker, [data-investment-stock-allocation], [data-investment-stock-chips]';
    const isTextOnlyChildListMutation = (record) => {
        if (record.type !== 'childList') return false;
        for (const list of [record.addedNodes, record.removedNodes]) {
            for (const node of list) {
                if (node?.nodeType !== 3) return false;
            }
        }
        return true;
    };
    const mutationObserver = typeof MutationObserverClass === 'function'
        ? new MutationObserverClass((records) => {
            const hasRelevantMutation = records.some((record) => {
                if (isTextOnlyChildListMutation(record)) return false;
                const target = isElement(record.target)
                    ? record.target
                    : record.target?.parentElement;
                if (target?.closest?.(hoverOverlaySelector)) return false;
                if (ignoreMutationSelector && target?.closest?.(ignoreMutationSelector)) return false;
                return true;
            });
            if (hasRelevantMutation) scheduleRatioReflow();
        })
        : null;
    mutationObserver?.observe(reportCard, {
        attributes: true,
        attributeFilter: ['hidden'],
        childList: true,
        subtree: true,
    });
    mutationObserver?.observe(historySurface, {childList: true, subtree: true});
    scheduleRatioReflow();
    windowRef.addEventListener('resize', scheduleRatioReflow, {passive: true});
    const onOverviewMinimumChange = () => scheduleRatioReflow();
    if (typeof overviewMinimumChangeEvent === 'string' && overviewMinimumChangeEvent) {
        workspaceHeader.addEventListener(overviewMinimumChangeEvent, onOverviewMinimumChange);
    }
    const cleanup = () => {
        unbind();
        observer?.disconnect();
        mutationObserver?.disconnect();
        windowRef.removeEventListener('resize', scheduleRatioReflow);
        if (typeof stackedLayoutMedia?.removeEventListener === 'function') {
            stackedLayoutMedia.removeEventListener('change', onStackedLayoutChange);
        } else if (typeof stackedLayoutMedia?.removeListener === 'function') {
            stackedLayoutMedia.removeListener(onStackedLayoutChange);
        }
        if (typeof overviewMinimumChangeEvent === 'string' && overviewMinimumChangeEvent) {
            workspaceHeader.removeEventListener(overviewMinimumChangeEvent, onOverviewMinimumChange);
        }
        if (resizeFrame) windowRef.cancelAnimationFrame(resizeFrame);
        if (chartResizeFrame) windowRef.cancelAnimationFrame(chartResizeFrame);
        if (inlineDetailFollowFrame) windowRef.cancelAnimationFrame(inlineDetailFollowFrame);
        inlineDetailFollowFrame = 0;
        windowRef.removeEventListener('pagehide', cleanup);
    };
    windowRef.addEventListener('pagehide', cleanup, {once: true});
    return cleanup;
}
