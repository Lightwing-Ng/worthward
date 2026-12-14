/**
 * Historical daily chart valuation from the existing account-level lot replay.
 *
 * Code version: v1.0.0
 * - Added: Reuse day-end positions without storing lots or replaying on pointer movement.
 */

function lastPositionOnOrBefore(history, date) {
    let low = 0;
    let high = history.length;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (history[middle].date <= date) low = middle + 1;
        else high = middle;
    }
    return history[low - 1];
}

function valuePositions(runtime, histories, date, prices, timeline) {
    const positions = [];
    for (const [ticker, scopes] of histories) {
        const states = [];
        for (const history of scopes.values()) {
            const state = lastPositionOnOrBefore(history, date);
            if (state) states.push(state);
        }
        if (!states.length) continue;
        const position = runtime.aggregateInvestmentScopedPositionStates(
            states, ticker, runtime.getTickerQuoteCurrency,
        );
        if (!position.hasOpenPosition) continue;
        const {averagePrice, shares} = position;
        const price = runtime.isSyntheticCashEquivalentTicker(ticker) ? 1 : prices[ticker];
        if (!Number.isFinite(averagePrice) || !Number.isFinite(price) || price <= 0
            || runtime.isInvestmentAggregateSecurityTransferPnlUnavailable(ticker)) return null;
        const currency = runtime.getTickerQuoteCurrency(ticker);
        const convert = (amount) => runtime.convertAmountToBaseCurrency(
            amount, currency, date, timeline, timeline.baseCurrency,
        );
        const marketValue = convert(shares * price);
        const unrealizedPnl = convert((price - averagePrice) * shares);
        if (!Number.isFinite(marketValue) || !Number.isFinite(unrealizedPnl)) return null;
        positions.push({marketValue, unrealizedPnl});
    }
    // Keep the summary's addition order, including fractional currency amounts.
    positions.sort((a, b) => Math.abs(b.marketValue) - Math.abs(a.marketValue));
    return positions.reduce((sum, position) => sum + position.unrealizedPnl, 0);
}

export function createInvestmentDailyPositions(runtime) {
    if (!runtime.buildInvestmentDailyRealizedLookup) return null;
    const histories = new Map();
    let safeFrom = '';
    let positionFx;
    let closeIndex;
    function begin(rows, replayOrder, hints, fx, tickerPriceIndex) {
        const ranked = rows.filter((row) => Number.isInteger(row?.[replayOrder])).length;
        // A partial ranking moves rows between slots when a day is removed.
        if (ranked && ranked !== rows.length) return;
        positionFx = fx;
        closeIndex = tickerPriceIndex;
        // Later fills can change earlier split factors, including trades that
        // precede the first close. Replay those prefixes with their own evidence.
        for (const key of hints.keys()) {
            const date = key.slice(key.lastIndexOf('|') + 1);
            if (date > safeFrom) safeFrom = date;
        }
    }

    function record(date, ticker, key, state) {
        if (!positionFx) return;
        if (!date) {
            positionFx = null;
            return;
        }
        if (!histories.has(ticker)) histories.set(ticker, new Map());
        const scopes = histories.get(ticker);
        if (!scopes.has(key)) scopes.set(key, []);
        const history = scopes.get(key);
        const previous = history.at(-1);
        // Some brokers order fills across posting days. Once a future fill has
        // entered this scope, its intermediate state cannot stand for that prefix.
        if (previous && date < previous.date) {
            date = previous.date;
            if (date > safeFrom) safeFrom = date;
        }
        if (previous?.date === date) history.pop();
        const {shares, totalCost, costBasisStatus, lotScope} = state;
        history.push({date, shares, totalCost, costBasisStatus, lotScope});
    }

    function build(transactions, cashFx) {
        if (!positionFx) return null;
        const extraRealized = runtime.buildInvestmentDailyRealizedLookup(transactions, cashFx);
        const {investmentRawTransactionsCache: rows, investmentTickerClosePricesCache: closes} = runtime.state;
        const method = runtime.getInvestmentCostBasisMethod?.();
        const brokers = globalThis.window?.WORTHWARD_INVESTMENT_DATA?.broker_summaries;
        return (point, date, getPrices) => {
            if (!date || date < safeFrom || point.is_intraday_equity
                || rows !== runtime.state.investmentRawTransactionsCache
                || closes !== runtime.state.investmentTickerClosePricesCache
                || method !== runtime.getInvestmentCostBasisMethod?.()
                || brokers !== globalThis.window?.WORTHWARD_INVESTMENT_DATA?.broker_summaries
                || positionFx.baseCurrency !== runtime.getInvestmentBaseCurrency()) return undefined;
            const extra = extraRealized(date);
            if (extra === undefined) return undefined;
            runtime.state.investmentChartPnlTickerPriceIndex = closeIndex;
            const unrealizedPnl = valuePositions(runtime, histories, date, getPrices(point), positionFx);
            return {extra, unrealizedPnl};
        };
    }
    return {begin, record, build};
}
