/**
 * Realized P&L attribution for daily and intraday equity chart points.
 *
 * Code version: v1.1.0
 * - Changed: Load the updated quote eligibility helper.
 * - Fixed: Undated account balances enter the latest day after credited income.
 */

import {isInvestmentRealizedPnlUnavailable} from '../data-utils.js?v=investment-data-utils-v1.130.1';

export function getInvestmentChartAccountKey(ticker, account) {
    return JSON.stringify([ticker, account.broker, account.accountToken, account.currency]);
}

export function createInvestmentEquityChartRealizedTimeline(runtime) {
    function buildInvestmentChartRealizedPnlTimeline(tickerSummaries) {
        // Historical hover must agree with Holdings: every ticker contributes
        // exactly its Holdings realized P&L, split across the dates on which it
        // was realized. Preserve per-sale dates and date a broker baseline
        // only when its report supplies an as-of date. A disposal by itself
        // cannot establish when an undated account balance was earned.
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
                const localPnl = Number(account?.realizedPnlLocal);
                const basePnl = Number(account?.realizedPnl);
                if (!Number.isFinite(localPnl) || !Number.isFinite(basePnl)) return null;
                const intradayExchangeRate = account.realizedPnlBaseRate;
                // Offsetting income and trading losses can net to zero while
                // still requiring conversion at the individual posting dates.
                const localToBase = Number.isFinite(intradayExchangeRate)
                    ? intradayExchangeRate
                    : (Math.abs(localPnl) > 1e-9 ? basePnl / localPnl : 1);
                const byDateLocal = {...(account?.realizedPnlByDateLocal || {})};
                const reconciliation = account?.reconciliation || {};
                const baselineLocal = Number(reconciliation.baselineRealizedPnlLocal) || 0;
                const performanceAsOf = runtime.normalizeLedgerDate(reconciliation.asOf?.performanceSnapshot);
                const latestOnly = reconciliation.timelineCoverage === 'latest_only'
                    || (!performanceAsOf && account?.source === 'broker_performance_snapshot');
                if (!latestOnly && !reconciliation.baselineDate && account?.source === 'broker_performance_snapshot' && Math.abs(baselineLocal) > 1e-9) {
                    if (Number.isFinite(Number(byDateLocal[performanceAsOf]))) {
                        byDateLocal[performanceAsOf] = Number(byDateLocal[performanceAsOf]) - baselineLocal;
                    }
                    const broker = runtime.normalizeInvestmentBroker(account?.broker);
                    events.push({
                        date: getLastDisposalDate(`${broker}|${ticker}`, performanceAsOf)
                            || performanceAsOf,
                        amount: baselineLocal * localToBase,
                    });
                }
                let datedPnl = 0;
                Object.entries(byDateLocal).forEach(([date, value]) => {
                    const normalizedDate = runtime.normalizeLedgerDate(date);
                    const amountLocal = Number(value);
                    const amount = amountLocal * localToBase;
                    if (!normalizedDate || !Number.isFinite(amount)) return;
                    datedPnl += amount;
                    const baselineOnDate = performanceAsOf && reconciliation.baselineDate === normalizedDate
                        ? baselineLocal : 0;
                    const transactions = account.realizedPnlTransactionsByDate?.[normalizedDate];
                    // Only a reconciled daily delta can be split into executions.
                    const verifiedTransactions = Number.isFinite(intradayExchangeRate)
                        && Array.isArray(transactions) && transactions.length
                        && Math.abs(transactions.reduce((sum, entry) => sum + entry.amountLocal, 0)
                            - (amountLocal - baselineOnDate)) <= 1e-9;
                    if (verifiedTransactions) {
                        events.push({
                            date: normalizedDate, amount,
                            accountKey: getInvestmentChartAccountKey(ticker, account),
                            transactions, exchangeRate: intradayExchangeRate,
                        });
                    } else if (Math.abs(amount) > 1e-9) {
                        events.push({date: normalizedDate, amount});
                    }
                });
                // The account total already includes independently dated income.
                // Keep the residual outside the ticker-level disposal fallback.
                const residual = basePnl - datedPnl;
                if (latestOnly && Math.abs(residual) > 1e-9) {
                    events.push({date: '', amount: residual, undatedRemainder: true});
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

    function isLatestInvestmentChartPnlDate(pointDate) {
        const latestPointDate = runtime.normalizeLedgerDate(
            runtime.state.investmentChartPointsCache?.at?.(-1)?.date,
        );
        return Boolean(latestPointDate) && pointDate >= latestPointDate;
    }

    function getInvestmentChartRealizedBalance(
        pointDate,
        {
            minuteKey = '',
            intraday = Boolean(minuteKey),
            pointRealizedByAccount = null,
            includeUndated = !intraday && isLatestInvestmentChartPnlDate(pointDate),
        } = {},
    ) {
        const timeline = runtime.state.investmentChartRealizedPnlTimeline;
        if (!Array.isArray(timeline) || !pointDate) return null;
        let total = 0;
        let usesLedgerReplay = false;
        for (const event of timeline) {
            if (!event.date) {
                // A separately identified account remainder belongs only to
                // the latest daily balance. Independently dated income remains
                // available. An unbounded adjustment still makes the total unknown.
                if (!includeUndated && event.undatedRemainder) continue;
                if (!includeUndated) return null;
            } else if (event.date > pointDate) {
                if (event.uncertainFrom !== undefined && event.uncertainFrom <= pointDate) {
                    if (!event.hasLedgerReplay) return null;
                    usesLedgerReplay = true;
                }
                continue;
            } else if (intraday && event.date === pointDate) {
                if (event.uncertainFrom !== undefined) {
                    // A broker adjustment has no execution minute. A verified
                    // ledger can still supply the transaction-level balance.
                    if (!event.hasLedgerReplay) return null;
                    usesLedgerReplay = true;
                }
                let minuteAmountLocal = 0;
                for (const entry of event.transactions || []) {
                    const effectiveMinute = runtime.getInvestmentOverviewSnapshotEffectiveMinuteKey(
                        entry.transaction, pointDate,
                    );
                    if (effectiveMinute && effectiveMinute <= minuteKey) {
                        minuteAmountLocal += entry.amountLocal;
                    }
                }
                // A full-day match can depend on a date-only acquisition
                // omitted from the point's available lots.
                const pointAmountLocal = pointRealizedByAccount?.get(event.accountKey) ?? 0;
                const replayMatches = !pointRealizedByAccount
                    || Math.abs(minuteAmountLocal - pointAmountLocal) <= 1e-9;
                if (minuteAmountLocal !== 0 && replayMatches) {
                    total += minuteAmountLocal * event.exchangeRate;
                }
                continue;
            }
            total += event.amount;
        }
        return {total, usesLedgerReplay};
    }

    function getInvestmentChartTimelineRealizedPnl(pointDate, options) {
        return getInvestmentChartRealizedBalance(pointDate, options)?.total ?? null;
    }

    return {
        buildInvestmentChartRealizedPnlTimeline,
        getInvestmentChartRealizedBalance,
        getInvestmentChartTimelineRealizedPnl,
    };
}
