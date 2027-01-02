# Testing guide

Documentation version: `v1.110.2`

## Isolated UI regression gate

Run `./scripts/check.sh --full` for the complete gate. The Linux job on Python 3.14
collects Playwright IDs with the locked launcher and requires exactly one pass
per collected test and project in the full run. Missing cases, skips, retries
and expected failures fail the gate. Keep focused filters out of this run.

The launcher owns a temporary home as well as the port lock. Both pytest
and Playwright reuse installed browser binaries. When the selected Python
already loads packages from its user site, child processes keep that package
base through `PYTHONUSERBASE` even after `HOME` changes. Both runners discard
inherited account, broker, data-root and trading settings before application
imports. The fixture server supplies its own test PIN. Trading dialogs stub
account responses and block order submissions. Card imports dispatch synthetic
clipboard events without reading or writing the system clipboard.

## Warnings and environment-dependent checks

Pytest reports skip reasons and fails on application deprecations, resource
warnings, and unraisable exceptions. A SQLite connection context manages its
transaction but leaves the connection open. Use `contextlib.closing` around the
connection and nest the transaction inside it when a fixture writes to SQLite.

The [animated number preview](../tests/e2e/shared/animated-number.spec.mjs)
verifies automatic updates and stopping in the browser suite. Only the
interactive pause requires the preview flag.

## Required platform checks

On pushes and pull requests, the macOS job runs the three `macos_ci`
cases on Apple Silicon with Python 3.14. The two case-variant output guards
must reject a path on a case-insensitive volume before any provider access.
The LSTM walk-forward test requires actual Apple MPS training with PyTorch CPU
fallback disabled. Run the checks locally on a compatible Mac with the
application dependencies installed.

```bash
report_dir="$(mktemp -d)"
python -m pytest -v -m 'macos_ci and not ml and not private_broker' --junitxml="$report_dir/paths.xml"
python scripts/verify_platform_tests.py filesystem "$report_dir/paths.xml"
PYTORCH_ENABLE_MPS_FALLBACK=0 python -m pytest -v -m 'macos_ci and ml and not private_broker' --junitxml="$report_dir/mps.xml"
python scripts/verify_platform_tests.py mps "$report_dir/mps.xml"
```

The CPU and Metal checks use the same PyTorch pin from `requirements.txt`.
On Apple Silicon, [PyTorch 2.16.0 cannot run single-sample CPU LSTM inference
without gradients](https://github.com/pytorch/pytorch/issues/210121). TFT passes
two views of the same sequence through the encoder and decoder in this case
and keeps the first result. The macOS job compares single-origin predictions
with batched predictions before running the Metal training check.

The Linux job requires the macOS job to pass before setting
`WORTHWARD_MACOS_CI_PASSED=1` to exclude these three cases from the
Linux run. Local full runs still include them and report unsupported hardware
or filesystems as skips.

The full Node.js suite compares the Worthward runtime byte for byte with
the [agenticContext reference](https://github.com/Lightwing-Ng/agenticContext/blob/a73c5b03318f0211143eb2044b792a49ed06aedc/app/web/static/agent-optimization.js).
CI downloads only that file to the runner's temporary directory and never
executes it. Update the pinned revision in the workflow and this link together
when adopting a new shared runtime. Locally, use a sibling checkout or set
`WORTHWARD_AGENTIC_CONTEXT_RUNTIME` to the reference file. An explicitly
configured missing file fails the test. Without either source the local check
skips. Set `WORTHWARD_JS_REPORT` to a JUnit output path to reproduce the CI
verification with `python scripts/verify_platform_tests.py javascript "$WORTHWARD_JS_REPORT"`
after running `./scripts/test_js.sh`.

The report checks require each named case to pass exactly once. A skipped,
missing, duplicate, errored or failing case blocks the workflow.

## Synthetic broker imports in CI

The six synthetic import scenarios run without original broker documents.
Every quality plan excludes tests marked `private_broker`.

The Linux job checks six named outcomes in the full pytest JUnit report with
`scripts/verify_broker_replays.py`. Missing, duplicate, skipped or failed cases
block the job. Run the same cases locally with Poppler's `pdftotext` installed.

```bash
./scripts/test.sh tests/python/services/test_synthetic_{futu,longbridge_hk,longbridge_sg}_import.py
```

| Synthetic source | Checks | Expected behavior |
| --- | ---: | --- |
| Futu HK monthly PDFs | 1 | Extract both months, combine trades, fees, a transfer and a dividend, and retain source identity. |
| Longbridge HK TXT and XLSX | 3 | Scope calibrations to one broker and account, preserve cash rounding, and keep booking dates for 3,006 contracts even with sparse order history. |
| Longbridge SG TXT and XLSX | 2 | Reconcile 56 cash entries with filled orders, reject the expired order, close both positions, and preserve both legs of each currency conversion across UTC midnight. |

The files and SQLite evidence live in pytest temporary directories. The tests
exercise the real file parsers and make no broker requests. They check importer
behavior only. Original document provenance still requires local verification.

## Local broker file replays

The six private checks read only the original files in explicitly selected
directories. Set these variables for a local test process only. Keep the
directories, shell configuration, and any failure output outside the repository
and CI.

| Directory variable | Required files for one account | Checks |
| --- | --- | --- |
| `WORTHWARD_TEST_FUTU_HK_DIR` | February and March 2023 statements named `<account>-2-202302-*.pdf` and `<account>-2-202303-*.pdf` | 1 |
| `WORTHWARD_TEST_LONGBRIDGE_HK_DIR` | `<account> Fund Details.txt` and `<account> Historyorders.xlsx` for HK | 3 |
| `WORTHWARD_TEST_LONGBRIDGE_SG_DIR` | The corresponding SG export pair | 2 |

Use a fresh serial pytest process for private replays. The runner removes
the three directory variables before application imports. Only the local
file resolver receives a selected path. Futu HK and Longbridge SG use it
during marked unittest calls, including instance setup and cleanup.
Longbridge HK owns a fully marked class and releases its cached values
during class cleanup. Module hooks and mixed-class hooks have no access.
Resolve files on the main thread before dispatching work. The resolver
rejects calls from background threads and multiprocessing children.

The harness checks the six test identities and marker ownership before
filtering. Update the inventory together with any deliberate rename. A
configured distributed launch is rejected. Workers must exclude private
items even if they did not inherit a selector. Keep all three variables
unset for distributed runs and select `-m 'not private_broker'`.

Use absolute directory paths. An unset variable skips only its own group.
An invalid directory, missing file, symbolic link to a file, ambiguous
selection, or mismatched account fails the configured replay. The Futu checks require `pdftotext`.
With the variables set, run the six checks locally with private failure
details hidden.

```bash
./scripts/test.sh -m private_broker --tb=no --show-capture=no -W error
```

The tests compare imported trades and cash flows with the regression
expectations. Longbridge calibration amounts remain synthetic and scoped to
the selected account in memory. These checks do not verify personal profit
or loss. The SG checks identify the filled and expired orders from the raw
workbook and distinguish the local booking date from the UTC timestamp.

## Historical test copies

Automatic pytest discovery recognizes an untracked numbered copy only when
its unnumbered sibling is tracked, its code version is strictly older, and
its raw bytes match a Git revision of that same module. A new or edited
test, a missing sibling, a tracked copy, or incomplete Git evidence keeps the
file eligible for collection. The hook never moves or edits files. An explicit
pytest file argument can still run an archived revision for diagnosis.

## SQLite persistence verification

Fixtures obtained from canonical market-store path helpers must use
`write_market_frame_atomic`, including tagged offline CLI tests. Writing
Parquet bytes to a `.sqlite3` path is invalid even when a listing-only test
does not open that file. Preserve explicit legacy paths for tests that actually
exercise the legacy adapter.

Current-cash FX browser fixtures pin browser wall time to their evidence date
without pausing timers. Keep an explicit expired-rate control so a static
historical fixture cannot become stale as the calendar advances, or accidentally
weaken the production freshness boundary.

SQLite tests use temporary stores and synthetic fixtures. Verify logical payload
equality separately from SQLite integrity, source-byte preservation, and runtime
adoption. Coverage includes typed schema/index metadata, duplicates, nulls,
corruption, failed transactions, concurrent commits, projected/tail reads,
cloud-placeholder readiness, migration collisions and idempotence, verified
archives, and canonical failure without legacy fallback.

```bash
./scripts/check.sh --group python-lint --group python \
  --python-test tests/python/infrastructure/test_investment_sqlite.py \
  --python-test tests/python/infrastructure/test_frame_sqlite.py \
  --python-test tests/python/infrastructure/test_frame_sqlite_materialization.py \
  --python-test tests/python/infrastructure/test_object_sqlite.py \
  --python-test tests/python/tooling/test_migrate_investment_sqlite.py \
  --python-test tests/python/tooling/test_migrate_local_sqlite.py \
  --python-test tests/python/tooling/test_archive_local_sqlite_sources.py
```

Run the affected market, settings, compute, import-commit, and cache-dependency
callers as well. `tests/js/tooling/test_ledger_browser_ablation.mjs` checks the
browser harness controls; harness unit tests are separate from an actual browser
accounting run. The ablation tools in [Investment SQLite ledger](INVESTMENT_SQLITE.md)
retain full payload/curve evidence in private SQLite checkpoints, with explicit
counts for actual renders and exact-input reuse. Never commit native broker
sources, private ledger snapshots, or account-level acceptance reports.

## Composable verification

Investment helper extractions and module-version changes include
`tests/python/architecture/test_repository_contracts.py` alongside the affected
JavaScript and browser tests. The architecture checks enforce the 100 KiB
first-party code limit and verify every imported-module, template, and browser
resource cache key against its source version.

Investment checks compare each exported module version with its source header.
The Stock details hover test sends 24 pointer events in one frame and requires
exactly one draw, zero full chart updates, and the final pointer position.
A second assertion moves the chart 12 pixels with its dimensions unchanged.
The guide must remain within one pixel of the pointer before and after the move.
Overview checks include a Hong Kong live value outside the previous scale,
immediate P&L for indexed dates, and deferred replay for dates whose quantities
can change after a later split.

Price comparison range changes replace canvases before the scheduled chart
initialization frame. Before inspecting chart internals, browser tests wait for
the exact expected canvas count and a mounted chart with populated datasets and
labels on every canvas. A changed URL or hidden loading overlay does not prove
chart readiness.

Stock-details live-endpoint checks capture the rendered line color in the same
snapshot that satisfies data and marker readiness. A subsequent read can land
between chart destruction and replacement. Backtest client-availability checks
intercept the subsequent form submission after the real strategy-change handler
applies the mocked presence response. This keeps server-rendered bootstrap state
from replacing that fixture; separate tests cover strategy navigation.

Mobile overlay geometry checks use the existing settled-open helper before
measuring. Read related parent, child and label rectangles in one browser
evaluation so an opening transform cannot mix coordinates from different frames.
Keep the original containment and label-gap requirements.

Visible-text containment checks exclude clipped screen-reader copies while
continuing to measure accessibility-hidden visual fragments. A DOM Range reports
text geometry even when a screen-reader copy is visually clipped.

Exact numeric screenshot comparisons render the plain formatter inside the same
host and paint context as the animated value. Relocating a reference into a fixed
overlay can change Linux font antialiasing despite identical glyphs and geometry.
Wait for the existing text-color transition to settle independently of the mocked
JavaScript clock, retain the zero-pixel threshold, and restore the original child
nodes after taking the reference screenshot.

P&L availability regressions verify realized and unrealized components
independently. Cover complete results, incomplete historical reconciliation
with verified current cost, verified realized P&L with unknown current cost,
flat positions, unpriced buys/sells and short covers, complete account-scoped
realized results across currencies, missing component-specific FX, and unresolved
security-transfer blocks. Verify initial rendering and live quote updates use the same rules;
cumulative values must remain unavailable when either component is incomplete.
Private broker captures may support a local read-only acceptance audit but
must never become versioned test fixtures or production test writes.

Stock-details splitter comparisons wait for the observed view surface to release
its temporary height and for the rendered Holdings report to reach its published
Home minimum. A visible panel alone does not prove the view transition or its
geometry has settled. Keep the canvas ratio, containment, and view-height growth
assertions intact; use observable readiness rather than a fixed sleep.

Select checks by the changed behavior and its affected callers. A small backend
fix requires its Python tests and relevant contracts; unrelated browser flows
and local model training are not mandatory. Do not infer scope from every dirty
file in this checkout, because unrelated work may intentionally coexist.

`./scripts/check.sh` accepts repeated `--group` options for `python-lint`,
`js-syntax`, `python`, `js`, and `e2e`. File or directory selectors
`--python-test`, `--js-test`, and `--e2e-test` narrow their respective test
groups. `--python-k` and `--e2e-grep` further select test cases. Use `--list`
to inspect the exact commands before execution. Without arguments, the runner
selects Python lint, JavaScript syntax, and ordinary Python/JavaScript unit
tests; it does not start a browser or tagged local-model integration.

```bash
# Backend-only fix.
./scripts/check.sh --group python-lint --group python \
  --python-test tests/python/services/test_market_data_freshness.py

# A selected frontend module and its browser behavior.
./scripts/check.sh --group js-syntax --group js --group e2e \
  --js-test tests/js/investment/test_investment_realtime.mjs \
  --e2e-test tests/e2e/investment/holdings-closed-session-quotes.spec.mjs

# Preview a selection without importing optional test dependencies or launching a server.
./scripts/check.sh --group python \
  --python-test tests/python/tooling --list

# Explicitly run real model integration tests.
./scripts/check.sh --group python --group e2e --ml only

# Run the task progress boundary regressions selected by the Quality gate.
./scripts/check.sh --group e2e --ml include --e2e-grep '@task-progress\b'

# Complete validation, including real models and global coverage floors.
./scripts/check.sh --full
```

Local forecasting-model integration, including Price Field fitting, neural
training, gradient updates, and model inference, uses the pytest `ml` marker
and Playwright `@ml` tag. Ordinary selections exclude these tests;
`--ml only` runs only those tests within the selected groups, while `--ml
include` includes them alongside ordinary tests. Mocked model/runtime guards,
parameter validation, input conversion, and pure presentation tests remain
ordinary checks, as do small deterministic classic-indicator and neighbor
calculations. A browser test that renders a forecasting model remains tagged even
when it intercepts the separate training-history API. New tests must classify
actual computation rather than relying on names or elapsed time.

The Quality gate also runs `@task-progress` directly through the isolated
Playwright runner, which includes any matching `@ml` tests. It requires the
LSTM, neural Price Field, and Holdings boundary cases to appear in the run
report and fails if any selected case is skipped.

`critical_flows/*.mjs` are imported by `critical-flows.spec.mjs` and are not
independent Playwright entrypoints. Selecting only `tests/e2e/investment`
does not include Investment tests in that aggregator. Select the aggregator
with an appropriate `--e2e-grep`, or name the exact standalone regression;
do not report a directory selection as complete domain coverage.

Only `--full` applies whole-suite Python and JavaScript coverage floors and
writes the global Python coverage reports. Focused and default runs neither
claim complete coverage nor replace those reports. Their output names the
selected scope and ML policy. A selected group with no matching tests fails;
collection-only output is inventory, not a pass result. `--full` cannot be
combined with selectors that would silently narrow complete validation.

Use `--full` for an explicitly requested complete audit, release acceptance,
or broad changes whose affected boundaries justify all layers. Shared frontend
changes require the relevant unit and browser contracts. Financial import,
replay, persistence, or live-order changes require the relevant evidence,
accounting, authorization, and isolation regressions even when no browser
assets changed. Changes to ML execution require its tagged integration tests.
Report which affected boundaries were covered and any that remain untested.
The repository report lock, isolated pytest stores, host E2E lock, and user-owned
port `8688` boundary remain in force for every selection.

The Linux job has a 90-minute budget for setup and the complete gate.
Slower runners can exceed one hour while tests continue making progress; this
job budget preserves all model execution, individual test timeouts, assertions,
and coverage thresholds.

## Schwab authoritative trade reconciliation

The provisional reconciliation suites cover exact-price reservation before
favorable limit fills, explicitly confirmed date-only manual trades, immutable
manual evidence archives, stable source aliases, repeated imports, and rejection
of ambiguous or revised native executions. Original-workbook replay tests
reparse actual template bytes and require the archived immutable source identity
and economic fields to agree before suppressing a consumed manual trade. A
favorable price requires explicit filled-limit evidence; a nearby price alone
never establishes identity.

The merged-position suite independently verifies the incoming native activity
against its paired positions snapshot before validating the merged ledger. It
covers same-account scope, booking-date and precise-time cutoffs, partial native
history, unsupported splits, newer snapshot boundaries, and atomic rejection of
an unexplained merged quantity. Commit-concurrency and persistence-audit fixtures
retain complete native activity through each authoritative snapshot boundary.
All fixtures are anonymous and use isolated temporary stores.

## HSBC debit-card cashback

Anonymous parser, normalization, identity, and replay tests exercise standard
and campaign rewards in USD, HKD, and CNH bank accounts, retained currency
aliases, signed reversals, and legacy classifications. Reimport must preserve
occurrence multiplicity and economic identity without changing other cash rows.

`node --test tests/js/investment/test_hsbc_debit_card_reward_metrics.mjs`
verifies dated FX, native-currency breakdowns, KOL and interest separation,
external-funding exclusion, and current/historical realized P&L counted once.
Missing FX must retain native evidence and make converted totals unavailable.
`./scripts/test_e2e.sh tests/e2e/investment/hsbc-debit-card-rewards.spec.mjs`
checks the rendered Rewards and ledger behavior with intercepted anonymous
fixtures at desktop and narrow widths. No test writes to production stores.

## HSBC card file reconciliation and Rewards

The file parser and ledger tests use anonymous statement and CSV factories
and temporary stores. They cover raw-source verification, full-account CSV
binding, signed balance and RewardCash reconciliation, separate posting dates,
occurrence-aware overlap, pending promotion, atomic bundle failure, and
bidirectional file/page idempotence. The CLI defaults to preview and creates
a backup before an explicitly requested commit.

Run the dedicated Python suites with `python3 -B -m pytest -q
 tests/python/services/test_hsbc_credit_card_files.py
 tests/python/services/test_credit_card_ledger.py
 tests/python/web/test_credit_card_routes.py
 tests/python/web/test_credit_card_reward_metrics.py`.

The Rewards contract as of 23 Oct 2026 includes posted card RewardCash
redemption offsets in Holdings Rewards and current realized and cumulative
P&L. Metrics keeps card RewardCash within Rewards and KOL rewards separate.
Tests must preserve investment transactions, cash, NAV, positions, and the
asset-value curve; the independent card ledger is not merged into investment
persistence. Statement earned and closing balances do not create more income.

`node --test tests/js/investment/test_credit_card_reward_metrics.mjs
 tests/js/investment/test_hsbc_credit_card_import.mjs` covers combined rewards
counted once, date-specific FX, All and HSBC inclusion, other broker exclusion,
duplicate identities, and unavailable evidence. Historical `asOfDate` checks
exclude later card activity. Import checks require one unified rewards refresh
after a successful current response, no refresh after failure or a stale
response, and the legacy Metrics-only refresh fallback. The import response
tests must also prove cached FX does not call a remote provider after commit;
missing cache evidence keeps saved entries and native rewards readable.

`./scripts/test_e2e.sh
 tests/e2e/investment/credit-card-reward-metrics.spec.mjs` covers desktop and
narrow Rewards breakdowns, matching Holdings and current P&L totals, missing
FX, unchanged cash and equity, and immediate import refresh without another
investment request. Overview checks cover historical cutoff and invalidation
of current and historical P&L caches while preserving equity points. All browser
writes use intercepted anonymous fixtures and the supported isolated port 8699.
These are verification requirements; they do not record a completed run on
the current PR worktree. Any earlier dated results apply to their named
snapshots and must not be treated as a complete gate result for this change.

## HSBC credit-card verification

The first HSBC Copy/paste account-page field recognizes a complete card page
and starts a read-only preview automatically. Mixed or incomplete captures retain their
source text and cannot reach either import writer. Portfolio and Order Status
drafts are retained and excluded from card imports.

The dedicated parser, ledger, HTTP, JavaScript, and browser suites use anonymous
page factories and isolated stores. They cover purchase, repayment, RewardCash,
and pending classification; occurrence-aware overlap deduplication; same-date
pending promotion; ambiguous later postings; atomic writes and persisted
readback; CSRF and source digests; read-only previews; and stale responses after
text, broker, or mode changes, including a newer paste queued during a request. Browser cases exercise the existing Stock details
entry and the Holdings dialog at desktop and narrow widths without committing to production stores.

On 14 Oct 2026, the scoped PR branch based on `origin/main` `f530214d` passed
`python3 -B -m pytest -q tests/python/services/test_hsbc_credit_card_cash_guard.py
tests/python/services/test_hsbc_credit_card.py
tests/python/services/test_credit_card_ledger.py
tests/python/web/test_credit_card_routes.py`: 98 passed in 1.74 seconds.
`python3 -B -m pytest -q tests/python/web/test_more_page.py
tests/python/architecture/test_repository_contracts.py` reported 73 passed
and 7 subtests passed in 20.45 seconds. `node --test
tests/js/investment/test_hsbc_credit_card_import.mjs` passed all 22 cases.
`./scripts/test_e2e.sh tests/e2e/investment/hsbc-credit-card-import.spec.mjs`
reported 17 passed in 26.9 seconds. All commands exited 0. These are scoped
integration results, not a complete gate result for the PR branch.

## Complete audit verification

On 13 Oct 2026, `./scripts/check.sh` exited 0 on the verified local snapshot
after the recovered Claude work and follow-up audit, before latest-main
integration. Python reported 2,823 passed, 6 skipped, and
406 subtests passed in 350.38 seconds, with 80.05% coverage against the unchanged
50% minimum. JavaScript reported 624 passed and no failures or skips. Chromium
reported 564 passed in 31.4 minutes using the supported isolated port 8699 and
one worker. At final readback, all 848 source, test, and configuration files
matched the hashes frozen before the run. Documentation-only acceptance updates
followed that snapshot's complete gate and received the repository-contract
checks.

The PR worktree was subsequently created from `origin/main` `f24d2429` and
integrated the verified snapshot with upstream additions. The counts above
apply to the pre-integration snapshot. No complete gate on the integrated PR
head is recorded here; subsequent integration checks must be reported
separately.

The preceding follow-up gate had 560 browser passes and four failures. Those
evidence/readiness failures are described below; all four cases passed three
focused repetitions each, then passed in that snapshot's complete gate. Private
broker fixture skips reflect unavailable local source documents and are not evidence
that those documents were validated. Production ledger and configuration hashes
remained unchanged; no user-owned service restart or live adoption is claimed.

## Recovered browser regressions

The HSBC settlement cases in `tests/e2e/critical_flows/` use complete producer
evidence: immutable SHA-256 aliases, consistent source-row and ledger order,
valid order references, and direct-cash boundaries that leave settlement
postings necessary to the asserted result. Keep their cash, equity, row-count,
and no-derived-transaction oracles when maintaining fixtures.

`tests/e2e/settings/style-token-alignment.spec.mjs` measures Dark pressed-action
contrast at desktop and narrow widths through system and explicit theme modes.
Its color parser supports both RGB and Chromium's normalized `color(srgb ...)`
serialization. `tests/e2e/shared/collapse-motion.spec.mjs` pauses the actual
opening animation at creation, then samples its full trajectory and preserves
the overshoot, geometry, keyboard, and reduced-motion assertions. The Prices
blur test bounds unrelated initial market-cap work and releases hydration only
after observing the request and pending state.

The follow-up complete gate exposed four browser-test evidence/readiness gaps.
Funding Metrics fixtures supply FX on the deposit date instead of borrowing a
future conversion. Stock-details hover instrumentation waits for pending layout
and hover frames to finish and for geometry to remain stable; its update-count
assertion stays exactly one. Overview hover checks wait for the selected range's
actual points or dates before reading its badge. Touch Backtest checks wait for
the existing `data-trade-chart-ready` contract before clicking. Original money,
geometry, and pinned-origin assertions remain unchanged. A diagnostic stack
confirmed that the stock-details test had counted `applyLayoutSync` beside
`commitHoverFrame`, rather than two updates from its coalesced pointer burst.

## Import audit regressions

`test_investment_merge_multiplicity.py` uses the maintained IBKR public-builder
fixtures to cover repeated/reversed imports, identical fills, closed-lot
timestamp attribution and genuine ambiguity, disjoint source periods,
multi-account grants, repeated FX conversions, and renumbered money-market
captures. `test_investment_transfer_identity_audit.py` covers reexported binding
and ignored-row decisions plus the documented funding-currency scope.
`test_investment_transfer_binding_recovery.py` exercises the real browser write
endpoint with a temporary ledger and verifies that an unresolved historical
owner cannot suppress a newly reviewed binding. On 13 Oct 2026 these tests and
the existing import, investment-page, and compatibility suites reported 316
passed, 1 skipped, and 108 subtests passed; this focused result is separate from
the final complete quality gate.

`test_investment_persistence_audit.py` covers the cache-fingerprint race,
retryable FX/price failures, empty-ledger round trips, migration concurrency,
and malformed JSON cells using isolated stores. `test_investment_snapshot_audit.py`
tests dated native-cash selection, authoritative zeros, position-source
ordering, multi-account preservation, and gaps in performance coverage.
`test_security_transfer_attribution_audit.py` protects one-to-one source use and
the durable inactive state of unresolved user decisions. None of these fixtures
may be written into production stores.

The broker follow-up suites cover partial and ambiguous Longbridge fills,
HSBC cash direction and per-currency capture boundaries, Futu fractional fills
and source multiplicity, Tiger settlement dates, IBKR file-level selection and
compound source identity, Schwab cash/reinvestment actions, and standardized
midnight exports. They use existing builders and fixture helpers with in-memory
inputs or temporary stores. Private-file skips are recorded separately from
tests actually executed; a passing public fixture cannot prove a missing private
source file's content.

`tests/python/services/test_schwab_execution_status.py` exercises the complete
paired CSV builder, rejecting non-executions without inventing shares or cash.
It preserves status-free exports, posted cash rows, actual partial-fill
quantities, and stated amount reconciliation, including zero or absent fills.

`tests/python/services/test_cmbwl_execution_evidence.py` exercises the public
email import registry with isolated in-memory messages. Requested quantity and
limit price alone cannot establish a trade, while explicit partial executions
survive cancellation. Complete and incomplete purchase histories preserve real
executions without synthesizing bonus shares; the compatibility callable emits
a history-gap warning and returns no inferred records. No production ledger or
browser email-upload route participates in these tests.

`tests/python/web/test_investment_commit_concurrency.py` drives the production
foundation composition with real temporary Parquet and evidence sidecars. Two
threads attempt imports between the first write and its readback; each must
verify its own committed snapshot, and the final ledger retains both imports.
Additional cases preserve corrupted-readback rejection, immutable source
validation, disk-failure behavior, prior ledger bytes, and lock release. The
fixture also checks the production ledger digest before and after.

`tests/js/investment/data_utils/cost-basis-and-live-fixture.mjs` checks that a
FIFO-reconstructed security transfer preserves residual lot cost through later
sales, including zero-cost grants and alternative buy/sell matchers. The
reported open basis and the basis consumed by liquidation must agree.

## Price Field startup promotion

The existing Bayesian, LSTM, and shared neural strategy tests pin the frozen
NVDA startup profiles, including factor groups, Market context switches, backend,
and ModernTCN's exported seed. Promotion verification compares all 580 parameters
across 11 immutable exports with startup values, catalog defaults, rendered form
values, and actual CLI `--describe` subprocess output.
`tests/js/backtest/test_backtest_strategy_default_migration.mjs` protects exact old
profile retirement, one-value customizations, partial and malformed records,
unrelated strategy memories, and equivalent numeric formatting. Existing
`backtest-strategy-params-memory.spec.mjs` retains explicit URL precedence and
strategy-scoped browser persistence. Isolated browser checks cannot establish
adoption by the user-owned production service. The
[default contract](PRICE_FIELD_DEFAULTS.md) owns provenance and research limits.

## Registry-wide Backtest CLI

`tests/python/tooling/test_strategy_tune_cli.py` invokes the CLI for every dynamically enabled
strategy with both search methods, retaining production signals and execution
engines while isolating market inputs and output files. It also launches real
subprocesses against temporary local Parquet stores and verifies that inputs
remain unchanged. Fixed-configuration smoke checks use explicit empty bounds;
the seeded multi-trial optimizer checks remain in `tests/python/services/test_strategy_tuning.py`.
`tests/python/tooling/test_strategy_tune_options.py` checks complete parameter discovery,
inline/file configuration equivalence, and invalid-input rejection before data
loading. `tests/python/services/test_strategy_research_boundaries.py` verifies that Buy and hold
actually enters in each scored window, including market-local intraday boundaries,
rather than passing with an idle cash balance.

`tests/python/tooling/test_strategy_tune_crps.py` runs `--objective crps-skill` for every
enabled strategy whose presentation renderer is `probability-grid-v1`, so a new Price
Field strategy is covered automatically. On 300 deterministic oscillating factory bars
with a plain provider bundle and minimum model sizes, it requires two provider loads per
run (the search session, then the full window's exact-range reload), finite per-window
skill, complete pair coverage (`valid_pairs == eligible_pairs == 20 * sessions - 210`),
and a score equal to the validation mean. Validation and holdout entries must record
`history_basis` `session-bundle-clipped-at-fold-end` and no `backtest_headline_pct`;
`full_window` must record `exact-range-backtest-load` and a headline identical to an
independent exact-range `compute_signals` plus `run_single_ticker_backtest`. Corrupting
bundle bars after a fold leaves that fold's score unchanged while the model sees a bundle
clipped at the fold. A search-mode parity test covers all three provider loader
families with six strategies (Bayesian, N-HiTS, HAR Range, Rough Volatility,
Score-Driven, and CRPS Learning): a non-empty `--bounds` search with `--trials 1` on
2,000 factory bars, through a stub of
`price_field_market_factors.build_local_price_field_factor_bundle` that honors the
requested start, must load an earlier start and more rows for the search session than
for the reload, and `full_window.crps_skill_pct` must exactly equal an independent
exact-range Backtest of the best parameters. Two fail-closed cases, a reload `OSError`
and a reload whose trading dates changed, must exit 1 with `result.json` status
`failed_closed` and the exact `full_window` failure record while keeping the best
configuration, both validation windows, and the holdout. A real `--offline` subprocess
for Bayesian Price Field reads a temporary Parquet store and verifies that the only files
written are the output directory's and the reader's lock file; empty store
subdirectories may be created.
`tests/python/services/test_strategy_tuning_crps.py` pins the session boundaries:
rejection before provider access; the 21-session minimum, where 139 requested dates
(windows of 21, 21, and 28 sessions) give a finite score with 210 valid pairs per
validation window and 138 dates are rejected; fold-only visible rows with the session
history basis; bundle restoration after failures; `evaluate_full_window()` reloading
the chosen parameters for the requested range in a separate strategy instance while the
session's strategy and bundle stay untouched, and rejecting return objectives; and
unchanged return objectives.
`tests/python/tooling/test_strategy_tune_options.py` also checks the CRPS preflight,
`--offline`, and the repository-store output guard: under conftest's redirected stores,
an `--output` at the repository's `market_store/`, inside it, or inside
`settings_store/`, given as an absolute path or relative to the repository root, exits
2 with no filesystem change and no provider access.
`test_case_variant_output_cannot_reach_a_protected_store` points the market store at a
temporary directory and requires an `--output` under an upper-case spelling of it to exit
2 before provider access and leave the store empty; it skips on a case-sensitive
filesystem, where that spelling names a different directory. Since `strategy_tune.py`
v1.3.1 these guard tests exercise the shared `app/services/research/output_guard.py`.

```bash
./scripts/test.sh tests/python/services/test_strategy_tuning.py tests/python/tooling/test_strategy_tune_cli.py \
  tests/python/tooling/test_strategy_tune_options.py tests/python/services/test_strategy_research_boundaries.py \
  tests/python/tooling/test_strategy_tune_crps.py tests/python/services/test_strategy_tuning_crps.py
```

## Econometric Price Field strategies

`tests/python/strategies/test_econometric_price_field_models.py` checks the numpy
models directly. Every model, with intraday range measures on and off, must leave
each forecast row unchanged when bars after its origin change, and must stay
finite and positive from its documented first origin on a 160-bar history with
zero-range bars and missing opens. Independent references pin the hand-computed
Sharpe posterior, naive ridge least squares for HAR Range (also with a zero close
inside the fit window) and its ordinary least squares, a naive Beta-t-EGARCH
filter and score loop, the noisy Matérn kriging system, rolling measures, and
proxy fallbacks on unusable bars.
`test_variogram_fit_is_the_exact_constrained_least_squares_solution` requires
the Rough Volatility `(a, b)` fit to respect `a >= 0` and `b >= rough.MIN_SLOPE`
and to be no worse than a brute-force grid on 60 random rows, and requires a
negative slope with a positive intercept to refit the intercept on the slope
bound, which the research fit did not do. BOA must concentrate on the calibrated
expert and must not use targets that mature after an origin, and
`test_boa_scores_each_matured_pair_with_the_weights_issued_at_its_origin`
compares the combiner's scale and location weights with an independent scalar
oracle that stores the weights issued at every origin and horizon and scores
each matured pair with them (`atol 1e-10`); it fails when the combiner scores
with the current instead of the issued weights, which the earlier BOA tests did
not catch. HAR keeps identically zero regressors at their prior, and batched
Score-Driven fits must match one batch.
The robustness cases require that:

- one zero, missing, or infinite close leaves every model's means finite, its
  scales finite and positive from the first origin, and the median ratio of its
  last 100 rows' scales to the clean series within 0.8 to 1.25, in both modes;
- on a synthetic series with 55% halted sessions (`illiquid_ohlc_random_walk` in
  `tests/factories/market.py`), every model's median 1-day scale stays within 0.5
  and 2 times the realized volatility, and the HAR floor never falls to its
  absolute minimum once the series trades; without zero proxies the positive-proxy
  floor equals the plain rolling-median floor;
- the HAR insanity filter bounds a +50% price jump inside a 63-session fit window
  and changes nothing on ordinary data (`test_har_insanity_filter_*`);
- date-anchored refit origins follow the session dates rather than the first
  loaded row, including across removed holidays, explicit index-grid origins
  reproduce the default grid exactly, and Score-Driven's `start` skips only fits
  that serve earlier origins.

`tests/python/strategies/test_econometric_price_field_strategy.py` checks the
adapters through the registry: the four IDs follow `tft-price-field` in the
Price Field category without a training slot; startup defaults equal the frozen
specification; loading requests OHLCV only with the documented warmup
(`base + ceil(0.08 * base) + 60` bars with
`base = max(fit window + refit interval + 42 + 252, drift window + 252)`);
warmup-bundle forecast scales equal whole-history scales on the visible rows; the
presentation is built-in JSON that satisfies the direct-horizon browser contract
with horizon mapping `direct-estimated-1-through-20`; Backtest reports a
complete distribution headline; a short history without warmup forecasts from
row 60; both factor switches change the forecasts as documented;
the Score-Driven multiplier maps onto its close-only fallback; CRPS Learning
parameters reach the combiner; and importing the modules loads neither the web
application, Torch, nor `strategies.price_field.neural.inputs`, whose
`plain_market_bundle` must be the pipeline's own object. Prepending 1 to 19
leading sessions must leave HAR Range and Score-Driven forecasts unchanged
(Score-Driven scales bit-identical, HAR Range within `1e-10` relative) with the
`session-date-blocks` schedule, while Rough Volatility and CRPS Learning must stay
within 5% and report their start-dependent state.
`test_requested_warmup_covers_the_variance_floor_history` loads exactly the
requested warmup for HAR Range and Score-Driven, with intraday range measures on
and off, and requires 40 older bars at a different volatility level, which move
the 252-session variance floors of rows before the earliest fit, to leave every
visible mean and standard deviation unchanged (`1e-12` and `1e-10` relative). Its
fit window of 300 outgrows the drift inputs, so the fit lookback alone sizes the
warmup; the earlier `fit window + refit interval + 42` formula fails three of
its four cases. Twenty parameter-bound cases
(no prior, shortest, upper, lower, and longest settings for each strategy) run with
warnings as errors and must give finite means and positive scales from the
documented first origin with a built-in JSON presentation. Factor status must be `insufficient` for the drift at 21 sessions and
`active` at 22, `insufficient` for the range without opens, highs, and lows, and
`disabled` when switched off. Standalone Score-Driven with warmup must produce a
frame and presentation, apart from the econometric diagnostics, identical to
computing every refit, with fewer refits and a first forecast origin equal to the
first visible origin. The CRPS CLI tests above cover the four
strategies automatically through the registry.

`tests/python/tooling/test_econometric_price_field_research.py` covers the
offline provenance CLI `scripts/econometric_price_field_research.py` with
factory GARCH random walks in temporary Parquet stores: `--describe` loads no
prices, forces remote market access off, and matches the registered startup
parameters, the stored prior constants (only `yz` and `r2` for Rough
Volatility), and the module code versions; usage errors exit 2 before data
access; an `--output` in any of the four protected stores, or under a
case-variant spelling of a store, exits 2 and creates nothing; an existing output
directory, duplicate tickers, and missing local history exit 1 without
creating output. `priors` must count all 66 quantities, read only pre-cutoff
bars (mutating every later bar changes no estimate), and give identical output
for identical input, exiting 3 because factory data cannot reproduce the stored
constants. `panel` must score every window completely, a HAR Range cell must
equal an independent recomputation through the repository forecast and the
official scorer, and worker processes must reproduce the in-process scores
exactly.

```bash
./scripts/test.sh -q -p no:cacheprovider tests/python/strategies/test_econometric_price_field_models.py \
  tests/python/strategies/test_econometric_price_field_strategy.py \
  tests/python/tooling/test_econometric_price_field_research.py
```

On 1 Oct 2026 at 06:07 CST, the focused run
`./scripts/test.sh -p no:cacheprovider tests/python/strategies tests/python/tooling tests/python/services/test_strategy_tuning.py tests/python/services/test_strategy_tuning_crps.py tests/python/services/test_strategy_research_boundaries.py tests/python/web/test_backtest_page.py tests/python/architecture`
reported 1,024 passed and 107 subtests passed in 204.80 seconds.

The complete gate on 1 Oct 2026 from 06:36 to 07:10 CST, before the final
warmup-sizing, `Refit interval` wording, and case-variant output-guard changes,
passed Ruff and JavaScript syntax, reported 2,434 Python tests passed, 0 failed,
and 6 skipped with 372 subtests at 76.96% coverage, and passed all 508
JavaScript unit tests. Playwright E2E reported 519 passed and 31 failed. All 31
failures also fail identically on a clean copy of HEAD `403ced29` (touch-target
size, frosted-glass token, and HSBC replay expectations that this change does
not touch), so they are pre-existing, but this is not a green complete gate.
After the three later changes, the focused run
`tests/python/strategies/test_econometric_price_field_strategy.py` plus
`tests/python/tooling/test_strategy_tune_options.py` reported 127 passed. The
[historical testing evidence](TESTING_HISTORY.md) records both runs.

The independent audit of 1 Oct 2026 reported its own complete-gate run on the
code it audited: 2,439 Python tests passed and 6 skipped, and Playwright E2E
reported 519 passed and 31 failed, all 31 pre-existing on the frozen baseline.
The [historical testing evidence](TESTING_HISTORY.md) records the audit
follow-up's dated KPI and provenance runs.

The finalized Price Field rework ran `./scripts/check.sh` again on 2 Oct 2026
from 03:09 to 03:51 CST. Ruff and JavaScript syntax passed; Python reported
2,469 passed, 6 skipped, and 372 subtests passed at 76.99% coverage, and
JavaScript reported 507 passed with 1 optional sibling check skipped.
Chromium reported 518 passed and 32 failed, while the clean `403ced29` baseline
reported 520 passed and 30 failed. All 30 shared errors matched; both additional
failure identities reproduced with matching errors in baseline repeats. The
complete gate therefore remains red, with no new failure found in the frozen
rework. Concurrent Beta edits were preserved and were outside this frozen
source scope. Exact comparison commands and repeat counts are in the
[2 Oct acceptance record](TESTING_HISTORY.md#independent-econometric-acceptance-follow-up-on-2-oct-2026).

The stale-expectation realignment and overlay-backdrop fix ran
`WORTHWARD_PYTHON=/opt/homebrew/bin/python3 ./scripts/check.sh` on 10 Oct 2026
from 09:54 to 10:33 CST, on `origin/main` `a90746c2` plus that change. Ruff and
JavaScript syntax passed; Python reported 2,605 passed, 6 skipped, and 372
subtests passed at 77.06% coverage; and JavaScript reported 507 passed with 1
optional sibling check skipped. Chromium reported 551 passed and 9 failed, compared
with 527 passed and 33 failed in the 8 Oct CI run of `a90746c2`. The remaining
failures are the Dark pressed tuning-glyph contrast in
`keeps Backtest pending glass fixed over exact graphics and values` and eight HSBC
replay regressions whose fixtures lack the evidence that the 21 Sep contract requires
(`investment-stock-details.mjs` lines 1139, 1233, 1329, and 1568;
`investment-snapshots.mjs` lines 99, 226, and 906; `investment-transfer-replay.mjs`
line 996). That 10 Oct gate remained red; the verified 13 Oct snapshot above
subsequently resolved those failures. See the 10 Oct 2026 entry in
[`KNOWN_ISSUES.md`](KNOWN_ISSUES.md).

The [econometric research contract](ECONOMETRIC_PRICE_FIELD_RESEARCH.md) gives the
isolated offline commands that reproduce each strategy's headline KPI and the
research provenance.

## Standard circular icon button geometry

`tests/e2e/shared/circular-icon-button-contract.spec.mjs` measures the catalog, its copy
action, and production sidebar/theme/language controls in Light and Dark at
1,006 by 791 with fine and coarse pointers, 390 by 844 with touch, 1,006 by 500,
825 by 1,325 with fine and coarse pointers, and the 900px/901px boundary.
It asserts a 32px visible target at every width, the unchanged 18px centered glyph,
a transparent 44px coarse hit region, and the 10px sidebar equal-edge gap. Adjacent
global coarse-pointer targets have a 12px painted gap and no hit-region overlap.
Expanded and collapsed
states preserve the global centerline, 20px viewport anchors, title clearance,
and horizontal containment. Hover and keyboard focus retain the shared accent
color. Modal dismiss, topic icon, and Process List dimensions remain independent.
An additional Investment matrix at 1,006px, 390px, 900px, and 901px checks that
import placement and its calculated height use the actual visible rail, not a
root/body token that misses the page-scoped touch override. Empty read-only API
fixtures are used; no import or production financial write is performed.
The suite blocks non-GET requests and saves one screenshot per theme and size.
`tests/python/web/test_layout_anchor_contract.py` also protects canonical/compatibility
ownership, the editable catalog default, import-height fallback, and unchanged
semantic dimensions. Run both through the supported wrappers. The existing
`backtest-title-alignment.spec.mjs` verifies the responsive result/title rails.

## Determinate loading indicator

`tests/js/shared/test_loading_indicator.mjs` verifies the exact 0%, 75%, and 100% geometry,
finite input guards, strict boolean opt-in, stable SVG identity, and accessibility
cleanup. `tests/e2e/shared/loading-indicator.spec.mjs` exercises the real Style tokens
controls, theme and viewport containment, reduced motion, and the Holdings loading
lifecycle with delayed, failed, and successful isolated responses. Progress is
counted completed work; a held request must not advance just because time passes.

## Shared select menu and chevron parity

`tests/e2e/shared/shared-select-parity.spec.mjs` measures the real Backtest Period
adapter and the Shared select dropdown catalog specimen at 1,006 by 791,
390 by 844 with touch, and 1,006 by 500 in Light and Dark. The menu retains the
approved 56%/16% highlight gradient over a 62% theme-background surface, 12px
blur, 10px radius, and 36px option targets; the ordinary Frosted Glass material
and select trigger are unchanged. The chevron points right when closed and down
when open. The suite checks horizontal containment, visible option hit testing,
keyboard focus, Escape restoration, unchanged native values, and Reduced Motion,
and blocks every non-GET request. It saves separate Period and catalog screenshots
for every theme and viewport. `tests/python/web/test_shared_select_contract.py` protects the
select-only opacity token, scoped material formula, catalog projection, and
currentColor chevron contract. Existing `select-keyboard.spec.mjs` coverage retains
selection, outside-click, Tab, and cached-template behavior.

## Shared modal and floating-banner rows

`tests/e2e/settings/style-token-alignment.spec.mjs` measures the real Style tokens route at
1,024px, 800px, and 390px. For both the centered modal and the floating banner it
checks equal dismiss-center edge distances, exact title-to-dismiss vertical
centering, second-row topic-icon/body top alignment, the 12px icon-to-copy gap,
and zero surface or document overflow. The banner specimen also validates one
direct heading and one direct semantic-list body, plus the hanging indent of a
wrapped second item. `tests/python/web/test_layout_anchor_contract.py` and
`tests/python/web/test_banner_contract.py` protect the two-row token/CSS mapping, dynamic
message-container fallback, shared list-indentation tokens, and valid `ol > li`
macro structure. The browser suite also exercises the reduced-motion duration and
touch-visible dismiss control.

`tests/e2e/shared/waiting-notification-parity.spec.mjs` checks the existing production
waiting overlay and both catalog specimens at 1,006 by 791, 390 by 844 with touch,
and 1,006 by 500 in light and dark themes. It verifies the approved translucent
notification material, 18px saturated blur, 15px heading/body hierarchy, 12px
dismiss glyph, one-line heading centering, wrapped-title row growth, long-path
containment, viewport centering, owner-hover or touch visibility, and keyboard
dismissal. Plain numbered copy is muted; system Dark and manual Light resolve
the production notification material independently. The standalone locked PIN
adapter inherits the same material and soft scrim while preserving its 392px,
one-column form, existing 420px narrow breakpoint, and six unfilled input slots.
No unlock submission is made.
The existing Investment feedback shell also verifies muted plain list copy,
retained inline semantic emphasis, and its separate 460px desktop width without
starting an import.
The suite only reveals the existing DOM surface; it does not start a broker
import, order, or production cache operation. The independent motion suite keeps
the ordinary Frosted Glass material at 62% opacity and 12px blur.

## Prices secondary-sidebar overlay

`tests/e2e/workspaces/price-comparison.spec.mjs` verifies that Ticker comparison reuses the
Backtest workspace-controls overlay at 751 by 912: the closed panel is fixed,
inert, and non-consuming; results span the workspace; the 44 px toggle clears the
title; opening restores one scroll owner and session memory; Escape restores
focus; opening global navigation closes and hides the local control. Resizing to
901 px restores the ordinary 312 px two-column desktop layout. Static layout
contracts require both templates to expose the same generic shell, toggle,
backdrop, and panel attributes while retaining product-specific identifiers.

## Settings optimistic navigation and bounded surfaces

`tests/e2e/settings/settings-surface-fixes.spec.mjs` covers the shared Settings geometry at
desktop and narrow widths in both color schemes. It verifies the standard
end-aligned language action row, theme-adaptive allocation handles, locally clipped
network effects, and document-level overflow. Its `1,007 × 1,355` dark-mode case
delays a Settings section response and proves that the optimistic skeleton stays
inside the workspace scrollport, the active document is retained, no document View
Transition runs, and the skeleton wrapper is removed when real content arrives.
`tests/e2e/critical_flows/settings-and-navigation.mjs` independently asserts the
scrollport border box and local effect-host boundaries.

On 14 Sep 2026, the prepared-Python complete gate passed Ruff, JavaScript
syntax, 1,818 Python tests with 6 skips and 229 subtests at 75.24% branch
coverage, and 383 JavaScript unit tests. Chromium exercised all 419 cases: 417
passed in the complete batch, while 2 unrelated Backtest cases failed. One was
a test-only missing locator declaration and the other was a transient sidebar
geometry result; their exact two-case rerun passed after the declaration was
repaired. Every Settings case passed in the complete batch. This is complete
suite coverage with an exact recovery rerun, not one uninterrupted green gate.

## Audit regression isolation

`tests/conftest.py` installs temporary market, settings, and compute roots before
application imports, with remote market and Longbridge CLI access disabled.
Mocked transport unit tests explicitly enable their provider branch. The E2E
launcher forces loopback binding and `WORTHWARD_LONGBRIDGE_CLI_ACCESS=disabled`;
the existing test-only PIN does not grant access to the host's real CLI account.
The daily Yahoo fallback honors remote-disable even after the primary transport
fails. Browser fixtures must provide enough local data for the intended test.

`tests/python/web/test_settings_write_security.py` and `tests/e2e/settings/settings-security.spec.mjs`
cover rejected Settings requests, native form and language-toggle compatibility,
and hostile provider text in comparison and Live trading suggestions.
`tests/python/core/test_settings_atomic_persistence.py` covers concurrent threads/processes,
failed replacement, owner-only file permissions, and corrupt-file preservation.

## Current workflow

Reuse-boundary coverage is executable rather than review-only.
`tests/python/architecture/test_architecture_boundaries.py` rejects outward imports from inner
application layers, eager outer-layer loading during a core import, route-module
dependencies outside Flask and `WebRuntime`, and drift among runtime fields,
builder arguments, and route consumers. `tests/python/core/test_market_identity.py` protects
the canonical aliases, every supported market family's representative timezone,
and distinct Istanbul and Buenos Aires regular-session windows.
`tests/python/core/test_market_session_contract.py` protects the one maintained session
source: every supported suffix family resolves to exactly one definition, the
confirmed Buenos Aires, Istanbul, Sydney, and Seoul mismatches stay resolved,
split sessions keep their lunch break, inclusive included-bar windows stay
distinct from exclusive session windows, the browser projection preserves
backend suffix precedence, and neither the chart nor the exporter keeps a
private suffix, timezone, or session table.
`tests/python/architecture/test_shared_chart_utility_contract.py` rejects a second copy of the
tick-selection algorithm or of `layoutDateAxisTicks` and asserts that
`base.html` loads `chart-axis-utils.js` before every classic chart consumer.
`tests/js/shared/test_chart_date_axis_layout.mjs` verifies flush edge labels, centered
interior labels, collision-free even spacing across widths, same-date
deduplication, and opt-in special dates.
`tests/python/strategies/test_price_field_evaluation.py` reproduces the previously duplicated
inline Price Field orchestration as a reference implementation and asserts that
the shared owner matches it frame for frame and diagnostic for diagnostic
across warm-up and threshold variants.
`tests/python/architecture/test_neighbor_indicator_ownership.py`,
`tests/python/architecture/test_runtime_workspace_dependencies.py`,
`tests/python/architecture/test_shared_ui_structure_contract.py`, and
`tests/python/architecture/test_investment_import_compat_boundary.py` protect the neutral neighbor
primitives, the declared workspace runtime namespace, the shared Settings
token-table and Backtest column structures, and the declared investment-import
patch seams. The compute-job,
storage-row, Longbridge config, network-diagnostic, and broker-candlestick suites
verify their shared pure adapters without touching production stores or making
broker or market requests. LSTM coverage launches two same-ticker requests
concurrently and proves that exactly one subprocess reservation crosses the
shared admission lock.

Price comparison coverage verifies HK and KR Longbridge daily timestamps against each ticker's market-local trading date, exact one-day chip requests against bounded daily OHLCV, the absence of unused circulating-share metadata requests, prepared cumulative hover-prefix equivalence, automatic recovery from a transient per-ticker chip error without discarding successful cached profiles, exclusion of locally covered tickers such as `000660.KS` from unnecessary Longbridge fallback requests, and currency-free mixed-market Y-axis labels with currency-preserving shared tooltips.

Leveraged Rotation browser coverage includes integer-step allocation-limit bars, cross-asset bounds, centered interior and edge-aligned endpoint labels, foundation-token ownership, both Style tokens variants, generic causal trigger labels, untruncated Return window labels, collision-free zero/full-allocation handles, a single primary price curve with exact-time cross-asset trade-marker projection, and two muted-gray all-in equity references with matching one-pixel widths. Python coverage verifies that the primary decline uses the selected Return window, the leveraged exit gain starts at the actual next-open entry price, and a same-day post-entry exit signal remains executable at the following open. Research coverage also proves that pre-fold observations remain available for rolling warmup without permitting a trade before the scored fold begins. Both benchmarks use their own first open, aligned closes, residual cash, and dividend columns. The isolated CLI smoke run on 9 Sep 2026 completed two genetic-search trials using local QQQ/TQQQ history with separate validation and holdout evaluation. Objective coverage proves that `net-return` maps each fold's score directly to net return while the existing risk-adjusted default remains backward compatible. This is an integration check, not a recommended parameter set.

Run tests on Python 3.14. The shell wrappers support macOS and Linux.
Windows Python commands are supported, but the Bash/fcntl quality gate requires
WSL or a Unix host. No native PowerShell full gate is provided.

The runner checks only dependencies needed by the selected groups and names the
selected interpreter when dependencies are missing. Set `WORTHWARD_PYTHON`
to a prepared interpreter or install dependencies with the setup wrapper.

A repository-scoped lock protects composed runs and the complete gate's coverage
reports. A competing run exits `73` before writing reports. Standalone coverage
commands must use separate output paths; the browser stage also acquires its
existing host-wide port lock. `scripts/check_steps.sh` is an internal worker;
always invoke `scripts/check.sh`.

Layout-only LSTM browser tests explicitly request CPU, one training epoch,
and small model dimensions. They validate rendered geometry without inheriting
expensive GPU defaults. This does not establish GPU training compatibility.

The Node wrapper recursively discovers `tests/js/**/test_*.mjs` in stable
bytewise path order. Helpers and browser suites are excluded, and an empty unit
test tree fails explicitly. Coverage thresholds remain unchanged. New suites
no longer require editing a manual filename list.

`tests/python/architecture/test_repository_contracts.py` enforces a 100 KiB upper bound for every
first-party `.py`, `.js`, `.mjs`, `.css`, `.html`, `.sh`, and `.ps1` file under
`main.py`, `app/`, `strategies/`, `scripts/`, and `tests/`. The scan includes
present untracked files so a newly extracted module cannot bypass the guard;
only the explicit browser `vendor/` tree is excluded. Large browser owners are
tested through ordered bundle readers, including `tests/support/app_test_utils.py`,
while template, CSS, and runtime helpers preserve the corresponding source
composition order. Static assertions must follow the real owner module rather
than retaining implementation text in a facade comment.

The legacy investment-import and critical-flow test entrypoints are now thin
aggregators. Broker-focused Python mixins remain discoverable through the
public `InvestmentImportTests` and `InvestmentImportIntegrationTests` classes;
Playwright domain fragments remain imported by
`tests/e2e/critical-flows.spec.mjs` in stable title order. Add coverage to the
owning mixin or domain fragment rather than growing either aggregator.

Dated feature checks are preserved in [Historical testing evidence](TESTING_HISTORY.md).
Past pass counts and failures do not establish the current checkout's status.

## Supported commands

Install all runtime and development dependencies:

```bash
./scripts/setup_python.sh
```

The app and training workers accept Python 3.14 or newer. CI, the local test
launchers, and direct pytest runs use only Python 3.14. Ruff targets `py314`.
On a host with multiple interpreters, set `WORTHWARD_PYTHON` to the Python 3.14
executable before setup and testing. An incompatible override fails without
falling back to `PATH`. On Windows, install the same dependencies with
`py -3.14 -m pip install -r requirements.txt`.

The requirements include explicit security-reviewed pins for transitive
packages found by the dependency audit. The setup command upgrades the selected
environment to those pins. When that interpreter is PEP 668 externally managed,
the script uses its user package site instead of writing into the managed base.

Use Node.js 24.x starting at 24.21.0. CI reads the exact version from
[`.node-version`](../.node-version). The project scripts use a compatible
`node` on `PATH` first, then check Homebrew's `node@24` on macOS. They
leave the system default unchanged. To run a direct command with this
selection, use `bash scripts/node_toolchain.sh node --version`.
The setup script installs the lockfile with `npm ci` and the Playwright
Chromium runtime. Mock timers and `node:sqlite` run with warnings enabled.

Run Python tests only:

```bash
./scripts/test.sh
```

Run the focused, fully offline Yahoo transport regression tests:

```bash
./scripts/test.sh \
  tests/python/infrastructure/test_security_boundaries.py \
  tests/python/services/test_market_data_freshness.py
```

Run the complete quality gate explicitly:

```bash
./scripts/check.sh --full
```

Run the OpenAI Site tools contract, Flask rendering, and random-port disposable-browser layers:

```bash
bash scripts/node_toolchain.sh node --test tests/js/shared/test_agent_optimization.mjs
./scripts/test.sh \
  tests/python/web/test_agent_optimization.py \
  tests/python/web/test_agent_optimization_browser.py
./scripts/test_e2e.sh tests/e2e/shared/agent-optimization.spec.mjs
```

The complete gate runs, in order:

1. Full Ruff static checks for `main.py`, `app`, `strategies`, `tests`, and
   `scripts`.
2. JavaScript syntax checks.
3. Python tests with branch coverage.
4. Node unit tests with source coverage thresholds.
5. Playwright Chromium E2E tests.

GitHub Actions runs this explicit `--full` command on every push and pull request through
`.github/workflows/quality.yml`. The workflow uses the project Node.js version for
first-party tests and Node.js 24-based `v7` releases of the official checkout, setup, and
artifact actions.
The Linux job uploads `coverage.json` as `python-coverage-3.14`.
Failed CI browser runs upload `test-results/` as the seven-day diagnostic
artifact `playwright-failure-3.14`.

## Historical CI timing

On 15 Sep 2026, the former 30-minute limit canceled both
matrix jobs after only 333 and 353 of 420 browser cases had completed; the
GitHub check annotation explicitly reported the maximum execution time. The
larger budget preserves the single-worker browser isolation and every test.
On 16 Sep 2026, the first 60-minute-budget run completed the Python 3.13 matrix
job successfully. Python 3.14 reached 422 of 423 browser cases before one test
that serially covered two DRAM Price Field URLs exhausted its own 180-second
limit during the second navigation. Each URL was then split into an independent
test with the same assertions and its own 180-second bound. Post-change remote
acceptance was pending at the time.

## Historical coverage baseline

Baseline remeasured on 28 Aug 2026 with Python `3.13.0`, pytest `9.0.3`, and
coverage.py `7.15.0`:

- Total combined statement-and-branch coverage: `71.92%` (`coverage.json`
  reports `20,331` covered lines of `26,841` statements and `6,994` covered
  branches of `11,162`).
- `app/services/analysis/dca.py`: `97.6%`, with recurring schedule, contribution
  accounting, dividend, normalization, and error paths covered by
  deterministic unit tests.
- Seven previously weak strategy variants now measure `88.4%` to `96.9%`
  through parameter-schema, signal-contract, and empty-frame tests.
- The complete gate enforces `--cov-fail-under=50` so coverage cannot silently
  regress below the current safety floor. Set `WORTHWARD_COVERAGE_MINIMUM` to
  an explicit integer from `0` to `100` only when performing a deliberate local
  diagnostic run.
- Raise the threshold only after adding tests, never by excluding production modules.
- The next project target is `75%`, followed by measured module-level improvements.

Priority coverage gaps:

- `app/services/investment_import.py`: `71.0%`, with broker-specific
  reconciliation paths remaining more valuable than aggregate line gains.

Recently strengthened coverage:

- `app/services/investment/live_trading.py`: `83.5%`, with offline CLI OAuth, the supported
  SDK order boundary, order validation, and API authorization contracts covered
  without a real account request or order.
- `app/infrastructure/broker_market_data.py`: `55.6%`, with offline Longbridge
  CLI normalization, candlestick adapters, one-minute cache freshness, and
  fail-closed refresh/status paths covered without live network or production
  store writes.

JavaScript source coverage is measured by Node's built-in test runner for the
first-party modules loaded by direct Node suites. The current baseline, remeasured on
28 Aug 2026 after adding the Agent Optimization runtime, is `51.41%` lines, `71.01%`
branches, and `85.45%` functions. The gate enforces
gradual minimums of `40%`, `60%`, and `65%`, respectively. Override them only
for an intentional diagnostic with
`WORTHWARD_JS_COVERAGE_LINES_MINIMUM`,
`WORTHWARD_JS_COVERAGE_BRANCHES_MINIMUM`, or
`WORTHWARD_JS_COVERAGE_FUNCTIONS_MINIMUM`. This is not whole-browser bundle
coverage; assembled behavior remains independently protected by Playwright.

## Test organization

Historical suite inventory measured on 28 Aug 2026 (not the current count):

- 873 Python tests collected; the latest full Python run reports 867 passed and
  6 skipped.
- 269 Node unit tests (`npm run test:js`), including the 9 shared Agent Optimization contract
  cases, shared chart-axis theme fallback priority, and direct Investment module coverage.
- 252 Playwright test cases passed through `./scripts/test_e2e.sh` on 28 Aug 2026,
  including the 2 Agent Optimization cases and parameterized viewport coverage.

- `tests/conftest.py`: shared pytest application and client fixtures.
- `tests/factories/`: deterministic market, profile, strategy, and result factories.
- `tests/python/`: Python tests grouped into architecture, core, infrastructure,
  services, strategies, web, and tooling packages.
- `tests/support/`: shared source readers and broker-import mixins.
- `tests/js/`: shared, investment, backtest, and workspace Node suites.
- `tests/e2e/`: shared, investment, settings, backtest, and workspace browser
  suites; the critical-flow aggregator and its fragment order remain stable.
- `tests/python/web/test_app_startup.py`: portable startup contracts that do not require
  local source-evidence stores.
- `tests/python/architecture/test_repository_contracts.py`: documentation links and versions,
  privacy-safe historical records, JavaScript and E2E resource versions,
  tracked E2E assets, CSS import-manifest integrity, reviewed numbered Git filenames,
  and retired-entrypoint or unsafe-transport tombstones. The numbered-name check reads
  the staged Git index, so a staged file is checked even when absent from the worktree.
  An intentional numbered filename needs an exact relative path, staged blob ID, and
  review reason in `REVIEWED_NUMBERED_TRACKED_PATHS`; a changed blob requires another
  review. This tracked-file guard complements the post-generation scan in
  [`STATIC_FILE_HOUSEKEEPING.md`](STATIC_FILE_HOUSEKEEPING.md).
- `tests/python/web/test_agent_optimization.py`, `tests/python/web/test_agent_optimization_browser.py`, and
  `tests/js/shared/test_agent_optimization.mjs`: manifest, schema, registration, security, unsupported-client,
  and random-port browser lifecycle contracts.
- `tests/e2e/shared/agent-optimization.spec.mjs`: project Playwright coverage for top-level Site tool
  discovery, execution, navigation, fresh-document registration, and narrow-screen fallback.
- `tests/e2e/workspaces/price-comparison.spec.mjs`: adaptive Market cap linear/logarithmic scale selection,
  absolute-value preservation, missing-history gaps, and visible tier separation.
- `tests/python/web/test_compare_page.py`: comparison date, intraday alignment, live API,
  and identity-preservation contracts. A missing ticker stays in its original
  control slot and fails explicitly across Return, Price, and Market cap
  comparison; relative live API requests ignore client calendar input and
  publish the server-owned comparison date.
- `tests/e2e/workspaces/return-comparison.spec.mjs`: Return comparison heading and landmark
  semantics plus the live-refresh lifecycle across same-page `1y` to `1d`
  hydration and the non-live teardown path.
- `tests/python/web/test_compatibility_routes.py`: canonical destinations for the
  documented compatibility redirect families.
- `tests/python/tooling/test_e2e_locking.py`: host-level E2E ownership across worktrees,
  fail-closed direct invocation, and no-cleanup-on-lock-conflict behavior.
- `tests/python/core/test_debug_reporting.py`: opt-in local debug endpoint validation and
  sensitive-data redaction.
- `tests/python/infrastructure/test_longbridge_cli.py`: Longbridge CLI path safety and client-safe
  OAuth or connection failure feedback.
- `tests/python/web/test_runtime_error_redaction.py`: stable client failures that retain
  full unexpected-error diagnostics only in local logs.
- `tests/python/services/test_ibkr_interest_accruals.py` and
  `tests/js/investment/test_investment_interest_accruals.mjs`: synthetic IBKR Interest
  Accruals parsing, dated evidence persistence, and the
  `cash + market value + accrual` equity invariant for rows, aggregate rows,
  and daily points. They cover negative, positive, zero, missing, conflicting,
  and foreign-currency accruals, and prove that a boundary is neither carried
  forward nor added to another broker's equity.
- `tests/js/investment/test_investment_data_utils.mjs`: Node unit tests for investment
  calculations, including synthetic multi-account round trips, fail-closed
  handling for incomplete histories, validated open-position snapshots,
  same-day execution chronology, cost-method alternatives, zero-cost grant
  retention, cross-account cost aggregation, and P&L conservation. The
  sanitized live API fixture also verifies broker/account/ticker coverage,
  independent snapshot as-of dates, replay completion, the snapshot-baseline
  plus boundary-increment invariant, and rejection of missing supplemental
  boundaries and legacy ticker fallbacks.
- `tests/python/services/test_longbridge_import.py` and `tests/python/services/test_longbridge_sg_import.py`:
  account-scoped synthetic performance calibrations and exact paired-file
  source-artifact bundle identities. No broker account data is required.
- Investment replay coverage also asserts booking-date-first ordering when
  execution metadata crosses a ledger day, history-only internal-transfer
  continuity, dated ending-cash boundaries, exact signed HSBC settlement
  accruals, and equality between the final chart point and the current Holdings
  endpoint. The overlap regression keeps a payable active until its own
  settlement date, the mixed-broker regression prevents a later current HSBC
  cash projection from cancelling earlier settled sale proceeds, and the
  cash-equivalent endpoint regression verifies that Overview and Holdings use
  the same valid live quote.
- `tests/js/investment/test_investment_equity_chart_realized_timeline.mjs` verifies that
  historical hover Realized P&L dates a broker performance baseline to its
  scope's last disposal rather than the artifact as-of date, keeps per-sale
  reconstruction dates, equals Holdings at the latest point, and stays
  unavailable when a ticker's Holdings realized value is unavailable.
- `tests/js/investment/test_investment_history_projection.mjs` verifies that a settlement
  boundary folds unscoped same-currency replay deltas into the only matching
  cash scope exactly once, and fails closed beside several same-currency
  scopes. `tests/support/investment_import/investment_import_hsbc_statements_mixin.py` verifies that a
  corroborating statement PDF digest leaves the CSV row's sequence aliases and
  that the current CSV upgrades a legacy row's chronological provenance. Import
  simulations must set the configured HSBC account, or deduplication results
  are not representative. The same suite verifies that a dated native-currency
  anchor retires settlement corrections in every scope of its currency, leaves
  other currencies on their replay basis, and marks a row provisional when a
  settlement posting is dated after the anchor. It also accepts a pasted USD
  Savings row that restates producer order with the legacy `chronological`
  marker and rejects the marker on other kinds or beside a divergent sequence.
- `tests/js/investment/data_utils/dated-cash-anchors.mjs` (loaded by
  `test_investment_data_utils.mjs`) pins the native-currency cash contract:
  explicit balance maps keep authoritative zeros and reject conflicting
  spellings, HSBC component post dates date each currency independently and
  fail closed for an undated, malformed, or non-summing component, and the
  dated projection converts foreign cash once, keeps earlier same-day rows on
  their replay balance, keeps zero and negative anchors signed, and retires
  only the currency of a later direct balance.
  `tests/js/investment/test_investment_workspace_controls.mjs` applies that
  contract through `applyAuthoritativeBrokerEndingCashBalances` and proves that
  a scalar-only snapshot keeps its base-currency total semantics.
- `tests/js/investment/test_investment_hsbc_multicurrency_replay.mjs` replays a
  compact anonymized HSBC fixture through the production
  `renderTransactionTable` pipeline, composed by
  `tests/js/investment/hsbc_multicurrency_replay_support.mjs` with only
  rendering, realtime, and network hooks replaced. As the only broker and
  beside a second broker, it verifies historical Cash and Equity across mixed
  USD, HKD, and CNH component dates and a same-day currency exchange, current
  Holdings Cash, the Overview Cash and Equity points, unchanged holdings and
  market value, and a legacy-marker USD Savings row anchoring the replay.
  Pending BUY and SELL cases include a later HSBC row, USD-only cash, HKD/CNH
  balances before and after independent snapshot dates, a different replay and
  snapshot foreign balance, and settlement conservation. They require signed
  pending cash exactly once and preserve authoritative current Holdings and
  the final Overview endpoint. The history projection suite also pins the
  minimal USD 100, HKD 780 at 7.8, pending sale USD 20 case to USD 220.
  A nonzero foreign snapshot adjustment is checked before, on, and after its
  boundary for both sides, including sequential-buy preservation and a future
  anchor that must not affect an earlier history row.
- `tests/python/services/test_schwab_provisional_reconciliation.py` uses the
  existing isolated import factories for BUY and SELL. Same-day Hong Kong/New
  York trades accept an unrelated identical prior-day fill during repeated
  CSV, manual, and other-broker imports. Cross-day cases retain true ambiguity
  checks on both eligible dates, including the March and November daylight-saving
  transitions. Quantity, price, fee, and duplicate-fill revisions still fail.
- `tests/js/investment/test_investment_import_feedback.mjs`: trusted IBKR feedback markup,
  escaped notices, evidence-retention copy, and HSBC transfer-review plurality.
- `tests/python/services/test_investment_import.py` and `tests/python/web/test_more_page.py`: IBKR Trade
  Notifications paste parsing, Beijing-to-New York conversion, synthetic
  position-gap validation, closed-trade aggregation, closed-lot metadata
  retention across CSV/GainsKeeper deduplication, verified realized-component
  tails for partially overlapping closed report intervals, exact Forex P/L
  detail attachment without a second fee deduction, silent cash-section total
  rows, newer date-only cash boundaries that clear stale intraday timestamps,
  authoritative GainsKeeper correction,
  provisional-source pruning, GKX statement metadata, same-origin and CSRF
  rejection, route persistence, and immutable evidence materialization.
  HSBC coverage also verifies that all accepted pasted pages materialize as
  one immutable source bundle, compact row values do not replace exact
  quantity-times-price valuation, visible-order mismatches retain explicit
  partial-history scope, and a broker-export archive can restore only its exact
  SHA-256 subset without concealing the remaining gaps. Cash-only captures
  retain their earliest and latest visible posting dates as evidence-range
  metadata, including correcting legacy one-day metadata when the identical
  evidence bytes are re-imported. Cash-only dividend regressions prove that the
  atomic merge can draw candidate names only from same-account USD orders or
  USD snapshot positions, derive eligible quantity only from order history,
  reject non-USD and missing-currency candidates, and preserve an older explicit
  attribution and its metadata, excludes empty-account, other-account, and
  other-broker decoys, fails closed for two plausible tickers or a local-history
  read error, and remains idempotent.
  `tests/python/web/test_hsbc_cash_only_dividend_route.py` repeats the POST against a
  temporary ledger and temporary dividend parquet, then verifies one persisted
  event and its immutable raw-text evidence. Separate settlement tests require
  both a sell's principal and fee posting, with the fee represented once in
  commission, cash, and realized proceeds. The JavaScript replay suite covers
  settled-net and trade-price verification methods, principal-only and
  already-net amount shapes, missing commission fields, malformed evidence,
  non-HSBC decoys, and a Metrics breakdown with no unexplained reconciliation
  residue.
  Evidence-boundary regressions additionally reject cross-account, cash-type,
  currency, date, source-kind, reference, digest-alias, physical-row, and owner
  amount conflicts; malformed posting containers and fee-row lists cannot
  partially repair an order. Browser replay tests cover strict calendar dates,
  safe integer rows, statement-PDF row aliases, global SHA-plus-row ownership,
  standalone malformed direct cash, owner-wide provisional state, and removal
  of synthetic boundaries when immutable evidence conflicts.
- `tests/python/services/test_zircon_hk_import.py` and `tests/python/web/test_more_page.py`: typed XLSX
  template structure, standard-export archive health, exact named ranges and
  validation ranges through the full selected scope, stable Reference ID and
  FX identity coverage, the 10,000-row boundary, full broker and
  transaction-type round trips, full broker-dropdown coverage, absence of
  Excel-repaired table and
  conditional-formatting parts, 23:00 Hong Kong date-only default,
  Hong Kong-to-New York time conversion, text-date and text-number rejection,
  formula rejection, cash-sign contracts, precise cell diagnostics, read-only
  prevalidation, isolated persistence, and immutable workbook evidence.
- `tests/js/investment/test_investment_realtime.mjs`: poll lifecycle, retry timing, numeric
  parsing, alignment, and green-up/red-down transition contracts.
- `tests/js/investment/test_investment_stock_details.mjs`: Stock-details range, minute,
  session, day-boundary, shared transaction-applier, and static trade-marker
  Glow-raster reuse contracts.
- `tests/js/investment/test_investment_transaction_filters.mjs`: broker, currency, type, and
  canonical date-filter behavior.
- `tests/js/investment/test_investment_transaction_table.mjs`: visible-row selection,
  descending page state, clamping, and ledger-to-page lookup.
- `tests/js/investment/test_investment_layout.mjs`: split-layout measurement and clamp rules.
- `tests/js/investment/test_investment_pagination.mjs`: Node unit tests for fixed five-page Investment pagination chunks and one-page arrow targets.
- `tests/js/investment/test_investment_url_state.mjs`: Node unit tests for canonical Investment
  view, range, broker, table-filter, date, ticker, and pagination query state.
- `tests/js/workspaces/test_workspace_url_state.mjs`: Node unit tests for the shared Workspace
  URL contract, including default omission, exact dates, repeated allocation
  order, backtest parameters, DCA schedule parameters, and legacy aliases.
- `tests/js/workspaces/test_settings_url_state.mjs`: Node unit tests for canonical Settings
  sections, language tabs, pagination, default omission, and legacy aliases.
- `tests/js/shared/test_table_filter_contracts.mjs`: deterministic standard-table measurement, summary-scope, and All / Buy / Sell filter tests.
- `tests/js/shared/test_chart_axis_utils.mjs`: Node unit tests for shared chart tick-index helpers, `readThemeTokens` priority (CSS, explicit fallbacks, `WORTHWARD_APP.theme`, empty string), and safe dynamic logo URL normalization.
- `tests/js/backtest/test_backtest_probability_grid.mjs`, `tests/js/backtest/test_backtest_detail_chart.mjs`, and `tests/js/backtest/test_neural_price_field_presentation.mjs`: deterministic schema and date-key validation for the fixed 20-column tooltip; actual-cell-size minimum-plot-height derivation; independent up-to-12-row clamping by the 50% current-plot cap and the relevant chart boundary; the opt-in complete-row geometry used by the 20-by-24 detail surface; direct-horizon central-95% forecast-envelope domains with bounded recent-history context; a PatchTST-shaped 2% threshold regression requiring at least 14 occupied rows, 215 visible cells, seven cells in every horizon, a fully opaque per-field winner, and a lightest visible cell below 0.01 opacity; adaptive row-price allocation independent of the overview Y scale; stable median point spacing; integer-trading-day slots with a one-day minimum; direct-model separation of spatial day quantization from the one-horizon semantic step; fixed 2 px logical guide-to-first-cell and cell-to-cell gaps for the floating field; equal horizontal and vertical detail gaps that remain positive and never exceed the requested 2 px; 1:1 square geometry; exact price mapping; 4 px hover-cell floor, no-radius transparent matrix, 8 px top, bottom, and trailing padding; nonlinear per-hover opacity normalization; curve-hit plus pin-state contracts; and polyline intersection at the cursor X, including interrupted trading-day gaps. The dedicated Chromium flow uses `NVDA`, checks the adaptive direct-forecast detail domain and transparent matrix without changing Frosted Glass tokens, proves the dynamic Backtest resizer lower bound preserves a real near-midpoint forecastable point at full 12-by-12 density, exercises a real pointer drag with a pinned field, preserves exact content-space mapping through the temporary scroll rail, and verifies tracking, pin, blank-clear, Escape-clear, resize, and narrow-screen behavior. A dedicated `732 by 1,318` Bayesian regression verifies 480 cells, 12 rows on each side, square geometry of at least 12px, 2px gaps, full panel-width plot ownership, complete containment, and zero plot, panel, or document overflow. A separate `1,024 by 900` endpoint regression moves the shared splitter to `End` and proves that the active detail view retains its pre-endpoint cell resolution and remains overflow-free.
- `tests/python/services/test_price_field_market_factors.py`: mocked Longbridge CLI chunking, optional-factor failure isolation, US/HK/SH/SZ/SG market-local trading-day normalization, availability-timestamp bounds (including rejection of report-period-only rows), current Dynamic P/E snapshot date binding without historical backfill, retries, bounded LRU expiry, same-key single-flight, immutable status, and provenance contracts. Backtest page coverage separately verifies that a relative strategy-provider window ends on the ticker's own market-local date. The historical `app.services.bayesian_market_factors` import remains covered only through its compatibility alias.
  The current Bayesian probability-grid assertions supersede historical material checks: the floating field sides are independently bounded by `min(12, floor(50% of current plot height capacity), floor(its chart-boundary distance in complete slots))`, while the contained detail panel renders all 12 rows above and below the anchor and scales the complete 20-by-24 lattice without clipping; the field fixes 20 columns, and actual quantized cell size determines the private dynamic stage minimum passed to the generic resizer. `Metrics` and `Transactions` retain the overview-priority Home endpoint and its one-pixel outer-layout buffer. While `Price Field` is active, the history-priority range reports an effective Home value that matches the protected split geometry; a constrained floating field may expose fewer complete rows through its normal fit calculation, and the splitter may converge to one effective endpoint when the two protected minimums consume all available height. Square cells map through the live Y scale and integer-day width exactly, and the transparent no-radius matrix leaves the curve Canvas range and global Frosted Glass tokens unchanged. The isolated flow seeds a horizontal pan and then traverses immutable pre-pan content coordinates, proving every intermediate curve index remains reachable instead of collapsing to the rightmost point. A left-side hover must keep the last trading day away from the pointer, place the vertical guide on the cursor, place the horizontal guide on the curve intersection, and draw the Price Field to the right of that guide. The shared resizer callback is verified after Chart.js resize, including a real pointer drag with a pinned field when range remains, or endpoint stability when the protected range converges, while the native probability rail is active; the rail keeps its own browser hit area and the resizer remains keyboard-accessible. Desktop and narrow tests permit only true viewport-fit reductions; they never permit distorted cells or fractional bars. The contained detail may reduce both gap axes equally below 2 px when necessary to retain positive square cells.
- `tests/python/infrastructure/test_parallel.py`: bounded worker sizing, deterministic ordered results, spawn-process execution, contiguous batch argument handling, and safe thread fallback for unpicklable CPU tasks.
- `tests/python/strategies/test_price_field_scoring.py`, `tests/python/strategies/test_neural_price_field_scoring.py`, and strategy integration tests: Gaussian CRPS math, causal zero-drift references, equal-horizon aggregation, candidate-equals-reference zero skill, complete 20-horizon and complete eligible-pair headline gates, warmup-inclusive causal context with visible-range outcomes, valid-pair-weighted central intervals, direct-versus-independent distribution parity, summary/export mapping, and the standalone LSTM GA's default validation-only CRPS ranking with incomplete folds rejected. Browser regressions additionally require readable diagnostic geometry, keyboard access to a scrollable Metrics region, and unclipped complete and incomplete evidence in the Backtest share card.
- `tests/python/strategies/test_strategy_bayesian_price_field.py`: `NVDA` default-ticker selection, alphabetical quantitative-factor parameter ordering, daily-model and one-minute-execution capability declarations, executable next-open target alignment, walk-forward no-lookahead for Open, Close, historical P/E, Dynamic P/E, options, and research observations; causal volume-at-price distribution; AR(1) multi-step state evolution; standardized prior scaling; incremental predictive factor evidence; standardized 1–20 day CRPS skill with coverage and calibration evidence; regularized noise-floor calibration; fail-closed research-factor statuses; finite aligned 20-column presentation; integer-trading-day metadata; execution mode; model fingerprint including exclusion of LSTM-only parameters; end-to-end Bayesian compute isolation from LSTM-only parameters; two-decimal threshold form rendering; adaptive Auto CPU/GPU heterogeneous execution; explicit GPU MPS/CUDA selection; whole-run CPU recomputation after GPU failure; bounded CPU worker selection; process-executor reporting; and serial-versus-parallel result equivalence.
- `tests/python/strategies/test_price_field_contract.py`: identity checks prove that Bayesian and LSTM use the same model-neutral factor, target, state, diagnostic, and threshold helpers while retaining separate model modules; the shared payload builder and JavaScript schema allowlist remain aligned.
- `tests/python/strategies/test_strategy_variants.py`: signal-result contracts for the retained kNN, Lorentzian, and SuperTrend strategies, kNN parallel-versus-serial causal prediction equivalence, and future-perturbation invariance before the perturbation boundary.
- `tests/python/strategies/test_strategy_interval_bridge.py`: causal daily-final-bar signal placement, next-session first-minute execution, exchange-local US and HK session mapping, removal of daily-only presentation data from one-minute results, mixed-frequency provenance metadata, and fail-closed missing-session, duplicate-timestamp, out-of-order, or misaligned trading-date behavior.
- `tests/python/web/test_backtest_page.py`: server-rendered interval capabilities, actual-store Period normalization, daily Bayesian model loading during one-minute execution, one-minute-only refresh and read-only-cache contracts, explicit refresh-failure notices, default-off and explicit-on algorithmic stop-loss semantics, pure-price loss-exit behavior, and Simplified or Traditional Chinese stop-loss copy.
- `tests/e2e/critical-flows.spec.mjs`: the Backtest title/result-rail regression uses the annotated 974 by 1,354 desktop geometry to prove that the page-level `Backtest` title and the result-level `Performance` title occupy separate rows. `tests/e2e/backtest/backtest-title-alignment.spec.mjs` extends that contract across 390, 600, 687, 767, 768, 897, 900, 901, 1,021, and 1,276 px widths: the primary title shares the sidebar and theme control centerline at every width, the compact result title remains below it, and both states of the Backtest-parameter overlay keep its second left control on the same axis without obscuring the title. The Backtest control regression uses the exact 972 by 820 desktop geometry to prove that strategy parameters remain below Strategy, the complete controls surface owns vertical scrolling, and the final private parameter remains reachable. It then verifies natural page flow and no horizontal overflow at 390 by 844. The shared `Show trade details` regression verifies the default-off state, real switch transitions, price-subplot expansion with a retained time axis, hidden equity comparison, disabled Transactions option, URL-only display persistence, and the same contract after entering DCA. A separate interval regression selects `1 year`, restores `1m`, proves the smart fallback to the final available Period option, and verifies that `Allow algorithmic stop-loss exits` is disabled by default. Mocked-presence regressions verify repeated ticker parameters, all-required-ticker `1m` gating, intersected Period lists, and that a delayed older response cannot override the latest ordered ticker snapshot.
- `tests/e2e/backtest/backtest-strategy-params-memory.spec.mjs`: the Backtest strategy-parameter memory regression verifies browser-local persistence across reloads, strategy-scoped values for Grid Trading and DCA, and explicit URL parameters taking precedence without changing the remembered value. Its 751 by 912 iPad-width case proves that the default-collapsed parameter overlay does not consume result width, uses the registered 900 px sidebar breakpoint and 44 px touch target, aligns the collapsed global toggle equally from the top and left, presents 36 px tokenized workspace destinations, keeps the full-viewport dismissal target transparent and rectangular, hides the parameter toggle while global navigation is open, remains within safe viewport insets, scrolls vertically, closes by Escape, and preserves focus; desktop resizing restores the 312 px in-grid controls column. Its Leveraged Rotation case reproduces the annotated 1,023 by 1,404 layout; verifies the selectable and intrinsically sized Return window, dynamic current-ticker range labels, generic causal trigger labels, zero-bottom-padding custom groups, token-derived 30 px bar shells, 15 px asset/cash names, 11 px values, centered interior and edge-aligned endpoint labels, two-decimal percentage controls, token-correct primary/leveraged/cash segments, integer-share-backed cash, and collision-free labels after compact resizing; proves the left allocation boundary transfers only between primary and leveraged while the right boundary transfers only between leveraged and cash; and checks that Style tokens renders the shared distribution and limit variants from the same foundation token family.
- `tests/e2e/backtest/lstm-price-field.spec.mjs`, `tests/e2e/backtest/frontier-price-field.spec.mjs`, and `tests/e2e/backtest/shared-backtest-controls.spec.mjs`: LSTM regressions verify that Compute backend is the first training field, action-body padding is 4px inline and zero at the bottom, history entries have zero padding, factor-group titles report checked counts, and training-only backend/factor drafts reach Start training without a form submit, URL mutation, or current-chart recalculation. The intercepted request must contain the exact selected factors and parameters. Protocol v3 disables the action against both a stale pre-exact-training service and a malformed protocol response. Exact-run history verifies its accuracy badge and saved configuration replay; genetic-mode history separately verifies its CRPS badge, named objective, 10-hour budget, and baseline label. `tests/python/services/test_lstm_training.py` owns the service-level robust representative replay assertion, including the fixed seed-42 configuration. The iTransformer, TiDE, ModernTCN, and TFT regressions reproduce the annotated 1,023px desktop geometry at a 1% display threshold, require all 20 direct horizons in both surfaces while spatial quantization exceeds one day, reconcile every overlapping hover cell with its detail probability, and verify that the selected near-horizon Gaussian is narrower than horizon 20. ModernTCN additionally uses the reported QQQ two-year route with trade details visible at 1,023 by 1,580. A deterministic distribution test separately verifies that a centered fixed price band receives more mass from the narrower marginal; E2E does not misuse one boundary-dependent cell as a monotonic confidence score.
- `tests/js/backtest/test_backtest_interval_sync_contract.mjs`: deterministic browser-state helper coverage verifies complete required-ticker snapshots, ordered Period intersections, strategy-declared interval capability, and monotonic stale-response rejection before state mutation.
- `tests/python/web/test_form_parsing.py`: pure workspace query parsing, slot-preserving
  numbered and repeated portfolio allocation, weight, and navigation contracts.
- `tests/python/web/test_portfolio_workspace.py`: mocked Portfolio route coverage for
  unique missing-data replacement, positional dataset/allocation binding, and
  legacy numbered share slots without production market or settings writes.
- `tests/js/workspaces/test_portfolio_preview.mjs` and
  `tests/e2e/workspaces/portfolio-allocation.spec.mjs`: share-value normalization from
  aligned opening prices and a Chromium check that the donut changes before
  the scheduled server round-trip.
- `tests/python/web/test_settings_url_state.py`: Flask route redirects and server-rendered
  Settings tab state for canonical and legacy URLs.
- `tests/python/core/test_investment_settings.py`: isolated persistence and normalization
  tests for the Settings Investment cost-basis preference.
- `tests/python/web/test_web_market_history.py`: extracted, read-only local-history date, exchange-local trading-date, exact-range slicing, and supported-period helpers.
- `tests/python/web/test_web_strategy_forms.py`: pure authoritative strategy grouping,
  unique category membership, field-schema, injected factory, and categorized
  Settings catalog presentation contracts.
- `tests/python/services/test_live_trading_orders.py`: PIN-session-or-token authorization,
  stable API failures, mocked Longbridge account readers, and order-validation
  contracts without a broker request or order.
- `tests/python/web/test_web_token_registry.py`: foundation-default drift, canonical
  material references, globally unique Style token registry names, and pure
  Settings design-token builder inputs.
- `tests/python/infrastructure/test_broker_market_data.py`: Longbridge normalization, CLI and SDK
  candlestick adapters, fail-closed one-minute cache freshness and completeness,
  isolated refresh/status paths, and the absence of the retired IBKR Client
  Portal transport.
- `tests/python/services/test_investment_record_basics.py`: shared import decimal and normalized-view accounting invariants.
- `tests/python/services/test_investment_import_registry.py`: parser registration, duplicate and
  unknown-format rejection, payload validation, idempotent commit, atomic
  persistence, and readback boundaries.
- `tests/python/strategies/test_strategy_variants.py`: behavior contracts for every formerly
  low-coverage alternative strategy without asserting implementation trivia.
- `tests/python/infrastructure/test_investment_ticker_lineage.py`, `tests/python/services/test_logos.py`, and
  Investment Playwright coverage: standard-name fallbacks, bare-US alias
  placeholders, yfinance symbol-only profile responses, and rendered Holdings
  identity labels.
- Ticker-format regressions assert that canonical persistence and presentation
  use bare US symbols, retain `.HK`, `.SH`, and `.SZ` market suffixes, and
  restrict Longbridge's `.US` and Yahoo's `.SS` spellings to their adapter
  boundaries.
- `tests/e2e/`: Playwright browser tests and inert fixtures.
  Holdings coverage also verifies that an internal subaccount bridge cannot
  reduce the actual aggregate Cash, Cash equivalents, or Total equity.
  HSBC pending-sell coverage verifies that dated cash boundaries do not create
  a false one-day equity loss; overlapping matched buy settlements verify that
  one boundary cannot clear another transaction's payable. The History
  regression also proves that pasted cash rows follow ascending ledger sequence
  while newest-first CSV rows normalize into chronological replay, a
  bound-transfer predecessor advances without delaying its receipt, a
  ledger-older or sequence-incomparable same-day cash row cannot clear a newer
  settlement boundary, and a USD settlement correction retains both foreign
  cash and a second USD cash subaccount even when the corrected scope's raw
  balance is zero.
  Internal-transfer coverage verifies both historical bridge continuity and
  current Holdings equality.
  It also verifies that the fixed summary's realtime Today's net P&L can be
  positive while Cumulative P&L remains negative, and that both update after
  a quote poll; the same assertion covers all duplicated fixed and scrollable
  Holdings row layers.

All test sources must be committed to Git. Do not add `tests/` back to
`.gitignore`.

## Browser test isolation

Playwright starts a dedicated app server on `127.0.0.1:8699` through
`scripts/run_e2e_app.sh`. The launcher copies only Git-tracked bundled logo
assets that still exist in the working tree, then builds fixed daily,
one-minute, profile, and market-cap fixtures inside
`test-results/runtime-store`. It points the market store, settings store, and
`WORTHWARD_COMPUTE_ROOT` at that isolated runtime, overriding any inherited
compute root, and disables remote market access for the process. The test-only
app entrypoint supplies explicit disabled results for the external Network
self-check probes. Both LSTM and
neural Price Field training histories therefore stay outside the user's compute
workspace. Browser checks
therefore use the same deterministic history on local machines and clean GitHub
runners without reading or copying production Parquet stores. Normal manual
launches remain unchanged. The `npm run test:e2e` wrapper removes the isolated
runtime copy after Playwright exits, including failed test runs.

Pure layout tests intercept asynchronous training history with a stable empty
response before navigation. Training-history lifecycle tests own their separate
fixtures; a delayed history response must not alter a layout test's baseline.
`tests/python/tooling/test_e2e_locking.py` executes the real launcher against isolated probes,
verifies all three roots at seeding and application startup, and checks that
cleanup preserves an unrelated inherited compute directory byte-for-byte.

When remote access is disabled, both Price Field strategies load their daily
OHLCV model input from that existing local store and mark Longbridge-only
factors unavailable. This keeps the Backtest renderer deterministic without
enabling network access or inventing market data in CI.

Only one browser suite may own port `8699` at a time. Always start it through
`./scripts/test_e2e.sh` or through `./scripts/check.sh`; a direct
`npx playwright test` invocation is rejected. The wrapper acquires a host-level
`fcntl` lock scoped to the current macOS user and port `8699`, so separate Git
worktrees cannot clean or replace one another's isolated runtime. A competing
runner exits with status `73` before changing any E2E files. Process listings
and port checks are useful diagnostics, but they are not a substitute for this
lock.

Investment-import E2E verifies broker selection, file readiness, submit
enablement, and Zircon (HK) prevalidation. Tests that click Submit intercept and
fulfill the write request in Playwright; no browser import request reaches the
isolated backend, much less the user's investment store. The HSBC invalid-paste
case keeps the import modal open and proves that the portaled error banner has a
higher computed layer, remains inside the viewport, and owns its center-point
paint hit.

The generic manual-workbook unit suite verifies paired currency conversions:
exactly two Forex trade component rows must share broker, account, timestamp,
and Reference ID; currencies must differ; and Amount signs must identify one
sold and one acquired leg. It also verifies that a later workbook corrects both
currency-scoped legs without collapsing the pair.

Investment Markdown export E2E tests must observe the downloaded file and assert its semantic column labels, declared filter scope, and filtered row/date-range alignment. Verifying only that the export button is present is insufficient.

## Python settings-store isolation

The root pytest bootstrap assigns `WORTHWARD_SETTINGS_STORE_DIR` to one
process-scoped temporary directory before importing the Flask application.
This applies whether tests run through `scripts/test.sh`, `scripts/check.sh`,
or a direct root-level pytest invocation. Module-level transaction-cache,
ticker-usage, and strategy-usage paths therefore cannot resolve into the
user's production `settings_store`. Pytest removes the temporary directory at
the end of the session, including after test failures.

## Market persistence test isolation

Market-data freshness regressions patch both daily and intraday store path
resolvers into per-test temporary directories. They never replace a real QQQ or
DRAM parquet file and then attempt to restore it. This keeps the user's running
application from racing with pytest and makes repeated full-suite coverage
measurements deterministic.

Longbridge one-minute-store tests also prove that an unreadable existing cache,
including a cache that becomes unreadable while a refresh is in flight, raises
without calling the atomic parquet writer. The Bayesian Backtest path refreshes
only the one-minute cache and reports a failed refresh before using an existing
cache through the read-only loader. Tests compare the isolated file's exact
bytes before and after the attempt and compare valid cached frames with
`pd.testing.assert_frame_equal`.

Flask integration tests that exercise investment import or transaction loading patch both `INVESTMENT_STORE_PATH` and `INVESTMENT_TRANSACTIONS_CACHE_PATH` to a per-test temporary directory. A regression assertion compares the real parquet bytes before and after a synthetic IBKR import.

## Yahoo transport isolation

Yahoo transport unit tests never contact Yahoo, a corporate proxy, or any other
remote endpoint. Temporary PEM files and mocked yfinance downloads cover:

- macOS-style `HTTP_PROXY` and `HTTPS_PROXY` environments with a corporate CA;
- mocked macOS System Roots and System keychain export, caching, and fallback;
- immediate system-CA detection bypass on non-macOS platforms;
- direct-connect environments with all proxy and corporate CA variables absent;
- environment-variable precedence over `[network].yahoo_ca_pem`;
- fail-closed handling for missing or malformed enterprise CA files;
- certifi public roots remaining present in the combined CA bundle;
- `verify=True` as the unconfigured default;
- reuse of one shared curl_cffi session by the yfinance fallback;
- global 5-minute initial Yahoo rate-limit cooldown with bounded exponential
  backoff through 30 minutes, including a no-transport assertion while paused;
- one batched Investment quote request per minute, with one rotating individual
  recovery ticker rather than per-ticker polling fan-out;
- reuse of one proxy-aware, verified urllib opener by Yahoo Chart, logo, and
  Network self-check requests without changing broker or SMTP transports;
- actionable certificate-failure diagnostics without credentials or query
  secrets leaking into error messages.

These tests must remain offline and must never replace certificate verification
with `verify=False`, an unverified SSL context, or a process-wide TLS patch.

## Longbridge realtime quote contract

- Current CLI OAuth and supported SDK response shapes are covered without
  making a real broker request.
- An untimed regular-session CLI quote requires a timestamped trade lookup
  or a verified provider fallback. Neither receipt time nor the trading date
  supplies an observation time.
- Provider timestamps are converted to New York display time before reaching
  the Investment frontend.
- Overnight, pre-market, regular, and post-market selection, transport failure,
  non-US and off-session short circuits, per-ticker yfinance fallback, and mixed
  provider provenance are deterministic regressions.
- Overnight regressions preserve the next NYSE trading date across the 20:00
  boundary and reject Friday and Saturday evening windows. A zero-volume
  Longbridge reset cannot displace a timestamped post-market observation.
  A live marker requires a verified, current observation from a supported
  source.
- Holdings browser checks cross the Sunday open while a secondary response
  is pending. Verify the live row and aggregate value, the last available
  state on failure, and recovery after a cached page is restored. Prices
  also rechecks the session on restoration while a history request is pending.
- Browser coverage verifies the actual loaded `stock-details.js` resource URL
  and module version, preventing a stale cache key from passing source-only
  assertions.

## Writing new tests

- Use canonical routes, not compatibility aliases.
- Import reusable doubles from `tests.factories.market`.
- Accept forward-compatible keyword arguments in service doubles when the production function has optional policy parameters.
- Prefer behavior assertions over cache-busting version literals or exact full HTML fragments.
- For ledger behavior, assert both the transaction result and the reconciliation invariant.
