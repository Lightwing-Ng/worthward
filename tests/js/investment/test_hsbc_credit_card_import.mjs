/* Code version: v1.5.5 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {testCardLast4, testCardNumber} from '../../e2e/support/hsbc-credit-card.mjs';
import {createInvestmentImportWorkflowRuntime} from '../../../app/web/static/assets/js/investment/runtime/import-workflows.js';
import {
    createHsbcCreditCardImportRuntime,
    classifyHsbcCreditCardPaste,
    formatCreditCardAmount,
    formatCreditCardDate,
} from '../../../app/web/static/assets/js/investment/runtime/credit-card-import.js';

const CHUNK_MARKER = '===== HSBC PASTE CHUNK =====';
const cardPage = `Banking Card, loan & mortgage
Selected account's details
HSBC Red Credit Card
Account number:
${testCardNumber}
RewardCash balance:
0
Account balance:
4,850.50
HKD
Current amount due:
0.00 HKD
Total minimum payment amount:
0.00 HKD
Payment due date:
06 May 2026
Transactions
10 Apr 2026
TEST CARD HOLDER
Card ending in ${testCardLast4}
APPLEPAY SAMPLE ELECTRONICS
2,450.00 HKD
Pending`;
const cashPage = `Card, loan & mortgage
Selected account's details
HSBC HKD Savings
Account number:
000-123456-789
Available balance:
1,250.00 HKD
Transactions`;
const joinChunks = (...chunks) => chunks.join(`\n\n${CHUNK_MARKER}\n\n`);

class Element {
    constructor() { this.value = ''; this.children = []; this.handlers = {}; this.hidden = true; this.dataset = {}; }
    addEventListener(event, callback) { this.handlers[event] = callback; }
    dispatchEvent(event) { this.handlers[event.type]?.(event); }
    appendChild(child) { this.children.push(child); }
    replaceChildren() { this.children = []; }
}
const fixture = () => {
    const transactions = [{transaction_date: '2026-10-12', card_last4: testCardLast4, description: '<img src=x onerror=alert(1)>', kind: 'purchase', status: 'pending', amount: '2450', currency: 'HKD'}];
    return {
        success: true, ready: true, source_sha256: 'a'.repeat(64),
        account: {last4: testCardLast4, name: 'HSBC Red Credit Card', currency: 'HKD'},
        snapshot: {account_balance: '4850.50', current_amount_due: '0', minimum_payment: '0', payment_due_date: '2026-11-06', rewardcash_balance: '0'},
        transactions,
        preview_transactions: transactions,
        summary: {posted_purchase_count: 0, posted_purchase_total: '0', repayment_count: 0, repayment_total: '0', rewardcash_count: 0, rewardcash_total: '0', pending_count: 1, pending_total: '2450', added_count: 1, promoted_count: 0, duplicate_count: 0},
        warnings: [],
    };
};
const response = (value) => ({ok: true, json: async () => value});
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return {promise, resolve}; };
const settle = () => new Promise(setImmediate);

function setup(t, fetcher = async () => response(fixture()), initialText = cardPage) {
    const elements = new Map();
    const documentBefore = globalThis.document;
    const fetchBefore = globalThis.fetch;
    const windowBefore = globalThis.window;
    globalThis.window = {WORTHWARD_INVESTMENT_DATA: {transactions: [{id: 'investment-kept'}]}};
    globalThis.document = {
        getElementById: (id) => {
            if (!elements.has(id)) elements.set(id, new Element());
            return elements.get(id);
        },
        createElement: () => new Element(),
    };
    globalThis.fetch = fetcher;
    t.after(() => { globalThis.document = documentBefore; globalThis.fetch = fetchBefore; globalThis.window = windowBefore; });
    const runtime = {
        state: {investmentImportSession: {state: 'ready'}, investmentImportInFlight: false, hsbcPasteValidation: {state: 'idle', ready: false, fieldStatus: {}}},
        mode: 'paste', broker: 'hsbc', HSBC_PASTE_CHUNK_MARKER: CHUNK_MARKER,
        hsbcCashAccountTextInput: document.getElementById('hsbc_cash_account_text'),
        hsbcPortfolioTextInput: document.getElementById('hsbc_portfolio_text'),
        hsbcOrderStatusTextInput: document.getElementById('hsbc_order_status_text'),
        investmentImportNote: document.getElementById('investment_import_note'),
        getSelectedInvestmentImportBroker() { return this.broker; },
        getSelectedHsbcImportMode() { return this.mode; },
        ensureInvestmentImportSession: async () => true,
        describeInvestmentImportSessionFailure: () => 'Session unavailable.',
        buildInvestmentRequestOptions: (options) => ({...options, headers: {...options.headers, 'X-CSRF-Token': 'test-token'}}),
        syncImportValidationState: () => {},
        metricRefreshes: 0,
        renderInvestmentMetricsPanel() { this.metricRefreshes += 1; },
        rewardViewRefreshes: 0,
        refreshInvestmentRewardViews() { this.rewardViewRefreshes += 1; },
        syncHsbcPasteDisplaySummaries: () => {},
        resetHsbcPasteValidation() { this.state.hsbcPasteValidation = {state: 'idle', ready: false, fieldStatus: {}}; },
        escapeHtml: (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
        setImportFeedback(message, variant, options) { this.feedback = message; this.feedbackVariant = variant; this.feedbackOptions = options; },
        closeInvestmentImportForm() { this.formClosed = true; },
    };
    const workflows = createInvestmentImportWorkflowRuntime(runtime);
    for (const key of ['splitHsbcPastedTextChunks', 'mergeHsbcPastedText', 'getHsbcPasteTexts', 'getHsbcPasteValidationSignature']) {
        runtime[key] = workflows[key];
    }
    runtime.hsbcCashAccountTextInput.value = initialText;
    Object.assign(runtime, createHsbcCreditCardImportRuntime(runtime));
    runtime.syncHsbcCreditCardInput();
    return {runtime, elements};
}

function changeInput(runtime, text) {
    runtime.hsbcCashAccountTextInput.value = text;
    runtime.syncHsbcCreditCardInput();
}

function appendInput(runtime, text) {
    const merged = runtime.mergeHsbcPastedText(runtime.hsbcCashAccountTextInput.value, text);
    changeInput(runtime, merged.mergedText);
    return merged;
}

test('formats dates, amounts, and unavailable values without coercing missing data to zero', () => {
    assert.equal(formatCreditCardDate('2026-11-06'), '6 Nov 2026');
    assert.equal(formatCreditCardAmount('4850.50', 'HKD'), 'HKD 4,850.50');
    assert.equal(formatCreditCardAmount(null, 'HKD'), 'Unavailable');
    assert.equal(formatCreditCardDate(''), 'Unavailable');
});

test('complete shared account text previews automatically without an import request', async (t) => {
    const requests = [];
    const result = fixture();
    result.transactions = [...result.transactions, {...result.transactions[0], description: 'Previously imported'}];
    result.summary.duplicate_count = 1;
    const {runtime, elements} = setup(t, async (url, options) => { requests.push({url, options}); return response(result); });
    assert.equal(runtime.mode, 'paste');
    assert.equal(runtime.isHsbcCreditCardInput(), true);
    assert.equal(runtime.isHsbcCreditCardReady(), false);
    await settle();
    assert.equal(runtime.isHsbcCreditCardReady(), true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, '/api/credit-cards/hsbc/preview');
    assert.deepEqual(JSON.parse(requests[0].options.body), {text: cardPage});
    assert.equal(requests[0].options.headers['X-CSRF-Token'], 'test-token');
    const rows = elements.get('hsbc_credit_card_rows').children;
    assert.equal(rows.length, 1);
    const cells = rows[0].children;
    assert.equal(cells[2].textContent, '<img src=x onerror=alert(1)>');
    assert.equal(cells[2].children.length, 0);
    assert.equal(cells[4].textContent, 'Pending');
    assert.equal(cells[5].textContent, 'HKD 2,450.00');
    assert.match(elements.get('hsbc_credit_card_status').textContent, /Review the entries/);
    for (const removedId of ['hsbc_credit_card_preview_button', 'hsbc_credit_card_saved_button', 'hsbc_credit_card_summary']) {
        assert.equal(elements.has(removedId), false);
    }
});

test('pending preview reports progress and successful duplicate preview gives an explicit next step', async (t) => {
    const pending = deferred();
    const urls = [];
    const {runtime, elements} = setup(t, (url) => { urls.push(url); return pending.promise; });
    const initial = runtime.getHsbcCreditCardFeedback();
    assert.equal(initial.phase, 'previewing');
    assert.equal(initial.validationState, 'pending');
    assert.match(initial.summaryLabel, /preview/i);
    assert.match(elements.get('hsbc_credit_card_status').textContent, /Parsing credit-card activity/);
    assert.equal(runtime.isHsbcCreditCardReady(), false);
    await settle();
    pending.resolve(response({...fixture(), preview_transactions: [], summary: {...fixture().summary, added_count: 0, duplicate_count: 1}}));
    await settle();
    const ready = runtime.getHsbcCreditCardFeedback();
    assert.equal(ready.phase, 'ready');
    assert.equal(ready.validationState, 'valid');
    assert.match(ready.message, /^Preview ready\. No transaction changes\./);
    assert.match(ready.message, /Import now/);
    assert.match(ready.message, /1.*(?:duplicate|already saved)/i);
    assert.equal(elements.get('hsbc_credit_card_results').hidden, true);
    assert.equal(elements.get('hsbc_credit_card_rows').children.length, 0);
    assert.equal(elements.get('investment_import_note').textContent, ready.message);
    assert.equal(runtime.isHsbcCreditCardReady(), true);
    assert.deepEqual(urls, ['/api/credit-cards/hsbc/preview']);
});

test('pending import reports progress without allowing a second submission', async (t) => {
    const pending = deferred();
    const urls = [];
    const {runtime} = setup(t, async (url) => {
        urls.push(url);
        return url.endsWith('/import') ? pending.promise : response(fixture());
    });
    await settle();
    const commit = runtime.importHsbcCreditCard();
    await settle();
    const feedback = runtime.getHsbcCreditCardFeedback();
    assert.equal(feedback.phase, 'importing');
    assert.equal(feedback.validationState, 'pending');
    assert.match(feedback.message, /Importing/);
    assert.equal(runtime.feedback, undefined);
    assert.equal(runtime.formClosed, undefined);
    assert.equal(runtime.isHsbcCreditCardReady(), false);
    await runtime.importHsbcCreditCard();
    assert.deepEqual(urls, ['/api/credit-cards/hsbc/preview', '/api/credit-cards/hsbc/import']);
    pending.resolve(response({...fixture(), merged_transactions: fixture().transactions}));
    await commit;
    assert.equal(runtime.getHsbcCreditCardFeedback().phase, 'saved');
});

test('saved feedback is published before waiting for paint and derived reward rendering', async (t) => {
    const paint = deferred();
    const urls = [];
    const rewards = {status: 'complete', transactions: []};
    const {runtime, elements} = setup(t, async (url) => {
        urls.push(url);
        return response(url.endsWith('/import')
            ? {...fixture(), merged_transactions: fixture().transactions, credit_card_rewards: rewards,
                warnings: ['Review <saved> details.'],
                summary: {...fixture().summary, added_count: 0, promoted_count: 0, duplicate_count: 1}}
            : fixture());
    });
    runtime.waitForInvestmentLoadingPaint = () => paint.promise;
    await settle();
    const commit = runtime.importHsbcCreditCard();
    await settle();
    const feedback = runtime.getHsbcCreditCardFeedback();
    assert.equal(feedback.phase, 'saved');
    assert.equal(feedback.validationState, 'valid');
    assert.equal(feedback.summaryLabel, 'Imported');
    assert.match(feedback.message, /^Credit-card import saved\./);
    assert.match(feedback.message, /1.*(?:duplicate|already saved)/i);
    assert.equal(runtime.formClosed, true);
    assert.equal(runtime.feedbackVariant, 'success');
    assert.deepEqual(runtime.feedbackOptions, {allowHtml: true});
    assert.match(runtime.feedback, /HSBC credit-card import complete/);
    assert.match(runtime.feedback, /0 added, 0 updated, 1 duplicates/);
    assert.match(runtime.feedback, /Review &lt;saved&gt; details/);
    assert.equal(elements.get('investment_import_note').textContent, feedback.message);
    assert.equal(elements.get('hsbc_credit_card_caption').textContent, 'Saved transactions');
    assert.equal(elements.get('hsbc_credit_card_rows').children.length, 1);
    assert.equal(runtime.rewardViewRefreshes, 0);
    assert.equal(runtime.isHsbcCreditCardReady(), false);
    paint.resolve();
    await commit;
    assert.equal(runtime.rewardViewRefreshes, 1);
    assert.equal(runtime.state.investmentImportInFlight, false);
    runtime.syncHsbcCreditCardInput();
    await runtime.importHsbcCreditCard();
    assert.equal(runtime.getHsbcCreditCardFeedback().phase, 'saved');
    assert.deepEqual(urls, ['/api/credit-cards/hsbc/preview', '/api/credit-cards/hsbc/import']);
});

test('a derived reward refresh failure preserves saved readback and never authorizes a retry', async (t) => {
    const urls = [];
    const rewards = {status: 'complete', transactions: []};
    const {runtime, elements} = setup(t, async (url) => {
        urls.push(url);
        return response(url.endsWith('/import')
            ? {...fixture(), merged_transactions: fixture().transactions, credit_card_rewards: rewards}
            : fixture());
    });
    runtime.refreshInvestmentRewardViews = () => { throw new Error('Derived reward view failed'); };
    await settle();
    await runtime.importHsbcCreditCard();
    const feedback = runtime.getHsbcCreditCardFeedback();
    assert.equal(feedback.phase, 'saved');
    assert.equal(feedback.validationState, 'valid');
    assert.equal(feedback.summaryLabel, 'Imported');
    assert.match(feedback.message, /^Credit-card import saved\./);
    assert.match(feedback.message, /refresh/i);
    assert.doesNotMatch(feedback.message, /Credit-card import failed|Paste the page again|before retrying/);
    assert.equal(elements.get('hsbc_credit_card_results').hidden, false);
    assert.equal(elements.get('hsbc_credit_card_caption').textContent, 'Saved transactions');
    assert.equal(runtime.state.investmentImportInFlight, false);
    assert.deepEqual(window.WORTHWARD_INVESTMENT_DATA.credit_card_rewards, rewards);
    assert.equal(runtime.isHsbcCreditCardReady(), false);
    runtime.syncHsbcCreditCardInput();
    await runtime.importHsbcCreditCard();
    assert.deepEqual(urls, ['/api/credit-cards/hsbc/preview', '/api/credit-cards/hsbc/import']);
});

test('a post-commit layout failure keeps the acknowledged save and blocks a second import', async (t) => {
    let failSavedLayout = false;
    const urls = [];
    const {runtime, elements} = setup(t, async (url) => {
        urls.push(url);
        if (url.endsWith('/import')) {
            failSavedLayout = true;
            return response({...fixture(), committed: true, merged_transactions: fixture().transactions});
        }
        return response(fixture());
    });
    runtime.syncInvestmentImportContainerHeight = () => {
        if (failSavedLayout) {
            failSavedLayout = false;
            throw new Error('Saved-result layout failed');
        }
    };
    await settle();
    await runtime.importHsbcCreditCard();
    const feedback = runtime.getHsbcCreditCardFeedback();
    assert.equal(feedback.phase, 'saved');
    assert.equal(feedback.validationState, 'valid');
    assert.equal(feedback.summaryLabel, 'Imported');
    assert.match(feedback.message, /^Credit-card import saved\./);
    assert.match(feedback.message, /refresh/i);
    assert.doesNotMatch(feedback.message, /Credit-card import failed|Paste the page again|before retrying/);
    assert.equal(elements.get('hsbc_credit_card_status').textContent, feedback.message);
    assert.equal(elements.get('investment_import_note').textContent, feedback.message);
    assert.equal(runtime.state.investmentImportInFlight, false);
    assert.equal(runtime.isHsbcCreditCardReady(), false);
    runtime.syncHsbcCreditCardInput();
    await runtime.importHsbcCreditCard();
    assert.deepEqual(urls, ['/api/credit-cards/hsbc/preview', '/api/credit-cards/hsbc/import']);
});

for (const [label, replacement] of [
    ['cash page', cashPage],
    ['mixed account batch', joinChunks(cardPage, cashPage)],
    ['empty input', ''],
]) {
    test(`a pending preview cannot authorize ${label}`, async (t) => {
        const pending = deferred();
        const requests = [];
        const {runtime, elements} = setup(t, (url) => { requests.push(url); return pending.promise; });
        await settle();
        changeInput(runtime, replacement);
        pending.resolve(response(fixture()));
        await settle();
        assert.equal(runtime.isHsbcCreditCardReady(), false);
        assert.equal(elements.get('hsbc_credit_card_results').hidden, true);
        assert.equal(requests.length, 1);
    });
}

test('changing complete text while busy previews only the latest input after discarding the old response', async (t) => {
    const first = deferred();
    const latest = deferred();
    const requests = [];
    const {runtime, elements} = setup(t, (url, options) => {
        requests.push({url, text: JSON.parse(options.body).text});
        return requests.length === 1 ? first.promise : latest.promise;
    });
    await settle();
    changeInput(runtime, cardPage.replace('4,850.50', '4,000.00'));
    const finalText = cardPage.replace('4,850.50', '3,000.00');
    changeInput(runtime, finalText);
    assert.equal(requests.length, 1);
    first.resolve(response(fixture()));
    await settle();
    assert.equal(runtime.isHsbcCreditCardReady(), false);
    assert.equal(elements.get('hsbc_credit_card_results').hidden, true);
    assert.deepEqual(requests.map(({text}) => text), [cardPage, finalText]);
    latest.resolve(response({...fixture(), source_sha256: 'b'.repeat(64)}));
    await settle();
    assert.equal(runtime.isHsbcCreditCardReady(), true);
    assert.equal(requests.every(({url}) => url.endsWith('/preview')), true);
});

for (const dimension of ['mode', 'broker']) {
    test(`a ${dimension} round trip rejects the old response and automatically previews again`, async (t) => {
        const first = deferred();
        const fresh = deferred();
        let requests = 0;
        const {runtime, elements} = setup(t, () => (++requests === 1 ? first.promise : fresh.promise));
        await settle();
        const initial = runtime[dimension];
        runtime[dimension] = dimension === 'mode' ? 'statement_pdf' : 'ibkr';
        runtime.invalidateHsbcCreditCardPreview();
        runtime.syncHsbcCreditCardInput();
        runtime[dimension] = initial;
        runtime.invalidateHsbcCreditCardPreview();
        runtime.syncHsbcCreditCardInput();
        first.resolve(response(fixture()));
        await settle();
        assert.equal(requests, 2);
        assert.equal(runtime.isHsbcCreditCardReady(), false);
        assert.equal(elements.get('hsbc_credit_card_results').hidden, true);
        fresh.resolve(response(fixture()));
        await settle();
        assert.equal(runtime.isHsbcCreditCardReady(), true);
    });
}

test('review warnings remain visible and block importing after the summary is removed', async (t) => {
    const warning = 'Matching pending and posted purchases need original statement review.';
    const urls = [];
    const {runtime, elements} = setup(t, async (url) => {
        urls.push(url);
        return response({...fixture(), ready: false, review_required: true, warnings: [warning]});
    });
    await settle();
    assert.equal(runtime.isHsbcCreditCardReady(), false);
    assert.equal(elements.get('hsbc_credit_card_results').hidden, false);
    assert.match(elements.get('hsbc_credit_card_status').textContent, /Preview needs review/);
    assert.equal(elements.get('hsbc_credit_card_status').textContent.includes(warning), true);
    await runtime.importHsbcCreditCard();
    assert.deepEqual(urls, ['/api/credit-cards/hsbc/preview']);
});

test('a failed preview retries once on an explicit identical re-paste but never on routine sync', async (t) => {
    let requests = 0;
    const {runtime, elements} = setup(t, async () => {
        requests += 1;
        if (requests < 3) throw new Error('Connection interrupted');
        return response(fixture());
    });
    await settle();
    for (let index = 0; index < 3; index += 1) runtime.syncHsbcCreditCardInput();
    await settle();
    assert.equal(requests, 1);
    assert.match(elements.get('hsbc_credit_card_status').textContent, /Paste the page again to retry/);
    runtime.syncHsbcCreditCardInput({retry: true});
    await settle();
    runtime.syncHsbcCreditCardInput();
    await settle();
    assert.equal(requests, 2);
    runtime.syncHsbcCreditCardInput({retry: true});
    await settle();
    assert.equal(requests, 3);
    assert.equal(runtime.isHsbcCreditCardReady(), true);
});

test('commit sends shared card text and digest once, then displays persisted rows and retains drafts', async (t) => {
    const requests = [];
    const savedRow = {...fixture().transactions[0], description: 'Persisted purchase', status: 'posted'};
    const rewards = {status: 'complete', transactions: [{id: 'reward-fresh', amount: '25.00'}]};
    const {runtime, elements} = setup(t, async (url, options) => {
        requests.push({url, options});
        return response({...fixture(), merged_transactions: [savedRow], credit_card_rewards: rewards});
    });
    runtime.hsbcPortfolioTextInput.value = 'Existing Portfolio';
    runtime.hsbcOrderStatusTextInput.value = 'Existing Order Status';
    await settle();
    await runtime.importHsbcCreditCard();
    runtime.syncHsbcCreditCardInput();
    await runtime.importHsbcCreditCard();
    await settle();
    assert.deepEqual(requests.map(({url}) => url), ['/api/credit-cards/hsbc/preview', '/api/credit-cards/hsbc/import']);
    assert.deepEqual(JSON.parse(requests[1].options.body), {text: cardPage, source_sha256: 'a'.repeat(64)});
    assert.equal(runtime.hsbcCashAccountTextInput.value, cardPage);
    assert.equal(runtime.hsbcPortfolioTextInput.value, 'Existing Portfolio');
    assert.equal(runtime.hsbcOrderStatusTextInput.value, 'Existing Order Status');
    assert.equal(runtime.state.investmentImportInFlight, false);
    assert.equal(runtime.isHsbcCreditCardReady(), false);
    assert.equal(elements.get('hsbc_credit_card_results').hidden, false);
    assert.equal(elements.get('hsbc_credit_card_rows').children[0].children[2].textContent, 'Persisted purchase');
    assert.match(elements.get('hsbc_credit_card_status').textContent, /read back/);
    assert.deepEqual(window.WORTHWARD_INVESTMENT_DATA, {transactions: [{id: 'investment-kept'}], credit_card_rewards: rewards});
    assert.equal(runtime.rewardViewRefreshes, 1);
    assert.equal(runtime.metricRefreshes, 0);
});

test('a successful import falls back to the Metrics refresh when combined reward views are unavailable', async (t) => {
    const rewards = {status: 'complete', transactions: []};
    const {runtime} = setup(t, async (url) => response(url.endsWith('/import')
        ? {...fixture(), merged_transactions: [], credit_card_rewards: rewards}
        : fixture()));
    delete runtime.refreshInvestmentRewardViews;
    await settle();
    await runtime.importHsbcCreditCard();
    assert.equal(runtime.rewardViewRefreshes, 0);
    assert.equal(runtime.metricRefreshes, 1);
    assert.deepEqual(window.WORTHWARD_INVESTMENT_DATA.credit_card_rewards, rewards);
});

test('changing shared input during session refresh prevents a captured commit', async (t) => {
    const urls = [];
    const {runtime} = setup(t, async (url) => { urls.push(url); return response(fixture()); });
    await settle();
    const session = deferred();
    runtime.ensureInvestmentImportSession = () => session.promise;
    const commit = runtime.importHsbcCreditCard();
    changeInput(runtime, joinChunks(cardPage, cashPage));
    session.resolve(true);
    await commit;
    assert.deepEqual(urls, ['/api/credit-cards/hsbc/preview']);
    assert.equal(runtime.state.investmentImportInFlight, false);
});

test('new card text entered during a commit previews afterward without another write', async (t) => {
    const commitResponse = deferred();
    const urls = [];
    const {runtime, elements} = setup(t, async (url) => {
        urls.push(url);
        return url.endsWith('/import') ? commitResponse.promise : response(fixture());
    });
    await settle();
    const commit = runtime.importHsbcCreditCard();
    await settle();
    changeInput(runtime, cardPage.replace('4,850.50', '4,000.00'));
    commitResponse.resolve(response({...fixture(), merged_transactions: [], credit_card_rewards: {status: 'complete', transactions: []}}));
    await commit;
    await settle();
    assert.deepEqual(urls, ['/api/credit-cards/hsbc/preview', '/api/credit-cards/hsbc/import', '/api/credit-cards/hsbc/preview']);
    assert.equal(runtime.isHsbcCreditCardReady(), true);
    assert.match(elements.get('hsbc_credit_card_status').textContent, /Preview ready/);
    assert.equal(runtime.feedback, undefined);
    assert.equal(runtime.formClosed, undefined);
    assert.equal(elements.get('hsbc_credit_card_rows').children.length, 1);
    assert.deepEqual(window.WORTHWARD_INVESTMENT_DATA, {transactions: [{id: 'investment-kept'}]});
    assert.equal(runtime.rewardViewRefreshes, 0);
    assert.equal(runtime.metricRefreshes, 0);
});

test('an uncertain failed commit needs an explicit re-paste and fresh preview before retry', async (t) => {
    const urls = [];
    const {runtime, elements} = setup(t, async (url) => {
        urls.push(url);
        if (url.endsWith('/import')) throw new Error('Connection interrupted');
        return response(fixture());
    });
    await settle();
    await runtime.importHsbcCreditCard();
    runtime.syncHsbcCreditCardInput();
    await runtime.importHsbcCreditCard();
    await settle();
    assert.equal(urls.length, 2);
    assert.deepEqual(window.WORTHWARD_INVESTMENT_DATA, {transactions: [{id: 'investment-kept'}]});
    assert.equal(runtime.metricRefreshes, 0);
    assert.equal(runtime.rewardViewRefreshes, 0);
    assert.equal(runtime.isHsbcCreditCardReady(), false);
    assert.match(elements.get('hsbc_credit_card_status').textContent, /Paste the page again to preview/);
    runtime.syncHsbcCreditCardInput({retry: true});
    await settle();
    assert.equal(runtime.isHsbcCreditCardReady(), true);
    assert.deepEqual(urls, ['/api/credit-cards/hsbc/preview', '/api/credit-cards/hsbc/import', '/api/credit-cards/hsbc/preview']);
});

test('classification distinguishes complete cards, card clues, and ordinary navigation', () => {
    assert.equal(classifyHsbcCreditCardPaste(cardPage), 'credit_card');
    assert.equal(classifyHsbcCreditCardPaste(cashPage), 'none');
    assert.equal(classifyHsbcCreditCardPaste(`${cashPage}\nHSBC Red Credit Card offers`), 'none');
    assert.equal(classifyHsbcCreditCardPaste(cardPage.replace('Payment due date:', 'See payment details:')), 'incomplete');
    assert.equal(classifyHsbcCreditCardPaste('HSBC Red Credit Card'), 'incomplete');
    assert.equal(classifyHsbcCreditCardPaste('RewardCash balance:\n0\nCurrent amount due:\n0 HKD'), 'incomplete');
    assert.equal(classifyHsbcCreditCardPaste('Card, loan & mortgage\nCredit cards'), 'none');
});

test('multiple cash clips remain in the existing cash workflow', (t) => {
    const {runtime} = setup(t, undefined, cashPage);
    const otherCash = cashPage.replace('HKD Savings', 'USD Savings');
    appendInput(runtime, otherCash);
    assert.equal(runtime.getHsbcCreditCardInputKind(), 'none');
    assert.equal(runtime.isHsbcCreditCardInput(), false);
    assert.equal(runtime.hsbcCashAccountTextInput.value, joinChunks(cashPage, otherCash));
});

test('a repeated card clip is deduplicated without another preview or import', async (t) => {
    const urls = [];
    const {runtime} = setup(t, async (url) => { urls.push(url); return response(fixture()); });
    await settle();
    const merged = appendInput(runtime, cardPage);
    runtime.syncHsbcCreditCardInput({retry: true});
    await settle();
    assert.equal(merged.duplicate, true);
    assert.equal(merged.addedChunkCount, 0);
    assert.equal(runtime.hsbcCashAccountTextInput.value, cardPage);
    assert.equal(runtime.getHsbcCreditCardInputKind(), 'credit_card');
    assert.equal(runtime.isHsbcCreditCardReady(), true);
    assert.deepEqual(urls, ['/api/credit-cards/hsbc/preview']);
});

for (const [label, first, next] of [
    ['cash then card', cashPage, cardPage],
    ['card then cash', cardPage, cashPage],
    ['two distinct cards', cardPage, cardPage
        .replace(testCardNumber, '4000-0000-0000-0002')
        .replaceAll(`Card ending in ${testCardLast4}`, 'Card ending in 0002')],
    ['unknown clip after card', cardPage, 'Unrecognized account capture'],
    ['unknown clip before card', 'Unrecognized account capture', cardPage],
]) {
    test(`${label} preserves every clip and blocks both preview and import`, async (t) => {
        const urls = [];
        const mixedText = joinChunks(first, next);
        const {runtime} = setup(t, async (url) => { urls.push(url); return response(fixture()); }, mixedText);
        assert.equal(runtime.hsbcCashAccountTextInput.value, joinChunks(first, next));
        assert.equal(runtime.getHsbcCreditCardInputKind(), 'mixed');
        assert.equal(runtime.isHsbcCreditCardInput(), true);
        assert.equal(runtime.isHsbcCreditCardReady(), false);
        await runtime.importHsbcCreditCard();
        await settle();
        assert.deepEqual(urls, []);
    });
}

test('incomplete card input is preserved without falling back to cash or allowing preview', async (t) => {
    const urls = [];
    const incomplete = cardPage.replace('Payment due date:', 'See payment details:');
    const {runtime} = setup(t, async (url) => { urls.push(url); return response(fixture()); }, incomplete);
    assert.equal(runtime.hsbcCashAccountTextInput.value, incomplete);
    assert.equal(runtime.getHsbcCreditCardInputKind(), 'incomplete');
    assert.equal(runtime.isHsbcCreditCardInput(), true);
    await runtime.importHsbcCreditCard();
    await settle();
    assert.equal(runtime.isHsbcCreditCardReady(), false);
    assert.deepEqual(urls, []);
});

test('shared card detection is inactive outside HSBC Copy/paste', (t) => {
    const {runtime} = setup(t, undefined, '');
    runtime.hsbcCashAccountTextInput.value = cardPage;
    runtime.broker = 'ibkr';
    assert.equal(runtime.isHsbcCreditCardInput(), false);
    runtime.broker = 'hsbc';
    runtime.mode = 'statement_pdf';
    assert.equal(runtime.isHsbcCreditCardInput(), false);
    runtime.mode = 'paste';
    assert.equal(runtime.isHsbcCreditCardInput(), true);
});
