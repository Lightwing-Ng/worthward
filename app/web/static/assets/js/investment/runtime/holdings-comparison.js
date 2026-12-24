/* One range selection for the two visible Holdings plots. Code version: v1.0.0 */

export function createHoldingsComparison(runtime) {
    const {state} = runtime;
    const bindings = new Map();
    const paired = () => state.activeInvestmentView === 'stock_details'
        && state.investmentHoldingsOverviewExpanded === true;

    function equityOptions() {
        return paired() ? runtime.INVESTMENT_STOCK_DETAILS_RANGE_OPTIONS : runtime.INVESTMENT_EQUITY_RANGE_OPTIONS;
    }

    function paintRanges() {
        bindings.forEach(({control, update}, name) => {
            const value = name === 'equity' ? state.selectedInvestmentEquityRange : state.selectedInvestmentStockDetailsRange;
            const inputs = Array.from(control.querySelectorAll('input[type="radio"]'));
            const index = inputs.findIndex((input) => input.value === value);
            if (index < 0) return;
            inputs[index].checked = true;
            control.dataset.active = value;
            control.style.setProperty('--segmented-active-index', String(index));
            update();
        });
    }

    function bindHoldingsRange(name, control, signal, redraw) {
        const equity = name === 'equity';
        const update = equity ? runtime.updateInvestmentEquityRangePill : runtime.updateInvestmentStockDetailsRangePill;
        const inputName = equity ? 'investment_equity_range' : 'investment_stock_details_range';
        const binding = {control, update, redraw};
        bindings.set(name, binding);
        signal.addEventListener('abort', () => {
            if (bindings.get(name) === binding) bindings.delete(name);
        }, {once: true});
        paintRanges();
        control.addEventListener('change', ({target}) => {
            if (!(target instanceof HTMLInputElement) || target.name !== inputName || !target.checked) return;
            const range = equity ? runtime.normalizeInvestmentEquityRange(target.value)
                : runtime.normalizeInvestmentStockDetailsRange(target.value);
            if (equity || paired()) state.selectedInvestmentEquityRange = range;
            if (!equity || paired()) state.selectedInvestmentStockDetailsRange = range;
            runtime.rememberInvestmentPageState({
                range: state.selectedInvestmentStockDetailsRange,
                equityRange: state.selectedInvestmentEquityRange,
            });
            runtime.syncInvestmentUrl({historyMode: 'replace'});
            paintRanges();
            runtime.syncSelectedStockLinkState();
            // One pending selection across both controls. Use the current bindings
            // so a ticker replacement cannot redraw a detached chart.
            runtime.runAfterInvestmentPillFrame('holdings-range', () => {
                if (signal.aborted || !control.isConnected) return;
                if (equity || paired()) bindings.get('equity')?.redraw();
                if (!equity || paired()) bindings.get('ticker')?.redraw();
            });
        }, {signal});
    }

    function reconcileHoldingsRanges(source = 'equity') {
        const previous = state.selectedInvestmentEquityRange;
        if (paired()) {
            const value = source === 'ticker' ? state.selectedInvestmentStockDetailsRange : previous;
            const range = runtime.normalizeInvestmentStockDetailsRange(value);
            state.selectedInvestmentStockDetailsRange = range;
            state.selectedInvestmentEquityRange = range;
        } else if (previous === 'auto') {
            state.selectedInvestmentEquityRange = 'max';
        }
        const control = bindings.get('equity')?.control;
        // Auto needs a ticker. Leave the canvas and the allocation donut mounted.
        if (control && Number(control.dataset.optionCount) !== equityOptions().length) {
            const shell = control.closest('.investment-stock-details-range-shell');
            if (shell) {
                shell.outerHTML = runtime.renderInvestmentEquityRangeControl();
                runtime.bindInvestmentEquityRangeControls(state.investmentChartPointsCache);
            }
        }
        paintRanges();
        if (state.investmentUrlStateApplying) return;
        // Opening or closing the overview changes the end date used for
        // a stale ticker even when the selected range stays the same.
        if (source === 'ticker' && state.activeInvestmentView === 'stock_details') {
            bindings.get('ticker')?.redraw();
        }
        if (previous !== state.selectedInvestmentEquityRange || previous === 'auto') {
            bindings.get('equity')?.redraw();
        }
    }

    function equityRangeDates(dates, range) {
        if (!paired() || range !== 'auto') return runtime.getInvestmentEquityRangeLabels(dates, range);
        const ticker = state.selectedInvestmentStockTicker;
        const rows = runtime.buildSafeInvestmentStockDetailRows(state.investmentProcessedTransactionsCache, ticker);
        const context = runtime.getInvestmentStockDetailsAutoRangeContext(ticker, rows);
        return runtime.getInvestmentStockDetailsRangeLabels(dates, range, context);
    }

    function tickerRangeDates(labels, range, context) {
        const select = range === '1m' ? runtime.getInvestmentEquityRangeLabels : runtime.getInvestmentStockDetailsRangeLabels;
        if (!paired()) return select(labels, range, context);
        // A stale final quote must not move the comparison's start into an earlier month.
        const calendar = runtime.getInvestmentSharedChartDateRange(labels);
        const dates = select(calendar, range, context);
        if (!dates.length) return [];
        return labels.filter((date) => date >= dates[0] && date <= dates.at(-1));
    }

    return {bindHoldingsRange, reconcileHoldingsRanges, equityOptions, equityRangeDates, tickerRangeDates};
}
