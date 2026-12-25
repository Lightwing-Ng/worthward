/* Code version: v1.10.0 */
((globalScope) => {
	const timezoneLabelFormatters = new Map();
	const shortMonthFormatter = new Intl.DateTimeFormat("en-US", {month: "short", timeZone: "UTC"});
	const LONG_RANGE_TOOLTIP_PERIODS = new Set(["6mo", "1y", "2y", "3y", "5y", "10y", "max"]);
	const US_SESSIONS = new Set(["pre", "intraday", "post", "overnight"]);
	const priceSessionDate = (session) => {
		if (session?.session !== "off") return session?.session_date;
		// A holiday's calendar date differs from the last traded date.
		const days = Array.isArray(session.trading_days) ? session.trading_days : [];
		return days.at(-1) || (session.is_trading_day === true ? session.session_date : "");
	};
	const escapeTooltipHtml = (value) => String(value ?? "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");

	const bindPriceWorkspaceWake = (isActive, refresh) => {
		let scheduled = false;
		const resume = () => {
			if (scheduled || document.hidden || !isActive()) return;
			scheduled = true;
			globalScope.requestAnimationFrame(() => {
				scheduled = false;
				if (!document.hidden && isActive()) void refresh(true);
			});
		};
		document.addEventListener("visibilitychange", resume);
		document.addEventListener("resume", resume);
		globalScope.addEventListener("focus", resume);
		globalScope.addEventListener("online", resume);
		globalScope.addEventListener("pageshow", event => { if (event.persisted) resume(); });
	};

	const createPriceMarketSession = ({getEndpoint, getMarkers}) => {
		let usSession = null;
		let usSessionReceived = 0;
		let listingSessions = {};
		let listingSessionsReceived = 0;
		let boundaryTimer = 0;
		let pendingRequest = null;

		const syncMarker = (marker) => {
			const usListing = marker.dataset.priceMarket === "US";
			const session = usListing ? usSession : listingSessions[marker.dataset.listing];
			const received = usListing ? usSessionReceived : listingSessionsReceived;
			const current = session ? getSessionCurrentMinute(session, received) : null;
			const end = parseRawMinute(session?.session_end);
			const active = session?.is_realtime_allowed === true && (end === null || (current !== null && current < end));
			const oneDay = marker.dataset.priceRequiresFreshBar === "1";
			const matchingDate = priceSessionDate(session) === marker.dataset.priceTradingDate;
			const overnightExcluded = oneDay && session?.session === "overnight"
				&& marker.dataset.priceIncludesOvernight !== "1";
			const barAge = oneDay && active ? priceBarAgeInSession(marker, session, current) : null;
			const fresh = active && (!oneDay || (barAge !== null && barAge <= 3));
			const delayed = !usListing && barAge !== null && !fresh;
			const beforeExchange = oneDay && fresh && usListing && session.exchange_overnight_phase === "pre_exchange";
			const markerState = beforeExchange ? "before-exchange" : delayed ? "delayed" : fresh ? "live" : "";
			marker.hidden = !markerState;
			marker.dataset.markerState = markerState;
			const status = marker.parentElement?.querySelector("[data-price-subplot-market-status]");
			if (status) {
				const quote = marker.dataset.priceQuoteOnly === "1";
				const closed = session?.session === "off" && marker.dataset.priceQuoteStatus === "market_closed";
				status.hidden = !oneDay || (!active && !closed) || !matchingDate || (fresh && !quote);
				if (!status.hidden) {
					const kind = overnightExcluded ? "excluded" : quote ? (fresh ? "quote" : "lastQuote")
						: marker.dataset.priceLastObservedBar ? "delayed" : "waiting";
					if (status.dataset.state !== kind) {
						status.dataset.state = kind;
						status.textContent = status.dataset[kind + "Label"];
					}
				}
			}
			if (marker.hidden) {
				marker.removeAttribute("aria-label");
				marker.removeAttribute("title");
				return;
			}
			if (delayed || beforeExchange) {
				const label = delayed ? marker.dataset.delayedPriceLabel : marker.dataset.beforeExchangePriceLabel;
				marker.setAttribute("aria-label", label);
				marker.title = label;
				return;
			}
			let label = usListing ? marker.dataset.activeLabel : marker.dataset.listingActiveLabel;
			if (session.session === "overnight") {
				label = marker.dataset.overnightLabel;
				if (session.exchange_overnight_phase === "pre_exchange") {
					label = marker.dataset.overnightAtsLabel || label;
				} else if (session.exchange_overnight_phase === "exchange_session") {
					label = marker.dataset.overnightExchangeLabel || label;
				}
			}
			marker.setAttribute("aria-label", label);
			marker.title = label;
		};

		const setPlotPosition = (chart, marker, x, y) => {
			if (!marker) return;
			chart.$priceMarketSessionMarker = marker;
			if (Number.isFinite(x) && Number.isFinite(y)) {
				marker.style.left = x + "px";
				marker.style.top = y + "px";
			}
			syncMarker(marker);
		};

		const setListingSessions = (sessions) => {
			listingSessions = sessions || {};
			listingSessionsReceived = globalScope.performance.now();
			getMarkers().forEach(syncMarker);
		};

		const setSession = (value) => {
			usSession = value;
			usSessionReceived = globalScope.performance.now();
			getMarkers().forEach(syncMarker);
		};

		const reset = () => {
			globalScope.clearTimeout(boundaryTimer);
			boundaryTimer = 0;
			pendingRequest?.abort();
			pendingRequest = null;
			setSession(null);
		};

		const parseServerTime = (value) => (
			typeof value === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN
		);
		const scheduleBoundary = (payload) => {
			globalScope.clearTimeout(boundaryTimer);
			boundaryTimer = 0;
			const delay = parseServerTime(payload.next_status_change_at) - parseServerTime(payload.as_of);
			if (!(delay > 0 && delay < 2 ** 31)) return;
			// Measure from the server's status timestamp so client clock skew cannot move the boundary.
			boundaryTimer = globalScope.setTimeout(() => {
				reset();
				void refresh();
			}, delay);
		};

		const refresh = async (foreground = false) => {
			if (foreground) reset();
			const markers = getMarkers();
			markers.forEach(syncMarker);
			if (usSession?.session === "off" && boundaryTimer) return usSession;
			const endpoint = getEndpoint();
			if (!endpoint || pendingRequest || !markers.some((marker) => marker.dataset.priceMarket === "US")) return;
			const request = new AbortController();
			pendingRequest = request;
			const requestTimeout = globalScope.setTimeout(() => request.abort(), 10000);
			try {
				const response = await globalScope.fetch(`${endpoint}?day_count=1`, {
					headers: {Accept: "application/json"},
					signal: request.signal,
				});
				const payload = response.ok ? await response.json() : null;
				if (pendingRequest !== request) return;
				if (payload?.success) scheduleBoundary(payload);
				const valid = payload?.success && (payload.is_realtime_allowed === true
					? US_SESSIONS.has(payload.session)
					: payload.is_realtime_allowed === false && payload.session === "off");
				setSession(valid ? payload : null);
				return usSession;
			} catch (_error) {
				if (pendingRequest === request) setSession(null);
			} finally {
				globalScope.clearTimeout(requestTimeout);
				if (pendingRequest === request) pendingRequest = null;
			}
		};

		return {refresh, reset, setListingSessions, setPlotPosition};
	};

	const createSessionAxis = ({bootstrap, state, chartAxis, yAxisMinWidth}) => {
		const Y_AXIS_MIN_WIDTH = yAxisMinWidth;
		const ONE_DAY_US_SESSION_DIVIDER_MINUTES = Object.freeze([
			(9 * 60) + 30,
			16 * 60,
		]);
		const imageCache = new Map();
		const currencyForTicker = (ticker, quoteCurrency) => {
			const reportedUnit = String(quoteCurrency || "").trim().toUpperCase();
			if (/^[A-Z]{3}$/.test(reportedUnit)) return reportedUnit;
			const normalized = String(ticker || "").trim().toUpperCase();
			if (marketForTicker(ticker) === "UK") return "";
			const mappings = [
				[[".HK"], "HKD"],
				[[".SH", ".SS", ".SZ"], "CNY"],
				[[".T", ".JP"], "JPY"],
				[[".SG", ".SI"], "SGD"],
				[[".KS", ".KQ"], "KRW"],
				[[".TW", ".TWO"], "TWD"],
				[[".AX"], "AUD"],
				[[".TO", ".V", ".NE", ".CN", ".CA"], "CAD"],
			];
			return mappings.find(([suffixes]) => suffixes.some((suffix) => normalized.endsWith(suffix)))?.[1] || "USD";
		};
	
		const finiteNumber = (value) => {
			if (value === null || value === undefined || value === "") return null;
			const numeric = Number(value);
			return Number.isFinite(numeric) ? numeric : null;
		};
	
		const buildOneDayUsSessionDividerIndexes = (rawDates, includeOvernight = false) => {
			if (!Array.isArray(rawDates) || !rawDates.length) return [];
			const sessionDate = String(rawDates.find((value) => {
				const minute = parseRawMinute(value);
				const minuteOfDay = Number.isFinite(minute) ? minute % 1440 : null;
				return Number.isFinite(minuteOfDay)
					&& minuteOfDay >= (4 * 60)
					&& minuteOfDay < (20 * 60);
			}) || "").slice(0, 10);
			if (!sessionDate) return [];
			const dividerMinutes = includeOvernight
				? [(4 * 60), ...ONE_DAY_US_SESSION_DIVIDER_MINUTES]
				: [...ONE_DAY_US_SESSION_DIVIDER_MINUTES];
			return dividerMinutes
				.map((boundaryMinute) => {
					const boundaryIndex = rawDates.findIndex((value) => {
						const minute = parseRawMinute(value);
						return String(value).slice(0, 10) === sessionDate
							&& Number.isFinite(minute)
							&& (minute % 1440) >= boundaryMinute;
					});
					if (boundaryIndex <= 0 || boundaryIndex >= rawDates.length) return null;
					const previousIndex = boundaryIndex - 1;
					const previousMinute = parseRawMinute(rawDates[previousIndex]);
					const currentMinute = parseRawMinute(rawDates[boundaryIndex]);
					if (!Number.isFinite(previousMinute) || !Number.isFinite(currentMinute)) return null;
					return {boundaryMinute, leftIndex: previousIndex, rightIndex: boundaryIndex};
				})
				.filter(Boolean);
		};
	
		const formatXAxisValue = (rawValue, intraday) => {
			const match = String(rawValue || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
			if (!match) return "";
			if (intraday && match[4]) return `${match[4]}:${match[5]}`;
			return `${match[3]} ${new Date(Date.UTC(2000, Number(match[2]) - 1, 1)).toLocaleString("en-US", {month: "short", timeZone: "UTC"})}`;
		};
	
		const formatXAxisDate = (rawValue) => {
			const match = String(rawValue || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
			if (!match) return "";
			const dateParts = {
				year: Number(match[1]),
				monthIndex: Number(match[2]) - 1,
				day: Number(match[3]),
			};
			if (typeof bootstrap.dateDisplay?.formatFullDateParts === "function") {
				return bootstrap.dateDisplay.formatFullDateParts(dateParts);
			}
			const month = shortMonthFormatter.format(new Date(Date.UTC(2000, dateParts.monthIndex, 1)));
			return `${dateParts.day} ${month} ${dateParts.year}`;
		};
	
		const formatSingleDayXAxisValue = (rawValue) => [
			formatXAxisValue(rawValue, true),
			formatXAxisDate(rawValue),
		];
	
		const buildIntradayDayGroups = (rawDates) => {
			const groups = [];
			rawDates.forEach((value, index) => {
				const dateKey = String(value || "").slice(0, 10);
				if (!dateKey) return;
				const current = groups[groups.length - 1];
				if (current?.dateKey === dateKey) {
					current.endIndex = index;
					return;
				}
				groups.push({dateKey, startIndex: index, endIndex: index});
			});
			return groups;
		};
	
		// `app/core/markets/sessions.py` owns ticker market identity, timezones,
		// and session minutes. `chart-axis-utils.js` exposes its serialized
		// projection, so Price comparison keeps no suffix or timezone table.
		const marketForTicker = (ticker) => (
			String(chartAxis.resolveMarketTimeConfig(ticker)?.market || "US")
		);
	
		const timezoneForMarket = (market) => {
			const configs = Array.isArray(globalScope.WORTHWARD_MARKET_SESSIONS)
				? globalScope.WORTHWARD_MARKET_SESSIONS
				: [];
			const match = configs.find((config) => config?.market === String(market));
			return String(match?.timezone || "America/New_York");
		};
	
		const timezoneLabel = (timezone, offsetMinutes, referenceDate = new Date()) => {
			if (timezone === "Asia/Hong_Kong") return "HKT";
			if (timezone === "Asia/Seoul") return "KST";
			if (timezone === "Asia/Shanghai" || timezone === "Asia/Taipei") return "CST";
			if (timezone === "Asia/Singapore") return "SGT";
			if (timezone === "Asia/Tokyo") return "JST";
			if (timezone === "Europe/London") return Number(offsetMinutes) === 60 ? "BST" : "GMT";
			if (timezone === "America/New_York") return Number(offsetMinutes) === -240 ? "EDT" : "EST";
			try {
				if (!timezoneLabelFormatters.has(timezone)) {
					timezoneLabelFormatters.set(timezone, new Intl.DateTimeFormat("en-US", {
						timeZone: timezone, timeZoneName: "short",
					}));
				}
				return timezoneLabelFormatters.get(timezone).formatToParts(referenceDate)
					.find((part) => part.type === "timeZoneName")?.value || timezone;
			} catch (_error) {
				return timezone;
			}
		};
	
		const formatSharedTooltipDate = (value, tickers = [], {period = ""} = {}) => {
			const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
			if (!match) return escapeTooltipHtml(value || "");
			const convertedParts = bootstrap.dateDisplay?.convertNewYorkWallTimeParts?.(value, "Asia/Hong_Kong");
			const dateParts = convertedParts || {
				year: Number(match[1]),
				monthIndex: Number(match[2]) - 1,
				day: Number(match[3]),
			};
			const month = shortMonthFormatter.format(new Date(Date.UTC(2000, dateParts.monthIndex, 1)));
			const date = typeof bootstrap.dateDisplay?.formatFullDateParts === "function"
				? bootstrap.dateDisplay.formatFullDateParts(dateParts)
				: `${dateParts.day} ${month} ${dateParts.year}`;
			const dateMarkup = `<span class="chart-tooltip-primary-date">${escapeTooltipHtml(date)}</span>`;
			if (!convertedParts || LONG_RANGE_TOOLTIP_PERIODS.has(String(period || "").toLowerCase())) return dateMarkup;
			const selectedMarkets = new Set((tickers || []).map(marketForTicker));
			const timezones = ["Asia/Hong_Kong"];
			if (selectedMarkets.size > 1) {
				(tickers || []).forEach((ticker) => {
					const timezone = timezoneForMarket(marketForTicker(ticker));
					if (!timezones.includes(timezone)) timezones.push(timezone);
				});
			}
			const primaryDateSerial = dateSerial(convertedParts);
			const timeMarkup = timezones.map((timezone) => {
				const parts = bootstrap.dateDisplay?.convertNewYorkWallTimeParts?.(value, timezone);
				if (!parts) return "";
				const dayOffset = dateSerial(parts) - primaryDateSerial;
				const offsetLabel = dayOffset === 0 ? "" : ` (${dayOffset > 0 ? "+" : ""}${dayOffset})`;
				const time = `${String(parts.hours).padStart(2, "0")}:${String(parts.minutes).padStart(2, "0")}`;
				return `<span class="chart-tooltip-market-time">${escapeTooltipHtml(time)} ${escapeTooltipHtml(timezoneLabel(timezone, parts.offsetMinutes))}${offsetLabel}</span>`;
			}).join("");
			return `${dateMarkup}<span class="chart-tooltip-market-times">${timeMarkup}</span>`;
		};

		const formatPriceCompareHeadingDate = (
			tradingDate,
			timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
		) => {
			const match = String(tradingDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
			if (!match) return "";
			const dateParts = {
				year: Number(match[1]),
				monthIndex: Number(match[2]) - 1,
				day: Number(match[3]),
			};
			const formattedDate = typeof bootstrap.dateDisplay?.formatFullDateParts === "function"
				? bootstrap.dateDisplay.formatFullDateParts(dateParts)
				: `${dateParts.day} ${shortMonthFormatter.format(new Date(Date.UTC(2000, dateParts.monthIndex, 1)))} ${dateParts.year}`;
			if (!timezone) return formattedDate;
			const referenceDate = new Date(Date.UTC(dateParts.year, dateParts.monthIndex, dateParts.day, 12));
			const convertedParts = bootstrap.dateDisplay?.convertNewYorkWallTimeParts?.(`${tradingDate} 12:00`, timezone);
			const label = timezoneLabel(timezone, convertedParts?.offsetMinutes, referenceDate);
			return label ? `${formattedDate} ${label}` : formattedDate;
		};
	
		const updatePriceCompareHeadingDate = (tradingDateOverride = "") => {
			const {period, rangeMode, tradingDate: selectedDate} = readPriceComparisonSelection();
			if (period !== "1d") return;
			const tradingDate = rangeMode === "exact"
				? (selectedDate || tradingDateOverride || state.chart?.tradingDate)
				: (tradingDateOverride || state.chart?.tradingDate);
			const headingDate = formatPriceCompareHeadingDate(tradingDate, "");
			const displayRange = document.querySelector(".price-compare-range");
			if (displayRange instanceof HTMLElement && headingDate) displayRange.textContent = headingDate;
		};
	
		const dateSerial = (parts) => Math.floor(Date.UTC(parts.year, parts.monthIndex, parts.day) / 86400000);
	
		const buildMarketSessionEvents = (rawDates, tickers) => {
			const markets = new Set((tickers || []).map(marketForTicker));
			if (markets.size <= 1) return [];
			// Opening and closing marks read the canonical session minutes; the
			// 04:00 New York mark is a pre-market reference, not a session
			// boundary, so it stays an explicit local constant.
			const sessionMinute = (market, key) => {
				const configs = Array.isArray(globalScope.WORTHWARD_MARKET_SESSIONS)
					? globalScope.WORTHWARD_MARKET_SESSIONS
					: [];
				const match = configs.find((config) => config?.market === market);
				return Number(match?.[key]);
			};
			const sessionEvent = (market, key) => {
				const minute = sessionMinute(market, key);
				if (!Number.isFinite(minute)) return null;
				return {
					market,
					timezone: timezoneForMarket(market),
					hours: Math.floor(minute / 60),
					minutes: minute % 60,
				};
			};
			const eventDefinitions = [
				sessionEvent("KR", "openMinute"),
				sessionEvent("UK", "openMinute"),
				sessionEvent("HK", "closeMinute"),
				sessionEvent("KR", "closeMinute"),
				{market: "US", timezone: timezoneForMarket("US"), hours: 4, minutes: 0},
			].filter(Boolean);
			return eventDefinitions
				.filter((event) => markets.has(event.market))
				.map((event) => {
					const index = rawDates.findIndex((rawDate) => {
						const parts = bootstrap.dateDisplay?.convertNewYorkWallTimeParts?.(rawDate, event.timezone);
						return parts?.hours === event.hours && parts?.minutes === event.minutes;
					});
					if (index < 0) return null;
					return {
						...event,
						index,
						labelLines: [formatXAxisValue(rawDates[index], true)],
					};
				})
				.filter(Boolean)
				.sort((left, right) => left.index - right.index)
				.filter((event, index, events) => (
					index === 0
					|| event.index !== events[index - 1].index
					|| event.labelLines.join("\n") !== events[index - 1].labelLines.join("\n")
				));
		};
	
		const layoutMarketSessionLabels = ({events, getX, measureText, left, right, gap = 10}) => {
			const labels = (events || []).map((event) => {
				const lines = Array.isArray(event.labelLines) ? event.labelLines : [];
				const width = Math.max(0, ...lines.map((line) => Number(measureText(String(line))) || 0));
				const preferredX = Number(getX(event));
				return {
					event,
					width,
					preferredX,
					x: Math.max(left + (width / 2), Math.min(preferredX, right - (width / 2))),
				};
			}).filter((label) => Number.isFinite(label.preferredX));
			for (let index = 1; index < labels.length; index += 1) {
				const previous = labels[index - 1];
				const current = labels[index];
				current.x = Math.max(current.x, previous.x + (previous.width / 2) + gap + (current.width / 2));
			}
			for (let index = labels.length - 1; index >= 0; index -= 1) {
				const current = labels[index];
				const maximumX = index === labels.length - 1
					? right - (current.width / 2)
					: labels[index + 1].x - (labels[index + 1].width / 2) - gap - (current.width / 2);
				current.x = Math.min(current.x, maximumX);
			}
			for (let index = 0; index < labels.length; index += 1) {
				const current = labels[index];
				const minimumX = index === 0
					? left + (current.width / 2)
					: labels[index - 1].x + (labels[index - 1].width / 2) + gap + (current.width / 2);
				current.x = Math.max(current.x, minimumX);
			}
			return labels;
		};
	
		const formatPrice = (value, currency, showCurrency) => {
			const numeric = finiteNumber(value);
			if (numeric === null) return "";
			if (typeof bootstrap.currencyDisplay?.format === "function") {
				return bootstrap.currencyDisplay.format(numeric, currency, showCurrency && Boolean(currency));
			}
			const fractionDigits = ["JPY", "KRW"].includes(currency) ? 0 : 2;
			const formatted = numeric.toLocaleString("en-US", {minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits});
			return showCurrency && currency ? `${currency} ${formatted}` : formatted;
		};
	
		const formatPriceAxis = (value, currency, showCurrency) => {
			const numeric = finiteNumber(value);
			if (numeric === null) return "";
			if (typeof chartAxis.formatStockPriceAxisValue === "function") {
				return chartAxis.formatStockPriceAxisValue(numeric, {currency, showCurrency});
			}
			const fractionDigits = Math.abs(numeric) >= 100 ? 0 : 2;
			const formatted = numeric.toLocaleString("en-US", {
				minimumFractionDigits: fractionDigits,
				maximumFractionDigits: fractionDigits,
			});
			return showCurrency && currency ? `${currency} ${formatted}` : formatted;
		};
	
		const getDynamicPriceYAxisWidth = (scale) => {
			const widestLabelWidth = Number(scale?._labelSizes?.widest?.width) || 0;
			const tickPadding = Number(scale?.options?.ticks?.padding) || 0;
			const borderWidth = scale?.options?.border?.display === false ? 0 : 1;
			return Math.max(
				Y_AXIS_MIN_WIDTH,
				Math.ceil(widestLabelWidth + tickPadding + borderWidth + 2),
			);
		};
	
		const readTheme = () => {
			const computed = getComputedStyle(document.body);
			return {
				text: computed.getPropertyValue("--theme-text").trim(),
				muted: computed.getPropertyValue("--theme-muted").trim(),
				accent: computed.getPropertyValue("--theme-accent-primary").trim(),
				secondary: computed.getPropertyValue("--theme-accent-secondary").trim(),
				positive: computed.getPropertyValue("--theme-accent-positive").trim(),
			};
		};
	
		const applySessionDividerStroke = (ctx, theme) => {
			ctx.strokeStyle = theme.muted;
			ctx.globalAlpha = 0.22;
			ctx.lineWidth = 1;
			ctx.setLineDash([]);
		};
	
		const loadLogo = (url, chart) => {
			if (!url) return null;
			if (imageCache.has(url)) return imageCache.get(url);
			const image = new Image();
			image.decoding = "async";
			image.onload = () => {
				if (!chart.canvas?.isConnected || window.Chart?.getChart?.(chart.canvas) !== chart) return;
				chart.update("none");
			};
			image.onerror = () => imageCache.delete(url);
			image.src = url;
			imageCache.set(url, image);
			return image;
		};
	
		const drawContainedLogo = (ctx, image, drawX, drawY, boxSize, padding = 2) => {
			const sourceWidth = Number(image?.naturalWidth || 0);
			const sourceHeight = Number(image?.naturalHeight || 0);
			if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth <= 0 || sourceHeight <= 0) return;
			const contentSize = Math.max(1, boxSize - (Math.max(0, padding) * 2));
			const scale = Math.min(contentSize / sourceWidth, contentSize / sourceHeight);
			const drawWidth = sourceWidth * scale;
			const drawHeight = sourceHeight * scale;
			ctx.imageSmoothingEnabled = true;
			ctx.imageSmoothingQuality = "high";
			ctx.drawImage(
				image,
				drawX + ((boxSize - drawWidth) / 2),
				drawY + ((boxSize - drawHeight) / 2),
				drawWidth,
				drawHeight,
			);
		};
	

		return {
			applySessionDividerStroke,
			buildIntradayDayGroups,
			buildMarketSessionEvents,
			buildOneDayUsSessionDividerIndexes,
			currencyForTicker,
			drawContainedLogo,
			finiteNumber,
			formatPrice,
			formatPriceAxis,
			formatPriceCompareHeadingDate,
			formatSharedTooltipDate,
			formatSingleDayXAxisValue,
			formatXAxisDate,
			formatXAxisValue,
			getDynamicPriceYAxisWidth,
			layoutMarketSessionLabels,
			loadLogo,
			marketForTicker,
			parseRawMinute,
			readTheme,
			updatePriceCompareHeadingDate,
		};
	};

	const createChipRevealController = ({priceCharts, isChipsEnabled}) => {
		const CHIP_REVEAL_MOTION_KEY = "price-compare-chip-reveal";
		const CHIP_REVEAL_FALLBACK_DURATION = 620;
		let cancelChipRevealMotion = null;
		let chipRevealLogoOrigins = new Map();
		const chipRevealMotion = {
			active: false,
			generation: 0,
			profileProgress: 1,
			logoProgress: 1,
			rawProgress: 1,
		};
		const constrainJellyTravel = (progress) => {
			const numeric = Number(progress);
			if (!Number.isFinite(numeric)) return 1;
			if (numeric <= 1) return Math.max(0, numeric);
			return Math.max(0.94, 1 - ((numeric - 1) * 0.16));
		};
	
		const syncChipRevealCanvasState = () => {
			priceCharts.forEach((chart) => {
				const canvas = chart?.canvas;
				if (!(canvas instanceof HTMLCanvasElement)) return;
				canvas.dataset.chipRevealState = chipRevealMotion.active ? "running" : "settled";
				canvas.dataset.chipRevealProgress = chipRevealMotion.profileProgress.toFixed(4);
				canvas.dataset.chipLogoProgress = chipRevealMotion.logoProgress.toFixed(4);
			});
		};
	
		const redrawPriceCharts = () => {
			syncChipRevealCanvasState();
			priceCharts.forEach((chart) => {
				if (!chart?.canvas?.isConnected || window.Chart?.getChart?.(chart.canvas) !== chart) return;
				chart.draw();
			});
		};
	
		const settleChipRevealMotion = () => {
			chipRevealMotion.generation += 1;
			cancelChipRevealMotion?.();
			cancelChipRevealMotion = null;
			chipRevealMotion.active = false;
			chipRevealMotion.profileProgress = 1;
			chipRevealMotion.logoProgress = 1;
			chipRevealMotion.rawProgress = 1;
			chipRevealLogoOrigins = new Map();
		};
	
		const prepareChipRevealMotion = () => {
			settleChipRevealMotion();
			if (window.WorthwardMotion?.isReducedMotion?.()) return false;
			const origins = new Map();
			priceCharts.forEach((chart, index) => {
				const position = chart?.$closingLogoPosition;
				if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return;
				origins.set(index, {
					xRatio: position.x / Math.max(1, Number(chart.width) || 1),
					yRatio: position.y / Math.max(1, Number(chart.height) || 1),
				});
			});
			chipRevealLogoOrigins = origins;
			chipRevealMotion.active = true;
			chipRevealMotion.profileProgress = 0;
			chipRevealMotion.logoProgress = 0;
			chipRevealMotion.rawProgress = 0;
			return true;
		};
	
		const startChipRevealMotion = () => {
			if (!chipRevealMotion.active || !isChipsEnabled()) return;
			const motion = window.WorthwardMotion;
			const scheduler = motion?.scheduler;
			if (!scheduler?.animate || !motion?.easing?.spring) {
				settleChipRevealMotion();
				redrawPriceCharts();
				return;
			}
			const generation = chipRevealMotion.generation;
			const springPreset = motion.springPresets?.bouncy;
			cancelChipRevealMotion = scheduler.animate({
				key: CHIP_REVEAL_MOTION_KEY,
				duration: springPreset?.duration ?? CHIP_REVEAL_FALLBACK_DURATION,
				ease: (progress) => motion.easing.spring(progress, springPreset),
				update(easedProgress, rawProgress) {
					if (generation !== chipRevealMotion.generation) return;
					chipRevealMotion.profileProgress = Math.max(0, Math.min(1, Number(easedProgress) || 0));
					chipRevealMotion.logoProgress = constrainJellyTravel(easedProgress);
					chipRevealMotion.rawProgress = Math.max(0, Math.min(1, Number(rawProgress) || 0));
					redrawPriceCharts();
				},
				complete() {
					if (generation !== chipRevealMotion.generation) return;
					chipRevealMotion.active = false;
					chipRevealMotion.profileProgress = 1;
					chipRevealMotion.logoProgress = 1;
					chipRevealMotion.rawProgress = 1;
					chipRevealLogoOrigins = new Map();
					cancelChipRevealMotion = null;
					redrawPriceCharts();
				},
			});
		};
	

		return {
			chipRevealMotion,
			getChipRevealLogoOrigins: () => chipRevealLogoOrigins,
			prepareChipRevealMotion,
			settleChipRevealMotion,
			startChipRevealMotion,
		};
	};

	const animatePriceSubplotOrder = (sections, previousTopBySection, sourceSection, releaseVelocity = 0) => {
		sections.forEach((section) => {
			const previousTop = previousTopBySection.get(section);
			const nextTop = section.getBoundingClientRect().top;
			const deltaY = Number(previousTop) - nextTop;
			if (!Number.isFinite(deltaY) || Math.abs(deltaY) < 0.5) return;
			const motion = window.WorthwardMotion;
			const duration = motion?.durations?.emphasized ?? 420;
			if (section === sourceSection && Math.abs(releaseVelocity) > 24
				&& motion?.springState && !motion.isReducedMotion()) {
				const reference = motion.springPresets.bouncy;
				const mass = reference.mass;
				const stiffness = reference.stiffness * Math.pow(reference.duration / duration, 2);
				const damping = 2 * 0.8 * Math.sqrt(stiffness * mass);
				const boundedVelocity = Math.max(-1600, Math.min(1600, releaseVelocity));
				const travelLimit = Math.abs(deltaY) + 12;
				const frames = Array.from({length: 41}, (_, index) => {
					const progress = index / 40;
					const state = motion.springState(progress * duration / 1000, {
						from: deltaY, to: 0, velocity: boundedVelocity,
						mass, stiffness, damping,
					});
					const position = index === 40 ? 0
						: Math.max(-travelLimit, Math.min(travelLimit, state.position));
					const springProgress = motion.easing.spring(progress, {duration, mass, stiffness, damping});
					const remainder = Math.max(0, Math.min(1, 1 - springProgress));
					return {
						offset: progress,
						transform: `translate3d(0, ${position.toFixed(3)}px, 0) scale(${(0.985 + 0.015 * springProgress).toFixed(5)})`,
						filter: `drop-shadow(0 ${(18 * remainder).toFixed(3)}px ${(30 * remainder).toFixed(3)}px rgba(15, 23, 42, ${(0.14 * remainder).toFixed(4)}))`,
					};
				});
				motion.animate(section, frames, {duration, easing: 'linear'});
				return;
			}
			motion?.animate?.(
				section,
				[
					{
						transform: `translate3d(0, ${deltaY}px, 0) scale(0.985)`,
						filter: "drop-shadow(0 18px 30px rgba(15, 23, 42, 0.14))",
					},
					{
						transform: "translate3d(0, 0, 0) scale(1)",
						filter: "drop-shadow(0 0 0 rgba(15, 23, 42, 0))",
					},
				],
				{
					duration,
					easing: motion?.easingTokens?.emphasized,
				},
			);
		});
	};

	const createPriceSubplotHandleJelly = (motion) => {
		const handleJelly = new Map();

		const pauseHandleJelly = (handle) => {
			const state = handleJelly.get(handle);
			state?.cancel?.();
			if (state) state.cancel = null;
		};
		const clearHandleJelly = (handle) => {
			pauseHandleJelly(handle);
			handleJelly.delete(handle);
			handle.classList.remove('is-order-jelly-active');
			handle.style.removeProperty('--price-subplot-order-jelly-y');
			handle.style.removeProperty('--price-subplot-order-jelly-axis-scale');
			handle.style.removeProperty('--price-subplot-order-jelly-cross-scale');
		};
		const clearAllHandleJelly = () => {
			for (const handle of handleJelly.keys()) clearHandleJelly(handle);
		};
		const settleHandleJelly = (handle, releaseVelocity, atBoundary, direction) => {
			pauseHandleJelly(handle);
			if (!motion?.springState || !motion?.scheduler?.frame || motion.isReducedMotion()) {
				clearHandleJelly(handle);
				return;
			}
			const state = handleJelly.get(handle) || {offset: 0, velocity: 0, cancel: null};
			let impulse = releaseVelocity * (atBoundary ? 0.32 : 0.16);
			if (atBoundary && Math.abs(impulse) < 140) impulse = direction * 140;
			const initialOffset = state.offset;
			const initialVelocity = Math.max(-800, Math.min(800, state.velocity + impulse));
			if (Math.abs(initialOffset) < 0.01 && Math.abs(initialVelocity) < 24) {
				clearHandleJelly(handle);
				return;
			}
			const limit = atBoundary ? 8 : 5;
			const preset = motion.springPresets.bouncy;
			let startedAt = null;
			handleJelly.set(handle, state);
			handle.classList.add('is-order-jelly-active');
			state.cancel = motion.scheduler.frame(handle, (now, reduced) => {
				if (startedAt === null) startedAt = now;
				const seconds = Math.max(0, (now - startedAt) / 1000);
				if (reduced || seconds >= preset.duration / 1000 || !handle.isConnected) {
					clearHandleJelly(handle);
					return false;
				}
				const next = motion.springState(seconds, {
					from: initialOffset, to: 0, velocity: initialVelocity,
					mass: preset.mass, stiffness: preset.stiffness, damping: preset.damping,
				});
				state.offset = Math.max(-limit, Math.min(limit, next.position));
				state.velocity = state.offset === next.position ? next.velocity : 0;
				const stretch = Math.min(atBoundary ? 0.12 : 0.07, Math.abs(state.offset) / 72);
				handle.style.setProperty('--price-subplot-order-jelly-y', `${state.offset.toFixed(3)}px`);
				handle.style.setProperty('--price-subplot-order-jelly-axis-scale', (1 + stretch).toFixed(4));
				handle.style.setProperty('--price-subplot-order-jelly-cross-scale', (1 - stretch * 0.5).toFixed(4));
				return true;
			});
		};

		return {pauseHandleJelly, clearHandleJelly, clearAllHandleJelly, settleHandleJelly};
	};

	const readPriceComparisonSelection = () => {
		const params = new URLSearchParams(globalScope.location.search);
		const urlState = globalScope.WORTHWARD_WORKSPACE_URL_STATE?.parseWorkspaceUrlState?.(globalScope.location.href);
		const effective = document.querySelector("[data-price-compare-range-mode]")?.dataset;
		return {
			period: effective?.priceComparePeriod || urlState?.period || (params.get("period") || params.get("range") || "").toLowerCase(),
			rangeMode: effective?.priceCompareRangeMode || urlState?.rangeMode || (params.get("range") || "period").toLowerCase(),
			tradingDate: effective?.priceCompareTradingDate || urlState?.date || params.get("trading_date") || params.get("exact_trading_date") || "",
			includeOvernight: effective
				? effective.priceCompareOvernight === "1"
				: (urlState ? urlState.overnight === true : params.get("overnight") === "1" || params.get("include_overnight") === "1"),
		};
	};

	const parseRawMinute = (value) => {
		const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
		if (!match) return null;
		return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5])) / 60000);
	};

	const getSessionCurrentMinute = (session, received) => {
		const asOf = String(session.as_of || "");
		const wall = parseRawMinute(asOf.slice(0, 16));
		if (wall === null) return null;
		const seconds = Number(asOf.slice(17, 19)) || 0;
		return wall + (globalScope.performance.now() - received + seconds * 1000) / 60000;
	};

	const priceBarAgeInSession = (marker, session, current) => {
		const bar = parseRawMinute(marker.dataset.priceLiveQuote || marker.dataset.priceLastBar);
		if (current === null || bar === null || bar > current) return null;
		if (marker.dataset.priceTradingDate !== session.session_date) return null;
		if (marker.dataset.priceMarket !== "US") {
			const start = parseRawMinute(session.session_start);
			return start !== null && bar >= start ? current - bar : null;
		}
		const openClock = {
			overnight: session.overnight_open,
			pre: session.premarket_open,
			intraday: session.regular_open,
			post: session.regular_close,
		}[session.session];
		let start = parseRawMinute(session.session_date + " " + openClock);
		if (session.session === "overnight") {
			if (marker.dataset.priceIncludesOvernight !== "1") return null;
			if (session.exchange_overnight_phase === "exchange_session") {
				const windows = Array.isArray(session.exchange_overnight_windows) ? session.exchange_overnight_windows : [];
				start = parseRawMinute(windows.find((window) => window?.kind === "exchange_overnight")?.start);
			} else if (start !== null) {
				start -= 1440;
			}
		}
		const seconds = Number(marker.dataset.priceQuoteSeconds) || 0;
		return start !== null && bar >= start ? current - bar - seconds / 60 : null;
	};

	const windowClock = (value) => (
		/^\d{2}:\d{2}$/.test(value) ? value : parseRawMinute(value) !== null ? value.slice(11, 16) : ""
	);

	const createPriceUsSessionOverlay = (rawDates, windows, theme) => {
		const kinds = new Set(["maintenance", "pre_open", "exchange_overnight"]);
		const validWindows = (Array.isArray(windows) ? windows : []).filter((window) => (
			kinds.has(window?.kind) && parseRawMinute(window.start) !== null
			&& parseRawMinute(window.end) > parseRawMinute(window.start)
		));
		const legend = document.querySelector("[data-price-us-schedule]");
		if (legend) {
			for (const item of legend.querySelectorAll("[data-price-us-window]")) {
				const window = validWindows.find((candidate) => candidate.kind === item.dataset.priceUsWindow);
				item.hidden = !window;
				if (!window) continue;
				item.querySelector("[data-price-us-window-time]").textContent = windowClock(window.start) + "–" + windowClock(window.end);
				const cutoffs = Object.entries(window.venue_closes || {}).flatMap(([venue, value]) => {
					const close = windowClock(value);
					const name = venue === "NASDAQ" ? "Nasdaq" : venue.replaceAll("_", " ");
					return close && close !== windowClock(window.end) ? [name + " " + close] : [];
				});
				const cutoffLabel = item.querySelector("[data-price-us-window-cutoffs]");
				cutoffLabel.textContent = cutoffs.join(" · ");
				cutoffLabel.hidden = !cutoffs.length;
			}
			legend.hidden = !validWindows.length;
		}

		const axis = validWindows.length ? rawDates.map(parseRawMinute) : [];
		const monotonicAxis = axis.length > 1 && axis.every((minute, index) => (
			minute !== null && (!index || minute > axis[index - 1])
		));
		const getIndex = (minute) => {
			const next = axis.findIndex((value) => value >= minute);
			if (next <= 0) return next === 0 ? 0 : axis.length - 1;
			return next - 1 + (minute - axis[next - 1]) / (axis[next] - axis[next - 1]);
		};
		const spans = monotonicAxis ? validWindows.map((window) => ({
			kind: window.kind,
			start: getIndex(parseRawMinute(window.start)),
			end: getIndex(parseRawMinute(window.end)),
		})).filter(({start, end}) => start < end) : [];
		return {
			id: "priceUsSessionWindows",
			boundaryIndexes: spans.flatMap(({start, end}) => [start, end]).filter(Number.isInteger),
			beforeDatasetsDraw(chart) {
				const {chartArea, ctx, scales} = chart;
				if (!spans.length || !chartArea || !scales.x) return;
				ctx.save();
				chart.$priceUsSessionBands = spans.map(({kind, start, end}) => {
					const left = Math.max(chartArea.left, scales.x.getPixelForValue(start));
					const right = Math.min(chartArea.right, scales.x.getPixelForValue(end));
					ctx.fillStyle = kind === "exchange_overnight" ? theme.accent : theme.muted;
					ctx.globalAlpha = kind === "maintenance" ? 0.16 : 0.10;
					ctx.fillRect(left, chartArea.top, right - left, chartArea.bottom - chartArea.top);
					return {kind, left, right};
				});
				ctx.restore();
			},
		};
	};

	const reconcileLivePriceSeries = (previous, incoming, {sameDate, sources}) => {
		const byTicker = new Map(incoming.map((item) => [item?.ticker, item]));
		if (byTicker.size !== previous.length || previous.some((item) => !byTicker.has(item.ticker))) return null;
		return previous.map((item) => {
			const next = byTicker.get(item.ticker);
			const axis = next.raw_dates;
			const hasSameAxis = Array.isArray(axis) && axis.length
				&& axis.length === item.raw_dates?.length
				&& axis.every((timestamp, index) => timestamp === item.raw_dates[index]);
			return sameDate && sources?.[item.ticker] === "pending" && hasSameAxis ? item : next;
		});
	};

	const quoteSourceLabel = (observation) => {
		if (observation?.source === "longbridge") return "Longbridge";
		if (["yfinance", "yahoo_chart"].includes(observation?.source)) return "Yahoo";
		return "";
	};

	const extendClosedPriceAxis = (series, quotes, tradingDate) => {
		// Weekend charts may end at the last regular-session bar in local
		// history. Extend every panel with empty slots, never carried prices.
		const dates = series[0]?.raw_dates;
		const end = parseRawMinute(dates?.at(-1));
		if (end === null || dates.at(-1).slice(0, 10) !== tradingDate) return series;
		let latest = end;
		for (const quote of quotes.values()) {
			if (quote.status === "market_closed" && quote.session_date === tradingDate
				&& quote.timestamp.startsWith(tradingDate + " ")) {
				latest = Math.max(latest, parseRawMinute(quote.timestamp) ?? end);
			}
		}
		if (latest === end || latest - end > 1440 || !series.every((item) => (
			item.raw_dates?.length === dates.length && item.raw_dates.every((date, index) => date === dates[index])
			&& item.prices?.length === dates.length
		))) return series;
		const slots = Array.from({length: latest - end}, (_, index) => (
			new Date((end + index + 1) * 60000).toISOString().slice(0, 16).replace("T", " ")
		));
		const empty = slots.map(() => null);
		return series.map((item) => ({
			...item,
			raw_dates: item.raw_dates.concat(slots),
			prices: item.prices.concat(empty),
			candlestick_prices: item.candlestick_prices?.concat(empty),
		}));
	};

	// Project the snapshot on the shared minute axis without rewriting OHLCV or
	// treating a newer indicative price as traded volume.
	const projectPriceQuote = (item, quote, {tradingDate, includeOvernight}) => {
		if (!quote || quote.ticker !== item.ticker || quote.market !== "US"
			|| !["live", "delayed", "market_closed", "last_available"].includes(quote.status) || !quoteSourceLabel(quote)
			|| quote.session_date !== tradingDate || (quote.session === "overnight" && !includeOvernight)
			|| !Number.isFinite(quote.price) || quote.price <= 0
			|| !Number.isFinite(Date.parse(quote.observed_at)) || !Array.isArray(item.prices)) return item;
		const index = item.raw_dates?.indexOf(quote.timestamp) ?? -1;
		if (index < 0 || index >= item.prices.length) return item;
		const later = item.prices.findLastIndex((price, i) => (
			Number.isFinite(price) && item.candlestick_prices?.[i]?.synthetic !== true
		));
		if (index < later) return item;
		const bar = item.candlestick_prices?.[index];
		if (index === later && Number(bar?.v) > 0 && (
			quote.status === "delayed" || (bar.source === "longbridge" && quote.source !== "longbridge")
		)) return item;
		const prices = item.prices.slice();
		prices[index] = quote.price;
		return {...item, prices, latestQuote: {...quote, index, quote_only: true}};
	};

	const createPriceQuotePoller = ({state, marketForTicker, isPriceComparison, renderPriceSubplots}) => {
		let quoteRequestController = null;
		let closedDate = "";
		const latestQuotes = new Map();
		const clear = () => {
			quoteRequestController?.abort();
			quoteRequestController = null;
			closedDate = "";
			latestQuotes.clear();
		};

		const refresh = async (session, foreground = false) => {
			if (foreground) {
				quoteRequestController?.abort();
				quoteRequestController = null;
				closedDate = "";
			}
			const endpoint = state.endpoints?.investmentRealtimeQuotes;
			if (!endpoint || quoteRequestController || !session?.session_date || document.hidden || !isPriceComparison()) return;
			const {period, includeOvernight} = readPriceComparisonSelection();
			const tradingDate = priceSessionDate(session);
			if (period !== "1d" || !tradingDate || tradingDate !== state.chart?.tradingDate
				|| (session.session === "overnight" && !includeOvernight)) return;
			const closed = session.session === "off" && session.is_realtime_allowed === false;
			if (closed ? closedDate === tradingDate
				: session.is_realtime_allowed !== true || !US_SESSIONS.has(session.session)) return;
			const tickers = (state.chart.series || []).map((item) => item.ticker).filter((ticker) => (
				marketForTicker(ticker) === "US" && /^[A-Z]+(?:[.-][A-Z])?(?:\.US)?$/i.test(ticker)
			));
			if (!tickers.length) return;
			closedDate = closed ? tradingDate : "";
			const params = new URLSearchParams();
			tickers.forEach((ticker) => params.append("ticker", ticker));
			if (foreground) params.set("refresh", "1");
			const request = new AbortController();
			quoteRequestController = request;
			// Let a cold broker connection run through the next polling tick.
			const timeout = globalScope.setTimeout(() => request.abort(), 60000);
			let rows = [];
			try {
				const response = await globalScope.fetch(`${endpoint}?${params.toString()}`, {
					headers: {Accept: "application/json"}, signal: request.signal,
				});
				const payload = response.ok ? await response.json() : null;
				if (payload?.success && Array.isArray(payload.quotes) && !request.signal.aborted) rows = payload.quotes;
			} catch (_error) {
				// Mark missing observations below, including a failed entire batch.
			} finally {
				globalScope.clearTimeout(timeout);
			}
			if (request !== quoteRequestController) return;
			quoteRequestController = null;
			if (!isPriceComparison() || state.chart.tradingDate !== tradingDate) return;
			let changed = false;
			for (const ticker of tickers) {
				const prior = latestQuotes.get(ticker);
				const quote = rows.find((row) => row?.ticker === ticker && row.market === "US"
					&& row.session_date === tradingDate && quoteSourceLabel(row)
					&& typeof row.observed_at === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(row.observed_at)
					&& Number.isFinite(row.price) && row.price > 0 && Number.isFinite(Date.parse(row.observed_at))
					&& row.timestamp === row.observed_at.slice(0, 16).replace("T", " ")
					&& (closed ? row.status === "market_closed" && ["intraday", "post"].includes(row.session)
						: row.session === session.session && ["live", "delayed"].includes(row.status)));
				if (!quote || (prior && Date.parse(prior.observed_at) > Date.parse(quote.observed_at))) {
					if (!prior || prior.status === "last_available") continue;
					latestQuotes.set(ticker, {...prior, status: "last_available"});
				} else {
					if (prior && prior.observed_at === quote.observed_at && prior.price === quote.price
						&& prior.source === quote.source && prior.status === quote.status) continue;
					latestQuotes.set(ticker, quote);
				}
				changed = true;
			}
			if (changed) renderPriceSubplots();
		};

		const project = (series, includeOvernight) => {
			if (!latestQuotes.size) return series;
			const tradingDate = state.chart.tradingDate;
			const aligned = closedDate === tradingDate ? extendClosedPriceAxis(series, latestQuotes, tradingDate) : series;
			return aligned.map((item) => projectPriceQuote(item, latestQuotes.get(item.ticker), {tradingDate, includeOvernight}));
		};
		return {clear, project, refresh};
	};

	const bindPriceMarketMarker = (canvas, {market, oneDay, rawDate, candle, tradingDate, includeOvernight}) => {
		const marker = oneDay || market === "US"
			? canvas.parentElement?.querySelector("[data-price-market-session-marker]") : null;
		if (!marker || (market === "US" && !/^[A-Z]+(?:[.-][A-Z])?(?:\.US)?$/i.test(marker.dataset.listing))) return null;
		Object.assign(marker.dataset, {
			priceMarket: market,
			priceRequiresFreshBar: oneDay ? "1" : "0",
			priceLastBar: candle?.synthetic !== true && !candle?.quote_only && Number(candle?.v) > 0 ? rawDate || "" : "",
			priceQuoteOnly: candle?.quote_only ? "1" : "0",
			priceQuoteStatus: candle?.status || "",
			priceLiveQuote: candle?.status === "live" && candle.observed_at ? rawDate : "",
			priceQuoteSeconds: candle?.observed_at?.slice(17, 19) || "0",
			priceLastObservedBar: rawDate || "",
			priceTradingDate: tradingDate || "",
			priceIncludesOvernight: includeOvernight ? "1" : "0",
		});
		return marker;
	};

	const syncPriceListingUnit = (canvas, item, observation, rawDate) => {
		const label = canvas.parentElement?.querySelector("[data-price-listing-unit]");
		if (!label) return false;
		const currency = String(item.quote_currency || "").trim();
		const shares = Number(item.ordinary_shares_per_unit);
		label.hidden = !currency;
		if (label.hidden) return false;
		const unit = shares > 1 ? label.dataset.perAdsLabel.replace("{currency}", currency) : currency;
		label.textContent = item.ticker + " · " + unit;
		label.title = shares > 1 ? label.dataset.adsEquivalenceLabel.replace("{shares}", String(shares)) : "";
		const source = quoteSourceLabel(observation);
		if (source && rawDate) {
			const clock = rawDate.slice(11, 16) + (observation.observed_at ? ":" + observation.observed_at.slice(17, 19) : "");
			const precision = observation.interval_minutes === 5 ? " · 5 min" : "";
			const quote = observation.quote_only ? " · " + label.dataset.quoteLabel : "";
			label.title = [label.title, source + " · " + clock + " ET" + precision + quote].filter(Boolean).join(" · ");
		}
		if (label.title) label.setAttribute("aria-label", label.textContent + ". " + label.title);
		else label.removeAttribute("aria-label");
		return true;
	};

	globalScope.WORTHWARD_PRICE_COMPARE_RUNTIME = Object.freeze({
		VERSION: "v1.10.0",
		animatePriceSubplotOrder,
		bindPriceMarketMarker,
		bindPriceWorkspaceWake,
		createPriceSubplotHandleJelly,
		createChipRevealController,
		createPriceMarketSession,
		createPriceUsSessionOverlay,
		createSessionAxis,
		escapeTooltipHtml,
		createPriceQuotePoller,
		quoteSourceLabel,
		readPriceComparisonSelection,
		reconcileLivePriceSeries,
		syncPriceListingUnit,
	});
})(typeof window === "undefined" ? globalThis : window);
