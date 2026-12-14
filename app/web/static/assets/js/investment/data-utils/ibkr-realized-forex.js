/**
 * IBKR realized Forex from accepted performance reports and matched Forex P/L Details.
 * Code version: v1.0.0
 * - Fixed: Dated conversions preserve each report or detail's IBKR account.
 */

function reportDate(value) {
    return String(value ?? '').trim().match(/^(\d{4}-\d{2}-\d{2})(?:$|[,T ])/u)?.[1] || '';
}

function getAcceptedReports(payload, getTransactionLotScope) {
    const reports = new Map();
    function addReport(broker, report) {
        if (broker !== 'ibkr' || report?.performance_snapshot_authoritative !== true
            || report.performance_snapshot_source !== 'ibkr_csv_realized_summary') return;
        const account = report.account_id ?? report.account;
        if (!account || account === 'multiple') return;
        const {accountToken} = getTransactionLotScope({broker, account});
        if (!reports.has(accountToken)) reports.set(accountToken, report);
    }
    for (const report of Object.values(payload?.broker_snapshots || {})) {
        addReport(report?.broker, report);
    }
    addReport('ibkr', payload?.broker_summaries?.ibkr);
    if (payload?.broker === 'ibkr') {
        addReport('ibkr', {...payload.summary, ...payload});
    }
    return reports;
}

function firstReportWindow(report, payload) {
    const firstId = report.performance_snapshot_realized_evidence_ids?.[0] || report.performance_snapshot_evidence_id;
    const evidence = firstId && report.evidence?.find((entry) => entry.evidence_id === firstId);
    const digests = new Set(evidence?.source_artifact_sha256 || []);
    const artifacts = (payload?.source_artifacts || []).filter((artifact) => (
        artifact.source_kind === 'ibkr_realized_summary_csv'
        && (digests.has(artifact.sha256) || (!firstId && report.broker === 'ibkr'
            && payload.broker === 'ibkr' && report.account === payload.account))
    ));
    if (artifacts.length !== 1) return null;
    return artifacts[0];
}

export function getIbkrRealizedForexPnl(transactions, {
    payload, brokerCode = 'all', asOfDate = '', includeDateOnlyThroughAsOf = true, getTransactionLotScope,
    convertAmountToBaseCurrency, fxTimeline, baseCurrency = 'USD',
}) {
    if (brokerCode !== 'all' && brokerCode !== 'ibkr') return 0;
    let total = 0;
    const boundaries = new Map();
    function convert(rawValue, currency, date, accountToken) {
        const amount = rawValue === null || rawValue === undefined || String(rawValue).trim() === ''
            ? NaN : Number(rawValue);
        if (!Number.isFinite(amount) || !/^[A-Z]{3}$/.test(currency || '')) return NaN;
        if (currency === baseCurrency || amount === 0) return amount;
        return convertAmountToBaseCurrency(amount, currency, date, fxTimeline, baseCurrency, {
            broker: 'ibkr', accountToken,
        });
    }
    for (const [account, report] of getAcceptedReports(payload, getTransactionLotScope)) {
        const window = firstReportWindow(report, payload);
        const date = reportDate(report.performance_snapshot_as_of || window?.statement_period_end);
        if (asOfDate && (date > asOfDate || (!includeDateOnlyThroughAsOf && date === asOfDate))) continue;
        for (const [symbol, row] of Object.entries(report.performance_snapshot || {})) {
            if (row?.asset_category !== 'Forex') continue;
            if (!date) return NaN;
            total += convert(row.realized_total, row.currency || report.base_currency, date, account);
            boundaries.set(`${account}|${symbol}`, {
                start: reportDate(window?.statement_period_start), end: date,
            });
        }
    }
    // The importer attaches each native detail to exactly one canonical fill.
    // The report's disposal date, which can precede booking, owns the closed boundary.
    for (const transaction of transactions || []) {
        const source = transaction?.source;
        if (transaction?.type !== 'forex_trade_component'
            || source?.broker_realized_pnl_source !== 'ibkr_forex_pnl_details') continue;
        const {broker, accountToken} = getTransactionLotScope(transaction);
        if (broker !== 'ibkr') continue;
        const date = reportDate(source.broker_realized_pnl_date || source.broker_realized_pnl_datetime);
        const symbol = source.broker_realized_pnl_ticker;
        if (asOfDate && (date > asOfDate || reportDate(transaction.date) > asOfDate)) continue;
        if (!date || !symbol || accountToken === 'missing-account') return NaN;
        const interval = boundaries.get(`${accountToken}|${symbol}`);
        if (interval && date >= interval.start && date <= interval.end) continue;
        total += convert(
            transaction.broker_realized_pnl_raw ?? transaction.normalized?.broker_realized_pnl,
            source.broker_realized_pnl_currency,
            date,
            accountToken,
        );
    }
    return total;
}
