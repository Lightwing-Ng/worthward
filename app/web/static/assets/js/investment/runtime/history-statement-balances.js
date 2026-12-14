/**
 * HSBC statement-day balances for foreign cash accounts.
 *
 * Code version: v1.0.0
 * - Added: Reconstruct a closing balance without assigning PDF row numbers
 *   to cash activity originally captured from pasted pages.
 */

function asCents(value, normalizeDecimal) {
    if (typeof value !== 'string') return null;
    const normalized = normalizeDecimal(value);
    const parts = normalized.match(/^(-?\d+)(?:\.(\d{1,2}))?$/);
    if (!parts) return null;
    const cents = Number(parts[1] + (parts[2] || '').padEnd(2, '0'));
    return Number.isSafeInteger(cents) ? cents : null;
}

// Each posting links the balance before the posting to its closing balance.
// Intermediate balances cancel. A cycle has no unique endpoint unless the
// previous verified close establishes the opening balance.
function resolveClosingCents(postings, previousClose) {
    const links = new Map();
    const counts = new Map();
    const movements = new Set();
    function connect(from, to, change) {
        if (!links.has(from)) links.set(from, new Set());
        links.get(from).add(to);
        counts.set(from, (counts.get(from) || 0) + change);
    }
    for (const {amount, balance} of postings) {
        const opening = balance - amount;
        const movement = JSON.stringify([opening, balance]);
        if (!Number.isSafeInteger(opening) || !amount || movements.has(movement)) return null;
        movements.add(movement);
        connect(opening, balance, -1);
        connect(balance, opening, 1);
    }
    if (!links.size) return null;
    const reached = new Set([postings[0].balance]);
    for (const balance of reached) {
        for (const neighbor of links.get(balance)) reached.add(neighbor);
    }
    if (reached.size !== links.size) return null;
    const endpoints = [...counts].filter(([, count]) => count !== 0);
    if (!endpoints.length) return reached.has(previousClose) ? previousClose : null;
    if (endpoints.length !== 2) return null;
    const opening = endpoints.find(([, count]) => count === -1)?.[0];
    if (opening === undefined || (previousClose != null && previousClose !== opening)) return null;
    return endpoints.find(([, count]) => count === 1)?.[0] ?? null;
}

function isCoveredByStatement(txn, statement, account, period, normalizeDate) {
    if (
        statement?.source_kind !== 'hsbc_composite_statement_pdf'
        || statement.broker !== 'hsbc'
        || statement.account !== account
        || !period
        || statement.statement_period !== period
    ) return false;
    const end = normalizeDate(statement.statement_period_end);
    if (!end || txn.source.statement_date !== end || period !== end.slice(0, 7) || txn.date > end) {
        return false;
    }
    if (statement.statement_period_start) {
        const start = normalizeDate(statement.statement_period_start);
        return Boolean(start) && txn.date >= start;
    }
    // Legacy monthly statements omit the start and span a month boundary.
    const monthIndex = (date) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
    return monthIndex(end) - monthIndex(txn.date) <= 1;
}

function findClosingOwner(rows, postings, closing) {
    const lastStatementRow = postings.at(-1).txn;
    let owner = lastStatementRow;
    const matched = new Set();
    // A pasted page can repeat statement-only activity in another order.
    // Match each PDF entry at most once. Leave later credits as deltas.
    for (let index = rows.findIndex(({txn}) => txn === lastStatementRow) + 1; index < rows.length; index++) {
        const row = rows[index];
        const matches = postings.filter((entry) => entry.direct && entry.amount === row.amount
            && (entry.balance === row.pastedBalance || closing === row.pastedBalance));
        if (matches.length !== 1 || matched.has(matches[0]) || row.sourceSequenceSha256) break;
        matched.add(matches[0]);
        owner = row.txn;
    }
    return owner;
}

export function buildHsbcStatementCashClosings(transactions, artifacts, hasConflict, evidence) {
    const closings = new Map();
    if (!Array.isArray(artifacts) || !artifacts.length) return closings;
    const statements = new Map();
    for (const artifact of artifacts) {
        const digest = artifact?.sha256;
        if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) continue;
        statements.set(digest, statements.has(digest) ? null : artifact);
    }
    const days = new Map();
    for (const txn of transactions) {
        if (!evidence.isHsbcCashEvidenceTransaction(txn)) continue;
        const {descriptor, hasValidCashFields, isConsistent} = evidence.getHsbcCashEvidenceState(txn);
        const {account, cashScopeKey, currency, sourceFileKind, sourceSequenceSha256} = descriptor;
        // USD Savings has a separate, order-sensitive SEC settlement contract.
        if (!cashScopeKey || currency === 'USD') continue;
        const key = JSON.stringify([cashScopeKey, txn.date]);
        if (!days.has(key)) {
            days.set(key, {scopeKey: cashScopeKey, currency, postings: [], rows: []});
        }
        const day = days.get(key);
        const source = txn.source;
        const direct = sourceFileKind === 'hsbc_statement_cash';
        const legacyDigest = !sourceSequenceSha256 && source.statement_pdf_source_sha256;
        const digest = direct ? sourceSequenceSha256 : source.statement_pdf_corroboration_sha256 || legacyDigest;
        const amount = asCents(txn.net_amount_raw, evidence.normalizeHsbcDecimalText);
        const pastedBalance = asCents(source.balance_after_raw, evidence.normalizeHsbcDecimalText);
        const row = {txn, amount, pastedBalance, direct, sourceSequenceSha256, sequence: descriptor.ledgerSequence};
        day.rows.push(row);
        if (!hasValidCashFields || hasConflict(txn) || (sourceSequenceSha256 && !isConsistent)
            || amount === null || pastedBalance === null) {
            day.invalid = true;
            continue;
        }
        if (!direct && !digest) {
            // A real posting from another source between statement postings
            // leaves a gap. Keep the original direct boundaries for that day.
            if (sourceSequenceSha256 && day.postings.length) day.invalid = true;
            continue;
        }
        const artifact = statements.get(digest);
        const period = direct ? source.statement_period : source.statement_pdf_statement_period;
        const balance = direct ? pastedBalance
            : asCents(source.statement_pdf_balance_after_raw, evidence.normalizeHsbcDecimalText);
        if (!isCoveredByStatement(txn, artifact, account, period, evidence.normalizeHsbcEvidenceDate)
            || (day.digest && day.digest !== digest)
            || (legacyDigest && legacyDigest !== digest)
            || (direct && (!isConsistent || source.source_format !== 'statement_pdf'))
            || balance === null) {
            day.invalid = true;
            continue;
        }
        day.digest = digest;
        day.postings.push({...row, balance});
    }

    const previousByScope = new Map();
    for (const {scopeKey, currency, rows, postings, invalid} of days.values()) {
        const closing = invalid ? null : resolveClosingCents(postings, previousByScope.get(scopeKey));
        previousByScope.delete(scopeKey);
        if (closing === null || !rows.some((row) => row.pastedBalance === closing)) continue;
        const owner = findClosingOwner(rows, postings, closing);
        if (owner === rows.at(-1).txn) previousByScope.set(scopeKey, closing);
        if (rows.every((row) => row.direct)) {
            // A transfer binding can move the final bank posting earlier in
            // presentation order. The PDF's own last row must agree with the
            // reconstructed close before it can override that ordering.
            const last = postings.reduce((a, b) => a.sequence > b.sequence ? a : b);
            if (last.txn === owner || last.balance !== closing) continue;
        }
        closings.set(owner, {scopeKey, currency, balance: closing / 100});
    }
    return closings;
}
