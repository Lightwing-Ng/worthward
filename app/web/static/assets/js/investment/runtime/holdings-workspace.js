/**
 * Holdings workspace rendering and navigation.
 *
 * Code version: v1.10.0
 * - Added: Disclose pending settlement and broker coverage in current cash.
 * - Fixed: Keep the clicked ticker row in view throughout expansion.
 * - Added: The expanded ticker toolbar can collapse its own detail row.
 * - Fixed: Keep the clicked ticker in place when another disclosure closes above it.
 * - Changed: Zero unrealized P&L uses the existing neutral value tone.
 * - Fixed: Reward details share the title and total column boundaries.
 * - Fixed: Native reward currencies render on separate lines.
 * - Added: Expandable Rewards categories retain native amounts and dated conversions.
 * - Changed: Rewards includes posted card RewardCash and exposes missing FX.
 * - Changed: Header and body share the scoped percentage column tokens.
 * - Fixed: Unavailable summary labels retain their semantic layout boundaries.
 * - Added: Extracted from the Investment workspace composition root.
 */

export function createInvestmentHoldingsWorkspaceRuntime(runtime) {
function renderInvestmentRewardsBreakdown(brokerBenefitMetrics) {
        const entries = typeof runtime.getBrokerRewardBreakdown === 'function'
            ? runtime.getBrokerRewardBreakdown(brokerBenefitMetrics) : [];
        const baseCurrency = runtime.getInvestmentBaseCurrency();
        return `
            <dl class="investment-holdings-rewards-breakdown-list">
                ${entries.map((entry) => {
                    const amount = Number.isFinite(entry.amount)
                        ? `${baseCurrency} ${runtime.formatHoldingsMoney(entry.amount)}` : 'Unavailable';
                    const nativeAmounts = (entry.nativeTotals || []).map(({currency, amount: nativeAmount}) => (
                        `<span class="investment-holdings-rewards-breakdown-currency">${runtime.escapeHtml(`${currency} ${runtime.formatHoldingsMoney(nativeAmount)}`)}</span>`
                    )).join('');
                    const toneClass = Number.isFinite(entry.amount) && Math.abs(entry.amount) > 1e-9
                        ? (entry.amount > 0 ? ' investment-holdings-value-positive' : ' investment-holdings-value-negative')
                        : '';
                    return `
                        <div class="investment-holdings-rewards-breakdown-entry" data-investment-rewards-category="${runtime.escapeHtml(entry.key)}">
                            <dt>${runtime.escapeHtml(entry.label)}</dt>
                            <dd class="investment-holdings-rewards-breakdown-amount${toneClass}" data-investment-rewards-category-amount data-workspace-mask="trade-metric">${runtime.renderWorkspaceMetricValueContent(amount)}</dd>
                            ${nativeAmounts ? `<dd class="investment-holdings-rewards-breakdown-native" data-investment-rewards-category-native data-workspace-mask="trade-metric">${nativeAmounts}</dd>` : ''}
                        </div>
                    `;
                }).join('')}
            </dl>
        `;
    }

function syncInvestmentRewardsBreakdown(brokerBenefitMetrics) {
        const markup = renderInvestmentRewardsBreakdown(brokerBenefitMetrics);
        document.querySelectorAll('#investment_holdings_panel [data-investment-rewards-breakdown]').forEach((node) => {
            if (node.innerHTML !== markup) node.innerHTML = markup;
        });
    }

function bindInvestmentRewardsBreakdownControls(holdingsPanel) {
        if (!holdingsPanel) return;
        holdingsPanel.querySelectorAll('.scrollable-data-table-frosted-underlay [data-investment-rewards-breakdown-trigger]').forEach((button) => {
            button.disabled = true;
            button.tabIndex = -1;
        });
        if (holdingsPanel.dataset.investmentRewardsBreakdownBound === '1') return;
        holdingsPanel.dataset.investmentRewardsBreakdownBound = '1';
        holdingsPanel.addEventListener('click', (event) => {
            const row = event.target instanceof Element
                ? event.target.closest('.investment-holdings-table-scroll [data-investment-broker-rewards-row]')
                : null;
            if (!row || !holdingsPanel.contains(row)) return;
            const detailRow = row.nextElementSibling;
            const reveal = detailRow?.querySelector('.investment-holding-detail-reveal');
            if (!reveal) return;
            const expanded = !runtime.state.investmentRewardsBreakdownExpanded;
            runtime.state.investmentRewardsBreakdownExpanded = expanded;
            holdingsPanel.querySelectorAll('[data-investment-rewards-breakdown-trigger]').forEach((button) => {
                button.setAttribute('aria-expanded', String(expanded));
                button.setAttribute('aria-label', `${expanded ? 'Hide' : 'Show'} Rewards details`);
            });
            holdingsPanel.querySelectorAll('.scrollable-data-table-frosted-underlay [data-investment-rewards-breakdown-row]')
                .forEach((underlayRow) => { underlayRow.hidden = !expanded; });
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                detailRow.hidden = !expanded;
                return;
            }
            detailRow.hidden = false;
            animateHoldingDetail(reveal, expanded, () => { detailRow.hidden = !expanded; });
        });
    }

function syncInvestmentFormLayout() {
        if (!runtime.formContainer || !runtime.historyTable || !runtime.parentSection) return;
        runtime.historyTable.style.transform = 'translateY(0)';
        runtime.parentSection.style.removeProperty('padding-bottom');
    }

function setInvestmentSharedChartDateRange(chartPoints = []) {
        const normalizedDates = Array.isArray(chartPoints)
            ? chartPoints
                .map((point) => runtime.normalizeLedgerDate(point?.date))
                .filter(Boolean)
            : [];
        if (runtime.isInvestmentDailyEquityLiveRange()) {
            const liveDateKey = runtime.getInvestmentDailyEquityLiveSessionDateKey();
            if (liveDateKey) {
                normalizedDates.push(liveDateKey);
            }
        }
        runtime.state.investmentSharedChartDateRange = Array.from(new Set(normalizedDates)).sort();
    }

function getInvestmentSharedChartDateRange(fallbackDates = []) {
        if (Array.isArray(runtime.state.investmentSharedChartDateRange) && runtime.state.investmentSharedChartDateRange.length) {
            return [...runtime.state.investmentSharedChartDateRange];
        }
        const normalizedFallbackDates = Array.isArray(fallbackDates)
            ? fallbackDates.map((value) => runtime.normalizeLedgerDate(value)).filter(Boolean)
            : [];
        return Array.from(new Set(normalizedFallbackDates)).sort();
    }

function constrainTickerDatesToSharedRange(tickerDates = []) {
        const normalizedTickerDates = Array.isArray(tickerDates)
            ? tickerDates.map((value) => runtime.normalizeLedgerDate(value)).filter(Boolean)
            : [];
        if (!normalizedTickerDates.length) return [];
        const sharedDates = getInvestmentSharedChartDateRange(normalizedTickerDates);
        if (!sharedDates.length) return normalizedTickerDates;
        const sharedStart = sharedDates[0];
        const sharedEnd = sharedDates[sharedDates.length - 1];
        const boundedDates = normalizedTickerDates.filter((date) => date >= sharedStart && date <= sharedEnd);
        return boundedDates.length ? boundedDates : normalizedTickerDates;
    }

function renderHoldingsTable(
        summaries,
        tickerProfiles,
        TOTAL_EQUITY,
        AGGREGATE_CASH,
        {
            filteredSummaries = summaries,
            summaryScope = 'all',
            brokerBenefitMetrics = {},
            holdingsSummaryMetrics = null,
        } = {},
    ) {
        if (runtime.state.investmentAggregateSecurityTransferState.blocked) {
            return `
                <div class="investment-holdings-table-shell">
                    <div class="investment-holdings-empty">${runtime.escapeHtml(runtime.getInvestmentAggregateSecurityTransferBlockedMessage())}</div>
                </div>
            `;
        }
        const brokerRewardRealizedIncome = runtime.getBrokerRewardRealizedIncome(brokerBenefitMetrics);
        const hasBrokerRewardRealizedIncome = !Number.isFinite(brokerRewardRealizedIncome)
            || Math.abs(brokerRewardRealizedIncome) > 1e-9;
        const rewardClass = Number.isFinite(brokerRewardRealizedIncome)
            ? (brokerRewardRealizedIncome >= 0 ? ' investment-holdings-value-positive' : ' investment-holdings-value-negative')
            : '';
        if (!summaries.length && !hasBrokerRewardRealizedIncome && !runtime.state.investmentProcessedTransactionsCache?.length) {
            return `
                <div class="investment-holdings-table-shell">
                    <div class="investment-holdings-empty">No holdings or ticker-linked transactions yet.</div>
                </div>
            `;
        }

        const normalizedSummaryScope = window.WORTHWARD_INVESTMENT_FILTERS?.normalizeSummaryScope(summaryScope) || 'all';
        const summarySummaries = normalizedSummaryScope === 'all' ? summaries : filteredSummaries;
        const summaryCountLabel = window.WORTHWARD_INVESTMENT_FILTERS?.buildSummaryCountLabel({
            allCount: summaries.length,
            filteredCount: filteredSummaries.length,
            scope: normalizedSummaryScope,
        }) || `${summaries.length} total`;
        const openSummaries = summarySummaries.filter((summary) => summary.hasOpenPosition);
        const openCount = openSummaries.length;
        const closedCount = summarySummaries.length - openCount;
        const pnlCoverage = normalizedSummaryScope === 'all' && holdingsSummaryMetrics?.pnlCoverage
            ? holdingsSummaryMetrics.pnlCoverage
            : runtime.getInvestmentAggregatePnlCoverage(summarySummaries);
        const pnlCoverageLabel = pnlCoverage.status === 'partial' ? 'Partial · total unavailable' : 'Unavailable';
        const realizedPnlCoverage = runtime.getInvestmentAggregatePnlCoverage(
            summarySummaries, {metric: 'realized'},
        );
        const unrealizedPnlCoverage = runtime.getInvestmentAggregatePnlCoverage(
            summarySummaries, {metric: 'unrealized'},
        );
        const hasRealizedPnlUnavailable = realizedPnlCoverage.status !== 'complete'
            || (normalizedSummaryScope === 'all' && (
                holdingsSummaryMetrics?.realizedPnlUnavailable === true
                || holdingsSummaryMetrics?.creditCardRewardUnavailable === true
            )) || !Number.isFinite(brokerRewardRealizedIncome);
        const hasUnrealizedPnlUnavailable = unrealizedPnlCoverage.status !== 'complete'
            || (normalizedSummaryScope === 'all'
                && holdingsSummaryMetrics?.unrealizedPnlUnavailable === true);
        const hasPnlUnavailable = hasRealizedPnlUnavailable || hasUnrealizedPnlUnavailable;
        const realizedPnlCoverageLabel = realizedPnlCoverage.status === 'partial' || realizedPnlCoverage.completeCount > 0
            ? 'Partial · total unavailable' : 'Unavailable';
        const unrealizedPnlCoverageLabel = unrealizedPnlCoverage.status === 'partial'
            ? 'Partial · total unavailable' : 'Unavailable';
        const holdingsRealizedPnl = summarySummaries.reduce(
            (sum, summary) => sum + (
                Number(runtime.getInvestmentCanonicalSummaryRealizedPnl(summary)) || 0
            ),
            0,
        );
        const fallbackTotalRealizedPnl = holdingsRealizedPnl + brokerRewardRealizedIncome;
        const totalRealizedPnl = hasRealizedPnlUnavailable ? null : normalizedSummaryScope === 'all'
            && holdingsSummaryMetrics?.totalRealizedPnl !== null
            && holdingsSummaryMetrics?.totalRealizedPnl !== undefined
            && Number.isFinite(Number(holdingsSummaryMetrics.totalRealizedPnl))
            ? Number(holdingsSummaryMetrics.totalRealizedPnl)
            : fallbackTotalRealizedPnl;
        const totalUnrealizedPnl = hasUnrealizedPnlUnavailable ? null : summarySummaries.reduce(
            (sum, summary) => sum + (Number(summary.unrealizedPnl) || 0), 0,
        );
        const totalDailyPnl = summarySummaries.reduce((totals, summary) => {
            const dailyPnl = runtime.resolveInvestmentHoldingDailyPnl(summary);
            if (runtime.isInvestmentRealizedPnlUnavailable(summary)) {
                totals.realized = null;
            } else if (totals.realized !== null) {
                totals.realized += Number(dailyPnl.realized) || 0;
            }
            if (dailyPnl.unrealized === null || dailyPnl.unrealized === undefined) {
                totals.unrealized = null;
            } else if (totals.unrealized !== null) {
                totals.unrealized += Number(dailyPnl.unrealized) || 0;
            }
            return totals;
        }, { realized: 0, unrealized: 0 });
        const cumulativePnl = hasPnlUnavailable ? null : totalRealizedPnl + totalUnrealizedPnl;
        const totalNetMarketValue = openSummaries.reduce((sum, summary) => sum + (Number.isFinite(summary.marketValue) ? summary.marketValue : NaN), 0);
        const totalWeight = Number.isFinite(TOTAL_EQUITY) && Math.abs(TOTAL_EQUITY) > 1e-9
            ? (totalNetMarketValue / TOTAL_EQUITY) * 100
            : 0;
        const totalRealizedClass = hasRealizedPnlUnavailable
            ? ''
            : runtime.getInvestmentHoldingsRealizedToneClass(totalRealizedPnl);
        const totalUnrealizedClass = hasUnrealizedPnlUnavailable
            ? ''
            : (totalUnrealizedPnl >= 0
            ? ' investment-holdings-value-positive'
            : ' investment-holdings-value-negative');
        const cumulativePnlClass = hasPnlUnavailable
            ? ''
            : (cumulativePnl >= 0
            ? ' investment-holdings-value-positive'
            : ' investment-holdings-value-negative');

        const rowsHtml = summaries.map((summary, index) => {
            const profile = runtime.resolveInvestmentTickerProfile(tickerProfiles, summary.ticker);
            const tickerLabel = runtime.formatInvestmentTickerForDisplay(summary.ticker);
            const companyName = runtime.resolveInvestmentTickerCompanyName(tickerProfiles, summary.ticker);
            const logoUrls = runtime.resolveInvestmentLogoUrls(profile, summary.ticker);
            const moneyMarketFundTokenLogoClass = runtime.getMoneyMarketFundTokenLogoClass(summary.ticker);
            const logoHtml = moneyMarketFundTokenLogoClass
                ? `<span class="ticker-identity-logo ${moneyMarketFundTokenLogoClass}" aria-hidden="true"></span>`
                : `
                                    <img class="ticker-identity-logo"
                                         alt=""
                                         hidden
                                         loading="eager"
                                         decoding="async"
                                         data-investment-logo-image
                                         data-logo-url="${runtime.escapeHtml(JSON.stringify(logoUrls))}"
                                         data-ticker="${runtime.escapeHtml(summary.ticker)}">
                                    <span class="ticker-identity-logo ticker-identity-logo-placeholder" aria-hidden="true"></span>
                `;
            const averagePriceDisplay = summary.averagePrice === null ? '-' : runtime.formatHoldingsMoney(summary.averagePrice);
            const positionDisplay = runtime.formatHoldingsPosition(summary.shares);
            const realizedPnlUnavailable = runtime.isInvestmentRealizedPnlUnavailable(summary);
            const unrealizedPnlUnavailable = runtime.isInvestmentUnrealizedPnlUnavailable(summary);
            const realizedPnl = runtime.getInvestmentCanonicalSummaryRealizedPnl(summary);
            const realizedPnlLocal = runtime.getInvestmentCanonicalSummaryRealizedPnlLocal(summary);
            const realizedClass = realizedPnlUnavailable
                ? ''
                : runtime.getInvestmentHoldingsRealizedToneClass(realizedPnl);
            const unrealizedClass = unrealizedPnlUnavailable || summary.unrealizedPnl === null
                ? ''
                : runtime.getInvestmentHoldingsRealizedToneClass(summary.unrealizedPnl);
            const lastClass = runtime.resolveInvestmentLastPriceToneClass(summary.lastPrice, summary.ticker);
            const dailyPnl = runtime.resolveInvestmentHoldingDailyPnl(summary);
            const dailyLastPriceChange = runtime.resolveInvestmentHoldingDailyPriceChange(summary);
            const liveBadgeEligible = runtime.shouldShowInvestmentHoldingLiveBadge(summary.ticker);

            return `
                <tr data-investment-holdings-ticker="${runtime.escapeHtml(summary.ticker)}">
                    <td class="investment-holdings-cell investment-holdings-cell-center">${index + 1}</td>
                    <td class="investment-holdings-cell investment-holdings-cell-ticker">
                        <a class="investment-holdings-ticker-anchor" href="${runtime.escapeHtml(runtime.buildInvestmentStockDetailsHref(summary.ticker))}" aria-controls="stock_panel" aria-expanded="false" data-investment-stock-link data-investment-stock-ticker="${runtime.escapeHtml(summary.ticker)}">
                            <div class="suggestion-item timing-suggestion-item ticker-identity-item investment-holdings-ticker-link" data-ticker="${runtime.escapeHtml(summary.ticker)}">
                                <div class="ticker-identity-row">
                                    ${logoHtml}
                                    <span class="ticker-identity-copy">
                                        <span class="suggestion-symbol ticker-identity-symbol">${runtime.escapeHtml(tickerLabel)}</span>
                                        ${runtime.renderInvestmentTickerIdentityNameHtml(companyName)}
                                    </span>
                                </div>
                            </div>
                        </a>
                    </td>
                    <td class="investment-holdings-cell investment-holdings-cell-money">
                        <span class="investment-holdings-cost-basis-stack">
                            <span class="trade-metric-value investment-stock-details-metric-value">${runtime.renderWorkspaceMetricValueContent(averagePriceDisplay)}</span>
                        </span>
                    </td>
                    <td class="investment-holdings-cell investment-holdings-cell-money${lastClass}">
                        <span class="investment-holdings-pnl-stack">
                            ${runtime.renderInvestmentLiveValue('last', summary.lastPrice, {
                                ticker: summary.ticker,
                                className: `trade-metric-value investment-stock-details-metric-value${lastClass}`,
                                formatter: (nextValue) => runtime.formatHoldingsLocalMoney(nextValue, summary.quoteCurrency),
                                useSplitValue: true,
                            })}
                            ${summary.hasOpenPosition
                                ? runtime.renderInvestmentHoldingsDailyPnlBadge(
                                    'daily_last_price',
                                    summary.ticker,
                                    dailyLastPriceChange,
                                    {
                                        formatter: (nextValue) => runtime.formatSignedHoldingsLocalMoney(
                                            nextValue,
                                            summary.quoteCurrency,
                                        ),
                                        liveEligible: liveBadgeEligible,
                                    },
                                )
                                : ''}
                        </span>
                    </td>
                    <td class="investment-holdings-cell investment-holdings-cell-money">
                        <span class="trade-metric-value investment-stock-details-metric-value">${runtime.renderWorkspaceMetricValueContent(positionDisplay)}</span>
                    </td>
                    <td class="investment-holdings-cell investment-holdings-cell-money">
                        ${runtime.renderInvestmentLiveValue('market_value', summary.hasOpenPosition ? summary.marketValue : null, {
                            ticker: summary.ticker,
                            className: 'trade-metric-value investment-stock-details-metric-value',
                            formatter: (nextValue) => nextValue === null ? '-' : runtime.formatHoldingsMoney(nextValue),
                            useSplitValue: true,
                        })}
                    </td>
                    <td class="investment-holdings-cell investment-holdings-cell-money${realizedClass}">
                        <span class="investment-holdings-pnl-stack">
                            ${realizedPnlUnavailable ? runtime.renderWorkspaceMetricValueContent('Unavailable') : runtime.renderHoldingsDualCurrencyValue(
                                realizedPnl,
                                realizedPnlLocal,
                                summary.quoteCurrency,
                                { valueClass: realizedClass },
                            )}
                            ${!realizedPnlUnavailable && summary.hasOpenPosition
                                ? runtime.renderInvestmentHoldingsDailyPnlBadge(
                                    'daily_realized_pnl',
                                    summary.ticker,
                                    dailyPnl.realized,
                                    { hideZeroValue: true },
                                )
                                : ''}
                        </span>
                    </td>
                    <td class="investment-holdings-cell investment-holdings-cell-money${unrealizedClass}">
                        <span class="investment-holdings-pnl-stack">
                            ${runtime.renderInvestmentLiveValue('unrealized_pnl', unrealizedPnlUnavailable ? null : summary.unrealizedPnl, {
                                ticker: summary.ticker,
                                className: `trade-metric-value investment-stock-details-metric-value ${unrealizedClass.trim()}`,
                                formatter: (nextValue) => unrealizedPnlUnavailable ? 'Unavailable'
                                    : (nextValue === null ? '-' : runtime.formatHoldingsMoney(nextValue)),
                                useSplitValue: true,
                            })}
                            ${summary.hasOpenPosition
                                ? runtime.renderInvestmentHoldingsDailyPnlBadge(
                                    'daily_unrealized_pnl',
                                    summary.ticker,
                                    unrealizedPnlUnavailable ? null : dailyPnl.unrealized,
                                    { liveEligible: liveBadgeEligible },
                                )
                                : ''}
                        </span>
                    </td>
                    <td class="investment-holdings-cell investment-holdings-cell-money">
                        ${runtime.renderInvestmentLiveValue('position_weight', summary.hasOpenPosition ? summary.positionWeight : null, {
                            ticker: summary.ticker,
                            className: 'trade-metric-value investment-stock-details-metric-value',
                            formatter: (nextValue) => nextValue === null ? '-' : runtime.formatHoldingsPercent(nextValue),
                            useSplitValue: true,
                        })}
                    </td>
                </tr>
            `;
        }).join('');
        const brokerRewardRowHtml = hasBrokerRewardRealizedIncome
            ? `
                <tr class="investment-holdings-broker-rewards-row" data-investment-broker-rewards-row>
                    <td class="investment-holdings-cell investment-holdings-cell-center">${summaries.length + 1}</td>
                    <td class="investment-holdings-cell investment-holdings-cell-ticker">
                        <button type="button" class="investment-holdings-ticker-anchor investment-holdings-rewards-toggle"
                                data-investment-rewards-breakdown-trigger aria-controls="investment_holdings_rewards_breakdown"
                                aria-expanded="${runtime.state.investmentRewardsBreakdownExpanded === true}"
                                aria-label="${runtime.state.investmentRewardsBreakdownExpanded === true ? 'Hide' : 'Show'} Rewards details">
                            <span class="suggestion-item timing-suggestion-item ticker-identity-item investment-holdings-ticker-link">
                                <span class="ticker-identity-row">
                                    <span class="ticker-identity-logo investment-broker-reward-token-logo" aria-hidden="true"></span>
                                    <span class="ticker-identity-copy">
                                        <span class="suggestion-symbol ticker-identity-symbol investment-holdings-rewards-title">Rewards</span>
                                        <span class="suggestion-name ticker-identity-name" title="Coupons, cash rewards, KOL rewards &amp; RewardCash">Coupons, cash rewards, KOL rewards &amp; RewardCash</span>
                                    </span>
                                </span>
                            </span>
                        </button>
                    </td>
                    <td class="investment-holdings-cell investment-holdings-cell-money">-</td>
                    <td class="investment-holdings-cell investment-holdings-cell-money">-</td>
                    <td class="investment-holdings-cell investment-holdings-cell-money">-</td>
                    <td class="investment-holdings-cell investment-holdings-cell-money">-</td>
                    <td class="investment-holdings-cell investment-holdings-cell-money${rewardClass}">
                        <span class="trade-metric-value investment-stock-details-metric-value${rewardClass}" data-investment-rewards-value>${runtime.renderWorkspaceMetricValueContent(Number.isFinite(brokerRewardRealizedIncome) ? runtime.formatHoldingsMoney(brokerRewardRealizedIncome) : 'Unavailable')}</span>
                    </td>
                    <td class="investment-holdings-cell investment-holdings-cell-money">-</td>
                    <td class="investment-holdings-cell investment-holdings-cell-money">-</td>
                </tr>
                <tr data-investment-rewards-breakdown-row${runtime.state.investmentRewardsBreakdownExpanded === true ? '' : ' hidden'}>
                    <td aria-hidden="true"></td>
                    <td colspan="6" class="investment-holdings-rewards-breakdown-cell">
                        <div class="investment-holding-detail-reveal">
                            <div class="investment-holdings-rewards-breakdown" id="investment_holdings_rewards_breakdown" data-investment-rewards-breakdown role="region" aria-label="Rewards details">${renderInvestmentRewardsBreakdown(brokerBenefitMetrics)}</div>
                        </div>
                    </td>
                    <td colspan="2" aria-hidden="true"></td>
                </tr>
            `
            : '';

        const cashEquivalents = runtime.computeHoldingsCashEquivalents(summaries, AGGREGATE_CASH);
        const cashAllocation = runtime.calculateHoldingsSummaryAllocation(AGGREGATE_CASH, TOTAL_EQUITY);
        const cashEquivalentsAllocation = runtime.calculateHoldingsSummaryAllocation(cashEquivalents, TOTAL_EQUITY);
        const cashSnapshot = runtime.state.investmentProcessedTransactionsCache?.at(-1);
        const pendingCash = cashSnapshot?.aggregate_pending_settlement_cash;
        const showSettlement = Number.isFinite(AGGREGATE_CASH)
            && Number.isFinite(pendingCash) && Math.abs(pendingCash) >= 0.005;
        const settlementRows = showSettlement ? [
            ['settled', 'Settled cash', AGGREGATE_CASH - pendingCash],
            ['pending', 'Pending settlement', pendingCash],
        ].map(([key, label, amount]) => `
            <span class="investment-holdings-summary-metric-row">
                <span class="investment-holdings-summary-metric-values">
                    <span class="investment-holdings-summary-metric-label">${label}</span>
                    ${runtime.renderInvestmentLiveValue(`summary_cash_${key}`, amount, {
                        className: 'trade-metric-value investment-stock-details-metric-value investment-holdings-live-value',
                        formatter: (value) => runtime.formatHoldingsMoney(value),
                        useSplitValue: true,
                    })}
                </span>
            </span>
        `).join('') : '';
        const cashClass = Number.isFinite(AGGREGATE_CASH) && AGGREGATE_CASH >= 0
            ? ' investment-holdings-value-positive'
            : ' investment-holdings-value-negative';
        const cashEquivalentsClass = Number.isFinite(cashEquivalents) && cashEquivalents >= 0
            ? ' investment-holdings-value-positive'
            : ' investment-holdings-value-negative';
        const totalEquityClass = Number.isFinite(TOTAL_EQUITY) && TOTAL_EQUITY >= 0
            ? ' investment-holdings-value-positive'
            : ' investment-holdings-value-negative';
        const hasLiveBadgeSession = runtime.hasInvestmentHoldingLiveBadgeSession(summarySummaries);

        const summaryRowHtml = `
            <tr class="investment-holdings-summary-row" data-table-summary-row data-pnl-coverage="${pnlCoverage.status}" title="${runtime.escapeHtml(pnlCoverage.missingTickers.length ? `P&L unavailable for: ${pnlCoverage.missingTickers.join(', ')}` : (pnlCoverage.cashFlowFxUnavailable ? 'Cash-flow FX unavailable' : ''))}" data-summary-scope="${normalizedSummaryScope}" data-summary-all-count="${summaries.length}" data-summary-filtered-count="${filteredSummaries.length}">
                <td class="investment-holdings-cell investment-holdings-cell-center"></td>
                <td class="investment-holdings-cell investment-holdings-cell-ticker">
                    <span class="investment-holdings-summary-ticker-body">
                        <button type="button" class="investment-holdings-summary-instruments investment-holdings-overview-toggle"
                                data-investment-holdings-overview-toggle aria-controls="investment_chart_panel"
                                aria-expanded="${runtime.state.investmentHoldingsOverviewExpanded === true}">
                            ${summaryCountLabel}; ${openCount} open, ${closedCount} closed
                        </button>
                        <span class="investment-holdings-summary-metrics">
                            <span class="investment-holdings-summary-metric-row">
                                <span class="investment-holdings-summary-metric-values">
                                    <span class="investment-holdings-summary-metric-label"
                                          title="${runtime.escapeHtml(holdingsSummaryMetrics?.cashScope || '')}">${showSettlement ? 'Cash incl. pending' : 'Cash'}</span>
                                    ${runtime.renderInvestmentLiveValue('summary_cash_balance', Number.isFinite(AGGREGATE_CASH) ? AGGREGATE_CASH : null, {
                                        className: `trade-metric-value investment-stock-details-metric-value investment-holdings-live-value${cashClass}`,
                                        formatter: (nextValue) => runtime.formatInvestmentCurrentCash(
                                            nextValue,
                                            holdingsSummaryMetrics?.cashIsApproximate === true,
                                        ),
                                        useSplitValue: true,
                                    })}
                                </span>
                                <span class="investment-holdings-summary-allocation-slot">
                                    ${runtime.renderInvestmentHoldingsAllocationBadge('summary_cash_allocation', cashAllocation, AGGREGATE_CASH)}
                                </span>
                            </span>
                            ${settlementRows}
                            <span class="investment-holdings-summary-metric-row">
                                <span class="investment-holdings-summary-metric-values">
                                    <span class="investment-holdings-summary-metric-label">Cash equivalents</span>
                                    ${runtime.renderInvestmentLiveValue('summary_cash_equivalents', cashEquivalents, {
                                        className: `trade-metric-value investment-stock-details-metric-value investment-holdings-live-value${cashEquivalentsClass}`,
                                        formatter: (nextValue) => nextValue === null ? '-' : runtime.formatHoldingsMoney(nextValue),
                                        useSplitValue: true,
                                    })}
                                </span>
                                <span class="investment-holdings-summary-allocation-slot">
                                    ${runtime.renderInvestmentHoldingsAllocationBadge('summary_cash_equivalents_allocation', cashEquivalentsAllocation, cashEquivalents)}
                                </span>
                            </span>
                            <span class="investment-holdings-summary-metric-row">
                                <span class="investment-holdings-summary-metric-values">
                                    <span class="investment-holdings-summary-metric-label">Total equity</span>
                                    ${runtime.renderInvestmentLiveValue('summary_total_equity', Number.isFinite(TOTAL_EQUITY) ? TOTAL_EQUITY : null, {
                                        className: `trade-metric-value investment-stock-details-metric-value investment-holdings-live-value${totalEquityClass}`,
                                        formatter: (nextValue) => nextValue === null ? '-' : runtime.formatHoldingsMoney(nextValue),
                                        useSplitValue: true,
                                    })}
                                </span>
                            </span>
                            <span class="investment-holdings-summary-metric-row">
                                <span class="investment-holdings-summary-metric-values">
                                    <span class="investment-holdings-summary-metric-label">Cumulative P&amp;L</span>
                                    ${runtime.renderInvestmentLiveValue('summary_cumulative_pnl', hasPnlUnavailable ? null : cumulativePnl, {
                                        className: `trade-metric-value investment-stock-details-metric-value investment-holdings-live-value${cumulativePnlClass}`,
                                        formatter: (nextValue) => hasPnlUnavailable ? pnlCoverageLabel : runtime.formatSignedHoldingsMoney(nextValue),
                                        useSplitValue: true,
                                    })}
                                </span>
                            </span>
                        </span>
                    </span>
                </td>
                <td class="investment-holdings-cell investment-holdings-cell-money"></td>
                <td class="investment-holdings-cell investment-holdings-cell-money"></td>
                <td class="investment-holdings-cell investment-holdings-cell-money"></td>
                <td class="investment-holdings-cell investment-holdings-cell-money">
                    ${runtime.renderInvestmentLiveValue('summary_market_value', totalNetMarketValue, {
                        className: 'trade-metric-value investment-stock-details-metric-value',
                        formatter: (nextValue) => runtime.formatHoldingsMoney(nextValue),
                        useSplitValue: true,
                    })}
                </td>
                <td class="investment-holdings-cell investment-holdings-cell-money${totalRealizedClass}">
                    <span class="investment-holdings-pnl-stack">
                        ${runtime.renderInvestmentLiveValue('summary_realized_pnl', hasRealizedPnlUnavailable ? null : totalRealizedPnl, {
                            className: `trade-metric-value investment-stock-details-metric-value${totalRealizedClass}`,
                            formatter: (nextValue) => hasRealizedPnlUnavailable ? realizedPnlCoverageLabel : runtime.formatHoldingsMoney(nextValue),
                            useSplitValue: true,
                        })}
                        ${!hasRealizedPnlUnavailable ? runtime.renderInvestmentHoldingsDailyPnlBadge(
                            'summary_daily_realized_pnl',
                            '',
                            totalDailyPnl.realized,
                            { hideZeroValue: true },
                        ) : ''}
                    </span>
                </td>
                <td class="investment-holdings-cell investment-holdings-cell-money${totalUnrealizedClass}">
                    <span class="investment-holdings-pnl-stack">
                        ${runtime.renderInvestmentLiveValue('summary_unrealized_pnl', hasUnrealizedPnlUnavailable ? null : totalUnrealizedPnl, {
                            className: `trade-metric-value investment-stock-details-metric-value ${totalUnrealizedClass.trim()}`,
                            formatter: (nextValue) => hasUnrealizedPnlUnavailable ? unrealizedPnlCoverageLabel : runtime.formatHoldingsMoney(nextValue),
                            useSplitValue: true,
                        })}
                        ${!hasUnrealizedPnlUnavailable ? runtime.renderInvestmentHoldingsDailyPnlBadge(
                            'summary_daily_unrealized_pnl',
                            '',
                            totalDailyPnl.unrealized,
                            { liveEligible: hasLiveBadgeSession },
                        ) : ''}
                    </span>
                </td>
                <td class="investment-holdings-cell investment-holdings-cell-money">
                    ${runtime.renderInvestmentLiveValue('summary_position_weight', totalWeight, {
                        formatter: (nextValue) => runtime.formatHoldingsPercent(nextValue),
                        useSplitValue: true,
                    })}
                </td>
            </tr>
        `;
        const holdingsColumnGroupHtml = `
            <colgroup>
                <col style="width: var(--investment-holdings-col-no-width);">
                <col style="width: var(--investment-holdings-col-ticker-width);">
                <col style="width: var(--investment-holdings-col-average-price-width);">
                <col style="width: var(--investment-holdings-col-last-price-width);">
                <col style="width: var(--investment-holdings-col-position-width);">
                <col style="width: var(--investment-holdings-col-market-value-width);">
                <col style="width: var(--investment-holdings-col-realized-width);">
                <col style="width: var(--investment-holdings-col-unrealized-width);">
                <col style="width: var(--investment-holdings-col-allocation-width);">
            </colgroup>
        `;

        return `
            <div class="scrollable-data-table-shell investment-holdings-table-shell">
                <table class="settings-table trade-transactions-table scrollable-data-table investment-holdings-table" data-table-header data-table-summary-scope="${normalizedSummaryScope}" aria-label="Holdings columns and portfolio summary">
                    ${holdingsColumnGroupHtml}
                    <thead>
                        <tr>
                            <th>No.</th>
                            <th>Ticker</th>
                            <th>Average price</th>
                            <th>Last price</th>
                            <th>Position</th>
                            <th>Market value</th>
                            <th>Realized P&amp;L</th>
                            <th>Unrealized P&amp;L</th>
                            <th>%</th>
                        </tr>
                        ${summaryRowHtml}
                    </thead>
                </table>
                <div class="trade-transactions-wrap scrollable-data-table-scroll investment-holdings-table-scroll" data-table-scroll>
                    <table class="settings-table trade-transactions-table scrollable-data-table investment-holdings-table" data-table-body>
                        ${holdingsColumnGroupHtml}
                        <tbody>${rowsHtml}${brokerRewardRowHtml}</tbody>
                    </table>
                </div>
            </div>
        `;
    }

function bindHoldingsHistoryInteractions(holdingsPanel) {
        if (!holdingsPanel) return;
        bindInvestmentRewardsBreakdownControls(holdingsPanel);
        holdingsPanel.querySelectorAll('tr[data-investment-holdings-ticker]').forEach((row) => {
            if (row.dataset.historyHoverBound === '1') return;
            row.dataset.historyHoverBound = '1';
            const activateRelatedHistoryRow = () => {
                const ticker = row.dataset.investmentHoldingsTicker || '';
                const historyRow = runtime.getLatestHistoryRowForTicker(ticker);
                const ledgerNo = Number(historyRow?.dataset.investmentHistoryRow || 0);
                runtime.syncHoldingsChartHoverState(ticker, ledgerNo);
                if (!Number.isFinite(ledgerNo) || ledgerNo <= 0) return;
                runtime.activateInvestmentHistoryRows([ledgerNo], { behavior: 'auto', scroll: false });
            };
            const clearRelatedHistoryRow = () => {
                runtime.syncHoldingsChartHoverState('', 0);
                runtime.clearInvestmentHistoryHighlights();
            };
            row.addEventListener('mouseenter', activateRelatedHistoryRow);
            row.addEventListener('mouseleave', clearRelatedHistoryRow);
            row.addEventListener('focusin', activateRelatedHistoryRow);
            row.addEventListener('focusout', (event) => {
                if (row.contains(event.relatedTarget)) return;
                clearRelatedHistoryRow();
            });
        });
    }

function syncSelectedStockLinkState() {
        const expandedTicker = runtime.state.activeInvestmentView === 'stock_details'
            ? runtime.state.selectedInvestmentStockTicker : '';
        document.querySelectorAll('[data-investment-stock-link]').forEach((link) => {
            const ticker = runtime.normalizeInvestmentTicker(link.dataset.investmentStockTicker || '');
            const expanded = Boolean(expandedTicker) && ticker === expandedTicker;
            link.setAttribute('href', runtime.buildInvestmentStockDetailsHref(ticker));
            link.setAttribute('aria-expanded', String(expanded));
            link.classList.toggle('is-active', expanded);
        });
    }

function mountInvestmentHoldingsStockDetails() {
        const panel = runtime.investmentStockDetailsPanel;
        const shareActions = runtime.investmentShareActions;
        const toolbar = runtime.segmentedControl?.closest('.investment-view-segmented-wrap');
        const holdings = document.getElementById('investment_holdings_panel');
        if (!panel || !toolbar || !holdings) return;
        const expanded = runtime.state.activeInvestmentView === 'stock_details';
        const ticker = runtime.state.selectedInvestmentStockTicker;
        const scroll = holdings.querySelector('.investment-holdings-table-scroll');
        const rows = scroll?.querySelectorAll('tr[data-investment-holdings-ticker]') || [];
        const selectedRow = expanded ? Array.from(rows).find(
            (row) => runtime.normalizeInvestmentTicker(row.dataset.investmentHoldingsTicker) === ticker,
        ) : null;
        const previousRow = panel.closest('tr[data-investment-holding-detail]');
        const revealSelection = previousRow?.dataset.investmentHoldingDetail !== ticker;
        if (selectedRow && selectedRow.nextElementSibling === previousRow && previousRow) return;
        if (selectedRow && !revealSelection && !previousRow.isConnected) {
            // A table refresh can replace the closing row before its animation finishes.
            const previousReveal = previousRow.querySelector('.investment-holding-detail-reveal');
            if (holdingDetailAnimations.get(previousReveal)?.expanded === false) {
                finishHoldingDetailCollapse();
                selectedRow.querySelector('[data-investment-stock-link]')?.focus({preventScroll: true});
                return;
            }
        }

        panel.hidden = !selectedRow;
        if (!selectedRow) {
            document.getElementById('investment_view_surface_body')?.append(panel);
            if (shareActions && shareActions.parentElement !== toolbar) {
                toolbar.append(shareActions);
                runtime.syncInvestmentShareActionsPosition();
            }
            previousRow?.remove();
            syncSelectedStockLinkState();
            return;
        }
        const detailRow = selectedRow.parentElement.insertRow(selectedRow.sectionRowIndex + 1);
        detailRow.dataset.investmentHoldingDetail = ticker;
        const cell = detailRow.insertCell();
        cell.colSpan = selectedRow.cells.length;
        const content = document.createElement('div');
        content.className = 'investment-holding-detail-content';
        const actions = document.createElement('div');
        actions.className = 'investment-holding-detail-actions';
        const collapse = document.createElement('button');
        collapse.type = 'button';
        collapse.className = 'circular-icon-button investment-holding-detail-collapse';
        collapse.setAttribute('aria-label', `Collapse ${ticker} details`);
        collapse.setAttribute('aria-controls', panel.id);
        collapse.setAttribute('aria-expanded', 'true');
        collapse.addEventListener('click', () => {
            selectedRow.querySelector('[data-investment-stock-link]')?.focus({preventScroll: true});
            collapseHoldingDetail(selectedRow);
        });
        actions.append(collapse);
        if (shareActions) actions.append(shareActions);
        content.append(actions, panel);
        const reveal = document.createElement('div');
        reveal.className = 'investment-holding-detail-reveal';
        reveal.append(content);
        cell.append(reveal);
        runtime.syncInvestmentShareActionsPosition();
        previousRow?.remove();
        if (revealSelection && !runtime.state.investmentHoldingRowOpening) {
            window.requestAnimationFrame(() => {
                if (!detailRow.isConnected) return;
                runtime.revealInvestmentHoldingRow(scroll, selectedRow, detailRow);
            });
        }
        syncSelectedStockLinkState();
    }

const holdingDetailAnimations = new WeakMap();

function animateHoldingDetail(reveal, expanded, onFinish) {
        const previous = holdingDetailAnimations.get(reveal);
        const currentHeight = Number.parseFloat(getComputedStyle(reveal).height);
        const startHeight = expanded && !previous ? 0 : currentHeight;
        const endHeight = expanded ? Number.parseFloat(getComputedStyle(reveal.firstElementChild).height) : 0;
        previous?.animation.cancel();
        reveal.style.overflow = 'clip';
        const animation = reveal.animate([
            {height: `${startHeight}px`},
            {height: `${endHeight}px`},
        ], {duration: 320, easing: window.WorthwardMotion?.easingTokens?.spring || 'linear', fill: 'both'});
        holdingDetailAnimations.set(reveal, {animation, expanded});
        animation.addEventListener('finish', () => {
            if (holdingDetailAnimations.get(reveal)?.animation !== animation) return;
            holdingDetailAnimations.delete(reveal);
            onFinish?.();
            animation.cancel();
            reveal.style.removeProperty('overflow');
        }, {once: true});
    }

function expandHoldingDetail(row, reduceMotion, previousTop = null) {
        const detailRow = row.nextElementSibling;
        const reveal = detailRow.querySelector('.investment-holding-detail-reveal');
        const actions = reveal.querySelector('.investment-holding-detail-actions');
        const scroll = row.closest('.investment-holdings-table-scroll');
        if (!reduceMotion) {
            animateHoldingDetail(reveal, true, () => {
                if (detailRow.isConnected) runtime.revealInvestmentHoldingRow(scroll, row, actions);
            });
        }
        // Replacing a chart above the clicked row can move the row before the first frame.
        const preferredShift = previousTop === null ? 0 : row.getBoundingClientRect().top - previousTop;
        runtime.revealInvestmentHoldingRow(scroll, row, actions, preferredShift);
    }

function finishHoldingDetailCollapse() {
        runtime.state.investmentHistoryCurrentPage = 1;
        runtime.setInvestmentView('holdings');
    }

function collapseHoldingDetail(row) {
        const detailRow = row.nextElementSibling;
        const reveal = detailRow?.querySelector('.investment-holding-detail-reveal');
        if (!reveal || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            holdingDetailAnimations.get(reveal)?.animation.cancel();
            finishHoldingDetailCollapse();
        } else if (holdingDetailAnimations.get(reveal)?.expanded !== false) {
            animateHoldingDetail(reveal, false, () => {
                if (detailRow.isConnected) finishHoldingDetailCollapse();
            });
        }
    }

function syncInvestmentHoldingsOverviewLayout() {
        const panel = runtime.investmentChartPanel;
        if (!panel || panel.hidden || !panel.isConnected || !panel.getClientRects().length) return;
        runtime.syncInvestmentEquityChartViewport();
        runtime.scheduleInvestmentEquityRangePillUpdate();
        runtime.refreshPortfolioDonutOrbits(panel);
    }

function setInvestmentHoldingsOverviewExpanded(expanded, {animate = false} = {}) {
        runtime.state.investmentHoldingsOverviewExpanded = expanded;
        const holdings = document.getElementById('investment_holdings_panel');
        const panel = runtime.investmentChartPanel;
        const scroll = holdings?.querySelector('.investment-holdings-table-scroll');
        const body = scroll?.querySelector('tbody');
        let row = body?.querySelector('[data-investment-holdings-overview-row]');
        holdings?.querySelector('[data-investment-holdings-overview-toggle]')
            ?.setAttribute('aria-expanded', String(expanded));
        if (!panel) return;
        const parkPanel = () => {
            panel.hidden = true;
            if (panel.parentElement !== runtime.investmentViewSurfaceBody) {
                runtime.investmentViewSurfaceBody.append(panel);
            }
        };
        if (!row && expanded && body) {
            body.insertAdjacentHTML('afterbegin', `
                <tr data-investment-holdings-overview-row>
                    <td colspan="9">
                        <div class="investment-holding-detail-reveal">
                            <div class="investment-holding-detail-content investment-holdings-overview-content"></div>
                        </div>
                    </td>
                </tr>
            `);
            row = body.firstElementChild;
        }
        if (!row) {
            parkPanel();
            return;
        }
        const reveal = row.querySelector('.investment-holding-detail-reveal');
        const finish = () => {
            if (!row.isConnected) return;
            if (expanded) {
                syncInvestmentHoldingsOverviewLayout();
            } else {
                parkPanel();
                row.remove();
            }
        };
        if (expanded) {
            if (panel.parentElement !== reveal.firstElementChild) reveal.firstElementChild.append(panel);
            panel.hidden = false;
            if (animate) scroll.scrollTop = 0;
            window.requestAnimationFrame(syncInvestmentHoldingsOverviewLayout);
        }
        if (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            animateHoldingDetail(reveal, expanded, finish);
        } else {
            const previous = holdingDetailAnimations.get(reveal);
            holdingDetailAnimations.delete(reveal);
            previous?.animation.cancel();
            reveal.style.removeProperty('overflow');
            finish();
        }
    }

function bindHoldingsStockDetailsLinks(holdingsPanel) {
        if (!holdingsPanel) return;
        if (holdingsPanel.dataset.stockDetailsBound !== '1') {
            holdingsPanel.dataset.stockDetailsBound = '1';
            holdingsPanel.addEventListener('click', (event) => {
                if (!(event.target instanceof Element)) return;
                const summary = event.target.closest('.investment-holdings-summary-row');
                if (summary && holdingsPanel.contains(summary)) {
                    setInvestmentHoldingsOverviewExpanded(!runtime.state.investmentHoldingsOverviewExpanded, {animate: true});
                    runtime.syncInvestmentUrl({historyMode: 'push'});
                    runtime.rememberInvestmentPageState();
                    return;
                }
                const row = event.target.closest('.investment-holdings-table-scroll tr[data-investment-holdings-ticker]');
                if (!row || !holdingsPanel.contains(row)) return;
                const link = event.target.closest('[data-investment-stock-link]');
                if (link && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
                if (!link && event.target.closest('a, button, input, select, textarea')) return;
                event.preventDefault();
                const ticker = runtime.normalizeInvestmentTicker(row.dataset.investmentHoldingsTicker);
                const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                if (runtime.state.activeInvestmentView === 'stock_details'
                    && ticker === runtime.state.selectedInvestmentStockTicker) {
                    const reveal = row.nextElementSibling?.querySelector('.investment-holding-detail-reveal');
                    if (!reduceMotion && holdingDetailAnimations.get(reveal)?.expanded === false) {
                        expandHoldingDetail(row, reduceMotion);
                    } else {
                        collapseHoldingDetail(row);
                    }
                    return;
                }
                const scroll = row.closest('.investment-holdings-table-scroll');
                const replacingDetail = scroll.querySelector('tr[data-investment-holding-detail]');
                const rowTop = replacingDetail ? row.getBoundingClientRect().top : null;
                runtime.state.investmentHistoryCurrentPage = 1;
                runtime.state.investmentHoldingRowOpening = true;
                try {
                    runtime.selectInvestmentStockTicker(ticker, {focusView: true});
                } finally {
                    runtime.state.investmentHoldingRowOpening = false;
                }
                const detailRow = row.nextElementSibling;
                if (detailRow?.dataset.investmentHoldingDetail !== ticker) return;
                expandHoldingDetail(row, reduceMotion, rowTop);
            });
        }
        mountInvestmentHoldingsStockDetails();
        setInvestmentHoldingsOverviewExpanded(Boolean(runtime.state.investmentHoldingsOverviewExpanded));
        syncSelectedStockLinkState();
    }

function bindStockDetailsHistoryInteractions(stockDetailsPanel) {
        if (!stockDetailsPanel) return;
        const hoverContainer = stockDetailsPanel.querySelector('.investment-stock-details-table-shell')
            || stockDetailsPanel.querySelector('.investment-stock-details-table-host')
            || stockDetailsPanel;
        runtime.setInvestmentHoverContainerPayload(hoverContainer, null);
        runtime.bindInvestmentHoverContainerPersistence(hoverContainer);
        stockDetailsPanel.querySelectorAll('tr[data-investment-stock-detail-ledger]').forEach((row) => {
            if (row.dataset.stockHistoryBound === '1') return;
            row.dataset.stockHistoryBound = '1';
            const activateRelatedHistoryRow = () => {
                const ledgerNo = Number(row.dataset.investmentStockDetailLedger || 0);
                if (!Number.isFinite(ledgerNo) || ledgerNo <= 0) return;
                const hoverPayload = {
                    hoverTicker: ensureSelectedInvestmentStockTicker(),
                    hoverLedgerNo: ledgerNo,
                    historyLedgerNos: [ledgerNo],
                    stockDetailLedgerNos: [ledgerNo],
                    interactionLedgerNo: ledgerNo,
                    historyBehavior: 'auto',
                    historyScroll: true,
                    stockDetailBehavior: 'auto',
                    stockDetailScroll: false,
                };
                runtime.setInvestmentHoverContainerPayload(hoverContainer, hoverPayload);
                runtime.syncInvestmentHoverLinkedViews(hoverPayload);
            };
            const clearRelatedHistoryRow = () => {
                if (hoverContainer instanceof HTMLElement && hoverContainer.matches(':hover')) return;
                runtime.clearInvestmentChartLinkedHoverState();
            };
            row.addEventListener('mouseenter', activateRelatedHistoryRow);
            row.addEventListener('mouseleave', clearRelatedHistoryRow);
            row.addEventListener('focusin', activateRelatedHistoryRow);
            row.addEventListener('focusout', (event) => {
                if (row.contains(event.relatedTarget)) return;
                clearRelatedHistoryRow();
            });
        });
    }

function getAvailableInvestmentStockTickers() {
        if (Array.isArray(runtime.state.investmentTickerSummariesCache) && runtime.state.investmentTickerSummariesCache.length) {
            return runtime.state.investmentTickerSummariesCache
                .map((summary) => runtime.normalizeInvestmentTicker(summary?.ticker))
                .filter(Boolean);
        }
        return Array.from(new Set((Array.isArray(runtime.state.investmentProcessedTransactionsCache) ? runtime.state.investmentProcessedTransactionsCache : [])
            .filter((txn) => runtime.shouldTrackHoldingTicker(txn))
            .map((txn) => runtime.getInvestmentCanonicalTicker(txn?.ticker))
            .filter(Boolean)));
    }

function ensureSelectedInvestmentStockTicker() {
        const availableTickers = getAvailableInvestmentStockTickers();
        if (!availableTickers.length) {
            const locationTicker = runtime.getInvestmentLocationTicker();
            if (locationTicker) {
                runtime.state.selectedInvestmentStockTicker = locationTicker;
            }
            runtime.rememberInvestmentPageState({ ticker: runtime.state.selectedInvestmentStockTicker || '' });
            return runtime.normalizeInvestmentTicker(runtime.state.selectedInvestmentStockTicker || '');
        }
        if (!availableTickers.includes(runtime.state.selectedInvestmentStockTicker)) {
            runtime.state.selectedInvestmentStockTicker = availableTickers[0];
        }
        runtime.rememberInvestmentPageState({ ticker: runtime.state.selectedInvestmentStockTicker });
        return runtime.state.selectedInvestmentStockTicker;
    }

function buildInvestmentStockDonutMarkup(summary, profile) {
        const logoUrl = runtime.resolveInvestmentLogoUrl(profile, summary?.ticker || 'stock');
        const ticker = runtime.escapeHtml(summary?.ticker || 'Ticker');
        const logoMarkup = logoUrl
            ? `<img class="portfolio-donut-logo investment-stock-details-donut-logo" src="${runtime.escapeHtml(logoUrl)}" alt="${ticker} logo" loading="eager" decoding="async" data-ticker="${ticker}" data-style-token-donut-angle="44.4">`
            : '';
        return `
            <div class="style-token-portfolio-donut-shell investment-stock-details-donut-shell">
                <div class="portfolio-donut-orbit style-token-portfolio-donut-orbit investment-stock-details-donut-orbit" aria-hidden="true">
                    <div class="portfolio-donut-logo-layer investment-stock-details-donut-logo-layer">
                        ${logoMarkup}
                    </div>
                    <div class="portfolio-donut investment-stock-details-donut" style="--portfolio-donut-fill: ${runtime.STOCK_DETAILS_DONUT_GRAY_FILL};"></div>
                </div>
            </div>
        `;
    }

    return {
        renderInvestmentRewardsBreakdown,
        syncInvestmentRewardsBreakdown,
        syncInvestmentFormLayout,
        setInvestmentSharedChartDateRange,
        getInvestmentSharedChartDateRange,
        constrainTickerDatesToSharedRange,
        renderHoldingsTable,
        bindHoldingsHistoryInteractions,
        syncSelectedStockLinkState,
        bindHoldingsStockDetailsLinks,
        setInvestmentHoldingsOverviewExpanded,
        syncInvestmentHoldingsOverviewLayout,
        mountInvestmentHoldingsStockDetails,
        bindStockDetailsHistoryInteractions,
        getAvailableInvestmentStockTickers,
        ensureSelectedInvestmentStockTicker,
        buildInvestmentStockDonutMarkup,
    };
}

