/**
 * Equity-chart historical and current P&L cache runtime.
 *
 * Code version: v1.1.3
 * - Changed: Load the updated quote eligibility helper.
 * - Added: Resolve daily P&L on demand from scoped position histories.
 * - Fixed: Sum unrounded account values before rounding the chart total.
 * - Changed: Load the shared account FX and valuation utilities.
 * - Added: Multi-layer historical chart P&L cache with value-keyed lookup,
 *   transaction-slice replay reuse, and frame-budgeted visible-point warming.
 */

import {
    isInvestmentRealizedPnlUnavailable,
    isInvestmentUnrealizedPnlUnavailable,
} from '../data-utils.js?v=investment-data-utils-v1.130.1';

import {
    createInvestmentEquityChartRealizedTimeline,
    getInvestmentChartAccountKey,
} from './equity-chart-realized-timeline.js?v=investment-equity-chart-realized-timeline-v1.1.0';

const CHART_PNL_WARMUP_BUDGET_MS = 4;

export function createInvestmentEquityChartPnlRuntime(runtime) {
    const {
        getInvestmentChartRealizedBalance,
        getInvestmentChartTimelineRealizedPnl,
    } = createInvestmentEquityChartRealizedTimeline(runtime);
    let cacheState = null;
    let warmupFrameId = 0;
    let warmupIdleId = 0;
    let warmupTimeoutId = 0;

    function canUseFastValuationCache() {
        return (
            typeof runtime.convertAmountToBaseCurrency === 'function'
            && typeof runtime.buildInvestmentFxRateTimeline === 'function'
            && typeof runtime.sortInvestmentTaxLotTransactions === 'function'
            && typeof runtime.buildTickerPriceIndex === 'function'
            && typeof runtime.getIndexedClosePriceOnOrBefore === 'function'
        );
    }

    function hasUndatedRealizedTimelineEvents(timeline) {
        return Array.isArray(timeline) && timeline.some((event) => !event?.date);
    }

    function getLatestChartPointDate() {
        return runtime.normalizeLedgerDate(
            runtime.state.investmentChartPointsCache?.at?.(-1)?.date,
        );
    }

    function buildTransactionSliceIndex(rawTransactions) {
        const aggregateTransactions = runtime.getInvestmentAggregateOnlyTransactions(rawTransactions);
        const safeTransactions = Array.isArray(aggregateTransactions) ? aggregateTransactions : [];
        const datedEntries = [];
        const entriesByDate = new Map();
        safeTransactions.forEach((txn) => {
            const date = runtime.normalizeLedgerDate(txn?.date);
            if (!date) return;
            let sameDayBucket = entriesByDate.get(date);
            if (!sameDayBucket) {
                sameDayBucket = [];
                entriesByDate.set(date, sameDayBucket);
            }
            const sameDayIndex = sameDayBucket.length;
            const entry = {
                txn,
                date,
                sameDayIndex,
                effectiveMinuteKey: undefined,
            };
            sameDayBucket.push(entry);
            datedEntries.push(entry);
        });
        const sortedDates = Array.from(entriesByDate.keys()).sort();
        return {
            datedEntries,
            entriesByDate,
            sortedDates,
            transactionsBySliceKey: new Map([['empty', []]]),
        };
    }

    function findLastDateIndexOnOrBefore(sortedDates, targetDate, {strictBefore = false} = {}) {
        if (!sortedDates.length || !targetDate) return -1;
        let low = 0;
        let high = sortedDates.length - 1;
        let result = -1;
        while (low <= high) {
            const mid = Math.floor((low + high) / 2);
            const candidate = sortedDates[mid];
            const matches = strictBefore ? candidate < targetDate : candidate <= targetDate;
            if (matches) {
                result = mid;
                low = mid + 1;
            } else {
                high = mid - 1;
            }
        }
        return result;
    }

    function ensureChartPnlCacheState() {
        if (!(runtime.state.investmentChartPnlMetricsByPoint instanceof WeakMap)) {
            runtime.state.investmentChartPnlMetricsByPoint = new WeakMap();
        }
        const rawTransactions = runtime.state.investmentRawTransactionsCache;
        const closePrices = runtime.state.investmentTickerClosePricesCache;
        const realizedTimeline = runtime.state.investmentChartRealizedPnlTimeline;
        const latestChartDate = getLatestChartPointDate();
        const hasUndatedEvents = hasUndatedRealizedTimelineEvents(realizedTimeline);
        const investmentData = globalThis.window?.WORTHWARD_INVESTMENT_DATA;
        const brokerSummaries = investmentData?.broker_summaries;
        const creditCardRewards = investmentData?.credit_card_rewards;
        const securityTransferReconciliation = investmentData?.security_transfer_reconciliation;
        const baseCurrency = typeof runtime.getInvestmentBaseCurrency === 'function'
            ? runtime.getInvestmentBaseCurrency()
            : 'USD';
        const costBasisMethod = typeof runtime.getInvestmentCostBasisMethod === 'function'
            ? runtime.getInvestmentCostBasisMethod()
            : '';
        const buildTickerSummariesRef = runtime.buildTickerSummaries;
        const getHistoricalRealizedRef = runtime.getInvestmentHistoricalRealizedPnl;
        const fastValuationEnabled = canUseFastValuationCache();

        if (
            cacheState
            && cacheState.pointCacheRef === runtime.state.investmentChartPnlMetricsByPoint
            && cacheState.rawTransactions === rawTransactions
            && cacheState.closePrices === closePrices
            && cacheState.realizedTimeline === realizedTimeline
            && (!hasUndatedEvents || cacheState.latestChartDate === latestChartDate)
            && cacheState.investmentData === investmentData
            && cacheState.brokerSummaries === brokerSummaries
            && cacheState.creditCardRewards === creditCardRewards
            && cacheState.securityTransferReconciliation === securityTransferReconciliation
            && cacheState.baseCurrency === baseCurrency
            && cacheState.costBasisMethod === costBasisMethod
            && cacheState.buildTickerSummariesRef === buildTickerSummariesRef
            && cacheState.getHistoricalRealizedRef === getHistoricalRealizedRef
            && cacheState.fastValuationEnabled === fastValuationEnabled
        ) {
            cacheState.latestChartDate = latestChartDate;
            return cacheState;
        }

        const latestDateInvalidatedUndated = Boolean(
            cacheState
            && cacheState.pointCacheRef === runtime.state.investmentChartPnlMetricsByPoint
            && hasUndatedEvents
            && cacheState.latestChartDate !== latestChartDate
        );
        if (latestDateInvalidatedUndated) {
            runtime.state.investmentChartPnlMetricsByPoint = new WeakMap();
        }

        const reuseTransactionIndex = cacheState
            && cacheState.rawTransactions === rawTransactions
            ? cacheState.transactionIndex
            : buildTransactionSliceIndex(rawTransactions);
        const reuseClosePricesByDate = cacheState
            && cacheState.closePrices === closePrices
            ? cacheState.closePricesByDate
            : new Map();
        if (!cacheState || cacheState.closePrices !== closePrices) {
            runtime.state.investmentChartPnlTickerPriceIndex = null;
        }

        cacheState = {
            pointCacheRef: runtime.state.investmentChartPnlMetricsByPoint,
            rawTransactions,
            closePrices,
            realizedTimeline,
            latestChartDate,
            investmentData,
            brokerSummaries,
            creditCardRewards,
            securityTransferReconciliation,
            baseCurrency,
            costBasisMethod,
            buildTickerSummariesRef,
            getHistoricalRealizedRef,
            fastValuationEnabled,
            transactionIndex: reuseTransactionIndex,
            closePricesByDate: reuseClosePricesByDate,
            sliceReplayByKey: new Map(),
            historicalExtraRealizedByKey: new Map(),
            metricsByKey: new Map(),
        };
        return cacheState;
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
            return {realizedPnl, unrealizedPnl, cumulativePnl: null};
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

    function buildInvestmentChartRealizedPnlTimeline(tickerSummaries) {
        // Historical hover must agree with Holdings: every ticker contributes
        // exactly its Holdings realized P&L, split across the dates on which it
        // was realized. Per-sale reconstruction dates are used as-is. Legacy
        // dated baselines use the last disposal through the performance as-of
        // date. A closed scope can establish its cumulative balance without
        // establishing how its individual sales split that balance.
        if (!Array.isArray(tickerSummaries)) return null;
        const disposalDates = new Map();
        const addDisposalDate = (key, date) => {
            if (!disposalDates.has(key)) disposalDates.set(key, []);
            disposalDates.get(key).push(date);
        };
        runtime.getInvestmentAggregateOnlyTransactions(runtime.state.investmentRawTransactionsCache)
            .forEach((txn) => {
                if (!['sell', 'transfer_out'].includes(runtime.getNormalizedTransactionType(txn))) return;
                const ticker = runtime.getInvestmentCanonicalTicker(txn?.ticker);
                const date = runtime.normalizeLedgerDate(txn?.date);
                if (!ticker || !date) return;
                const broker = runtime.normalizeInvestmentBroker(runtime.getTransactionBrokerCode(txn));
                addDisposalDate(ticker, date);
                addDisposalDate(`${broker}|${ticker}`, date);
            });
        const getLastDisposalDate = (key, onOrBefore = '') => (
            (disposalDates.get(key) || [])
                .filter((date) => !onOrBefore || date <= onOrBefore)
                .sort()
                .at(-1) || ''
        );
        const events = [];
        for (const summary of tickerSummaries) {
            if (isInvestmentRealizedPnlUnavailable(summary)) return null;
            const ticker = runtime.getInvestmentCanonicalTicker(summary?.ticker);
            const tickerRealizedPnl = runtime.getOptionalInvestmentNumber(
                runtime.getInvestmentCanonicalSummaryRealizedPnl(summary),
            );
            if (!ticker || tickerRealizedPnl === null) return null;
            let attributedPnl = 0;
            for (const account of Array.isArray(summary?.realizedPnlAccounts) ? summary.realizedPnlAccounts : []) {
                const localPnl = runtime.getOptionalInvestmentNumber(account?.realizedPnlLocal);
                const basePnl = runtime.getOptionalInvestmentNumber(account?.realizedPnl);
                if (localPnl === null || basePnl === null) return null;
                const localToBase = account.realizedPnlBaseRate === undefined
                    ? (Math.abs(localPnl) > 1e-9 ? basePnl / localPnl : 1)
                    : account.realizedPnlBaseRate;
                const reconciliation = account?.reconciliation || {};
                const ledgerByDate = reconciliation.ledgerRealizedPnlByDateLocal;
                const byDateLocal = {...(ledgerByDate ?? account.realizedPnlByDateLocal)};
                if (localToBase === null) {
                    // A zero net foreign balance needs no FX rate. Intermediate
                    // nonzero balances still need a rate before they can be shown.
                    const dates = Object.keys(byDateLocal).filter((date) => byDateLocal[date] !== 0).sort();
                    if (dates.length) {
                        events.push({
                            date: reconciliation.timelineCoverage === 'complete' ? dates.at(-1) : '',
                            uncertainFrom: dates[0],
                            amount: basePnl,
                        });
                        attributedPnl += basePnl;
                        continue;
                    }
                }
                const baselineLocal = Number(reconciliation.baselineRealizedPnlLocal) || 0;
                const performanceAsOf = runtime.normalizeLedgerDate(reconciliation.asOf?.performanceSnapshot);
                let eventTotal = 0;
                const addAccountEvent = (event) => {
                    events.push(event);
                    eventTotal += event.amount;
                };
                if (
                    performanceAsOf
                    && !reconciliation.baselineDate
                    && account?.source === 'broker_performance_snapshot'
                    && Math.abs(baselineLocal) > 1e-9
                ) {
                    if (Number.isFinite(Number(byDateLocal[performanceAsOf]))) {
                        byDateLocal[performanceAsOf] = Number(byDateLocal[performanceAsOf]) - baselineLocal;
                    }
                    const broker = runtime.normalizeInvestmentBroker(account?.broker);
                    addAccountEvent({
                        date: getLastDisposalDate(`${broker}|${ticker}`, performanceAsOf) || performanceAsOf,
                        amount: baselineLocal * localToBase,
                    });
                }
                Object.entries(byDateLocal).forEach(([date, value]) => {
                    const normalizedDate = runtime.normalizeLedgerDate(date);
                    const amountLocal = Number(value);
                    const amount = amountLocal * localToBase;
                    if (!normalizedDate || !Number.isFinite(amount)) return;
                    const baselineOnDate = performanceAsOf && reconciliation.baselineDate === normalizedDate
                        ? baselineLocal : 0;
                    const transactions = account.realizedPnlTransactionsByDate?.[normalizedDate];
                    const verifiedTransactions = Array.isArray(transactions) && transactions.length
                        && Number.isFinite(localToBase)
                        && Math.abs(transactions.reduce((sum, entry) => sum + entry.amountLocal, 0)
                            - (amountLocal - baselineOnDate)) <= 1e-9
                        ? transactions : null;
                    if (verifiedTransactions || Math.abs(amount) > 1e-9) {
                        addAccountEvent({
                            date: normalizedDate,
                            amount,
                            ...(verifiedTransactions ? {
                                accountKey: getInvestmentChartAccountKey(ticker, account),
                                transactions: verifiedTransactions,
                                exchangeRate: localToBase,
                            } : {}),
                        });
                    }
                });
                const residual = basePnl - eventTotal;
                const window = reconciliation.closedPositionRealizedWindow;
                // Offsetting sales can leave a zero terminal residual and
                // still have a nonzero intermediate balance.
                const unresolvedTrades = window
                    ? window.firstDisposalDate !== window.lastDisposalDate
                    : reconciliation.timelineCoverage === 'latest_only' && reconciliation.firstDisposalDate;
                if (Math.abs(residual) > 1e-9 || unresolvedTrades) {
                    events.push({
                        date: window?.lastDisposalDate || '',
                        uncertainFrom: window?.firstDisposalDate || '',
                        hasLedgerReplay: Boolean(ledgerByDate),
                        amount: residual,
                    });
                }
                attributedPnl += basePnl;
            }
            const remainder = tickerRealizedPnl - attributedPnl;
            if (Math.abs(remainder) > 1e-9) {
                events.push({date: getLastDisposalDate(ticker), amount: remainder});
            }
        }
        return events.sort((left, right) => left.date.localeCompare(right.date));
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
        const investmentData = globalThis.window?.WORTHWARD_INVESTMENT_DATA;
        const creditCardRewards = investmentData?.credit_card_rewards;
        const brokerSummaries = investmentData?.broker_summaries;
        if (
            timelineKey
            && timelineKey.total === timelineRealizedPnl
            && timelineKey.rawTransactions === rawTransactions
            && timelineKey.investmentData === investmentData
            && timelineKey.brokerSummaries === brokerSummaries
            && timelineKey.creditCardRewards === creditCardRewards
        ) return;
        runtime.state.investmentChartRealizedPnlTimelineKey = {
            total: timelineRealizedPnl,
            rawTransactions,
            investmentData,
            brokerSummaries,
            creditCardRewards,
        };
        runtime.state.investmentChartRealizedPnlTimeline = buildInvestmentChartRealizedPnlTimeline(
            holdingsSummaryMetrics?.tickerSummaries,
        );
        runtime.state.investmentChartPnlMetricsByPoint = new WeakMap();
        cacheState = null;
    }

    function isLatestInvestmentChartPnlDate(pointDate) {
        const latestPointDate = getLatestChartPointDate();
        return Boolean(latestPointDate) && pointDate >= latestPointDate;
    }

    function resolvePointTransactionSlice(pointRecord) {
        const state = ensureChartPnlCacheState();
        const pointDate = runtime.normalizeLedgerDate(pointRecord?.date);
        if (!pointDate) {
            return {sliceKey: 'empty', transactions: []};
        }
        const pointMinuteKey = String(pointRecord?.date || '').trim();
        const isIntradayPoint = (
            pointRecord?.is_intraday_equity === true
            && pointMinuteKey.startsWith(`${pointDate} `)
        );
        const {datedEntries, entriesByDate, sortedDates, transactionsBySliceKey} = state.transactionIndex;
        if (!sortedDates.length) {
            return {sliceKey: 'empty', transactions: transactionsBySliceKey.get('empty')};
        }
        if (!isIntradayPoint) {
            const upperIndex = findLastDateIndexOnOrBefore(sortedDates, pointDate);
            if (upperIndex < 0) {
                return {sliceKey: 'empty', transactions: transactionsBySliceKey.get('empty')};
            }
            const boundaryDate = sortedDates[upperIndex];
            const sliceKey = `daily:${boundaryDate}`;
            let sliceTransactions = transactionsBySliceKey.get(sliceKey);
            if (!sliceTransactions) {
                sliceTransactions = datedEntries
                    .filter((entry) => entry.date <= boundaryDate)
                    .map((entry) => entry.txn);
                transactionsBySliceKey.set(sliceKey, sliceTransactions);
            }
            return {sliceKey, transactions: sliceTransactions};
        }

        const sameDayEntries = entriesByDate.get(pointDate) || [];
        const includedSameDayIndexes = [];
        for (const entry of sameDayEntries) {
            if (entry.effectiveMinuteKey === undefined) {
                entry.effectiveMinuteKey = runtime.getInvestmentOverviewSnapshotEffectiveMinuteKey(
                    entry.txn,
                    pointDate,
                ) || '';
            }
            if (entry.effectiveMinuteKey && entry.effectiveMinuteKey <= pointMinuteKey) {
                includedSameDayIndexes.push(entry.sameDayIndex);
            }
        }
        if (!includedSameDayIndexes.length) {
            const priorIndex = findLastDateIndexOnOrBefore(sortedDates, pointDate, {strictBefore: true});
            if (priorIndex < 0) {
                return {sliceKey: 'empty', transactions: transactionsBySliceKey.get('empty')};
            }
            const boundaryDate = sortedDates[priorIndex];
            const sliceKey = `daily:${boundaryDate}`;
            let sliceTransactions = transactionsBySliceKey.get(sliceKey);
            if (!sliceTransactions) {
                sliceTransactions = datedEntries
                    .filter((entry) => entry.date <= boundaryDate)
                    .map((entry) => entry.txn);
                transactionsBySliceKey.set(sliceKey, sliceTransactions);
            }
            return {sliceKey, transactions: sliceTransactions};
        }

        const maskKey = includedSameDayIndexes.join(',');
        const sliceKey = `intraday:${pointDate}:${maskKey}`;
        let sliceTransactions = transactionsBySliceKey.get(sliceKey);
        if (!sliceTransactions) {
            const includedSet = new Set(includedSameDayIndexes);
            sliceTransactions = datedEntries
                .filter((entry) => (
                    entry.date < pointDate
                    || (entry.date === pointDate && includedSet.has(entry.sameDayIndex))
                ))
                .map((entry) => entry.txn);
            transactionsBySliceKey.set(sliceKey, sliceTransactions);
        }
        return {sliceKey, transactions: sliceTransactions};
    }

    function getInvestmentChartPnlPointTransactions(pointRecord) {
        return resolvePointTransactionSlice(pointRecord).transactions;
    }

    function extractNormalizedObservedPointPrices(pointRecord) {
        const observedPointPrices = (
            pointRecord?.aggregate_holdings_quote_prices
            || pointRecord?.holdings_quote_prices
            || null
        );
        const normalized = {};
        if (!observedPointPrices || typeof observedPointPrices !== 'object') {
            return {prices: normalized, cacheKey: ''};
        }
        const pairs = [];
        Object.entries(observedPointPrices).forEach(([ticker, value]) => {
            const normalizedTicker = runtime.getInvestmentCanonicalTicker(ticker);
            const price = Number(value);
            if (!normalizedTicker || !Number.isFinite(price) || price <= 0) return;
            normalized[normalizedTicker] = price;
            pairs.push([normalizedTicker, price]);
        });
        if (!pairs.length) return {prices: normalized, cacheKey: ''};
        pairs.sort(([left], [right]) => left.localeCompare(right));
        return {
            prices: normalized,
            cacheKey: pairs.map(([ticker, price]) => `${ticker}=${price}`).join(','),
        };
    }

    function getBaseIndexedClosePricesForDate(pointDate, state) {
        const cached = state.closePricesByDate.get(pointDate);
        if (cached) return cached;
        if (!runtime.state.investmentChartPnlTickerPriceIndex) {
            runtime.state.investmentChartPnlTickerPriceIndex = runtime.buildTickerPriceIndex(
                runtime.state.investmentTickerClosePricesCache,
            );
        }
        const tickerPriceIndex = runtime.state.investmentChartPnlTickerPriceIndex || {};
        const dayCloses = {};
        Object.entries(tickerPriceIndex).forEach(([ticker, priceIndex]) => {
            const normalizedTicker = runtime.getInvestmentCanonicalTicker(ticker);
            if (!normalizedTicker || Number.isFinite(dayCloses[normalizedTicker])) return;
            const close = runtime.getIndexedClosePriceOnOrBefore(priceIndex, pointDate);
            if (Number.isFinite(close) && close > 0) {
                dayCloses[normalizedTicker] = close;
            }
        });
        state.closePricesByDate.set(pointDate, dayCloses);
        return dayCloses;
    }

    function getInvestmentChartPnlPointPrices(pointRecord) {
        const pointDate = runtime.normalizeLedgerDate(pointRecord?.date);
        if (!pointDate) return {};
        const {prices: observedPrices} = extractNormalizedObservedPointPrices(pointRecord);
        if (typeof runtime.buildTickerPriceIndex !== 'function' || typeof runtime.getIndexedClosePriceOnOrBefore !== 'function') {
            const pointPrices = {...observedPrices};
            const tickerPriceIndex = runtime.state.investmentChartPnlTickerPriceIndex || {};
            Object.entries(tickerPriceIndex).forEach(([ticker, priceIndex]) => {
                const normalizedTicker = runtime.getInvestmentCanonicalTicker(ticker);
                if (!normalizedTicker || Number.isFinite(pointPrices[normalizedTicker])) return;
                const close = runtime.getIndexedClosePriceOnOrBefore?.(priceIndex, pointDate);
                if (Number.isFinite(close) && close > 0) {
                    pointPrices[normalizedTicker] = close;
                }
            });
            return pointPrices;
        }
        const state = ensureChartPnlCacheState();
        const baseDayCloses = getBaseIndexedClosePricesForDate(pointDate, state);
        return {...baseDayCloses, ...observedPrices};
    }

    function getOrBuildSliceReplayState(sliceKey, pointTransactions, state) {
        const cached = state.sliceReplayByKey.get(sliceKey);
        if (cached) return cached;

        const baseSummaries = runtime.applyInvestmentAggregatePnlAvailability(
            runtime.buildTickerSummaries(
                pointTransactions,
                {},
                null,
                runtime.state.investmentTickerClosePricesCache,
                {
                    useAuthoritativePositionSnapshot: false,
                    useAuthoritativePerformanceSnapshot: false,
                    valuationDate: '',
                },
            ),
        );
        const orderedTransactions = runtime.sortInvestmentTaxLotTransactions(pointTransactions);
        const lastLedgerDate = runtime.normalizeLedgerDate(
            orderedTransactions[orderedTransactions.length - 1]?.date || '',
        );
        const fxTimeline = runtime.buildInvestmentFxRateTimeline(
            orderedTransactions,
            state.baseCurrency,
        );
        const completeRealizedAccounts = [];
        for (const summary of baseSummaries) {
            const ticker = runtime.getInvestmentCanonicalTicker(summary?.ticker);
            for (const account of summary?.realizedPnlAccounts || []) {
                if (account.status === 'complete') {
                    completeRealizedAccounts.push({
                        accountKey: getInvestmentChartAccountKey(ticker, account),
                        realizedPnlByDateLocal: account.realizedPnlByDateLocal || {},
                    });
                }
            }
        }
        const openPositionDescriptors = [];
        let intrinsicUnrealizedUnavailable = false;
        for (const summary of baseSummaries) {
            if (!summary?.hasOpenPosition) continue;
            const shares = Number(summary.shares);
            const averagePrice = Number(summary.averagePrice);
            if (
                summary.securityTransferPnlUnavailable === true
                || summary.costBasisUnavailable === true
                || summary.hasMixedPositionCurrencies === true
                || summary.costBasisStatus !== 'known'
                || !Number.isFinite(shares)
                || !Number.isFinite(averagePrice)
            ) {
                intrinsicUnrealizedUnavailable = true;
                continue;
            }
            openPositionDescriptors.push({
                ticker: summary.ticker,
                shares,
                averagePrice,
                quoteCurrency: summary.quoteCurrency,
                fixedLastPrice: summary.lastPrice !== null && Number.isFinite(Number(summary.lastPrice))
                    ? Number(summary.lastPrice)
                    : null,
            });
        }

        const sliceReplay = {
            pointTransactions,
            lastLedgerDate,
            fxTimeline,
            completeRealizedAccounts,
            openPositionDescriptors,
            intrinsicUnrealizedUnavailable,
        };
        state.sliceReplayByKey.set(sliceKey, sliceReplay);
        return sliceReplay;
    }

    function computeSliceUnrealizedPnl(sliceReplay, pointDate, pointPrices, baseCurrency) {
        if (sliceReplay.intrinsicUnrealizedUnavailable) return null;
        if (!sliceReplay.openPositionDescriptors.length) return 0;
        const resolvedValuationDate = pointDate || sliceReplay.lastLedgerDate;
        const valuedPositions = [];
        for (const position of sliceReplay.openPositionDescriptors) {
            const lastPrice = position.fixedLastPrice !== null
                ? position.fixedLastPrice
                : (pointPrices[position.ticker] ?? null);
            if (lastPrice === null || !Number.isFinite(Number(lastPrice))) return null;
            const numericPrice = Number(lastPrice);
            const marketValueLocal = position.shares * numericPrice;
            const unrealizedPnlLocal = position.shares > 0
                ? (numericPrice - position.averagePrice) * position.shares
                : (position.averagePrice - numericPrice) * Math.abs(position.shares);
            if (!Number.isFinite(marketValueLocal) || !Number.isFinite(unrealizedPnlLocal)) {
                return null;
            }
            const marketValue = runtime.convertAmountToBaseCurrency(
                marketValueLocal,
                position.quoteCurrency,
                resolvedValuationDate,
                sliceReplay.fxTimeline,
                baseCurrency,
            );
            const unrealizedPnl = runtime.convertAmountToBaseCurrency(
                unrealizedPnlLocal,
                position.quoteCurrency,
                resolvedValuationDate,
                sliceReplay.fxTimeline,
                baseCurrency,
            );
            if (!Number.isFinite(marketValue) || !Number.isFinite(unrealizedPnl)) {
                return null;
            }
            valuedPositions.push({marketValue, unrealizedPnl});
        }
        valuedPositions.sort((left, right) => Math.abs(right.marketValue) - Math.abs(left.marketValue));
        return valuedPositions.reduce((sum, entry) => sum + entry.unrealizedPnl, 0);
    }

    function getCachedHistoricalExtraRealizedPnl(state, sliceKey, pointTransactions, pointDate, intraday) {
        const extraKey = `${sliceKey}|${pointDate}|${intraday ? 1 : 0}`;
        if (state.historicalExtraRealizedByKey.has(extraKey)) {
            return state.historicalExtraRealizedByKey.get(extraKey);
        }
        const value = runtime.getInvestmentHistoricalRealizedPnl(
            pointTransactions,
            [],
            {
                asOfDate: pointDate,
                brokerCode: 'all',
                includeDateOnlyThroughAsOf: !intraday,
            },
        );
        state.historicalExtraRealizedByKey.set(extraKey, value);
        return value;
    }

    function buildInvestmentHistoricalChartPnlMetrics(pointRecord, {indexedOnly = false} = {}) {
        const unavailableMetrics = {
            realizedPnl: null,
            unrealizedPnl: null,
            cumulativePnl: null,
        };
        if (!pointRecord || typeof pointRecord !== 'object') return unavailableMetrics;
        const state = ensureChartPnlCacheState();
        const cachedMetrics = runtime.state.investmentChartPnlMetricsByPoint.get(pointRecord);
        if (cachedMetrics) return cachedMetrics;

        const pointDate = runtime.normalizeLedgerDate(pointRecord?.date);
        if (!pointDate) {
            runtime.state.investmentChartPnlMetricsByPoint.set(pointRecord, unavailableMetrics);
            return unavailableMetrics;
        }

        const rawPointDate = String(pointRecord?.date || '').trim();
        const intraday = pointRecord.is_intraday_equity === true;
        const includeUndated = !intraday && isLatestInvestmentChartPnlDate(pointDate);
        const {prices: observedPrices, cacheKey: observedPricesKey} = extractNormalizedObservedPointPrices(pointRecord);
        const pointKey = state.fastValuationEnabled
            ? `${rawPointDate}|${intraday ? 1 : 0}|${includeUndated ? 1 : 0}|${observedPricesKey}`
            : '';
        if (pointKey) {
            const cachedByKey = state.metricsByKey.get(pointKey);
            if (cachedByKey) {
                runtime.state.investmentChartPnlMetricsByPoint.set(pointRecord, cachedByKey);
                return cachedByKey;
            }
        }

        const daily = runtime.state.investmentDailyChartValuation?.(
            pointRecord, pointDate, getInvestmentChartPnlPointPrices,
        );
        if (daily) {
            const balance = getInvestmentChartRealizedBalance(pointDate, {includeUndated});
            const realized = balance === null ? null : balance.total + daily.extra;
            const metrics = buildInvestmentChartPnlMetrics(realized, daily.unrealizedPnl);
            if (balance?.usesLedgerReplay) metrics.realizedPnlBasis = 'ledger';
            runtime.state.investmentChartPnlMetricsByPoint.set(pointRecord, metrics);
            if (pointKey) state.metricsByKey.set(pointKey, metrics);
            return metrics;
        }

        // A later split can invalidate the daily position index for earlier dates.
        // Keep ledger replay out of the pointer event when no safe index exists.
        if (indexedOnly) return null;
        const {sliceKey, transactions: pointTransactions} = resolvePointTransactionSlice(pointRecord);
        if (!state.fastValuationEnabled) {
            const pointEquity = runtime.getOptionalInvestmentNumber(
                pointRecord?.aggregate_total_equity ?? pointRecord?.total_equity,
            );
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
            const pointRealizedByAccount = intraday ? new Map() : null;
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
            const balance = getInvestmentChartRealizedBalance(pointDate, {
                includeUndated,
                intraday,
                minuteKey: rawPointDate,
                pointRealizedByAccount,
            });
            const realizedPnl = balance === null
                ? null
                : balance.total + runtime.getInvestmentHistoricalRealizedPnl(
                    pointTransactions,
                    [],
                    {
                        asOfDate: pointDate,
                        brokerCode: 'all',
                        includeDateOnlyThroughAsOf: !intraday,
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
            if (balance?.usesLedgerReplay) metrics.realizedPnlBasis = 'ledger';
            runtime.state.investmentChartPnlMetricsByPoint.set(pointRecord, metrics);
            return metrics;
        }

        const baseDayCloses = getBaseIndexedClosePricesForDate(pointDate, state);
        const pointPrices = observedPricesKey
            ? {...baseDayCloses, ...observedPrices}
            : baseDayCloses;
        const sliceReplay = getOrBuildSliceReplayState(sliceKey, pointTransactions, state);

        // Realized P&L follows the Holdings attribution timeline; open-position
        // valuation remains an independent point-in-time replay.
        let pointRealizedByAccount = null;
        if (intraday) {
            pointRealizedByAccount = new Map();
            for (const account of sliceReplay.completeRealizedAccounts) {
                pointRealizedByAccount.set(
                    account.accountKey,
                    account.realizedPnlByDateLocal[pointDate] ?? 0,
                );
            }
        }
        const balance = getInvestmentChartRealizedBalance(pointDate, {
            includeUndated,
            intraday,
            minuteKey: rawPointDate,
            pointRealizedByAccount,
        });
        const realizedPnl = balance === null
            ? null
            : balance.total + getCachedHistoricalExtraRealizedPnl(
                state,
                sliceKey,
                pointTransactions,
                pointDate,
                intraday,
            );
        const unrealizedPnl = computeSliceUnrealizedPnl(
            sliceReplay,
            pointDate,
            pointPrices,
            state.baseCurrency,
        );
        const metrics = buildInvestmentChartPnlMetrics(realizedPnl, unrealizedPnl);
        if (balance?.usesLedgerReplay) metrics.realizedPnlBasis = 'ledger';
        state.metricsByKey.set(pointKey, metrics);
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
        const win = globalThis.window;
        if (warmupFrameId && typeof win?.cancelAnimationFrame === 'function') {
            win.cancelAnimationFrame(warmupFrameId);
            warmupFrameId = 0;
        }
        if (warmupIdleId && typeof win?.cancelIdleCallback === 'function') {
            win.cancelIdleCallback(warmupIdleId);
            warmupIdleId = 0;
        }
        if (warmupTimeoutId && typeof win?.clearTimeout === 'function') {
            win.clearTimeout(warmupTimeoutId);
            warmupTimeoutId = 0;
        }
        if (runtime.state.investmentChartPnlResolveTimer && typeof win?.clearTimeout === 'function') {
            win.clearTimeout(runtime.state.investmentChartPnlResolveTimer);
            runtime.state.investmentChartPnlResolveTimer = 0;
        }
        runtime.state.investmentChartPnlResolveSerial = (runtime.state.investmentChartPnlResolveSerial || 0) + 1;
    }

    function warmInvestmentChartPnlCache(chartPoints = [], {skipIndex = -1} = {}) {
        cancelInvestmentChartPnlResolution();
        if (!Array.isArray(chartPoints) || !chartPoints.length) return;
        if (runtime.state.investmentDailyChartValuation) return;
        ensureChartPnlCacheState();
        const queue = [];
        chartPoints.forEach((point, index) => {
            if (!point || typeof point !== 'object') return;
            if (index === skipIndex) return;
            if (skipIndex < 0 && point.is_current_holdings_valuation === true) return;
            if (runtime.state.investmentChartPnlMetricsByPoint.has(point)) return;
            queue.push(point);
        });
        if (!queue.length) return;

        const warmupSerial = runtime.state.investmentChartPnlResolveSerial;
        let cursor = 0;
        const now = () => (
            typeof globalThis.performance?.now === 'function'
                ? globalThis.performance.now()
                : Date.now()
        );
        const scheduleNextSlice = () => {
            const win = globalThis.window;
            if (typeof win?.requestIdleCallback === 'function') {
                warmupIdleId = win.requestIdleCallback(runSlice, {timeout: 2000});
            } else if (typeof win?.setTimeout === 'function') {
                warmupTimeoutId = win.setTimeout(runSlice, 48);
            }
        };
        const runSlice = (idleDeadline) => {
            warmupFrameId = 0;
            warmupIdleId = 0;
            warmupTimeoutId = 0;
            if (warmupSerial !== runtime.state.investmentChartPnlResolveSerial) return;
            const idleBudget = typeof idleDeadline?.timeRemaining === 'function'
                ? Math.min(CHART_PNL_WARMUP_BUDGET_MS, Math.max(0, idleDeadline.timeRemaining() - 1))
                : CHART_PNL_WARMUP_BUDGET_MS;
            const deadline = now() + idleBudget;
            while (cursor < queue.length) {
                const point = queue[cursor];
                cursor += 1;
                if (!runtime.state.investmentChartPnlMetricsByPoint.has(point)) {
                    buildInvestmentHistoricalChartPnlMetrics(point);
                }
                if (cursor < queue.length && now() >= deadline) {
                    scheduleNextSlice();
                    return;
                }
            }
        };
        const win = globalThis.window;
        if (typeof win?.requestIdleCallback === 'function' || typeof win?.requestAnimationFrame === 'function') {
            scheduleNextSlice();
            return;
        }
        runSlice();
    }

    return {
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
        warmInvestmentChartPnlCache,
    };
}
