/* Code version: v1.0.0 */

import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const sourcePath = new URL("../../../app/web/static/assets/js/price-compare/runtime.js", import.meta.url);
const source = await readFile(sourcePath, "utf8");

test("requires a new US minute before lighting the official overnight marker", async () => {
    const marker = {
        dataset: {
            priceMarket: "US",
            priceTradingDate: "2026-12-08",
            priceRequiresFreshBar: "1",
            priceIncludesOvernight: "1",
            priceLastBar: "2026-12-07 20:59",
            beforeExchangePriceLabel: "US pre-exchange price",
            overnightExchangeLabel: "US exchange overnight hours",
        },
        style: {},
        attributes: new Map(),
        setAttribute(name, value) { this.attributes.set(name, value); },
        removeAttribute(name) { this.attributes.delete(name); },
    };
    const session = {
        success: true,
        is_realtime_allowed: true,
        session: "overnight",
        session_date: "2026-12-08",
        overnight_open: "20:00",
        as_of: "2026-12-07T20:59:00-05:00",
        exchange_overnight_phase: "pre_exchange",
        exchange_overnight_windows: [
            {kind: "maintenance", start: "2026-12-07 20:00", end: "2026-12-07 21:00"},
            {kind: "exchange_overnight", start: "2026-12-07 21:00", end: "2026-12-08 04:00"},
        ],
    };
    const window = {
        performance: {now: () => 0},
        fetch: async () => ({ok: true, json: async () => session}),
        setTimeout: () => 1,
        clearTimeout() {},
    };
    vm.runInNewContext(source, {window, AbortController}, {filename: sourcePath.pathname});
    const marketSession = window.WORTHWARD_PRICE_COMPARE_RUNTIME.createPriceMarketSession({
        getEndpoint: () => "/api/market-session/us-equity",
        getMarkers: () => [marker],
    });

    await marketSession.refresh();
    assert.equal(marker.dataset.markerState, "before-exchange");
    assert.equal(marker.attributes.get("aria-label"), "US pre-exchange price");

    session.as_of = "2026-12-07T21:00:00-05:00";
    session.exchange_overnight_phase = "exchange_session";
    await marketSession.refresh();
    assert.equal(marker.hidden, true);
    assert.equal(marker.dataset.markerState, "");
    assert.equal(marker.attributes.has("aria-label"), false);

    marker.dataset.priceLastBar = "2026-12-07 21:00";
    marketSession.setPlotPosition({}, marker, 12, 35);
    assert.equal(marker.hidden, false);
    assert.equal(marker.dataset.markerState, "live");
    assert.equal(marker.attributes.get("aria-label"), "US exchange overnight hours");
    assert.equal(marker.style.left, "12px");
    assert.equal(marker.style.top, "35px");

    marker.dataset.priceLastBar = "2026-12-07 20:59";
    delete session.exchange_overnight_windows;
    await marketSession.refresh();
    assert.equal(marker.hidden, true);
    assert.equal(marker.dataset.markerState, "");
    assert.equal(marker.attributes.has("aria-label"), false);

    delete session.exchange_overnight_phase;
    await marketSession.refresh();
    assert.equal(marker.dataset.markerState, "live");
});
