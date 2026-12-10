/* Code version: v0.4.1 */
(() => {
    const bootstrap = window.WORTHWARD_BOOTSTRAP = window.WORTHWARD_BOOTSTRAP || {};
    const dcaThemeState = bootstrap.dcaThemeState = bootstrap.dcaThemeState || {};
    const chartAxis = window.WORTHWARD_CHART_AXIS || {};
    const resolveShareView = () => (
        window.WORTHWARD_APP?.currentView === "backtest"
            && window.WORTHWARD_APP?.selectedStrategyId === "dca"
            ? "backtest"
            : "dca"
    );

    const readThemeTokens = () => (
        typeof chartAxis.readThemeTokens === "function"
            ? chartAxis.readThemeTokens({
                text: "#111111",
                muted: "#8e8e93",
                accentPrimary: "#0055cc",
                accentSecondary: "#ff2f92",
                accentPositive: "#22c55e",
            })
            : (() => {
                const theme = window.WORTHWARD_APP?.theme || {};
                const computed = getComputedStyle(document.body);
                return {
                    text: computed.getPropertyValue("--theme-text").trim() || theme.text || "#111111",
                    muted: computed.getPropertyValue("--theme-muted").trim() || theme.muted || "#8e8e93",
                    accentPrimary: computed.getPropertyValue("--theme-accent-primary").trim() || theme.accent_primary || "#0055cc",
                    accentSecondary: computed.getPropertyValue("--theme-accent-secondary").trim() || theme.accent_secondary || "#ff2f92",
                    accentPositive: computed.getPropertyValue("--theme-accent-positive").trim() || theme.accent_positive || "#22c55e",
                };
            })()
    );

    const bindColorSchemeRefresh = (callback) => {
        if (dcaThemeState.mediaCleanup) {
            dcaThemeState.mediaCleanup();
            dcaThemeState.mediaCleanup = null;
        }
        const media = window.matchMedia("(prefers-color-scheme: dark)");
        let frame = 0;
        const handler = () => {
            if (frame) return;
            frame = window.requestAnimationFrame(() => {
                frame = 0;
                callback();
            });
        };
        const cleanups = [];
        if (typeof media.addEventListener === "function") {
            media.addEventListener("change", handler);
            cleanups.push(() => media.removeEventListener("change", handler));
        } else if (typeof media.addListener === "function") {
            media.addListener(handler);
            cleanups.push(() => media.removeListener(handler));
        }
        window.addEventListener("worthward:theme-mode-change", handler);
        cleanups.push(() => window.removeEventListener("worthward:theme-mode-change", handler));
        dcaThemeState.mediaCleanup = () => {
            if (frame) window.cancelAnimationFrame(frame);
            cleanups.forEach((cleanup) => cleanup());
        };
        return dcaThemeState.mediaCleanup;
    };

    const buildTableAlignmentSync = (tableShell, scrollContainer, scrollbarVariableName) => {
        if (!(tableShell instanceof HTMLElement) || !(scrollContainer instanceof HTMLElement)) return null;

        let frameId = 0;
        let resizeObserver = null;

        const syncAlignment = () => {
            frameId = 0;
            const scrollbarWidth = Math.max(0, scrollContainer.offsetWidth - scrollContainer.clientWidth);
            tableShell.style.setProperty(scrollbarVariableName, `${scrollbarWidth}px`);
        };

        const scheduleAlignmentSync = () => {
            if (frameId) return;
            frameId = window.requestAnimationFrame(syncAlignment);
        };

        scheduleAlignmentSync();
        window.addEventListener("resize", scheduleAlignmentSync);

        if (window.ResizeObserver) {
            resizeObserver = new ResizeObserver(() => {
                scheduleAlignmentSync();
            });
            resizeObserver.observe(tableShell);
            resizeObserver.observe(scrollContainer);
            const bodyTable = scrollContainer.querySelector("table");
            if (bodyTable instanceof HTMLElement) {
                resizeObserver.observe(bodyTable);
            }
        }

        return () => {
            if (frameId) {
                window.cancelAnimationFrame(frameId);
                frameId = 0;
            }
            window.removeEventListener("resize", scheduleAlignmentSync);
            resizeObserver?.disconnect();
            tableShell.style.removeProperty(scrollbarVariableName);
        };
    };

    const buildPixelPaddedYScale = (canvas, datasets, paddingPx) => {
        const values = datasets.flat().filter((value) => Number.isFinite(value));
        if (!values.length || !(canvas instanceof HTMLCanvasElement)) return {};
        const rect = canvas.getBoundingClientRect();
        const height = Math.max(rect.height || canvas.height || 1, 1);
        const minValue = Math.min(...values);
        const maxValue = Math.max(...values);
        if (minValue === maxValue) {
            const basePadding = Math.max(Math.abs(minValue) * 0.08, 1);
            return {
                min: minValue - basePadding,
                max: maxValue + basePadding,
            };
        }
        const valueSpan = maxValue - minValue;
        const valuePadding = (valueSpan / height) * Math.max(paddingPx, 0);
        return {
            min: minValue - valuePadding,
            max: maxValue + valuePadding,
        };
    };

    const initDcaWorkspace = () => {
        const state = window.WORTHWARD_APP;
        const isUnifiedBacktestDca = state?.currentView === "backtest" && state.selectedStrategyId === "dca";
        bootstrap.dcaTradeDetailsCleanup?.();
        bootstrap.dcaTableAlignmentCleanup?.();
        bootstrap.dcaChartCleanup?.();
        dcaThemeState.mediaCleanup?.();
        bootstrap.dcaTradeDetailsCleanup = null;
        bootstrap.dcaTableAlignmentCleanup = null;
        bootstrap.dcaChartCleanup = null;
        dcaThemeState.mediaCleanup = null;
        if (!state || (!isUnifiedBacktestDca && state.currentView !== "dca") || !window.Chart || !state.dcaResult) return;

        const priceCanvas = document.getElementById("tradePriceChart");
        const equityCanvas = document.getElementById("tradeEquityChart");
        if (!(priceCanvas instanceof HTMLCanvasElement) || !(equityCanvas instanceof HTMLCanvasElement)) return;

        const existingPriceChart = window.Chart.getChart?.(priceCanvas);
        const existingEquityChart = window.Chart.getChart?.(equityCanvas);
        if (existingPriceChart) existingPriceChart.destroy();
        if (existingEquityChart) existingEquityChart.destroy();

        const resolvedTheme = readThemeTokens();
        const readGuideColor = () => getComputedStyle(document.body)
            .getPropertyValue("--theme-muted-soft").trim() || resolvedTheme.muted;
        let guideColor = readGuideColor();
        let axisFontFamily = getComputedStyle(document.body).fontFamily;
        const {dcaResult} = state;
        const labels = Array.isArray(dcaResult.chart?.dates) ? dcaResult.chart.dates : [];
        const rawDates = Array.isArray(dcaResult.chart?.raw_dates) ? dcaResult.chart.raw_dates : [];
        const close = Array.isArray(dcaResult.chart?.close) ? dcaResult.chart.close.map((value) => Number(value || 0)) : [];
        const equity = Array.isArray(dcaResult.chart?.equity) ? dcaResult.chart.equity.map((value) => Number(value || 0)) : [];
        const plannedCapital = Number(dcaResult.summary?.planned_capital || 0);
        const allInEquity = Array.isArray(dcaResult.chart?.all_in_equity)
            ? dcaResult.chart.all_in_equity.map((value) => (Number.isFinite(Number(value)) ? Number(value) : null))
            : [];
        const trades = Array.isArray(dcaResult.trades) ? dcaResult.trades : [];
        if (!labels.length || !close.length || !equity.length || !allInEquity.length) return;

        const tradeChartStack = priceCanvas.closest(".trade-chart-stack");
        if (!tradeChartStack) return;
        const isTradeDetailsEnabled = () => {
            if (!isUnifiedBacktestDca) return true;
            if (typeof bootstrap.backtestTradeDetails?.isEnabled === "function") {
                return bootstrap.backtestTradeDetails.isEnabled();
            }
            const input = document.getElementById("show_trade_details");
            return !(input instanceof HTMLInputElement) || input.checked;
        };
        const chartYPaddingPx = 5;
        const fixedYAxisWidth = 72;
        const contributionByIndex = new Map();
        const indexByDate = new Map();
        rawDates.forEach((value, index) => {
            indexByDate.set(String(value), index);
            const normalized = String(value || "").replace(/-/g, "/");
            indexByDate.set(normalized, index);
        });
        trades.forEach((trade) => {
            const rawTradeDate = String(trade.raw_date || "");
            const index = indexByDate.get(rawTradeDate)
                ?? indexByDate.get(rawTradeDate.replace(/-/g, "/"))
                ?? indexByDate.get(String(trade.date || ""));
            if (!Number.isInteger(index)) return;
            const amount = Number(trade.amount || 0);
            contributionByIndex.set(index, {
                price: Number(trade.price || 0),
                amount,
            });
        });

        const svgMarkerViewBox = {width: 20.3027, height: 20.5176};
        const svgMarkerTip = {x: 9.9707, y: 0.00976562};
        const svgMarkerPath = new Path2D("M19.9414 19.1406C19.9414 18.6914 19.7461 18.3398 19.5117 17.8516L11.4844 1.26953C11.0254 0.332031 10.5859 0.00976562 9.9707 0.00976562C9.36523 0.00976562 8.92578 0.332031 8.45703 1.26953L0.439453 17.8516C0.195312 18.3496 0 18.7012 0 19.1504C0 20 0.634766 20.5176 1.64062 20.5176L18.3105 20.5078C19.3066 20.5078 19.9414 19.9902 19.9414 19.1406Z");

        const moneyFormatters = new Map();
        const formatMoney = (value, digits = 2) => {
            if (!moneyFormatters.has(digits)) {
                moneyFormatters.set(digits, new Intl.NumberFormat("en-US", {
                    minimumFractionDigits: digits,
                    maximumFractionDigits: digits,
                }));
            }
            return moneyFormatters.get(digits).format(value);
        };
        const formatStockPriceAxisValue = (value) => {
            if (typeof chartAxis.formatStockPriceAxisValue === "function") {
                return chartAxis.formatStockPriceAxisValue(value);
            }
            const numericValue = Number(value);
            if (!Number.isFinite(numericValue)) return "";
            return formatMoney(numericValue, Math.abs(numericValue) >= 100 ? 0 : 2);
        };
        const buildYAxisTicks = (fractionDigits, valueFormatter = null) => ({
            color: resolvedTheme.muted,
            display: true,
            padding: 8,
            callback(value) {
                const numericValue = Number(value || 0);
                return typeof valueFormatter === "function"
                    ? valueFormatter(numericValue)
                    : formatMoney(numericValue, fractionDigits);
            },
        });
        const escapeHtml = (value) => String(value)
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#39;");
        const renderNumericCell = (value, digits = 2) => {
            const formatted = formatMoney(value, digits);
            const renderer = window.WORTHWARD_NUMERIC_DISPLAY?.renderNumericDisplayContent;
            return typeof renderer === "function" ? renderer(formatted) : escapeHtml(formatted);
        };
        const numericTradeValue = (trade, key, fallback = 0) => {
            const value = Number(trade?.[key]);
            return Number.isFinite(value) ? value : fallback;
        };
        const formatReturn = (value) => `${value >= 0 ? "" : "-"}${Math.abs(value).toFixed(2)}%`;

        const parseRawDate = (value) => {
            const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
            if (!match) return null;
            return `${Number(match[3])} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(match[2]) - 1]} ${match[1]}`;
        };

        const axisLabelLines = labels.map((label, index) => {
            const [day = "", month = "", year = ""] = (
                parseRawDate(rawDates[index]) || String(label || "")
            ).split(" ");
            return [`${day} ${month}`.trim(), year];
        });
        const axisLayouts = new WeakMap();
        let activeHoverIndex = -1;

        const xAxisLabelPlugin = {
            id: "dcaXAxisLabelPlugin",
            afterDraw(chart) {
                const xAxisCanvas = isTradeDetailsEnabled() ? equityCanvas : priceCanvas;
                if (chart.canvas !== xAxisCanvas) return;
                const {ctx, chartArea, scales} = chart;
                const xScale = scales?.x;
                if (!chartArea || !xScale || !labels.length) return;
                const baselineY = chartArea.bottom;
                const lineHeight = 10;
                ctx.save();
                ctx.fillStyle = resolvedTheme.muted;
                ctx.font = `400 12px ${axisFontFamily}`;
                ctx.textBaseline = "top";
                const nextLayoutKey = [
                    chart.width,
                    chartArea.left,
                    chartArea.right,
                    ctx.font,
                    document.fonts?.status || "",
                ].join(":");
                let cachedLayout = axisLayouts.get(chart);
                if (nextLayoutKey !== cachedLayout?.key) {
                    const ticks = chartAxis.layoutDateAxisTicks({
                        count: labels.length,
                        getPixel: (index) => xScale.getPixelForValue(index),
                        measureWidth: (index) => Math.max(
                            0,
                            ...axisLabelLines[index].map((line) => ctx.measureText(line).width),
                        ),
                        boundsLeft: 0,
                        boundsRight: chart.width,
                        getKey: (index) => rawDates[index] || labels[index],
                    });
                    cachedLayout = {key: nextLayoutKey, ticks};
                    axisLayouts.set(chart, cachedLayout);
                }
                const badgeRect = !hoverDateLabel.hidden
                    ? hoverDateLabel.getBoundingClientRect()
                    : null;
                const canvasRect = badgeRect ? chart.canvas.getBoundingClientRect() : null;
                const badgeScaleX = canvasRect?.width > 0 ? chart.width / canvasRect.width : 0;
                const badgeScaleY = canvasRect?.height > 0 ? chart.height / canvasRect.height : 0;
                const badgeBounds = badgeRect && badgeScaleX > 0 && badgeScaleY > 0
                    ? {
                        left: (badgeRect.left - canvasRect.left) * badgeScaleX,
                        right: (badgeRect.right - canvasRect.left) * badgeScaleX,
                        top: (badgeRect.top - canvasRect.top) * badgeScaleY,
                        bottom: (badgeRect.bottom - canvasRect.top) * badgeScaleY,
                    }
                    : null;
                cachedLayout.ticks.forEach((tick) => {
                    const [firstLine, secondLine] = axisLabelLines[tick.index];
                    ctx.textAlign = tick.align;
                    if (badgeBounds && badgeBounds.bottom > baselineY && badgeBounds.top < baselineY + (2 * lineHeight)) {
                        const textWidth = Math.max(ctx.measureText(firstLine).width, ctx.measureText(secondLine).width);
                        const textLeft = tick.x - (
                            tick.align === "right" ? textWidth : tick.align === "center" ? textWidth / 2 : 0
                        );
                        if (textLeft < badgeBounds.right && textLeft + textWidth > badgeBounds.left) return;
                    }
                    ctx.fillText(firstLine, tick.x, baselineY);
                    ctx.fillText(secondLine, tick.x, baselineY + lineHeight);
                });
                ctx.restore();
            },
        };

        const priceHoverGuidePlugin = {
            id: "dcaPriceHoverGuidePlugin",
            afterDatasetsDraw(chart) {
                const {ctx, chartArea, scales} = chart;
                const price = Number(close[activeHoverIndex]);
                const y = Number(scales?.y?.getPixelForValue(price));
                if (
                    chart.canvas !== priceCanvas
                    || !chartArea
                    || !Number.isInteger(activeHoverIndex)
                    || activeHoverIndex < 0
                    || !Number.isFinite(price)
                    || !Number.isFinite(y)
                    || y < chartArea.top
                    || y > chartArea.bottom
                ) {
                    chart._activeDcaPriceGuideBounds = null;
                    return;
                }
                ctx.save();
                ctx.strokeStyle = guideColor;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(chartArea.left, y);
                ctx.lineTo(chartArea.right, y);
                ctx.stroke();
                ctx.restore();
                chartAxis.drawYAxisValueBadge(chart, {
                    y,
                    value: price,
                    formattedValue: formatMoney(price),
                    formatTickLabel: formatStockPriceAxisValue,
                    fillColor: resolvedTheme.accentPrimary,
                    boundsProperty: "_activeDcaPriceGuideBounds",
                    boundsAliases: {price},
                });
            },
        };

        const contributionMarkerPlugin = {
            id: "dcaContributionMarkerPlugin",
            afterDatasetsDraw(chart) {
                if (!isTradeDetailsEnabled() || chart.canvas !== priceCanvas) return;
                const meta = chart.getDatasetMeta(0);
                const yScale = chart.scales?.y;
                if (!meta?.data?.length || !yScale) return;
                const {ctx} = chart;
                ctx.save();
                ctx.fillStyle = resolvedTheme.accentPrimary;
                contributionByIndex.forEach((marker, index) => {
                    const point = meta.data[index];
                    if (!point || !Number.isFinite(point.x)) return;
                    const y = yScale.getPixelForValue(marker.price);
                    if (!Number.isFinite(y)) return;
                    const sizePx = 8;
                    const scale = sizePx / svgMarkerViewBox.width;
                    ctx.save();
                    ctx.fillStyle = resolvedTheme.accentPositive;
                    ctx.translate(point.x, y);
                    ctx.scale(scale, scale);
                    ctx.translate(-svgMarkerTip.x, -svgMarkerTip.y);
                    ctx.fill(svgMarkerPath);
                    ctx.restore();
                });
                ctx.restore();
            },
        };

        const commonOptions = {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            layout: {padding: {bottom: 22}},
            interaction: {
                intersect: false,
                mode: "index",
            },
            plugins: {
                legend: {display: false},
                tooltip: {enabled: false},
            },
            scales: {
                x: {
                    display: false,
                    grid: {display: false},
                    border: {display: false},
                },
                y: {
                    grid: {display: false},
                    border: {display: false},
                    afterFit: (scale) => {
                        scale.width = fixedYAxisWidth;
                    },
                    ticks: buildYAxisTicks(0),
                },
            },
        };

        const hoverLine = document.createElement("div");
        hoverLine.className = "trade-chart-hover-line";
        tradeChartStack.querySelector(".trade-chart-hover-line")?.remove();
        tradeChartStack.appendChild(hoverLine);

        const hoverDateLabel = document.createElement("div");
        hoverDateLabel.className = "trade-chart-hover-date-label";
        hoverDateLabel.setAttribute("aria-hidden", "true");
        hoverDateLabel.innerHTML = "<span></span><span></span>";
        hoverDateLabel.hidden = true;
        tradeChartStack.querySelector(".trade-chart-hover-date-label")?.remove();
        tradeChartStack.appendChild(hoverDateLabel);

        const tooltip = document.createElement("div");
        tooltip.className = "chart-tooltip";
        tooltip.innerHTML = `
            <p class="chart-tooltip-date"></p>
            <div class="chart-tooltip-list">
                <div class="chart-tooltip-row"><span class="chart-tooltip-dot"></span><span></span><span class="chart-tooltip-label">Close</span><span class="chart-tooltip-value" data-role="close"></span></div>
                <div class="chart-tooltip-row"><span class="chart-tooltip-dot"></span><span></span><span class="chart-tooltip-label">Net return</span><span class="chart-tooltip-value" data-role="return"></span></div>
                <div class="chart-tooltip-row"><span class="chart-tooltip-dot"></span><span></span><span class="chart-tooltip-label">Equity</span><span class="chart-tooltip-value" data-role="equity"></span></div>
                <div class="chart-tooltip-row"><span class="chart-tooltip-dot"></span><span></span><span class="chart-tooltip-label">If all in</span><span class="chart-tooltip-value" data-role="all-in"></span></div>
                <div class="chart-tooltip-row"><span class="chart-tooltip-dot"></span><span></span><span class="chart-tooltip-label">vs all in</span><span class="chart-tooltip-value" data-role="vs-all-in"></span></div>
            </div>
        `;
        tradeChartStack.querySelector(".chart-tooltip")?.remove();
        tradeChartStack.appendChild(tooltip);
        const tooltipDate = tooltip.querySelector(".chart-tooltip-date");
        const tooltipValues = [...tooltip.querySelectorAll(".chart-tooltip-value")];
        const tooltipDots = tooltip.querySelectorAll(".chart-tooltip-dot");

        const priceYScale = buildPixelPaddedYScale(priceCanvas, [close], chartYPaddingPx);
        const equityYScale = buildPixelPaddedYScale(equityCanvas, [equity, allInEquity], chartYPaddingPx);

        const priceChart = new Chart(priceCanvas, {
            type: "line",
            data: {
                labels,
                datasets: [{
                    label: "Close",
                    data: close,
                    borderColor: resolvedTheme.accentPrimary,
                    borderWidth: 1.5,
                    pointRadius: 0,
                    tension: 0,
                }],
            },
            options: {
                ...commonOptions,
                scales: {
                    ...commonOptions.scales,
                    y: {
                        ...commonOptions.scales.y,
                        ...priceYScale,
                        ticks: buildYAxisTicks(2, formatStockPriceAxisValue),
                    },
                },
            },
            plugins: [contributionMarkerPlugin, priceHoverGuidePlugin, xAxisLabelPlugin],
        });

        const equityChart = new Chart(equityCanvas, {
            type: "line",
            data: {
                labels,
                datasets: [
                    {
                        label: "Equity",
                        data: equity,
                        borderColor: resolvedTheme.accentPositive,
                        borderWidth: 2,
                        pointRadius: 0,
                        tension: 0,
                    },
                    {
                        label: "If all in",
                        data: allInEquity,
                        borderColor: resolvedTheme.muted,
                        borderWidth: 1.2,
                        pointRadius: 0,
                        tension: 0,
                    },
                ],
            },
            options: {
                ...commonOptions,
                scales: {
                    ...commonOptions.scales,
                    y: {...commonOptions.scales.y, ...equityYScale},
                },
            },
            plugins: [xAxisLabelPlugin],
        });

        const getDatasetPoint = (chart, index, datasetIndex = 0) => {
            const point = chart?.getDatasetMeta?.(datasetIndex)?.data?.[index];
            return point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
        };

        const getRelativePointPosition = (canvasRect, stackRect, point) => {
            return {
                x: canvasRect.left - stackRect.left + point.x,
                y: canvasRect.top - stackRect.top + point.y,
            };
        };

        const updateHoverLineFrame = (stackRect, priceRect, bottomRect, showTradeDetails) => {
            if (!priceChart.chartArea || (showTradeDetails && !equityChart.chartArea)) return null;
            const bottomChart = showTradeDetails ? equityChart : priceChart;
            const top = priceRect.top - stackRect.top + priceChart.chartArea.top;
            const bottom = bottomRect.top - stackRect.top + bottomChart.chartArea.bottom;
            return {top, bottom};
        };

        let activeRows = [];
        const activateRows = (rows) => {
            activeRows.forEach((row) => row.classList.remove("is-metric-hover-target", "is-metric-hover-active"));
            activeRows = rows;
            rows.forEach((row) => row.classList.add("is-metric-hover-target", "is-metric-hover-active"));
            rows[0]?.scrollIntoView({block: "center", behavior: "smooth"});
        };

        const syncHoverState = (index, sourceCanvas, sourceChart) => {
            if (!Number.isInteger(index)) {
                const hadActiveHover = activeHoverIndex >= 0;
                activeHoverIndex = -1;
                hoverLine.classList.remove("is-visible");
                chartAxis.updateHoverDateLabel(hoverDateLabel, {lines: null});
                tooltip.classList.remove("is-visible");
                activateRows([]);
                if (hadActiveHover) {
                    priceChart.draw();
                    if (isTradeDetailsEnabled()) equityChart.draw();
                }
                return;
            }
            const showTradeDetails = isTradeDetailsEnabled();
            const stackRect = tradeChartStack.getBoundingClientRect();
            const priceRect = priceCanvas.getBoundingClientRect();
            const equityRect = showTradeDetails || sourceCanvas === equityCanvas
                ? equityCanvas.getBoundingClientRect() : null;
            const sourcePoint = getDatasetPoint(sourceChart, index);
            const pricePoint = getDatasetPoint(priceChart, index, 0);
            const canonicalPoint = pricePoint || sourcePoint;
            if (!sourcePoint || !canonicalPoint) {
                syncHoverState(null, sourceCanvas, sourceChart);
                return;
            }
            const hoverLinePosition = getRelativePointPosition(priceRect, stackRect, canonicalPoint);
            const tooltipAnchor = getRelativePointPosition(
                sourceCanvas === priceCanvas ? priceRect : equityRect, stackRect, sourcePoint,
            );
            const frame = updateHoverLineFrame(
                stackRect, priceRect, showTradeDetails ? equityRect : priceRect, showTradeDetails,
            );
            const stackWidth = tradeChartStack.clientWidth;
            if (frame) {
                hoverLine.style.top = `${frame.top}px`;
                hoverLine.style.height = `${Math.max(0, frame.bottom - frame.top)}px`;
            }
            hoverLine.style.setProperty("--trade-chart-hover-line-x", `${hoverLinePosition.x}px`);
            hoverLine.classList.add("is-visible");
            chartAxis.updateHoverDateLabel(hoverDateLabel, {
                lines: frame ? axisLabelLines[index] : null,
                x: hoverLinePosition.x,
                top: frame?.bottom ?? NaN,
                width: stackWidth,
            });
            if (activeHoverIndex !== index) {
                activeHoverIndex = index;
                priceChart.draw();
                if (showTradeDetails) equityChart.draw();
            }

            const equityValue = Number(equity[index] || 0);
            const allInValue = Number(allInEquity[index] || 0);
            const vsAllIn = equityValue - allInValue;
            const netReturn = plannedCapital > 0 ? ((equityValue / plannedCapital) - 1) * 100 : 0;
            tooltipDate.textContent = parseRawDate(rawDates[index]) || labels[index];
            tooltipValues[0].textContent = formatMoney(Number(close[index] || 0), 4);
            tooltipValues[1].textContent = formatReturn(netReturn);
            tooltipValues[2].textContent = formatMoney(equityValue);
            tooltipValues[3].textContent = Number.isFinite(allInValue) && allInValue > 0 ? formatMoney(allInValue) : "--";
            const vsAllInValue = tooltipValues[4];
            vsAllInValue.textContent = Number.isFinite(allInValue) && allInValue > 0
                ? `${vsAllIn >= 0 ? "+" : "-"}${formatMoney(Math.abs(vsAllIn))}`
                : "--";
            vsAllInValue.style.color = vsAllIn >= 0 ? resolvedTheme.accentPositive : resolvedTheme.accentSecondary;
            tooltipDots[0].style.backgroundColor = resolvedTheme.accentPrimary;
            tooltipDots[1].style.backgroundColor = netReturn >= 0 ? resolvedTheme.accentPositive : resolvedTheme.accentSecondary;
            tooltipDots[2].style.backgroundColor = resolvedTheme.accentPositive;
            tooltipDots[3].style.backgroundColor = resolvedTheme.muted;
            tooltipDots[4].style.backgroundColor = vsAllIn >= 0 ? resolvedTheme.accentPositive : resolvedTheme.accentSecondary;
            const tooltipWidth = tooltip.offsetWidth || 220;
            const tooltipHeight = tooltip.offsetHeight || 156;
            const rightSpace = stackRect.width - hoverLinePosition.x;
            const left = rightSpace >= tooltipWidth + 20
                ? hoverLinePosition.x + 14
                : Math.max(12, hoverLinePosition.x - tooltipWidth - 14);
            const padding = 12;
            let top = tooltipAnchor.y - (tooltipHeight / 2);
            if (top < padding) top = padding;
            if (top + tooltipHeight > stackRect.height - padding) top = stackRect.height - tooltipHeight - padding;
            tooltip.style.left = `${left}px`;
            tooltip.style.top = `${Math.max(padding, top)}px`;
            tooltip.classList.add("is-visible");

            const rows = Array.from(document.querySelectorAll(`#tradeTransactionsTable tbody tr[data-chart-index="${index}"]`));
            activateRows(rows);
        };

        const resolveNearestIndex = (chart, event) => {
            const points = chart.getDatasetMeta(0)?.data || [];
            const canvasRect = chart.canvas.getBoundingClientRect();
            const relativeX = event.clientX - canvasRect.left;
            let nearestIndex = null;
            let nearestDistance = Number.POSITIVE_INFINITY;
            points.forEach((point, index) => {
                if (!point || !Number.isFinite(point.x)) return;
                const distance = Math.abs(point.x - relativeX);
                if (distance < nearestDistance) {
                    nearestDistance = distance;
                    nearestIndex = index;
                }
            });
            return nearestIndex;
        };

        const hoverController = new AbortController();
        let hoverFrame = 0;
        let pendingHover = null;
        let tableRetryFrame = 0;
        let readyFrame = 0;
        const cancelPendingHover = () => {
            if (hoverFrame) window.cancelAnimationFrame(hoverFrame);
            hoverFrame = 0;
            pendingHover = null;
        };
        const attachHover = (canvas, chart) => {
            const options = {signal: hoverController.signal};
            canvas.addEventListener("mousemove", (event) => {
                pendingHover = {chart, canvas, clientX: event.clientX};
                if (hoverFrame) return;
                hoverFrame = window.requestAnimationFrame(() => {
                    const pointer = pendingHover;
                    hoverFrame = 0;
                    pendingHover = null;
                    if (pointer) {
                        syncHoverState(resolveNearestIndex(pointer.chart, pointer), pointer.canvas, pointer.chart);
                    }
                });
            }, options);
            canvas.addEventListener("mouseleave", () => {
                cancelPendingHover();
                syncHoverState(null, canvas, chart);
            }, options);
        };
        bootstrap.dcaChartCleanup = () => {
            hoverController.abort();
            cancelPendingHover();
            if (tableRetryFrame) window.cancelAnimationFrame(tableRetryFrame);
            if (readyFrame) window.cancelAnimationFrame(readyFrame);
            hoverDateLabel.remove();
            hoverLine.remove();
            tooltip.remove();
            if (priceChart.canvas) priceChart.destroy();
            if (equityChart.canvas) equityChart.destroy();
        };

        const renderContributionTable = () => {
            tableRetryFrame = 0;
            const table = document.getElementById("tradeTransactionsTable");
            const tbody = table?.querySelector("tbody");
            const nav = document.getElementById("tradeTransactionsPagination");
            const paginationApi = window.WORTHWARD_LOCAL_STORE_PAGINATION;
            if (!tbody || !nav) return;
            if (!paginationApi) {
                tableRetryFrame = window.requestAnimationFrame(renderContributionTable);
                return;
            }
            const pageSize = paginationApi.LOCAL_STORE_PAGINATION_TRANSACTION_PAGE_SIZE
                || paginationApi.LOCAL_STORE_PAGINATION_DEFAULT_PAGE_SIZE;
            const totalPages = Math.max(1, Math.ceil(trades.length / pageSize));
            let currentPage = 1;
			const syncTablePageUrl = (page) => {
				const nextPage = Math.max(1, Number(page) || 1);
				bootstrap.workspaceTablePage = nextPage;
				const nextUrl = new URL(window.location.href);
				if (nextPage > 1) nextUrl.searchParams.set("page", String(nextPage));
				else nextUrl.searchParams.delete("page");
				window.history.replaceState(window.history.state, "", `${nextUrl.pathname}${nextUrl.search}`);
			};

            const renderPage = (page, {animationState = null} = {}) => {
                currentPage = Math.min(totalPages, Math.max(1, Number(page) || 1));
                const start = (currentPage - 1) * pageSize;
                const end = Math.min(start + pageSize, trades.length);
                tbody.innerHTML = "";
                for (let index = start; index < end; index += 1) {
                    const trade = trades[index];
                    const rawTradeDate = String(trade.raw_date || "");
                    const chartIndex = indexByDate.get(rawTradeDate)
                        ?? indexByDate.get(rawTradeDate.replace(/-/g, "/"))
                        ?? indexByDate.get(String(trade.date || ""))
                        ?? "";
                    const row = document.createElement("tr");
                    const equity = numericTradeValue(trade, "equity");
                    const cash = numericTradeValue(trade, "cash");
                    const marketValue = numericTradeValue(trade, "market_value", equity - cash);
                    const quantity = numericTradeValue(trade, "quantity", numericTradeValue(trade, "shares"));
                    const realizedPnl = numericTradeValue(trade, "realized_pnl", numericTradeValue(trade, "pnl"));
                    const unrealizedPnl = numericTradeValue(trade, "unrealized_pnl");
                    row.dataset.chartIndex = String(chartIndex);
                    row.innerHTML = `
                        <td class="trade-transactions-index">${index + 1}</td>
                        <td class="trade-transactions-date">${escapeHtml(trade.date || "")}</td>
                        <td class="trade-transactions-side">${escapeHtml(trade.side || "Buy")}</td>
                        <td class="trade-transactions-number price">${renderNumericCell(numericTradeValue(trade, "price"), 2)}</td>
                        <td class="trade-transactions-number quantity">${renderNumericCell(quantity, 4)}</td>
                        <td class="trade-transactions-number realized-pnl">${renderNumericCell(realizedPnl)}</td>
                        <td class="trade-transactions-number unrealized-pnl">${renderNumericCell(unrealizedPnl)}</td>
                        <td class="trade-transactions-number cash">${renderNumericCell(cash)}</td>
                        <td class="trade-transactions-number market-value">${renderNumericCell(marketValue)}</td>
                        <td class="trade-transactions-number equity">${renderNumericCell(equity)}</td>
                    `;
                    tbody.appendChild(row);
                }
                const paginationState = paginationApi.buildLocalStorePagination(totalPages, currentPage);
                nav.hidden = !paginationState.shouldRender;
                paginationApi.renderLocalStorePagination(nav, paginationState);
                if (animationState) {
                    paginationApi.animateLocalStorePaginationIndicator(nav, animationState);
                }
            }

            paginationApi.bindLocalStorePagination(nav, (targetPage, {animationState}) => {
                if (targetPage === currentPage) return;
                renderPage(targetPage, {animationState});
				syncTablePageUrl(currentPage);
            });
            const requestedPage = window.WORTHWARD_WORKSPACE_URL_STATE?.parseWorkspaceUrlState?.(window.location.href)?.page || 1;
            renderPage(requestedPage);
			syncTablePageUrl(currentPage);
        };

        attachHover(priceCanvas, priceChart);
        attachHover(equityCanvas, equityChart);
        renderContributionTable();
        bootstrap.dcaTableAlignmentCleanup = buildTableAlignmentSync(
            document.querySelector(".dca-transactions-shell"),
            document.querySelector(".dca-transactions-shell .trade-transactions-wrap"),
            "--dca-transactions-scrollbar-width"
        );
        bindColorSchemeRefresh(() => {
            const nextTheme = readThemeTokens();
            Object.assign(resolvedTheme, nextTheme);
            guideColor = readGuideColor();
            axisFontFamily = getComputedStyle(document.body).fontFamily;
            priceChart.data.datasets[0].borderColor = nextTheme.accentPrimary;
            equityChart.data.datasets[0].borderColor = nextTheme.accentPositive;
            equityChart.data.datasets[1].borderColor = nextTheme.muted;
            priceChart.options.scales.y.ticks.color = nextTheme.muted;
            equityChart.options.scales.y.ticks.color = nextTheme.muted;
            priceChart.update("none");
            equityChart.update("none");
        });

        if (isUnifiedBacktestDca) {
            let layoutFrameId = null;
            const refreshTradeDetailsLayout = () => {
                if (layoutFrameId !== null) return;
                layoutFrameId = window.requestAnimationFrame(() => {
                    layoutFrameId = null;
                    const showTradeDetails = isTradeDetailsEnabled();
                    priceChart.resize();
                    priceChart.update("none");
                    if (showTradeDetails) {
                        equityChart.resize();
                        equityChart.update("none");
                    }
                });
            };
            window.addEventListener("worthward:backtest-trade-details-change", refreshTradeDetailsLayout);
            bootstrap.dcaTradeDetailsCleanup = () => {
                window.removeEventListener("worthward:backtest-trade-details-change", refreshTradeDetailsLayout);
                if (layoutFrameId !== null) window.cancelAnimationFrame(layoutFrameId);
            };
            refreshTradeDetailsLayout();
        }

        const markDcaChartReady = (canvas) => {
            if (!(canvas instanceof HTMLCanvasElement) || canvas.dataset.tradeChartReady === "1") return;
            canvas.dataset.tradeChartReady = "1";
            if (priceCanvas.dataset.tradeChartReady === "1" && equityCanvas.dataset.tradeChartReady === "1") {
                bootstrap.workspaceShare?.dispatchReady?.(resolveShareView());
            }
        };
        readyFrame = window.requestAnimationFrame(() => {
            readyFrame = window.requestAnimationFrame(() => {
                readyFrame = 0;
                markDcaChartReady(priceCanvas);
                markDcaChartReady(equityCanvas);
            });
        });
    };

    const share = () => bootstrap.workspaceShare || {};

    const buildDcaShareFilename = () => {
        const ticker = String(window.WORTHWARD_APP?.dcaResult?.summary?.ticker || "").trim().toLowerCase() || "dca";
        const shareView = resolveShareView();
        return share().buildFilename?.(shareView, ticker) || `${shareView}-${ticker}.png`;
    };

    const shareView = resolveShareView();
    bootstrap.registerWorkspaceShareProvider?.(shareView, {
        isReady: () => Boolean(window.WORTHWARD_APP?.dcaResult) && share().areTradeChartsReady?.(),
        buildCard: () => share().buildTradeCard?.({
            shareView,
            title: document.querySelector(".workspace-mode-results-stack .workspace-summary-card .report-heading")?.textContent?.trim()
                || "DCA",
        }),
        buildFilename: buildDcaShareFilename,
        onAnchorClick: shareView === "backtest"
            ? () => window.location.assign(`/api/export-transactions${window.location.search}`)
            : undefined,
    });

    bootstrap.initDcaWorkspace = initDcaWorkspace;
    initDcaWorkspace();
})();
