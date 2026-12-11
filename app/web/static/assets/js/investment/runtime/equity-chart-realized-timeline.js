/**
 * Realized P&L attribution for daily and intraday equity chart points.
 *
 * Code version: v1.0.1
 */

import {isInvestmentRealizedPnlUnavailable} from '../data-utils.js?v=investment-data-utils-v1.127.5';

export function getInvestmentChartAccountKey(ticker, account) {
    return JSON.stringify([ticker, account.broker, account.accountToken, account.currency]);
}

export function createInvestmentEquityChartRealizedTimeline(runtime) {
    function buildInvestmentChartRealizedPnlTimeline(tickerSummaries) {
        // Historical hover must agree with Holdings: every ticker contributes
        // exactly its Holdings realized P&L, split across the dates on which it
        // was realized. Per-sale reconstruction dates are used as-is. An undated
        // broker performance baseline, and any ticker-level remainder, is dated
        // to the scope's last disposal on or before the baseline as-of date,
        // the latest date by which that realized amount must have occurred. It
        // is never dated to the performance artifact's own as-of date.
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
                const localToBase = Math.abs(localPnl) > 1e-9 ? basePnl / localPnl : 1;
                const intradayExchangeRate = account.realizedPnlBaseRate;
                const byDateLocal = {...(account?.realizedPnlByDateLocal || {})};
                const reconciliation = account?.reconciliation || {};
                const baselineLocal = Number(reconciliation.baselineRealizedPnlLocal) || 0;
                const performanceAsOf = runtime.normalizeLedgerDate(reconciliation.asOf?.performanceSnapshot);
                if (!reconciliation.baselineDate && account?.source === 'broker_performance_snapshot' && Math.abs(baselineLocal) > 1e-9) {
                    if (performanceAsOf && Number.isFinite(Number(byDateLocal[performanceAsOf]))) {
                        byDateLocal[performanceAsOf] = Number(byDateLocal[performanceAsOf]) - baselineLocal;
                    }
                    const broker = runtime.normalizeInvestmentBroker(account?.broker);
                    events.push({
                        date: getLastDisposalDate(`${broker}|${ticker}`, performanceAsOf)
                            || performanceAsOf,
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
                attributedPnl += basePnl;
            }
            const remainder = tickerRealizedPnl - attributedPnl;
            if (Math.abs(remainder) > 0.005) {
                events.push({date: getLastDisposalDate(ticker), amount: remainder});
            }
        }
        return events.sort((left, right) => left.date.localeCompare(right.date));
    }

    function getInvestmentChartTimelineRealizedPnl(pointDate, {minuteKey = '', pointRealizedByAccount = null} = {}) {
        const timeline = runtime.state.investmentChartRealizedPnlTimeline;
        if (!Array.isArray(timeline) || !pointDate) return null;
        // An undated remainder can enter the latest daily point only.
        const latestPointDate = runtime.normalizeLedgerDate(
            runtime.state.investmentChartPointsCache?.at?.(-1)?.date,
        );
        const includeUndated = !minuteKey && latestPointDate && pointDate >= latestPointDate;
        let total = 0;
        for (const event of timeline) {
            if (event.date === pointDate && minuteKey) {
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
            } else if (event.date ? event.date <= pointDate : includeUndated) {
                total += event.amount;
            }
        }
        return total;
    }

    return {buildInvestmentChartRealizedPnlTimeline, getInvestmentChartTimelineRealizedPnl};
}
