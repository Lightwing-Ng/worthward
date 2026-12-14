/**
 * Investment chart and donut orbit helpers.
 *
 * Code version: v1.40.1
 * - Fixed: Staggered logo animations settle independently and retain unchanged image sources.
 * - Added: Donut orbit logos can render token-backed identities with theme-controlled mask colors.
 * - Changed: Orbit geometry now follows the rendered donut diameter so responsive CSS sizes keep satellites on the real track.
 * - Changed: Orbit writes use compositor-friendly transform variables and the shared Motion Core scheduler.
 * - Added: Exported module version metadata so the investment entry module can expose loaded helper versions for cache diagnostics.
 */

export const INVESTMENT_CHART_ORBIT_MODULE_VERSION = 'v1.40.1';

const investmentDonutOrbitLayerState = new WeakMap();

const getMotionDuration = (name, fallback) => (
    window.WorthwardMotion?.durations?.[name] ?? fallback
);

export function getInvestmentDonutOrbitAnimationState(logoLayer) {
    if (!(logoLayer instanceof HTMLElement)) return null;
    return investmentDonutOrbitLayerState.get(logoLayer) || null;
}

function normalizeOrbitAngle(angle) {
    if (!Number.isFinite(angle)) return 0;
    const normalized = angle % 360;
    return normalized < 0 ? normalized + 360 : normalized;
}

function getShortestOrbitAngleDelta(fromAngle, toAngle) {
    const start = normalizeOrbitAngle(fromAngle);
    const end = normalizeOrbitAngle(toAngle);
    let delta = end - start;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    return delta;
}

function springProgress(progress) {
    if (window.WorthwardMotion?.easing?.inOut) {
        return window.WorthwardMotion.easing.inOut(progress);
    }
    return Math.min(1, Math.max(0, progress));
}

export function getPortfolioDonutOrbitMetrics(orbitElement) {
    if (!(orbitElement instanceof HTMLElement)) return null;
    const computed = getComputedStyle(orbitElement);
    const donutElement = orbitElement.querySelector('.portfolio-donut');
    const donutRect = donutElement?.getBoundingClientRect();
    const renderedDonutSize = Math.min(Number(donutRect?.width) || 0, Number(donutRect?.height) || 0);
    const donutSize = renderedDonutSize
        || Number.parseFloat(computed.getPropertyValue('--portfolio-donut-orbit-donut-size'))
        || Number.parseFloat(computed.getPropertyValue('--portfolio-donut-size'))
        || 120;
    const logoSize = Number.parseFloat(computed.getPropertyValue('--portfolio-donut-orbit-logo-size'))
        || Number.parseFloat(computed.getPropertyValue('--portfolio-donut-logo-size'))
        || 20;
    const satelliteRadius = (logoSize * Math.SQRT2) / 2;
    const orbitRadius = (donutSize / 2) + satelliteRadius;
    const centerX = orbitElement.clientWidth / 2;
    const centerY = orbitElement.clientHeight / 2;
    const centerSeparationAngle = orbitRadius > 1e-6
        ? (2 * Math.asin(Math.min(1, satelliteRadius / orbitRadius)) * 180) / Math.PI
        : 0;
    return {
        centerX,
        centerY,
        donutSize,
        logoSize,
        satelliteRadius,
        orbitRadius,
        minSeparationAngle: Math.max(centerSeparationAngle * 0.8, 6),
    };
}

export function renderInvestmentDonutOrbitLogoPosition(
    logoElement,
    angle,
    orbitMetrics,
    radiusScale = 1,
    opacity = 1
) {
    if (!(logoElement instanceof HTMLElement) || !orbitMetrics) return;
    const radians = ((normalizeOrbitAngle(angle) - 90) * Math.PI) / 180;
    const x = Math.cos(radians) * orbitMetrics.orbitRadius * radiusScale;
    const y = Math.sin(radians) * orbitMetrics.orbitRadius * radiusScale;
    logoElement.style.setProperty('--investment-donut-orbit-x', `${x.toFixed(2)}px`);
    logoElement.style.setProperty('--investment-donut-orbit-y', `${y.toFixed(2)}px`);
    logoElement.style.opacity = `${Math.max(0, Math.min(1, opacity))}`;
}

export function resolveInvestmentDonutOrbitAngles(logoItems, orbitMetrics) {
    if (!Array.isArray(logoItems) || !logoItems.length || !orbitMetrics) return [];
    const minSeparationAngle = Math.max(orbitMetrics.minSeparationAngle || 0, 0);
    const sortedItems = logoItems
        .map((item, index) => ({
            ...item,
            originalIndex: index,
            desiredAngle: normalizeOrbitAngle(item.midAngle),
        }))
        .sort((left, right) => left.desiredAngle - right.desiredAngle);
    const resolvedAngles = new Array(sortedItems.length);
    const desiredAngles = sortedItems.map((item) => item.desiredAngle);

    sortedItems.forEach((item, index) => {
        if (index === 0) {
            resolvedAngles[index] = item.desiredAngle;
            return;
        }
        resolvedAngles[index] = Math.max(item.desiredAngle, resolvedAngles[index - 1] + minSeparationAngle);
    });

    const wrapLimit = resolvedAngles[0] + 360 - minSeparationAngle;
    let overflow = Math.max(0, resolvedAngles[resolvedAngles.length - 1] - wrapLimit);
    if (overflow > 1e-6) {
        for (let index = resolvedAngles.length - 1; index > 0 && overflow > 1e-6; index -= 1) {
            const previousFloor = resolvedAngles[index - 1] + minSeparationAngle;
            const shiftBudget = Math.max(0, resolvedAngles[index] - Math.max(desiredAngles[index], previousFloor));
            if (shiftBudget <= 1e-6) continue;
            const appliedShift = Math.min(shiftBudget, overflow);
            resolvedAngles[index] -= appliedShift;
            overflow -= appliedShift;
        }
    }

    const result = new Array(sortedItems.length);
    sortedItems.forEach((item, index) => {
        result[item.originalIndex] = normalizeOrbitAngle(resolvedAngles[index]);
    });
    return result;
}

function ensureInvestmentDonutOrbitLayerState(logoLayer) {
    let state = investmentDonutOrbitLayerState.get(logoLayer);
    if (state) return state;
    state = {
        animationFrame: 0,
        animationCancel: null,
        logos: new Map(),
        orbitMetrics: null,
    };
    investmentDonutOrbitLayerState.set(logoLayer, state);
    return state;
}

function stopInvestmentDonutOrbitLayerAnimation(layerState) {
    if (!layerState) return;
    layerState.animationCancel?.();
    layerState.animationCancel = null;
    if (layerState.animationFrame) window.cancelAnimationFrame(layerState.animationFrame);
    layerState.animationFrame = 0;
}

function scheduleInvestmentDonutOrbitLayerAnimation(logoLayer) {
    if (!(logoLayer instanceof HTMLElement)) return;
    const layerState = ensureInvestmentDonutOrbitLayerState(logoLayer);
    if (layerState.animationCancel || layerState.animationFrame) return;
    if (![...layerState.logos.values()].some((entry) => entry.animationStartTime !== null)) return;
    const step = (now, reduced = false) => {
        const orbitMetrics = layerState.orbitMetrics
            || getPortfolioDonutOrbitMetrics(logoLayer.closest('.portfolio-donut-orbit'));
        if (orbitMetrics) layerState.orbitMetrics = orbitMetrics;
        let hasActiveAnimation = false;
        layerState.logos.forEach((entry) => {
            // Another logo can still be moving after this one has settled.
            if (entry.animationStartTime === null) return;
            const logoElement = entry.element;
            if (!(logoElement instanceof HTMLElement) || !logoElement.isConnected || !orbitMetrics) return;
            const duration = Math.max(1, Number(entry.duration) || 1);
            const progress = reduced || window.WorthwardMotion?.isReducedMotion?.()
                ? 1
                : Math.max(0, Math.min(1, (now - entry.animationStartTime) / duration));
            const easedProgress = springProgress(progress);
            const currentAngle = entry.startAngle + (entry.deltaAngle * easedProgress);
            const currentRadiusScale = entry.startRadiusScale + ((entry.targetRadiusScale - entry.startRadiusScale) * easedProgress);
            const currentOpacity = entry.startOpacity + ((entry.targetOpacity - entry.startOpacity) * easedProgress);
            entry.currentAngle = normalizeOrbitAngle(currentAngle);
            entry.currentRadiusScale = currentRadiusScale;
            entry.currentOpacity = currentOpacity;
            renderInvestmentDonutOrbitLogoPosition(
                logoElement,
                entry.currentAngle,
                orbitMetrics,
                currentRadiusScale,
                currentOpacity
            );
            if (progress >= 1) {
                entry.startAngle = entry.currentAngle;
                entry.deltaAngle = 0;
                entry.startRadiusScale = currentRadiusScale;
                entry.targetRadiusScale = currentRadiusScale;
                entry.startOpacity = currentOpacity;
                entry.targetOpacity = currentOpacity;
                entry.animationStartTime = null;
                if (entry.isExiting) {
                    logoElement.remove();
                    layerState.logos.delete(entry.ticker);
                }
            } else {
                hasActiveAnimation = true;
            }
        });
        if (!hasActiveAnimation) layerState.animationCancel = null;
        return hasActiveAnimation;
    };
    if (window.WorthwardMotion?.scheduler?.frame) {
        layerState.animationCancel = window.WorthwardMotion.scheduler.frame(layerState, step);
        return;
    }
    const fallbackStep = (now) => {
        if (step(now)) layerState.animationFrame = window.requestAnimationFrame(fallbackStep);
        else layerState.animationFrame = 0;
    };
    layerState.animationFrame = window.requestAnimationFrame(fallbackStep);
}

export function syncInvestmentDonutOrbitLogos(logoLayer, logoItems) {
    if (!(logoLayer instanceof HTMLElement)) return;
    const orbitElement = logoLayer.closest('.portfolio-donut-orbit');
    const orbitMetrics = getPortfolioDonutOrbitMetrics(orbitElement);
    if (!orbitMetrics) return;
    const layerState = ensureInvestmentDonutOrbitLayerState(logoLayer);
    const radiusChanged = layerState.orbitMetrics?.orbitRadius !== orbitMetrics.orbitRadius;
    layerState.orbitMetrics = orbitMetrics;
    const existingLogos = new Map(
        Array.from(logoLayer.querySelectorAll('.portfolio-donut-logo')).map((logo) => [logo.dataset.ticker || '', logo])
    );
    const nextTickers = new Set();
    const resolvedAngles = resolveInvestmentDonutOrbitAngles(logoItems, orbitMetrics);
    const now = performance.now();

    logoItems.forEach((item, index) => {
        const ticker = item.ticker;
        const targetAngle = Number.isFinite(resolvedAngles[index]) ? resolvedAngles[index] : normalizeOrbitAngle(item.midAngle);
        nextTickers.add(ticker);
        let logo = existingLogos.get(ticker);
        const shouldRenderAsToken = item?.renderAsToken === true;
        const canReuseLogo = logo instanceof HTMLElement
            && (shouldRenderAsToken ? logo.tagName === 'SPAN' : logo instanceof HTMLImageElement);
        const logoWasReplaced = !canReuseLogo;
        if (!canReuseLogo) {
            if (logo instanceof HTMLElement) logo.remove();
            logo = document.createElement(shouldRenderAsToken ? 'span' : 'img');
            logo.className = 'portfolio-donut-logo is-orbit-animated';
            logo.dataset.ticker = ticker;
            if (shouldRenderAsToken) {
                logo.setAttribute('aria-hidden', 'true');
            } else {
                logo.alt = `${ticker} logo`;
                logo.src = item.logoUrl;
            }
            logo.dataset.styleTokenDonutAngle = targetAngle.toFixed(2);
            logoLayer.appendChild(logo);
            renderInvestmentDonutOrbitLogoPosition(logo, targetAngle, orbitMetrics, 1.85, 0);
        } else {
            if (logo instanceof HTMLImageElement && logo.getAttribute('src') !== item.logoUrl) logo.src = item.logoUrl;
            logo.classList.add('is-orbit-animated');
            logo.dataset.styleTokenDonutAngle = targetAngle.toFixed(2);
        }

        let entry = layerState.logos.get(ticker);
        if (!entry) {
            entry = {
                ticker,
                element: logo,
                currentAngle: targetAngle,
                currentRadiusScale: 1.85,
                currentOpacity: 0,
                startAngle: targetAngle,
                deltaAngle: 0,
                startRadiusScale: 1.85,
                targetRadiusScale: 1,
                startOpacity: 0,
                targetOpacity: 1,
                animationStartTime: now,
                duration: getMotionDuration('spatial', 560),
                isExiting: false,
            };
            layerState.logos.set(ticker, entry);
        } else {
            entry.element = logo;
            entry.ticker = ticker;
            const previousTarget = entry.startAngle + entry.deltaAngle;
            const shouldRetarget = logoWasReplaced
                || entry.isExiting
                || Math.abs(getShortestOrbitAngleDelta(previousTarget, targetAngle)) > 0.05
                || Math.abs((entry.targetRadiusScale ?? 1) - 1) > 1e-3
                || Math.abs((entry.targetOpacity ?? 1) - 1) > 1e-3;
            entry.isExiting = false;
            if (shouldRetarget) {
                entry.startAngle = entry.currentAngle;
                entry.deltaAngle = getShortestOrbitAngleDelta(entry.currentAngle, targetAngle);
                entry.startRadiusScale = entry.currentRadiusScale;
                entry.targetRadiusScale = 1;
                entry.startOpacity = entry.currentOpacity;
                entry.targetOpacity = 1;
                entry.animationStartTime = now;
                entry.duration = getMotionDuration('spatial', 560);
            } else if (radiusChanged && entry.animationStartTime === null) {
                renderInvestmentDonutOrbitLogoPosition(logo, entry.currentAngle, orbitMetrics);
            }
        }

        logo.classList.remove('investment-cash-equivalent-token-logo', 'investment-money-market-fund-token-logo');
        if (item.className) {
            logo.classList.add(...String(item.className).split(/\s+/).filter(Boolean));
        }
        logo.classList.remove('is-exiting');
    });

    existingLogos.forEach((logo, ticker) => {
        if (nextTickers.has(ticker)) return;
        const entry = layerState.logos.get(ticker);
        if (entry?.isExiting) return;
        logo.classList.add('is-exiting');
        if (!entry) {
            window.setTimeout(() => {
                if (logo.classList.contains('is-exiting')) logo.remove();
            }, getMotionDuration('fast', 160));
            return;
        }
        entry.isExiting = true;
        entry.startAngle = entry.currentAngle;
        entry.deltaAngle = 0;
        entry.startRadiusScale = entry.currentRadiusScale;
        entry.targetRadiusScale = 1.18;
        entry.startOpacity = entry.currentOpacity;
        entry.targetOpacity = 0;
        entry.animationStartTime = now;
        entry.duration = getMotionDuration('fast', 160);
    });

    scheduleInvestmentDonutOrbitLayerAnimation(logoLayer);
}

export function registerInvestmentChartHelpers(targetWindow = window) {
    targetWindow.drawMultipleLineChart = function(container, data, options) {
        const canvas = document.createElement('canvas');
        container.appendChild(canvas);

        const theme = targetWindow.WORTHWARD_APP.theme;
        const themePrimaryColor = String(theme?.accent_primary || '').trim();
        const themeSecondaryColor = String(theme?.accent_secondary || '').trim();
        const themeMutedColor = String(theme?.muted || '').trim();
        const resolvedTheme = (() => {
            const computed = getComputedStyle(document.body);
            return {
                text: computed.getPropertyValue('--theme-text').trim() || String(theme?.text || '').trim(),
                muted: computed.getPropertyValue('--theme-muted').trim() || themeMutedColor,
                accentPrimary: computed.getPropertyValue('--theme-accent-primary').trim() || themePrimaryColor,
                accentSecondary: computed.getPropertyValue('--theme-accent-secondary').trim() || themeSecondaryColor,
            };
        })();

        const hexToRgba = (hex, alpha) => {
            const raw = hex.replace('#', '');
            const r = parseInt(raw.substring(0, 2), 16);
            const g = parseInt(raw.substring(2, 4), 16);
            const b = parseInt(raw.substring(4, 6), 16);
            return `rgba(${r}, ${g}, ${b}, ${alpha})`;
        };

        const allValues = data.series.flatMap((series) => series.values);
        const minValue = Math.min(...allValues);
        const maxValue = Math.max(...allValues);
        const padding = (maxValue - minValue) * 0.1 || 1;

        const ctx = canvas.getContext('2d');
        const gradient = ctx.createLinearGradient(0, 0, canvas.width, 0);
        gradient.addColorStop(0, resolvedTheme.accentPrimary);
        gradient.addColorStop(1, resolvedTheme.accentSecondary);

        const datasets = data.series.map((series, idx) => {
            const color = series.color || (idx === 0 ? gradient : resolvedTheme.accentSecondary);
            return {
                label: series.name,
                data: series.values,
                borderColor: color,
                backgroundColor: color,
                borderWidth: 3,
                pointRadius: 0,
                pointHoverRadius: 6,
                pointBackgroundColor: '#ffffff',
                pointBorderColor: resolvedTheme.accentPrimary,
                pointBorderWidth: 2,
                fill: true,
                tension: 0.4,
                backgroundColor: (context) => {
                    const chart = context.chart;
                    const { ctx: chartContext, chartArea } = chart;
                    if (!chartArea) return null;
                    const fillGradient = chartContext.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                    fillGradient.addColorStop(0, hexToRgba(idx === 0 ? resolvedTheme.accentPrimary : resolvedTheme.accentSecondary, 0.15));
                    fillGradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
                    return fillGradient;
                },
            };
        });

        return new Chart(canvas, {
            type: 'line',
            data: {
                labels: data.labels,
                datasets,
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: false,
                layout: { padding: { top: 8, right: 8, bottom: 22, left: 4 } },
                interaction: { mode: 'index', intersect: false },
                plugins: {
                    legend: {
                        display: true,
                        position: 'top',
                        align: 'end',
                        labels: {
                            color: resolvedTheme.muted,
                            boxWidth: 10,
                            usePointStyle: true,
                            font: { family: getComputedStyle(document.body).fontFamily, size: 11, weight: '500' },
                        },
                    },
                    tooltip: {
                        enabled: true,
                        backgroundColor: 'rgba(255, 255, 255, 0.95)',
                        titleColor: '#1e293b',
                        bodyColor: '#1e293b',
                        borderColor: 'rgba(0, 0, 0, 0.05)',
                        borderWidth: 1,
                        padding: 12,
                        cornerRadius: 12,
                        displayColors: true,
                        boxPadding: 6,
                        usePointStyle: true,
                        callbacks: {
                            label: (context) => {
                                const value = context.parsed.y;
                                return ` ${context.dataset.label}: ${options.tooltipFormatter ? options.tooltipFormatter(value) : value}`;
                            },
                        },
                    },
                },
                scales: {
                    x: {
                        grid: { display: false },
                        ticks: {
                            color: resolvedTheme.muted,
                            maxRotation: 0,
                            font: { size: 10 },
                        },
                    },
                    y: {
                        min: minValue - padding,
                        max: maxValue + padding,
                        grid: {
                            display: true,
                            color: 'rgba(148, 163, 184, 0.05)',
                            drawBorder: false,
                        },
                        ticks: {
                            color: resolvedTheme.muted,
                            font: { size: 10 },
                            callback: (value) => options.yAxisFormatter ? options.yAxisFormatter(value) : value,
                        },
                    },
                },
            },
        });
    };
}
