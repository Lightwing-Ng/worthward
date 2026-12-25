/**
 * Equity chart point selection, ledger indexes, and series values.
 *
 * Code version: v1.1.0
 */

export function buildInvestmentEquityChartRenderState(
    runtime,
    roundInvestmentChartCurrencyValue,
    chartPoints,
    overviewIntradayLinePoints,
) {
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
    const selectDates = runtime.equityRangeDates ?? runtime.getInvestmentEquityRangeLabels;
    const visibleRangeLabels = new Set(selectDates(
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
