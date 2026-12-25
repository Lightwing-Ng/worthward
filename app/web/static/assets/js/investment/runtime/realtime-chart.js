/**
 * Realtime session, quote, and chart synchronization.
 *
 * Code version: v1.6.2
 * - Changed: Holdings owns daily quote coverage and the corresponding subtotal together.
 * - Changed: Scope refreshes to requested rows and keep the latest verified overnight valuation on retry.
 * - Changed: Verify provider observations before showing live prices and chart markers.
 * - Fixed: Poll open positions first and avoid concurrent broker quote batches.
 * - Changed: Value the table and chart from the same quote batch.
 * - Fixed: US overnight quotes expire without changing the Holdings price baseline.
 * - Fixed: Transfer binding refreshes replace and clear carried lot allocations.
 * - Fixed: Daily equity retains closing observations and uses one eligible extended-hours endpoint.
 * - Changed: Holdings remembers the portfolio overview disclosure and restores legacy Overview visits.
 * - Fixed: Missing current cash remains unavailable during realtime quote updates.
 * - Changed: Equity axis ticks now use the one shared tick-selection owner
 *   instead of an independent copy of the same algorithm.
 * - Fixed: An unavailable current Holdings NAV stays unavailable in realtime
 *   chart points instead of being coerced to numeric zero.
 * - Changed: Binding response now applies broker_summaries to refresh
 *   the authoritative cash snapshot without requiring a full page reload.
 */

function createMarketClockFormatter(timeZone) {
    return new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    });
}

const NEW_YORK_CLOCK_FORMATTER = createMarketClockFormatter('America/New_York');
const HONG_KONG_CLOCK_FORMATTER = createMarketClockFormatter('Asia/Hong_Kong');

const MAX_LIVE_AGE_SECONDS = 180;
const usQuoteSources = new Map([
    ['longbridge', 'Longbridge'], ['yfinance', 'Yahoo Finance'], ['yahoo_chart', 'Yahoo Chart'],
]);
const usQuoteStatuses = new Map([
    ['live', 'Live'], ['delayed', 'Delayed'], ['last_available', 'Last available'],
    ['market_closed', 'Market closed'], ['unavailable', 'Quote unavailable'],
]);
const quoteDayFormatter = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});

function translateQuoteLabel(text) {
    const language = globalThis.window?.WORTHWARD_APP?.language;
    if (!language?.code || language.code === 'en') return text;
    return language.translations?.find((row) => row.en === text)?.[language.code] || text;
}

export function createInvestmentRealtimeChartRuntime(runtime) {
const overnightPriceTickers = new Set();
let quoteExpiryTimer = 0;
let sessionRequestSerial = 0;

function normalizeInvestmentView(value) {
        const normalized = String(value || '').trim().toLowerCase();
        return normalized === 'chart' || runtime.INVESTMENT_VIEW_ORDER.includes(normalized) ? normalized : 'holdings';
    }

function stopInvestmentRealtimeQuotePolling() {
        if (quoteExpiryTimer) window.clearTimeout(quoteExpiryTimer);
        quoteExpiryTimer = 0;
        runtime.investmentRealtimeQuotePoller.stop();
    }

function getInvestmentRealtimeQuoteEndpoint() {
        return window.WORTHWARD_APP?.endpoints?.investmentRealtimeQuotes || '/api/investment/realtime-quotes';
    }

function getInvestmentMarketSessionEndpoint() {
        return window.WORTHWARD_APP?.endpoints?.investmentMarketSession || '/api/market-session/us-equity';
    }

function getSafeInvestmentMarketSessionState() {
        return (runtime.state.investmentMarketSessionState && typeof runtime.state.investmentMarketSessionState === 'object') ? runtime.state.investmentMarketSessionState : null;
    }

function isInvestmentOverviewHighPrecisionEquityRange(range = runtime.state.selectedInvestmentEquityRange) {
        const normalizedRange = runtime.normalizeInvestmentEquityRange(range);
        return normalizedRange === '1w' || normalizedRange === '1m';
    }

function getInvestmentOverviewIntradayDayCount(range = runtime.state.selectedInvestmentEquityRange) {
        const normalizedRange = runtime.normalizeInvestmentEquityRange(range);
        return runtime.INVESTMENT_OVERVIEW_INTRADAY_DAY_COUNTS[normalizedRange] || 0;
    }

function hasFreshInvestmentSession() {
        const now = Date.now();
        const boundary = Date.parse(getSafeInvestmentMarketSessionState()?.next_status_change_at);
        return now - runtime.state.investmentMarketSessionStateLoadedAt <= runtime.INVESTMENT_MARKET_SESSION_TTL_MS
            && !(boundary <= now);
    }

function refreshInvestmentMarketSessionState({
        force = false,
        signal,
        dayCount = runtime.INVESTMENT_OVERVIEW_INTRADAY_DAY_COUNTS['1w'],
    } = {}) {
        const requestedDayCount = Math.max(1, Math.min(365, Number(dayCount) || runtime.INVESTMENT_OVERVIEW_INTRADAY_DAY_COUNTS['1w']));
        if (!force && hasFreshInvestmentSession() && runtime.state.investmentMarketSessionStateRequest === null && runtime.state.investmentMarketSessionStateDayCount >= requestedDayCount) {
            return Promise.resolve(runtime.state.investmentMarketSessionState);
        }
        if (!signal && runtime.state.investmentMarketSessionStateRequest && runtime.state.investmentMarketSessionStateRequestDayCount === requestedDayCount) {
            return runtime.state.investmentMarketSessionStateRequest;
        }
        const sessionEndpoint = getInvestmentMarketSessionEndpoint();
        const resolvedEndpoint = `${sessionEndpoint}?day_count=${encodeURIComponent(String(requestedDayCount))}`;
        const serial = ++sessionRequestSerial;
        const obsolete = () => signal?.aborted || serial !== sessionRequestSerial;

        runtime.state.investmentMarketSessionStateRequest = (async () => {
            try {
                const timeout = AbortSignal.timeout?.(10_000);
                const response = await fetch(resolvedEndpoint, runtime.buildInvestmentRequestOptions({
                    signal: signal && timeout && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout || signal,
                }));
                const payload = await response.json().catch(() => ({}));
                if (obsolete()) return getSafeInvestmentMarketSessionState();
                if (!response.ok || !payload?.success) {
                    throw new Error(payload?.error || 'Unable to read US equity market session state.');
                }
                const safePayload = (payload && typeof payload === 'object') ? payload : {};
                runtime.state.investmentMarketSessionState = {
                    market: String(safePayload.market || '').trim() || 'us_equity',
                    session: String(safePayload.session || '').trim().toLowerCase() || 'off',
                    is_trading_day: Boolean(safePayload.is_trading_day),
                    is_early_close: Boolean(safePayload.is_early_close),
                    is_realtime_allowed: Boolean(safePayload.is_realtime_allowed),
                    session_date: String(safePayload.session_date || '').trim(),
                    as_of: String(safePayload.as_of || '').trim(),
                    next_status_change_at: String(safePayload.next_status_change_at || '').trim(),
                    exchange_overnight_phase: String(safePayload.exchange_overnight_phase || '').trim(),
                    regular_close: String(safePayload.regular_close || '').trim(),
                    postmarket_close: String(safePayload.postmarket_close || '').trim(),
                    early_close_trading_days: Array.isArray(safePayload.early_close_trading_days)
                        ? safePayload.early_close_trading_days.map(runtime.normalizeLedgerDate).filter(Boolean)
                        : [],
                    trading_days: Array.isArray(safePayload.trading_days)
                        ? [...new Set(safePayload.trading_days)]
                            .map((dayKey) => runtime.normalizeLedgerDate(dayKey))
                            .filter(Boolean)
                        : [],
                };
                runtime.state.investmentMarketSessionStateDayCount = requestedDayCount;
                runtime.state.investmentMarketSessionStateLoadedAt = Date.now();
            } catch (error) {
                if (obsolete()) return getSafeInvestmentMarketSessionState();
                if (!hasFreshInvestmentSession() || !runtime.state.investmentMarketSessionState) {
                    runtime.state.investmentMarketSessionState = {
                        market: 'us_equity',
                        session: 'unavailable',
                        is_trading_day: false,
                        is_early_close: false,
                        is_realtime_allowed: false,
                        session_date: '',
                        as_of: '',
                        trading_days: [],
                    };
                    runtime.state.investmentMarketSessionStateLoadedAt = Date.now();
                } else {
                    console.warn('Unable to refresh US equity session state', error);
                }
            } finally {
                if (serial === sessionRequestSerial) {
                    runtime.state.investmentMarketSessionStateRequest = null;
                    runtime.state.investmentMarketSessionStateRequestDayCount = 0;
                }
            }
            runtime.syncInvestmentHoldingsLiveBadgeVisibility();
            return runtime.state.investmentMarketSessionState;
        })();
        runtime.state.investmentMarketSessionStateRequestDayCount = requestedDayCount;
        return runtime.state.investmentMarketSessionStateRequest;
    }

function getCachedInvestmentMarketSessionState() {
        if (!hasFreshInvestmentSession()) {
            void refreshInvestmentMarketSessionState();
        }
        return getSafeInvestmentMarketSessionState();
    }

function shouldShowInvestmentRealtimePulse(session) {
        return ['overnight', 'pre', 'intraday', 'post'].includes(String(session || '').trim().toLowerCase());
    }

function getInvestmentNewYorkClockParts(date = new Date()) {
        const parts = NEW_YORK_CLOCK_FORMATTER.formatToParts(date).reduce((nextParts, part) => {
            nextParts[part.type] = part.value;
            return nextParts;
        }, {});
        return {
            dateKey: `${parts.year || ''}-${parts.month || ''}-${parts.day || ''}`,
            weekday: String(parts.weekday || ''),
            hour: Number(parts.hour),
            minute: Number(parts.minute),
        };
    }

function getInvestmentRealtimeClockSession(date = new Date()) {
        const clock = getInvestmentNewYorkClockParts(date);
        const session = runtime.classifyInvestmentUsRealtimeSession(clock);
        const calendar = getSafeInvestmentMarketSessionState();
        if (!calendar?.is_early_close || calendar.session_date !== clock.dateKey) return session;
        if (session !== 'intraday' && session !== 'post') return session;
        const minute = formatInvestmentClockMinute(clock);
        if (minute >= (calendar.postmarket_close || '17:00')) return 'off';
        if (minute >= (calendar.regular_close || '13:00')) return 'post';
        return session;
    }

function shouldRunInvestmentRealtimeQuotes() {
        const usSessionState = getCachedInvestmentMarketSessionState();
        if (usSessionState?.is_realtime_allowed) {
            return true;
        }
        if (usSessionState?.session === 'unavailable') return true;
        if (usSessionState && usSessionState.session !== 'off' && usSessionState.session !== 'post') {
            return false;
        }
        return (
            shouldShowInvestmentRealtimePulse(getInvestmentHongKongClockSession())
            && portfolioHasOpenHongKongHoldings()
        );
    }

function isInvestmentOverviewIntradayEquityRange(range = runtime.state.selectedInvestmentEquityRange) {
        return isInvestmentOverviewHighPrecisionEquityRange(range);
    }

function isInvestmentDailyEquityLiveRange(range = runtime.state.selectedInvestmentEquityRange) {
        return !isInvestmentOverviewIntradayEquityRange(range);
    }

function getInvestmentLiveSessionDateKey() {
        const sessionState = getCachedInvestmentMarketSessionState();
        if (sessionState?.is_realtime_allowed) {
            return sessionState.session_date || getInvestmentNewYorkClockParts().dateKey;
        }
        if (
            shouldShowInvestmentRealtimePulse(getInvestmentHongKongClockSession())
            && portfolioHasOpenHongKongHoldings()
        ) {
            return getInvestmentHongKongClockParts().dateKey;
        }
        return '';
    }

function getInvestmentDailyEquityLiveSessionDateKey() {
        return isInvestmentDailyEquityLiveRange()
            ? getInvestmentLiveSessionDateKey()
            : '';
    }

function findInvestmentChartPointIndexForLedgerDate(chartPoints = [], ledgerDate = '') {
        const normalizedLedgerDate = runtime.normalizeLedgerDate(ledgerDate);
        if (!normalizedLedgerDate || !Array.isArray(chartPoints)) return -1;
        for (let index = chartPoints.length - 1; index >= 0; index -= 1) {
            if (runtime.normalizeLedgerDate(chartPoints[index]?.date) === normalizedLedgerDate) {
                return index;
            }
        }
        return -1;
    }

function shouldPreferInvestmentChartPoint(candidate, incumbent) {
        if (candidate?.is_realtime && !incumbent?.is_realtime) return true;
        if (!candidate?.is_realtime && incumbent?.is_realtime) return false;
        return true;
    }

function dedupeInvestmentChartPointsByLedgerDate(chartPoints = []) {
        if (!Array.isArray(chartPoints) || !chartPoints.length) return [];
        return chartPoints.reduce((dedupedPoints, point) => {
            const ledgerDate = runtime.normalizeLedgerDate(point?.date);
            if (!ledgerDate) {
                dedupedPoints.push(point);
                return dedupedPoints;
            }
            const previousPoint = dedupedPoints[dedupedPoints.length - 1];
            const previousLedgerDate = runtime.normalizeLedgerDate(previousPoint?.date);
            if (previousLedgerDate === ledgerDate && !point?.is_extended_session_equity) {
                dedupedPoints[dedupedPoints.length - 1] = shouldPreferInvestmentChartPoint(point, previousPoint)
                    ? point
                    : previousPoint;
                return dedupedPoints;
            }
            dedupedPoints.push(point);
            return dedupedPoints;
        }, []);
    }

function getInvestmentEquityChartInputPoints(fallbackChartPoints = []) {
        const fallback = Array.isArray(fallbackChartPoints) ? fallbackChartPoints : [];
        if (!isInvestmentDailyEquityLiveRange()) return fallback;
        if (Array.isArray(runtime.state.investmentChartPointsCache) && runtime.state.investmentChartPointsCache.length) {
            return [...runtime.state.investmentChartPointsCache];
        }
        if (Array.isArray(runtime.state.investmentBaseChartPointsCache) && runtime.state.investmentBaseChartPointsCache.length) {
            return [...runtime.state.investmentBaseChartPointsCache];
        }
        return fallback;
    }

function buildInvestmentAxisTickIndexes(labels = [], rawDates = [], plotWidth = 0, parseRawDate = null) {
        const normalizedLabels = Array.isArray(labels) ? labels : [];
        if (!normalizedLabels.length) return [];
        const tickIndexes = Array.from(buildInvestmentEquityTickIndexSet(normalizedLabels.length, plotWidth))
            .sort((left, right) => left - right);
        const seenLedgerDates = new Set();
        return tickIndexes.filter((index) => {
            const rawDate = Array.isArray(rawDates) && rawDates[index] !== undefined
                ? rawDates[index]
                : normalizedLabels[index];
            const ledgerDate = runtime.normalizeLedgerDate(rawDate);
            if (!ledgerDate || seenLedgerDates.has(ledgerDate)) return false;
            seenLedgerDates.add(ledgerDate);
            return true;
        });
    }

// `chart-axis-utils.js` owns the one tick-selection algorithm shared by every
// chart. base.html loads it as a classic script before this deferred module.
function buildInvestmentEquityTickIndexSet(count, plotWidth) {
        return window.WORTHWARD_CHART_AXIS.buildTickIndexSet(count, plotWidth);
    }

function getInvestmentRealtimeQuoteDateKey(quote) {
        const sessionDate = String(quote?.session_date || '').trim();
        if (sessionDate) return runtime.normalizeLedgerDate(sessionDate);
        const match = String(quote?.timestamp || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
        return match ? `${match[1]}-${match[2]}-${match[3]}` : '';
    }

function isInvestmentHongKongTicker(ticker) {
        return String(runtime.normalizeInvestmentTicker(ticker) || '').endsWith('.HK');
    }

function getInvestmentQuoteMarket(quote, ticker = quote?.ticker) {
        const quoteMarket = String(quote?.market || '').trim().toUpperCase();
        if (quoteMarket) return quoteMarket;
        return isInvestmentHongKongTicker(ticker) ? 'HK' : 'US';
    }

function getInvestmentHongKongClockParts(date = new Date()) {
        const parts = HONG_KONG_CLOCK_FORMATTER.formatToParts(date).reduce((nextParts, part) => {
            nextParts[part.type] = part.value;
            return nextParts;
        }, {});
        return {
            dateKey: `${parts.year || ''}-${parts.month || ''}-${parts.day || ''}`,
            weekday: String(parts.weekday || ''),
            hour: Number(parts.hour),
            minute: Number(parts.minute),
        };
    }

function getInvestmentHongKongClockSession(date = new Date()) {
        const { weekday, hour, minute } = getInvestmentHongKongClockParts(date);
        if (weekday === 'Sat' || weekday === 'Sun' || !Number.isFinite(hour) || !Number.isFinite(minute)) {
            return 'off';
        }
        const totalMinutes = (hour * 60) + minute;
        const morningOpenMinutes = (9 * 60) + 30;
        const morningCloseMinutes = 12 * 60;
        const afternoonOpenMinutes = 13 * 60;
        const afternoonCloseMinutes = 16 * 60;
        if (totalMinutes >= morningOpenMinutes && totalMinutes < morningCloseMinutes) return 'intraday';
        if (totalMinutes >= afternoonOpenMinutes && totalMinutes < afternoonCloseMinutes) return 'intraday';
        return 'off';
    }

function shouldShowInvestmentHoldingLiveBadge(ticker) {
        const normalizedTicker = runtime.normalizeInvestmentTicker(ticker);
        if (!normalizedTicker) return false;
        if (isInvestmentHongKongTicker(normalizedTicker)) {
            return shouldShowInvestmentRealtimePulse(getInvestmentHongKongClockSession());
        }
        return shouldUseInvestmentUsRealtimeQuote(getInvestmentRealtimeQuoteForTicker(normalizedTicker));
    }

function getInvestmentHoldingDailyBadge(ticker) {
        if (shouldShowInvestmentHoldingLiveBadge(ticker)) return {eligible: true};
        const quote = getInvestmentRealtimeQuoteForTicker(ticker);
        // Only a timestamped observation in this active session can supply a
        // delayed daily change. Never promote it to a live marker or pulse.
        if (!quote?.observed_at || getInvestmentQuoteMarket(quote) !== 'US') return {eligible: false};
        const observation = getInvestmentUsObservation(quote);
        const calendar = getSafeInvestmentMarketSessionState();
        if (getInvestmentUsQuoteStatus(quote, observation) !== 'delayed'
            || !isInvestmentUsObservationInSession(quote, observation, calendar)) return {eligible: false};
        return {eligible: true, delayedTitle: getInvestmentQuotePresentation(ticker).title};
    }

function shiftInvestmentCalendarDateKey(dateKey, dayDelta = 0) {
        const normalizedDateKey = runtime.normalizeLedgerDate(dateKey);
        if (!normalizedDateKey || !Number.isFinite(Number(dayDelta))) return '';
        const [year, month, day] = normalizedDateKey.split('-').map((value) => Number(value));
        if (![year, month, day].every(Number.isFinite)) return '';
        const shifted = new Date(Date.UTC(year, month - 1, day + Number(dayDelta)));
        const shiftedYear = shifted.getUTCFullYear();
        const shiftedMonth = String(shifted.getUTCMonth() + 1).padStart(2, '0');
        const shiftedDay = String(shifted.getUTCDate()).padStart(2, '0');
        return `${shiftedYear}-${shiftedMonth}-${shiftedDay}`;
    }

function isInvestmentUsOvernightQuote(quote) {
        return getInvestmentQuoteMarket(quote) === 'US'
            && String(quote?.session || '').trim().toLowerCase() === 'overnight';
    }

function formatInvestmentClockMinute(clock) {
        return `${String(clock.hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')}`;
    }

function getInvestmentUsObservation(quote) {
        const timestamp = String(quote.timestamp || '').trim();
        if (!/^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/.test(timestamp)) return null;
        const now = new Date();
        let observed;
        if (Object.hasOwn(quote, 'observed_at') || Object.hasOwn(quote, 'status')) {
            const iso = String(quote.observed_at || '').trim();
            if (!/(Z|[+-]\d\d:\d\d)$/.test(iso)) return null;
            observed = new Date(iso);
        } else {
            // Legacy timestamps are New York minutes. Use the earliest possible second.
            const clock = getInvestmentNewYorkClockParts(now);
            const localNow = Date.parse(`${clock.dateKey}T${formatInvestmentClockMinute(clock)}:00Z`);
            const minute = Date.parse(`${timestamp.replace(' ', 'T')}:00Z`);
            observed = new Date(Math.floor(now.getTime() / 60000) * 60000 + minute - localNow);
        }
        if (!Number.isFinite(observed.getTime())) return null;
        const local = getInvestmentNewYorkClockParts(observed);
        if (timestamp !== `${local.dateKey} ${formatInvestmentClockMinute(local)}`) return null;
        const tradingDate = local.hour >= 20 ? shiftInvestmentCalendarDateKey(local.dateKey, 1) : local.dateKey;
        return {local, tradingDate, observed, age: (now - observed) / 1000};
    }

function isInvestmentUsObservationInSession(quote, observation, calendar) {
        return Boolean(calendar?.is_realtime_allowed && observation
            && !(Date.parse(calendar.next_status_change_at) <= Date.now())
            && usQuoteSources.has(quote.source)
            && observation.age >= 0
            && getInvestmentRealtimeQuoteDateKey(quote) === observation.tradingDate
            && calendar.session_date === observation.tradingDate
            && calendar.session === quote.session
            && getInvestmentRealtimeClockSession() === quote.session
            && getInvestmentRealtimeClockSession(observation.observed) === quote.session);
    }

function getInvestmentUsQuoteStatus(quote, observation = quote && getInvestmentUsObservation(quote)) {
        if (!quote || quote.status === 'unavailable') return 'unavailable';
        if (quote.missing) return 'last_available';
        if (quote.status && quote.status !== 'live') {
            return usQuoteStatuses.has(quote.status) ? quote.status : 'last_available';
        }
        const calendar = getSafeInvestmentMarketSessionState();
        if (!calendar?.is_realtime_allowed) return calendar?.session === 'off' ? 'market_closed' : 'last_available';
        if (!isInvestmentUsObservationInSession(quote, observation, calendar)) return 'last_available';
        const {age, local} = observation;
        if (age > MAX_LIVE_AGE_SECONDS || Number(quote.age_seconds) > MAX_LIVE_AGE_SECONDS
            || (calendar.exchange_overnight_phase === 'exchange_session' && local.hour === 20)) return 'delayed';
        return 'live';
    }

function getInvestmentQuotePresentation(ticker) {
        if (!ticker || isInvestmentHongKongTicker(ticker)) return null;
        const quote = getInvestmentRealtimeQuoteForTicker(ticker);
        const observation = quote && getInvestmentUsObservation(quote);
        const status = getInvestmentUsQuoteStatus(quote, observation);
        const parts = [translateQuoteLabel(usQuoteStatuses.get(status))];
        if (quote) {
            const phase = getSafeInvestmentMarketSessionState()?.exchange_overnight_phase;
            const beforeExchange = observation?.local.hour === 20
                && ['pre_exchange', 'exchange_session'].includes(phase);
            const session = {
                pre: 'Pre-market', intraday: 'Regular session', post: 'Post-market',
                overnight: beforeExchange ? 'Overnight price before exchange open' : 'Overnight',
            }[quote.session];
            parts.push(usQuoteSources.get(quote.source), translateQuoteLabel(session));
            if (observation) {
                const {local, observed} = observation;
                const day = quoteDayFormatter.format(new Date(local.dateKey));
                const seconds = quote.observed_at ? `:${String(observed.getUTCSeconds()).padStart(2, '0')}` : '';
                parts.push(`${day} ${formatInvestmentClockMinute(local)}${seconds} ET`);
            } else {
                parts.push(translateQuoteLabel('Observation time unavailable'));
            }
            if (quote.missing) parts.push(translateQuoteLabel('Latest refresh unavailable'));
        }
        return {status, title: parts.filter(Boolean).join(' · ')};
    }

function shouldUseInvestmentUsRealtimeQuote(quote) {
        return getInvestmentUsQuoteStatus(quote) === 'live';
    }

function shouldApplyInvestmentRealtimePriceForHoldings(quote) {
        if (getInvestmentQuoteMarket(quote) !== 'US') return shouldUseInvestmentRealtimeQuote(quote);
        if (quote.status === 'unavailable') return false;
        const observation = getInvestmentUsObservation(quote);
        const session = getSafeInvestmentMarketSessionState();
        if (!observation && (quote.status || quote.observed_at || quote.session === 'overnight')) return false;
        if (observation && (observation.age < 0 || observation.tradingDate !== getInvestmentRealtimeQuoteDateKey(quote))) {
            return false;
        }
        if (quote.status === 'market_closed' || quote.status === 'last_available') return true;
        if (session?.session === 'off' && ['intraday', 'post'].includes(quote.session)) return true;
        if (session?.session === 'overnight' && quote.session === 'post') return true;
        return quote.session === session?.session && getInvestmentRealtimeQuoteDateKey(quote) === session?.session_date;
    }

function shouldUseInvestmentHongKongRealtimeQuote(quote) {
        const currentDateKey = getInvestmentHongKongClockParts().dateKey;
        const quoteDateKey = getInvestmentRealtimeQuoteDateKey(quote);
        const activeSession = getInvestmentHongKongClockSession();
        const quoteSession = String(quote?.session || '').trim().toLowerCase();
        return (
            shouldShowInvestmentRealtimePulse(activeSession)
            && shouldShowInvestmentRealtimePulse(quoteSession)
            && quoteSession === activeSession
            && Boolean(currentDateKey)
            && quoteDateKey === currentDateKey
        );
    }

function shouldUseInvestmentRealtimeQuote(quote) {
        const ticker = runtime.normalizeInvestmentTicker(quote?.ticker);
        const market = getInvestmentQuoteMarket(quote, ticker);
        if (market === 'HK') {
            return shouldUseInvestmentHongKongRealtimeQuote(quote);
        }
        return shouldUseInvestmentUsRealtimeQuote(quote);
    }

function portfolioHasOpenHongKongHoldings() {
        const latestSnapshot = Array.isArray(runtime.state.investmentProcessedTransactionsCache) && runtime.state.investmentProcessedTransactionsCache.length
            ? runtime.state.investmentProcessedTransactionsCache[runtime.state.investmentProcessedTransactionsCache.length - 1]
            : null;
        const holdings = latestSnapshot?.aggregate_holdings || latestSnapshot?.holdings || {};
        return Object.keys(holdings).some((ticker) => {
            const normalizedTicker = runtime.normalizeInvestmentTicker(ticker);
            const quantity = Number(holdings[ticker]);
            return (
                isInvestmentHongKongTicker(normalizedTicker)
                && Number.isFinite(quantity)
                && Math.abs(quantity) > 1e-9
            );
        });
    }

function getInvestmentRealtimeTickersFromSnapshot(snapshot) {
        const holdings = snapshot?.aggregate_holdings || snapshot?.holdings || {};
        const moneyMarketTickers = runtime.getMoneyMarketTickerSet();
        return Array.from(new Set(
            Object.entries(holdings)
                .filter(([ticker, quantity]) => {
                    const normalizedTicker = runtime.normalizeInvestmentTicker(ticker);
                    const numericQuantity = Number(quantity);
                    return (
                        normalizedTicker
                        && !runtime.isForexPairTicker(normalizedTicker)
                        && !moneyMarketTickers.has(normalizedTicker)
                        && Number.isFinite(numericQuantity)
                        && Math.abs(numericQuantity) > 1e-9
                    );
                })
                .map(([ticker]) => runtime.normalizeInvestmentTicker(ticker)),
        ));
    }

async function requestInvestmentRealtimeQuotes(tickers = [], {signal, refresh = false} = {}) {
        const normalizedTickers = Array.from(new Set(
            (Array.isArray(tickers) ? tickers : [])
                .map((ticker) => runtime.normalizeInvestmentTicker(ticker))
                .filter(Boolean),
        ));
        if (!normalizedTickers.length) return [];
        // Keep GET URLs bounded without starting competing broker sessions for one poll.
        const BATCH_SIZE = 64;
        const quotes = [];
        for (let i = 0; i < normalizedTickers.length; i += BATCH_SIZE) {
            if (signal?.aborted) break;
            const params = new URLSearchParams();
            for (const ticker of normalizedTickers.slice(i, i + BATCH_SIZE)) {
                params.append('ticker', ticker);
            }
            if (refresh) params.set('refresh', '1');
            try {
                const timeout = AbortSignal.timeout?.(30_000);
                const batchSignal = signal && timeout && AbortSignal.any
                    ? AbortSignal.any([signal, timeout]) : timeout || signal;
                const response = await fetch(
                    `${getInvestmentRealtimeQuoteEndpoint()}?${params.toString()}`,
                    runtime.buildInvestmentRequestOptions({signal: batchSignal}),
                );
                const payload = await response.json().catch(() => ({}));
                if (response.ok && Array.isArray(payload?.quotes)) {
                    const missing = new Set(payload.missing_tickers || []);
                    quotes.push(...payload.quotes.filter((quote) => !missing.has(quote?.ticker)));
                }
            } catch (err) {
                if (runtime.isLifecycleInterruptedFetch(err)) throw err;
            }
        }
        return quotes;
    }

function restoreInvestmentOvernightPrices(latestPrices, requested) {
        const livePrices = runtime.state.investmentLatestPricesCache;
        const basePrices = runtime.state.investmentBaseLatestPricesCache;
        let restored = false;
        for (const ticker of overnightPriceTickers) {
            if (requested && !requested.has(ticker)) continue;
            if (runtime.investmentRealtimeQuotesByTicker.get(ticker)?.missing) continue;
            if (Object.hasOwn(basePrices, ticker)) {
                livePrices[ticker] = basePrices[ticker];
                latestPrices[ticker] = basePrices[ticker];
            } else {
                delete livePrices[ticker];
                delete latestPrices[ticker];
            }
            overnightPriceTickers.delete(ticker);
            restored = true;
        }
        return restored;
    }

function applyInvestmentSessionRealtimePrices(latestPrices, quotes = [], requested) {
        const safeLatestPrices = latestPrices && typeof latestPrices === 'object' ? latestPrices : {};
        restoreInvestmentOvernightPrices(safeLatestPrices, requested);
        (Array.isArray(quotes) ? quotes : [])
            .filter((quote) => isInvestmentHoldingsRealtimeQuote(quote) && shouldApplyInvestmentRealtimePriceForHoldings(quote))
            .forEach((quote) => {
                const ticker = runtime.normalizeInvestmentTicker(quote?.ticker);
                const price = Number(quote?.price);
                safeLatestPrices[ticker] = price;
                runtime.state.investmentLatestPricesCache[ticker] = price;
                if (isInvestmentUsOvernightQuote(quote)) {
                    overnightPriceTickers.add(ticker);
                } else {
                    runtime.state.investmentBaseLatestPricesCache[ticker] = price;
                }
            });
        return safeLatestPrices;
    }

function getInvestmentEmbeddedRealtimeQuotes() {
        const quotes = window.WORTHWARD_INVESTMENT_DATA?.realtime_quotes;
        return Array.isArray(quotes) ? quotes : [];
    }

function mergeInvestmentRealtimeQuotePayloads(...quoteGroups) {
        const merged = new Map();
        quoteGroups.flat().forEach((quote) => {
            const ticker = runtime.normalizeInvestmentTicker(quote?.ticker);
            if (!ticker || !isInvestmentHoldingsRealtimeQuote(quote)) return;
            merged.set(ticker, quote);
        });
        return Array.from(merged.values());
    }

function clearInvestmentOverviewLiveEndpoint() {
        let removed = false;
        for (const [minute, entry] of runtime.investmentOverviewRealtimeLinePointsByMinute || []) {
            if (entry?.point?.is_extended_session_equity) {
                runtime.investmentOverviewRealtimeLinePointsByMinute.delete(minute);
                removed = true;
            } else if (entry?.point?.is_realtime) {
                entry.point = {...entry.point, is_realtime: false};
                removed = true;
            }
        }
        if (removed && isInvestmentOverviewIntradayEquityRange()) {
            runtime.syncInvestmentEquityChartRealtime(runtime.state.investmentBaseChartPointsCache);
        }
    }

function canRetainOvernightQuote(quote, session) {
        if (!quote.observed_at) return false;
        if (session?.session === 'overnight') return session.session_date === quote.session_date;
        // A calendar outage cannot make a quote live. The local clock can
        // still bound retention of an already verified overnight valuation.
        if (session?.session !== 'unavailable' || getInvestmentRealtimeClockSession() !== 'overnight') return false;
        const clock = getInvestmentNewYorkClockParts();
        const tradingDate = clock.hour >= 20 ? shiftInvestmentCalendarDateKey(clock.dateKey, 1) : clock.dateKey;
        return tradingDate === quote.session_date;
    }

function markMissingInvestmentQuotes(requested) {
        if (quoteExpiryTimer) window.clearTimeout(quoteExpiryTimer);
        quoteExpiryTimer = 0;
        const session = getSafeInvestmentMarketSessionState();
        for (const [ticker, quote] of runtime.investmentRealtimeQuotesByTicker) {
            if (requested && !requested.has(ticker)) continue;
            if (getInvestmentQuoteMarket(quote) !== 'US'
                || (isInvestmentUsOvernightQuote(quote) && !canRetainOvernightQuote(quote, session))) {
                runtime.investmentRealtimeQuotesByTicker.delete(ticker);
            } else {
                // A retained valuation keeps its original provenance, even after a failed request.
                quote.missing = true;
            }
        }
    }

function resetInvestmentRealtimeChartState({tickers} = {}) {
        const requested = tickers && new Set(tickers);
        markMissingInvestmentQuotes(requested);
        if (restoreInvestmentOvernightPrices(runtime.state.investmentLatestPricesCache, requested)) {
            runtime.syncInvestmentHoldingsRealtimeValues();
        }
        scheduleInvestmentQuoteExpiry();
        runtime.syncInvestmentHoldingsLiveBadgeVisibility();
        runtime.syncInvestmentStockDetailsLivePulse();
        clearInvestmentLiveChartPoint();
    }

function clearInvestmentLiveChartPoint() {
        clearInvestmentOverviewLiveEndpoint();
        if (!isInvestmentDailyEquityLiveRange()) return;
        const baseChartPoints = Array.isArray(runtime.state.investmentBaseChartPointsCache)
            ? runtime.state.investmentBaseChartPointsCache.filter((point) => point?.is_realtime !== true)
            : [];
        const hasRealtimePoint = Array.isArray(runtime.state.investmentChartPointsCache)
            && runtime.state.investmentChartPointsCache.some((point) => point?.is_realtime === true);
        if (!hasRealtimePoint || !baseChartPoints.length) return;
        runtime.state.investmentChartPointsCache = [...baseChartPoints];
        runtime.renderInvestmentHistoryTableRows(
            runtime.state.investmentProcessedTransactionsCache,
            baseChartPoints,
            { resetPage: false, scrollToTop: false },
        );
        runtime.updateInvestmentEquityChartDisplay(getInvestmentEquityChartInputPoints(baseChartPoints));
        const latestBasePoint = baseChartPoints[baseChartPoints.length - 1] || null;
        if (!latestBasePoint) return;
        runtime.renderInvestmentDummyPortfolioDonut(latestBasePoint, runtime.state.investmentDummyTickerProfiles);
        runtime.syncInvestmentDummyDonutFromInteraction();
        if (runtime.state.activeInvestmentView === 'stock_details') {
            runtime.syncInvestmentStockDetailsDonutFromInteraction();
        }
    }

function resetInvestmentRealtimeState() {
        const baseChartPoints = Array.isArray(runtime.state.investmentBaseChartPointsCache)
            ? runtime.state.investmentBaseChartPointsCache.filter((point) => point?.is_realtime !== true)
            : [];
        const hasRealtimePoint = Array.isArray(runtime.state.investmentChartPointsCache)
            && runtime.state.investmentChartPointsCache.some((point) => point?.is_realtime === true);
        const latestSnapshot = Array.isArray(runtime.state.investmentProcessedTransactionsCache) && runtime.state.investmentProcessedTransactionsCache.length
            ? runtime.state.investmentProcessedTransactionsCache[runtime.state.investmentProcessedTransactionsCache.length - 1]
            : null;
        if (!hasRealtimePoint || !baseChartPoints.length || !latestSnapshot) return;
        const baseLatestPrices = runtime.state.investmentBaseLatestPricesCache && typeof runtime.state.investmentBaseLatestPricesCache === 'object'
            ? { ...runtime.state.investmentBaseLatestPricesCache }
            : {};
        runtime.state.investmentLatestPricesCache = { ...baseLatestPrices };
        runtime.state.investmentChartPointsCache = [...baseChartPoints];
        runtime.updateDashboardWithEquity(
            runtime.state.investmentProcessedTransactionsCache,
            latestSnapshot,
            baseLatestPrices,
            runtime.state.investmentRawTransactionsCache,
            baseChartPoints,
            runtime.state.investmentTickerClosePricesCache,
            { refreshStockDetailsPanel: false },
        );
    }

function getInvestmentRealtimeOpenTickers() {
        const snapshot = runtime.state.investmentProcessedTransactionsCache?.at(-1);
        const held = new Set(getInvestmentRealtimeTickersFromSnapshot(snapshot));
        const funds = runtime.getMoneyMarketTickerSet();
        for (const summary of runtime.state.investmentTickerSummariesCache || []) {
            if (!summary.hasOpenPosition) continue;
            const ticker = runtime.normalizeInvestmentTicker(summary.ticker);
            if (ticker && !funds.has(ticker) && !runtime.isForexPairTicker(ticker)) held.add(ticker);
        }
        return [...held];
    }

function getInvestmentRealtimeHoldingsTickers() {
        const moneyMarketTickers = runtime.getMoneyMarketTickerSet();
        const available = new Set(runtime.getAvailableInvestmentStockTickers());
        const open = getInvestmentRealtimeOpenTickers().filter(ticker => available.has(ticker));
        return Array.from(new Set([...open, ...available]))
            .filter((ticker) => ticker && !runtime.isForexPairTicker(ticker) && !moneyMarketTickers.has(ticker));
    }

function isInvestmentHoldingsRealtimeQuote(quote) {
        const ticker = runtime.normalizeInvestmentTicker(quote?.ticker);
        const price = Number(quote?.price);
        return Boolean(ticker) && Number.isFinite(price) && price > 0;
    }

function scheduleInvestmentQuoteExpiry() {
        if (quoteExpiryTimer) window.clearTimeout(quoteExpiryTimer);
        quoteExpiryTimer = 0;
        if (runtime.state.investmentPageDisposed || !globalThis.window?.setTimeout) return;
        let expiresAt = Infinity;
        for (const quote of runtime.investmentRealtimeQuotesByTicker.values()) {
            if (getInvestmentQuoteMarket(quote) !== 'US') continue;
            const observation = getInvestmentUsObservation(quote);
            if (getInvestmentUsQuoteStatus(quote, observation) !== 'live') continue;
            const deadline = observation.observed.getTime() + MAX_LIVE_AGE_SECONDS * 1000 + 1;
            expiresAt = Math.min(expiresAt, deadline);
        }
        if (!Number.isFinite(expiresAt)) return;
        // Expire live indicators even when the next provider request is still in flight.
        const boundary = Date.parse(getSafeInvestmentMarketSessionState()?.next_status_change_at);
        if (boundary > Date.now()) expiresAt = Math.min(expiresAt, boundary);
        quoteExpiryTimer = window.setTimeout(refreshInvestmentQuoteFreshness, Math.max(1, expiresAt - Date.now()));
    }

function refreshInvestmentQuoteFreshness() {
        if (runtime.state.investmentPageDisposed || !runtime.investmentRealtimeQuotesByTicker.size) return;
        runtime.syncInvestmentHoldingsLiveBadgeVisibility();
        runtime.syncInvestmentStockDetailsLivePulse();
        const open = getInvestmentRealtimeOpenTickers();
        if (getSafeInvestmentMarketSessionState()?.is_realtime_allowed
            && open.some((ticker) => !isInvestmentHongKongTicker(ticker) && !shouldShowInvestmentHoldingLiveBadge(ticker))) {
            clearInvestmentLiveChartPoint();
        }
        scheduleInvestmentQuoteExpiry();
    }

function rememberInvestmentRealtimeQuotes(quotes = []) {
        (Array.isArray(quotes) ? quotes : []).forEach((quote) => {
            if (!isInvestmentHoldingsRealtimeQuote(quote)) return;
            const ticker = runtime.normalizeInvestmentTicker(quote?.ticker);
            runtime.investmentRealtimeQuotesByTicker.set(ticker, { ...quote, ticker });
        });
        scheduleInvestmentQuoteExpiry();
    }

function getInvestmentRealtimeQuoteForTicker(ticker) {
        const normalizedTicker = runtime.normalizeInvestmentTicker(ticker);
        if (!normalizedTicker) return null;
        const candidates = Array.from(new Set([
            normalizedTicker,
            ...(runtime.getInvestmentTickerStoreAliasCandidates?.(normalizedTicker) || []),
        ].map((candidate) => runtime.normalizeInvestmentTicker(candidate)).filter(Boolean)));
        return candidates
            .map((candidate) => runtime.investmentRealtimeQuotesByTicker.get(candidate))
            .find((quote) => isInvestmentHoldingsRealtimeQuote(quote)) || null;
    }

function isInvestmentChartRealtimeQuote(quote) {
        return Boolean(quote && shouldUseInvestmentRealtimeQuote(quote)
            && runtime.isRealtimeQuotePulseProviderEligible(quote));
    }

function getInvestmentStockDetailsRealtimePulseTarget(ticker) {
        const quote = getInvestmentRealtimeQuoteForTicker(ticker);
        if (!isInvestmentChartRealtimeQuote(quote)) return null;
        const price = Number(quote.price);
        if (!Number.isFinite(price) || price <= 0) return null;
        return {
            price,
            timestamp: quote.timestamp,
            dateKey: getInvestmentRealtimeQuoteDateKey(quote),
            session: String(quote.session || '').trim().toLowerCase(),
            source: String(quote.source || '').trim().toLowerCase(),
        };
    }

function buildInvestmentRealtimeTimestamp(quotes = []) {
        const timestamps = (Array.isArray(quotes) ? quotes : [])
            .map((quote) => String(quote?.timestamp || '').trim())
            .filter(Boolean)
            .sort();
        return timestamps.at(-1) || '';
    }

function buildInvestmentRealtimeChartPoints(quotes = [], batchState) {
        const baseChartPoints = Array.isArray(runtime.state.investmentBaseChartPointsCache)
            ? runtime.state.investmentBaseChartPointsCache.filter((point) => point?.is_realtime !== true)
            : [];
        if (!baseChartPoints.length || !runtime.state.investmentProcessedTransactionsCache.length) return baseChartPoints;

        const latestSnapshot = runtime.state.investmentProcessedTransactionsCache[runtime.state.investmentProcessedTransactionsCache.length - 1];
        const latestBasePoint = baseChartPoints[baseChartPoints.length - 1];
        const quoteByTicker = new Map(
            (Array.isArray(quotes) ? quotes : [])
                .map((quote) => [runtime.normalizeInvestmentTicker(quote?.ticker), quote])
                .filter(([ticker, quote]) => ticker && Number.isFinite(Number(quote?.price)))
        );
        const heldTickers = new Set(getInvestmentRealtimeTickersFromSnapshot(latestSnapshot));
        const chartQuotes = [...quoteByTicker.values()].filter((quote) => (
            heldTickers.has(runtime.normalizeInvestmentTicker(quote.ticker)) && isInvestmentChartRealtimeQuote(quote)
        ));
        if (!chartQuotes.length) return baseChartPoints;
        const usChartQuotes = chartQuotes.filter((quote) => getInvestmentQuoteMarket(quote) === 'US');
        const heldUsCount = [...heldTickers].filter((ticker) => !isInvestmentHongKongTicker(ticker)).length;
        if (usChartQuotes.length < heldUsCount && getSafeInvestmentMarketSessionState()?.is_realtime_allowed) {
            return baseChartPoints;
        }
        const endpointQuotes = usChartQuotes.length ? usChartQuotes : chartQuotes;

        const livePrices = { ...runtime.state.investmentLatestPricesCache };
        quoteByTicker.forEach((quote, ticker) => {
            const price = Number(quote?.price);
            if (Number.isFinite(price) && price > 0) {
                livePrices[ticker] = price;
            }
        });

        const baseCurrency = runtime.getInvestmentBaseCurrency();
        const fxTimeline = runtime.buildInvestmentFxRateTimeline(runtime.state.investmentProcessedTransactionsCache, baseCurrency);
        const valuationDate = runtime.normalizeLedgerDate(buildInvestmentRealtimeTimestamp(quotes))
            || runtime.normalizeLedgerDate(latestSnapshot?.date)
            || runtime.normalizeLedgerDate(latestBasePoint?.date);
        const holdings = latestSnapshot?.aggregate_holdings || latestSnapshot?.holdings || {};
        const moneyMarketTickers = runtime.getMoneyMarketTickerSet();
        let aggregateMarketValue = 0;
        const holdingsMarketValues = {};
        const holdingsQuotePrices = {};

        Object.entries(holdings).forEach(([ticker, quantity]) => {
            const normalizedTicker = runtime.normalizeInvestmentTicker(ticker);
            const numericQuantity = Number(quantity);
            if (!normalizedTicker || runtime.isForexPairTicker(normalizedTicker) || !Number.isFinite(numericQuantity)) return;
            let price = Number(livePrices[normalizedTicker]);
            if (
                moneyMarketTickers.has(normalizedTicker)
                && (!Number.isFinite(price) || price <= 0)
            ) {
                const anchoredPrice = latestSnapshot?.aggregate_money_market_anchors?.[normalizedTicker]
                    ?? latestSnapshot?.money_market_anchors?.[normalizedTicker];
                if (Number.isFinite(Number(anchoredPrice))) {
                    price = Number(anchoredPrice);
                }
            }
            if (!Number.isFinite(price) || price <= 0) return;
            const quoteCurrency = runtime.getTickerQuoteCurrency(normalizedTicker);
            const marketValue = runtime.convertAmountToBaseCurrency(
                numericQuantity * price,
                quoteCurrency,
                valuationDate,
                fxTimeline,
                baseCurrency,
            );
            holdingsMarketValues[normalizedTicker] = marketValue;
            holdingsQuotePrices[normalizedTicker] = price;
            aggregateMarketValue += marketValue;
        });

        const aggregateRunningCash = Number(latestSnapshot?.aggregate_running_cash ?? latestSnapshot?.running_cash) || 0;
        const aggregatePendingSettlementCash = Number(latestSnapshot?.aggregate_pending_settlement_cash) || 0;
        const rawAggregateDisplayCash = Number(latestSnapshot?.aggregate_display_cash);
        const aggregateDisplayCash = Number.isFinite(rawAggregateDisplayCash)
            ? rawAggregateDisplayCash
            : aggregateRunningCash + aggregatePendingSettlementCash;
        const holdingsRealtimeState = batchState === undefined
            ? runtime.getInvestmentHoldingsRealtimeState()
            : batchState;
        const realtimeHoldingsMarketValues = {};
        const realtimeHoldingsQuotePrices = { ...holdingsQuotePrices };
        (holdingsRealtimeState?.summaries || []).forEach((summary) => {
            const marketValue = Number(summary?.marketValue);
            if (!summary?.hasOpenPosition || !Number.isFinite(marketValue)) return;
            realtimeHoldingsMarketValues[summary.ticker] = marketValue;
            const lastPrice = Number(summary?.lastPrice);
            if (Number.isFinite(lastPrice) && lastPrice > 0) {
                realtimeHoldingsQuotePrices[summary.ticker] = lastPrice;
            }
        });
        const resolvedMarketValue = holdingsRealtimeState
            ? Object.values(realtimeHoldingsMarketValues).reduce(
                (sum, marketValue) => sum + marketValue,
                0,
            )
            : aggregateMarketValue;
        const resolvedDisplayCash = holdingsRealtimeState
            ? runtime.parseInvestmentOptionalNumber(holdingsRealtimeState.aggregateCash)
            : aggregateDisplayCash;
        const holdingsTotalEquity = runtime.parseInvestmentOptionalNumber(
            holdingsRealtimeState?.totalEquity,
        );
        const resolvedTotalEquity = holdingsRealtimeState
            ? holdingsTotalEquity
            : resolvedDisplayCash + resolvedMarketValue;
        const resolvedHoldingsMarketValues = holdingsRealtimeState
            ? realtimeHoldingsMarketValues
            : holdingsMarketValues;
        const resolvedHoldingsQuotePrices = holdingsRealtimeState
            ? realtimeHoldingsQuotePrices
            : holdingsQuotePrices;
        const realtimeTimestamp = buildInvestmentRealtimeTimestamp(endpointQuotes);
        const realtimeDateKey = getInvestmentLiveSessionDateKey()
            || runtime.normalizeLedgerDate(realtimeTimestamp)
            || runtime.normalizeLedgerDate(latestBasePoint?.date);
        const session = endpointQuotes[0].session;
        const isExtendedSession = usChartQuotes.length > 0 && session !== 'intraday';
        const realtimeSource = runtime.resolveRealtimeQuoteSource(endpointQuotes);
        const targetIndex = findInvestmentChartPointIndexForLedgerDate(baseChartPoints, realtimeDateKey);
        const anchorPoint = targetIndex >= 0 ? baseChartPoints[targetIndex] : (latestBasePoint || {});
        const realtimePoint = {
            ...anchorPoint,
            date: isExtendedSession ? realtimeTimestamp : realtimeDateKey || realtimeTimestamp,
            realtime_timestamp: realtimeTimestamp,
            observed_at: endpointQuotes.map((quote) => quote.observed_at).filter(Boolean).sort().at(-1) || '',
            valuation_timestamp: new Date().toISOString(),
            running_cash: aggregateRunningCash,
            aggregate_running_cash: aggregateRunningCash,
            aggregate_display_cash: resolvedDisplayCash,
            market_value: resolvedMarketValue,
            aggregate_market_value: resolvedMarketValue,
            holdings_market_values: resolvedHoldingsMarketValues,
            aggregate_holdings_market_values: resolvedHoldingsMarketValues,
            holdings_quote_prices: resolvedHoldingsQuotePrices,
            aggregate_holdings_quote_prices: resolvedHoldingsQuotePrices,
            total_equity: resolvedTotalEquity,
            aggregate_total_equity: resolvedTotalEquity,
            anchor_ledger_date: '',
            anchor_ledger_nos: [],
            cash_in_amount: 0,
            cash_out_amount: 0,
            net_transfer_amount: 0,
            cumulative_net_transfer_amount: Number(latestBasePoint?.cumulative_net_transfer_amount) || 0,
            is_trading_day: false,
            is_realtime: true,
            is_extended_session_equity: isExtendedSession,
            realtime_session: session,
            realtime_session_date: realtimeDateKey,
            realtime_source: realtimeSource,
            previous_trading_point_index: Number.isFinite(Number(anchorPoint?.previous_trading_point_index))
                ? Number(anchorPoint.previous_trading_point_index)
                : (targetIndex > 0 ? targetIndex - 1 : -1),
        };

        if (isExtendedSession) {
            return [...baseChartPoints, realtimePoint];
        }
        if (targetIndex >= 0) {
            const nextChartPoints = [...baseChartPoints];
            nextChartPoints[targetIndex] = realtimePoint;
            return dedupeInvestmentChartPointsByLedgerDate(nextChartPoints);
        }
        return dedupeInvestmentChartPointsByLedgerDate([...baseChartPoints, realtimePoint]);
    }

function applyInvestmentRealtimeQuotes(quotes = [], {tickers, secondary = false} = {}) {
        const requested = tickers && new Set(tickers);
        const liveSessionQuotes = (Array.isArray(quotes) ? quotes : []).filter(quote => {
            if (!isInvestmentHoldingsRealtimeQuote(quote)) return false;
            const ticker = runtime.normalizeInvestmentTicker(quote.ticker);
            if (requested && !requested.has(ticker)) return false;
            if (!shouldApplyInvestmentRealtimePriceForHoldings(quote)) return false;
            const previous = runtime.investmentRealtimeQuotesByTicker.get(ticker);
            return !(Date.parse(previous?.observed_at) > Date.parse(quote.observed_at));
        });
        if (!liveSessionQuotes.length && !secondary) {
            resetInvestmentRealtimeChartState({tickers});
            return;
        }
        markMissingInvestmentQuotes(requested);
        rememberInvestmentRealtimeQuotes(liveSessionQuotes);
        runtime.syncInvestmentStockDetailsLivePulse();
        applyInvestmentSessionRealtimePrices(runtime.state.investmentLatestPricesCache, liveSessionQuotes, requested);
        if (secondary) {
            runtime.syncInvestmentClosedPrices(requested);
            return;
        }
        const batchState = runtime.getInvestmentHoldingsRealtimeState();
        runtime.syncInvestmentHoldingsRealtimeValues(batchState);
        const liveChartPoints = buildInvestmentRealtimeChartPoints(liveSessionQuotes, batchState);
        if (!liveChartPoints.length) return;
        const latestRealtimePoint = [...liveChartPoints]
            .reverse()
            .find((point) => point?.is_realtime === true) || null;
        if (isInvestmentOverviewIntradayEquityRange()) {
            if (runtime.rememberInvestmentOverviewRealtimeLinePoint(latestRealtimePoint)) {
                runtime.syncInvestmentEquityChartRealtime(liveChartPoints);
                runtime.renderInvestmentDummyPortfolioDonut(latestRealtimePoint, runtime.state.investmentDummyTickerProfiles);
                runtime.syncInvestmentDummyDonutFromInteraction();
            } else {
                clearInvestmentOverviewLiveEndpoint();
            }
            return;
        }
        clearInvestmentOverviewLiveEndpoint();
        runtime.state.investmentChartPointsCache = liveChartPoints;
        runtime.renderInvestmentHistoryTableRows(
            runtime.state.investmentProcessedTransactionsCache, liveChartPoints, {reuseUnchangedRows: true},
        );
        runtime.syncInvestmentEquityChartRealtime(liveChartPoints);
        const latestLiveChartPoint = latestRealtimePoint || liveChartPoints[liveChartPoints.length - 1] || null;
        if (latestLiveChartPoint) {
            runtime.renderInvestmentDummyPortfolioDonut(latestLiveChartPoint, runtime.state.investmentDummyTickerProfiles);
            runtime.syncInvestmentDummyDonutFromInteraction();
            if (runtime.state.activeInvestmentView === 'stock_details') {
                runtime.syncInvestmentStockDetailsDonutFromInteraction();
            }
        }
    }

function scheduleInvestmentRealtimeQuotePolling() {
        runtime.investmentRealtimeQuotePoller.schedule();
    }

async function pollInvestmentRealtimeQuotes() {
        return runtime.investmentRealtimeQuotePoller.poll();
    }

function restartInvestmentRealtimeQuotePolling() {
        void runtime.investmentRealtimeQuotePoller.restart();
    }

function readInvestmentPageMemory() {
        try {
            const raw = runtime.preferenceStorage.local.getItem(runtime.INVESTMENT_PAGE_MEMORY_STORAGE_KEY);
            if (!raw) return {};
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch (_error) {
            return {};
        }
    }

function writeInvestmentPageMemory(nextMemory) {
        try {
            runtime.preferenceStorage.local.setItem(runtime.INVESTMENT_PAGE_MEMORY_STORAGE_KEY, JSON.stringify(nextMemory));
        } catch (_error) {
        }
    }

function rememberInvestmentPageState({
        view = runtime.state.activeInvestmentView || 'holdings',
        ticker = runtime.state.selectedInvestmentStockTicker || '',
        range = runtime.state.selectedInvestmentStockDetailsRange || 'max',
        equityRange = runtime.state.selectedInvestmentEquityRange || 'max',
        metricsBroker,
    } = {}) {
        const normalizedView = normalizeInvestmentView(view);
        const normalizedTicker = runtime.normalizeInvestmentTicker(ticker);
        const normalizedRange = runtime.normalizeInvestmentStockDetailsRange(range);
        const normalizedEquityRange = runtime.normalizeInvestmentEquityRange(equityRange);
        const nextUrl = runtime.buildInvestmentViewUrl(normalizedView, normalizedTicker);
        const currentMemory = readInvestmentPageMemory();
        const rawMetricsBroker = metricsBroker === undefined
            ? currentMemory.last_metrics_broker || runtime.state.investmentBrokerSummarySelectedCode
            : metricsBroker;
        const normalizedMetricsBroker = String(rawMetricsBroker || 'all').trim().toLowerCase() === 'all'
            ? 'all'
            : runtime.normalizeInvestmentBroker(rawMetricsBroker);
        writeInvestmentPageMemory({
            ...currentMemory,
            page_key: 'investment',
            page_path: '/trade/investment',
            last_used_at: new Date().toISOString(),
            last_view: normalizedView,
            last_overview_expanded: runtime.state.investmentHoldingsOverviewExpanded === true,
            last_stock_ticker: normalizedTicker,
            last_stock_details_range: normalizedRange,
            last_equity_range: normalizedEquityRange,
            last_metrics_broker: normalizedMetricsBroker,
            last_stock_details_url: normalizedView === 'stock_details' ? nextUrl : runtime.buildInvestmentViewUrl('stock_details', normalizedTicker),
        });
    }

function restoreRememberedInvestmentPageState() {
        const memory = readInvestmentPageMemory();
        const rememberedView = normalizeInvestmentView(memory.last_view);
        const rememberedTicker = runtime.normalizeInvestmentTicker(memory.last_stock_ticker || '');
        const rememberedRange = runtime.normalizeInvestmentStockDetailsRange(memory.last_stock_details_range || 'max');
        const rememberedEquityRange = runtime.normalizeInvestmentEquityRange(memory.last_equity_range || 'max');
        const rememberedMetricsBroker = String(memory.last_metrics_broker || 'all').trim().toLowerCase() === 'all'
            ? 'all'
            : runtime.normalizeInvestmentBroker(memory.last_metrics_broker);
        if (rememberedTicker) {
            runtime.state.selectedInvestmentStockTicker = rememberedTicker;
        }
        runtime.state.selectedInvestmentStockDetailsRange = rememberedRange;
        runtime.state.selectedInvestmentEquityRange = rememberedEquityRange;
        runtime.state.investmentHoldingsOverviewExpanded = typeof memory.last_overview_expanded === 'boolean'
            ? memory.last_overview_expanded
            : rememberedView === 'chart';
        runtime.state.investmentBrokerSummarySelectedCode = rememberedMetricsBroker;
        runtime.state.investmentBrokerSummarySelectionInitialized = false;
        return rememberedView === 'chart' ? 'holdings' : rememberedView;
    }

function restoreRememberedInvestmentLocation() {
        const currentHash = String(window.location.hash || '').trim();
        const currentTicker = runtime.getInvestmentLocationTicker();
        if (currentHash || currentTicker) return false;
        const memory = readInvestmentPageMemory();
        if (normalizeInvestmentView(memory.last_view || '') !== 'stock_details') return false;
        const rememberedUrl = String(memory.last_stock_details_url || '').trim();
        if (!rememberedUrl) return false;
        try {
            const parsed = new URL(rememberedUrl, window.location.origin);
            if (parsed.pathname !== window.location.pathname) return false;
            window.history.replaceState(null, '', `${parsed.pathname}${parsed.search}${parsed.hash}`);
            return true;
        } catch (_error) {
            return false;
        }
    }

function normalizeInvestmentInternalTransferBindings(rawBindings) {
        if (!rawBindings || typeof rawBindings !== 'object') return {};
        return Object.entries(rawBindings).reduce((nextBindings, [sourceKey, targetKey]) => {
            const normalizedSourceKey = String(sourceKey || '').trim();
            const normalizedTargetKey = String(targetKey || '').trim();
            if (!normalizedSourceKey || !normalizedTargetKey) return nextBindings;
            nextBindings[normalizedSourceKey] = normalizedTargetKey;
            return nextBindings;
        }, {});
    }

function normalizeInvestmentInternalTransferIgnoredSourceKeys(rawKeys) {
        const values = Array.isArray(rawKeys)
            ? rawKeys
            : (rawKeys && typeof rawKeys === 'object' ? Object.keys(rawKeys) : []);
        return Array.from(new Set(
            values
                .map((sourceKey) => String(sourceKey || '').trim())
                .filter(Boolean),
        ));
    }

function readInvestmentInternalTransferBindings() {
        return normalizeInvestmentInternalTransferBindings(
            window.WORTHWARD_INVESTMENT_DATA?.manual_internal_transfer_bindings
        );
    }

function writeInvestmentInternalTransferBindings(nextBindings) {
        const normalizedBindings = normalizeInvestmentInternalTransferBindings(nextBindings);
        if (!window.WORTHWARD_INVESTMENT_DATA || typeof window.WORTHWARD_INVESTMENT_DATA !== 'object') {
            return;
        }
        window.WORTHWARD_INVESTMENT_DATA.manual_internal_transfer_bindings = normalizedBindings;
    }

function readInvestmentInternalTransferIgnoredSourceKeys() {
        return new Set(normalizeInvestmentInternalTransferIgnoredSourceKeys(
            window.WORTHWARD_INVESTMENT_DATA?.manual_internal_transfer_ignored_source_keys,
        ));
    }

function writeInvestmentInternalTransferIgnoredSourceKeys(nextKeys) {
        if (!window.WORTHWARD_INVESTMENT_DATA || typeof window.WORTHWARD_INVESTMENT_DATA !== 'object') {
            return;
        }
        window.WORTHWARD_INVESTMENT_DATA.manual_internal_transfer_ignored_source_keys = (
            normalizeInvestmentInternalTransferIgnoredSourceKeys(nextKeys)
        );
    }

async function rememberInvestmentInternalTransferBinding(
        sourceKey,
        targetKey,
        action = 'bind',
    ) {
        const normalizedSourceKey = String(sourceKey || '').trim();
        const normalizedTargetKey = String(targetKey || '').trim();
        if (!normalizedSourceKey) throw new Error('A source transfer key is required.');
        const normalizedAction = ['bind', 'ignore', 'restore'].includes(String(action || '').trim().toLowerCase())
            ? String(action || '').trim().toLowerCase()
            : 'bind';
        const requestBody = {
            source_key: normalizedSourceKey,
            target_key: normalizedTargetKey,
        };
        if (normalizedAction !== 'bind') requestBody.action = normalizedAction;
        const response = await fetch('/api/investment/internal-transfer-binding', {
            ...runtime.buildInvestmentRequestOptions({
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(requestBody),
            }),
        });
        let payload = null;
        try {
            payload = await response.json();
        } catch (_error) {
        }
        if (!response.ok || payload?.success !== true) {
            throw new Error(
                String(payload?.error || 'The internal transfer binding could not be saved.').trim()
            );
        }
        if (payload && Object.prototype.hasOwnProperty.call(payload, 'manual_internal_transfer_bindings')) {
            writeInvestmentInternalTransferBindings(payload.manual_internal_transfer_bindings);
        }
        if (payload && Object.prototype.hasOwnProperty.call(payload, 'manual_internal_transfer_ignored_source_keys')) {
            writeInvestmentInternalTransferIgnoredSourceKeys(
                payload.manual_internal_transfer_ignored_source_keys,
            );
        }
        if (payload?.summary && window.WORTHWARD_INVESTMENT_DATA) {
            window.WORTHWARD_INVESTMENT_DATA.summary = payload.summary;
            applyInvestmentSecurityTransferBasisToTransactions(
                runtime.state.investmentRawTransactionsCache, {preserveLegacyAllocations: false},
            );
        }
        if (payload?.broker_summaries && window.WORTHWARD_INVESTMENT_DATA) {
            window.WORTHWARD_INVESTMENT_DATA.broker_summaries = payload.broker_summaries;
        }
        return payload || {success: true};
    }

function getInvestmentSecurityTransferReconciliation() {
        const summary = window.WORTHWARD_INVESTMENT_DATA?.summary;
        const reconciliation = summary?.security_transfer_reconciliation;
        return reconciliation && typeof reconciliation === 'object' ? reconciliation : {};
    }

function applyInvestmentSecurityTransferBasisToTransactions(
        transactions = [], {preserveLegacyAllocations = true} = {},
    ) {
        const reconciliation = getInvestmentSecurityTransferReconciliation();
        const basisEntries = Array.isArray(reconciliation?.transfer_basis)
            ? reconciliation.transfer_basis
            : [];
        const rows = Array.isArray(transactions) ? transactions : [];
        const text = (value) => String(value ?? '').trim();
        const receiptByKey = new Map();
        if (preserveLegacyAllocations) {
            for (const txn of rows) {
                if (!txn || !Object.hasOwn(txn, 'carried_cost_basis_allocations')) continue;
                const key = text(txn?.manual_internal_transfer_key);
                if (key) receiptByKey.set(key, txn);
            }
        }
        const bySourceKey = new Map();
        const byTargetKey = new Map();
        for (const entry of basisEntries) {
            const sourceKey = text(entry?.source_key);
            const targetKey = text(entry?.target_key);
            const receipt = receiptByKey.get(targetKey);
            // Older read payloads carry allocations on the receipt row only.
            // Reuse them only for the same pair and the same basis.
            const matchingReceipt = receipt
                && text(receipt.carried_cost_basis_source_transfer_key) === sourceKey
                && text(receipt.carried_cost_basis_quantity_raw) === text(entry.quantity)
                && text(receipt.carried_cost_basis_raw) === text(entry.carried_cost_basis)
                && text(receipt.carried_cost_basis_status) === text(entry.status)
                && text(receipt.carried_cost_basis_method) === text(entry.method);
            // Preserve malformed evidence so the lot parser can reject it.
            const allocations = entry && Object.hasOwn(entry, 'allocations')
                ? entry.allocations
                : matchingReceipt ? receipt.carried_cost_basis_allocations : undefined;
            const basis = {entry, allocations};
            if (sourceKey) bySourceKey.set(sourceKey, basis);
            if (targetKey) byTargetKey.set(targetKey, basis);
        }
        for (const txn of rows) {
            if (!txn || typeof txn !== 'object') continue;
            const key = text(txn.manual_internal_transfer_key);
            const source = bySourceKey.get(key);
            const target = byTargetKey.get(key);
            if (!source && !target && txn.type !== 'transfer_out' && txn.type !== 'transfer_in') continue;
            for (const [prefix, match, amountField] of [
                ['transfer_out_cost_basis', source, 'source_transfer_out_cost_basis'],
                ['carried_cost_basis', target, 'carried_cost_basis'],
            ]) {
                const entry = match?.entry;
                const values = {
                    raw: entry && text(entry[amountField]),
                    status: entry && text(entry.status),
                    method: entry && text(entry.method),
                    method_label: entry && text(entry.method_label),
                    quantity_raw: entry && text(entry.quantity),
                    allocations: match?.allocations,
                };
                if (prefix === 'carried_cost_basis') {
                    values.source_transfer_key = entry && text(entry.source_key);
                }
                for (const [suffix, value] of Object.entries(values)) {
                    const field = `${prefix}_${suffix}`;
                    if (value === undefined) delete txn[field];
                    else txn[field] = value;
                }
            }
        }
    }

function refreshInvestmentAggregateSecurityTransferState(transactions = []) {
        applyInvestmentSecurityTransferBasisToTransactions(transactions);
        const reconciliation = getInvestmentSecurityTransferReconciliation();
        const overlay = reconciliation?.aggregate_overlay && typeof reconciliation.aggregate_overlay === 'object'
            ? reconciliation.aggregate_overlay
            : {};
        const activeReceiptKeys = new Set(
            (Array.isArray(overlay.active_receipt_keys) ? overlay.active_receipt_keys : [])
                .map((key) => String(key || '').trim())
                .filter(Boolean),
        );
        const sourceAttributionRequiredReceiptKeys = new Set(
            (Array.isArray(overlay.source_attribution_required_receipt_keys)
                ? overlay.source_attribution_required_receipt_keys
                : [])
                .map((key) => String(key || '').trim())
                .filter(Boolean),
        );
        const invalidReceiptKeys = new Set(
            (Array.isArray(overlay.invalid_receipt_keys) ? overlay.invalid_receipt_keys : [])
                .map((key) => String(key || '').trim())
                .filter(Boolean),
        );
        const excludedReceiptKeys = new Set([
            ...activeReceiptKeys,
            ...sourceAttributionRequiredReceiptKeys,
            ...invalidReceiptKeys,
        ]);
        const pnlUnavailableTickers = new Set(
            (Array.isArray(reconciliation?.pnl_unavailable_tickers)
                ? reconciliation.pnl_unavailable_tickers
                : [])
                .map((ticker) => runtime.getInvestmentCanonicalTicker(ticker))
                .filter(Boolean),
        );
        const aggregateHoldingsUnavailable = reconciliation?.aggregate_holdings_available === false;
        const hasUsableAggregateTransactions = (Array.isArray(transactions) ? transactions : []).some((txn) => {
            const receiptKey = String(txn?.manual_internal_transfer_key || '').trim();
            return !receiptKey || !excludedReceiptKeys.has(receiptKey);
        });
        const aggregateSurfaceBlocked = (
            aggregateHoldingsUnavailable
            && (!excludedReceiptKeys.size || !hasUsableAggregateTransactions)
        );
        runtime.state.investmentAggregateSecurityTransferState = {
            // Exclude only receipt rows whose source attribution is unresolved.
            // Keep unrelated aggregate evidence available; the affected ticker's
            // carried basis remains explicitly unavailable below.
            blocked: aggregateSurfaceBlocked,
            reconciliationBlocked: aggregateHoldingsUnavailable,
            activeReceiptKeys,
            excludedReceiptKeys,
            pnlUnavailableTickers,
        };
        const sourceAttributionByReceiptKey = window.WORTHWARD_INVESTMENT_DATA?.manual_security_transfer_attributions;
        const normalizedAttributions = sourceAttributionByReceiptKey && typeof sourceAttributionByReceiptKey === 'object'
            ? sourceAttributionByReceiptKey
            : {};
        const unresolvedByReceiptKey = new Map(
            (Array.isArray(reconciliation?.unreconciled_inbounds)
                ? reconciliation.unreconciled_inbounds
                : [])
                .map((item) => [String(item?.record_key || '').trim(), item])
                .filter(([key]) => Boolean(key)),
        );
        const attributionStatusByReceiptKey = new Map(
            (Array.isArray(overlay.attribution_statuses) ? overlay.attribution_statuses : [])
                .map((item) => [String(item?.receipt_key || '').trim(), item])
                .filter(([key]) => Boolean(key)),
        );
        (Array.isArray(transactions) ? transactions : []).forEach((txn) => {
            const receiptKey = String(txn?.manual_internal_transfer_key || '').trim();
            const unresolved = unresolvedByReceiptKey.get(receiptKey);
            const attributionStatus = attributionStatusByReceiptKey.get(receiptKey);
            txn.security_transfer_receipt_key = receiptKey;
            txn.security_transfer_attribution_status = String(
                attributionStatus?.status
                || unresolved?.aggregate_overlay_status
                || ''
            ).trim();
            txn.security_transfer_requires_attribution = sourceAttributionRequiredReceiptKeys.has(receiptKey);
            txn.security_transfer_attribution = normalizedAttributions[receiptKey] || null;
            txn.security_transfer_pnl_unavailable = pnlUnavailableTickers.has(
                runtime.getInvestmentCanonicalTicker(txn?.ticker),
            );
        });
        return runtime.state.investmentAggregateSecurityTransferState;
    }

function getInvestmentAggregateSecurityTransferBlockedMessage() {
        const reconciliation = getInvestmentSecurityTransferReconciliation();
        const overlay = reconciliation?.aggregate_overlay && typeof reconciliation.aggregate_overlay === 'object'
            ? reconciliation.aggregate_overlay
            : {};
        const requiredReceiptCount = (Array.isArray(overlay.source_attribution_required_receipt_keys)
            ? overlay.source_attribution_required_receipt_keys
            : []).map((key) => String(key || '').trim()).filter(Boolean).length;
        const invalidReceiptCount = (Array.isArray(overlay.invalid_receipt_keys)
            ? overlay.invalid_receipt_keys
            : []).map((key) => String(key || '').trim()).filter(Boolean).length;
        const receiptCount = requiredReceiptCount || invalidReceiptCount;
        if (!receiptCount) {
            return 'All brokers holdings, equity, and P&L are unavailable until the outstanding cross-broker security-transfer evidence is reconciled. Transaction history remains available as immutable broker evidence; no source transfer-out or cost basis is inferred.';
        }
        const receiptLabel = receiptCount === 1 ? 'receipt' : 'receipts';
        const actionVerb = receiptCount === 1 ? 'requires' : 'require';
        const action = invalidReceiptCount
            ? 'uniquely matching source-transfer evidence'
            : 'a confirmed concrete source broker and account';
        return `All brokers holdings, equity, and P&L are unavailable until ${receiptCount} Schwab security-transfer ${receiptLabel} ${actionVerb} ${action}. Transaction history remains available as immutable broker evidence; no source transfer-out or cost basis is inferred.`;
    }

function getInvestmentAggregateOnlyTransactions(transactions = []) {
        return runtime.filterAggregateOnlyOverlayTransactions(
            transactions,
            runtime.state.investmentAggregateSecurityTransferState.excludedReceiptKeys,
            (transaction) => transaction?.manual_internal_transfer_key,
        );
    }

function isInvestmentAggregateSecurityTransferPnlUnavailable(ticker) {
        return runtime.state.investmentAggregateSecurityTransferState.pnlUnavailableTickers.has(
            runtime.getInvestmentCanonicalTicker(ticker),
        );
    }

function applyInvestmentAggregatePnlAvailability(tickerSummaries = []) {
        return (Array.isArray(tickerSummaries) ? tickerSummaries : []).map((summary) => {
            // Ordinary component gaps retain the other metric's verified value.
            if (!isInvestmentAggregateSecurityTransferPnlUnavailable(summary?.ticker)) return summary;
            const reason = getInvestmentSecurityTransferReconciliation()?.pnl_unavailable_reason
                || 'security_transfer_cost_basis_unverified';
            const reconciliation = summary?.realizedPnlReconciliation;
            const unavailableReconciliation = reconciliation && typeof reconciliation === 'object'
                ? {
                    ...reconciliation,
                    coverageStatus: 'unavailable',
                    replay: reconciliation.replay && typeof reconciliation.replay === 'object'
                        ? {...reconciliation.replay, status: 'unavailable'}
                        : {status: 'unavailable', required: false},
                    realizedPnl: null,
                    realizedPnlLocal: null,
                    realizedPnlByDate: {},
                    realizedPnlByDateLocal: {},
                    arithmeticCheck: {
                        ...(reconciliation.arithmeticCheck || {}),
                        valid: false,
                    },
                }
                : reconciliation;
            return {
                ...summary,
                pnlUnavailable: true,
                securityTransferPnlUnavailable: true,
                pnlUnavailableReason: reason,
                realizedPnlUnavailable: true,
                realizedPnlUnavailableReason: reason,
                unrealizedPnlUnavailable: true,
                unrealizedPnlUnavailableReason: reason,
                realizedPnl: null,
                realizedPnlLocal: null,
                realizedPnlByDate: {},
                realizedPnlReconciliation: unavailableReconciliation,
                unrealizedPnl: null,
                unrealizedPnlLocal: null,
                totalPnl: null,
                totalPnlLocal: null,
            };
        });
    }

    return {
        normalizeInvestmentView,
        stopInvestmentRealtimeQuotePolling,
        getInvestmentRealtimeQuoteEndpoint,
        getInvestmentMarketSessionEndpoint,
        getSafeInvestmentMarketSessionState,
        isInvestmentOverviewHighPrecisionEquityRange,
        getInvestmentOverviewIntradayDayCount,
        refreshInvestmentMarketSessionState,
        getCachedInvestmentMarketSessionState,
        shouldShowInvestmentRealtimePulse,
        getInvestmentNewYorkClockParts,
        getInvestmentRealtimeClockSession,
        shouldRunInvestmentRealtimeQuotes,
        isInvestmentOverviewIntradayEquityRange,
        isInvestmentDailyEquityLiveRange,
        getInvestmentLiveSessionDateKey,
        getInvestmentDailyEquityLiveSessionDateKey,
        findInvestmentChartPointIndexForLedgerDate,
        shouldPreferInvestmentChartPoint,
        dedupeInvestmentChartPointsByLedgerDate,
        getInvestmentEquityChartInputPoints,
        buildInvestmentAxisTickIndexes,
        buildInvestmentEquityTickIndexSet,
        getInvestmentRealtimeQuoteDateKey,
        isInvestmentHongKongTicker,
        getInvestmentQuoteMarket,
        getInvestmentHongKongClockParts,
        getInvestmentHongKongClockSession,
        refreshInvestmentQuoteFreshness,
        shouldShowInvestmentHoldingLiveBadge,
        getInvestmentHoldingDailyBadge,
        shiftInvestmentCalendarDateKey,
        getInvestmentQuotePresentation,
        shouldUseInvestmentUsRealtimeQuote,
        shouldApplyInvestmentRealtimePriceForHoldings,
        shouldUseInvestmentHongKongRealtimeQuote,
        shouldUseInvestmentRealtimeQuote,
        portfolioHasOpenHongKongHoldings,
        getInvestmentRealtimeTickersFromSnapshot,
        requestInvestmentRealtimeQuotes,
        applyInvestmentSessionRealtimePrices,
        getInvestmentEmbeddedRealtimeQuotes,
        mergeInvestmentRealtimeQuotePayloads,
        resetInvestmentRealtimeChartState,
        resetInvestmentRealtimeState,
        getInvestmentRealtimeOpenTickers,
        getInvestmentRealtimeHoldingsTickers,
        isInvestmentHoldingsRealtimeQuote,
        rememberInvestmentRealtimeQuotes,
        getInvestmentRealtimeQuoteForTicker,
        getInvestmentStockDetailsRealtimePulseTarget,
        buildInvestmentRealtimeTimestamp,
        buildInvestmentRealtimeChartPoints,
        applyInvestmentRealtimeQuotes,
        scheduleInvestmentRealtimeQuotePolling,
        pollInvestmentRealtimeQuotes,
        restartInvestmentRealtimeQuotePolling,
        readInvestmentPageMemory,
        writeInvestmentPageMemory,
        rememberInvestmentPageState,
        restoreRememberedInvestmentPageState,
        restoreRememberedInvestmentLocation,
        normalizeInvestmentInternalTransferBindings,
        normalizeInvestmentInternalTransferIgnoredSourceKeys,
        readInvestmentInternalTransferBindings,
        writeInvestmentInternalTransferBindings,
        readInvestmentInternalTransferIgnoredSourceKeys,
        writeInvestmentInternalTransferIgnoredSourceKeys,
        rememberInvestmentInternalTransferBinding,
        getInvestmentSecurityTransferReconciliation,
        applyInvestmentSecurityTransferBasisToTransactions,
        refreshInvestmentAggregateSecurityTransferState,
        getInvestmentAggregateSecurityTransferBlockedMessage,
        getInvestmentAggregateOnlyTransactions,
        isInvestmentAggregateSecurityTransferPnlUnavailable,
        applyInvestmentAggregatePnlAvailability,
    };
}

