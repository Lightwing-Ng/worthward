/* Security transfer allocation replay. Code version: v1.0.0 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
    createInvestmentReconciliationUtils,
} from '../../../app/web/static/assets/js/investment/data-utils/reconciliation.js';
import {createUtils, makeScopedDramTrade} from './data_utils/context.mjs';

function trade(type, date, quantity, price = 0, broker = 'schwab') {
    return makeScopedDramTrade({broker, account: `TEST-${broker}`, type, date, quantity, price});
}

function allocation(key, quantity, unitCost) {
    return {
        source_record_key: key,
        quantity_raw: String(quantity),
        unit_cost_raw: String(unitCost),
        cost_basis_raw: String(quantity * unitCost),
    };
}

function transfer({
    type = 'transfer_in',
    date = '2026-09-14',
    quantity = 4,
    totalCost = 160,
    allocations = [allocation('first', 1, 100), allocation('second', 3, 20)],
    broker = 'schwab',
} = {}) {
    const prefix = type === 'transfer_out' ? 'transfer_out_cost_basis' : 'carried_cost_basis';
    return {
        ...trade(type, date, quantity, 0, broker),
        [`${prefix}_status`]: 'known',
        [`${prefix}_raw`]: String(totalCost),
        [`${prefix}_quantity_raw`]: String(quantity),
        [`${prefix}_allocations`]: allocations,
        [`${prefix}_method_label`]: 'FIFO reconstructed',
    };
}

function setup(t, method = 'lowest_cost_first') {
    const previousWindow = globalThis.window;
    t.after(() => { globalThis.window = previousWindow; });
    globalThis.window = {WORTHWARD_INVESTMENT_DATA: {investment_cost_basis_method: method}};
    const utils = createUtils();
    return {utils, reconciliation: createInvestmentReconciliationUtils(utils)};
}

function assertNear(actual, expected) {
    assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-8,
        `expected ${expected}, received ${actual}`);
}

for (const [method, realized, remainingCost] of [
    ['lowest_cost_first', 100, 170],
    ['fifo', 20, 90],
    ['lifo', 70, 140],
    ['moving_average', 56, 126],
]) {
    test(`each transferred lot retains its own basis under ${method}`, (t) => {
        const {utils} = setup(t, method);
        const first = transfer();
        const second = transfer({
            date: '2026-09-15', quantity: 1, totalCost: 50, allocations: [allocation('third', 1, 50)],
        });
        const sale = trade('sell', '2026-09-16', 2, 70);
        const transactions = [first, second, sale];
        const [open] = utils.buildTickerSummaries(transactions, {DRAM: 70}, 0);
        assert.equal(open.shares, 3);
        assertNear(open.realizedPnlLocal, realized);
        assertNear(open.totalCost, remainingCost);
        assertNear(open.unrealizedPnlLocal, 210 - remainingCost);
        assertNear(open.totalPnlLocal, 140);
        const [closed] = utils.buildTickerSummaries([
            ...transactions, trade('sell', '2026-09-17', 3, 70),
        ], {DRAM: 70}, 0);
        assert.equal(closed.shares, 0);
        assertNear(closed.totalCost, 0);
        assertNear(closed.realizedPnlLocal, 140);
    });
}

test('the authoritative FIFO replay consumes evidenced transfer allocations in order across its cutoff', (t) => {
    const {utils, reconciliation} = setup(t);
    const receipt = transfer();
    const sale = trade('sell', '2026-09-14', 2, 70);
    receipt.datetime = '2026-09-14 09:30:00';
    sale.datetime = '2026-09-14 10:30:00';
    const cutoff = {boundaryDateTime: '2026-09-14 10:00:00', quantity: 4, totalCost: 160};
    const replay = reconciliation.buildAuthoritativeBrokerFifoReplay(
        cutoff, cutoff, utils.getTransactionLotScope(receipt), [sale, receipt],
    );
    assert.equal(replay.status, 'complete');
    assert.equal(replay.boundaryQuantity, 4);
    assert.equal(replay.boundaryTotalCost, 160);
    assert.equal(replay.endingShares, 2);
    assert.equal(replay.endingTotalCost, 40);
    assert.deepEqual(replay.realizedPnlByDate, {'2026-09-14': 20});
});

test('split-adjusted transfer lots change share units while retaining net amounts', (t) => {
    const {utils} = setup(t);
    const receipt = transfer();
    for (const [replayShares, expectedLots] of [
        [8, [[2, 50], [6, 10]]],
        [2, [[0.5, 200], [1.5, 40]]],
    ]) {
        const state = utils.createPositionState('DRAM');
        utils.applyInvestmentTransactionToState(state, receipt, receipt.type, replayShares, 0, receipt.date);
        assert.equal(state.shares, replayShares);
        assert.equal(state.totalCost, 160);
        assert.deepEqual(state.lots.map((lot) => [lot.quantity, lot.unitPrice]), expectedLots);
    }
});

test('legacy transfers with only a known total retain the aggregate cost entry', (t) => {
    const {utils} = setup(t);
    for (const allocations of [undefined, []]) {
        const receipt = transfer({allocations: []});
        if (allocations === undefined) delete receipt.carried_cost_basis_allocations;
        const [row] = utils.buildTickerSummaries([
            receipt, trade('sell', '2026-09-15', 2, 70),
        ], {DRAM: 70}, 0);
        assert.equal(row.realizedPnlLocal, 60);
        assert.equal(row.totalCost, 80);
    }
});

for (const [name, change] of [
    ['allocation quantity mismatch', (txn) => { txn.carried_cost_basis_allocations.pop(); }],
    ['declared quantity mismatch', (txn) => { txn.carried_cost_basis_quantity_raw = '5'; }],
    ['allocation total mismatch', (txn) => { txn.carried_cost_basis_raw = '161'; }],
    ['unknown allocation cost', (txn) => { delete txn.carried_cost_basis_allocations[0].cost_basis_raw; }],
    ['conflicting unit cost', (txn) => { txn.carried_cost_basis_allocations[0].unit_cost_raw = '90'; }],
    ['unknown allocation source', (txn) => { txn.carried_cost_basis_allocations[0].source_record_key = ''; }],
    ['invalid allocation list', (txn) => { txn.carried_cost_basis_allocations = {lots: []}; }],
    ['partial reported basis', (txn) => { txn.carried_cost_basis_status = 'partial'; }],
]) {
    test(`transfer replay with ${name} keeps quantity and withholds unverifiable P&L`, (t) => {
        const {utils, reconciliation} = setup(t);
        const receipt = transfer();
        change(receipt);
        const sale = trade('sell', '2026-09-15', 2, 70);
        const [row] = utils.buildTickerSummaries([receipt, sale], {DRAM: 70}, 0);
        assert.equal(row.shares, 2);
        assert.equal(row.realizedPnlUnavailable, true);
        assert.equal(row.unrealizedPnlUnavailable, true);
        const cutoff = {boundaryDateTime: '2026-09-14 23:59:59', quantity: 4};
        const replay = reconciliation.buildAuthoritativeBrokerFifoReplay(
            cutoff, cutoff, utils.getTransactionLotScope(receipt), [receipt, sale],
        );
        assert.equal(replay.status, 'incomplete');
    });
}

test('invalid transfer-out allocations cannot authorize a reconstructed basis override', (t) => {
    const {utils, reconciliation} = setup(t);
    const buy = trade('buy', '2026-09-13', 5, 40);
    const outgoing = transfer({allocations: [allocation('first', 4, 45)], type: 'transfer_out'});
    const cutoff = {boundaryDateTime: '2026-09-13 23:59:59', quantity: 5};
    const replay = reconciliation.buildAuthoritativeBrokerFifoReplay(
        cutoff, cutoff, utils.getTransactionLotScope(outgoing), [buy, outgoing],
    );
    assert.equal(replay.status, 'incomplete');
    const [row] = utils.buildTickerSummaries([buy, outgoing], {DRAM: 70}, 0);
    assert.equal(row.shares, 1);
    assert.equal(row.unrealizedPnlUnavailable, true);
});
