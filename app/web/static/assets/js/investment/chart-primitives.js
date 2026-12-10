/**
 * Shared tooltip rendering for the Investment portfolio and ticker charts.
 *
 * Code version: v1.0.0
 */

export function hideInvestmentChartTooltip(dataAttribute) {
    document.querySelector(`[${dataAttribute}="1"]`)?.classList.remove('is-visible');
}

export function getOrCreateInvestmentChartTooltip(dataAttribute) {
    const existing = document.querySelector(`[${dataAttribute}="1"]`);
    if (existing) return existing;

    const tooltip = document.createElement('div');
    tooltip.className = 'chart-tooltip';
    tooltip.setAttribute(dataAttribute, '1');
    tooltip.style.position = 'fixed';
    tooltip.style.left = '0px';
    tooltip.style.top = '0px';
    tooltip.innerHTML = '<p class="chart-tooltip-date"></p><div class="chart-tooltip-list"></div>';
    document.body.appendChild(tooltip);
    return tooltip;
}

export function renderInvestmentChartTooltipRows(list, rows) {
    if (!list) return;
    while (list.children.length > rows.length) list.lastElementChild.remove();
    rows.forEach(({pnlKey, color, label, formattedValue, value, valueClass}, index) => {
        let element = list.children[index];
        if (!element) {
            element = document.createElement('div');
            element.className = 'chart-tooltip-row';
            element.innerHTML = '<span class="chart-tooltip-dot" aria-hidden="true"></span>'
                + '<span aria-hidden="true"></span><span class="chart-tooltip-label"></span>'
                + '<span class="chart-tooltip-value"></span>';
            list.appendChild(element);
        }
        const [dot, , labelElement, valueElement] = element.children;
        if (pnlKey) {
            if (element.dataset.investmentTooltipPnl !== pnlKey) {
                element.dataset.investmentTooltipPnl = pnlKey;
            }
        } else {
            delete element.dataset.investmentTooltipPnl;
        }
        if (dot.style.backgroundColor !== color) dot.style.backgroundColor = color;
        if (labelElement.textContent !== label) labelElement.textContent = label;
        const valueText = formattedValue ?? value;
        if (valueElement.textContent !== valueText) valueElement.textContent = valueText;
        const className = valueClass ? `chart-tooltip-value ${valueClass}` : 'chart-tooltip-value';
        if (valueElement.className !== className) valueElement.className = className;
    });
}
