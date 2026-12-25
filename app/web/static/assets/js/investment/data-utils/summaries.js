/**
 * Daily equity and ticker-summary composition utilities.
 *
 * Code version: v1.7.0
 * - Added: Capture posting-day positions before current snapshot overrides.
 * - Changed: Index account activity once for replay coverage and disposal dates.
 * - Fixed: All current views value snapshot shares at the same selected quote.
 * - Added: Keep undated realized totals separate from verified daily activity.
 * - Added: Overview can request verified transaction-level realized amounts.
 * - Added: Daily replay coverage is verified independently of a broker performance total.
 * - Added: Closed, confirmed Longbridge contracts audit every directional replay input.
 * - Changed: Realized reconciliation and current unrealized valuation have independent coverage.
 * - Added: Current broker/all-account snapshot scope is explicit.
 * - Fixed: Dated realized amounts use each account currency and current FX.
 * - Fixed: Daily equity materializes reported interest-accrual statement dates
 *   and fails closed when a dated FX conversion is unavailable.
 * - Added: A daily equity point on a reported broker interest-accrual as-of
 *   date includes that accrual as a separate NAV component.
 * - Added: Extracted from the Investment data-utilities composition root.
 */

const AMOUNT_FORMATTER = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
});

export function createInvestmentSummaryUtils(runtime) {
    const aggregateInvestmentScopedPositionStates = (...args) => runtime.aggregateInvestmentScopedPositionStates(...args);
    const applyInvestmentTransactionToState = (...args) => runtime.applyInvestmentTransactionToState(...args);
    const buildInvestmentFxRateTimeline = (...args) => runtime.buildInvestmentFxRateTimeline(...args);
    const buildInvestmentRealizedPnlReconciliation = (...args) => runtime.buildInvestmentRealizedPnlReconciliation(...args);
    const buildRenderedSplitFactorHints = (...args) => runtime.buildRenderedSplitFactorHints(...args);
    const buildSupplementalBrokerRealizedPnl = (...args) => runtime.buildSupplementalBrokerRealizedPnl(...args);
    const buildTickerPriceIndex = (...args) => runtime.buildTickerPriceIndex(...args);
    const calculateSnapshotMarketValue = (...args) => runtime.calculateSnapshotMarketValue(...args);
    const combineAuthoritativeCostBasisStatus = (...args) => runtime.combineAuthoritativeCostBasisStatus(...args);
    const compareInvestmentReplaySnapshots = (...args) => runtime.compareInvestmentReplaySnapshots(...args);
    const sortInvestmentTaxLotTransactions = (...args) => runtime.sortInvestmentTaxLotTransactions(...args);
    const compareInvestmentTransactionsForReplay = (...args) => runtime.compareInvestmentTransactionsForReplay(...args);
    const sortInvestmentTransactionsForReplay = (...args) => runtime.sortInvestmentTransactionsForReplay(...args);
    const convertAmountToBaseCurrency = (...args) => runtime.convertAmountToBaseCurrency(...args);
    const convertAmountToBaseCurrencyAtLatestRate = (...args) => runtime.convertAmountToBaseCurrencyAtLatestRate(...args);
    const createPositionState = (...args) => runtime.createPositionState(...args);
    const enumerateCalendarDateKeys = (...args) => runtime.enumerateCalendarDateKeys(...args);
    const formatTransactionCurrency = (...args) => runtime.formatTransactionCurrency(...args);
    const getAuthoritativeBrokerPerformanceSnapshots = (...args) => runtime.getAuthoritativeBrokerPerformanceSnapshots(...args);
    const getAuthoritativeBrokerPositionSnapshots = (...args) => runtime.getAuthoritativeBrokerPositionSnapshots(...args);
    const getAuthoritativePerformanceSnapshot = (...args) => runtime.getAuthoritativePerformanceSnapshot(...args);
    const getAuthoritativePositionSnapshotForTransactions = (...args) => runtime.getAuthoritativePositionSnapshotForTransactions(...args);
    const getAuthoritativeSnapshotFiniteNumber = (...args) => runtime.getAuthoritativeSnapshotFiniteNumber(...args);
    const getBrokerRealizedPnlReconciliationSeed = (...args) => runtime.getBrokerRealizedPnlReconciliationSeed(...args);
    const getDynamicallyVerifiedTaxLotHistoryScopes = (...args) => runtime.getDynamicallyVerifiedTaxLotHistoryScopes(...args);
    const getInvestmentBaseCurrency = (...args) => runtime.getInvestmentBaseCurrency(...args);
    const getInvestmentBrokerPerformanceReplayCoverage = (...args) => runtime.getInvestmentBrokerPerformanceReplayCoverage(...args);
    const getInvestmentCanonicalTicker = (...args) => runtime.getInvestmentCanonicalTicker(...args);
    const getInvestmentCostBasisMethod = (...args) => runtime.getInvestmentCostBasisMethod(...args);
    const getInvestmentInternalTransferAggregateBridgeDelta = (...args) => runtime.getInvestmentInternalTransferAggregateBridgeDelta(...args);
    const getInvestmentInterestAccrualBoundaries = (...args) => runtime.getInvestmentInterestAccrualBoundaries(...args);
    const getInvestmentInterestAccrualOnDate = (...args) => runtime.getInvestmentInterestAccrualOnDate(...args);
    const getInvestmentInterestAccrualRowBrokerCode = (...args) => runtime.getInvestmentInterestAccrualRowBrokerCode(...args);
    const getInvestmentStartingCash = (...args) => runtime.getInvestmentStartingCash(...args);
    const getLongbridgeHkCashEquivalentSyntheticTicker = (...args) => runtime.getLongbridgeHkCashEquivalentSyntheticTicker(...args);
    const getNormalizedTransactionType = (...args) => runtime.getNormalizedTransactionType(...args);
    const getTickerQuoteCurrency = (...args) => runtime.getTickerQuoteCurrency(...args);
    const getTransactionAmount = (...args) => runtime.getTransactionAmount(...args);
    const getTransactionBrokerRealizedPnl = (...args) => runtime.getTransactionBrokerRealizedPnl(...args);
    const getTransactionEvidencedUnitPrice = (...args) => runtime.getTransactionEvidencedUnitPrice(...args);
    const getTransactionLotScope = (...args) => runtime.getTransactionLotScope(...args);
    const getTransactionLotScopeKey = (...args) => runtime.getTransactionLotScopeKey(...args);
    const getTransactionValuationQuantity = (...args) => runtime.getTransactionValuationQuantity(...args);
    const getVerifiedTaxLotHistoryScopes = (...args) => runtime.getVerifiedTaxLotHistoryScopes(...args);
    const isCashDepositType = (...args) => runtime.isCashDepositType(...args);
    const isCashWithdrawalType = (...args) => runtime.isCashWithdrawalType(...args);
    const isFlatPosition = (...args) => runtime.isFlatPosition(...args);
    const isSyntheticCashEquivalentTicker = (...args) => runtime.isSyntheticCashEquivalentTicker(...args);
    const matchesVerifiedTaxLotHistory = (...args) => runtime.matchesVerifiedTaxLotHistory(...args);
    const normalizeCurrencyCode = (...args) => runtime.normalizeCurrencyCode(...args);
    const normalizeLedgerDate = (...args) => runtime.normalizeLedgerDate(...args);
    const shiftLedgerDate = (...args) => runtime.shiftLedgerDate(...args);
    const shouldPreferDynamicTaxLotHistoryVerification = (...args) => runtime.shouldPreferDynamicTaxLotHistoryVerification(...args);
    const shouldTrackHoldingTicker = (...args) => runtime.shouldTrackHoldingTicker(...args);
    const sumInvestmentRealizedPnlByDate = (...args) => runtime.sumInvestmentRealizedPnlByDate(...args);

    function buildDailyEquityChartPoints(
        processedTransactions,
        tickerClosePrices,
        moneyMarketTickers,
        {includeCalendarDays = false, replaySnapshots = []} = {},
    ) {
        if (!Array.isArray(processedTransactions) || !processedTransactions.length) {
            return [];
        }

        // Chart replay is keyed by the ledger booking date.  Do not trust the
        // execution timestamp to establish day order: broker imports may carry
        // a later booking date with an earlier history timestamp.
        const canonicalTransactions = sortInvestmentTransactionsForReplay(
            processedTransactions,
        );
        const chartTransactions = (
            Array.isArray(replaySnapshots) && replaySnapshots.length
                ? replaySnapshots
                : canonicalTransactions
        ).slice().sort(
            (left, right) => compareInvestmentReplaySnapshots(left, right),
        );
        const firstLedgerDate = normalizeLedgerDate(chartTransactions[0]?.date);
        if (!firstLedgerDate) return [];

        const tickerPriceIndex = buildTickerPriceIndex(tickerClosePrices);
        const baseCurrency = getInvestmentBaseCurrency();
        const fxTimeline = buildInvestmentFxRateTimeline(canonicalTransactions, baseCurrency);
        // Only brokers in this replay scope contribute their dated accruals.
        const interestAccrualBoundaries = getInvestmentInterestAccrualBoundaries();
        const interestAccrualBrokerCodes = new Set(
            canonicalTransactions.map((txn) => getInvestmentInterestAccrualRowBrokerCode(txn)),
        );
        const interestAccrualDates = [];
        interestAccrualBoundaries.forEach((brokerBoundaries, brokerCode) => {
            if (!interestAccrualBrokerCodes.has(brokerCode)) return;
            brokerBoundaries.forEach((_components, asOf) => {
                if (asOf >= firstLedgerDate) interestAccrualDates.push(asOf);
            });
        });
        const tradingDateSet = new Set();
        Object.values(tickerPriceIndex).forEach((entry) => {
            (entry?.dates || []).forEach((date) => {
                if (date >= firstLedgerDate) {
                    tradingDateSet.add(date);
                }
            });
        });

        const ledgerDateMap = new Map();
        canonicalTransactions.forEach((txn) => {
            const ledgerDate = normalizeLedgerDate(txn?.date);
            if (!ledgerDate) return;
            if (!ledgerDateMap.has(ledgerDate)) {
                ledgerDateMap.set(ledgerDate, {
                    snapshot: txn,
                    ledgerNos: [],
                    cashInAmountBase: 0,
                    cashOutAmountBase: 0,
                    netTransferAmount: 0,
                    netTransferAmountsInBase: 0,
                });
            }
            const entry = ledgerDateMap.get(ledgerDate);
            entry.snapshot = txn;
            entry.ledgerNos.push(Number(txn.ledger_no || 0));
            const normalizedType = getNormalizedTransactionType(txn);
            const transactionAmount = Math.abs(Number(getTransactionAmount(txn)));
            const transactionCurrency = normalizeCurrencyCode(formatTransactionCurrency(txn)) || baseCurrency;
            const transactionAmountBase = convertAmountToBaseCurrency(
                transactionAmount,
                transactionCurrency,
                ledgerDate,
                fxTimeline,
                baseCurrency,
                txn,
            );
            if (!Number.isFinite(transactionAmount) || transactionAmount <= 1e-9) return;
            if (
                txn?.manual_internal_transfer_external_flow_excluded === true
                || getInvestmentInternalTransferAggregateBridgeDelta(txn) !== 0
            ) return;
            if (isCashDepositType(normalizedType)) {
                entry.cashInAmountBase += transactionAmountBase;
                entry.netTransferAmount += transactionAmount;
                entry.netTransferAmountsInBase += transactionAmountBase;
            } else if (isCashWithdrawalType(normalizedType)) {
                entry.cashOutAmountBase += transactionAmountBase;
                entry.netTransferAmount -= transactionAmount;
                entry.netTransferAmountsInBase -= transactionAmountBase;
            }
        });

        const replayLedgerDates = chartTransactions
            .map((snapshot) => normalizeLedgerDate(snapshot?.date))
            .filter(Boolean);
        const observedCandidateDates = Array.from(new Set([
            ...Array.from(tradingDateSet),
            ...Array.from(ledgerDateMap.keys()),
            ...replayLedgerDates,
            ...interestAccrualDates,
        ])).sort();
        const observedCandidateDateSet = new Set(observedCandidateDates);

        const points = [];
        let processedCursor = 0;
        let activeSnapshot = null;
        let cumulativeNetTransferAmount = 0;
        let previousTradingPointIndex = -1;
        const anchorDate = shiftLedgerDate(firstLedgerDate, -1);
        const candidateDates = includeCalendarDays && observedCandidateDates.length
            ? Array.from(new Set([
                ...observedCandidateDates,
                ...enumerateCalendarDateKeys(firstLedgerDate, observedCandidateDates[observedCandidateDates.length - 1]),
            ])).sort()
            : observedCandidateDates;
        const startingCash = getInvestmentStartingCash();

        if (anchorDate) {
            points.push({
                date: anchorDate,
                running_cash: startingCash,
                aggregate_running_cash: startingCash,
                market_value: 0,
                aggregate_market_value: 0,
                holdings_market_values: {},
                aggregate_holdings_market_values: {},
                holdings_quote_prices: {},
                aggregate_holdings_quote_prices: {},
                total_equity: startingCash,
                aggregate_total_equity: startingCash,
                aggregate_current_display_cash: startingCash,
                aggregate_current_total_equity: startingCash,
                anchor_ledger_date: '',
                anchor_ledger_nos: [],
                cash_in_amount: 0,
                cash_out_amount: 0,
                net_transfer_amount: 0,
                cumulative_net_transfer_amount: 0,
                is_trading_day: false,
                previous_trading_point_index: -1,
            });
        }

        candidateDates.forEach((date) => {
            while (processedCursor < chartTransactions.length) {
                const nextSnapshot = chartTransactions[processedCursor];
                const nextLedgerDate = normalizeLedgerDate(nextSnapshot?.date);
                if (!nextLedgerDate || nextLedgerDate > date) break;
                activeSnapshot = nextSnapshot;
                processedCursor += 1;
            }

            if (!activeSnapshot) return;

            const aggregateSnapshot = {
                ...activeSnapshot,
                holdings: activeSnapshot?.aggregate_holdings || activeSnapshot?.holdings || {},
                money_market_anchors: activeSnapshot?.aggregate_money_market_anchors || activeSnapshot?.money_market_anchors || {},
            };
            const valuation = calculateSnapshotMarketValue(
                aggregateSnapshot,
                date,
                tickerPriceIndex,
                moneyMarketTickers,
                fxTimeline,
                baseCurrency,
            );
            const rawRunningCash = Number(
                activeSnapshot?.aggregate_running_cash
                ?? activeSnapshot?.running_cash,
            );
            const aggregatePendingSettlementCash = Number(activeSnapshot?.aggregate_pending_settlement_cash ?? 0);
            const currentRunningCash = rawRunningCash;
            const currentDisplayCash = Number(
                activeSnapshot?.aggregate_display_cash
                ?? currentRunningCash + aggregatePendingSettlementCash,
            );
            const isCurrentReplayBoundary = activeSnapshot === chartTransactions[chartTransactions.length - 1];
            const aggregateBridgeAdjustment = Number(activeSnapshot?.aggregate_bridge_adjustment ?? 0);
            const historicalRunningCash = Number(activeSnapshot?.aggregate_history_running_cash);
            const aggregateRunningCash = Number(
                isCurrentReplayBoundary
                    ? currentRunningCash
                    : Number.isFinite(historicalRunningCash)
                        ? historicalRunningCash
                        : Number(activeSnapshot?.aggregate_running_cash ?? activeSnapshot?.running_cash) + aggregateBridgeAdjustment,
            );
            const historicalDisplayCash = Number(activeSnapshot?.aggregate_history_display_cash);
            const rawAggregateDisplayCash = Number(
                isCurrentReplayBoundary
                    ? currentDisplayCash
                    : Number.isFinite(historicalDisplayCash)
                        ? historicalDisplayCash
                        : Number(activeSnapshot?.aggregate_display_cash) + aggregateBridgeAdjustment,
            );
            const aggregateDisplayCash = Number.isFinite(rawAggregateDisplayCash)
                ? rawAggregateDisplayCash
                : aggregateRunningCash + aggregatePendingSettlementCash;
            const aggregateMarketValue = valuation.marketValue;
            // Accrued interest is a separate NAV component that is known only
            // on a statement as-of date; it is never carried to later dates.
            const interestAccrual = interestAccrualBoundaries.size
                ? getInvestmentInterestAccrualOnDate(date, {
                    brokerCodes: interestAccrualBrokerCodes,
                    fxTimeline,
                    baseCurrency,
                    boundaries: interestAccrualBoundaries,
                })
                : null;
            const interestAccrualAmount = interestAccrual ? Number(interestAccrual.amount) : 0;
            const interestAccrualComplete = !interestAccrual || Number.isFinite(interestAccrualAmount);
            const withInterestAccrual = (equity) => (
                interestAccrualComplete ? equity + interestAccrualAmount : null
            );
            const aggregateTotalEquity = valuation.isComplete
                && Number.isFinite(aggregateDisplayCash)
                && interestAccrualComplete
                ? withInterestAccrual(aggregateDisplayCash + aggregateMarketValue)
                : null;
            const currentTotalEquity = valuation.isComplete
                && Number.isFinite(currentDisplayCash)
                && interestAccrualComplete
                ? withInterestAccrual(currentDisplayCash + aggregateMarketValue)
                : null;
            const ledgerEntry = ledgerDateMap.get(date);
            const isCalendarCarryForward = includeCalendarDays && !observedCandidateDateSet.has(date);
            const anchorLedgerNos = Array.isArray(ledgerEntry?.ledgerNos)
                ? ledgerEntry.ledgerNos.filter((ledgerNo) => Number.isFinite(ledgerNo) && ledgerNo > 0)
                : [];
            const cashInAmount = Number(ledgerEntry?.cashInAmountBase) || 0;
            const cashOutAmount = Number(ledgerEntry?.cashOutAmountBase) || 0;
            const netTransferAmount = (Number(ledgerEntry?.netTransferAmountsInBase) || 0);
            const isTradingDay = tradingDateSet.has(date);
            cumulativeNetTransferAmount += netTransferAmount;

            points.push({
                date,
                running_cash: aggregateRunningCash,
                aggregate_running_cash: aggregateRunningCash,
                aggregate_display_cash: aggregateDisplayCash,
                aggregate_current_display_cash: currentDisplayCash,
                market_value: valuation.isComplete ? aggregateMarketValue : null,
                aggregate_market_value: valuation.isComplete ? aggregateMarketValue : null,
                holdings_market_values: valuation.holdingsMarketValues,
                aggregate_holdings_market_values: valuation.holdingsMarketValues,
                holdings_quote_prices: valuation.holdingPrices,
                aggregate_holdings_quote_prices: valuation.holdingPrices,
                total_equity: aggregateTotalEquity,
                aggregate_total_equity: aggregateTotalEquity,
                aggregate_current_total_equity: currentTotalEquity,
                aggregate_interest_accrual: interestAccrual && interestAccrualComplete
                    ? interestAccrualAmount
                    : null,
                valuation_complete: valuation.isComplete
                    && Number.isFinite(aggregateDisplayCash)
                    && interestAccrualComplete,
                missing_price_tickers: valuation.missingPriceTickers,
                degraded_price_tickers: valuation.degradedPriceTickers,
                anchor_ledger_date: anchorLedgerNos.length ? date : '',
                anchor_ledger_nos: anchorLedgerNos,
                cash_in_amount: cashInAmount,
                cash_out_amount: cashOutAmount,
                net_transfer_amount: netTransferAmount,
                cumulative_net_transfer_amount: cumulativeNetTransferAmount,
                is_trading_day: isTradingDay,
                is_calendar_carry_forward: isCalendarCarryForward,
                previous_trading_point_index: previousTradingPointIndex,
            });
            if (isTradingDay) {
                previousTradingPointIndex = points.length - 1;
            }
        });

        return points;
    }

    function auditLongbridgeContractReplayStep(
        evidence, txn, normalizedType, quantity, amount, ledgerDate, scopeState,
        previousShares, previousBasisStatus, realizedDelta,
    ) {
        if (!evidence.complete) return;
        const source = txn?.source || {};
        const netCash = getAuthoritativeSnapshotFiniteNumber(txn?.net_amount_raw);
        const isTrade = ['buy', 'sell'].includes(normalizedType);
        const validCommonEvidence = ledgerDate && ledgerDate === txn?.date
            && netCash !== null && !scopeState.hasPartialTaxLotHistory
            && previousBasisStatus === 'known' && scopeState.costBasisStatus === 'known'
            && Number.isFinite(scopeState.totalCost) && Number.isFinite(realizedDelta);
        if (!validCommonEvidence) {
            evidence.complete = false;
            return;
        }
        let expectedShares = previousShares;
        if (isTrade) {
            const unitPrice = getTransactionEvidencedUnitPrice(txn, quantity);
            const signedCash = normalizedType === 'buy' ? -netCash : netCash;
            if (
                source.file_kind !== 'longbridge_fund_details_contract'
                || source.fund_details_booking_date !== ledgerDate
                || !Number.isInteger(Number(source.row_number)) || Number(source.row_number) <= 0
                || !Number.isFinite(quantity) || quantity <= 1e-9 || signedCash <= 0
                || !Number.isFinite(unitPrice) || unitPrice <= 0
                || Math.abs(unitPrice - signedCash / quantity) > 1e-9
            ) {
                evidence.complete = false;
                return;
            }
            // Every lot in this closed scope comes from evidenced contract cash.
            // The existing directional matcher can therefore close either side
            // without supplying an unknown opening position or acquisition cost.
            expectedShares += normalizedType === 'buy' ? quantity : -quantity;
            evidence.tradeCount += 1;
        } else if (
            source.file_kind === 'longbridge_cash_flow'
            && ['dividend', 'foreign_tax_withholding', 'payment_in_lieu', 'adjustment', 'debit_interest']
                .includes(normalizedType)
            && (quantity === null || quantity === 0)
            && Number.isFinite(amount) && Math.abs(netCash - amount) <= 1e-9
        ) {
            const expectedRealized = source.excluded_from_broker_pnl === true
                || normalizedType === 'debit_interest' ? 0 : amount;
            if (Math.abs(realizedDelta - expectedRealized) > 1e-9) evidence.complete = false;
        } else {
            // Transfers, opening balances, grants, and unsupported activity cannot
            // supply the missing acquisition basis for this narrow proof.
            evidence.complete = false;
            return;
        }
        evidence.complete &&= Math.abs(expectedShares - scopeState.shares) <= 1e-9;
    }

    function buildTickerSummaries(
        transactions,
        latestPrices,
        totalEquity,
        tickerClosePrices = {},
        {
            useAuthoritativePositionSnapshot: allowAuthoritativePositionSnapshot = true,
            useAuthoritativePerformanceSnapshot: allowAuthoritativePerformanceSnapshot = true,
            valuationDate = '',
            snapshotBrokerScope = '',
            includeRealizedPnlTransactions = false,
            dailyPositions = null,
        } = {},
    ) {
        const tickerMap = new Map();
        const lotScopeMap = new Map();
        const longbridgeContractReplayEvidence = new Map();
        const orderedTransactions = sortInvestmentTaxLotTransactions(transactions);
        const tickerPriceIndex = buildTickerPriceIndex(tickerClosePrices);
        const renderedSplitFactorHints = buildRenderedSplitFactorHints(orderedTransactions, tickerPriceIndex);
        const baseCurrency = getInvestmentBaseCurrency();
        const fxTimeline = buildInvestmentFxRateTimeline(orderedTransactions, baseCurrency);
        dailyPositions?.begin(
            orderedTransactions, runtime.INVESTMENT_REPLAY_ORDER_SYMBOL,
            renderedSplitFactorHints, fxTimeline, tickerPriceIndex,
        );
        // A current security mark has one market FX rate in every broker view.
        // Execution and statement rates belong to the dated cash and realized ledgers.
        const valuationFx = snapshotBrokerScope
            ? {baseCurrency, ratesByCurrency: fxTimeline.marketRatesByCurrency}
            : fxTimeline;
        const authoritativePositionSnapshot = allowAuthoritativePositionSnapshot
            ? getAuthoritativePositionSnapshotForTransactions(orderedTransactions, {brokerScope: snapshotBrokerScope})
            : null;
        const authoritativePerformanceSnapshot = allowAuthoritativePerformanceSnapshot
            ? getAuthoritativePerformanceSnapshot()
            : null;
        const authoritativeBrokerPerformanceSnapshots = allowAuthoritativePerformanceSnapshot
            ? getAuthoritativeBrokerPerformanceSnapshots()
            : [];
        const authoritativeBrokerPositionSnapshots = allowAuthoritativePerformanceSnapshot
            ? getAuthoritativeBrokerPositionSnapshots()
            : [];
        const supplementalBrokerRealizedPnlCache = new Map();
        const verifiedTaxLotHistoryScopes = getVerifiedTaxLotHistoryScopes();
        const useAuthoritativePositionSnapshot = authoritativePositionSnapshot !== null;
        const canonicalAuthoritativePositionSnapshot = {};
        if (useAuthoritativePositionSnapshot) {
            Object.entries(authoritativePositionSnapshot).forEach(([ticker, snapshot]) => {
                const canonicalTicker = getInvestmentCanonicalTicker(ticker);
                if (!canonicalTicker) return;
                const quantity = getAuthoritativeSnapshotFiniteNumber(snapshot?.quantity) ?? 0;
                const costBasisStatus = snapshot?.costBasisStatus === 'known'
                    || snapshot?.costBasisStatus === 'partial'
                    ? snapshot.costBasisStatus
                    : 'unknown';
                const costPrice = costBasisStatus === 'known'
                    ? getAuthoritativeSnapshotFiniteNumber(snapshot?.costPrice)
                    : null;
                const marketValue = getAuthoritativeSnapshotFiniteNumber(snapshot?.marketValue);
                const lastPrice = getAuthoritativeSnapshotFiniteNumber(snapshot?.lastPrice);
                const previous = canonicalAuthoritativePositionSnapshot[canonicalTicker];
                if (!previous) {
                    canonicalAuthoritativePositionSnapshot[canonicalTicker] = {
                        ...snapshot,
                        quantity,
                        costBasisStatus,
                        costPrice,
                    };
                    return;
                }
                const previousQuantity = Number(previous.quantity) || 0;
                const nextQuantity = previousQuantity + quantity;
                const nextCostBasisStatus = combineAuthoritativeCostBasisStatus(
                    previous.costBasisStatus,
                    costBasisStatus,
                );
                previous.quantity = nextQuantity;
                if (
                    nextCostBasisStatus === 'known'
                    && Number.isFinite(previous.costPrice)
                    && Number.isFinite(costPrice)
                ) {
                    const previousCostTotal = Math.abs(previousQuantity) * previous.costPrice;
                    const nextCostTotal = Math.abs(quantity) * costPrice;
                    previous.costBasisStatus = 'known';
                    previous.costPrice = Math.abs(nextQuantity) > 1e-9
                        ? (previousCostTotal + nextCostTotal) / Math.abs(nextQuantity)
                        : costPrice;
                } else {
                    previous.costBasisStatus = nextCostBasisStatus === 'known'
                        ? 'unknown'
                        : nextCostBasisStatus;
                    previous.costPrice = null;
                }
                if (Number.isFinite(marketValue)) {
                    previous.marketValue = (Number(previous.marketValue) || 0) + marketValue;
                }
                if (Number.isFinite(lastPrice) && lastPrice > 0) {
                    previous.lastPrice = lastPrice;
                }
            });
        }

        orderedTransactions.forEach((txn) => {
            const syntheticCashEquivalentTicker = getLongbridgeHkCashEquivalentSyntheticTicker(txn);
            const ticker = syntheticCashEquivalentTicker
                ? getInvestmentCanonicalTicker(syntheticCashEquivalentTicker)
                : (
                shouldTrackHoldingTicker(txn)
                    ? getInvestmentCanonicalTicker(txn.ticker)
                    : ''
                );
            if (!ticker) return;
            const normalizedType = getNormalizedTransactionType(txn);
            const quantity = getTransactionValuationQuantity(txn, tickerPriceIndex, renderedSplitFactorHints);
            const amount = getTransactionAmount(txn);

            const ledgerDate = normalizeLedgerDate(txn?.date);

            const lotScopeKey = getTransactionLotScopeKey(txn, ticker);
            if (!lotScopeMap.has(lotScopeKey)) {
                const scopedState = createPositionState(ticker);
                scopedState.lotScope = getTransactionLotScope(txn, ticker);
                lotScopeMap.set(lotScopeKey, scopedState);
                const scope = scopedState.lotScope;
                const undatedCalibration = authoritativeBrokerPerformanceSnapshots.find((entry) => (
                    entry.broker === scope.broker && entry.accountToken === scope.accountToken
                    && !normalizeLedgerDate(entry.performanceSnapshotAsOf)
                    && entry.performanceSnapshot?.[scope.ticker]?.calibrationSource
                        === 'user_confirmed_broker_performance_calibration'
                    && entry.performanceSnapshot?.[scope.ticker]?.currency === scope.currency
                ));
                if (['longbridge_hk', 'longbridge_sg'].includes(scope.broker)
                    && scope.accountId && undatedCalibration) {
                    longbridgeContractReplayEvidence.set(lotScopeKey, {
                        complete: true, tradeCount: 0,
                    });
                }
            }
            const scopedState = lotScopeMap.get(lotScopeKey);
            const scopedVerification = verifiedTaxLotHistoryScopes.get([
                scopedState.lotScope.broker,
                scopedState.lotScope.accountToken,
                scopedState.lotScope.ticker,
                scopedState.lotScope.currency,
            ].join('|')) ?? null;
            const scopedRealizedPnlBeforeTransaction = Number(scopedState.realizedPnl) || 0;
            const scopedSharesBeforeTransaction = Number(scopedState.shares) || 0;
            const scopedBasisBeforeTransaction = scopedState.costBasisStatus;
            if (syntheticCashEquivalentTicker) {
                const valueAfter = Number(
                    txn?.normalized?.cash_equivalent_value_after
                    ?? txn?.source?.cash_equivalent_cost_basis_after_raw
                    ?? 0
                );
                const interestAmount = Number(
                    txn?.normalized?.cash_equivalent_interest_amount
                    ?? txn?.source?.cash_equivalent_interest_raw
                    ?? 0
                );
                scopedState.shares = Number.isFinite(valueAfter) ? Math.max(0, valueAfter) : 0;
                scopedState.totalCost = scopedState.shares;
                if (Number.isFinite(interestAmount)) {
                    scopedState.realizedPnl += interestAmount;
                }
                if (isFlatPosition(scopedState.shares)) {
                    scopedState.lastCloseDate = ledgerDate;
                }
            } else {
                applyInvestmentTransactionToState(
                    scopedState,
                    txn,
                    normalizedType,
                    quantity,
                    amount,
                    ledgerDate,
                    {
                        preferBrokerRealizedPnl: true,
                        preferTradePriceAndCommission: (
                            scopedVerification?.calculationMethod === 'trade_price_and_commission'
                        ),
                    },
                );
            }
            dailyPositions?.record(ledgerDate, ticker, lotScopeKey, scopedState);
            const scopedRealizedPnlDelta = (
                Number(scopedState.realizedPnl) || 0
            ) - scopedRealizedPnlBeforeTransaction;
            const contractReplayEvidence = longbridgeContractReplayEvidence.get(lotScopeKey);
            if (contractReplayEvidence) {
                auditLongbridgeContractReplayStep(
                    contractReplayEvidence, txn, normalizedType, quantity, amount,
                    ledgerDate, scopedState, scopedSharesBeforeTransaction,
                    scopedBasisBeforeTransaction, scopedRealizedPnlDelta,
                );
            }
            const brokerRealizedPnl = getTransactionBrokerRealizedPnl(txn);
            const hasTradeQuantity = Number.isFinite(quantity) && quantity > 1e-9;
            const isRealization = (
                (hasTradeQuantity && normalizedType === 'sell' && scopedSharesBeforeTransaction > 1e-9)
                || (hasTradeQuantity && normalizedType === 'buy' && scopedSharesBeforeTransaction < -1e-9)
                || (brokerRealizedPnl !== null && Math.abs(brokerRealizedPnl) > 1e-9)
                || (syntheticCashEquivalentTicker && Math.abs(scopedRealizedPnlDelta) > 1e-9)
            );
            if (ledgerDate && isRealization) {
                if (!scopedState.firstDisposalDate || ledgerDate < scopedState.firstDisposalDate) {
                    scopedState.firstDisposalDate = ledgerDate;
                }
                if (!scopedState.lastDisposalDate || ledgerDate > scopedState.lastDisposalDate) {
                    scopedState.lastDisposalDate = ledgerDate;
                }
            }
            if (ledgerDate && Math.abs(scopedRealizedPnlDelta) > 1e-9) {
                scopedState.realizedPnlByDate[ledgerDate] = (
                    Number(scopedState.realizedPnlByDate[ledgerDate]) || 0
                ) + scopedRealizedPnlDelta;
                if (includeRealizedPnlTransactions) {
                    scopedState.realizedPnlTransactionsByDate ||= {};
                    (scopedState.realizedPnlTransactionsByDate[ledgerDate] ||= []).push({
                        transaction: txn,
                        amountLocal: scopedRealizedPnlDelta,
                    });
                }
            }
        });

        getDynamicallyVerifiedTaxLotHistoryScopes(lotScopeMap).forEach((verification, key) => {
            const existingVerification = verifiedTaxLotHistoryScopes.get(key);
            if (shouldPreferDynamicTaxLotHistoryVerification(existingVerification, verification)) {
                verifiedTaxLotHistoryScopes.set(key, verification);
            }
        });

        // Position quantities, cost basis, and realized P&L are aggregated only
        // from the same broker/account/currency scopes that generated them.
        const scopedStatesByTicker = new Map();
        lotScopeMap.forEach((scopeState, lotScopeKey) => {
            const ticker = scopeState.lotScope?.ticker || scopeState.ticker;
            if (!ticker) return;
            if (!scopedStatesByTicker.has(ticker)) scopedStatesByTicker.set(ticker, new Map());
            scopedStatesByTicker.get(ticker).set(lotScopeKey, scopeState);
        });
        const scopedPositionAggregatesByTicker = new Map();
        scopedStatesByTicker.forEach((scopedStates, ticker) => {
            scopedPositionAggregatesByTicker.set(
                ticker,
                aggregateInvestmentScopedPositionStates(
                    scopedStates,
                    ticker,
                    getTickerQuoteCurrency,
                ),
            );
        });
        scopedPositionAggregatesByTicker.forEach((aggregate, ticker) => {
            if (!tickerMap.has(ticker)) tickerMap.set(ticker, createPositionState(ticker));
            const summary = tickerMap.get(ticker);
            summary.shares = aggregate.shares;
            summary.totalCost = aggregate.totalCost;
            summary.realizedPnl = aggregate.realizedPnl;
            summary.nonPerformanceRealizedPnl = aggregate.nonPerformanceRealizedPnl;
            summary.buyCount = aggregate.buyCount;
            summary.buyQuantity = aggregate.buyQuantity;
            summary.sellCount = aggregate.sellCount;
            summary.sellQuantity = aggregate.sellQuantity;
            summary.brokerRealizedSellCount = aggregate.brokerRealizedSellCount;
            summary.realizedPnlStatus = aggregate.realizedPnlStatus;
            summary.hasPartialTaxLotHistory = aggregate.hasPartialTaxLotHistory;
            summary.costBasisStatus = aggregate.costBasisStatus;
            summary.costBasisMethod = aggregate.costBasisMethod;
            summary.realizedPnlByDate = aggregate.realizedPnlByDate;
            summary.lastTradeDate = aggregate.lastTradeDate;
            summary.lastCloseDate = aggregate.lastCloseDate;
            summary.positionCurrencies = aggregate.positionCurrencies;
            summary.hasMixedPositionCurrencies = aggregate.hasMixedPositionCurrencies;
            summary.lotMatchingMethod = getInvestmentCostBasisMethod();
            summary.lots = [];
        });

        const realizedAccountResultsByTicker = new Map();
        const reconstructionKey = (scope) => [
            scope.broker, scope.accountToken, scope.ticker, scope.currency,
        ].join('|');
        // Reconciliation deliberately spans security IDs and account types.
        // Retain the original ledger order and the transaction's own ticker.
        const activityByScope = new Map();
        for (const txn of orderedTransactions) {
            const key = reconstructionKey(getTransactionLotScope(txn));
            if (!activityByScope.has(key)) activityByScope.set(key, []);
            activityByScope.get(key).push(txn);
        }
        lotScopeMap.forEach((scopeState, lotScopeKey) => {
            const scope = scopeState.lotScope;
            const authoritativeSnapshot = authoritativeBrokerPerformanceSnapshots.find((entry) => (
                entry.broker === scope.broker
                && entry.accountToken === scope.accountToken
            ));
            const performanceEntry = authoritativeSnapshot?.performanceSnapshot?.[scope.ticker] ?? null;
            const authoritativePositionSnapshot = authoritativeBrokerPositionSnapshots.find((entry) => (
                entry.broker === scope.broker
                && entry.accountId
                && entry.accountToken === scope.accountToken
            ));
            const supplementalCacheKey = reconstructionKey(scope);
            const scopedActivity = activityByScope.get(supplementalCacheKey) || [];
            if (
                (performanceEntry || authoritativePositionSnapshot)
                && !supplementalBrokerRealizedPnlCache.has(supplementalCacheKey)
            ) {
                supplementalBrokerRealizedPnlCache.set(
                    supplementalCacheKey,
                    buildSupplementalBrokerRealizedPnl(
                        authoritativePositionSnapshot,
                        authoritativeSnapshot,
                        scope,
                        scopeState,
                        orderedTransactions,
                    ),
                );
            }
            const supplementalRealizedPnl = supplementalBrokerRealizedPnlCache.get(supplementalCacheKey) ?? null;
            const performanceAsOf = normalizeLedgerDate(
                authoritativeSnapshot?.performanceSnapshotAsOf,
            );
            const supplementalForPerformance = (
                performanceEntry && performanceAsOf
            ) ? supplementalRealizedPnl : null;
            const replayCoverage = getInvestmentBrokerPerformanceReplayCoverage(
                scope,
                performanceAsOf,
                scopedActivity,
            );
            const reconciliationSeed = getBrokerRealizedPnlReconciliationSeed(
                authoritativePositionSnapshot,
                authoritativeSnapshot,
                scope.ticker,
            );
            const taxLotHistoryVerification = verifiedTaxLotHistoryScopes.get([
                scope.broker,
                scope.accountToken,
                scope.ticker,
                scope.currency,
            ].join('|')) ?? null;
            const verifiedTaxLotHistory = matchesVerifiedTaxLotHistory(
                scopeState,
                taxLotHistoryVerification,
            );
            const contractReplayEvidence = longbridgeContractReplayEvidence.get(lotScopeKey);
            const auditedClosedContractReplay = !performanceAsOf
                && performanceEntry?.calibrationSource === 'user_confirmed_broker_performance_calibration'
                && contractReplayEvidence?.complete && contractReplayEvidence.tradeCount > 0
                && !scopeState.hasPartialTaxLotHistory
                && Number.isFinite(scopeState.shares) && isFlatPosition(scopeState.shares);
            const realizedReplayComplete = auditedClosedContractReplay || scopeState.realizedPnlStatus === 'complete'
                && (scopeState.sellCount <= scopeState.brokerRealizedSellCount
                    || !scopeState.hasPartialTaxLotHistory
                    || verifiedTaxLotHistory);
            // Quantity closure and complete activity can bound a confirmed
            // closed-position report even when its historical basis is unknown.
            const closedPositionActivityComplete = isFlatPosition(scopeState.shares)
                && (!scopeState.hasPartialTaxLotHistory || verifiedTaxLotHistory)
                && (realizedReplayComplete || verifiedTaxLotHistory
                    || performanceEntry?.calibrationSource === 'user_confirmed_broker_performance_calibration');
            const nonPerformanceRealizedPnlLocal = Number(scopeState.nonPerformanceRealizedPnl) || 0;
            let status = 'complete';
            let source = scopeState.brokerRealizedSellCount > 0
                ? 'broker_closed_trades'
                : 'account_tax_lot_reconstruction';
            let sourceCurrency = scope.currency;

            if (performanceEntry && Number.isFinite(performanceEntry.realizedTotal)) {
                sourceCurrency = performanceEntry.currency;
                const replayRequired = Boolean(
                    performanceAsOf
                    && (
                        replayCoverage.postPerformanceTransactionCount > 0
                        || reconciliationSeed?.replay?.required === true
                    )
                );
                if (
                    replayRequired
                    && supplementalForPerformance?.status !== 'complete'
                ) {
                    status = 'unavailable';
                    source = 'unavailable';
                } else {
                    source = supplementalForPerformance?.status === 'complete'
                        && Math.abs(Number(supplementalForPerformance.realizedPnl) || 0) > 1e-9
                        ? 'broker_performance_snapshot_plus_boundary_replay'
                        : 'broker_performance_snapshot';
                }
            } else if (scopeState.realizedPnlStatus === 'incomplete') {
                status = 'incomplete';
                source = 'unavailable';
            } else if (
                scopeState.sellCount > scopeState.brokerRealizedSellCount
                && scopeState.hasPartialTaxLotHistory
                && !verifiedTaxLotHistory
            ) {
                status = 'unverified';
                source = 'unavailable';
            }

            const reconciliation = buildInvestmentRealizedPnlReconciliation({
                scope,
                seed: reconciliationSeed,
                performanceEntry,
                performanceAsOf,
                positionSnapshotAsOf: authoritativePositionSnapshot?.positionSnapshotAsOf,
                scopeState,
                supplemental: supplementalForPerformance,
                replayCoverage,
                nonPerformanceRealizedPnlLocal,
                status,
                source,
                sourceCurrency,
                realizedReplayComplete,
                closedPositionActivityComplete,
                transactions: scopedActivity,
            });
            if (reconciliation.coverageStatus !== 'complete') {
                if (status === 'complete') status = 'unavailable';
                source = 'unavailable';
            }
            const realizedPnlLocal = reconciliation.realizedPnlLocal;
            const realizedPnl = realizedPnlLocal === null
                ? null
                : convertAmountToBaseCurrencyAtLatestRate(
                    realizedPnlLocal,
                    sourceCurrency,
                    fxTimeline,
                    baseCurrency,
                    scope,
                );
            const realizedPnlBaseRate = convertAmountToBaseCurrencyAtLatestRate(
                1, sourceCurrency, fxTimeline, baseCurrency, scope,
            );
            if (realizedPnl !== null && !Number.isFinite(realizedPnl)) {
                status = 'unavailable';
                source = 'missing_fx_rate';
            }
            const accountResult = {
                ...scope,
                realizedPnl: Number.isFinite(realizedPnl) ? Number(realizedPnl.toFixed(12)) : null,
                realizedPnlLocal: realizedPnlLocal === null
                    ? null
                    : Number(realizedPnlLocal.toFixed(12)),
                realizedPnlBaseRate: Number.isFinite(realizedPnlBaseRate) && realizedPnlBaseRate > 0
                    ? realizedPnlBaseRate : null,
                reconstructedPositionShares: supplementalRealizedPnl?.status === 'complete'
                    ? Number(supplementalRealizedPnl.endingShares)
                    : null,
                reconstructedPositionCostBasis: supplementalRealizedPnl?.status === 'complete'
                    ? Number(supplementalRealizedPnl.endingTotalCost)
                    : null,
                reconstructedPositionCostBasisMethod: supplementalRealizedPnl?.status === 'complete'
                    ? supplementalRealizedPnl.costBasisMethod
                    : null,
                status,
                source,
                reconciliation,
                realizedPnlByDateLocal: status === 'complete'
                    ? {...reconciliation.realizedPnlByDateLocal}
                    : {},
                ...(includeRealizedPnlTransactions && status === 'complete' && realizedReplayComplete
                    && scope.currency === sourceCurrency && scopeState.realizedPnlTransactionsByDate
                    ? {realizedPnlTransactionsByDate: scopeState.realizedPnlTransactionsByDate}
                    : {}),
                sellCount: scopeState.sellCount,
                brokerRealizedSellCount: scopeState.brokerRealizedSellCount,
                taxLotHistoryVerification: verifiedTaxLotHistory
                    ? {...taxLotHistoryVerification}
                    : null,
            };
            if (!realizedAccountResultsByTicker.has(scope.ticker)) {
                realizedAccountResultsByTicker.set(scope.ticker, []);
            }
            realizedAccountResultsByTicker.get(scope.ticker).push(accountResult);
        });

        if (useAuthoritativePositionSnapshot) {
            Object.keys(canonicalAuthoritativePositionSnapshot).forEach((ticker) => {
                if (!tickerMap.has(ticker)) {
                    tickerMap.set(ticker, createPositionState(ticker));
                }
            });
        }

        return Array.from(tickerMap.values()).map((summary) => {
            const snapshotEntry = useAuthoritativePositionSnapshot
                ? canonicalAuthoritativePositionSnapshot[summary.ticker] ?? null
                : null;
            const shares = useAuthoritativePositionSnapshot
                ? Number(snapshotEntry?.quantity) || 0
                : summary.shares;
            const hasReconstructedCostBasis = (
                summary.costBasisMethod === 'FIFO reconstructed'
                && summary.costBasisStatus === 'known'
                && Number.isFinite(Number(summary.totalCost))
            );
            const costBasisStatus = snapshotEntry?.costBasisStatus === 'known'
                || snapshotEntry?.costBasisStatus === 'partial'
                ? snapshotEntry.costBasisStatus
                : (snapshotEntry ? (hasReconstructedCostBasis ? 'known' : 'unknown') : summary.costBasisStatus);
            const snapshotCostPrice = costBasisStatus === 'known'
                ? getAuthoritativeSnapshotFiniteNumber(snapshotEntry?.costPrice)
                : null;
            const performanceEntry = authoritativePerformanceSnapshot?.[summary.ticker] ?? null;
            const realizedPnlAccounts = realizedAccountResultsByTicker.get(summary.ticker) || [];
            const completeRealizedPnlAccounts = realizedPnlAccounts.filter((result) => (
                result?.status === 'complete'
                && result?.reconciliation?.coverageStatus === 'complete'
                && result.realizedPnl !== null
            ));
            const summaryCoverageStatus = realizedPnlAccounts.length === 0
                ? (performanceEntry || snapshotEntry ? 'unavailable' : 'complete')
                : completeRealizedPnlAccounts.length === realizedPnlAccounts.length
                    ? 'complete'
                    : (completeRealizedPnlAccounts.length ? 'partial' : 'unavailable');
            const hasOnlyUnavailableRealizedAccounts = (
                realizedPnlAccounts.length > 0 && completeRealizedPnlAccounts.length === 0
            );
            const hasMixedPositionCurrencies = !snapshotEntry && summary.hasMixedPositionCurrencies === true;
            const preserveMixedCurrencyRealizedBreakdown = hasMixedPositionCurrencies;
            const hasUnknownOpenCostBasis = !isFlatPosition(shares) && costBasisStatus !== 'known';
            const costBasisUnavailable = hasMixedPositionCurrencies || hasUnknownOpenCostBasis;
            let realizedPnlUnavailable = summaryCoverageStatus !== 'complete';
            let realizedPnlUnavailableReason = !realizedPnlUnavailable
                ? null
                : (summaryCoverageStatus === 'partial'
                    ? 'realized_pnl_coverage_partial'
                    : 'realized_pnl_reconciliation_unavailable');
            let unrealizedPnlUnavailable = !isFlatPosition(shares) && costBasisUnavailable;
            let unrealizedPnlUnavailableReason = !unrealizedPnlUnavailable
                ? null
                : (hasUnknownOpenCostBasis
                    ? (costBasisStatus === 'partial'
                        ? (snapshotEntry
                            ? 'authoritative_position_snapshot_cost_basis_partial'
                            : 'open_position_cost_basis_partial')
                        : (snapshotEntry
                            ? 'authoritative_position_snapshot_cost_basis_unknown'
                            : 'open_position_cost_basis_unknown'))
                    : 'multiple_position_currencies');
            const costBasisUnavailableReason = !costBasisUnavailable
                ? null
                : (hasMixedPositionCurrencies
                    ? 'multiple_position_currencies'
                    : (costBasisStatus === 'partial'
                        ? 'open_position_cost_basis_partial'
                        : 'open_position_cost_basis_unknown'));
            let totalCost = useAuthoritativePositionSnapshot && snapshotEntry
                ? (snapshotCostPrice === null
                    ? (hasReconstructedCostBasis ? Number(summary.totalCost) : null)
                    : Math.abs(shares) * snapshotCostPrice)
                : (costBasisUnavailable ? null : summary.totalCost);
            let reconstructedCostBasisApplied = false;
            // Income and security rows may have distinct account types but use the
            // same position replay. Count its basis once without merging income.
            const uniqueReconstructions = new Map();
            realizedPnlAccounts.forEach((result) => {
                if (result.reconstructedPositionShares === null || result.reconstructedPositionCostBasis === null) return;
                uniqueReconstructions.set(reconstructionKey(result), result);
            });
            const reconstructedPositionResults = Array.from(uniqueReconstructions.values()).filter((result) => (
                Number.isFinite(Number(result.reconstructedPositionShares))
                && Number.isFinite(Number(result.reconstructedPositionCostBasis))
            ));
            if (reconstructedPositionResults.length && Number.isFinite(totalCost)) {
                if (
                    snapshotEntry
                    && !isFlatPosition(shares)
                    && Math.abs(reconstructedPositionResults.reduce(
                        (sum, result) => sum + Number(result.reconstructedPositionShares), 0,
                    ) - shares) <= 1e-7
                ) {
                    totalCost = reconstructedPositionResults.reduce(
                        (sum, result) => sum + Number(result.reconstructedPositionCostBasis), 0,
                    );
                    reconstructedCostBasisApplied = true;
                } else {
                    let replacedScopeCost = 0;
                    let replacementCost = 0;
                    reconstructedPositionResults.forEach((result) => {
                        const scopeState = Array.from(lotScopeMap.values()).find((candidate) => (
                            candidate.lotScope?.broker === result.broker
                            && candidate.lotScope?.accountToken === result.accountToken
                            && candidate.lotScope?.ticker === result.ticker
                            && candidate.lotScope?.currency === result.currency
                            && Math.abs(candidate.shares - result.reconstructedPositionShares) <= 1e-7
                        ));
                        if (!scopeState) return;
                        replacedScopeCost += Number(scopeState.totalCost) || 0;
                        replacementCost += Number(result.reconstructedPositionCostBasis) || 0;
                    });
                    if (replacedScopeCost || replacementCost) {
                        totalCost = Number(totalCost) - replacedScopeCost + replacementCost;
                        reconstructedCostBasisApplied = true;
                    }
                }
            }
            const hasOpenPosition = !isFlatPosition(shares);
            const averagePrice = hasOpenPosition
                ? (snapshotEntry && snapshotCostPrice !== null && !reconstructedCostBasisApplied
                    ? snapshotCostPrice
                    : (totalCost === null ? null : (totalCost / Math.abs(shares))))
                : null;
            const marketValueFromSnapshot = snapshotEntry && Number.isFinite(snapshotEntry.marketValue)
                ? snapshotEntry.marketValue
                : null;
            const snapshotLastPrice = snapshotEntry && Number.isFinite(snapshotEntry.lastPrice)
                && snapshotEntry.lastPrice > 0 ? snapshotEntry.lastPrice : null;
            const computedLastPrice = isSyntheticCashEquivalentTicker(summary.ticker)
                ? 1
                : getAuthoritativeSnapshotFiniteNumber(latestPrices[summary.ticker]);
            // Current scopes share the quote selected by the transaction and live caches.
            // An unscoped historical replay keeps its original snapshot boundary.
            const selectedPrice = computedLastPrice > 0 ? computedLastPrice : null;
            const hasCurrentPrice = Boolean(snapshotBrokerScope) && selectedPrice !== null;
            const impliedPrice = marketValueFromSnapshot !== null && hasOpenPosition
                ? marketValueFromSnapshot / shares
                : null;
            const lastPrice = hasCurrentPrice
                ? selectedPrice
                : (snapshotLastPrice ?? selectedPrice ?? impliedPrice);
            const quoteCurrency = getTickerQuoteCurrency(summary.ticker);
            const lastLedgerDate = normalizeLedgerDate(orderedTransactions[orderedTransactions.length - 1]?.date || '');
            const resolvedValuationDate = normalizeLedgerDate(valuationDate) || lastLedgerDate;
            let realizedPnlLocal = hasOnlyUnavailableRealizedAccounts
                ? null
                : completeRealizedPnlAccounts.reduce(
                    (total, result) => total + (Number(result.realizedPnlLocal) || 0),
                    0,
                );
            const nonPerformanceRealizedPnlLocal = Number(summary.nonPerformanceRealizedPnl) || 0;
            let realizedPnl = hasOnlyUnavailableRealizedAccounts
                ? null
                : completeRealizedPnlAccounts.reduce(
                    (total, result) => total + (Number(result.realizedPnl) || 0),
                    0,
                );
            if (realizedPnlLocal !== null) realizedPnlLocal = Number(realizedPnlLocal.toFixed(12));
            if (realizedPnl !== null) realizedPnl = Number(realizedPnl.toFixed(12));
            const legacyAccount = realizedPnlAccounts.length === 1
                ? realizedPnlAccounts[0]
                : null;
            const legacyExpectedRealizedPnlLocal = performanceEntry
                ? performanceEntry.realizedTotal + (
                    performanceEntry.includesNonperformance ? 0 : nonPerformanceRealizedPnlLocal
                )
                : null;
            const usedLegacyTickerPerformanceSnapshot = (
                legacyAccount
                && performanceEntry
                && Number.isFinite(performanceEntry.realizedTotal)
                && legacyAccount.status === 'complete'
                && legacyAccount.reconciliation?.coverageStatus === 'complete'
                && legacyAccount.reconciliation?.replay?.status === 'not_required'
                && Number.isFinite(legacyExpectedRealizedPnlLocal)
                && Number.isFinite(Number(legacyAccount.realizedPnlLocal))
                && Math.abs(
                    Number(legacyAccount.realizedPnlLocal) - legacyExpectedRealizedPnlLocal,
                ) <= 1e-7
                && Number.isFinite(Number(legacyAccount.realizedPnl))
            );
            if (usedLegacyTickerPerformanceSnapshot) {
                // Keep the legacy compatibility path only when it agrees with
                // the complete account-level reconciliation. The account result
                // remains the canonical value and source of truth.
                realizedPnlLocal = Number(legacyAccount.realizedPnlLocal);
                realizedPnl = Number(legacyAccount.realizedPnl);
            }
            const marketValueLocal = hasMixedPositionCurrencies
                ? null
                : (hasOpenPosition
                ? (!hasCurrentPrice && marketValueFromSnapshot !== null
                    ? marketValueFromSnapshot
                    : (lastPrice !== null ? shares * lastPrice : null))
                : 0);
            const marketValue = marketValueLocal === null
                ? null
                : convertAmountToBaseCurrency(
                    marketValueLocal,
                    quoteCurrency,
                    resolvedValuationDate,
                    valuationFx,
                    baseCurrency,
                );
            const unrealizedPnlLocal = hasOpenPosition && lastPrice !== null && averagePrice !== null
                ? (shares > 0
                    ? (lastPrice - averagePrice) * shares
                    : (averagePrice - lastPrice) * Math.abs(shares))
                : null;
            const unrealizedPnl = unrealizedPnlLocal === null
                ? null
                : convertAmountToBaseCurrency(
                    unrealizedPnlLocal,
                    quoteCurrency,
                    resolvedValuationDate,
                    valuationFx,
                    baseCurrency,
                );
            const missingRealizedFxRate = realizedPnlAccounts.some(
                (result) => result.source === 'missing_fx_rate',
            );
            if (missingRealizedFxRate) {
                realizedPnlUnavailable = true;
                realizedPnlUnavailableReason = 'missing_fx_rate';
            }
            if (hasOpenPosition && !unrealizedPnlUnavailable) {
                if (!Number.isFinite(lastPrice) || !Number.isFinite(marketValueLocal)) {
                    unrealizedPnlUnavailable = true;
                    unrealizedPnlUnavailableReason = 'missing_market_price';
                } else if (!Number.isFinite(averagePrice) || !Number.isFinite(unrealizedPnlLocal)) {
                    unrealizedPnlUnavailable = true;
                    unrealizedPnlUnavailableReason = 'open_position_cost_basis_unknown';
                } else if (!Number.isFinite(marketValue) || !Number.isFinite(unrealizedPnl)) {
                    unrealizedPnlUnavailable = true;
                    unrealizedPnlUnavailableReason = 'missing_fx_rate';
                }
            }
            const pnlUnavailable = realizedPnlUnavailable || unrealizedPnlUnavailable;
            const pnlUnavailableReason = missingRealizedFxRate
                || unrealizedPnlUnavailableReason === 'missing_fx_rate'
                ? 'missing_fx_rate'
                : (hasUnknownOpenCostBasis
                    ? unrealizedPnlUnavailableReason
                    : (realizedPnlUnavailableReason || unrealizedPnlUnavailableReason));
            const scopedRealizedPnlByDateLocal = completeRealizedPnlAccounts.reduce(
                (dailyTotals, result) => {
                    Object.entries(result.reconciliation?.realizedPnlByDateLocal || {}).forEach(
                        ([ledgerDate, value]) => {
                            dailyTotals[ledgerDate] = (
                                Number(dailyTotals[ledgerDate]) || 0
                            ) + (Number(value) || 0);
                        },
                    );
                    return dailyTotals;
                },
                {},
            );
            const realizedPnlByDateLocal = realizedPnlUnavailable
                ? {}
                : Object.fromEntries(
                    Object.entries(scopedRealizedPnlByDateLocal).map(([ledgerDate, value]) => ([
                        ledgerDate,
                        Number(Number(value).toFixed(12)),
                    ])),
                );
            const realizedPnlByDate = {};
            if (!realizedPnlUnavailable) {
                completeRealizedPnlAccounts.forEach((result) => {
                    Object.entries(result.reconciliation?.realizedPnlByDateLocal || {}).forEach(([date, amount]) => {
                        const converted = convertAmountToBaseCurrencyAtLatestRate(
                            amount, result.reconciliation.currency, fxTimeline, baseCurrency, result,
                        );
                        realizedPnlByDate[date] = (realizedPnlByDate[date] || 0) + converted;
                    });
                });
            }
            const safeRealizedPnl = realizedPnlUnavailable ? null : realizedPnl;
            const safeRealizedPnlLocal = realizedPnlUnavailable ? null : realizedPnlLocal;
            const safeUnrealizedPnl = unrealizedPnlUnavailable ? null : unrealizedPnl;
            const safeUnrealizedPnlLocal = unrealizedPnlUnavailable ? null : unrealizedPnlLocal;
            const accountReconciliations = realizedPnlAccounts
                .map((accountResult) => accountResult?.reconciliation)
                .filter((reconciliation) => reconciliation && typeof reconciliation === 'object');
            const completeAccountReconciliations = completeRealizedPnlAccounts
                .map((accountResult) => accountResult.reconciliation)
                .filter((reconciliation) => reconciliation && typeof reconciliation === 'object');
            const latestReconciliationDate = (field) => accountReconciliations
                .map((reconciliation) => normalizeLedgerDate(reconciliation?.asOf?.[field]))
                .filter(Boolean)
                .sort()
                .pop() || '';
            const summaryBaselineRealizedPnlLocal = completeAccountReconciliations.reduce(
                (total, reconciliation) => total + (
                    Number(reconciliation.baselineRealizedPnlLocal) || 0
                ),
                0,
            );
            const summaryIncrementalRealizedPnlLocal = completeAccountReconciliations.reduce(
                (total, reconciliation) => total + (
                    Number(reconciliation.incrementalRealizedPnlLocal) || 0
                ),
                0,
            );
            const summaryReplayRequired = accountReconciliations.some(
                (reconciliation) => reconciliation.replay?.required === true,
            );
            const summaryReplayUnavailable = accountReconciliations.some((reconciliation) => (
                reconciliation.coverageStatus === 'unavailable'
                || reconciliation.replay?.status === 'unavailable'
            ));
            const summaryReplayStatus = summaryReplayUnavailable
                ? 'unavailable'
                : (summaryCoverageStatus === 'partial'
                    ? 'partial'
                    : (summaryReplayRequired ? 'complete' : 'not_required'));
            const summaryArithmeticDifference = realizedPnlLocal === null
                ? null
                : realizedPnlLocal - (
                    summaryBaselineRealizedPnlLocal + summaryIncrementalRealizedPnlLocal
                );
            const undatedAccounts = completeAccountReconciliations.filter(
                (account) => account.timelineCoverage === 'latest_only',
            );
            const undatedRealizedPnlLocal = undatedAccounts.reduce((total, account) => (
                total + account.realizedPnlLocal - sumInvestmentRealizedPnlByDate(account.realizedPnlByDateLocal)
            ), 0);
            const summaryTimelineDifference = realizedPnlLocal === null
                ? null
                : sumInvestmentRealizedPnlByDate(scopedRealizedPnlByDateLocal)
                    + undatedRealizedPnlLocal - realizedPnlLocal;
            const summaryReconciliation = {
                schemaVersion: 'v1',
                broker: '',
                account: '',
                ticker: summary.ticker,
                currency: quoteCurrency,
                coverageStatus: summaryCoverageStatus,
                asOf: {
                    performanceSnapshot: latestReconciliationDate('performanceSnapshot'),
                    positionSnapshot: latestReconciliationDate('positionSnapshot'),
                    transactionHistory: latestReconciliationDate('transactionHistory'),
                },
                replay: {
                    status: summaryReplayStatus,
                    required: summaryReplayRequired,
                    reason: summaryReplayUnavailable
                        ? accountReconciliations.find((reconciliation) => (
                            reconciliation.coverageStatus === 'unavailable'
                            || reconciliation.replay?.status === 'unavailable'
                        ))?.replay?.reason || 'realized_pnl_reconciliation_unavailable'
                        : (summaryReplayRequired
                            ? 'supplemental_replay_complete'
                            : 'no_transactions_after_performance_snapshot'),
                    accounts: accountReconciliations,
                },
                baselineRealizedPnlLocal: Number(summaryBaselineRealizedPnlLocal.toFixed(12)),
                incrementalRealizedPnlLocal: Number(summaryIncrementalRealizedPnlLocal.toFixed(12)),
                realizedPnlLocal: safeRealizedPnlLocal,
                realizedPnl: safeRealizedPnl,
                realizedPnlByDateLocal: {...realizedPnlByDateLocal},
                realizedPnlByDate: {...realizedPnlByDate},
                accounts: accountReconciliations,
                timelineCoverage: summaryCoverageStatus === 'complete'
                    ? (undatedAccounts.length ? 'latest_only' : 'complete')
                    : summaryCoverageStatus,
                undatedRealizedPnlLocal: realizedPnlUnavailable ? null : Number(undatedRealizedPnlLocal.toFixed(12)),
                arithmeticCheck: {
                    valid: summaryCoverageStatus === 'complete'
                        && Number.isFinite(summaryArithmeticDifference)
                        && Math.abs(summaryArithmeticDifference) <= 1e-7
                        && Number.isFinite(summaryTimelineDifference)
                        && Math.abs(summaryTimelineDifference) <= 1e-6,
                    tolerance: 1e-7,
                },
            };
            // Current valuation gaps never erase independent account-level realized evidence.
            const preserveRealizedAccountEvidence = (
                preserveMixedCurrencyRealizedBreakdown
                || summaryCoverageStatus === 'partial'
                || unrealizedPnlUnavailable
            );
            const totalPnl = pnlUnavailable || safeRealizedPnl === null || costBasisUnavailable
                ? null
                : Number((safeRealizedPnl + (safeUnrealizedPnl ?? 0)).toFixed(12));
            const totalPnlLocal = pnlUnavailable || safeRealizedPnlLocal === null || costBasisUnavailable
                ? null
                : Number((safeRealizedPnlLocal + (safeUnrealizedPnlLocal ?? 0)).toFixed(12));
            const positionWeight = Number.isFinite(totalEquity)
                && Number.isFinite(marketValue)
                && Math.abs(totalEquity) > 1e-9
                && hasOpenPosition
                ? (marketValue / totalEquity) * 100
                : null;

            return {
                ...summary,
                shares,
                totalCost,
                averagePrice,
                costBasisStatus,
                costBasisMethod: summary.costBasisMethod,
                lotMatchingMethod: summary.lotMatchingMethod || getInvestmentCostBasisMethod(),
                lastPrice,
                marketValue: Number.isFinite(marketValue) ? marketValue : null,
                valuationComplete: Number.isFinite(marketValue),
                realizedPnl: safeRealizedPnl,
                realizedPnlLocal: safeRealizedPnlLocal,
                realizedPnlAccounts,
                realizedPnlReconciliation: summaryReconciliation,
                realizedPnlStatus: summaryCoverageStatus === 'unavailable'
                    ? 'unavailable'
                    : (summaryCoverageStatus === 'partial'
                        ? 'partial'
                        : (realizedPnlUnavailable && !preserveMixedCurrencyRealizedBreakdown
                            ? 'unavailable'
                            : (realizedPnlAccounts.some((result) => result.status !== 'complete')
                                ? 'partial'
                                : 'complete'))),
                realizedPnlBreakdownAvailable: preserveRealizedAccountEvidence
                    && realizedPnlAccounts.some((result) => result.realizedPnl !== null),
                realizedPnlByDate,
                realizedPnlByDateLocal,
                quoteCurrency,
                unrealizedPnl: safeUnrealizedPnl,
                unrealizedPnlLocal: safeUnrealizedPnlLocal,
                unrealizedPnlStatus: unrealizedPnlUnavailable ? 'unavailable' : 'complete',
                totalPnl,
                totalPnlLocal,
                pnlUnavailable,
                pnlUnavailableReason,
                realizedPnlUnavailable,
                realizedPnlUnavailableReason,
                unrealizedPnlUnavailable,
                unrealizedPnlUnavailableReason,
                costBasisUnavailable,
                costBasisUnavailableReason,
                positionWeight,
                hasOpenPosition,
            };
        }).sort((left, right) => {
            if (left.hasOpenPosition !== right.hasOpenPosition) {
                return left.hasOpenPosition ? -1 : 1;
            }
            if (left.hasOpenPosition && right.hasOpenPosition) {
                return Math.abs(right.marketValue) - Math.abs(left.marketValue);
            }
            // Closed positions: sort by close time descending (most recent 清仓 first),
            // matching the requested top-to-bottom order (newest exit at top).
            const leftDate = left.lastCloseDate || '';
            const rightDate = right.lastCloseDate || '';
            if (leftDate !== rightDate) {
                return rightDate.localeCompare(leftDate);
            }
            return left.ticker.localeCompare(right.ticker);
        });
    }

    function formatAmount(value) {
        return AMOUNT_FORMATTER.format(value);
    }

    return {
        buildDailyEquityChartPoints,
        buildTickerSummaries,
        formatAmount,
    };
}
