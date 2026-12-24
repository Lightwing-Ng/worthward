/**
 * Equity chart rendering and historical P&L state.
 *
 * Code version: v1.7.0
 * - Changed: Share calendar coordinates and hover with the visible ticker chart.
 * - Changed: Load the updated equity chart dependencies.
 * - Changed: Share the current weighted Holdings replay with the realized P&L timeline.
 * - Added: Resolve daily hover values from the existing account replay.
 * - Fixed: Share current valuation dates and round chart totals after addition.
 * - Fixed: Realized P&L follows evidenced execution minutes in intraday hover.
 * - Fixed: Keeps finite live equity points within the daily value axis across markets.
 * - Fixed: Live equity markers share rendered point geometry and stay within the value axis.
 * - Fixed: The portfolio chart measures its viewport after the Holdings summary opens.
 * - Fixed: Scrolling the Holdings viewport dismisses the chart's fixed hover tooltip.
 * - Fixed: Uses the current Investment data-utils cache version.
 * - Fixed: Current and historical P&L preserve independent metric availability.
 * - Changed: Posted RewardCash joins current and dated historical realized P&L.
 * - Added: Card imports refresh reward views without changing asset chart points.
 * - Fixed: Canonical realized baseline dates survive later boundary replay.
 * - Changed: Overview x-axis labels use the shared pixel-space date layout and
 *   never show a time of day, including the hover date label.
 * - Fixed: The Overview y-axis hugs its widest drawn label and drops the
 *   redundant left canvas padding, returning horizontal room to the plot.
 * - Changed: Historical hover Realized P&L follows the Holdings attribution
 *   timeline, so it is available whenever Holdings is and equals Holdings at
 *   the latest point.
 * - Changed: Reuses the shared live-marker primitive for the live equity endpoint.
 * - Fixed: Initial Holdings uses the shared current-equity calculation so a
 *   dated broker interest accrual is not dropped before realtime quotes arrive.
 * - Added: Extracted from the Investment workspace composition root.
 */

import {createInvestmentDailyPositions} from './daily-valuation.js?v=investment-daily-valuation-v1.0.0';
import {
    isInvestmentRealizedPnlUnavailable,
    isInvestmentUnrealizedPnlUnavailable,
} from '../data-utils.js?v=investment-data-utils-v1.129.0';
import {
    createInvestmentEquityChartRealizedTimeline,
    getInvestmentChartAccountKey,
} from './equity-chart-realized-timeline.js?v=investment-equity-chart-realized-timeline-v1.0.3';

import {holdingsPointerHandlers, holdingsTooltipPosition} from '../holdings-cursor.js?v=investment-holdings-cursor-v1.0.0';
import {holdingsScaleType} from '../holdings-timeline.js?v=investment-holdings-timeline-v1.0.0';
import {investmentHoldingsChartAlignmentPlugin, requestInvestmentHoldingsPlotAlignment} from '../holdings-chart-alignment.js?v=investment-holdings-chart-alignment-v1.1.0';
import {
    buildPixelPaddedValueScale,
    createInvestmentDateAxisLabelPlugin,
    getOrCreateInvestmentChartTooltip,
    hideInvestmentChartTooltip,
    measureInvestmentValueAxisWidth,
    parseInvestmentChartLabel as parseRawDate,
    renderInvestmentChartTooltipRows,
} from '../chart-primitives.js?v=investment-chart-primitives-v1.1.0';
import {
    attachInvestmentChartLifecycle,
    investmentChartLifecyclePlugin,
} from '../chart-lifecycle.js?v=investment-chart-lifecycle-v1.0.1';

const EQUITY_CHART_Y_PADDING_PX = 5;
const AMOUNT_FORMATTER = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
});

export function createInvestmentEquityChartRuntime(runtime) {
    const {
        buildInvestmentChartRealizedPnlTimeline,
        getInvestmentChartTimelineRealizedPnl,
    } = createInvestmentEquityChartRealizedTimeline(runtime);

function updateDashboardWithEquity(
        processed,
        latestSnapshot,
        latestPrices,
        rawTransactions,
        chartPoints = [],
        tickerClosePrices = {},
        { refreshStockDetailsPanel = true } = {},
    ) {
        const last = latestSnapshot || processed[processed.length - 1];
        if (!last) return chartPoints;

        const holdingsPanel = document.getElementById('investment_holdings_panel');
        const metricsPanel = document.getElementById('investment_metrics_panel');
        if (!holdingsPanel || !metricsPanel || !(runtime.investmentStockDetailsPanel instanceof HTMLElement)) {
            return chartPoints;
        }
        const shouldAnimateVisibleMetricsPanel = (
            runtime.state.activeInvestmentView === 'holdings'
            || runtime.state.activeInvestmentView === 'metrics'
            || (runtime.state.activeInvestmentView === 'stock_details' && refreshStockDetailsPanel)
        );
        if (shouldAnimateVisibleMetricsPanel) {
            runtime.lockInvestmentSurfaceHeight();
        }

        const tickerProfiles = window.WORTHWARD_INVESTMENT_DATA?.ticker_profiles || {};
        runtime.state.investmentDummyTickerProfiles = tickerProfiles;
        runtime.state.investmentTickerClosePricesCache = tickerClosePrices && typeof tickerClosePrices === 'object'
            ? { ...tickerClosePrices }
            : {};
        const mergedLatestPrices = {
            ...(latestPrices && typeof latestPrices === 'object' ? latestPrices : {}),
            ...(runtime.state.investmentLatestPricesCache && typeof runtime.state.investmentLatestPricesCache === 'object' ? runtime.state.investmentLatestPricesCache : {}),
        };
        const aggregateTransactions = runtime.getInvestmentAggregateOnlyTransactions(rawTransactions);
        const AGGREGATE_CASH = runtime.getOptionalInvestmentNumber(
            last?.aggregate_display_cash !== undefined
                ? last.aggregate_display_cash
                : (last?.aggregate_running_cash ?? last?.running_cash),
        ) ?? NaN;
        const valuationDate = runtime.normalizeLedgerDate(chartPoints[chartPoints.length - 1]?.date)
            || runtime.normalizeLedgerDate(last?.date);
        const chartTotalEquity = runtime.getLatestDashboardEquity(processed, chartPoints);
        const dailyPositions = createInvestmentDailyPositions(runtime);
        const initialTickerSummaries = runtime.applyInvestmentAggregatePnlAvailability(
            runtime.buildTickerSummaries(
                aggregateTransactions,
                mergedLatestPrices,
                chartTotalEquity,
                tickerClosePrices,
                {snapshotBrokerScope: 'all', valuationDate, dailyPositions, includeRealizedPnlTransactions: true},
            ),
        );
        const baseCurrency = runtime.getInvestmentBaseCurrency();
        const fxTimeline = runtime.buildInvestmentFxRateTimeline(aggregateTransactions, baseCurrency);
        runtime.state.investmentDailyChartValuation = dailyPositions?.build(aggregateTransactions, fxTimeline);
        runtime.state.investmentChartPnlMetricsByPoint = new WeakMap();
        runtime.state.investmentChartPnlTickerPriceIndex = null;
        const interestAccrualBrokerCodes = new Set(
            aggregateTransactions
                .map((txn) => runtime.normalizeInvestmentBroker(runtime.getTransactionBrokerCode(txn)))
                .filter(Boolean),
        );
        const interestAccrual = runtime.getInvestmentInterestAccrualOnDate(valuationDate, {
            brokerCodes: interestAccrualBrokerCodes,
            fxTimeline,
            baseCurrency,
        });
        const AGGREGATE_TOTAL_EQUITY = runtime.computeInvestmentCurrentHoldingsTotalEquity(
            initialTickerSummaries,
            AGGREGATE_CASH,
            interestAccrual,
        );
        const tickerSummaries = runtime.applyInvestmentCurrentTotalEquityToSummaryWeights(
            initialTickerSummaries,
            AGGREGATE_TOTAL_EQUITY,
        );
        const dashboardChartPoints = runtime.isInvestmentCurrentSnapshotDate(last?.date)
            ? runtime.buildInvestmentCurrentEquityChartPoints(
                chartPoints,
                tickerSummaries,
                AGGREGATE_CASH,
                AGGREGATE_TOTAL_EQUITY,
            )
            : chartPoints;
        if (dashboardChartPoints !== chartPoints) {
            runtime.state.investmentBaseChartPointsCache = [...dashboardChartPoints];
            runtime.state.investmentChartPointsCache = [...dashboardChartPoints];
        }
        runtime.setInvestmentSharedChartDateRange(dashboardChartPoints);
        const fundingMetrics = runtime.getUsdFundingMetrics(processed);
        const brokerBenefitMetrics = runtime.getMetricsRewardDisclosureMetrics(
            runtime.getBrokerBenefitMetrics(aggregateTransactions, mergedLatestPrices, AGGREGATE_TOTAL_EQUITY),
            aggregateTransactions,
            {brokerCode: 'all'},
        );
        const holdingsSummaryMetrics = runtime.getHoldingsSummaryMetrics(
            aggregateTransactions,
            mergedLatestPrices,
            AGGREGATE_TOTAL_EQUITY,
            brokerBenefitMetrics,
            {
                brokerCode: 'all', currentCash: AGGREGATE_CASH, valuationDate,
                includeRealizedPnlTransactions: true, aggregateTickerSummaries: tickerSummaries,
            },
        );
        refreshInvestmentChartPnlState(holdingsSummaryMetrics);
        if (runtime.state.investmentProcessedTransactionsCache !== processed) {
            runtime.state.investmentProcessedTransactionsCache = Array.isArray(processed) ? processed : [];
            runtime.refreshInvestmentAvailableBrokerCodes();
        }
        if (runtime.state.activeInvestmentView === 'metrics') {
            runtime.ensureInvestmentMetricsBrokerScope();
        }
        runtime.state.investmentTickerSummariesCache = Array.isArray(tickerSummaries) ? [...tickerSummaries] : [];
        runtime.syncHoldingsChartHoverState('', 0);
        holdingsPanel.innerHTML = runtime.renderHoldingsTable(
            tickerSummaries,
            tickerProfiles,
            AGGREGATE_TOTAL_EQUITY,
            AGGREGATE_CASH,
            { brokerBenefitMetrics, holdingsSummaryMetrics },
        );
        runtime.attachHoldingsTableAlignmentSync(holdingsPanel);
        runtime.bindHoldingsLogoFallbacks(holdingsPanel);
        runtime.bindHoldingsHistoryInteractions(holdingsPanel);
        runtime.bindHoldingsStockDetailsLinks(holdingsPanel);
        if (refreshStockDetailsPanel) {
            runtime.renderInvestmentStockDetailsPanel(tickerProfiles);
        } else if (runtime.state.activeInvestmentView === 'stock_details') {
            runtime.syncInvestmentStockDetailsRealtimeMetrics();
        }
        const latestChartPoint = Array.isArray(dashboardChartPoints) && dashboardChartPoints.length
            ? dashboardChartPoints[dashboardChartPoints.length - 1]
            : null;
        runtime.renderInvestmentDummyPortfolioDonut(latestChartPoint || {
            aggregate_running_cash: Number(last?.aggregate_display_cash ?? last?.aggregate_running_cash ?? last?.running_cash) || 0,
            aggregate_display_cash: Number(last?.aggregate_display_cash ?? last?.aggregate_running_cash ?? last?.running_cash) || 0,
            aggregate_total_equity: Number(last?.aggregate_total_equity ?? last?.total_equity) || Number(last?.aggregate_running_cash ?? last?.running_cash) || 0,
            aggregate_holdings_market_values: {},
            running_cash: Number(last?.aggregate_display_cash ?? last?.aggregate_running_cash ?? last?.running_cash) || 0,
            total_equity: Number(last?.aggregate_total_equity ?? last?.total_equity) || Number(last?.aggregate_running_cash ?? last?.running_cash) || 0,
            holdings_market_values: {},
        }, tickerProfiles);

        runtime.renderInvestmentMetricsPanel({
            fundingMetrics,
            holdingsSummaryMetrics,
            brokerBenefitMetrics,
            totalEquity: AGGREGATE_TOTAL_EQUITY,
            latestPrices: mergedLatestPrices,
        });
        if (shouldAnimateVisibleMetricsPanel) {
            runtime.animateInvestmentSurfaceHeight();
        }
        updateInvestmentEquityChartDisplay(runtime.getInvestmentEquityChartInputPoints(dashboardChartPoints));
        runtime.syncInvestmentDummyDonutFromInteraction();
        runtime.syncInvestmentStockDetailsDonutFromInteraction();
        return dashboardChartPoints;
    }

function refreshInvestmentRewardViews() {
        const current = runtime.getInvestmentHoldingsRealtimeState();
        if (!current) {
            runtime.state.investmentChartRealizedPnlTimelineKey = null;
            runtime.state.investmentChartPnlMetricsByPoint = new WeakMap();
            runtime.renderInvestmentMetricsPanel?.();
            return;
        }
        const aggregateTransactions = runtime.getInvestmentAggregateOnlyTransactions(
            runtime.state.investmentRawTransactionsCache,
        );
        const latestPrices = runtime.state.investmentLatestPricesCache;
        const brokerBenefitMetrics = runtime.getMetricsRewardDisclosureMetrics(
            runtime.getBrokerBenefitMetrics(aggregateTransactions, latestPrices, current.totalEquity),
            aggregateTransactions,
            {brokerCode: 'all'},
        );
        const holdingsSummaryMetrics = runtime.getHoldingsSummaryMetrics(
            aggregateTransactions, latestPrices, current.totalEquity, brokerBenefitMetrics,
            {brokerCode: 'all', currentCash: current.aggregateCash, includeRealizedPnlTransactions: true},
        );
        refreshInvestmentChartPnlState(holdingsSummaryMetrics);
        const holdingsPanel = document.getElementById('investment_holdings_panel');
        if (holdingsPanel instanceof HTMLElement) {
            holdingsPanel.innerHTML = runtime.renderHoldingsTable(
                current.summaries, window.WORTHWARD_INVESTMENT_DATA?.ticker_profiles || {},
                current.totalEquity, current.aggregateCash,
                {brokerBenefitMetrics, holdingsSummaryMetrics},
            );
            runtime.attachHoldingsTableAlignmentSync(holdingsPanel);
            runtime.bindHoldingsLogoFallbacks(holdingsPanel);
            runtime.bindHoldingsHistoryInteractions(holdingsPanel);
            runtime.bindHoldingsStockDetailsLinks(holdingsPanel);
        }
        runtime.renderInvestmentMetricsPanel({
            holdingsSummaryMetrics, brokerBenefitMetrics, totalEquity: current.totalEquity, latestPrices,
        });
    }

function roundInvestmentChartCurrencyValue(value) {
        const normalizedValue = runtime.getOptionalInvestmentNumber(value);
        if (normalizedValue === null) return null;
        return Math.round(normalizedValue * 100) / 100;
    }

function buildInvestmentChartPnlMetrics(realizedValue, unrealizedValue) {
        const realizedPnl = roundInvestmentChartCurrencyValue(realizedValue);
        const unrealizedPnl = roundInvestmentChartCurrencyValue(unrealizedValue);
        if (realizedPnl === null || unrealizedPnl === null) {
            return { realizedPnl, unrealizedPnl, cumulativePnl: null };
        }
        return {
            realizedPnl,
            unrealizedPnl,
            cumulativePnl: roundInvestmentChartCurrencyValue(Number(realizedValue) + Number(unrealizedValue)),
        };
    }

function setInvestmentCurrentChartPnlMetrics(realizedValue, unrealizedValue) {
        const nextMetrics = buildInvestmentChartPnlMetrics(realizedValue, unrealizedValue);
        const previousMetrics = runtime.state.investmentCurrentChartPnlMetrics;
        const hasChanged = (
            previousMetrics?.realizedPnl !== nextMetrics.realizedPnl
            || previousMetrics?.unrealizedPnl !== nextMetrics.unrealizedPnl
            || previousMetrics?.cumulativePnl !== nextMetrics.cumulativePnl
        );
        runtime.state.investmentCurrentChartPnlMetrics = nextMetrics;
        if (hasChanged) runtime.state.investmentCurrentChartPnlMetricsRevision += 1;
    }

function refreshInvestmentChartPnlState(holdingsSummaryMetrics = null) {
        const realizedPnl = runtime.getOptionalInvestmentNumber(holdingsSummaryMetrics?.totalRealizedPnl);
        const unrealizedPnl = runtime.getOptionalInvestmentNumber(holdingsSummaryMetrics?.totalUnrealizedPnl);
        const realizedPnlUnavailable = isInvestmentRealizedPnlUnavailable({
            ...holdingsSummaryMetrics,
            realizedPnl,
        });
        const unrealizedPnlUnavailable = isInvestmentUnrealizedPnlUnavailable({
            ...holdingsSummaryMetrics,
            // Legacy reward-only callers expose a separate investment flag.
            pnlUnavailable: holdingsSummaryMetrics?.creditCardRewardUnavailable === true
                ? holdingsSummaryMetrics?.investmentPnlUnavailable === true
                : holdingsSummaryMetrics?.pnlUnavailable === true,
            unrealizedPnl,
        });
        setInvestmentCurrentChartPnlMetrics(
            realizedPnlUnavailable ? null : realizedPnl,
            unrealizedPnlUnavailable ? null : unrealizedPnl,
        );
        const timelineRealizedPnl = realizedPnlUnavailable ? null : realizedPnl;
        const timelineKey = runtime.state.investmentChartRealizedPnlTimelineKey;
        const rawTransactions = runtime.state.investmentRawTransactionsCache;
        const creditCardRewards = typeof window === 'undefined'
            ? undefined : window.WORTHWARD_INVESTMENT_DATA?.credit_card_rewards;
        if (
            timelineKey
            && timelineKey.total === timelineRealizedPnl
            && timelineKey.rawTransactions === rawTransactions
            && timelineKey.creditCardRewards === creditCardRewards
        ) return;
        runtime.state.investmentChartRealizedPnlTimelineKey = {
            total: timelineRealizedPnl,
            rawTransactions,
            creditCardRewards,
        };
        runtime.state.investmentChartRealizedPnlTimeline = buildInvestmentChartRealizedPnlTimeline(
            holdingsSummaryMetrics?.tickerSummaries,
        );
        runtime.state.investmentChartPnlMetricsByPoint = new WeakMap();
    }

function getInvestmentChartPnlPointTransactions(pointRecord) {
        const pointDate = runtime.normalizeLedgerDate(pointRecord?.date);
        if (!pointDate) return [];
        const pointMinuteKey = String(pointRecord?.date || '').trim();
        const isIntradayPoint = (
            pointRecord?.is_intraday_equity === true
            && pointMinuteKey.startsWith(`${pointDate} `)
        );
        return runtime.getInvestmentAggregateOnlyTransactions(runtime.state.investmentRawTransactionsCache)
            .filter((txn) => {
                const transactionDate = runtime.normalizeLedgerDate(txn?.date);
                if (!transactionDate) return false;
                if (transactionDate < pointDate) return true;
                if (transactionDate > pointDate) return false;
                if (!isIntradayPoint) return true;
                const effectiveMinuteKey = runtime.getInvestmentOverviewSnapshotEffectiveMinuteKey(
                    txn,
                    pointDate,
                );
                return Boolean(effectiveMinuteKey && effectiveMinuteKey <= pointMinuteKey);
            });
    }

function getInvestmentChartPnlPointPrices(pointRecord) {
        const pointDate = runtime.normalizeLedgerDate(pointRecord?.date);
        if (!pointDate) return {};
        const observedPointPrices = (
            pointRecord?.aggregate_holdings_quote_prices
            || pointRecord?.holdings_quote_prices
            || {}
        );
        const pointPrices = {};
        Object.entries(observedPointPrices).forEach(([ticker, value]) => {
            const normalizedTicker = runtime.getInvestmentCanonicalTicker(ticker);
            const price = Number(value);
            if (!normalizedTicker || !Number.isFinite(price) || price <= 0) return;
            pointPrices[normalizedTicker] = price;
        });
        if (!runtime.state.investmentChartPnlTickerPriceIndex) {
            runtime.state.investmentChartPnlTickerPriceIndex = runtime.buildTickerPriceIndex(
                runtime.state.investmentTickerClosePricesCache,
            );
        }
        const tickerPriceIndex = runtime.state.investmentChartPnlTickerPriceIndex;
        Object.entries(tickerPriceIndex).forEach(([ticker, priceIndex]) => {
            const normalizedTicker = runtime.getInvestmentCanonicalTicker(ticker);
            if (!normalizedTicker || Number.isFinite(pointPrices[normalizedTicker])) return;
            const close = runtime.getIndexedClosePriceOnOrBefore(priceIndex, pointDate);
            if (Number.isFinite(close) && close > 0) {
                pointPrices[normalizedTicker] = close;
            }
        });
        return pointPrices;
    }

function buildInvestmentHistoricalChartPnlMetrics(pointRecord, {indexedOnly = false} = {}) {
        const unavailableMetrics = {
            realizedPnl: null,
            unrealizedPnl: null,
            cumulativePnl: null,
        };
        if (!pointRecord || typeof pointRecord !== 'object') return unavailableMetrics;
        const latestDate = runtime.normalizeLedgerDate(runtime.state.investmentChartPointsCache?.at(-1)?.date);
        if (runtime.state.investmentChartPnlLatestDate !== latestDate) {
            runtime.state.investmentChartPnlLatestDate = latestDate;
            runtime.state.investmentChartPnlMetricsByPoint = new WeakMap();
        }
        const cachedMetrics = runtime.state.investmentChartPnlMetricsByPoint.get(pointRecord);
        if (cachedMetrics) return cachedMetrics;

        const pointEquity = runtime.getOptionalInvestmentNumber(
            pointRecord?.aggregate_total_equity ?? pointRecord?.total_equity,
        );
        const pointDate = runtime.normalizeLedgerDate(pointRecord?.date);
        if (!pointDate) {
            runtime.state.investmentChartPnlMetricsByPoint.set(pointRecord, unavailableMetrics);
            return unavailableMetrics;
        }

        const daily = runtime.state.investmentDailyChartValuation?.(
            pointRecord, pointDate, getInvestmentChartPnlPointPrices,
        );
        if (daily) {
            const balance = getInvestmentChartTimelineRealizedPnl(pointDate);
            const realized = balance === null ? null : balance + daily.extra;
            const metrics = buildInvestmentChartPnlMetrics(realized, daily.unrealizedPnl);
            runtime.state.investmentChartPnlMetricsByPoint.set(pointRecord, metrics);
            return metrics;
        }
        if (indexedOnly) return null;
        const pointTransactions = getInvestmentChartPnlPointTransactions(pointRecord);
        const pointPrices = getInvestmentChartPnlPointPrices(pointRecord);
        const tickerSummaries = runtime.applyInvestmentAggregatePnlAvailability(
            runtime.buildTickerSummaries(
                pointTransactions,
                pointPrices,
                pointEquity,
                runtime.state.investmentTickerClosePricesCache,
                {
                    useAuthoritativePositionSnapshot: false,
                    useAuthoritativePerformanceSnapshot: false,
                    valuationDate: pointDate,
                },
            ),
        );
        // Realized P&L follows the Holdings attribution timeline; open-position
        // valuation remains an independent point-in-time replay.
        const minuteKey = pointRecord.is_intraday_equity === true ? String(pointRecord.date).trim() : '';
        const pointRealizedByAccount = minuteKey ? new Map() : null;
        if (pointRealizedByAccount) {
            for (const summary of tickerSummaries) {
                const ticker = runtime.getInvestmentCanonicalTicker(summary?.ticker);
                for (const account of summary?.realizedPnlAccounts || []) {
                    if (account.status === 'complete') {
                        pointRealizedByAccount.set(
                            getInvestmentChartAccountKey(ticker, account),
                            account.realizedPnlByDateLocal?.[pointDate] ?? 0,
                        );
                    }
                }
            }
        }
        const timelineRealizedPnl = getInvestmentChartTimelineRealizedPnl(pointDate, {
            minuteKey, pointRealizedByAccount,
        });
        const realizedPnl = timelineRealizedPnl === null
            ? null
            : timelineRealizedPnl + runtime.getInvestmentHistoricalRealizedPnl(
                pointTransactions, [], {
                    asOfDate: pointDate, brokerCode: 'all', includeDateOnlyThroughAsOf: !minuteKey,
                },
            );
        const openPositions = tickerSummaries.filter((summary) => summary?.hasOpenPosition);
        const unrealizedComplete = openPositions.every((summary) => (
            !isInvestmentUnrealizedPnlUnavailable(summary)
        ));
        const unrealizedPnl = unrealizedComplete
            ? openPositions.reduce((sum, summary) => sum + summary.unrealizedPnl, 0)
            : null;
        const metrics = buildInvestmentChartPnlMetrics(realizedPnl, unrealizedPnl);
        runtime.state.investmentChartPnlMetricsByPoint.set(pointRecord, metrics);
        return metrics;
    }

function resolveInvestmentChartPnlMetrics(pointRecord, {useCurrentHoldings = false} = {}) {
        if (useCurrentHoldings) {
            return runtime.state.investmentCurrentChartPnlMetrics || {
                realizedPnl: null,
                unrealizedPnl: null,
                cumulativePnl: null,
            };
        }
        return buildInvestmentHistoricalChartPnlMetrics(pointRecord);
    }

function cancelInvestmentChartPnlResolution() {
        if (runtime.state.investmentChartPnlResolveTimer) {
            window.clearTimeout(runtime.state.investmentChartPnlResolveTimer);
            runtime.state.investmentChartPnlResolveTimer = 0;
        }
        runtime.state.investmentChartPnlResolveSerial += 1;
    }

function buildInvestmentEquityChartRenderState(chartPoints = [], overviewIntradayLinePoints = []) {
        const useOverviewIntradayLineRequested = runtime.isInvestmentOverviewIntradayEquityRange();
        const preparedChartPoints = (Array.isArray(chartPoints) ? chartPoints : [])
            .filter((point) => useOverviewIntradayLineRequested
                ? point?.is_realtime !== true && point?.is_calendar_carry_forward !== true
                : true);
        const sortedChartPoints = (useOverviewIntradayLineRequested
            ? preparedChartPoints
            : runtime.dedupeInvestmentChartPointsByLedgerDate(preparedChartPoints))
            .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
        runtime.setInvestmentSharedChartDateRange(sortedChartPoints);
        const fullChartPointIndexByLedgerNo = new Map();
        sortedChartPoints.forEach((point, index) => {
            const ledgerNos = Array.isArray(point?.anchor_ledger_nos) ? point.anchor_ledger_nos : [];
            ledgerNos.forEach((ledgerNo) => {
                const normalizedLedgerNo = Number(ledgerNo);
                if (!Number.isFinite(normalizedLedgerNo) || normalizedLedgerNo <= 0) return;
                fullChartPointIndexByLedgerNo.set(normalizedLedgerNo, index);
            });
        });
        const visibleRangeLabels = new Set(runtime.equityRangeDates(
            sortedChartPoints.map((point) => point.date),
            runtime.state.selectedInvestmentEquityRange,
        ));
        const visibleChartPointEntries = sortedChartPoints
            .map((point, sourceIndex) => ({ point, sourceIndex }))
            .filter(({ point }) => (
                !visibleRangeLabels.size
                || visibleRangeLabels.has(runtime.normalizeLedgerDate(point?.date))
            ));
        const allPointEntries = sortedChartPoints.map((point, sourceIndex) => ({ point, sourceIndex }));
        const firstLedgerAnchoredPointSourceIndex = allPointEntries.findIndex(({ point }) => (
            Array.isArray(point?.anchor_ledger_nos)
            && point.anchor_ledger_nos.some((ledgerNo) => {
                const normalizedLedgerNo = Number(ledgerNo);
                return Number.isFinite(normalizedLedgerNo) && normalizedLedgerNo > 0;
            })
        ));
        const visiblePoints = visibleRangeLabels.size
            ? visibleChartPointEntries
            : allPointEntries;
        const renderableVisiblePoints = visiblePoints.filter(({ sourceIndex }) => (
            firstLedgerAnchoredPointSourceIndex < 0
            || sourceIndex >= firstLedgerAnchoredPointSourceIndex
        ));
        const liveExtendedEntry = renderableVisiblePoints.findLast(({point}) => point.is_extended_session_equity);
        let plottedEntries = renderableVisiblePoints;
        if (liveExtendedEntry) {
            const livePoint = liveExtendedEntry.point;
            const historicalCutoff = livePoint.realtime_session === 'post'
                ? livePoint.date : livePoint.realtime_session_date;
            const historicalEntries = renderableVisiblePoints.filter(({point}) => (
                point.is_realtime !== true && point.date < historicalCutoff
            ));
            const lastObservedIndex = historicalEntries.findLastIndex(({point}) => (
                point.is_calendar_carry_forward !== true
                && Number.isFinite(point.aggregate_total_equity ?? point.total_equity)
            ));
            plottedEntries = historicalEntries.slice(0, lastObservedIndex + 1);
            if (lastObservedIndex >= 0) plottedEntries.push(liveExtendedEntry);
        }
        const visibleChartPoints = plottedEntries.map(({ point }) => point);
        const visiblePointSourceIndexes = plottedEntries.map(({ sourceIndex }) => sourceIndex);
        const normalizedIntradayLinePoints = runtime.mergeInvestmentOverviewRealtimeLinePoints(
            (Array.isArray(overviewIntradayLinePoints) ? overviewIntradayLinePoints : [])
            .map((entry) => ({
                date: String(entry?.date || ''),
                equity: entry?.equity !== null && entry?.equity !== undefined && Number.isFinite(Number(entry.equity))
                    ? roundInvestmentChartCurrencyValue(entry.equity)
                    : null,
                point: entry?.point || null,
            }))
            .filter((entry) => entry.date),
        );
        const useOverviewIntradayLine = runtime.isInvestmentOverviewIntradayEquityRange()
            && overviewIntradayLinePoints.length >= 390
            && normalizedIntradayLinePoints.length > 0;
        const rawDates = useOverviewIntradayLine
            ? normalizedIntradayLinePoints.map((entry) => entry.date)
            : visibleChartPoints.map((point) => point.date);
        const equity = useOverviewIntradayLine
            ? normalizedIntradayLinePoints.map((entry) => entry.equity)
            : visibleChartPoints.map((point) => roundInvestmentChartCurrencyValue(point.aggregate_total_equity ?? point.total_equity));
        const axisEquity = equity.filter(Number.isFinite);
        const renderedVisibleChartPoints = useOverviewIntradayLine
            ? normalizedIntradayLinePoints.map((entry) => entry.point || {
                date: entry.date,
                aggregate_total_equity: entry.equity,
                total_equity: entry.equity,
                anchor_ledger_date: '',
                anchor_ledger_nos: [],
            })
            : visibleChartPoints;
        const renderedVisiblePointSourceIndexes = useOverviewIntradayLine
            ? normalizedIntradayLinePoints.map(() => -1)
            : visiblePointSourceIndexes;
        const visibleChartPointIndexByLedgerNo = new Map();
        visibleChartPoints.forEach((point, index) => {
            const ledgerNos = Array.isArray(point?.anchor_ledger_nos) ? point.anchor_ledger_nos : [];
            ledgerNos.forEach((ledgerNo) => {
                const normalizedLedgerNo = Number(ledgerNo);
                if (!Number.isFinite(normalizedLedgerNo) || normalizedLedgerNo <= 0) return;
                visibleChartPointIndexByLedgerNo.set(normalizedLedgerNo, index);
            });
        });
        return {
            sortedChartPoints,
            fullChartPointIndexByLedgerNo,
            visibleChartPoints: renderedVisibleChartPoints,
            visiblePointSourceIndexes: renderedVisiblePointSourceIndexes,
            visibleChartPointIndexByLedgerNo,
            rawDates,
            labels: [...rawDates],
            equity,
            axisEquity,
            overviewIntradayLinePoints: useOverviewIntradayLine ? normalizedIntradayLinePoints : [],
            latestChartPoint: liveExtendedEntry?.point || sortedChartPoints.at(-1) || null,
        };
    }

function syncInvestmentEquityChartCaches(chartState) {
        runtime.state.investmentChartPointsCache = Array.isArray(chartState?.sortedChartPoints) ? chartState.sortedChartPoints : [];
        runtime.state.investmentChartPointIndexByLedgerNo = chartState?.fullChartPointIndexByLedgerNo instanceof Map
            ? chartState.fullChartPointIndexByLedgerNo
            : new Map();
        runtime.state.investmentLatestChartPoint = chartState?.latestChartPoint || null;
        runtime.state.activeChartTooltipPointIndex = -1;
        runtime.state.activeChartTooltipPointRecord = null;
    }

function syncInvestmentEquityChartRealtime(chartPoints = []) {
        if (!runtime.state.investmentEquityChartInstance || !window.Chart) {
            renderEquityChartWithEquity(chartPoints);
            return;
        }
        if (
            runtime.isInvestmentOverviewIntradayEquityRange()
            || runtime.state.investmentEquityChartRuntimeState?.overviewIntradayLinePoints?.length
        ) {
            const baseIntradayLinePoints = runtime.getCachedInvestmentOverviewIntradayLinePoints();
            if (baseIntradayLinePoints.length) {
                applyInvestmentOverviewIntradayLinePoints(chartPoints, baseIntradayLinePoints);
            } else {
                scheduleInvestmentOverviewIntradayLinePoints(chartPoints);
            }
            return;
        }
        const canvas = runtime.state.investmentEquityChartInstance.canvas;
        if (!(canvas instanceof HTMLCanvasElement) || !canvas.isConnected) {
            renderEquityChartWithEquity(chartPoints);
            return;
        }
        const previousRuntimeState = runtime.state.investmentEquityChartRuntimeState || {};
        const nextChartState = buildInvestmentEquityChartRenderState(chartPoints);
        const previousLabels = Array.isArray(previousRuntimeState.labels) ? previousRuntimeState.labels : [];
        const nextLabels = Array.isArray(nextChartState.labels) ? nextChartState.labels : [];
        const labelsStable = previousLabels.length === nextLabels.length
            && previousLabels.every((label, index) => label === nextLabels[index]);
        const previousScale = previousRuntimeState.frozenYScale;
        const liveIndex = runtime.resolveInvestmentEquityRealtimeMarkerTarget(nextChartState)?.index;
        const liveValue = nextChartState.equity[liveIndex];
        const endpointOutsideScale = Number.isFinite(liveValue)
            && (!Number.isFinite(previousScale?.min) || !Number.isFinite(previousScale?.max)
                || liveValue <= previousScale.min || liveValue >= previousScale.max);
        const nextYScale = labelsStable && previousScale && !endpointOutsideScale
            ? previousScale
            : buildPixelPaddedInvestmentEquityYScale(
                canvas,
                nextChartState.axisEquity.length ? nextChartState.axisEquity : nextChartState.equity,
                EQUITY_CHART_Y_PADDING_PX,
            );
        runtime.state.investmentEquityChartRuntimeState = {
            ...nextChartState,
            frozenYScale: nextYScale,
            realtimeMarkerElement: previousRuntimeState.realtimeMarkerElement || null,
        };
        syncInvestmentEquityChartCaches(runtime.state.investmentEquityChartRuntimeState);
        if (!labelsStable) {
            runtime.state.investmentEquityChartInstance.data.labels = [...runtime.state.investmentEquityChartRuntimeState.labels];
            runtime.state.investmentEquityChartInstance.data.rawLabels = [...runtime.state.investmentEquityChartRuntimeState.rawDates];
        }
        if (Array.isArray(runtime.state.investmentEquityChartInstance.data.datasets) && runtime.state.investmentEquityChartInstance.data.datasets[0]) {
            runtime.state.investmentEquityChartInstance.data.datasets[0].data = [...runtime.state.investmentEquityChartRuntimeState.equity];
        }
        const yScale = runtime.state.investmentEquityChartInstance.options?.scales?.y;
        if (yScale && nextYScale !== previousScale) {
            yScale.min = nextYScale.min;
            yScale.max = nextYScale.max;
        }
        runtime.state.investmentEquityChartInstance.update('none');
    }

function applyInvestmentEquityRangeChange(chartPoints = []) {
        if (!runtime.state.investmentEquityChartInstance || !window.Chart) {
            renderEquityChartWithEquity(chartPoints);
            return;
        }
        const canvas = runtime.state.investmentEquityChartInstance.canvas;
        if (!(canvas instanceof HTMLCanvasElement) || !canvas.isConnected) {
            renderEquityChartWithEquity(chartPoints);
            return;
        }

        if (!runtime.isInvestmentOverviewIntradayEquityRange()) {
            runtime.state.investmentOverviewIntradayRenderSerial += 1;
        }

        const cachedOverviewIntradayLinePoints = runtime.isInvestmentOverviewIntradayEquityRange()
            ? runtime.getCachedInvestmentOverviewIntradayLinePoints()
            : [];
        const initialOverviewIntradayLinePoints = runtime.isInvestmentOverviewIntradayEquityRange()
            ? (cachedOverviewIntradayLinePoints.length
                ? cachedOverviewIntradayLinePoints
                : runtime.buildInvestmentOverviewEmptyIntradayLinePoints())
            : [];

        const previousRuntimeState = runtime.state.investmentEquityChartRuntimeState || {};
        const nextChartState = buildInvestmentEquityChartRenderState(chartPoints, initialOverviewIntradayLinePoints);
        const nextYScale = buildPixelPaddedInvestmentEquityYScale(
            canvas,
            nextChartState.axisEquity.length ? nextChartState.axisEquity : nextChartState.equity,
            EQUITY_CHART_Y_PADDING_PX,
        );
        const realtimeMarkerElement = previousRuntimeState.realtimeMarkerElement
            || canvas.closest('.investment-equity-chart-stage')?.querySelector('[data-investment-equity-live-marker]');

        runtime.state.investmentEquityChartRuntimeState = {
            ...nextChartState,
            frozenYScale: nextYScale,
            realtimeMarkerElement: realtimeMarkerElement instanceof HTMLElement ? realtimeMarkerElement : null,
        };
        syncInvestmentEquityChartCaches(runtime.state.investmentEquityChartRuntimeState);
        runtime.state.investmentEquityChartInstance.data.labels = [...runtime.state.investmentEquityChartRuntimeState.labels];
        runtime.state.investmentEquityChartInstance.data.rawLabels = [...runtime.state.investmentEquityChartRuntimeState.rawDates];
        const dataset = runtime.state.investmentEquityChartInstance.data.datasets?.[0];
        if (dataset) {
            dataset.data = [...runtime.state.investmentEquityChartRuntimeState.equity];
            dataset.showLine = true;
            dataset.spanGaps = false;
            dataset.borderColor = "#0055cc";
            dataset.segment = {
                borderColor: (context) => runtime.getInvestmentEquitySegmentBorderColor(context, "#0055cc"),
            };
        }
        const yScale = runtime.state.investmentEquityChartInstance.options?.scales?.y;
        if (yScale) {
            yScale.min = nextYScale.min;
            yScale.max = nextYScale.max;
        }
        runtime.state.investmentEquityChartInstance.update('none');
        if (runtime.isInvestmentOverviewIntradayEquityRange()) {
            scheduleInvestmentOverviewIntradayLinePoints(chartPoints);
        }
    }

function updateInvestmentEquityChartDisplay(chartPoints = []) {
        const inputPoints = Array.isArray(chartPoints) ? chartPoints : [];
        if (!inputPoints.length) {
            renderEquityChartWithEquity(inputPoints);
            return;
        }
        if (runtime.state.investmentEquityChartInstance?.canvas?.isConnected) {
            applyInvestmentEquityRangeChange(inputPoints);
            return;
        }
        renderEquityChartWithEquity(inputPoints);
    }

function applyInvestmentOverviewIntradayLinePoints(chartPoints = [], overviewIntradayLinePoints = []) {
        if (!runtime.state.investmentEquityChartInstance || !window.Chart) return;
        const canvas = runtime.state.investmentEquityChartInstance.canvas;
        if (!(canvas instanceof HTMLCanvasElement) || !canvas.isConnected) return;
        runtime.cacheInvestmentOverviewIntradayLinePoints(overviewIntradayLinePoints);
        const nextChartState = buildInvestmentEquityChartRenderState(chartPoints, overviewIntradayLinePoints);
        if (!nextChartState.overviewIntradayLinePoints.length) return;
        const nextYScale = buildPixelPaddedInvestmentEquityYScale(
            canvas,
            nextChartState.axisEquity.length ? nextChartState.axisEquity : nextChartState.equity,
            EQUITY_CHART_Y_PADDING_PX,
        );
        runtime.state.investmentEquityChartRuntimeState = {
            ...nextChartState,
            frozenYScale: nextYScale,
            realtimeMarkerElement: runtime.state.investmentEquityChartRuntimeState?.realtimeMarkerElement || null,
        };
        syncInvestmentEquityChartCaches(runtime.state.investmentEquityChartRuntimeState);
        runtime.state.investmentEquityChartInstance.data.labels = [...runtime.state.investmentEquityChartRuntimeState.labels];
        runtime.state.investmentEquityChartInstance.data.rawLabels = [...runtime.state.investmentEquityChartRuntimeState.rawDates];
        if (Array.isArray(runtime.state.investmentEquityChartInstance.data.datasets) && runtime.state.investmentEquityChartInstance.data.datasets[0]) {
            runtime.state.investmentEquityChartInstance.data.datasets[0].data = [...runtime.state.investmentEquityChartRuntimeState.equity];
            runtime.state.investmentEquityChartInstance.data.datasets[0].showLine = true;
            runtime.state.investmentEquityChartInstance.data.datasets[0].spanGaps = false;
            runtime.state.investmentEquityChartInstance.data.datasets[0].borderColor = "#0055cc";
            runtime.state.investmentEquityChartInstance.data.datasets[0].segment = {
                borderColor: (context) => runtime.getInvestmentEquitySegmentBorderColor(context, "#0055cc"),
            };
        }
        const yScale = runtime.state.investmentEquityChartInstance.options?.scales?.y;
        if (yScale) {
            yScale.min = nextYScale.min;
            yScale.max = nextYScale.max;
        }
        runtime.state.investmentEquityChartInstance.update('none');
    }

function scheduleInvestmentOverviewIntradayLinePoints(chartPoints = []) {
        const requestSerial = ++runtime.state.investmentOverviewIntradayRenderSerial;
        if (!runtime.isInvestmentOverviewIntradayEquityRange()) return;
        const normalizedRange = runtime.normalizeInvestmentEquityRange(runtime.state.selectedInvestmentEquityRange);
        const requestedDayCount = runtime.getInvestmentOverviewIntradayDayCount(normalizedRange);
        const readiness = requestedDayCount
            ? runtime.refreshInvestmentMarketSessionState({ dayCount: requestedDayCount, force: true })
            : Promise.resolve(runtime.state.investmentMarketSessionState);
        readiness.then(() => {
            if (requestSerial !== runtime.state.investmentOverviewIntradayRenderSerial) return;
            if (!runtime.isInvestmentOverviewIntradayEquityRange()) return;
            return runtime.buildInvestmentOverviewIntradayLinePoints();
        }).then((linePoints) => {
            if (requestSerial !== runtime.state.investmentOverviewIntradayRenderSerial) return;
            if (!runtime.isInvestmentOverviewIntradayEquityRange()) return;
            if (!Array.isArray(linePoints) || linePoints.length < 390) return;
            const cachedLinePoints = runtime.getCachedInvestmentOverviewIntradayLinePoints();
            if (
                cachedLinePoints.length
                && !runtime.shouldUseInvestmentOverviewIntradayLinePoints(linePoints, cachedLinePoints)
            ) {
                applyInvestmentOverviewIntradayLinePoints(chartPoints, cachedLinePoints);
                return;
            }
            if (
                !cachedLinePoints.length
                && !runtime.getInvestmentOverviewIntradayLineQuality(linePoints).isHealthy
            ) {
                return;
            }
            applyInvestmentOverviewIntradayLinePoints(chartPoints, linePoints);
        }).catch((error) => {
            console.warn(error);
        });
    }

function buildPixelPaddedInvestmentEquityYScale(canvas, dataset = [], paddingPx = 0) {
        const values = (Array.isArray(dataset) ? dataset : []).map((value) => Number(value));
        const peakGuardValue = canvas instanceof HTMLCanvasElement
            ? window.getComputedStyle(canvas.closest('.investment-chart-stack') || canvas)
                .getPropertyValue('--investment-equity-peak-guard')
            : '';
        const peakGuardPx = Math.max(0, Number.parseFloat(peakGuardValue) || 5);
        return buildPixelPaddedValueScale(values, {
            height: canvas?.clientHeight || 0,
            paddingTop: Math.max(0, paddingPx) + peakGuardPx,
            paddingBottom: paddingPx,
        });
    }

function syncInvestmentEquityChartViewport() {
        const chart = runtime.state.investmentEquityChartInstance;
        const chartState = runtime.state.investmentEquityChartRuntimeState;
        if (!chart?.canvas?.getClientRects().length) return;
        chart.resize();
        const frozenScale = chartState?.frozenYScale;
        const scaleOptions = chart.options?.scales?.y;
        if (!Number.isFinite(frozenScale?.rawMin) || !Number.isFinite(frozenScale?.rawMax) || !scaleOptions) return;
        const paddedScale = buildPixelPaddedInvestmentEquityYScale(
            chart.canvas,
            [frozenScale.rawMin, frozenScale.rawMax],
            EQUITY_CHART_Y_PADDING_PX,
        );
        if (paddedScale.min === frozenScale.min && paddedScale.max === frozenScale.max) return;
        chartState.frozenYScale = paddedScale;
        scaleOptions.min = paddedScale.min;
        scaleOptions.max = paddedScale.max;
        chart.update('none');
    }

function renderEquityChartWithEquity(chartPoints) {
        hideInvestmentChartTooltip('data-investment-chart-tooltip');
        cancelInvestmentChartPnlResolution();
        const container = document.getElementById('investment_equity_chart');
        if (!chartPoints.length || !window.Chart) {
            runtime.clearInvestmentEquityRangeControlBindings();
            if (runtime.state.investmentEquityChartInstance) {
                runtime.state.investmentEquityChartInstance.destroy();
                runtime.state.investmentEquityChartInstance = null;
            }
            runtime.state.investmentEquityChartRuntimeState = null;
            runtime.setInvestmentChartReady(false);
            if (runtime.state.investmentAggregateSecurityTransferState.blocked && container) {
                container.innerHTML = `<div class="investment-holdings-empty">${runtime.escapeHtml(runtime.getInvestmentAggregateSecurityTransferBlockedMessage())}</div>`;
            }
            console.warn('Chart.js not available');
            return;
        }

        if (!container) {
            runtime.clearInvestmentEquityRangeControlBindings();
            if (runtime.state.investmentEquityChartInstance) {
                runtime.state.investmentEquityChartInstance.destroy();
                runtime.state.investmentEquityChartInstance = null;
            }
            runtime.state.investmentEquityChartRuntimeState = null;
            runtime.setInvestmentChartReady(false);
            console.warn('Chart container not found');
            return;
        }

        runtime.clearInvestmentEquityRangeControlBindings();
        container.innerHTML = `${runtime.renderInvestmentEquityRangeControl()}<div class="investment-equity-chart-stage"><canvas id="investmentEquityChart"></canvas><div class="trade-chart-hover-line investment-equity-hover-line" data-investment-equity-hover-line aria-hidden="true"></div><div class="trade-chart-hover-date-label investment-equity-hover-date-label" data-investment-equity-hover-date-label aria-hidden="true" hidden><span data-investment-hover-date-line="primary"></span><span data-investment-hover-date-line="secondary"></span></div><div class="live-marker investment-equity-live-marker" data-investment-equity-live-marker hidden aria-hidden="true"></div></div>`;
        const canvas = document.getElementById('investmentEquityChart');
        const chartStage = container.querySelector('.investment-equity-chart-stage');
        const hoverLine = container.querySelector('[data-investment-equity-hover-line]');
        const hoverDateLabel = container.querySelector('[data-investment-equity-hover-date-label]');
        const realtimeMarkerElement = container.querySelector('[data-investment-equity-live-marker]');
        const existingChart = window.Chart.getChart?.(canvas);
        if (existingChart) existingChart.destroy();
        if (runtime.state.investmentEquityChartInstance) {
            runtime.state.investmentEquityChartInstance.destroy();
            runtime.state.investmentEquityChartInstance = null;
        }
        runtime.state.investmentEquityChartRuntimeState = null;
        runtime.setInvestmentChartReady(false, canvas);

        const seriesLineWidth = typeof runtime.chartAxis.readPxToken === 'function'
            ? runtime.chartAxis.readPxToken(container, '--trade-chart-series-line-width', 2.0)
            : 2.0;
        const cachedOverviewIntradayLinePoints = runtime.isInvestmentOverviewIntradayEquityRange()
            ? runtime.getCachedInvestmentOverviewIntradayLinePoints()
            : [];
        const initialOverviewIntradayLinePoints = runtime.isInvestmentOverviewIntradayEquityRange()
            ? (cachedOverviewIntradayLinePoints.length
                ? cachedOverviewIntradayLinePoints
                : runtime.buildInvestmentOverviewEmptyIntradayLinePoints())
            : [];
        const chartState = buildInvestmentEquityChartRenderState(chartPoints, initialOverviewIntradayLinePoints);
        syncInvestmentEquityChartCaches(chartState);

        const overviewYAxisTickPadding = 8;
        const overviewYAxisBadgePadding = 5;
        // The first and last ticks are hidden padding bounds, so the badge and
        // the axis width both follow only the labels actually drawn.
        const formatOverviewYAxisBadgeTickLabel = (tickValue, ticks = []) => String(
            (Array.isArray(ticks) ? ticks : []).find((tick) => tick?.value === tickValue)?.label ?? '',
        );
        const getOverviewYAxisWidth = (scale) => {
            const chartValues = scale?.chart?.data?.datasets?.[0]?.data || chartState.equity;
            const largestValue = chartValues.reduce((largest, value) => {
                const numericValue = Math.abs(Number(value));
                return Number.isFinite(numericValue) ? Math.max(largest, numericValue) : largest;
            }, 0);
            return measureInvestmentValueAxisWidth(scale, {
                font: `400 12px ${getComputedStyle(document.body).fontFamily}`,
                extraLabels: [runtime.formatHoldingsMoney(largestValue).replace(/\.\d*$/, '')],
                tickPadding: overviewYAxisTickPadding,
                badgePadding: overviewYAxisBadgePadding,
            });
        };

        // Read theme tokens
        const resolvedTheme = runtime.resolveInvestmentTheme();
        const equitySeriesColor = "#0055cc";
        const holdingsPanel = document.getElementById('investment_holdings_panel');

        let activeChartHoverDate = "";
        let activeTooltipDataIndex = -1;
        let activeTooltipAsOf = false;
        let activeTooltipPointRecord = null;
        let activeTooltipPnlMetricsRevision = -1;
        let tooltipElement = null;
        let tooltipWidth = 0;
        let tooltipHeight = 0;
        let tooltipCanvasRect = null;
        let tooltipDonutRect = null;
        let tooltipLayoutViewportKey = "";
        let tooltipAnchorKey = "";
        let chartLifecycle = null;
        let activeInvestmentHoverIndex = -1;
        let investmentHoverPointCacheKey = "";
        let investmentHoverPointCache = [];
        const getRuntimeState = () => runtime.state.investmentEquityChartRuntimeState || chartState;

        const formatMoney = (value) => {
            const numericValue = runtime.getOptionalInvestmentNumber(value);
            if (numericValue === null) return '--';
            return AMOUNT_FORMATTER.format(numericValue);
        };


        // Axis and hover-axis labels are dates only on every range; the exact
        // minute belongs to the tooltip.
        const formatChartDateLines = (dateParts) => runtime.formatInvestmentFullDateLines(
            dateParts ? {...dateParts, hours: null, minutes: null} : dateParts,
            { allowWrap: true },
        );

        const hoverGuidePlugin = {
            id: "investmentHoverGuidePlugin",
            afterLayout() {
                investmentHoverPointCacheKey = '';
            },
            afterDatasetsDraw(chartInstance) {
                const {ctx, chartArea, scales, tooltip} = chartInstance;
                if (!chartArea || !tooltip || tooltip.opacity === 0) {
                    chartInstance._activeInvestmentEquityHorizontalGuideBounds = null;
                    return;
                }
                const x = tooltip.caretX;
                if (!Number.isFinite(x) || x < chartArea.left || x > chartArea.right) {
                    chartInstance._activeInvestmentEquityHorizontalGuideBounds = null;
                    return;
                }
                const pointIndex = tooltip.dataPoints?.[0]?.dataIndex ?? -1;
                const pointEquity = Number(chartInstance.data?.datasets?.[0]?.data?.[pointIndex]);
                const yScale = scales?.y;
                const y = Number(yScale?.getPixelForValue(pointEquity));
                if (
                    !yScale
                    || !Number.isFinite(pointEquity)
                    || !Number.isFinite(y)
                    || y < chartArea.top
                    || y > chartArea.bottom
                ) {
                    chartInstance._activeInvestmentEquityHorizontalGuideBounds = null;
                    chartInstance._activeInvestmentEquityGuideBounds = null;
                    return;
                }
                chartInstance._activeInvestmentEquityHorizontalGuideBounds = {
                    left: chartArea.left,
                    right: chartArea.right,
                    y,
                };
                ctx.save();
                ctx.strokeStyle = resolvedTheme.mutedSoft;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(chartArea.left, y);
                ctx.lineTo(chartArea.right, y);
                ctx.stroke();
                ctx.restore();
                const formattedEquity = runtime.state.investmentShareMaskEnabled
                    ? '***'
                    : runtime.formatHoldingsMoney(pointEquity);
                runtime.drawInvestmentYAxisValueBadge(chartInstance, {
                    y,
                    value: pointEquity,
                    formattedValue: formattedEquity,
                    formatTickLabel: formatOverviewYAxisBadgeTickLabel,
                    fillColor: resolvedTheme.accentPrimary,
                    boundsProperty: '_activeInvestmentEquityGuideBounds',
                    boundsAliases: {formattedEquity, equity: pointEquity},
                });
            },
        };

        const syncHoldingsMarkerPoint = (targetPoint) => {
            if (!targetPoint) {
                runtime.state.animatedHoldingsMarkerPoint = null;
                return;
            }
            const normalizedTarget = {
                x: Number(targetPoint.x),
                y: Number(targetPoint.y),
            };
            if (!Number.isFinite(normalizedTarget.x) || !Number.isFinite(normalizedTarget.y)) return;
            runtime.state.animatedHoldingsMarkerPoint = normalizedTarget;
        };

        const holdingsHoverMarkerPlugin = {
            id: "investmentHoldingsHoverMarkerPlugin",
            afterDatasetsDraw(chartInstance) {
                const ledgerNo = Number(runtime.state.activeHoldingsHoverLedgerNo);
                if (!Number.isFinite(ledgerNo) || ledgerNo <= 0) {
                    syncHoldingsMarkerPoint(null);
                    return;
                }
                const runtimeState = getRuntimeState();
                const pointIndex = runtimeState.visibleChartPointIndexByLedgerNo.get(ledgerNo);
                if (!Number.isFinite(pointIndex)) return;
                const dataset = chartInstance.data?.datasets?.[0];
                const pointValue = Number(dataset?.data?.[pointIndex]);
                if (!Number.isFinite(pointValue)) return;
                const { ctx, scales, chartArea } = chartInstance;
                const xScale = scales?.x;
                const yScale = scales?.y;
                if (!ctx || !xScale || !yScale || !chartArea) return;
                const x = xScale.getPixelForValue(pointIndex);
                const y = yScale.getPixelForValue(pointValue);
                if (!Number.isFinite(x) || !Number.isFinite(y)) return;
                if (x < chartArea.left || x > chartArea.right || y < chartArea.top || y > chartArea.bottom) return;
                syncHoldingsMarkerPoint({ x, y });
                const animatedPoint = runtime.state.animatedHoldingsMarkerPoint || { x, y };
                const markerStroke = resolvedTheme.accentPositive || "#16a34a";
                const markerGlow = resolvedTheme.accentPositive || "rgba(22, 163, 74, 0.85)";
                ctx.save();
                ctx.beginPath();
                ctx.arc(animatedPoint.x, animatedPoint.y, holdingsMarkerRadius, 0, Math.PI * 2);
                ctx.lineWidth = holdingsMarkerStrokeWidth;
                ctx.strokeStyle = markerStroke;
                ctx.shadowColor = markerGlow;
                ctx.shadowBlur = 12;
                ctx.stroke();
                ctx.restore();
            },
        };

        const realtimeEndMarkerPlugin = {
            id: "investmentRealtimeEndMarkerPlugin",
            afterDatasetsDraw(chartInstance) {
                const runtimeState = getRuntimeState();
                const markerElement = runtimeState?.realtimeMarkerElement;
                if (!(markerElement instanceof HTMLElement)) return;
                const markerTarget = runtime.resolveInvestmentEquityRealtimeMarkerTarget(runtimeState);
                if (!markerTarget || !Number.isInteger(markerTarget.index) || markerTarget.index < 0) {
                    markerElement.hidden = true;
                    return;
                }
                if (!runtime.shouldRunInvestmentRealtimeQuotes()) {
                    markerElement.hidden = true;
                    return;
                }
                const realtimeIndex = markerTarget.index;
                if (!runtime.shouldShowInvestmentRealtimePulse(markerTarget.session)) {
                    markerElement.hidden = true;
                    return;
                }
                if (!runtime.isRealtimeQuotePulseProviderEligible({
                    market: 'US',
                    session: markerTarget.session,
                    source: markerTarget.source,
                })) {
                    markerElement.hidden = true;
                    return;
                }
                const point = chartInstance.getDatasetMeta(0)?.data?.[realtimeIndex];
                const { chartArea } = chartInstance;
                if (!point || point.skip || !chartArea) {
                    markerElement.hidden = true;
                    return;
                }
                const {x, y} = point;
                if (!Number.isFinite(x) || !Number.isFinite(y)) {
                    markerElement.hidden = true;
                    return;
                }
                if (x < chartArea.left || x > chartArea.right || y < chartArea.top || y > chartArea.bottom) {
                    markerElement.hidden = true;
                    return;
                }
                markerElement.style.left = `${x}px`;
                markerElement.style.top = `${y}px`;
                markerElement.hidden = false;
            },
        };

        const xAxisLabelPlugin = createInvestmentDateAxisLabelPlugin({
            id: 'investmentXAxisLabelPlugin',
            axis: runtime.chartAxis,
            getDates: () => getRuntimeState().rawDates || [],
            getDateLines: (rawDate) => {
                const parsed = parseRawDate(rawDate);
                return parsed ? formatChartDateLines(parsed) : null;
            },
            getColor: () => resolvedTheme.muted,
            getKey: (rawDate) => runtime.normalizeLedgerDate(rawDate),
        });

        const equityYScale = buildPixelPaddedInvestmentEquityYScale(
            canvas,
            chartState.axisEquity.length ? chartState.axisEquity : chartState.equity,
            EQUITY_CHART_Y_PADDING_PX,
        );
        const formatTooltipDate = (dateParts) => runtime.formatInvestmentFullDateParts(dateParts, {
            includeTime: Number.isFinite(dateParts?.hours) && Number.isFinite(dateParts?.minutes),
        });

        const updateTooltipPnlRows = (tooltipEl, pnlMetrics) => {
            const metricEntries = [
                ['realizedPnl', pnlMetrics?.realizedPnl],
                ['unrealizedPnl', pnlMetrics?.unrealizedPnl],
                ['cumulativePnl', pnlMetrics?.cumulativePnl],
            ];
            metricEntries.forEach(([key, value]) => {
                const row = tooltipEl.querySelector(`[data-investment-tooltip-pnl="${key}"]`);
                const dot = row?.querySelector('.chart-tooltip-dot');
                const valueElement = row?.querySelector('.chart-tooltip-value');
                if (!(valueElement instanceof HTMLElement)) return;
                const numericValue = runtime.getOptionalInvestmentNumber(value);
                valueElement.textContent = numericValue === null
                    ? 'Unavailable'
                    : runtime.formatHoldingsMoney(numericValue);
                valueElement.classList.remove(
                    'investment-holdings-value-positive',
                    'investment-holdings-value-negative',
                );
                const valueClass = numericValue === null ? '' : runtime.getSignedMetricClass(numericValue);
                if (valueClass) valueElement.classList.add(valueClass);
                if (dot instanceof HTMLElement) {
                    dot.style.background = numericValue === null
                        ? resolvedTheme.muted
                        : (numericValue >= 0
                            ? resolvedTheme.accentPositive
                            : resolvedTheme.accentSecondary);
                }
            });
        };

        const scheduleTooltipPnlResolution = (tooltipEl, pointRecord) => {
            cancelInvestmentChartPnlResolution();
            const resolveSerial = runtime.state.investmentChartPnlResolveSerial;
            tooltipEl.dataset.investmentPnlState = 'pending';
            runtime.state.investmentChartPnlResolveTimer = window.setTimeout(() => {
                runtime.state.investmentChartPnlResolveTimer = 0;
                if (
                    resolveSerial !== runtime.state.investmentChartPnlResolveSerial
                    || runtime.state.activeChartTooltipPointRecord !== pointRecord
                    || !tooltipEl.classList.contains('is-visible')
                ) {
                    return;
                }
                const pnlMetrics = buildInvestmentHistoricalChartPnlMetrics(pointRecord);
                if (
                    resolveSerial !== runtime.state.investmentChartPnlResolveSerial
                    || runtime.state.activeChartTooltipPointRecord !== pointRecord
                    || !tooltipEl.classList.contains('is-visible')
                ) {
                    return;
                }
                updateTooltipPnlRows(tooltipEl, pnlMetrics);
                tooltipEl.dataset.investmentPnlState = 'ready';
                tooltipWidth = 0;
                tooltipHeight = 0;
                tooltipAnchorKey = '';
                window.requestAnimationFrame(() => {
                    if (runtime.state.activeChartTooltipPointRecord !== pointRecord) return;
                    runtime.state.investmentEquityChartInstance?.draw();
                });
            }, 48);
        };

        const externalTooltipHandler = ({ chart, tooltip }) => {
            if (!tooltipElement?.isConnected) {
                tooltipElement = getOrCreateInvestmentChartTooltip('data-investment-chart-tooltip');
            }
            const tooltipEl = tooltipElement;
            const runtimeState = getRuntimeState();
            const rawDates = Array.isArray(runtimeState.rawDates) ? runtimeState.rawDates : [];
            const visibleChartPoints = Array.isArray(runtimeState.visibleChartPoints) ? runtimeState.visibleChartPoints : [];
            const visiblePointSourceIndexes = Array.isArray(runtimeState.visiblePointSourceIndexes) ? runtimeState.visiblePointSourceIndexes : [];
            const sortedChartPoints = Array.isArray(runtimeState.sortedChartPoints) ? runtimeState.sortedChartPoints : [];
            if (tooltip.opacity === 0) {
                const hadActiveTooltip = activeTooltipDataIndex >= 0 || tooltipEl.classList.contains('is-visible');
                if (!hadActiveTooltip) return;
                tooltipEl.classList.remove("is-visible");
                activeChartHoverDate = "";
                activeTooltipDataIndex = -1;
                activeTooltipPointRecord = null;
                activeTooltipPnlMetricsRevision = -1;
                cancelInvestmentChartPnlResolution();
                tooltipEl.dataset.investmentPnlState = 'idle';
                runtime.state.activeChartTooltipPointIndex = -1;
                runtime.state.activeChartTooltipPointRecord = null;
                runtime.clearInvestmentHistoryHighlights();
                runtime.clearInvestmentStockDetailHighlights();
                runtime.scheduleInvestmentDummyDonutSync();
                runtime.scheduleInvestmentStockDetailsDonutSync();
                tooltipWidth = 0;
                tooltipHeight = 0;
                tooltipCanvasRect = null;
                tooltipDonutRect = null;
                tooltipLayoutViewportKey = "";
                tooltipAnchorKey = "";
                return;
            }

            const pointIndex = tooltip.dataPoints?.[0]?.dataIndex ?? -1;
            const pointRecord = visibleChartPoints[pointIndex];
            const cursor = chart.$holdingsCursor;
            const pointChanged = pointIndex !== activeTooltipDataIndex || pointRecord !== activeTooltipPointRecord
                || Boolean(cursor?.asOf) !== activeTooltipAsOf;
            activeTooltipAsOf = Boolean(cursor?.asOf);
            const realtimeMarkerTarget = runtime.resolveInvestmentEquityRealtimeMarkerTarget(runtimeState);
            const useCurrentHoldingsPnl = realtimeMarkerTarget?.index === pointIndex;
            const pnlMetricsChanged = (
                useCurrentHoldingsPnl
                && activeTooltipPnlMetricsRevision !== runtime.state.investmentCurrentChartPnlMetricsRevision
            );
            const tooltipContentChanged = pointChanged || pnlMetricsChanged;
            activeTooltipDataIndex = pointIndex;
            activeTooltipPointRecord = pointRecord || null;
            activeTooltipPnlMetricsRevision = useCurrentHoldingsPnl
                ? runtime.state.investmentCurrentChartPnlMetricsRevision
                : -1;
            const tooltipDateSource = String(pointRecord?.realtime_timestamp || rawDates[pointIndex] || '');
            const parsedDate = parseRawDate(tooltipDateSource);
            const sourcePointIndex = Number.isFinite(pointIndex) && pointIndex >= 0
                ? Number(visiblePointSourceIndexes[pointIndex])
                : -1;
            runtime.state.activeChartTooltipPointIndex = Number.isFinite(sourcePointIndex) && sourcePointIndex >= 0 ? sourcePointIndex : -1;
            runtime.state.activeChartTooltipPointRecord = pointRecord && typeof pointRecord === 'object' ? pointRecord : null;
            if (tooltipContentChanged) {
                runtime.scheduleInvestmentDummyDonutSync();
                runtime.scheduleInvestmentStockDetailsDonutSync();
                const dateEl = tooltipEl.querySelector(".chart-tooltip-date");
                const listEl = tooltipEl.querySelector(".chart-tooltip-list");
                if (dateEl instanceof HTMLElement) {
                    dateEl.textContent = (cursor?.asOf ? 'As of ' : '')
                        + (parsedDate ? formatTooltipDate(parsedDate) : tooltip.title?.[0] || "");
                }
                const hoveredLedgerDate = String(pointRecord?.anchor_ledger_date || "").slice(0, 10);

                if (!cursor?.mirrored && hoveredLedgerDate && hoveredLedgerDate !== activeChartHoverDate) {
                    const ledgerNos = Array.isArray(pointRecord?.anchor_ledger_nos)
                        ? pointRecord.anchor_ledger_nos
                        : runtime.getHistoryRowsForLedgerDate(hoveredLedgerDate).map((row) => Number(row.dataset.investmentHistoryRow || 0));
                    runtime.activateInvestmentHistoryRows(ledgerNos, { behavior: "auto", scroll: false });
                    runtime.syncInvestmentStockDetailPreviewRows(ledgerNos, { behavior: 'auto', scroll: false });
                    activeChartHoverDate = hoveredLedgerDate;
                } else if (!cursor?.mirrored && !hoveredLedgerDate && activeChartHoverDate) {
                    activeChartHoverDate = "";
                    runtime.clearInvestmentHistoryHighlights();
                    runtime.clearInvestmentStockDetailHighlights();
                }

                const tooltipRows = [];
                if (pointRecord) {
                    const pointEquity = runtime.getOptionalInvestmentNumber(
                        pointRecord?.aggregate_total_equity ?? pointRecord?.total_equity,
                    );
                    const pointMarketValue = runtime.getOptionalInvestmentNumber(
                        pointRecord?.aggregate_market_value ?? pointRecord?.market_value,
                    );
                    const pointRunningCash = Number(pointRecord?.aggregate_display_cash ?? pointRecord?.aggregate_running_cash ?? pointRecord?.running_cash) || 0;
                    const cashInAmount = Number(pointRecord?.cash_in_amount);
                    const cashOutAmount = Number(pointRecord?.cash_out_amount);
                    const missingPriceTickers = Array.from(new Set(
                        Array.isArray(pointRecord?.missing_price_tickers)
                            ? pointRecord.missing_price_tickers
                                .map((ticker) => String(ticker || '').trim().toUpperCase())
                                .filter(Boolean)
                            : [],
                    )).sort();
                    tooltipRows.push({
                        label: "Equity",
                        formattedValue: formatMoney(pointEquity),
                        color: equitySeriesColor,
                    });
                    tooltipRows.push({
                        label: "Market value",
                        formattedValue: formatMoney(pointMarketValue),
                        color: resolvedTheme.accentSecondary,
                    });
                    tooltipRows.push({
                        label: "Cash",
                        formattedValue: formatMoney(pointRunningCash),
                        color: resolvedTheme.accentPositive,
                    });
                    if (!Number.isFinite(pointEquity) && missingPriceTickers.length) {
                        tooltipRows.push({
                            label: "Close unavailable",
                            formattedValue: missingPriceTickers.join(', '),
                            color: resolvedTheme.muted,
                        });
                    }
                    if (Number.isFinite(cashInAmount) && cashInAmount > 1e-9) {
                        tooltipRows.push({
                            label: "Cash in",
                            formattedValue: runtime.formatSignedHoldingsMoney(cashInAmount),
                            color: resolvedTheme.accentPositive,
                            valueClass: 'investment-holdings-value-positive',
                        });
                    }
                    if (Number.isFinite(cashOutAmount) && cashOutAmount > 1e-9) {
                        tooltipRows.push({
                            label: "Cash out",
                            formattedValue: runtime.formatSignedHoldingsMoney(-cashOutAmount),
                            color: resolvedTheme.accentSecondary,
                            valueClass: 'investment-holdings-value-negative',
                        });
                    }
                    const cachedHistoricalPnl = useCurrentHoldingsPnl
                        ? null
                        : buildInvestmentHistoricalChartPnlMetrics(pointRecord, {indexedOnly: true});
                    const pnlMetrics = useCurrentHoldingsPnl
                        ? resolveInvestmentChartPnlMetrics(pointRecord, {useCurrentHoldings: true})
                        : (cachedHistoricalPnl || buildInvestmentChartPnlMetrics(null, null));
                    if (useCurrentHoldingsPnl || cachedHistoricalPnl) {
                        cancelInvestmentChartPnlResolution();
                        tooltipEl.dataset.investmentPnlState = 'ready';
                    } else {
                        scheduleTooltipPnlResolution(tooltipEl, pointRecord);
                    }
                    [
                        ['Realized P&L', 'realizedPnl', pnlMetrics.realizedPnl],
                        ['Unrealized P&L', 'unrealizedPnl', pnlMetrics.unrealizedPnl],
                        ['Cumulative P&L', 'cumulativePnl', pnlMetrics.cumulativePnl],
                    ].forEach(([label, pnlKey, value]) => {
                        const numericValue = runtime.getOptionalInvestmentNumber(value);
                        tooltipRows.push({
                            label,
                            pnlKey,
                            formattedValue: numericValue === null
                                ? (useCurrentHoldingsPnl || cachedHistoricalPnl ? 'Unavailable' : '--')
                                : runtime.formatHoldingsMoney(numericValue),
                            color: numericValue === null
                                ? resolvedTheme.muted
                                : (numericValue >= 0 ? resolvedTheme.accentPositive : resolvedTheme.accentSecondary),
                            valueClass: numericValue === null ? '' : runtime.getSignedMetricClass(numericValue),
                        });
                    });
                } else {
                    tooltipRows.push({
                        label: "Equity",
                        formattedValue: formatMoney(tooltip.dataPoints?.[0]?.parsed?.y ?? null),
                        color: equitySeriesColor,
                    });
                }

                renderInvestmentChartTooltipRows(listEl, tooltipRows);
            }

            const viewportWidth = window.innerWidth || 0;
            const viewportHeight = window.innerHeight || 0;
            const viewportKey = `${viewportWidth}:${viewportHeight}`;
            const anchorKey = `${pointIndex}:${Number(cursor?.x ?? tooltip.caretX).toFixed(2)}:${Number(tooltip.caretY).toFixed(2)}`;
            const layoutChanged = viewportKey !== tooltipLayoutViewportKey;
            const anchorChanged = anchorKey !== tooltipAnchorKey;
            if (!tooltipContentChanged && !layoutChanged && !anchorChanged) return;
            if (layoutChanged || !tooltipCanvasRect) {
                tooltipCanvasRect = chart.canvas.getBoundingClientRect();
                tooltipDonutRect = runtime.investmentDummyChart instanceof HTMLElement
                    ? runtime.investmentDummyChart.getBoundingClientRect()
                    : null;
            }
            if (tooltipContentChanged || layoutChanged || !tooltipWidth || !tooltipHeight) {
                const tooltipRect = tooltipEl.getBoundingClientRect();
                tooltipWidth = tooltipRect.width;
                tooltipHeight = tooltipRect.height;
            }
            const {left, top} = holdingsTooltipPosition(
                {canvasRect: tooltipCanvasRect, sideRect: tooltipDonutRect, viewportWidth, viewportHeight},
                {width: tooltipWidth, height: tooltipHeight}, cursor?.x ?? tooltip.caretX, tooltip.caretY,
            );
            tooltipEl.style.transform = `translate3d(${left}px, ${top}px, 0)`;
            tooltipEl.classList.add("is-visible");
            tooltipLayoutViewportKey = viewportKey;
            tooltipAnchorKey = anchorKey;
        };

        const setInvestmentHoverStyleIfChanged = (element, propertyName, value) => {
            if (!(element instanceof HTMLElement)) return;
            if (element.style.getPropertyValue(propertyName) === value) return;
            element.style.setProperty(propertyName, value);
        };

        const hideInvestmentHoverOverlay = () => {
            hoverLine?.classList.remove("is-visible");
            if (hoverDateLabel instanceof HTMLElement) {
                hoverDateLabel.hidden = true;
                hoverDateLabel.classList.remove("is-visible");
            }
        };

        const updateInvestmentHoverDateLabel = (x, top, date) => {
            if (
                !(hoverDateLabel instanceof HTMLElement)
                || !Number.isFinite(x)
                || !Number.isFinite(top)
            ) {
                hideInvestmentHoverOverlay();
                return;
            }
            const dateParts = parseRawDate(date);
            if (!dateParts) {
                hideInvestmentHoverOverlay();
                return;
            }
            runtime.chartAxis.updateHoverDateLabel(hoverDateLabel, {
                lines: formatChartDateLines(dateParts),
                x,
                top,
                width: chartStage instanceof HTMLElement ? chartStage.clientWidth : 0,
            });
        };

        const getInvestmentHoverPointCache = (chart) => {
            const points = chart?.getDatasetMeta?.(0)?.data || [];
            const data = chart?.data?.datasets?.[0]?.data || [];
            const cacheKey = `${chart?.width || 0}:${chart?.height || 0}:${data.length}:${points.length}`;
            if (cacheKey === investmentHoverPointCacheKey) return investmentHoverPointCache;
            investmentHoverPointCacheKey = cacheKey;
            investmentHoverPointCache = points
                .map((point, index) => ({
                    index,
                    point,
                    x: Number(point?.x),
                    value: Number(data[index]),
                }))
                .filter((entry) => (
                    Number.isFinite(entry.x)
                    && Number.isFinite(entry.value)
                    && entry.point?.skip !== true
                ));
            return investmentHoverPointCache;
        };

        const resolveNearestInvestmentHoverPoint = (chart, relativeX) => {
            const points = getInvestmentHoverPointCache(chart);
            if (!points.length || !Number.isFinite(relativeX)) return null;
            if (relativeX <= points[0].x) return points[0];
            const lastPoint = points[points.length - 1];
            if (relativeX >= lastPoint.x) return lastPoint;
            let low = 0;
            let high = points.length - 1;
            while (low < high) {
                const midpoint = Math.floor((low + high) / 2);
                if (points[midpoint].x < relativeX) low = midpoint + 1;
                else high = midpoint;
            }
            const rightPoint = points[low];
            const leftPoint = points[Math.max(0, low - 1)];
            return Math.abs(leftPoint.x - relativeX) <= Math.abs(rightPoint.x - relativeX)
                ? leftPoint
                : rightPoint;
        };

        const clearInvestmentChartHover = (chart) => {
            chartLifecycle?.cancelHover();
            activeInvestmentHoverIndex = -1;
            hideInvestmentHoverOverlay();
            if (!chart || !chart.ctx) return;
            chart.setActiveElements?.([]);
            chart.tooltip?.setActiveElements?.([], {x: 0, y: 0});
            chart.draw?.();
        };



        const renderInvestmentHoverFrame = (chart, pointer) => {
            if (
                !chart
                || !chart.ctx
                || !(canvas instanceof HTMLCanvasElement)
                || !canvas.isConnected
                || !(chartStage instanceof HTMLElement)
            ) return;
            const chartArea = chart.chartArea;
            const canvasRect = canvas.getBoundingClientRect();
            const stageRect = chartStage.getBoundingClientRect();
            const scaleX = chart.width > 0 ? canvasRect.width / chart.width : 0;
            const scaleY = chart.height > 0 ? canvasRect.height / chart.height : 0;
            if (
                !chartArea
                || !(scaleX > 0)
                || !(scaleY > 0)
                || !Number.isFinite(pointer?.clientX)
            ) return;
            const cursor = chart.$holdingsCursor;
            const relativeX = cursor?.x ?? (pointer.clientX - canvasRect.left) / scaleX;
            const chartAreaEdgeTolerance = 1;
            if (
                relativeX < chartArea.left - chartAreaEdgeTolerance
                || relativeX > chartArea.right + chartAreaEdgeTolerance
            ) {
                clearInvestmentChartHover(chart);
                return;
            }
            const resolvedPoint = cursor
                ? {index: cursor.index, point: chart.getDatasetMeta(0).data[cursor.index]}
                : resolveNearestInvestmentHoverPoint(chart, relativeX);
            if (!resolvedPoint) {
                clearInvestmentChartHover(chart);
                return;
            }
            const activePointChanged = resolvedPoint.index !== activeInvestmentHoverIndex;
            activeInvestmentHoverIndex = resolvedPoint.index;
            if (activePointChanged) {
                const activeElement = [{datasetIndex: 0, index: resolvedPoint.index}];
                chart.setActiveElements?.(activeElement);
                chart.tooltip?.setActiveElements?.(activeElement, {
                    x: resolvedPoint.point.x,
                    y: resolvedPoint.point.y,
                });
                chart.draw?.();
            } else if (cursor) {
                externalTooltipHandler({chart, tooltip: chart.tooltip});
            }

            const pointX = (cursor?.x ?? resolvedPoint.point.x) * scaleX;
            const lineX = canvasRect.left - stageRect.left + pointX;
            const plotTop = canvasRect.top - stageRect.top + (chartArea.top * scaleY);
            const plotHeight = Math.max(0, (chartArea.bottom - chartArea.top) * scaleY);
            setInvestmentHoverStyleIfChanged(hoverLine, "top", `${plotTop}px`);
            setInvestmentHoverStyleIfChanged(hoverLine, "height", `${plotHeight}px`);
            setInvestmentHoverStyleIfChanged(hoverLine, "--trade-chart-hover-line-x", `${lineX}px`);
            hoverLine?.classList.add("is-visible");
            updateInvestmentHoverDateLabel(
                lineX,
                canvasRect.top - stageRect.top + (chartArea.bottom * scaleY),
                cursor?.date ?? getRuntimeState().rawDates?.[resolvedPoint.index],
            );
        };



        const holdingsMarkerRadius = 5;
        const holdingsMarkerStrokeWidth = 2.8;
        const holdingsMarkerSafePadding = Math.ceil(holdingsMarkerRadius + holdingsMarkerStrokeWidth + 2);
        const realtimeMarkerSafePadding = 32;

        runtime.state.investmentEquityChartRuntimeState = {
            ...chartState,
            frozenYScale: equityYScale,
            realtimeMarkerElement: realtimeMarkerElement instanceof HTMLElement ? realtimeMarkerElement : null,
        };

        const commonOptions = {
            responsive: true,
            maintainAspectRatio: false,
            layout: {
                padding: {
                    // The y-axis already separates the plot from the canvas edge.
                    left: 0,
                    right: Math.max(holdingsMarkerSafePadding, realtimeMarkerSafePadding),
                    top: Math.max(44, realtimeMarkerSafePadding),
                    bottom: 24,
                },
            },
            events: [],
            interaction: { mode: "index", intersect: false },
            plugins: {
                legend: { display: false },
                tooltip: { enabled: false, external: externalTooltipHandler },
                investmentXAxisLabels: {
                    fontSize: 12,
                    fontWeight: '400',
                    fontFamily: getComputedStyle(document.body).fontFamily,
                    lineHeight: 10,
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
                    bounds: "ticks",
                    grid: { display: false, drawTicks: false },
                    border: { display: false },
                    afterFit: (scale) => {
                        scale.width = getOverviewYAxisWidth(scale);
                    },
                    ticks: {
                        color: resolvedTheme.muted,
                        display: true,
                        padding: overviewYAxisTickPadding,
                        callback(value, index, ticks) {
                            if (index === 0 || index === ticks.length - 1) return '';
                            if (runtime.state.investmentShareMaskEnabled) return '***';
                            return typeof this.getLabelForValue === 'function' ? this.getLabelForValue(value) : String(value);
                        },
                    },
                },
            },
        };

        runtime.state.investmentEquityChartInstance = new Chart(canvas, {
            type: "line",
            data: {
                labels: [...chartState.labels],
                rawLabels: [...chartState.rawDates],
                datasets: [
                    {
                        label: "Equity",
                        data: [...chartState.equity],
                        borderColor: equitySeriesColor,
                        borderWidth: seriesLineWidth,
                        pointRadius: 0,
                        tension: 0,
                        showLine: true,
                        spanGaps: false,
                        borderJoinStyle: "round",
                        borderCapStyle: "round",
                        segment: {
                            borderColor: (context) => runtime.getInvestmentEquitySegmentBorderColor(context, equitySeriesColor),
                        },
                    },
                ],
            },
            options: {
                ...commonOptions,
                animation: false,
                scales: {
                    ...commonOptions.scales,
                    x: { ...commonOptions.scales.x, display: false },
                    y: { ...commonOptions.scales.y, ...equityYScale },
                },
            },
            plugins: [hoverGuidePlugin, holdingsHoverMarkerPlugin, realtimeEndMarkerPlugin, xAxisLabelPlugin, investmentHoldingsChartAlignmentPlugin, investmentChartLifecyclePlugin],
        });
        const chart = runtime.state.investmentEquityChartInstance;
        chartLifecycle = attachInvestmentChartLifecycle(chart, {
            ...holdingsPointerHandlers(chart,
                (pointer) => renderInvestmentHoverFrame(chart, pointer),
                () => clearInvestmentChartHover(chart),
            ),
            onResize: () => {
                syncInvestmentEquityChartViewport();
                requestInvestmentHoldingsPlotAlignment();
            },
            resizeTargets: [container, canvas, runtime.investmentChartPanel],
            settleMs: Math.max(260, runtime.INVESTMENT_SURFACE_LAYOUT_SETTLE_MS + 40),
            scrollTarget: holdingsPanel,
            shouldClearOnScroll: (event) => (
                (activeInvestmentHoverIndex >= 0 || chartLifecycle?.hasPendingHover())
                && event.target?.matches?.('.investment-holdings-table-scroll')
            ),
        });
        scheduleInvestmentOverviewIntradayLinePoints(chartPoints);
        if (runtime.state.activeHoldingsHoverLedgerNo > 0) {
            runtime.state.investmentEquityChartInstance.update('none');
        }
        const readyScheduler = window.WorthwardMotion?.scheduler;
        if (readyScheduler?.frame) {
            let readyFrameCount = 0;
            readyScheduler.frame('investment-equity-chart-ready', () => {
                readyFrameCount += 1;
                if (readyFrameCount < 2) return true;
                if (canvas.dataset.investmentChartReady !== '1') runtime.setInvestmentChartReady(true, canvas);
                return false;
            });
        } else {
            window.requestAnimationFrame(() => {
                window.requestAnimationFrame(() => {
                    if (canvas.dataset.investmentChartReady === '1') return;
                    runtime.setInvestmentChartReady(true, canvas);
                });
            });
        }
        runtime.bindInvestmentEquityRangeControls(chartState.sortedChartPoints);
    }

function formatEventType(type) {
        if (!type) return '';
        return type.split('_').map(word => {
            // Special case capitalization for IBKR transaction types
            const lower = word.toLowerCase();
            if (lower === 'fx') return 'FX';
            if (lower === 'kol') return 'KOL';
            if (lower === 'pnl') return 'P&L';
            return word.charAt(0).toUpperCase() + word.slice(1);
        }).join(' ');
    }

    return {
        updateDashboardWithEquity,
        refreshInvestmentRewardViews,
        roundInvestmentChartCurrencyValue,
        buildInvestmentChartPnlMetrics,
        setInvestmentCurrentChartPnlMetrics,
        refreshInvestmentChartPnlState,
        buildInvestmentChartRealizedPnlTimeline,
        getInvestmentChartTimelineRealizedPnl,
        getInvestmentChartPnlPointTransactions,
        getInvestmentChartPnlPointPrices,
        buildInvestmentHistoricalChartPnlMetrics,
        resolveInvestmentChartPnlMetrics,
        cancelInvestmentChartPnlResolution,
        buildInvestmentEquityChartRenderState,
        syncInvestmentEquityChartCaches,
        syncInvestmentEquityChartRealtime,
        applyInvestmentEquityRangeChange,
        updateInvestmentEquityChartDisplay,
        applyInvestmentOverviewIntradayLinePoints,
        scheduleInvestmentOverviewIntradayLinePoints,
        buildPixelPaddedInvestmentEquityYScale,
        syncInvestmentEquityChartViewport,
        renderEquityChartWithEquity,
        formatEventType,
    };
}
