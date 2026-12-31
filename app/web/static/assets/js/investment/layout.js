/**
 * Shared investment and workspace split-layout and resizer helpers.
 *
 * Code version: v1.10.5
 * - Fixed: Resolve pending split limits before input and follow workspace clamps without losing user scrolls.
 * - Fixed: Size stacked History and update the Holdings header as each pending font settles.
 * - Fixed: Restore pending desktop geometry before sampling a held pointer.
 * - Fixed: Refine passive chart limits and settle a closed disclosure before checking focus.
 * - Fixed: Retire a previous binding on the same divider.
 * - Fixed: Follow live disclosure anchors without overwriting later scroll intent.
 * - Fixed: Distinguish measured inset changes from a refined chart floor.
 * - Fixed: Keep the owner of a grab across Metrics and Holdings transitions.
 * - Fixed: Resume the split once after returning to a retained page.
 * - Fixed: Recheck stacked rows after text replacement or font completion.
 * - Fixed: Keep fixed scrollbar insets from rebasing a drag.
 * - Fixed: Retain the desktop split while Metrics hides Holdings.
 * - Fixed: Invalidate stacked alignment after the row or table moves.
 * - Fixed: Restore scroll ownership against the current workspace on cancellation.
 * - Fixed: Preserve the desktop Holdings split during responsive stacking.
 * - Fixed: Settle the owner and charts within both visible scrollports.
 * - Fixed: Keep fractional stops stable and roll back a cancelled Holdings gesture.
 * - Fixed: Reserve the stacked header before settling a deep ticker link.
 * - Fixed: Rebase Holdings grabs on layout changes and restore the split ratio on cancellation.
 * - Fixed: Respect scrolling since pointerdown and rebase the grab when the workspace resizes.
 * - Fixed: Follow the divider only after it changes the Holdings track height.
 * - Fixed: Align Overview and scroll geometry before the next frame and follow new divider commands.
 * - Fixed: Follow the selected row across browser scroll clamps and divider moves.
 * - Fixed: Yield deferred row positioning to a newer vertical scroll.
 * - Fixed: Size paired Holdings charts from their minimum heights without a resize loop.
 * - Fixed: Keep rows and expanded charts clear of the overlaid table header.
 * - Fixed: Keep the expanded Overview within the Holdings split at its chart minimum.
 * - Fixed: Fit the selected Holdings row before its chart during passive layout.
 * - Fixed: Follow the measured chart bounds while dragging the Holdings divider.
 * - Fixed: Keep Stock-details effects visible until real workspace scrolling is required.
 */

export const INVESTMENT_LAYOUT_MODULE_VERSION = 'v1.10.5';
export const INVESTMENT_HOLDING_DETAIL_CLOSED = 'investment:holding-detail-closed';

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

// A smaller scroll range can move the viewport before the next layout callback.
// Only an independent vertical move gives up positioning for this disclosure.
const holdingPositions = new WeakMap();
// A disclosure can finish between press and cancellation without changing
// any integer dimensions. Divider-driven positioning is not a new disclosure.
const disclosureSettles = new WeakMap();

function movedVertically(element, previous) {
    if (!element || element.scrollTop === previous) return false;
    const limit = Math.max(0, element.scrollHeight - element.clientHeight);
    return !(previous > limit && Math.abs(element.scrollTop - limit) < 1);
}

// Scroll events can arrive after a resize. Keep direct input evidence through
// the next delivery without reading geometry in the input handler.
const pendingWorkspaceInput = new WeakSet();

function recordWorkspaceLayout(position) {
    const {workspace} = position;
    if (!workspace) return;
    position.outerTop = workspace.scrollTop;
    position.outerHeight = workspace.clientHeight;
    position.outerExtent = workspace.scrollHeight;
}

function movedWorkspace(position) {
    const {workspace, outerTop, outerHeight, outerExtent} = position;
    if (!movedVertically(workspace, outerTop)) return false;
    const top = workspace.scrollTop;
    if (!position.follow || top >= outerTop || top < 0 || pendingWorkspaceInput.has(workspace)) return true;
    const limit = workspace.scrollHeight - workspace.clientHeight;
    // The rounded end can still contain the old target after the physical
    // limit falls below it. This requires a shrinking range.
    if (outerExtent - outerHeight > limit && outerTop <= limit && limit - top < 1) return false;
    // A taller intermediate viewport can clamp the offset before either
    // callback runs. Only preserve an existing follow across a shorter
    // viewport with unchanged content and no observed independent input.
    return !(workspace.clientHeight < outerHeight && workspace.scrollHeight === outerExtent);
}

function currentHoldingPosition(scroll, detailRow) {
    const position = holdingPositions.get(detailRow);
    if (!position || !detailRow.isConnected) return null;
    const {workspace} = position;
    // Each scrollport owns its last deliberate target. A move in the other
    // scrollport must not record a temporary clamp as a new destination.
    if (movedVertically(scroll, position.top)) {
        position.userTop = scroll.scrollTop;
        position.follow = false;
    }
    if (movedWorkspace(position)) {
        position.userOuterTop = workspace.scrollTop;
        position.follow = false;
    }
    position.top = scroll.scrollTop;
    position.outerTop = workspace?.scrollTop;
    return position;
}

function onHoldingScroll({currentTarget: scroll}) {
    // Observe temporary clamps and scrolls even before the first effective drag.
    const detailRow = scroll.querySelector('tr[data-investment-holding-detail]');
    if (detailRow) currentHoldingPosition(scroll, detailRow);
}

function onWorkspaceScroll({currentTarget}) {
    const scroll = currentTarget.querySelector('#investment_holdings_panel .investment-holdings-table-scroll');
    if (scroll) onHoldingScroll({currentTarget: scroll});
}

export function trackInvestmentHoldingPosition(scroll, detailRow) {
    const workspace = scroll.closest?.('.investment-workspace-header');
    const position = {top: scroll.scrollTop, follow: true, workspace, initialOuterTop: workspace?.scrollTop};
    recordWorkspaceLayout(position);
    holdingPositions.set(detailRow, position);
    scroll.addEventListener('scroll', onHoldingScroll, {passive: true});
    workspace?.addEventListener('scroll', onWorkspaceScroll, {passive: true});
}

export function settleInvestmentHoldingRow(scroll, detailRow, content = detailRow, {disclosure = false, stacked = false} = {}) {
    const position = currentHoldingPosition(scroll, detailRow);
    if (!position?.follow) return;
    const owner = detailRow.previousElementSibling;
    if (!owner) return;
    revealInvestmentHoldingRow(scroll, owner, content);
    const {workspace} = position;
    if (workspace?.scrollHeight > workspace?.clientHeight) {
        // Expose only the reachable part of the inner table. Never push its
        // owner above the outer viewport to show more of the plot.
        const origin = workspace.getBoundingClientRect().top + workspace.clientTop;
        const top = Math.max(0, origin);
        const bottom = Math.min(origin + workspace.clientHeight, scroll.ownerDocument?.defaultView?.innerHeight ?? Infinity);
        const visibleEnd = Math.min(content.getBoundingClientRect().bottom, getInvestmentTableViewport(scroll).bottom);
        // A provisional header can shrink after startup. Give back only the
        // travel this disclosure consumed, preserving the user's starting point.
        const available = stacked ? Math.max(0, workspace.scrollTop - position.initialOuterTop) : 0;
        const shift = Math.min(Math.floor(owner.getBoundingClientRect().top - top),
            Math.max(-available, Math.ceil(visibleEnd - bottom)));
        if (shift) workspace.scrollBy({top: shift, behavior: 'instant'});
    }
    // Read back the actual position after rounding and scroll range clamping.
    position.top = scroll.scrollTop;
    recordWorkspaceLayout(position);
    if (disclosure) {
        // Keep independent copies. A temporary clamp mutates the live samples.
        disclosureSettles.set(detailRow, {top: scroll.scrollTop, outerTop: workspace?.scrollTop});
    }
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

// The mounted divider has a single owner, including while its document is retained.
const sectionBindings = new WeakMap();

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

    sectionBindings.get(sectionResizer)?.();
    const stackedLayoutMedia = typeof windowRef?.WORTHWARD_RESPONSIVE?.media === 'function'
        ? windowRef.WORTHWARD_RESPONSIVE.media('contentStackMax')
        : null;
    const isStackedLayout = () => Boolean(stackedLayoutMedia?.matches);

    let overviewRatio = Number.NaN;
    let desktopRestorePending = false;
    let appliedRange;
    // A retained document keeps its ratio and scroll owners. Each attachment
    // owns only its own observer deliveries and animation frames.
    let generation = 0;
    const whileAttached = (callback) => {
        const owner = generation;
        return (...args) => {
            if (generation === owner) callback(...args);
        };
    };
    const requestLayoutFrame = callback => windowRef.requestAnimationFrame(whileAttached(callback));
    let resizeFrame = 0;
    let chartResizeFrame = 0;
    let inlineDetailFollowFrame = 0;
    const inlineDetailSizes = new WeakMap();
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
    // Metrics hides the panel without changing the owner of this binding.
    const ownsHoldingsSplit = Boolean(reportCard.querySelector('#investment_holdings_panel'));
    const hasHoldingsPanel = () => Boolean(reportCard.querySelector('#investment_holdings_panel:not([hidden])'));
    const isHoldingsSplit = () => ownsHoldingsSplit || hasHoldingsPanel();
    const getHoldingsScroll = () => reportCard.querySelector(
        '#investment_holdings_panel:not([hidden]) .investment-holdings-table-scroll',
    );
    const getInlineHoldingsDetail = () => getHoldingsScroll()?.querySelector(
        'tr[data-investment-holding-detail] .investment-holding-detail-content',
    );
    const getInlineHoldingsDetailGrid = (detail) => detail?.querySelector(
        '.investment-stock-details-overview, .investment-chart-stack',
    );
    const getInlineDetailControlsHeight = (detail) => (
        (detail.querySelector('.investment-holding-detail-actions')?.offsetHeight || 0)
        + readPixelProperty(detail, 'padding-top')
        + readPixelProperty(detail, 'padding-bottom')
    );
    // clientHeight rounds the usable box independently of offsetHeight.
    // Intersect the possible inset intervals as the track moves. Only
    // disjoint measurements prove a different inset. Header and workspace
    // changes still affect the range directly, including a single pixel.
    const tableInsets = new WeakMap();
    const getTableInset = (scroll, height) => {
        const delta = height - scroll.clientHeight;
        const previous = tableInsets.get(scroll);
        const low = Math.max(delta - 0.5, previous?.low ?? -Infinity);
        const high = Math.min(delta + 0.5, previous?.high ?? Infinity);
        if (previous && low < high) {
            previous.low = low;
            previous.high = high;
            // A fractional first sample can understate the integer floor.
            // The true inset lies strictly above low. Raise the reservation
            // only when every remaining possibility requires the extra pixel.
            previous.correction = Math.max(0, Math.floor(low + 0.5) - previous.value);
            return previous.value + previous.correction;
        }
        const value = Math.max(0, (scroll.offsetHeight || 0) - scroll.clientHeight);
        // Object identity changes only on disjoint observations, including
        // intervals that touch at an excluded rounding endpoint.
        tableInsets.set(scroll, {low: delta - 0.5, high: delta + 0.5, value, correction: 0});
        return value;
    };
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
            : header?.offsetHeight || readPixelProperty(scroll, 'padding-block-start');
        const boxHeight = scroll.getBoundingClientRect().height;
        const viewportHeight = boxHeight > 0 ? boxHeight - getTableInset(scroll, boxHeight) : scroll.clientHeight;
        const reportChrome = reportCard.getBoundingClientRect().height - viewportHeight + reservation;
        return Math.ceil(reportChrome
            + getInlineDetailControlsHeight(detail)
            + readPixelProperty(detail, '--investment-holding-chart-min-height')
            + readPixelProperty(detail, '--investment-holding-chart-context-height'));
    };
    // Compare positions in content coordinates. Scrolling either surface
    // leaves these anchors unchanged, even when the header overlaps the table.
    const holdingAnchors = (scroll, row, bounds) => {
        if (!row?.previousElementSibling) return [];
        const viewport = getInvestmentTableViewport(scroll);
        const origin = workspaceHeader.getBoundingClientRect().top + (workspaceHeader.clientTop || 0);
        const offset = (workspaceHeader.scrollTop || 0) - origin;
        const stacked = isStackedLayout();
        const clipped = stacked || workspaceHeader.scrollHeight > workspaceHeader.clientHeight;
        const end = Math.min(workspaceHeader.clientHeight, (windowRef.innerHeight ?? Infinity) - origin);
        // History can overflow while the complete table still fits. The
        // desktop split follows changes to the exposed part of the table.
        const desktopEnd = viewport.bottom + offset;
        return [
            row.previousElementSibling.getBoundingClientRect().top - viewport.top + scroll.scrollTop,
            (bounds?.bottom ?? viewport.bottom) - viewport.bottom + scroll.scrollTop,
            viewport.top + offset,
            viewport.bottom + offset,
            clipped ? Math.max(0, -origin) : 0,
            stacked ? end : Math.min(desktopEnd, clipped ? end : Infinity),
        ];
    };
    const layoutInlineStockDetail = (detail, followDivider = false) => {
        const scroll = detail?.closest('.investment-holdings-table-scroll');
        const grid = getInlineHoldingsDetailGrid(detail);
        if (!scroll?.clientHeight || !grid) return;
        // The container query sizes both charts before paint, using the actual scrollport.
        const bounds = detail.getBoundingClientRect();
        // A capped chart can keep the same height while the visible area shrinks.
        const detailRow = detail.closest('tr[data-investment-holding-detail]');
        const anchors = holdingAnchors(scroll, detailRow, bounds);
        const previous = inlineDetailSizes.get(detail);
        const viewportHeight = scroll.clientHeight;
        // A stacked header can consume more room without resizing a chart at its floor.
        const headerHeight = isStackedLayout()
            ? scroll.parentElement?.querySelector(':scope > [data-table-header]')?.offsetHeight
            : 0;
        const outerHeight = isStackedLayout() && workspaceHeader.scrollHeight > workspaceHeader.clientHeight
            ? workspaceHeader.clientHeight : 0;
        if (!followDivider && previous?.height === bounds.height && previous.viewportHeight === viewportHeight
            && previous.headerHeight === headerHeight && previous.outerHeight === outerHeight
            && previous.anchors.length === anchors.length
            && anchors.every((value, i) => value === previous.anchors[i])) return;
        inlineDetailSizes.set(detail, {height: bounds.height, viewportHeight, headerHeight, outerHeight, anchors});
        if (!followDivider && detail.parentElement.getAnimations().length) return;
        // A held drag may outlast a resize that clips the table in the outer workspace.
        const followWorkspace = workspaceHeader.scrollHeight > workspaceHeader.clientHeight && followsGrab(detail);
        if (detailRow?.previousElementSibling && (!followDivider || followWorkspace)) {
            settleInvestmentHoldingRow(scroll, detailRow, detail, {stacked: isStackedLayout()});
            return;
        }
        if (detailRow && !currentHoldingPosition(scroll, detailRow)?.follow) return;
        const viewport = getInvestmentTableViewport(scroll);
        const minimumScroll = Math.max(0, Math.ceil(scroll.scrollTop + bounds.bottom - viewport.bottom));
        const maximumScroll = Math.max(minimumScroll, Math.floor(scroll.scrollTop + bounds.top - viewport.top));
        const nextScroll = followDivider
            ? minimumScroll
            : Math.min(maximumScroll, Math.max(minimumScroll, scroll.scrollTop));
        if (nextScroll !== scroll.scrollTop) {
            scroll.scrollTo({top: nextScroll, behavior: 'instant'});
            if (detailRow) trackInvestmentHoldingPosition(scroll, detailRow);
        }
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
    const clearInlineSplitLayoutStyles = (retainDetailFloor = false) => {
        removeInlineStyleIfPresent(workspaceHeader, '--investment-overview-track');
        if (!retainDetailFloor) removeInlineStyleIfPresent(workspaceHeader, '--investment-overview-min-height');
        if (!isStackedLayout() || !hasHoldingsPanel()) {
            removeInlineStyleIfPresent(workspaceHeader, '--investment-history-min-height');
        }
        workspaceHeader.removeAttribute('data-investment-stock-chart-minimum');
        workspaceHeader.removeAttribute('data-investment-workspace-scrollable');
    };
    const getRange = () => {
        // The stacked grid owns its tracks. A disabled step must not announce
        // a fictitious desktop value or tear down the measured chart floor.
        if (isStackedLayout() && isHoldingsSplit()) {
            const height = reportCard.getBoundingClientRect().height;
            return {minimum: height, maximum: height};
        }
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
        const overviewFloor = getOverviewMinimumHeight(baselineMinimum);
        const overviewMinimum = Math.max(overviewFloor, stockDetailsMinimum);
        const inset = stockDetailsActive && tableInsets.get(getHoldingsScroll());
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
            availableHeight,
            minimum: range.minimum,
            maximum: range.maximum,
            layoutMinimum: liveMinimum,
            historyMinimum: range.historyMinimum,
            inset,
            // Refining the first reservation is not an external layout change.
            dragMinimum: inset ? Math.max(overviewFloor, stockDetailsMinimum - inset.correction) : range.minimum,
        };
    };
    const getValue = () => reportCard.getBoundingClientRect().height;
    const scheduleOverviewChartResize = () => {
        if (chartResizeFrame) return;
        chartResizeFrame = requestLayoutFrame(() => {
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
    const grabViewport = (scroll, row) => {
        const stacked = isStackedLayout();
        return [
            scroll.clientHeight, scroll.scrollHeight, stacked,
            stacked && workspaceHeader.clientHeight,
            stacked && workspaceHeader.scrollHeight,
            stacked && windowRef.innerHeight,
            ...holdingAnchors(scroll, row, getInlineHoldingsDetail()?.getBoundingClientRect()),
        ];
    };
    // Remember the press without authorizing a stationary handle to reposition the row.
    let holdingGrab = null;
    const startHoldingGrab = (scroll, y, height) => {
        const row = scroll?.querySelector('tr[data-investment-holding-detail]');
        const follow = row && Boolean(currentHoldingPosition(scroll, row)?.follow);
        const top = scroll?.scrollTop;
        // A fresh press may acquire follow on its first effective move. A newer
        // scroll, even a round trip, owns the rest of this gesture.
        if (row) {
            trackInvestmentHoldingPosition(scroll, row);
            holdingPositions.get(row).follow = follow;
        }
        holdingGrab = {
            row, scroll, y, height, lastY: y, lastHeight: height,
            startRatio: overviewRatio, startTop: top, startFollow: follow,
            viewport: row && grabViewport(scroll, row),
            owner: row?.previousElementSibling,
            ticker: row?.dataset?.investmentHoldingDetail,
            disclosure: row && disclosureSettles.get(row),
            startOuterTop: workspaceHeader.scrollTop,
        };
    };
    const rebaseHoldingGrab = (rect, range) => {
        // Keep overtravel at a fixed boundary. Any external layout or range change
        // consumes only the old travel, even if the track is still at the same limit.
        const grab = holdingGrab;
        const layout = [rect.top, rect.width, workspaceHeader.clientHeight, range.dragMinimum, range.maximum, range.inset];
        if (grab.stacked || Math.abs(rect.height - grab.lastHeight) >= 0.5
            || grab.layout?.some((value, index) => value !== layout[index])) {
            grab.y = grab.lastY;
            grab.height = rect.height;
            grab.lastHeight = rect.height;
        }
        grab.stacked = false;
        grab.layout = layout;
    };
    const setValue = (height, source) => {
        if (source === 'pointer-cancel' && holdingGrab) {
            overviewRatio = holdingGrab.startRatio;
            holdingGrab.cancelled = true;
            return;
        }
        if (isStackedLayout()) {
            if (isHoldingsSplit()) return;
            overviewRatio = Number.NaN;
            clearInlineSplitLayoutStyles();
            scheduleOverviewChartResize();
            return;
        }
        const availableHeight = getAvailableTrackHeight();
        if (!(availableHeight > 0)) return;
        const detail = getInlineHoldingsDetail();
        if ((holdingGrab || isHoldingsSplit()) && Math.abs(height - getValue()) < 0.5) return;
        // Reading the range can change the CSS floor after a font swap. That is not a drag.
        if (source === 'pointer' && holdingGrab && !holdingGrab.moved) return;
        if (detail) {
            if (source === 'keyboard') {
                const row = detail.closest('tr[data-investment-holding-detail]');
                trackInvestmentHoldingPosition(row.closest('.investment-holdings-table-scroll'), row);
            } else if (source === 'pointer' && holdingGrab) {
                const {scroll, row} = holdingGrab;
                if (row && detail.closest('tr[data-investment-holding-detail]') === row) {
                    const position = currentHoldingPosition(scroll, row);
                    if (position && position.userTop === undefined && position.userOuterTop === undefined) {
                        position.follow = true;
                        holdingGrab.follow = true;
                        if (!inlineDetailFollowFrame) {
                            inlineDetailFollowFrame = requestLayoutFrame(followInlineDetail);
                        }
                    }
                }
            }
        }
        setInlineStyleIfChanged(workspaceHeader, '--investment-overview-track', `${height}px`);
        // A newly reached floor can resolve a fractional first measurement.
        // Commit the confirmed height so future resizes scale from this stop.
        const inset = detail && tableInsets.get(getHoldingsScroll());
        if (inset && !inset.correction && inset.high > inset.value + 0.5) {
            const floor = getStockDetailsMinimumHeight(detail);
            if (inset.correction && floor > height) {
                height = floor;
                setInlineStyleIfChanged(workspaceHeader, '--investment-overview-track', `${height}px`);
            }
        }
        if (source === 'pointer' && holdingGrab) holdingGrab.lastHeight = height;
        overviewRatio = height / availableHeight;
        if (source !== 'pointer' || !holdingGrab || followsGrab(detail)) layoutInlineStockDetail(detail, true);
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
    const heightForRatio = range => resolveInvestmentOverviewHeight(range.availableHeight, overviewRatio, {
        minimum: range.layoutMinimum,
        maximum: range.maximum,
    });
    const inputRange = () => {
        // A new press or key can precede resize after the grid cleared the desktop track.
        if ((desktopRestorePending || holdingGrab?.stacked) && !isStackedLayout()) applyRatio();
        const range = getRange();
        if (!ownsHoldingsSplit || range.availableHeight === undefined || !appliedRange) return range;
        // A header or History resize can free a clamped track at constant space.
        // Only settle again if the saved ratio would actually change its height.
        const spaceChanged = range.availableHeight !== appliedRange.availableHeight;
        const boundsChanged = range.layoutMinimum !== appliedRange.layoutMinimum || range.maximum !== appliedRange.maximum;
        appliedRange = range;
        if (spaceChanged || (boundsChanged && Math.abs(heightForRatio(range) - getValue()) >= 0.5)) {
            applyRatio();
            return getRange();
        }
        return range;
    };
    const valueFromPointer = (clientY) => {
        const holdsSplit = Boolean(holdingGrab) || isHoldingsSplit();
        // Resolving the range can raise the CSS minimum. Rebase on the resulting box
        // even if the first reversal arrives on pointerup with no intervening move.
        const range = holdsSplit && !isStackedLayout() ? inputRange() : null;
        const reportRect = reportCard.getBoundingClientRect();
        // The first sample is pointerdown, including when no ticker is open.
        if (!holdingGrab && holdsSplit) {
            startHoldingGrab(getHoldingsScroll(), clientY, reportRect.height);
        }
        if (holdingGrab) {
            if (!range) holdingGrab.stacked = true;
            else rebaseHoldingGrab(reportRect, range);
            holdingGrab.moved = clientY !== holdingGrab.lastY;
            holdingGrab.lastY = clientY;
            return holdingGrab.height + (clientY - holdingGrab.y);
        }
        const handleRect = sectionResizer.getBoundingClientRect();
        const rowGap = Number.parseFloat(windowRef.getComputedStyle(workspaceHeader).rowGap) || 0;
        return clientY - reportRect.top - rowGap - (handleRect.height / 2);
    };
    let mutationObserver;
    let stackedShell;
    let stackedHeaderHeight;
    const applyRatio = () => {
        const detail = getInlineHoldingsDetail();
        const shell = detail?.closest('.investment-holdings-table-shell');
        const header = shell?.querySelector(':scope > [data-table-header]');
        // Grow header space before the track expands, and shrink it only after the track contracts.
        const headerHeight = header?.offsetHeight;
        if (stackedShell !== shell) {
            stackedShell = shell;
            if (shell) mutationObserver?.observe(shell, {attributes: true, attributeFilter: ['style']});
        }
        stackedHeaderHeight = headerHeight;
        const syncHeader = () => setInlineStyleIfChanged(shell, '--scrollable-data-table-header-height', `${header.offsetHeight}px`);
        if (headerHeight && headerHeight > readPixelProperty(shell, '--scrollable-data-table-header-height')) syncHeader();
        if (isStackedLayout()) {
            // Keep the last desktop proportion in this binding only. Stacked
            // measurements never become a new desktop preference.
            desktopRestorePending = isHoldingsSplit();
            if (!desktopRestorePending) overviewRatio = Number.NaN;
            if (holdingGrab) holdingGrab.stacked = true;
            clearInlineSplitLayoutStyles(Boolean(detail));
            if (hasHoldingsPanel()) {
                // A wrapped transaction header needs its own space even when the grid owns both tracks.
                const historyMinimum = getHistoryMinimumHeight(getBaselineMinimumHeight());
                setInlineStyleIfChanged(workspaceHeader, '--investment-history-min-height', `${historyMinimum}px`);
            }
            if (detail || reportCard.querySelector('.investment-holdings-summary-group [data-investment-holdings-overview-row]')) {
                // The mobile summary clearance sits outside the measured report card.
                const minimum = Math.max(
                    getHoldingsMinimumHeight(getBaselineMinimumHeight()),
                    getStockDetailsMinimumHeight(detail) + readPixelProperty(reportCard, 'margin-top'),
                );
                setInlineStyleIfChanged(workspaceHeader, '--investment-overview-min-height', `${minimum}px`);
                if (detail && header) {
                    // The stacked report can wrap after the floor is installed. Reserve
                    // the actual header and the chart floor, never the growing chart.
                    const scroll = getHoldingsScroll();
                    const required = header.offsetHeight + getInlineDetailControlsHeight(detail)
                        + readPixelProperty(detail, '--investment-holding-chart-min-height')
                        + readPixelProperty(detail, '--investment-holding-chart-context-height');
                    const missing = required - scroll.clientHeight;
                    if (missing > 0) {
                        const floor = Math.ceil(reportCard.getBoundingClientRect().height
                            + readPixelProperty(reportCard, 'margin-top') + missing);
                        setInlineStyleIfChanged(workspaceHeader, '--investment-overview-min-height', `${floor}px`);
                    }
                }
            }
            if (headerHeight) syncHeader();
            scheduleOverviewChartResize();
            syncSectionResizerAria();
            if (detail) layoutInlineStockDetail(detail);
            return;
        }
        desktopRestorePending = false;
        let range = getRange();
        const defaultOverviewShare = Math.min(0.8, Math.max(
            0.2,
            Number.parseFloat(
                windowRef.getComputedStyle(workspaceHeader).getPropertyValue('--investment-default-overview-share'),
            ) || 0.44,
        ));
        if (!Number.isFinite(overviewRatio)) overviewRatio = defaultOverviewShare;
        const nextHeight = heightForRatio(range);
        let trackChanged = Math.abs(nextHeight - getValue()) >= 0.5;
        if (trackChanged) setInlineStyleIfChanged(workspaceHeader, '--investment-overview-track', `${nextHeight}px`);
        // The first fractional sample may still admit a larger inset. At a passive
        // stop, measure the constrained box once before positioning or announcing it.
        // Keep the user's ratio so that restoring the space restores the same split.
        const {inset} = range;
        if (inset && !inset.correction && inset.high > inset.value + 0.5
            && nextHeight < range.minimum + 1) {
            range = getRange();
            if (range.minimum > nextHeight) {
                trackChanged = true;
                setInlineStyleIfChanged(workspaceHeader, '--investment-overview-track', `${range.minimum}px`);
            }
        }
        appliedRange = range;
        if (headerHeight) syncHeader();
        if (detail && !inlineDetailFollowFrame) layoutInlineStockDetail(detail, followsGrab(detail));
        if (trackChanged) scheduleOverviewChartResize();
        syncSectionResizerAria(range);
        if (holdingGrab) rebaseHoldingGrab(reportCard.getBoundingClientRect(), range);
    };
    const scheduleRatioReflow = () => {
        if (resizeFrame) return;
        const owner = generation;
        resizeFrame = windowRef.requestAnimationFrame(function reflowRatio() {
            if (owner !== generation) return;
            resizeFrame = 0;
            applyRatio();
        });
    };
    const onWindowResize = () => {
        // A previously clamped row needs positioning before the first new-size frame.
        if (isHoldingsSplit()) applyRatio();
        else scheduleRatioReflow();
    };
    const onStackedLayoutChange = () => scheduleRatioReflow();
    const followsGrab = detail => Boolean(holdingGrab?.follow) && !isStackedLayout()
        && detail?.closest('tr[data-investment-holding-detail]') === holdingGrab.row;
    const followInlineDetail = () => {
        inlineDetailFollowFrame = 0;
        const detail = getInlineHoldingsDetail();
        if (followsGrab(detail)) layoutInlineStockDetail(detail, true);
    };
    const endGrab = () => {
        const grab = holdingGrab;
        holdingGrab = null;
        if (inlineDetailFollowFrame) windowRef.cancelAnimationFrame(inlineDetailFollowFrame);
        inlineDetailFollowFrame = 0;
        const {row, scroll} = grab || {};
        const sameDisclosure = () => row && getHoldingsScroll() === scroll
            && row.previousElementSibling === grab.owner && row.dataset?.investmentHoldingDetail === grab.ticker
            && scroll.querySelector('tr[data-investment-holding-detail]') === row;
        const position = grab?.cancelled && sameDisclosure() && currentHoldingPosition(scroll, row);
        if (position) position.follow = false;
        // Resolve the latent ratio against the current viewport before restoring
        // any offset. Never carry a cancelled gesture over to another disclosure.
        windowRef.dispatchEvent(new Event('resize'));
        if (!position || !row.isConnected || !sameDisclosure() || holdingPositions.get(row) !== position) return;
        const changed = grabViewport(scroll, row).some((value, i) => value !== grab.viewport[i]);
        position.follow = grab.startFollow && position.userTop === undefined && position.userOuterTop === undefined;
        // An unchanged inner table can occupy a much shorter workspace now.
        // Roll back the split, then let the current layout place a followed row.
        const latest = disclosureSettles.get(row);
        const completed = latest !== grab.disclosure && grab.startFollow;
        if (position.follow && (changed || completed)) {
            settleInvestmentHoldingRow(scroll, row, getInlineHoldingsDetail() || row, {stacked: isStackedLayout()});
            return;
        }
        const inner = position.userTop
            ?? (completed ? latest.top : undefined)
            ?? (changed && grab.startFollow && !grab.follow ? scroll.scrollTop : grab.startTop);
        const target = Math.min(inner, Math.max(0, scroll.scrollHeight - scroll.clientHeight));
        if (target !== scroll.scrollTop) scroll.scrollTo({top: target, behavior: 'instant'});
        const outer = position.userOuterTop
            ?? (completed ? latest.outerTop : undefined)
            ?? (changed && grab.startFollow ? workspaceHeader.scrollTop : grab.startOuterTop);
        if (position.workspace && outer !== workspaceHeader.scrollTop) {
            workspaceHeader.scrollTo({top: outer, behavior: 'instant'});
        }
        position.top = scroll.scrollTop;
        recordWorkspaceLayout(position);
    };
    const ResizeObserverClass = windowRef.ResizeObserver || globalThis.ResizeObserver;
    const MutationObserverClass = windowRef.MutationObserver || globalThis.MutationObserver;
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
    // A font swap can move a row without changing either observed box.
    const fonts = ownsHoldingsSplit ? documentRef?.fonts : null;
    const onFontLayout = () => {
        if (hasHoldingsPanel()) scheduleRatioReflow();
    };
    const attach = (restoring = false) => {
        const unbind = windowRef.WORTHWARD_RESIZER.bind(sectionResizer, {
            axis: 'block',
            root: workspaceHeader,
            getRange: inputRange,
            getValue,
            setValue,
            valueFromPointer,
            hasPendingPointerDelta: (clientY) => holdingGrab && clientY !== holdingGrab.lastY,
            // The written track can expose a one-pixel floor shortfall. Resolve
            // the range first, then announce the actual height after correction.
            syncCommittedAria: ownsHoldingsSplit ? () => syncSectionResizerAria(getRange()) : null,
            step: 16,
            largeStep: 48,
            suppressKeysDuringDrag: ownsHoldingsSplit,
            onEnd: endGrab,
        });
        if (typeof stackedLayoutMedia?.addEventListener === 'function') {
            stackedLayoutMedia.addEventListener('change', onStackedLayoutChange);
        } else if (typeof stackedLayoutMedia?.addListener === 'function') {
            stackedLayoutMedia.addListener(onStackedLayoutChange);
        }
        const observer = typeof ResizeObserverClass === 'function'
            ? new ResizeObserverClass(whileAttached(scheduleRatioReflow))
            : null;
        observer?.observe(workspaceHeader);
        observer?.observe(reportCard);
        if (ownsHoldingsSplit && isElement(summaryCard)) observer?.observe(summaryCard, {box: 'border-box'});
        if (observeHistorySurfaceResize) observer?.observe(historySurface);
        mutationObserver = typeof MutationObserverClass === 'function'
            ? new MutationObserverClass(whileAttached((records) => {
                // Column alignment can wrap the header later in the same resize frame.
                // Recalculate the stacked floor before that width change paints.
                if (stackedShell && isStackedLayout()
                    && records.some(record => record.target === stackedShell && record.attributeName === 'style')
                    && stackedHeaderHeight !== stackedShell.querySelector(':scope > [data-table-header]')?.offsetHeight) {
                    applyRatio();
                }
                const hasRelevantMutation = records.some((record) => {
                    const target = isElement(record.target)
                        ? record.target
                        : record.target?.parentElement;
                    if ((record.type === 'characterData' || isTextOnlyChildListMutation(record))
                        && !(ownsHoldingsSplit && target?.closest?.(
                            'tr[data-investment-holdings-ticker], .investment-holdings-table-shell > [data-table-header]',
                        ))) {
                        return false;
                    }
                    if (target?.closest?.(hoverOverlaySelector)) return false;
                    if (ignoreMutationSelector && target?.closest?.(ignoreMutationSelector)) return false;
                    return true;
                });
                if (hasRelevantMutation) scheduleRatioReflow();
            }))
            : null;
        mutationObserver?.observe(reportCard, {
            attributes: true,
            attributeFilter: ['hidden'],
            characterData: ownsHoldingsSplit,
            childList: true,
            subtree: true,
        });
        mutationObserver?.observe(historySurface, {childList: true, subtree: true});
        // A face can change header wrapping before the FontFaceSet fires loadingdone.
        // Reconcile the overlay and the row padding before the next frame reads either box.
        const watchedFaces = new WeakSet();
        const onFaceLoaded = whileAttached(() => {
            if (hasHoldingsPanel()) applyRatio();
        });
        const watchPendingFonts = () => {
            for (const face of Array.from(fonts || [])) {
                if (face.status !== 'loading' || watchedFaces.has(face)) continue;
                watchedFaces.add(face);
                face.loaded.then(onFaceLoaded, onFaceLoaded);
            }
        };
        watchPendingFonts();
        fonts?.addEventListener?.('loading', watchPendingFonts);
        fonts?.addEventListener?.('loadingdone', onFontLayout);
        if (restoring) {
            applyRatio();
            scheduleOverviewChartResize();
        } else scheduleRatioReflow();
        windowRef.addEventListener('resize', onWindowResize, {passive: true});
        if (ownsHoldingsSplit) workspaceHeader.addEventListener?.(INVESTMENT_HOLDING_DETAIL_CLOSED, applyRatio);
        const onOverviewMinimumChange = () => scheduleRatioReflow();
        if (typeof overviewMinimumChangeEvent === 'string' && overviewMinimumChangeEvent) {
            workspaceHeader.addEventListener(overviewMinimumChangeEvent, onOverviewMinimumChange);
        }
        let inputFrame = 0;
        const clearWorkspaceInput = () => {
            inputFrame = 0;
            pendingWorkspaceInput.delete(workspaceHeader);
        };
        const onWorkspaceInput = event => {
            if (event.type === 'wheel' && !event.deltaY) return;
            if (event.type === 'pointerdown' && event.target !== workspaceHeader) return;
            if (event.type === 'keydown' && (event.target === sectionResizer
                || !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key))) return;
            if (inputFrame) windowRef.cancelAnimationFrame(inputFrame);
            pendingWorkspaceInput.add(workspaceHeader);
            inputFrame = requestLayoutFrame(() => {
                // The observer can queue its own frame after this input but
                // before the scroll event. Keep the signal through that batch.
                if (resizeFrame || inlineDetailFollowFrame) inputFrame = requestLayoutFrame(clearWorkspaceInput);
                else clearWorkspaceInput();
            });
        };
        const inputEvents = ownsHoldingsSplit ? ['wheel', 'touchmove', 'pointerdown', 'keydown'] : [];
        for (const type of inputEvents) {
            workspaceHeader.addEventListener(type, onWorkspaceInput, {capture: true, passive: true});
        }
        return () => {
            unbind();
            for (const type of inputEvents) {
                workspaceHeader.removeEventListener(type, onWorkspaceInput, {capture: true});
            }
            if (inputFrame) windowRef.cancelAnimationFrame(inputFrame);
            clearWorkspaceInput();
            generation++;
            observer?.disconnect();
            mutationObserver?.disconnect();
            stackedShell = null;
            fonts?.removeEventListener?.('loading', watchPendingFonts);
            fonts?.removeEventListener?.('loadingdone', onFontLayout);
            windowRef.removeEventListener('resize', onWindowResize);
            if (ownsHoldingsSplit) workspaceHeader.removeEventListener?.(INVESTMENT_HOLDING_DETAIL_CLOSED, applyRatio);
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
            resizeFrame = 0;
            chartResizeFrame = 0;
        };
    };
    let detach = attach();
    const suspend = () => {
        const release = detach;
        detach = null;
        release?.();
    };
    const cleanup = () => {
        if (sectionBindings.get(sectionResizer) !== cleanup) return;
        sectionBindings.delete(sectionResizer);
        windowRef.removeEventListener('pagehide', onPageHide);
        windowRef.removeEventListener('pageshow', onPageShow);
        suspend();
    };
    const onPageHide = (event) => {
        if (event.persisted) suspend();
        else cleanup();
    };
    const onPageShow = (event) => {
        if (!event.persisted || detach || sectionBindings.get(sectionResizer) !== cleanup) return;
        detach = attach(true);
    };
    sectionBindings.set(sectionResizer, cleanup);
    windowRef.addEventListener('pagehide', onPageHide);
    windowRef.addEventListener('pageshow', onPageShow);
    return cleanup;
}
