/**
 * Investment stock-details composition and chart runtime.
 *
 * Code version: v0.46.1
 * - Fixed: Refresh the linked hover when the cursor time or source changes.
 * - Changed: Share calendar coordinates and hover with the portfolio chart.
 * - Changed: Load the shared daily replay utilities.
 * - Changed: Load the shared account FX and valuation utilities.
 * - Refactored: Share axis geometry, date labels, and chart lifecycle with portfolio charts.
 * - Fixed: Simultaneously expanded Holdings charts share their plot boundaries.
 * - Added: Use local lot assignments in Portfolio realized P&L.
 * - Added: Portfolio-level realized P&L alongside broker-attributed sell rows.
 * - Fixed: The live marker uses the same endpoint as the daily and intraday price plots.
 * - Fixed: Uses the current Investment data-utils cache version.
 * - Fixed: Loads retained historical evidence for omitted-ticker P&L reconciliation.
 * - Fixed: Historical P&L uses independent realized and point-in-time basis coverage.
 * - Fixed: Personal chip bars use one uniform vertical thickness.
 * - Changed: Loads the shared current-cash FX provenance utilities.
 * - Added: Personal chips and immutable entry-price anchors share the price axis.
 * - Fixed: Historical hover restores the latest allocation and chip snapshot.
 * - Changed: Loads debit-card cashback-aware data utilities.
 * - Fixed: Uses the audited dated cash and realized-basis helpers.
 * - Fixed: Loads residual transfer-basis conservation in data utilities.
 * - Changed: Loads Investment data utilities v1.121.0.
 * - Changed: Loads Investment data utilities v1.120.5.
 * - Changed: Loads settlement utilities with either-side and optional fees.
 * - Changed: Stock details x-axis labels use the shared pixel-space date layout
 *   and never show a time of day.
 * - Changed: Reuses the shared live-marker primitive for the live price endpoint.
 * - Changed: Loads Investment data utilities v1.120.3 and the shared stable
 *   replay-order helpers.
 * - Optimized: Pointer hover commits are animation-frame coalesced, static
 *   trade-marker Glow fields are cached, and theme changes update in place.
 * Historical changes are recorded in docs/INVESTMENT_FRONTEND_CHANGELOG.md.
 */

import '../backtest/distributions.js?v=backtest-distributions-v1.1.0';
import '../backtest/probability-grid.js?v=backtest-probability-grid-v0.35.0';
import {holdingsPointerHandlers, holdingsTooltipPosition} from './holdings-cursor.js?v=investment-holdings-cursor-v1.0.0';
import {holdingsScaleType} from './holdings-timeline.js?v=investment-holdings-timeline-v1.0.0';
import {investmentHoldingsChartAlignmentPlugin, requestInvestmentHoldingsPlotAlignment} from './holdings-chart-alignment.js?v=investment-holdings-chart-alignment-v1.1.0';
import {
    buildPixelPaddedValueScale,
    createInvestmentDateAxisLabelPlugin,
    getOrCreateInvestmentChartTooltip,
    hideInvestmentChartTooltip,
    measureInvestmentValueAxisWidth,
    parseInvestmentChartLabel as parseRawDate,
    renderInvestmentChartTooltipRows,
} from './chart-primitives.js?v=investment-chart-primitives-v1.1.0';
import {
    attachInvestmentChartLifecycle,
    investmentChartLifecyclePlugin,
} from './chart-lifecycle.js?v=investment-chart-lifecycle-v1.0.1';

import {
    aggregateInvestmentScopedPositionStates,
    isInvestmentRealizedPnlUnavailable,
    parseInvestmentOptionalNumber,
} from './data-utils.js?v=investment-data-utils-v1.130.1';
import {
    INVESTMENT_TRADE_MARKER_GLOW_MAX_DISTANCE_PX,
    INVESTMENT_TRADE_MARKER_GLOW_MAX_NEIGHBORS,
    INVESTMENT_TRADE_MARKER_GLOW_MAX_PATH_DEVIATION_RATIO,
    INVESTMENT_TRADE_MARKER_GLOW_SAFE_PADDING_PX,
    INVESTMENT_TRADE_MARKER_GLOW_TREND_TOLERANCE_RATIO,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_BOUNDARY_SAMPLES,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_EDGE_PADDING_PX,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_FIELD_RESOLUTION,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_FIELD_SOFTENING_PX,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_FIELD_THRESHOLD,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_FIELD_VISUAL_GAIN,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_MIN_STRENGTH,
    INVESTMENT_TRADE_MARKER_MAX_RADIUS_PX,
    drawInvestmentTradeMarkerCircle,
    drawInvestmentTradeMarkerGlow,
    resolveInvestmentTradeMarkerGlowLinks,
    resolveInvestmentTradeMarkerGlowZoneFieldIntensity,
    resolveInvestmentTradeMarkerGlowZones,
    resolveInvestmentTradeMarkerColorWithAlpha,
    resolveInvestmentTradeMarkerRadius,
} from './trade-marker-glow.js?v=investment-trade-marker-glow-v1.0.2';
import {resolveStockDetailsHover} from './stock-details-hover.js?v=investment-stock-details-hover-v1.0.0';
import {
    buildInvestmentIntradayDayBoundaries,
    buildInvestmentIntradayDayFallbackIndex,
    buildInvestmentStockDetailsRealizedPnlTimeline,
    createInvestmentStockDetailsIncomeLookup,
    getInvestmentStockDetailsAveragePriceLabel,
    getInvestmentStockDetailsTransactionSessionType,
    getInvestmentTradeSessionType,
    isInvestmentStockDetailsIntradayRange,
    isInvestmentTransactionDateOnly,
    normalizeInvestmentIntradayMinuteKey,
    normalizeInvestmentStockDetailsIntradayRows,
    normalizeInvestmentRange,
    parseInvestmentIntradayTimestamp,
    resolveInvestmentStockDetailsCumulativeRealizedPnl,
    resolveInvestmentStockDetailsDailySnapshotIndex,
    resolveInvestmentStockDetailsTrailingOffHoursAnchorDayKey,
} from './stock-details-range.js?v=investment-stock-details-range-v1.1.0';
import {
    createInvestmentStockDetailsMetrics,
} from './stock-details-metrics.js?v=investment-stock-details-metrics-v1.1.0';
import {
    buildInvestmentStockDetailsChipSnapshot,
    reconcileInvestmentStockDetailsChipAnchors,
    repriceInvestmentStockDetailsChipSnapshot,
} from './stock-details-chips.js?v=investment-stock-details-chips-v1.1.0';
import {
    applyInvestmentStockDetailsHorizontalGuideStyle,
    createInvestmentStockDetailsChipChart,
} from './stock-details-chip-chart.js?v=investment-stock-details-chip-chart-v1.5.4';

const aggregateInvestmentStockDetailPositionStates = aggregateInvestmentScopedPositionStates;

export const INVESTMENT_STOCK_DETAILS_MODULE_VERSION = 'v0.46.1';

export function resolveInvestmentStockDetailsHistoricalUnrealizedPnl(snapshot, {
    ledgerDate,
    quoteCurrency,
    fxTimeline,
    baseCurrency,
    convertAmountToBaseCurrency,
    securityTransferPnlUnavailable = false,
} = {}) {
    const shares = parseInvestmentOptionalNumber(snapshot?.shares);
    const closePrice = parseInvestmentOptionalNumber(snapshot?.close);
    const averagePrice = parseInvestmentOptionalNumber(snapshot?.averagePrice);
    if (
        securityTransferPnlUnavailable
        || !ledgerDate
        || shares === null
        || Math.abs(shares) <= 1e-9
        || closePrice === null
        || closePrice <= 0
        || averagePrice === null
        || averagePrice < 0
        || snapshot?.hasMixedPositionCurrencies === true
        || (snapshot?.costBasisStatus && snapshot.costBasisStatus !== 'known')
    ) return null;

    const unrealizedPnlLocal = shares > 0
        ? (closePrice - averagePrice) * shares
        : (averagePrice - closePrice) * Math.abs(shares);
    const unrealizedPnl = convertAmountToBaseCurrency(
        unrealizedPnlLocal, quoteCurrency, ledgerDate, fxTimeline, baseCurrency,
    );
    return Number.isFinite(unrealizedPnl) ? unrealizedPnl : null;
}

export {
    INVESTMENT_TRADE_MARKER_GLOW_MAX_DISTANCE_PX,
    INVESTMENT_TRADE_MARKER_GLOW_MAX_NEIGHBORS,
    INVESTMENT_TRADE_MARKER_GLOW_MAX_PATH_DEVIATION_RATIO,
    INVESTMENT_TRADE_MARKER_GLOW_SAFE_PADDING_PX,
    INVESTMENT_TRADE_MARKER_GLOW_TREND_TOLERANCE_RATIO,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_BOUNDARY_SAMPLES,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_EDGE_PADDING_PX,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_FIELD_RESOLUTION,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_FIELD_SOFTENING_PX,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_FIELD_THRESHOLD,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_FIELD_VISUAL_GAIN,
    INVESTMENT_TRADE_MARKER_GLOW_ZONE_MIN_STRENGTH,
    INVESTMENT_TRADE_MARKER_MAX_RADIUS_PX,
    buildInvestmentIntradayDayBoundaries,
    buildInvestmentIntradayDayFallbackIndex,
    buildInvestmentStockDetailsRealizedPnlTimeline,
    drawInvestmentTradeMarkerCircle,
    drawInvestmentTradeMarkerGlow,
    getInvestmentStockDetailsAveragePriceLabel,
    getInvestmentStockDetailsTransactionSessionType,
    getInvestmentTradeSessionType,
    isInvestmentStockDetailsIntradayRange,
    isInvestmentTransactionDateOnly,
    normalizeInvestmentIntradayMinuteKey,
    normalizeInvestmentStockDetailsIntradayRows,
    normalizeInvestmentRange,
    parseInvestmentIntradayTimestamp,
    resolveInvestmentStockDetailsCumulativeRealizedPnl,
    resolveInvestmentStockDetailsDailySnapshotIndex,
    resolveInvestmentStockDetailsTrailingOffHoursAnchorDayKey,
    resolveInvestmentTradeMarkerGlowLinks,
    resolveInvestmentTradeMarkerGlowZoneFieldIntensity,
    resolveInvestmentTradeMarkerGlowZones,
    resolveInvestmentTradeMarkerRadius,
};


export {
    aggregateInvestmentScopedPositionStates as aggregateInvestmentStockDetailPositionStates,
};

export function drawInvestmentYAxisValueBadge(chartInstance, {
    y,
    value,
    formattedValue,
    formatTickLabel = (tickValue) => String(tickValue ?? ''),
    fillColor = '#0055cc',
    boundsProperty = '',
    boundsAliases = {},
} = {}) {
    const sharedDrawer = globalThis.WORTHWARD_CHART_AXIS?.drawYAxisValueBadge;
    if (typeof sharedDrawer !== 'function') return null;
    return sharedDrawer(chartInstance, {
        y,
        value,
        formattedValue,
        formatTickLabel,
        fillColor,
        boundsProperty,
        boundsAliases,
    });
}

export function createInvestmentStockDetailsUtils({
    INVESTMENT_SURFACE_LAYOUT_SETTLE_MS,
    adjustTradePriceForRenderedSeries,
    applyInvestmentTransactionToState,
    buildInvestmentFxRateTimeline,
    buildInvestmentAxisTickIndexes,
    buildInvestmentIntradayDayBoundaries,
    buildInvestmentIntradayDayFallbackIndex,
    buildInvestmentPortfolioSellAttribution,
    buildRenderedSplitFactorHints,
    buildTickerPriceIndex,
    classifyInvestmentRealizedCashFlow,
    clearInvestmentHistoryHighlights,
    clearInvestmentStockDetailHighlights,
    clearInvestmentStockDetailsVisibleLayoutTimer,
    compareInvestmentTransactions,
    sortInvestmentTransactionsForReplay,
    sortInvestmentTaxLotTransactions,
    constrainTickerDatesToSharedRange,
    convertAmountToBaseCurrency,
    createPositionState,
    formatAmount,
    formatAmountWithCurrency,
    formatEventType,
    formatHoldingsMoney,
    formatHoldingsPosition,
    formatInvestmentFullDateLines,
    formatInvestmentFullDateParts,
    formatMetricLossAmount,
    formatMetricLossAmountWithCurrency,
    formatTransactionCommissionDisplay,
    formatTransactionCurrency,
    formatTransactionDateDisplay,
    formatTransactionDescription,
    getIndexedClosePriceOnOrBefore,
    getInvestmentBaseCurrency,
    getInvestmentBrokerMeta,
    getInvestmentChartPointsCache,
    getInvestmentCanonicalTicker,
    getInvestmentMarketStoreTickerCandidates,
    getInvestmentProcessedTransactionsCache,
    getInvestmentStockDetailsPnlSummary = () => null,
    getInvestmentStockDetailsPanel,
    getInvestmentStockDetailsPriceChartInstance,
    getInvestmentStockDetailsPriceChartRequestSerial,
    getInvestmentStockDetailsRangeLabels,
    getInvestmentStockDetailsRealtimePulseTarget = () => null,
    getInvestmentTradeSessionType,
    getMoneyMarketTickerSet,
    getNormalizedTransactionType,
    getSelectedInvestmentStockDetailsRange,
    getTickerQuoteCurrency,
    getTransactionAmount,
    getTransactionBrokerCode,
    getTransactionBrokerRealizedPnl,
    getTransactionCommission,
    getTransactionEffectiveUnitPrice,
    getTransactionPrice,
    getTransactionQuantity,
    getTransactionLotScope,
    getTransactionLotScopeKey,
    getTransactionValuationQuantity,
    getSignedMetricClass = () => '',
    incrementInvestmentStockDetailsPriceChartRequestSerial,
    isFlatPosition,
    isInvestmentStockDetailsIntradayRange,
    loadInvestmentStockDetailsIntradayRows,
    normalizeInvestmentLedgerNos,
    normalizeInvestmentStockDetailsRange,
    normalizeInvestmentTicker,
    normalizeInvestmentIntradayMinuteKey,
    normalizeLedgerDate,
    normalizePriceHistoryPayload,
    portfolioLotAssignments,
    renderInvestmentBrokerCell,
    resolveInvestmentTheme,
    setActiveStockDetailsHoverPointRecord,
    setInvestmentStockDetailsPriceChartInstance,
    shouldRunInvestmentRealtimeQuotes = () => false,
    shouldTrackHoldingTicker,
    syncInvestmentHoverLinkedViews,
    syncInvestmentStockDetailsDonutFromInteraction,
    syncInvestmentSharePreview,
    waitForInvestmentStableElementBox,
}) {
    function buildInvestmentStockDetailRows(processedTransactions, ticker) {
        const normalizedTicker = getInvestmentCanonicalTicker(ticker);
        if (!normalizedTicker) return [];
        const sourceTransactions = Array.isArray(processedTransactions) ? processedTransactions : [];
        const stockStates = new Map();
        const moneyMarketTickers = getMoneyMarketTickerSet();
        const priceHistoryRows = window.WORTHWARD_INVESTMENT_DATA?.price_history_by_ticker || {};
        const tickerPriceIndex = buildTickerPriceIndex(normalizePriceHistoryPayload(priceHistoryRows));
        const renderedSplitFactorHints = buildRenderedSplitFactorHints(processedTransactions, tickerPriceIndex);
        let lastKnownTickerPrice = null;
        const detailRowsBySourceIndex = new Map();
        const sourceIndexes = new Map(
            sourceTransactions.map((txn, sourceIndex) => [txn, sourceIndex]),
        );
        const tickerTransactions = sourceTransactions.filter(
            (txn) => getInvestmentCanonicalTicker(txn?.ticker) === normalizedTicker,
        );
        const getValuationQuantity = (txn) => getTransactionValuationQuantity(
            txn, tickerPriceIndex, renderedSplitFactorHints,
        );
        const appliedAssignments = new Set();
        const portfolioSellAttribution = buildInvestmentPortfolioSellAttribution?.(
            tickerTransactions, getValuationQuantity, {lotAssignments: portfolioLotAssignments, appliedAssignments},
        );
        sortInvestmentTaxLotTransactions(tickerTransactions).forEach((txn) => {
            const sourceIndex = sourceIndexes.get(txn);
            const normalizedType = getNormalizedTransactionType(txn);
            const lotScopeKey = getTransactionLotScopeKey(txn, normalizedTicker);
            if (!stockStates.has(lotScopeKey)) {
                stockStates.set(lotScopeKey, createPositionState(normalizedTicker));
            }
            const stockState = stockStates.get(lotScopeKey);
            const valuationQuantity = getValuationQuantity(txn);
            const transactionPrice = getTransactionPrice(txn);
            let realizedPnl = null;
            const computedRealizedPnl = applyInvestmentTransactionToState(
                stockState,
                txn,
                normalizedType,
                valuationQuantity,
                getTransactionAmount(txn),
                normalizeLedgerDate(txn?.date),
                {
                    unitPriceOverride: getTransactionEffectiveUnitPrice(txn, valuationQuantity),
                },
            );
            if (normalizedType === 'sell') {
                realizedPnl = getTransactionBrokerRealizedPnl(txn) ?? computedRealizedPnl;
            } else if (['dividend', 'foreign_tax_withholding', 'payment_in_lieu', 'adjustment'].includes(normalizedType)) {
                realizedPnl = computedRealizedPnl;
            }
            if (shouldTrackHoldingTicker(txn) && Number.isFinite(transactionPrice) && transactionPrice > 0) {
                lastKnownTickerPrice = transactionPrice;
            }
            const holdingQuantity = Number(txn?.holdings?.[normalizedTicker]);
            const safeHoldingQuantity = Number.isFinite(holdingQuantity) ? holdingQuantity : 0;
            let rowMarketValue = null;
            if (!isFlatPosition(safeHoldingQuantity)) {
                const valuationDate = normalizeLedgerDate(txn?.date);
                const isMoneyMarketTicker = moneyMarketTickers.has(normalizedTicker);
                let closePrice = getIndexedClosePriceOnOrBefore(tickerPriceIndex[normalizedTicker], valuationDate);
                if (isMoneyMarketTicker) {
                    const sameDaySellPrice = getNormalizedTransactionType(txn) === 'sell' ? transactionPrice : null;
                    const anchoredPrice = txn.money_market_anchors?.[normalizedTicker];
                    closePrice = sameDaySellPrice ?? anchoredPrice ?? closePrice;
                }
                if ((!Number.isFinite(closePrice) || Math.abs(closePrice) < 1e-9) && Number.isFinite(lastKnownTickerPrice) && lastKnownTickerPrice > 0) {
                    closePrice = lastKnownTickerPrice;
                }
                if (Number.isFinite(closePrice)) {
                    rowMarketValue = safeHoldingQuantity * closePrice;
                }
            }
            detailRowsBySourceIndex.set(sourceIndex, {
                ...txn,
                rowMarketValue,
                rowRealizedPnl: Number.isFinite(realizedPnl) ? realizedPnl : null,
                rowPortfolioRealizedPnl: portfolioSellAttribution?.get(txn) ?? null,
                rowPortfolioUsesAssignedLots: appliedAssignments.has(txn),
            });
        });
        return sourceTransactions
            .map((txn, sourceIndex) => detailRowsBySourceIndex.get(sourceIndex) || null)
            .filter(Boolean)
            .reverse();
    }

    const {
        buildInvestmentStockDetailBrokerMetrics,
        getInvestmentStockDetailsAutoRangeContext,
        getStockDetailRealizedBreakdown,
    } = createInvestmentStockDetailsMetrics({
        applyInvestmentTransactionToState,
        buildInvestmentFxRateTimeline,
        buildRenderedSplitFactorHints,
        buildTickerPriceIndex,
        compareInvestmentTransactions,
        sortInvestmentTaxLotTransactions,
        sortInvestmentTransactionsForReplay,
        convertAmountToBaseCurrency,
        createPositionState,
        formatHoldingsMoney,
        formatHoldingsPosition,
        formatMetricLossAmount,
        formatMetricLossAmountWithCurrency,
        formatTransactionCurrency,
        getInvestmentBaseCurrency,
        getInvestmentBrokerMeta,
        getInvestmentCanonicalTicker,
        getInvestmentProcessedTransactionsCache,
        getNormalizedTransactionType,
        getTickerQuoteCurrency,
        getTransactionAmount,
        getTransactionBrokerCode,
        getTransactionCommission,
        getTransactionEffectiveUnitPrice,
        getTransactionLotScope,
        getTransactionLotScopeKey,
        getTransactionQuantity,
        getTransactionValuationQuantity,
        isFlatPosition,
        normalizeInvestmentLedgerDate: normalizeLedgerDate,
        normalizePriceHistoryPayload,
    });
    function destroyInvestmentStockDetailsPriceChart() {
        incrementInvestmentStockDetailsPriceChartRequestSerial();
        hideInvestmentChartTooltip('data-investment-stock-details-tooltip');
        clearInvestmentStockDetailsVisibleLayoutTimer();
        const chartInstance = getInvestmentStockDetailsPriceChartInstance();
        if (chartInstance) {
            const chartCanvas = chartInstance.canvas;
            if (chartCanvas) {
                chartCanvas._stockDetailsChipChart?.destroy();
                chartCanvas._stockDetailsChipChart = null;
                chartCanvas._scheduleLayoutSync = null;
                chartCanvas._syncInvestmentStockDetailsRealtimePulse = null;
                chartCanvas._syncInvestmentStockDetailsTheme = null;
                chartCanvas._investmentStockDetailsChart = null;
            }
            chartInstance.destroy();
            setInvestmentStockDetailsPriceChartInstance(null);
        }
        setActiveStockDetailsHoverPointRecord(null);
    }

    async function renderInvestmentStockDetailsPriceChart(ticker, detailRows = []) {
        const investmentStockDetailsPanel = getInvestmentStockDetailsPanel();
        const chartHost = investmentStockDetailsPanel?.querySelector('[data-investment-stock-price-chart]');
        if (!(chartHost instanceof HTMLElement)) {
            destroyInvestmentStockDetailsPriceChart();
            return;
        }

        destroyInvestmentStockDetailsPriceChart();
        const renderRequestId = getInvestmentStockDetailsPriceChartRequestSerial();
        const normalizedTicker = getInvestmentCanonicalTicker(ticker);
        if (!normalizedTicker || !window.Chart) {
            chartHost.innerHTML = '<div class="investment-stock-details-price-chart-empty">Price history is unavailable for this ticker.</div>';
            return;
        }

        const pnlSummary = getInvestmentStockDetailsPnlSummary(normalizedTicker) || {};
        const baseCurrency = getInvestmentBaseCurrency();
        const quoteCurrency = String(
            pnlSummary.quoteCurrency || getTickerQuoteCurrency(normalizedTicker) || baseCurrency,
        ).trim().toUpperCase() || baseCurrency;
        const processedTransactions = getInvestmentProcessedTransactionsCache();
        const orderedTransactions = sortInvestmentTransactionsForReplay(
            Array.isArray(processedTransactions) ? processedTransactions : [],
        );
        const fxTimeline = buildInvestmentFxRateTimeline(orderedTransactions, baseCurrency);
        const canonicalReconciliation = pnlSummary.realizedPnlReconciliation;
        const realizedPnlByDate = (
            canonicalReconciliation
            && Object.prototype.hasOwnProperty.call(canonicalReconciliation, 'realizedPnlByDate')
        ) ? canonicalReconciliation.realizedPnlByDate : pnlSummary.realizedPnlByDate;
        const realizedPnlTimeline = buildInvestmentStockDetailsRealizedPnlTimeline(
            realizedPnlByDate,
            normalizeLedgerDate,
        );
        const incomeAt = createInvestmentStockDetailsIncomeLookup({
            detailRows, accounts: pnlSummary.realizedPnlAccounts || [], baseCurrency,
            normalizeLedgerDate, getNormalizedTransactionType, classifyInvestmentRealizedCashFlow,
            getTransactionLotScope, getTransactionAmount,
        });
        const fallbackRealizedPnl = parseInvestmentOptionalNumber(
            canonicalReconciliation
            && Object.prototype.hasOwnProperty.call(canonicalReconciliation, 'realizedPnl')
                ? canonicalReconciliation.realizedPnl
                : pnlSummary.realizedPnl,
        );
        const resolveHistoricalRealizedPnl = (ledgerDate, isLatestPoint = false) => {
            if (isInvestmentRealizedPnlUnavailable(pnlSummary)) return null;
            if (canonicalReconciliation?.timelineCoverage === 'latest_only') {
                return isLatestPoint ? fallbackRealizedPnl : null;
            }
            if (realizedPnlTimeline.length) {
                return resolveInvestmentStockDetailsCumulativeRealizedPnl(realizedPnlTimeline, ledgerDate);
            }
            // A broker-only total cannot be truthfully allocated to earlier points.
            if (!Number.isFinite(fallbackRealizedPnl)) return null;
            if (Math.abs(fallbackRealizedPnl) <= 1e-9 || isLatestPoint) return fallbackRealizedPnl;
            return null;
        };
        const resolveHistoricalUnrealizedPnl = (snapshot, ledgerDate) => {
            return resolveInvestmentStockDetailsHistoricalUnrealizedPnl(snapshot, {
                ledgerDate,
                quoteCurrency,
                fxTimeline,
                baseCurrency,
                convertAmountToBaseCurrency,
                securityTransferPnlUnavailable: pnlSummary.securityTransferPnlUnavailable === true,
            });
        };

        const normalizedRange = normalizeInvestmentStockDetailsRange(getSelectedInvestmentStockDetailsRange());
        let intradayRows = [];
        if (isInvestmentStockDetailsIntradayRange(normalizedRange)) {
            chartHost.innerHTML = '<div class="investment-stock-details-price-chart-empty">Loading 1-minute price history...</div>';
            try {
                intradayRows = await loadInvestmentStockDetailsIntradayRows(normalizedTicker, normalizedRange);
            } catch (error) {
                console.warn(error);
                intradayRows = [];
            }
            if (renderRequestId !== getInvestmentStockDetailsPriceChartRequestSerial()) return;
        }

        const priceHistoryByTicker = normalizePriceHistoryPayload(window.WORTHWARD_INVESTMENT_DATA?.price_history_by_ticker || {});
        const tickerPriceIndex = buildTickerPriceIndex(priceHistoryByTicker);
        const tickerPriceMap = getInvestmentMarketStoreTickerCandidates(normalizedTicker).reduce((selectedMap, candidate) => {
            if (selectedMap && Object.keys(selectedMap).length) return selectedMap;
            const candidateMap = priceHistoryByTicker[candidate];
            return candidateMap && typeof candidateMap === 'object' ? candidateMap : selectedMap;
        }, null) || {};
        const tickerLabels = Object.keys(tickerPriceMap).sort();
        const fullLabels = constrainTickerDatesToSharedRange(tickerLabels);
        const useIntradayCandles = Array.isArray(intradayRows) && intradayRows.length > 0;
        const stockDetailsAutoRangeContext = getInvestmentStockDetailsAutoRangeContext(normalizedTicker, detailRows);
        const labels = useIntradayCandles
            ? intradayRows.map((row) => String(row?.date || ''))
            : getInvestmentStockDetailsRangeLabels(fullLabels, normalizedRange, stockDetailsAutoRangeContext);
        const closeValues = useIntradayCandles
            ? labels.map((_, index) => {
                const close = Number(intradayRows[index]?.close);
                return Number.isFinite(close) && close > 0 ? close : null;
            })
            : labels.map((date) => {
                const close = Number(tickerPriceMap[date]);
                return Number.isFinite(close) && close > 0 ? close : null;
            });
        const historicalPointCount = labels.length;
        const latestVisibleHistoryLabel = String(labels[labels.length - 1] || '');
        const openValues = useIntradayCandles
            ? labels.map((_, index) => {
                const open = Number(intradayRows[index]?.open);
                return Number.isFinite(open) && open > 0 ? open : null;
            })
            : [];
        const highValues = useIntradayCandles
            ? labels.map((_, index) => {
                const high = Number(intradayRows[index]?.high);
                return Number.isFinite(high) && high > 0 ? high : null;
            })
            : [];
        const lowValues = useIntradayCandles
            ? labels.map((_, index) => {
                const low = Number(intradayRows[index]?.low);
                return Number.isFinite(low) && low > 0 ? low : null;
            })
            : [];
        if (
            (!tickerLabels.length && !useIntradayCandles)
            || !closeValues.some((value) => Number.isFinite(value) && value > 0)
        ) {
            chartHost.innerHTML = '<div class="investment-stock-details-price-chart-empty">Price history is unavailable for this ticker.</div>';
            return;
        }
        const latestAvailableLabel = String(
            useIntradayCandles
                ? intradayRows[intradayRows.length - 1]?.date || ''
                : fullLabels[fullLabels.length - 1] || ''
        );
        const shouldRenderRealtimePulse = Boolean(
            latestAvailableLabel
            && latestVisibleHistoryLabel === latestAvailableLabel
            && !(normalizedRange === 'auto' && stockDetailsAutoRangeContext?.isOpenPosition === false)
        );
        const getRealtimePulseTarget = () => {
            if (!shouldRenderRealtimePulse || !shouldRunInvestmentRealtimeQuotes()) {
                return null;
            }
            const target = getInvestmentStockDetailsRealtimePulseTarget(normalizedTicker);
            const price = Number(target?.price);
            return Number.isFinite(price) && price > 0 ? { ...target, price } : null;
        };
        let livePointIndex = -1;
        let livePointDateKey = '';
        let regularLiveDay = '';
        const syncPriceEndpoint = () => {
            const target = getRealtimePulseTarget();
            const label = normalizeInvestmentIntradayMinuteKey(target?.timestamp) || target?.dateKey;
            labels.length = historicalPointCount;
            closeValues.length = historicalPointCount;
            livePointIndex = -1;
            livePointDateKey = '';
            regularLiveDay = '';
            if (!target || !label || label < latestVisibleHistoryLabel) return;
            livePointDateKey = normalizeLedgerDate(target.dateKey);
            if (label === latestVisibleHistoryLabel && target.price === closeValues.at(-1)) {
                livePointIndex = historicalPointCount - 1;
                return;
            }
            if (!useIntradayCandles && target.session === 'intraday') regularLiveDay = livePointDateKey;
            labels.push(label);
            closeValues.push(target.price);
            livePointIndex = historicalPointCount;
        };

        await waitForInvestmentStableElementBox(chartHost, {
            minimumWidth: 160,
            minimumHeight: 180,
        });
        if (renderRequestId !== getInvestmentStockDetailsPriceChartRequestSerial()) return;

        chartHost.innerHTML = `
            <div class="investment-stock-details-price-chart-stage">
                <canvas class="investment-stock-details-price-chart-canvas"></canvas>
                <div class="trade-chart-hover-date-label investment-equity-hover-date-label" data-investment-stock-details-hover-date-label aria-hidden="true" hidden><span></span><span></span></div>
                <div class="live-marker investment-stock-details-live-marker" data-investment-stock-details-live-marker hidden aria-hidden="true"></div>
            </div>
        `;
        const canvas = chartHost.querySelector('canvas');
        const hoverDateLabel = chartHost.querySelector('[data-investment-stock-details-hover-date-label]');
        const realtimeMarkerElement = chartHost.querySelector('[data-investment-stock-details-live-marker]');
        if (!(canvas instanceof HTMLCanvasElement)) return;

        const chronologicalRows = [...(Array.isArray(detailRows) ? detailRows : [])].reverse();
        const renderedSplitFactorHints = buildRenderedSplitFactorHints(chronologicalRows, tickerPriceIndex);
        const dateIndex = new Map();
        labels.forEach((value, index) => {
            dateIndex.set(String(value), index);
            const minuteKey = normalizeInvestmentIntradayMinuteKey(value);
            if (minuteKey) dateIndex.set(minuteKey, index);
        });
        const intradayDayFallbackIndex = buildInvestmentIntradayDayFallbackIndex(labels);
        const intradayDayBoundaries = buildInvestmentIntradayDayBoundaries(labels);
        const getTransactionDatetimeValue = (txn) => String(txn?.datetime || txn?.date || '').trim();
        const getTransactionSessionType = (txn, datetimeValue) => (
            getInvestmentStockDetailsTransactionSessionType(
                txn,
                datetimeValue,
                getInvestmentTradeSessionType,
            )
        );
        const getNextVisibleIntradayDayBoundary = (ledgerDate) => {
            const normalizedLedgerDate = normalizeLedgerDate(ledgerDate);
            if (!normalizedLedgerDate) return null;
            return intradayDayBoundaries.orderedDays.find((dayBoundary) => dayBoundary.dayKey > normalizedLedgerDate) || null;
        };
        const resolveIntradayDayBoundaryForTransaction = (txn, sessionType) => {
            const ledgerDate = normalizeLedgerDate(txn?.date);
            const datetimeMatch = getTransactionDatetimeValue(txn).match(/^\d{4}-\d{2}-\d{2}(?:[T ](\d{2}):(\d{2}))/);
            const hour = datetimeMatch ? Number(datetimeMatch[1]) : null;
            const minute = datetimeMatch ? Number(datetimeMatch[2]) : null;
            const totalMinutes = Number.isInteger(hour) && Number.isInteger(minute)
                ? (hour * 60) + minute
                : null;
            if (sessionType === 'night' && Number.isFinite(totalMinutes) && totalMinutes >= 20 * 60) {
                return getNextVisibleIntradayDayBoundary(ledgerDate);
            }
            return intradayDayBoundaries.dayMap.get(ledgerDate) || null;
        };
        const getTransactionTotalMinutes = (txn) => {
            const transactionDatetimeValue = getTransactionDatetimeValue(txn);
            const datetimeMatch = transactionDatetimeValue.match(/^\d{4}-\d{2}-\d{2}(?:[T ](\d{2}):(\d{2}))/);
            const hour = datetimeMatch ? Number(datetimeMatch[1]) : null;
            const minute = datetimeMatch ? Number(datetimeMatch[2]) : null;
            return Number.isInteger(hour) && Number.isInteger(minute)
                ? (hour * 60) + minute
                : null;
        };
        const resolveTrailingOffHoursDayBoundaryForTransaction = (txn, sessionType) => {
            const lastVisibleDayBoundary = intradayDayBoundaries.orderedDays.at(-1) || null;
            const anchorDayKey = resolveInvestmentStockDetailsTrailingOffHoursAnchorDayKey(
                txn,
                sessionType,
                lastVisibleDayBoundary?.dayKey,
            );
            return anchorDayKey
                ? intradayDayBoundaries.dayMap.get(anchorDayKey) || null
                : null;
        };
        const isTransactionBeforeVisibleRange = (txn) => {
            if (!labels.length) return false;
            const firstVisibleLedgerDate = normalizeLedgerDate(labels[0]);
            const transactionLedgerDate = normalizeLedgerDate(txn?.date);
            if (!firstVisibleLedgerDate || !transactionLedgerDate) return false;
            return transactionLedgerDate < firstVisibleLedgerDate;
        };
        const isTransactionAfterVisibleRange = (txn) => {
            if (!labels.length) return false;
            const lastVisibleLedgerDate = normalizeLedgerDate(labels[labels.length - 1]);
            const transactionLedgerDate = normalizeLedgerDate(txn?.date);
            if (!lastVisibleLedgerDate || !transactionLedgerDate) return false;
            if (transactionLedgerDate > lastVisibleLedgerDate) return true;
            if (transactionLedgerDate < lastVisibleLedgerDate) return false;
            const transactionDatetimeValue = getTransactionDatetimeValue(txn);
            const sessionType = getTransactionSessionType(txn, transactionDatetimeValue);
            const totalMinutes = getTransactionTotalMinutes(txn);
            return sessionType === 'night' && Number.isFinite(totalMinutes) && totalMinutes >= 20 * 60;
        };
        const resolveTradeMarkerPrice = (markerIndex, transactionPrice) => {
            const normalizedTransactionPrice = Number(transactionPrice);
            const normalizedClosePrice = Number(closeValues[markerIndex]);
            if (Number.isFinite(normalizedTransactionPrice) && normalizedTransactionPrice > 0) {
                return adjustTradePriceForRenderedSeries(normalizedTransactionPrice, normalizedClosePrice);
            }
            return Number.isFinite(normalizedClosePrice) && normalizedClosePrice > 0
                ? normalizedClosePrice
                : null;
        };
        const resolveTradeMarkerAmount = (txn, fallbackPrice = null) => {
            const transactionAmount = Number(getTransactionAmount(txn));
            if (Number.isFinite(transactionAmount) && Math.abs(transactionAmount) > 1e-9) {
                return Math.abs(transactionAmount);
            }
            const quantity = Math.abs(Number(getTransactionQuantity(txn)));
            const transactionPrice = Number(getTransactionPrice(txn));
            const price = Math.abs(
                Number.isFinite(transactionPrice) && transactionPrice > 0
                    ? transactionPrice
                    : Number(fallbackPrice),
            );
            if (
                Number.isFinite(quantity)
                && quantity > 0
                && Number.isFinite(price)
                && price > 0
            ) {
                return quantity * price;
            }
            return 0;
        };
        const tradeMarkerPoints = chronologicalRows.reduce((accumulator, txn) => {
            const normalizedType = getNormalizedTransactionType(txn);
            if (!['buy', 'sell'].includes(normalizedType)) return accumulator;
            const transactionDatetimeValue = getTransactionDatetimeValue(txn);
            const transactionSessionType = getTransactionSessionType(txn, transactionDatetimeValue);
            const trailingOffHoursDayBoundary = useIntradayCandles
                ? resolveTrailingOffHoursDayBoundaryForTransaction(txn, transactionSessionType)
                : null;
            if (
                useIntradayCandles
                && (
                    isTransactionBeforeVisibleRange(txn)
                    || (isTransactionAfterVisibleRange(txn) && !trailingOffHoursDayBoundary)
                )
            ) {
                return accumulator;
            }
            const exactMinuteKey = normalizeInvestmentIntradayMinuteKey(transactionDatetimeValue);
            const transactionPrice = getTransactionPrice(txn);
            const ledgerDate = normalizeLedgerDate(txn?.date);
            let markerIndex = null;
            let markerPlacement = 'bar';
            let markerSessionType = 'intraday';
            let markerPrice = null;
            let markerAnchorDayKey = ledgerDate;
            if (useIntradayCandles) {
                markerSessionType = transactionSessionType;
                const exactMinuteIndex = dateIndex.get(exactMinuteKey);
                if (Number.isInteger(exactMinuteIndex)) {
                    markerIndex = exactMinuteIndex;
                    markerPrice = resolveTradeMarkerPrice(exactMinuteIndex, transactionPrice);
                } else if (trailingOffHoursDayBoundary) {
                    markerPlacement = 'trailing-gap';
                    markerIndex = trailingOffHoursDayBoundary.lastIndex;
                    markerPrice = resolveTradeMarkerPrice(markerIndex, transactionPrice);
                } else if (markerSessionType !== 'intraday') {
                    const dayBoundary = resolveIntradayDayBoundaryForTransaction(txn, markerSessionType);
                    if (dayBoundary) {
                        markerPlacement = 'gap';
                        markerAnchorDayKey = dayBoundary.dayKey;
                        markerIndex = markerSessionType === 'post' ? dayBoundary.lastIndex : dayBoundary.firstIndex;
                        markerPrice = resolveTradeMarkerPrice(markerIndex, transactionPrice);
                    }
                }
                if (!Number.isInteger(markerIndex)) {
                    markerIndex = intradayDayFallbackIndex.get(ledgerDate);
                    if (Number.isInteger(markerIndex)) {
                        markerPrice = resolveTradeMarkerPrice(markerIndex, transactionPrice);
                    }
                }
            } else {
                markerIndex = resolveInvestmentStockDetailsDailySnapshotIndex(
                    ledgerDate,
                    labels,
                    normalizeLedgerDate,
                );
                if (Number.isInteger(markerIndex)) {
                    markerPrice = resolveTradeMarkerPrice(markerIndex, transactionPrice);
                }
            }
            if (!Number.isInteger(markerIndex)) return accumulator;
            if (!Number.isFinite(markerPrice)) return accumulator;
            const marker = {
                index: markerIndex,
                x: labels[markerIndex],
                y: markerPrice,
                type: normalizedType,
                amount: resolveTradeMarkerAmount(txn, markerPrice),
                quantity: Math.abs(Number(getTransactionQuantity(txn))),
                placement: markerPlacement,
                sessionType: markerSessionType,
                ledgerDate,
                anchorDayKey: trailingOffHoursDayBoundary?.dayKey || markerAnchorDayKey,
                transactionPrice: Number.isFinite(transactionPrice) ? transactionPrice : null,
            };
            if (normalizedType === 'buy') accumulator.buy.push(marker);
            if (normalizedType === 'sell') accumulator.sell.push(marker);
            return accumulator;
        }, { buy: [], sell: [] });
        const maxTradeMarkerAmount = Math.max(
            0,
            ...[...tradeMarkerPoints.buy, ...tradeMarkerPoints.sell]
                .map((marker) => Number(marker?.amount))
                .filter((amount) => Number.isFinite(amount) && amount > 0),
        );
        const shouldReserveTrailingOffHoursGap = Boolean(
            useIntradayCandles
            && [...tradeMarkerPoints.buy, ...tradeMarkerPoints.sell]
                .some((marker) => marker?.placement === 'trailing-gap'),
        );
        const resolveAveragePriceSnapshotIndex = (txn) => {
            const ledgerDate = normalizeLedgerDate(txn?.date);
            if (!ledgerDate) return null;
            if (useIntradayCandles) {
                if (isTransactionBeforeVisibleRange(txn) || isTransactionAfterVisibleRange(txn)) return null;
                const transactionDatetimeValue = getTransactionDatetimeValue(txn);
                const exactMinuteIndex = dateIndex.get(normalizeInvestmentIntradayMinuteKey(transactionDatetimeValue));
                if (Number.isInteger(exactMinuteIndex)) return exactMinuteIndex;
                const sessionType = getTransactionSessionType(txn, transactionDatetimeValue);
                const dayBoundary = resolveIntradayDayBoundaryForTransaction(txn, sessionType);
                if (dayBoundary) {
                    if (sessionType === 'post') {
                        return dayBoundary.lastIndex;
                    }
                    if (sessionType === 'pre' || sessionType === 'night') {
                        return dayBoundary.firstIndex;
                    }
                }
                const fallbackIndex = intradayDayFallbackIndex.get(ledgerDate);
                return Number.isInteger(fallbackIndex) ? fallbackIndex : null;
            }
            return resolveInvestmentStockDetailsDailySnapshotIndex(
                ledgerDate,
                labels,
                normalizeLedgerDate,
            );
        };
        const preRangeTransactions = [];
        const laterPostings = new Map();
        const historyDate = normalizeLedgerDate(latestVisibleHistoryLabel);
        const transactionsBySnapshotIndex = chronologicalRows.reduce((accumulator, txn) => {
            const snapshotIndex = resolveAveragePriceSnapshotIndex(txn);
            if (!Number.isInteger(snapshotIndex)) {
                if (isTransactionBeforeVisibleRange(txn)) {
                    preRangeTransactions.push(txn);
                } else if (shouldRenderRealtimePulse) {
                    const day = normalizeLedgerDate(txn?.date);
                    if (day && day > historyDate) {
                        if (!laterPostings.has(day)) laterPostings.set(day, []);
                        laterPostings.get(day).push(txn);
                    }
                }
                return accumulator;
            }
            if (!accumulator.has(snapshotIndex)) accumulator.set(snapshotIndex, []);
            accumulator.get(snapshotIndex).push(txn);
            return accumulator;
        }, new Map());
        const stockSnapshotsByDate = new Map();
        const investmentPointByDate = new Map((Array.isArray(getInvestmentChartPointsCache()) ? getInvestmentChartPointsCache() : [])
            .map((point) => [normalizeLedgerDate(point?.date), point])
            .filter(([date]) => Boolean(date)));
        const stockStates = new Map();
        const renderedStockStates = new Map();
        const chipPriceAnchorsByState = new WeakMap();
        const getStockDetailScopeKey = (txn) => (
            getTransactionLotScopeKey(txn, normalizedTicker)
            || `ticker:${normalizedTicker}`
        );
        const getOrCreateStockState = (states, scopeKey) => {
            if (!states.has(scopeKey)) states.set(scopeKey, createPositionState(normalizedTicker));
            return states.get(scopeKey);
        };
        const averagePriceSeries = [];
        const resolveChipOpeningDisplayPrice = (txn, normalizedType, renderIndex, quantity) => {
            if (normalizedType === 'grant') return 0;
            if (!['buy', 'sell', 'dividend_reinvestment'].includes(normalizedType)) return null;
            const transactionPrice = getTransactionPrice(txn);
            if (!Number.isFinite(transactionPrice) || transactionPrice <= 0) return null;
            if (Number.isInteger(renderIndex)) {
                return resolveTradeMarkerPrice(renderIndex, transactionPrice);
            }
            const transactionClose = getIndexedClosePriceOnOrBefore(
                tickerPriceIndex[normalizedTicker],
                normalizeLedgerDate(txn?.date),
            );
            if (Number.isFinite(transactionClose) && transactionClose > 0) {
                return adjustTradePriceForRenderedSeries(transactionPrice, transactionClose);
            }
            const transactionQuantity = Math.abs(Number(getTransactionQuantity(txn)));
            return Number.isFinite(quantity) && quantity > 0
                && Number.isFinite(transactionQuantity) && transactionQuantity > 0
                ? transactionPrice * transactionQuantity / quantity
                : transactionPrice;
        };
        const applyStockDetailsTransactionToStates = (txn, renderIndex = null) => {
            const normalizedType = getNormalizedTransactionType(txn);
            const scopeKey = getStockDetailScopeKey(txn);
            const stockState = getOrCreateStockState(stockStates, scopeKey);
            const renderedStockState = getOrCreateStockState(renderedStockStates, scopeKey);
            const lotScope = getTransactionLotScope(txn, normalizedTicker);
            stockState.lotScope = lotScope;
            renderedStockState.lotScope = lotScope;
            const quantity = Number(getTransactionValuationQuantity(
                txn,
                tickerPriceIndex,
                renderedSplitFactorHints,
            ));
            const effectiveUnitPrice = getTransactionEffectiveUnitPrice(txn, quantity);
            const renderedEffectiveUnitPrice = Number.isInteger(renderIndex)
                ? resolveTradeMarkerPrice(renderIndex, effectiveUnitPrice)
                : effectiveUnitPrice;
            applyInvestmentTransactionToState(
                stockState,
                txn,
                normalizedType,
                quantity,
                getTransactionAmount(txn),
                normalizeLedgerDate(txn?.date),
                {unitPriceOverride: effectiveUnitPrice},
            );
            const openingDisplayPrice = resolveChipOpeningDisplayPrice(
                txn, normalizedType, renderIndex, quantity,
            );
            const openingOrigin = normalizedType === 'grant'
                ? 'grant'
                : normalizedType === 'transfer_in'
                    ? 'carried-basis'
                    : openingDisplayPrice !== null ? 'execution' : 'cost-basis';
            chipPriceAnchorsByState.set(stockState, reconcileInvestmentStockDetailsChipAnchors(
                chipPriceAnchorsByState.get(stockState),
                stockState,
                {
                    openingDisplayPrice,
                    openingOrigin,
                    projectAverage: ['buy', 'sell'].includes(normalizedType)
                        && stockState.lotMatchingMethod === 'moving_average',
                },
            ));
            applyInvestmentTransactionToState(
                renderedStockState,
                txn,
                normalizedType,
                quantity,
                getTransactionAmount(txn),
                normalizeLedgerDate(txn?.date),
                {
                    unitPriceOverride: Number.isFinite(renderedEffectiveUnitPrice)
                        ? renderedEffectiveUnitPrice
                        : effectiveUnitPrice,
                },
            );
            if (normalizedType === 'buy' && Number.isFinite(quantity) && quantity > 0) {
                return { buyQuantity: quantity, sellQuantity: 0 };
            }
            if (normalizedType === 'sell' && Number.isFinite(quantity) && quantity > 0) {
                return { buyQuantity: 0, sellQuantity: quantity };
            }
            return { buyQuantity: 0, sellQuantity: 0 };
        };
        preRangeTransactions.forEach((txn) => {
            applyStockDetailsTransactionToStates(txn);
        });
        const recordSnapshot = (label, index, snapshotTxns) => {
            let buyQuantity = 0;
            let sellQuantity = 0;
            snapshotTxns.forEach((txn) => {
                const deltas = applyStockDetailsTransactionToStates(txn, index);
                buyQuantity += deltas.buyQuantity;
                sellQuantity += deltas.sellQuantity;
            });
            const buySellLedgerNos = snapshotTxns
                .filter((txn) => ['buy', 'sell'].includes(getNormalizedTransactionType(txn)))
                .map((txn) => Number(txn?.ledger_no))
                .filter((ledgerNo) => Number.isFinite(ledgerNo) && ledgerNo > 0)
                .sort((left, right) => right - left);
            const aggregateState = aggregateInvestmentStockDetailPositionStates(
                stockStates,
                normalizedTicker,
                getTickerQuoteCurrency,
            );
            const renderedAggregateState = aggregateInvestmentStockDetailPositionStates(
                renderedStockStates,
                normalizedTicker,
                getTickerQuoteCurrency,
            );
            const close = index === null ? null : parseInvestmentOptionalNumber(closeValues[index]);
            const averagePrice = parseInvestmentOptionalNumber(aggregateState.averagePrice);
            if (index !== null) averagePriceSeries.push(averagePrice > 0 ? averagePrice : null);
            stockSnapshotsByDate.set(String(label), {
                chips: buildInvestmentStockDetailsChipSnapshot(stockStates, {
                    date: String(label),
                    price: close,
                    quoteCurrency,
                    priceAnchorsByState: chipPriceAnchorsByState,
                }),
                shares: Number.isFinite(aggregateState.shares) ? aggregateState.shares : 0,
                close: close !== null && close > 0 ? close : null,
                averagePrice,
                costBasisStatus: aggregateState.costBasisStatus,
                hasMixedPositionCurrencies: aggregateState.hasMixedPositionCurrencies === true,
                buyQuantity,
                sellQuantity,
                buySellLedgerNos,
            });
        };
        labels.forEach((label, index) => recordSnapshot(label, index, transactionsBySnapshotIndex.get(index) || []));
        // Replay postings after the last price without inventing a close or moving a trade backward.
        const postingDays = [...laterPostings.keys()].sort();
        postingDays.forEach(day => recordSnapshot(day, null, laterPostings.get(day)));
        const latestPostingDay = postingDays.at(-1);
        const hasLedgerTail = () => latestPostingDay > (livePointDateKey || historyDate);

        const chipChart = createInvestmentStockDetailsChipChart(
            investmentStockDetailsPanel.querySelector('[data-investment-stock-chips]'),
            {resolveTheme: resolveInvestmentTheme, getPriceChart: getInvestmentStockDetailsPriceChartInstance},
        );
        const getStockSnapshot = (index, ledgerOnly = false) => {
            if (ledgerOnly) return stockSnapshotsByDate.get(latestPostingDay);
            if (index !== historicalPointCount) return stockSnapshotsByDate.get(String(labels[index]));
            const day = postingDays.findLast(day => day <= livePointDateKey);
            return stockSnapshotsByDate.get(day || latestVisibleHistoryLabel);
        };
        syncPriceEndpoint();
        let activeChipIndex = labels.length - 1;
        let activeChipSnapshot = null;
        const syncChipSnapshot = (index = labels.length - 1, ledgerOnly = false) => {
            activeChipIndex = index;
            const snapshot = getStockSnapshot(index, ledgerOnly)?.chips;
            const rawPrice = ledgerOnly ? null : closeValues[index];
            const price = rawPrice === null || rawPrice === undefined ? null : Number(rawPrice);
            if (!snapshot) return;
            const sameSource = activeChipSnapshot?.source === snapshot;
            const nextPrice = Number.isFinite(price) ? price : null;
            const nextDate = !ledgerOnly && index === livePointIndex && livePointDateKey ? livePointDateKey : snapshot.date;
            if (sameSource && activeChipSnapshot.price === nextPrice && activeChipSnapshot.date === nextDate) return;
            activeChipSnapshot = {source: snapshot, price: nextPrice, date: nextDate};
            const repriced = snapshot.price === nextPrice
                ? snapshot
                : repriceInvestmentStockDetailsChipSnapshot(snapshot, nextPrice);
            // The current quote dates its display valuation, not the historical lot snapshot.
            chipChart?.render(repriced.date === nextDate ? repriced : {...repriced, date: nextDate});
        };
        syncChipSnapshot();

        const resolvedTheme = resolveInvestmentTheme();
        const bodyFontFamily = getComputedStyle(document.body).fontFamily;
        const applyCanvasAlpha = resolveInvestmentTradeMarkerColorWithAlpha;
        const moneyFormatter = new Intl.NumberFormat('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        });
        const priceFormattersByDigits = new Map([[2, moneyFormatter]]);
        const getPriceFormatter = (digits) => {
            let formatter = priceFormattersByDigits.get(digits);
            if (!formatter) {
                formatter = new Intl.NumberFormat('en-US', {
                    minimumFractionDigits: digits,
                    maximumFractionDigits: digits,
                });
                priceFormattersByDigits.set(digits, formatter);
            }
            return formatter;
        };
        const formatMoney = (value) => moneyFormatter.format(value);
        const shareCountFormatter = new Intl.NumberFormat('en-US', {
            minimumFractionDigits: 0,
            maximumFractionDigits: 6,
        });
        const formatShareCount = (value) => {
            const numericValue = Number(value);
            if (!Number.isFinite(numericValue)) return '--';
            return shareCountFormatter.format(numericValue);
        };
        let cachedHoverLayout = null;
        const cachedTooltipSizeByRowCount = new Map();
        const invalidateHoverLayoutCache = () => {
            cachedHoverLayout = null;
            cachedTooltipSizeByRowCount.clear();
        };
        const getHoverLayoutMetrics = () => {
            if (cachedHoverLayout) return cachedHoverLayout;
            const viewportWidth = document.documentElement.clientWidth || window.innerWidth || 0;
            const viewportHeight = document.documentElement.clientHeight || window.innerHeight || 0;
            const canvasRect = canvas.getBoundingClientRect();
            const stage = canvas.parentElement;
            const sideCard = investmentStockDetailsPanel?.querySelector('.investment-stock-details-side-card');
            const sideRect = sideCard instanceof HTMLElement ? sideCard.getBoundingClientRect() : null;
            cachedHoverLayout = {
                viewportWidth,
                viewportHeight,
                canvasRect,
                canvasOffsetLeft: canvas.offsetLeft,
                canvasOffsetTop: canvas.offsetTop,
                stageWidth: stage ? stage.clientWidth : 0,
                sideRect,
            };
            return cachedHoverLayout;
        };
        const formatTooltipDate = (dateParts) => {
            return formatInvestmentFullDateParts(dateParts, { includeTime: true });
        };
        const formatAxisDateOnlyLines = (dateParts) => {
            if (!dateParts) return ['', ''];
            return formatInvestmentFullDateLines({
                year: dateParts.year,
                monthIndex: dateParts.monthIndex,
                day: dateParts.day,
                hours: null,
                minutes: null,
            }, { allowWrap: true });
        };
        const buildIntradayCenteredAxisTicks = () => {
            if (!useIntradayCandles || normalizedRange !== '1w') return [];
            return intradayDayBoundaries.orderedDays
                .map((dayBoundary) => {
                    const firstIndex = Number(dayBoundary?.firstIndex);
                    const lastIndex = Number(dayBoundary?.lastIndex);
                    if (!Number.isInteger(firstIndex) || !Number.isInteger(lastIndex)) return null;
                    const labelIndex = Math.round((firstIndex + lastIndex) / 2);
                    const parsedDate = parseRawDate(labels[firstIndex] || labels[labelIndex]);
                    if (!parsedDate) return null;
                    return {
                        firstIndex,
                        lastIndex,
                        labelIndex,
                        parsedDate,
                    };
                })
                .filter(Boolean);
        };
        const chartAxis = (typeof window !== "undefined" && window.WORTHWARD_CHART_AXIS) || {};
        // `chart-axis-utils.js` owns date-axis layout; base.html loads it
        // before every chart consumer.
        const STOCK_DETAILS_MARKER_X_PADDING_PX = INVESTMENT_TRADE_MARKER_GLOW_SAFE_PADDING_PX;
        const STOCK_DETAILS_MARKER_Y_PADDING_PX = INVESTMENT_TRADE_MARKER_GLOW_SAFE_PADDING_PX;
        const getStockDetailsChartYScaleValues = () => ([
            ...openValues,
            ...highValues,
            ...lowValues,
            ...closeValues,
            ...averagePriceSeries,
            ...tradeMarkerPoints.buy.map((marker) => marker.y),
            ...tradeMarkerPoints.sell.map((marker) => marker.y),
        ]);
        const buildPixelPaddedYScale = (chartCanvas, values, paddingPx) => {
            const finiteValues = (Array.isArray(values) ? values : [])
                .filter((value) => value !== null && value !== undefined && value !== '')
                .map((value) => Number(value))
                .filter((value) => Number.isFinite(value) && value > 0);
            const {min, max} = buildPixelPaddedValueScale(finiteValues, {
                height: chartCanvas?.clientHeight || 0,
                paddingTop: paddingPx,
                paddingBottom: paddingPx,
            });
            return Number.isFinite(min) && Number.isFinite(max) ? {min, max} : {};
        };
        const getChartAxisTickDecimalPlaces = (value) => {
            const numericValue = Number(value);
            if (!Number.isFinite(numericValue)) return 0;
            const normalizedString = numericValue
                .toFixed(8)
                .replace(/(?:\.0+|(\.\d*?[1-9]))0+$/, '$1');
            const decimalPart = normalizedString.split('.')[1] || '';
            return decimalPart.length;
        };
        const resolveStockDetailsYAxisFractionDigits = (ticks) => {
            const tickItems = Array.isArray(ticks) ? ticks : [];
            const visibleTickItems = tickItems.length > 2 ? tickItems.slice(1, -1) : tickItems;
            const maxFractionDigits = visibleTickItems.reduce((maxDigits, tick) => {
                const tickValue = Number(tick?.value ?? tick);
                return Math.max(maxDigits, getChartAxisTickDecimalPlaces(tickValue));
            }, 0);
            return maxFractionDigits > 0 ? Math.max(1, maxFractionDigits) : 0;
        };
        const formatStockDetailsYAxisTickLabel = (value) => {
            const numericValue = Number(value);
            if (!Number.isFinite(numericValue)) return '';
            if (typeof chartAxis.formatStockPriceAxisValue === 'function') {
                return chartAxis.formatStockPriceAxisValue(numericValue);
            }
            const fractionDigits = Math.abs(numericValue) >= 100 ? 0 : 2;
            return new Intl.NumberFormat('en-US', {
                minimumFractionDigits: fractionDigits,
                maximumFractionDigits: fractionDigits,
            }).format(numericValue);
        };
        const xAxisLabelPlugin = createInvestmentDateAxisLabelPlugin({
            id: 'investmentStockDetailsXAxisLabelPlugin',
            axis: chartAxis,
            getDates: () => labels,
            getDateLines: (rawDate) => {
                const parsed = parseRawDate(rawDate);
                return parsed ? formatAxisDateOnlyLines(parsed) : null;
            },
            getColor: () => resolvedTheme.muted,
            getCenteredTicks: () => buildIntradayCenteredAxisTicks().map((tick) => ({
                ...tick,
                lines: formatAxisDateOnlyLines(tick.parsedDate),
            })),
        });
        const candlestickPlugin = {
            id: 'investmentStockDetailsCandlestickPlugin',
            afterDatasetsDraw(chartInstance) {
                if (!useIntradayCandles) return;
                const { ctx, chartArea, scales } = chartInstance;
                const meta = chartInstance.getDatasetMeta(0);
                const xScale = scales?.x;
                const yScale = scales?.y;
                if (!meta || !meta.data.length || !xScale || !yScale || !chartArea) return;
                const columnWidth = xScale.columnWidth ?? (chartArea.right - chartArea.left) / labels.length;
                const candleWidth = Math.min(20, Math.max(1.5, columnWidth * 0.72));
                ctx.save();
                meta.data.forEach((point, index) => {
                    const open = Number(openValues[index]);
                    const high = Number(highValues[index]);
                    const low = Number(lowValues[index]);
                    const close = Number(closeValues[index]);
                    if (![open, high, low, close].every(Number.isFinite)) return;
                    const x = Number(point?.x);
                    if (!Number.isFinite(x)) return;
                    const openY = yScale.getPixelForValue(open);
                    const highY = yScale.getPixelForValue(high);
                    const lowY = yScale.getPixelForValue(low);
                    const closeY = yScale.getPixelForValue(close);
                    ctx.strokeStyle = resolvedTheme.accentPrimary;
                    ctx.fillStyle = resolvedTheme.accentPrimary;
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.moveTo(x, highY);
                    ctx.lineTo(x, lowY);
                    ctx.stroke();
                    const bodyTop = Math.min(openY, closeY);
                    const bodyBottom = Math.max(openY, closeY);
                    const bodyHeight = Math.max(0.75, bodyBottom - bodyTop);
                    ctx.fillRect(x - (candleWidth / 2), bodyTop, candleWidth, bodyHeight);
                });
                ctx.restore();
            },
        };
        let isDeferringHoverDomWrites = false;
        let pendingHoverDateLabelArgs = null;
        let pendingExternalTooltipArgs = null;
        const flushDeferredHoverDomWrites = () => {
            if (pendingExternalTooltipArgs) {
                const args = pendingExternalTooltipArgs;
                pendingExternalTooltipArgs = null;
                applyExternalTooltipUpdate(args);
            }
            if (pendingHoverDateLabelArgs) {
                const args = pendingHoverDateLabelArgs;
                pendingHoverDateLabelArgs = null;
                window.WORTHWARD_CHART_AXIS.updateHoverDateLabel(hoverDateLabel, args);
            }
        };
        const hoverGuidePlugin = {
            id: 'investmentStockDetailsHoverGuidePlugin',
            afterDestroy() {
                hoverDateLabel?.remove();
            },
            beforeDatasetsDraw(chartInstance) {
                const { ctx, chartArea } = chartInstance;
                const y = chartInstance?._activeInvestmentStockDetailsGuideY;
                if (!chartArea || !Number.isFinite(y) || y < chartArea.top || y > chartArea.bottom) return;
                const { left, right } = chartArea;
                chartInstance._activeInvestmentStockDetailsGuideBounds = { left, right, y };
                ctx.save();
                applyInvestmentStockDetailsHorizontalGuideStyle(ctx, resolvedTheme);
                ctx.beginPath();
                ctx.moveTo(left, y);
                ctx.lineTo(right, y);
                ctx.stroke();
                ctx.restore();
            },
            afterDatasetsDraw(chartInstance) {
                const { ctx, chartArea, scales, tooltip } = chartInstance;
                const x = chartInstance._activeInvestmentStockDetailsGuideX;
                const guideIndex = chartInstance._activeInvestmentStockDetailsGuideIndex;
                const guideDate = chartInstance.$holdingsCursor?.date ?? (
                    chartInstance._activeInvestmentStockDetailsMarkerType === 'ledger'
                        ? latestPostingDay : guideIndex === livePointIndex && livePointDateKey
                            ? livePointDateKey : labels[guideIndex]
                );
                const dateParts = parseRawDate(guideDate);
                const layoutMetrics = getHoverLayoutMetrics();
                const rect = layoutMetrics.canvasRect;
                const nextDateLabelArgs = {
                    lines: chartArea && tooltip?.opacity && Number.isFinite(x) && dateParts
                        ? formatAxisDateOnlyLines(dateParts) : null,
                    x: layoutMetrics.canvasOffsetLeft + x * rect.width / chartInstance.width,
                    top: layoutMetrics.canvasOffsetTop + (chartArea?.bottom || 0) * rect.height / chartInstance.height,
                    width: layoutMetrics.stageWidth,
                };
                if (isDeferringHoverDomWrites) {
                    pendingHoverDateLabelArgs = nextDateLabelArgs;
                } else {
                    window.WORTHWARD_CHART_AXIS.updateHoverDateLabel(hoverDateLabel, nextDateLabelArgs);
                }
                if (!chartArea || !tooltip || tooltip.opacity === 0) return;
                if (!Number.isFinite(x) || x < chartArea.left || x > chartArea.right) return;
                ctx.save();
                ctx.strokeStyle = resolvedTheme.mutedSoft;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(x, chartArea.top);
                ctx.lineTo(x, chartArea.bottom);
                ctx.stroke();
                ctx.restore();

                const y = chartInstance?._activeInvestmentStockDetailsGuideY;
                const yScale = scales?.y;
                if (!yScale || !Number.isFinite(y) || y < chartArea.top || y > chartArea.bottom) return;
                const price = Number(yScale.getValueForPixel(y));
                if (!Number.isFinite(price)) return;
                const axisFractionDigits = resolveStockDetailsYAxisFractionDigits(yScale.ticks);
                const priceFractionDigits = Math.max(2, axisFractionDigits);
                const formattedPrice = getPriceFormatter(priceFractionDigits).format(price);
                drawInvestmentYAxisValueBadge(chartInstance, {
                    y,
                    value: price,
                    formattedValue: formattedPrice,
                    formatTickLabel: formatStockDetailsYAxisTickLabel,
                    fillColor: resolvedTheme.accentPrimary,
                    boundsProperty: '_activeInvestmentStockDetailsGuideBounds',
                    boundsAliases: {formattedPrice, price},
                });
            },
        };
        const resolveTradeMarkerPixelPosition = (chartInstance, marker) => {
            const yScale = chartInstance?.scales?.y;
            const linePoints = chartInstance?.getDatasetMeta(0)?.data || [];
            const chartArea = chartInstance?.chartArea;
            if (!yScale || !linePoints.length || !chartArea) return null;
            const fallbackPoint = linePoints[marker?.index];
            const fallbackX = Number(fallbackPoint?.x);
            const y = Number(yScale.getPixelForValue(marker?.y));
            if (!Number.isFinite(y)) return null;
            if (!['gap', 'trailing-gap'].includes(marker?.placement) || !useIntradayCandles) {
                return Number.isFinite(fallbackX) ? { x: fallbackX, y } : null;
            }
            const dayBoundary = intradayDayBoundaries.dayMap.get(
                marker?.anchorDayKey || marker?.ledgerDate,
            );
            if (!dayBoundary) {
                return Number.isFinite(fallbackX) ? { x: fallbackX, y } : null;
            }
            const previousDay = dayBoundary.ordinal > 0
                ? intradayDayBoundaries.orderedDays[dayBoundary.ordinal - 1]
                : null;
            const nextDay = dayBoundary.ordinal < intradayDayBoundaries.orderedDays.length - 1
                ? intradayDayBoundaries.orderedDays[dayBoundary.ordinal + 1]
                : null;
            const getPointX = (index) => Number(linePoints[index]?.x);
            let leftX = Number.NaN;
            let rightX = Number.NaN;
            let fraction = 0.5;
            if (marker?.placement === 'trailing-gap') {
                leftX = getPointX(dayBoundary.lastIndex);
                rightX = chartArea.right;
                fraction = marker.sessionType === 'night' ? 0.5 : 0.75;
            } else if (marker?.sessionType === 'post') {
                leftX = getPointX(dayBoundary.lastIndex);
                rightX = nextDay ? getPointX(nextDay.firstIndex) : chartArea.right;
                fraction = nextDay ? 0.25 : 0.5;
            } else if (marker?.sessionType === 'night' || marker?.sessionType === 'pre') {
                leftX = previousDay ? getPointX(previousDay.lastIndex) : chartArea.left;
                rightX = getPointX(dayBoundary.firstIndex);
                if (previousDay) {
                    fraction = marker.sessionType === 'night' ? 0.5 : 0.75;
                } else {
                    fraction = marker.sessionType === 'night' ? (1 / 3) : (2 / 3);
                }
            }
            if (!Number.isFinite(leftX) || !Number.isFinite(rightX) || rightX <= leftX) {
                return Number.isFinite(fallbackX) ? { x: fallbackX, y } : null;
            }
            return {
                x: leftX + ((rightX - leftX) * fraction),
                y,
            };
        };
        const tradeMarkerGlowCache = {
            buy: {},
            sell: {},
        };
        const tradeMarkerPlugin = {
            id: 'investmentStockDetailsTradeMarkerPlugin',
            afterDatasetsDraw(chartInstance) {
                const drawMarkerGroup = (markers, color, cache) => {
                    const positionedMarkers = [];
                    (Array.isArray(markers) ? markers : []).forEach((marker) => {
                        if (!marker || !Number.isInteger(marker.index) || !Number.isFinite(marker.y)) return;
                        const markerPosition = resolveTradeMarkerPixelPosition(chartInstance, marker);
                        const x = Number(markerPosition?.x);
                        const y = Number(markerPosition?.y);
                        const radius = resolveInvestmentTradeMarkerRadius(
                            marker.amount,
                            maxTradeMarkerAmount,
                        );
                        if (!Number.isFinite(x) || !Number.isFinite(y) || radius <= 0) return;
                        positionedMarkers.push({
                            ...marker,
                            x,
                            y,
                            radius,
                            price: Number(marker.y),
                        });
                    });
                    drawInvestmentTradeMarkerGlow(chartInstance.ctx, {
                        markers: positionedMarkers,
                        priceValues: closeValues,
                        color,
                        cache,
                    });
                };
                drawMarkerGroup(
                    tradeMarkerPoints.buy,
                    resolvedTheme.accentPositive,
                    tradeMarkerGlowCache.buy,
                );
                drawMarkerGroup(
                    tradeMarkerPoints.sell,
                    resolvedTheme.accentSecondary,
                    tradeMarkerGlowCache.sell,
                );
            },
        };
        const realtimeEndMarkerPlugin = {
            id: 'investmentStockDetailsRealtimeEndMarkerPlugin',
            afterDatasetsDraw(chartInstance) {
                if (!shouldRenderRealtimePulse || !(realtimeMarkerElement instanceof HTMLElement)) return;
                const point = chartInstance.getDatasetMeta(0)?.data?.[livePointIndex];
                if (!point || point.skip) {
                    if (!realtimeMarkerElement.hidden) realtimeMarkerElement.hidden = true;
                    return;
                }
                const chartArea = chartInstance.chartArea;
                if (!chartArea) {
                    if (!realtimeMarkerElement.hidden) realtimeMarkerElement.hidden = true;
                    return;
                }
                const {x, y} = point;
                if (!Number.isFinite(x) || !Number.isFinite(y)) {
                    if (!realtimeMarkerElement.hidden) realtimeMarkerElement.hidden = true;
                    return;
                }
                if (x < chartArea.left || x > chartArea.right || y < chartArea.top || y > chartArea.bottom) {
                    if (!realtimeMarkerElement.hidden) realtimeMarkerElement.hidden = true;
                    return;
                }
                const nextLeft = `${x}px`;
                const nextTop = `${y}px`;
                if (realtimeMarkerElement.style.left !== nextLeft) realtimeMarkerElement.style.left = nextLeft;
                if (realtimeMarkerElement.style.top !== nextTop) realtimeMarkerElement.style.top = nextTop;
                if (realtimeMarkerElement.hidden) realtimeMarkerElement.hidden = false;
            },
        };
        let tooltipElement = null;
        let activeStockDetailsHoverDate = '';
        let activeStockDetailsTooltipPresentation = '';
        let activeStockDetailsTooltipContentKey = '';
        let activeStockDetailsTooltipPositionKey = '';
        let activeStockDetailsTooltipRowCount = 0;
        const applyExternalTooltipUpdate = ({ chart, tooltip }) => {
            const tooltipEl = tooltipElement ||= getOrCreateInvestmentChartTooltip('data-investment-stock-details-tooltip');
            if (tooltip.opacity === 0) {
                const wasTrackingPrice = activeStockDetailsTooltipPresentation !== '';
                if (!wasTrackingPrice && !tooltipEl.classList.contains('is-visible')) return;
                syncChipSnapshot();
                tooltipEl.classList.remove('is-visible');
                activeStockDetailsHoverDate = '';
                activeStockDetailsTooltipPresentation = '';
                activeStockDetailsTooltipContentKey = '';
                activeStockDetailsTooltipPositionKey = '';
                setActiveStockDetailsHoverPointRecord(null);
                clearInvestmentStockDetailHighlights();
                clearInvestmentHistoryHighlights();
                syncInvestmentStockDetailsDonutFromInteraction({preferLatest: wasTrackingPrice});
                return;
            }
            const pointIndex = tooltip.dataPoints?.[0]?.dataIndex ?? -1;
            const markerType = String(chart?._activeInvestmentStockDetailsMarkerType || '');
            const cursor = chart.$holdingsCursor;
            const contentKey = [pointIndex, cursor?.asOf, cursor?.mirrored, markerType, labels[pointIndex], closeValues[pointIndex], livePointDateKey].join(':');
            const tooltipPresentation = [
                contentKey,
                Math.round(cursor?.x ?? tooltip.caretX),
                Math.round(Number(tooltip.caretY) || 0),
            ].join(':');
            if (
                tooltipPresentation === activeStockDetailsTooltipPresentation
                && tooltipEl.classList.contains('is-visible')
            ) {
                return;
            }
            activeStockDetailsTooltipPresentation = tooltipPresentation;
            const contentChanged = contentKey !== activeStockDetailsTooltipContentKey;
            if (contentChanged) {
                activeStockDetailsTooltipContentKey = contentKey;
                const ledgerOnly = markerType === 'ledger' && hasLedgerTail();
                syncChipSnapshot(pointIndex, ledgerOnly);
                const rawDate = ledgerOnly ? latestPostingDay : labels[pointIndex];
                const parsedDate = parseRawDate(rawDate);
                const isEndpoint = ledgerOnly || pointIndex === historicalPointCount;
                const snapshot = getStockSnapshot(pointIndex, ledgerOnly) || {};
                const buySellLedgerNos = !isEndpoint && Array.isArray(snapshot.buySellLedgerNos)
                    ? snapshot.buySellLedgerNos : [];
                const shares = parseInvestmentOptionalNumber(snapshot?.shares);
                const closePrice = ledgerOnly ? null : parseInvestmentOptionalNumber(closeValues[pointIndex]);
                const marketValue = Number.isFinite(shares) && Number.isFinite(closePrice) ? shares * closePrice : null;
                const buyQuantity = isEndpoint ? 0 : Number(snapshot?.buyQuantity);
                const sellQuantity = isEndpoint ? 0 : Number(snapshot?.sellQuantity);
                const quoteDate = normalizeLedgerDate(rawDate);
                const hoverLedgerDate = !ledgerOnly && pointIndex === livePointIndex && livePointDateKey
                    ? livePointDateKey : quoteDate;
                setActiveStockDetailsHoverPointRecord(cursor ? null : investmentPointByDate.get(hoverLedgerDate) || null);
                syncInvestmentStockDetailsDonutFromInteraction();
                if (!cursor?.mirrored && hoverLedgerDate !== activeStockDetailsHoverDate) {
                    const primaryLedgerNo = normalizeInvestmentLedgerNos(buySellLedgerNos)[0] || 0;
                    if (primaryLedgerNo > 0) {
                        syncInvestmentHoverLinkedViews({
                            hoverLedgerNo: primaryLedgerNo,
                            historyLedgerNos: [primaryLedgerNo],
                            stockDetailLedgerNos: [primaryLedgerNo],
                            interactionLedgerNo: primaryLedgerNo,
                            historyBehavior: 'auto',
                            historyScroll: false,
                            stockDetailBehavior: 'auto',
                            stockDetailScroll: false,
                        });
                    } else {
                        clearInvestmentStockDetailHighlights();
                        clearInvestmentHistoryHighlights();
                    }
                    activeStockDetailsHoverDate = hoverLedgerDate;
                }
                const dateEl = tooltipEl.querySelector('.chart-tooltip-date');
                const listEl = tooltipEl.querySelector('.chart-tooltip-list');
                const nextDateText = (cursor?.asOf ? 'As of ' : '') + (parsedDate ? formatTooltipDate(parsedDate) : tooltip.title?.[0] || '');
                if (dateEl instanceof HTMLElement && dateEl.textContent !== nextDateText) {
                    dateEl.textContent = nextDateText;
                }
                const averagePrice = parseInvestmentOptionalNumber(snapshot?.averagePrice);
                const isLatest = ledgerOnly || (pointIndex === labels.length - 1 && !hasLedgerTail());
                const {realizedPnl, netDividends, tradingPnl, otherRealized} = incomeAt(
                    hoverLedgerDate, resolveHistoricalRealizedPnl(hoverLedgerDate, isLatest),
                );
                const unrealizedPnl = resolveHistoricalUnrealizedPnl({...snapshot, close: closePrice}, hoverLedgerDate);
                const buildPnlRow = (label, value, {flat = false} = {}) => {
                    const numericValue = parseInvestmentOptionalNumber(value);
                    const hasValue = numericValue !== null;
                    return {
                        label,
                        value: hasValue ? formatHoldingsMoney(numericValue) : (flat ? '--' : 'Unavailable'),
                        color: hasValue
                            ? (numericValue >= 0 ? resolvedTheme.accentPositive : resolvedTheme.accentSecondary)
                            : resolvedTheme.muted,
                        valueClass: hasValue ? getSignedMetricClass(numericValue) : '',
                    };
                };
                const tooltipRows = [
                    {label: 'Position', value: formatShareCount(shares), color: resolvedTheme.accentPrimary},
                    {label: 'Market value', value: Number.isFinite(marketValue) ? formatMoney(marketValue) : '--', color: resolvedTheme.accentSecondary},
                    {label: getInvestmentStockDetailsAveragePriceLabel(), value: Number.isFinite(averagePrice) ? formatMoney(averagePrice) : '--', color: resolvedTheme.muted},
                    buildPnlRow('Unrealized P&L', unrealizedPnl, {flat: shares !== null && Math.abs(shares) <= 1e-9}),
                    buildPnlRow('Realized P&L', realizedPnl),
                    buildPnlRow('Net dividends', netDividends),
                    buildPnlRow('Trading P&L', tradingPnl),
                ];
                if (otherRealized !== 0) tooltipRows.push(buildPnlRow('Other realized', otherRealized));
                if (quoteDate !== hoverLedgerDate) {
                    tooltipRows.push({label: 'P&L date', value: formatTooltipDate(parseRawDate(hoverLedgerDate)), color: resolvedTheme.muted});
                }
                if (Number.isFinite(buyQuantity) && buyQuantity > 0) {
                    tooltipRows.push({label: 'Buy shares', value: formatShareCount(buyQuantity), color: resolvedTheme.accentPositive});
                }
                if (Number.isFinite(sellQuantity) && sellQuantity > 0) {
                    tooltipRows.push({label: 'Sell shares', value: formatShareCount(sellQuantity), color: resolvedTheme.accentSecondary});
                }
                renderInvestmentChartTooltipRows(listEl, tooltipRows);
                activeStockDetailsTooltipRowCount = tooltipRows.length;
            }
            const layoutMetrics = getHoverLayoutMetrics();
            let tooltipSize = cachedTooltipSizeByRowCount.get(activeStockDetailsTooltipRowCount);
            if (!tooltipSize) {
                const tooltipRect = tooltipEl.getBoundingClientRect();
                tooltipSize = {width: tooltipRect.width, height: tooltipRect.height};
                if (tooltipSize.width > 0 && tooltipSize.height > 0) {
                    cachedTooltipSizeByRowCount.set(activeStockDetailsTooltipRowCount, tooltipSize);
                }
            }
            const {left: roundedLeft, top: roundedTop} = holdingsTooltipPosition(
                layoutMetrics, tooltipSize, chart.$holdingsCursor?.x ?? tooltip.caretX, tooltip.caretY,
            );
            const nextPosKey = `${roundedLeft}:${roundedTop}`;
            if (nextPosKey !== activeStockDetailsTooltipPositionKey) {
                activeStockDetailsTooltipPositionKey = nextPosKey;
                tooltipEl.style.transform = `translate3d(${roundedLeft}px, ${roundedTop}px, 0)`;
            }
            if (!tooltipEl.classList.contains('is-visible')) {
                tooltipEl.classList.add('is-visible');
            }
        };
        const externalTooltipHandler = (context) => {
            if (isDeferringHoverDomWrites) {
                pendingExternalTooltipArgs = {
                    chart: context.chart,
                    tooltip: {
                        opacity: context.tooltip?.opacity,
                        dataPoints: context.tooltip?.dataPoints,
                        caretX: context.tooltip?.caretX,
                        caretY: context.tooltip?.caretY,
                        title: context.tooltip?.title,
                    },
                };
                return;
            }
            applyExternalTooltipUpdate(context);
        };

        let didNotifyChartReady = false;
        const notifyChartReady = () => {
            if (didNotifyChartReady || renderRequestId !== getInvestmentStockDetailsPriceChartRequestSerial()) return;
            didNotifyChartReady = true;
            if (typeof syncInvestmentSharePreview === 'function') {
                syncInvestmentSharePreview();
            }
        };

        const chartInstance = new window.Chart(canvas, {
            type: 'line',
            data: {
                labels,
                rawLabels: labels,
                get regularLiveDay() { return regularLiveDay; },
                datasets: [
                    {
                        label: `${normalizedTicker} close`,
                        data: closeValues,
                        order: 0,
                        borderColor: useIntradayCandles ? 'transparent' : resolvedTheme.accentPrimary,
                        borderWidth: 1.5,
                        ...(useIntradayCandles ? {
                            segment: {
                                borderColor: ({chart, p1DataIndex}) => (
                                    chart.scales.x.isCalendarGap?.(p1DataIndex)
                                    || (p1DataIndex === livePointIndex && livePointIndex === historicalPointCount)
                                        ? resolvedTheme.accentPrimary : 'transparent'
                                ),
                            },
                        } : {}),
                        pointRadius: 0,
                        tension: 0,
                        borderJoinStyle: 'round',
                        borderCapStyle: 'round',
                    },
                    {
                        label: `${normalizedTicker} ${getInvestmentStockDetailsAveragePriceLabel()}`,
                        data: averagePriceSeries,
                        order: 1,
                        borderColor: applyCanvasAlpha(resolvedTheme.muted, useIntradayCandles ? 0.78 : 0.5),
                        backgroundColor: applyCanvasAlpha(resolvedTheme.muted, useIntradayCandles ? 0.78 : 0.5),
                        borderWidth: useIntradayCandles ? 1.35 : 1.0,
                        pointRadius: 0,
                        pointHoverRadius: 0,
                        pointBackgroundColor: applyCanvasAlpha(resolvedTheme.muted, 0.9),
                        pointBorderColor: applyCanvasAlpha(resolvedTheme.muted, 0.9),
                        stepped: useIntradayCandles ? 'before' : false,
                        tension: 0,
                        borderJoinStyle: 'round',
                        borderCapStyle: 'round',
                        spanGaps: false,
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                layout: {
                    padding: {
                        left: STOCK_DETAILS_MARKER_X_PADDING_PX,
                        right: shouldRenderRealtimePulse || shouldReserveTrailingOffHoursGap
                            ? 32
                            : STOCK_DETAILS_MARKER_X_PADDING_PX,
                        top: shouldRenderRealtimePulse ? 32 : STOCK_DETAILS_MARKER_Y_PADDING_PX,
                        bottom: 24,
                    },
                },
                events: [],
                interaction: { mode: 'index', intersect: false },
                animation: false,
                plugins: {
                    legend: { display: false },
                    tooltip: { enabled: false, external: externalTooltipHandler },
                    investmentXAxisLabels: {
                        fontFamily: bodyFontFamily,
                    },
                },
                scales: {
                    x: {
                        type: holdingsScaleType(window.Chart),
                        grid: { display: false },
                        border: { display: false },
                        ticks: { display: false },
                    },
                    y: {
                        ...buildPixelPaddedYScale(
                            canvas,
                            getStockDetailsChartYScaleValues(),
                            STOCK_DETAILS_MARKER_Y_PADDING_PX,
                        ),
                        bounds: 'ticks',
                        grid: { display: false, drawTicks: false },
                        border: { display: false },
                        afterFit: (scale) => {
                            const largestValue = Math.max(0, ...getStockDetailsChartYScaleValues()
                                .map((value) => Number(value)).filter(Number.isFinite));
                            scale.width = measureInvestmentValueAxisWidth(scale, {
                                font: `400 12px ${bodyFontFamily}`,
                                extraLabels: [formatStockDetailsYAxisTickLabel(largestValue).replace(/\.\d*$/, '')],
                            });
                        },
                        ticks: {
                            color: resolvedTheme.muted,
                            display: true,
                            padding: 0,
                            callback(value, index, ticks) {
                                if (index === 0 || index === ticks.length - 1) return '';
                                return formatStockDetailsYAxisTickLabel(value, ticks);
                            },
                        },
                    },
                },
            },
            plugins: [candlestickPlugin, hoverGuidePlugin, xAxisLabelPlugin, tradeMarkerPlugin, realtimeEndMarkerPlugin, investmentHoldingsChartAlignmentPlugin, investmentChartLifecyclePlugin, (() => {
                let lastChipAxisKey = '';
                return {
                    id: 'investmentStockDetailsChipAxisSync',
                    afterDraw(chart) {
                        const yScale = chart?.scales?.y;
                        const area = chart?.chartArea;
                        const nextAxisKey = yScale && area
                            ? `${yScale.min}|${yScale.max}|${area.top}|${area.bottom}|${chart.height}`
                            : '';
                        if (!nextAxisKey || nextAxisKey === lastChipAxisKey) return;
                        lastChipAxisKey = nextAxisKey;
                        chipChart?.redraw(chart);
                    },
                };
            })()],
        });
        setInvestmentStockDetailsPriceChartInstance(chartInstance);
        canvas._investmentStockDetailsChart = chartInstance;
        canvas._stockDetailsChipChart = chipChart;
        chipChart?.redraw(chartInstance);
        canvas._syncInvestmentStockDetailsTheme = () => {
            Object.assign(resolvedTheme, resolveInvestmentTheme());
            const closeDataset = chartInstance.data?.datasets?.[0];
            if (closeDataset) {
                closeDataset.borderColor = useIntradayCandles
                    ? 'transparent'
                    : resolvedTheme.accentPrimary;
            }
            const averageDataset = chartInstance.data?.datasets?.[1];
            if (averageDataset) {
                const averageColor = applyCanvasAlpha(
                    resolvedTheme.muted,
                    useIntradayCandles ? 0.78 : 0.5,
                );
                averageDataset.borderColor = averageColor;
                averageDataset.backgroundColor = averageColor;
                averageDataset.pointBackgroundColor = applyCanvasAlpha(resolvedTheme.muted, 0.9);
                averageDataset.pointBorderColor = applyCanvasAlpha(resolvedTheme.muted, 0.9);
            }
            if (chartInstance.options?.scales?.y?.ticks) {
                chartInstance.options.scales.y.ticks.color = resolvedTheme.muted;
            }
            chartInstance.update('none');
            chipChart?.redraw();
        };
        let hoverPointer = null;
        canvas._syncInvestmentStockDetailsRealtimePulse = () => {
            const yScale = chartInstance.options?.scales?.y;
            if (!yScale) return;
            const wasTrackingLatest = activeChipIndex >= labels.length - 1;
            syncPriceEndpoint();
            const nextYScale = buildPixelPaddedYScale(
                canvas,
                getStockDetailsChartYScaleValues(),
                STOCK_DETAILS_MARKER_Y_PADDING_PX,
            );
            yScale.min = nextYScale.min;
            yScale.max = nextYScale.max;
            chartInstance.update('none');
            if (hoverPointer) {
                cachedHoverLayout = null;
                syncStockDetailsHoverState(chartInstance, resolveNearestHoverState(chartInstance, hoverPointer), true);
            } else {
                syncChipSnapshot(wasTrackingLatest ? labels.length - 1 : activeChipIndex);
            }
        };
        const readyScheduler = window.WorthwardMotion?.scheduler;
        if (readyScheduler?.frame) {
            let readyFrameCount = 0;
            readyScheduler.frame(`investment-stock-details-chart-ready-${renderRequestId}`, () => {
                readyFrameCount += 1;
                if (readyFrameCount < 2) return true;
                notifyChartReady();
                return false;
            });
        } else {
            window.requestAnimationFrame(() => window.requestAnimationFrame(notifyChartReady));
        }
        const markerCandidates = [...tradeMarkerPoints.buy, ...tradeMarkerPoints.sell];
        const resolveNearestHoverState = (chart, event) => chart.$holdingsCursor ? {
            index: chart.$holdingsCursor.index,
            guideIndex: chart.$holdingsCursor.index,
            guideX: chart.$holdingsCursor.x,
            guideY: chart.getDatasetMeta(0).data[chart.$holdingsCursor.index]?.y,
        } : resolveStockDetailsHover(chart, event, {
            canvasRect: getHoverLayoutMetrics().canvasRect,
            pointCount: labels.length,
            hasLedgerTail: hasLedgerTail(),
            livePointIndex,
            intersectPolylineAtX: window.WORTHWARD_BACKTEST_PROBABILITY_GRID?.intersectPolylineAtX,
            markerCandidates,
            resolveTradeMarkerPixelPosition,
        });
        let lastSyncedHoverStateKey = 'idle';
        const syncStockDetailsHoverState = (chart, hoverState, refresh = false) => {
            const index = hoverState && Number.isInteger(hoverState.index) ? hoverState.index : null;
            const guideIndex = hoverState?.guideIndex ?? null;
            const guideX = Number.isFinite(hoverState?.guideX) ? hoverState.guideX : null;
            const guideY = Number.isFinite(hoverState?.guideY) ? hoverState.guideY : null;
            const markerType = index === null ? '' : String(hoverState?.markerType || '');
            const cursor = chart.$holdingsCursor;
            const nextHoverStateKey = index === null ? 'idle' : [
                index, guideIndex, cursor?.time, cursor?.mirrored,
                guideX === null ? null : Math.round(guideX * 2),
                guideY === null ? null : Math.round(guideY * 2),
                markerType,
            ].join(':');
            if (nextHoverStateKey === lastSyncedHoverStateKey && !refresh) return;
            lastSyncedHoverStateKey = nextHoverStateKey;
            chart._activeInvestmentStockDetailsGuideIndex = guideIndex;
            chart._activeInvestmentStockDetailsGuideX = guideX;
            chart._activeInvestmentStockDetailsGuideY = guideY;
            if (!Number.isFinite(guideY)) chart._activeInvestmentStockDetailsGuideBounds = null;
            const wasLedgerOnly = chart._activeInvestmentStockDetailsMarkerType === 'ledger';
            chart._activeInvestmentStockDetailsMarkerType = markerType;
            const activeElements = index === null ? [] : [{ datasetIndex: 0, index }];
            isDeferringHoverDomWrites = true;
            try {
                chart.setActiveElements(activeElements);
                if (typeof chart.tooltip?.setActiveElements === 'function') {
                    if (index === null) {
                        chart.tooltip.setActiveElements([], { x: 0, y: 0 });
                    } else {
                        const point = chart.getDatasetMeta(0)?.data?.[index];
                        const fallbackX = Number(chart.chartArea?.left) || 0;
                        const fallbackY = Number(chart.chartArea?.top) || 0;
                        const markerX = Number(hoverState?.markerPosition?.x);
                        const markerY = Number(hoverState?.markerPosition?.y);
                        chart.tooltip.setActiveElements(
                            activeElements,
                            {
                                x: markerX || Number(point?.x) || fallbackX,
                                y: markerY || Number(point?.y) || fallbackY,
                            },
                        );
                        // Chart.js may keep the same price index across the close and the ledger-only region.
                        if (refresh || chart.$holdingsCursor || wasLedgerOnly !== (markerType === 'ledger')) {
                            externalTooltipHandler({chart, tooltip: chart.tooltip});
                        }
                    }
                }
                chart.draw();
            } finally {
                isDeferringHoverDomWrites = false;
            }
            flushDeferredHoverDomWrites();
        };
        const lifecycle = attachInvestmentChartLifecycle(chartInstance, {
            ...holdingsPointerHandlers(chartInstance, (pointer) => {
                cachedHoverLayout = null;
                hoverPointer = pointer;
                syncStockDetailsHoverState(chartInstance, resolveNearestHoverState(chartInstance, pointer));
            }, () => {
                hoverPointer = null;
                syncStockDetailsHoverState(chartInstance, null);
            }),
            onResize: () => {
                invalidateHoverLayoutCache();
                const nextYScale = buildPixelPaddedYScale(
                    canvas,
                    getStockDetailsChartYScaleValues(),
                    STOCK_DETAILS_MARKER_Y_PADDING_PX,
                );
                const scaleChanged = Number.isFinite(nextYScale?.min) && Number.isFinite(nextYScale?.max)
                    && (chartInstance.options.scales.y.min !== nextYScale.min
                        || chartInstance.options.scales.y.max !== nextYScale.max);
                if (scaleChanged) {
                    chartInstance.options.scales.y.min = nextYScale.min;
                    chartInstance.options.scales.y.max = nextYScale.max;
                }
                chartInstance.resize();
                if (scaleChanged) chartInstance.update('none');
                chipChart?.redraw(chartInstance);
                requestInvestmentHoldingsPlotAlignment();
            },
            resizeTargets: [chartHost, canvas, investmentStockDetailsPanel],
            settleMs: Math.max(260, INVESTMENT_SURFACE_LAYOUT_SETTLE_MS + 40),
            scrollTarget: window,
            shouldHandleScroll: ({target}) => !(target instanceof Element) || target.contains(canvas),
            onScroll: () => {
                invalidateHoverLayoutCache();
                chipChart?.redraw(chartInstance);
            },
            shouldClearOnScroll: (event) => (
                event.target === canvas.closest('.investment-holdings-table-scroll')
                && (chartInstance.getActiveElements().length > 0 || lifecycle.hasPendingHover())
            ),
        });
        canvas._scheduleLayoutSync = lifecycle.scheduleResize;
    }

    return {
        buildInvestmentStockDetailBrokerMetrics,
        buildInvestmentStockDetailRows,
        destroyInvestmentStockDetailsPriceChart,
        getStockDetailRealizedBreakdown,
        getInvestmentStockDetailsAutoRangeContext,
        renderInvestmentStockDetailsPriceChart,
    };
}
