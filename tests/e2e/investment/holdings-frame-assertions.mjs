// Code version: v10.0.4
// Keep this oracle independent of Playwright so synthetic frame sequences can exercise it.
export function assertHoldingsFramesV9(samples, ticker) {
    const groups = [];
    for (const sample of samples) {
        if (sample.phase) groups.push({input: sample, frames: [], checks: [], pending: []});
        if (sample.event === 'viewport pending') groups.at(-1).pending.push(sample);
        if (sample.event === 'frame') {
            if (groups.at(-1).pending.length) throw new Error('Holdings frame before matching resize');
            groups.at(-1).frames.push(sample);
        }
        if (sample.event === 'check') groups.at(-1).checks.push(sample);
    }
    const require = (ok, field, sample) => {
        if (!ok) throw new Error('Holdings ' + field + ': ' + JSON.stringify(sample));
    };
    const checkInline = (f, mounting = false) => {
        const [left, right] = f.inline;
        require(left >= 0 && right <= f.width && right > left, 'inline viewport', f);
        if (!mounting || (f.price && f.chips)) {
            require(f.distinctPlots && f.price && f.chips, 'two distinct plots', f);
        }
        // Wide Holdings rows may scroll horizontally. The sticky disclosure and
        // each of its plots must still fit their own client area on every frame.
        const inside = (name, parent = {left, right}) => {
            const b = f[name];
            require(b?.width > 0 && b.right > b.left
                && Math.min(b.left - Math.max(left, parent.left, b.clipLeft),
                    Math.min(right, parent.right, b.clipRight) - b.right) > -1, name + ' horizontal bounds', f);
        };
        inside('content');
        if (!mounting || f.actions) inside('actions', f.content);
        if (!mounting || f.overview || f.price || f.chips) inside('overview', f.content);
        for (const key of ['price', 'chips']) {
            if (mounting && !f[key]) continue;
            inside(key + 'Host', f.overview);
            inside(key, f[key + 'Host']);
        }
        if (f.price && f.chips) require(f.chips.left - f.price.right > -1, 'overlapping plots', f);
    };
    require(groups.some(g => g.checks.length), 'missing checkpoints', ticker);
    let previous;
    let opening = false;
    let held = false;
    let quiet;
    let awaitingResize = [];
    for (const {input, frames, checks, pending} of groups) {
        const phase = input.phase;
        for (const sample of awaitingResize) {
            require(phase === 'resize' && input.trusted === true
                && (sample.width !== sample.requested.width || sample.height !== sample.requested.height)
                && frames[0]?.width === sample.width && frames[0]?.height === sample.height,
            'expected a matching resize frame', {sample, input});
        }
        awaitingResize = pending;
        if (phase === 'open') {
            require(!checks.length, 'checkpoint before disclosure finish', checks);
            // The chips canvas can precede the asynchronous price canvas.
            // A running disclosure needs a sample, unlike a synchronous toggle.
            if (input.animated) require(frames.some(f => f.content), 'missing opening samples', input);
            for (const f of frames) {
                if (f.content || f.actions || f.overview || f.price || f.chips) checkInline(f, true);
            }
            opening = true;
            previous = undefined;
            continue;
        }
        if (phase === 'disclosure finish') opening = false;
        if (phase === 'press') held = true;
        if (['release', 'cancel'].includes(phase)) held = false;
        // A continuous pointer path can deliver several moves in one render cycle.
        // Explicitly checked moves and every other required phase need their own samples.
        if (!checks.length && !frames.length && phase === 'drag' && input.coalescible) continue;
        require(frames.length >= (checks.length ? 2 : 1), 'missing frames for ' + phase, input);
        const last = frames.at(-1);
        require(last.aria && Number(last.aria[1]) === Math.round(last.actual), phase + ' final ARIA', last);
        for (const check of checks) {
            require((check.for === phase || check.for === 'current') && check.count >= 2, 'checkpoint ' + check.label, {input, check});
            for (const key of ['width', 'height', 'y', 'outer', 'x']) {
                if (check[key] !== undefined) require(last[key] === check[key], key, {last, check});
            }
            if (check.actual !== undefined) {
                require(Math.abs(last.actual - check.actual) < 0.5
                    && Number(last.aria[1]) === Math.round(check.actual), 'target height', {last, check});
            }
            if (check.quiet) {
                require(phase === 'disclosure finish' && check.t - input.t >= 1_110
                    && frames.length >= 4 && last.t - frames[0].t >= 1_000, 'quiet interval', check);
                quiet = last;
            }
        }
        if (phase === 'press' && quiet) {
            require(input.t - quiet.t >= 0, 'premature press', input);
            quiet = undefined;
        }
        // A wheel can be delivered before its compositor scroll. A resize or font
        // swap may update metrics in different callbacks. Only one old-to-new
        // transition per value is allowed. A reversion or third value fails.
        const changing = ['wheel', 'resize', 'font release'].includes(phase);
        const advanced = new Set();
        const stable = (key, value, target, old, tolerance = 0) => {
            if (Math.abs(value - target) <= tolerance) advanced.add(key);
            else require(changing && !advanced.has(key) && Math.abs(value - old) <= tolerance,
                phase + ' ' + key, {value, target, old, t: input.t});
        };
        for (const f of frames) {
            const [min, now, max] = f.aria.map(Number);
            require(f.held === held && f.aria.every(v => v !== null && v !== '' && Number.isInteger(Number(v)))
                && min > 0 && min <= now && now <= max && f.actual > 0, 'ARIA range or capture', f);
            require(f.width === last.width && f.height === last.height, 'viewport', f);
            for (const key of ['actual', 'outer', 'y', 'x']) stable(key, f[key], last[key], previous?.[key]);
            for (let i = 0; i < 3; i++) stable('aria' + i, +f.aria[i], +last.aria[i], Number(previous?.aria[i]));
            // CSS and ARIA may cross their resize boundaries in either order.
            // The per-value transition checks above constrain both to old or new.
            require(now === Math.round(f.actual) || (phase === 'resize' && previous), 'ARIA height', f);
            require(f.y >= 0 && f.y <= f.max + 1 && f.outer >= 0 && f.outer <= f.outerMax + 1,
                'scroll bounds', f);
            require(f.owner === ticker && f.rowOwner === ticker && f.count === 1, 'selected row', f);
            checkInline(f);
            const boxes = ['row', 'actions', 'price', 'chips'];
            for (const key of boxes) {
                const box = f[key];
                require(box?.width > 0 && box.bottom > box.top, key + ' bounds', f);
                // Compare all four clearances independently. A minimum alone can hide
                // a clipped action or a jump in the other plot. Manual scroll positions
                // can legitimately leave the row or a plot outside the visible area.
                for (const [edge, side, sign] of [[0, 'top', 1], [1, 'bottom', -1]]) {
                    const gap = s => sign * (s[key][side] - s.screen[edge]);
                    stable(key + side, gap(f), gap(last), previous && gap(previous), 1);
                }
            }
            require(Math.min(f.actions.top - f.row.bottom, f.price.top - f.actions.bottom,
                f.chips.top - f.actions.bottom) >= -1, 'row and plot order', f);
            if (checks.some(check => check.plots) && (!changing || (f.y === last.y && f.outer === last.outer))) {
                for (const b of [f.price, f.chips]) require(Math.min(b.top - f.screen[0],
                    f.screen[1] - b.bottom) >= -1, 'visible chart', f);
            }
            if (checks.some(check => check.quiet)) {
                require(Math.min(f.row.top - f.screen[0], f.screen[1] - f.row.bottom,
                    f.actions.top - f.screen[0], f.screen[1] - f.actions.bottom) >= -1,
                'visible disclosure', f);
            }
        }
        if (previous && (['press', 'release', 'font ready'].includes(phase) || (phase === 'font release' && held))) {
            for (const key of ['actual', 'x', 'y', 'outer']) {
                require(previous[key] === last[key], phase + ' changed ' + key, {previous, last});
            }
        }
        previous = last;
    }
    require(!awaitingResize.length, 'missing resize after viewport change', awaitingResize);
    require(!held && !opening && !quiet, 'unfinished input', {held, opening, quiet: !!quiet});
}

// Event-only runs establish routing and receipt order. The matching
// observed runs below independently verify the signed displacement.
export function assertHoldingInputsV10(events, deltas) {
    let index = 0;
    const next = (type, target, phase = 'held') => {
        const e = events[index++];
        if (!e?.trusted || e.type !== type || e.phase !== phase || e.target !== target) {
            throw new Error('Expected ' + type + ' on ' + target + ' during ' + phase + ': ' + JSON.stringify(events));
        }
        return e;
    };
    const down = next('pointerdown', 'divider', 'start');
    for (const dy of deltas) {
        const e = next('wheel', 'table');
        if (e.dx !== 0 || e.dy !== dy) throw new Error('Unexpected wheel vector ' + JSON.stringify(e));
        if (events[index]?.type !== 'scroll' || events[index]?.phase === 'after') {
            throw new Error('Inconclusive held scroll delivery ' + JSON.stringify(events));
        }
        next('scroll', 'table');
    }
    const up = next('pointerup', 'divider');
    if (!Number.isInteger(down.id) || up.id !== down.id || index !== events.length) {
        throw new Error('Unexpected pointer sequence ' + JSON.stringify(events));
    }
    return {receipts: deltas.length, signedTravel: 'unobserved'};
}

export function assertObservedHoldingTravelV10(start, deltas, positions) {
    let target = start;
    if (positions.length !== deltas.length || deltas.some((dy, index) => {
        target += dy;
        return positions[index] !== target;
    })) throw new Error('Unexpected observed wheel path ' + JSON.stringify({start, deltas, positions}));
}

export function assertHoldingIntentV10(deltas, start, clamped, limit, recovered, available) {
    if (clamped !== 0 || limit !== 0 || !(available >= start) || recovered !== (deltas.length ? 0 : start)) {
        throw new Error('Unexpected scroll ownership ' + JSON.stringify({deltas, start, clamped, limit, recovered, available}));
    }
}
