/**
 * Aggregate daily Holdings badges without treating an unavailable change as zero.
 *
 * Code version: v1.0.0
 */

export function summarizeHoldingsDailyPnl(summaries, {funds, getDailyPnl, getBadge, closed}) {
    const missingQuotes = [];
    const missingChanges = [];
    const delayed = [];
    let realized = 0;
    let subtotal = 0;
    let covered = 0;
    let closedTotal = 0;
    for (const summary of summaries || []) {
        const daily = getDailyPnl(summary);
        realized = realized !== null && Number.isFinite(daily.realized) ? realized + daily.realized : null;
        const {ticker} = summary;
        if (!summary.hasOpenPosition || funds.has(ticker)) continue;
        const badge = getBadge(ticker);
        // A last valuation can remain useful for cumulative P&L after a missed poll.
        // Only rows eligible for a daily badge can contribute to the visible subtotal.
        closedTotal = closedTotal !== null && Number.isFinite(daily.unrealized)
            ? closedTotal + daily.unrealized : null;
        if (!badge.eligible) {
            missingQuotes.push(ticker);
        } else if (!Number.isFinite(daily.unrealized)) {
            missingChanges.push(ticker);
        } else {
            covered++;
            subtotal += daily.unrealized;
            if (badge.delayedTitle) delayed.push(`${ticker} · ${badge.delayedTitle}`);
        }
    }
    const total = covered + missingQuotes.length + missingChanges.length;
    const coverageTitle = covered > 0 && covered < total ? [
        `Daily unrealized P&L · ${covered} of ${total} positions`,
        missingQuotes.length && `No current session quote · ${missingQuotes.join(', ')}`,
        missingChanges.length && `Daily change unavailable · ${missingChanges.join(', ')}`,
    ].filter(Boolean).join('\n') : '';
    return {
        realized,
        unrealized: covered ? subtotal : (closed ? closedTotal : null),
        eligible: covered > 0,
        coverageTitle,
        delayedTitle: delayed.join('\n'),
    };
}
