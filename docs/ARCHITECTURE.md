# Architecture guide

Documentation version: `v1.158.1`

## Canonical SQLite persistence

The [local storage contract](LOCAL_SQLITE.md) owns all active structured
runtime databases, including market history, profiles, FX, settings, compute
state, and separate investment/credit-card ledgers. Typed market frames use
checksummed Arrow column blocks in SQLite; JSON-compatible state and ordered
events retain their complete values and occurrence order. The
[investment contract](INVESTMENT_SQLITE.md) owns its specialized compressed
transaction blocks and complete source manifests.

Migration is explicit, source-preserving, verified on readback, and atomic per
database. A canonical database never falls back to an older shadow file after
an error. The transaction cache binds both canonical-ledger and private-evidence
fingerprints, captures them before projection, and checks them before cache
publication. Existing broker accounting, unknowns, source authority, and order
authorization retain their independent contracts.

## HSBC debit-card cashback boundary

Supported HSBC bank-cash evidence classifies standard `CASH REBATE 0055`
credits, the negative `CASH REBATE REV 0055` reversal, and the named
`REFUND P HSBCPCLOTRANSIT` and `REFUND P MEITUAN REBATE` campaign credits as
`cash_reward`. The classifier requires the HSBC cash source, account type,
currency, description, and amount direction to agree. USD, HKD, and offshore
RMB accounts retain their native currency and existing currency aliases.
Unknown merchant refunds, unrelated rebates, and KOL records are excluded.

Import normalization and replay identity use the supported economic category
rather than an old interest/deposit/withdrawal label, so reimporting verified
legacy cashback does not create another transaction. The browser applies the
same recognition in memory to existing saved rows. Neither this compatibility
path nor opening Metrics writes or migrates the production ledger.

Bank cashback keeps its signed cash amount, is excluded from external funding,
and contributes to realized P&L exactly once. Its ordinary and campaign totals
are disclosed separately by native currency in Rewards; they remain separate
from KOL income and credit-card RewardCash attribution. Income
conversion uses each ledger date's FX. Missing conversion evidence keeps native
amounts and ledger navigation available while the converted Rewards and affected
P&L totals remain unavailable. Reversal classification never proves a link to
one particular purchase or campaign.

## HSBC credit-card boundary

The first HSBC Copy/paste account-page field recognizes credit-card pages
and automatically runs a read-only preview before explicit import. It owns a separate local
`credit_cards.sqlite3` ledger under the configured settings directory. Its dedicated preview, import, and
read routes are `/api/credit-cards/hsbc/preview`,
`/api/credit-cards/hsbc/import`, and `/api/credit-cards/hsbc`. POST routes use
the existing same-origin session CSRF boundary. Preview is read-only; commit
reparses the supplied source and serializes atomic replacement and readback
under one ledger lock. Neither route uses the investment commit, valuation,
or investment-cache pipeline. Preview performs no market-data reads. A
successful import builds its Rewards response from locally cached dated FX
only; it must not fetch market data after saving the card ledger or delay the
save response for a remote exchange-rate request. Missing local FX preserves
native HKD rewards and leaves their converted value unavailable.

The parser accepts complete English HKD credit-card account pages. It retains
the source text and SHA-256 digest, uses the full normalized account number's
digest for account scope, and exposes only the last four digits in browser
responses. Duplicated account-number accessibility text is normalized before
identity construction. Purchases, repayments, RewardCash offsets, and
explicitly labeled rebates retain distinct kinds. Pending authorizations have
no posted liability delta. Posted repayments, RewardCash offsets, and rebates
reduce card liability. Recording the funding-account debit requires evidence
from that account. Unknown descriptions or incomplete rows fail closed when
copied text does not preserve a reliable amount direction.

Transaction identity includes account, card, transaction date, normalized
description, kind, currency, amount, and occurrence. Status does not change
same-date identity. Pending-to-posted reconciliation consumes an exact
same-date identity once and never demotes a posted record on an older replay.
If an otherwise matching posted row shows a transaction date one to seven
days after the pending row's transaction date, the import requires review. This check also
covers pending and posted records within one initial capture. The separately
displayed HSBC `Post date` is retained as evidence when available. The ledger
retains pending rows that disappear from later captures. Snapshots preserve the
bank's balance, amount due, minimum payment, due date, and rewards as independent
fields. Capture order is not a bank-issued balance as-of time,
and the last visible transaction date must not be assigned to the balance.
Reads reparse hash-verified source text and compare account ownership, capture
snapshots, transaction identities, and amounts with the stored structures.

The product-specific UI reuses existing controls and table primitives without
changing shared typography or layout contracts. Editing the text or switching
the import mode invalidates a preview; reading saved records cannot enable an
import. A successful import displays the card ledger's persisted readback.

The local maintenance entrypoint `scripts/reconcile_hsbc_credit_card.py` accepts
English HSBC Red statement PDFs and posted HKD transaction CSVs through
`preview_hsbc_credit_card_files` and `commit_hsbc_credit_card_files`. The bundle
commits atomically under the same card-ledger lock. Each file retains its raw
bytes, SHA-256 digest, parser version, extracted text, and extracted-text
digest. Reads reparse the original bytes. CSV account ownership is explicitly
bound to a full account identity proven by retained non-CSV evidence. The
browser continues to accept only complete account-page text.

Statement transaction date and posting date remain separate. Each statement
must reconcile its opening balance and transaction liability deltas to its
signed closing balance, including `CR` credit balances. RewardCash opening,
earned, adjusted, redeemed, and closing amounts must also reconcile. These
dated statement facts do not replace the selected webpage snapshot; CSVs
have no balance snapshot. Cross-source matching preserves source-row aliases
and occurrence multiplicity while normalizing the bank's explicit repayment,
Apple Pay, sales, RewardCash, and rebate labels. Statement rebates require
both the bank's rebate label and its printed credit marker. Their original
currency and amount remain separate from the HKD liability change. Previously
retained files continue to use their recorded parser version. Ambiguous matches
fail closed.

The investment transactions GET adds a fresh, privacy-safe
`credit_card_rewards` disclosure after reading its investment cache. This
object remains outside the persisted investment cache and investment
transaction collection. It includes posted RewardCash redemption offsets and
verified posted rebates. Statements retain earned and closing balances as
balance evidence. FX history is nested in the disclosure and merged into a
local conversion timeline without changing the investment transaction FX
timeline. Every card row uses its own activity date's FX and deduplicates by
its retained identity.

Holdings `Rewards` combines investment-ledger coupon, cash, and KOL rewards
with the card amount. HSBC and All Metrics include the card amount in `Rewards`
while retaining KOL as a separate metric. Other broker scopes exclude card
rewards. The card contribution enters current realized and cumulative P&L
once, without changing the original investment benefit fields. Historical
P&L passes an explicit `asOfDate` and includes only card rows on or before
that date. Later redemptions cannot alter an earlier point. Missing card or
dated FX evidence leaves native HKD detail visible and makes affected converted
rewards and P&L totals unavailable instead of showing a partial total.

The Holdings Rewards row expands into independently converted coupon, cash,
debit-card rebate, KOL, credit-card RewardCash, and supplied credit-card rebate
categories. Each category retains its signed native-currency totals and
activity-date FX; missing FX leaves that category unavailable while preserving
known categories. Live valuation and card-disclosure refreshes preserve the
expanded state and update the same category data without adding income twice.

The card ledger remains independent: its activity never becomes an investment
cash transaction or investment ledger navigation target. Card rewards do not
change investment cash, NAV, positions, or the asset-value curve. A successful
card import replaces only the fresh disclosure and immediately refreshes
Holdings, Metrics, and the Overview current and historical P&L caches from
existing investment data. A failed or stale import preserves the previous
disclosure and derived views; no investment reload or write is required.

## Import evidence and replay audit boundaries

An incremental merge preserves execution multiplicity. Cross-source economic
matches consume one existing occurrence per incoming occurrence; immutable
source identifiers still make repeated imports idempotent. Rebuilding an
already merged ledger does not collapse surplus economic matches. Currency
conversion legs retain their occurrence counts, and Longbridge HK money-market
cash movements use economic fields rather than their position in a newest-first
capture. IBKR GainsKeeper coverage is the union of each matching source
artifact's explicit reporting interval, never the span between unrelated files.
Closed-lot details match one execution using its source timestamp; ambiguous
per-fill attribution remains unavailable while the authoritative report total
survives. A conflicting closed-lot timestamp cannot consume another CSV
occurrence while partial GainsKeeper files arrive; already attributed executions
remain part of ambiguity checks on repeated imports. Position-derived grants
are replaced and reconciled only within their
broker/account scope.

Broker parsers preserve explicit execution evidence. Schwab cash transfers use
the cash action's direction, reinvestment rows retain their shares and basis,
and amount reconciliation bounds rounding by the exported price's precision
while preserving the broker's stated net cash and fees.
Longbridge order summaries require matched fills before partial-order amounts
can become cash; conflicting or ambiguous fill matches remain unresolved.
Futu execution identities include market-qualified and fractional-share values,
Tiger keeps its stated settlement date, and standardized Zircon exports preserve
midnight as an explicit second-precision timestamp. IBKR file selection chooses
one latest coherent dated balance boundary and combines immutable trade IDs
with dated execution fields and occurrence counts while preserving the original memo.

An unsigned oldest HSBC cash row without a preceding balance or explicit
direction does not establish a deposit. It stays out of financial transactions
with a warning while its dated ending balance remains evidence. Later history
can establish its direction. Reparsing persisted captures requires their exact
saved source bytes; missing evidence does not authorize guessed restoration.
Cash components retain their own dates and authoritative zero balances.

HSBC NET bank postings establish a currency conversion when two uniquely
matched, evidenced rows share the complete reference, HSBC account, and posted
date, and show opposite signs in different native currencies. The merge
keeps each signed amount and running balance in its own cash ledger and treats
the pair as a conversion for funding attribution. A lone or ambiguous row
keeps its ordinary cash classification. Confirmed manual transfer bindings
retain priority.

Transfer bindings preserve historical source identities through evidenced
one-to-one reexports. Unresolved historical choices remain reviewable and cannot
reserve a counterpart against a newly reviewed valid pair. Source-account
attributions likewise remain stored when their receipt becomes ambiguous, but
have no active accounting effect until uniquely resolved. One security
transfer-out cannot evidence multiple receipts or be reused after a manual
binding. The omitted-currency IBKR funding exception remains limited to an
explicitly selected CNH/CNY/RMB bank leg; unsupported currencies cannot pass by
comparing equal nominal amounts. Transaction-day FX affects candidate ranking,
not an invented broker confirmation.

Investment cache publication binds the payload to the ledger fingerprint read
under the ledger lock and rechecks that fingerprint before writing the cache.
Cache hits require the same eligible price and FX files. A closed position
without a local price file retains its missing-price warning and unavailable
valuations in the cache. Adding the file invalidates the cached response.
Open-position gaps, temporary price errors and missing FX remain retryable.
SQLite decoding verifies the ordered payload and checksums; explicit legacy Parquet
reads still reject malformed JSON cells. Empty transaction lists remain empty.
Explicit migration holds compatible source and canonical-ledger locks and
cannot overwrite an existing conflicting target or a concurrent commit. Cache schema changes invalidate older derived payloads without rewriting
financial records.

Authoritative native-currency zero balances survive normalization and replay.
Cash value, source, currency map, and as-of fields travel as one selected
boundary. A newer currency component cannot inherit an older scalar's date;
multiple accounts retain separate broker snapshots. Disjoint performance
reporting windows never assert coverage across missing weekdays. Missing dated
FX remains unavailable; a later quote cannot fill an earlier date, and a
statement conversion quote is eligible only on its explicitly evidenced date.

## Shared loading indicator

`loading-indicator.js` owns the opt-in determinate adapter for the existing
`loading.spinner.svg` waiting indicator. `determinate: false` remains the default
and preserves the fixed, rotating SVG. Only boolean `true` accepts measured
progress: the 0% foreground is one perfect round dot at twelve o'clock, 75%
reproduces the original rounded arc, and 100% is a seamless ring. Numeric values
are finite and bounded to 0–100. The adapter owns progressbar semantics and removes
its SVG and accessibility state when a shared modal is reused.

The initial Holdings load trials four counted completion steps: validate the
response, finish supporting history lookups, compose the replay model, and apply
the view. The displayed fraction is completed steps, not elapsed time or predicted
duration. A blocked server remains at 0%; each awaited step advances only after it
finishes. The final ring is painted after the view is applied and before dismissal.
Failure, cancellation, and superseded loads cannot signal completion. Other
Investment loads retain the default waiting indicator. The catalog switch and
range preview only local DOM state and never submit or persist sample progress.

## Source package organization

Implementation modules are grouped by domain within the existing architectural
layers. Folder depth expresses ownership; it does not introduce another service
abstraction or a runtime plugin loader.

| Package | Responsibility |
| --- | --- |
| `app/core/preferences/` | Persisted settings and their shared storage primitives |
| `app/core/markets/` | Dependency-neutral ticker identity, calendars, and sessions |
| `app/services/market/` | Market data, freshness, capitalization, and logo services |
| `app/services/analysis/` | Comparison, DCA, display projections, and range options |
| `app/services/research/` | Training managers, model-neutral factors, and tuning |
| `app/services/investment/` | Investment record primitives and live-trading services |
| `app/services/investment/importing/` | Shared import support, broker adapters, and merge rules |
| `app/services/investment/importing/brokers/` | Broker parsers, with HSBC and IBKR subpackages |
| `app/services/investment/importing/merge/` | Merge operations, identity, and reconciliation |
| `app/web/runtime_domains/` | Explicit context factories; investment and workspace subpackages own their flows |
| `app/web/presentation/` | Token registries, style-token rows, table columns, and strategy forms |
| `strategies/price_field/` | Reusable Price Field contracts, pipelines, scoring, direct-horizon plumbing, and compute |
| `strategies/price_field/neural/` | Neural input, model, runtime, registry, and scoring implementations |
| `strategies/price_field/econometric/` | Econometric location, scale, and CRPS Learning models and their strategy adapter |

New package initializers are dependency-light and do not eagerly re-export their
children. Static imports follow the existing inward dependency direction.
`app/services/investment_import.py` retains its established facade and deferred
patch seams. `app/services/bayesian_market_factors.py` retains object identity
with the canonical research factor module. `app/web/runtime.py` remains the
public `WebRuntime` facade. Internal callers use the owning package directly;
there is no parallel set of legacy leaf-module wrappers.

The strategy discovery boundary under `strategies/algorithms/`, public command
paths under `scripts/`, and browser asset URLs remain stable. Static images,
SVGs, and other media assets are outside code-package organization. Source-path
attestation manifests and subprocess working directories use the relocated
owners while retaining the same checkout root and persistence boundaries.
Strategy discovery accepts public Python module identifiers. Numbered collision
copies such as `strategy_example 2.py` are retained as files but never imported
as registered strategies.

## Reuse and dependency boundaries

Reuse follows the smallest stable contract, not a shared mutable subsystem.
`app/core/markets/identity.py` is the sole ticker-suffix and market-timezone
authority. Its contract keeps Warsaw (`.WA`) in the European family while
distinguishing Istanbul (`.IS`) and Buenos Aires (`.BA`) from the Paris and
Mexico City timezones. Services and broker adapters may retain compatibility
aliases, but they do not maintain independent suffix tables. Intraday history's
market-date projection belongs to the comparison service; the web history
adapter imports that pure projection rather than being a dependency of strategy
tuning.

`app/core/markets/sessions.py` builds on that identity and is the sole owner of
every supported market family's regular-session definition. Each segment
carries three explicitly separate minutes: `open_minute` is the session opening
boundary and the first included minute bar, `close_minute` is the session
closing boundary and an exclusive endpoint, and `last_bar_minute` is the
timestamp of the last included minute bar and an inclusive endpoint. They are
not interchangeable: Korea, Japan, Euronext, Helsinki, India, Taiwan, Thailand,
and Tel Aviv print a closing-auction bar stamped on the boundary minute itself,
so their `last_bar_minute` equals `close_minute`, while Hong Kong, the United
States, Australia, and the rest carry `close_minute - 1`. Lunch breaks and
split sessions are separate segments. The module holds no holiday calendar.

Session adapters pick a view instead of restating rules.
`market_session_segments()` returns half-open `[open, close)` windows and
answers "is the continuous session running right now";
`app/web/runtime_domains/comparison.py`'s live-session check uses it.
`market_included_bar_segments()` returns inclusive `[open, last bar]` windows
and answers "does this minute bar belong to the regular session";
`comparisons.py` and `broker_market_data.py`'s candlestick filter use it.

`browser_market_session_config()` serializes that same table, in the canonical
suffix-precedence order, into `worthward_market_sessions` in `base.html`.
`chart-axis-utils.js` reads it as `window.WORTHWARD_MARKET_SESSIONS` and owns
`resolveMarketTimeConfig`, `getTimezoneOffsetMinutes`,
`newYorkWallMsToMarketParts`, and `marketMinuteToNewYorkSerialMinute`. The
browser chart, the SVG exporter, the date controls, and Price comparison's
session axis consume that one projection and keep no private suffix, timezone,
or session table. Price comparison retains only its daylight-saving-aware
timezone abbreviation helper, which is a display concern rather than a market
rule.

Each browser consumer still owns its own bar-edge geometry: `chart.js` plots to the session
`closeMinute` boundary, while the SVG exporter plots to `barEndMinute`, the
exclusive end of the last included minute bar.

`app/infrastructure/compute_jobs.py` owns side-effect-isolated SQLite state,
project-workspace, directory-enumeration, numbering, and admission-lock
primitives. Its lock combines in-process thread exclusion with a host file lock.
LSTM and Price Field managers reuse those mechanics while keeping their distinct
validation, process launch, stop, archive, and result semantics. They must not be
collapsed into a generic worker lifecycle merely because both persist job files.
The shared module never initializes or migrates market, settings, investment, or
broker-evidence stores.

Other narrow reuse seams follow the same rule: runtime network diagnostics own
URL credential and secret-query redaction; the Longbridge SDK adapter owns config
construction across supported package versions; storage owns one row-to-record
adapter per persisted schema; and broker market data owns one OHLCV value/schema
adapter while each transport retains its timestamp, defaulting, session, and
filter behavior.

`app/web/runtime_domains/workspace/context.py` no longer converts the whole runtime context
into a namespace. `app/web/runtime_domains/workspace/dependencies.py` owns that
contract: `WORKSPACE_RUNTIME_DEPENDENCIES` declares exactly the runtime
names the workspace renderer and its request, history, finalize, and response
modules read, `build_workspace_dependencies()` builds a namespace from only
those names and fails loudly on a missing one, and
`tests/python/architecture/test_runtime_workspace_dependencies.py` rejects both an undeclared
dependency and a declared name no module still uses. The remaining domain
factories already bind their dependencies by explicit name at the top of each
builder.

The application package is a dependency-light facade. Importing an inner module
does not construct the Flask runtime or load services, infrastructure, web, or
strategy modules; `create_app()` is the composition boundary. Executable AST
contracts enforce `core/models -> infrastructure -> services -> web` dependency
direction, restrict split route modules to Flask plus `WebRuntime`, and require
the runtime dataclass, builder keywords, and route consumers to remain exactly
aligned.

## Shared Backtest controls and research

Leveraged Rotation exposes two integer-step allocation-limit bars with dynamic ticker labels, primary blue and leveraged magenta tracks, and shared Frosted Glass vertical handle material with the resizer border and standard primary-blue interaction ring and glow. Browser constraints mirror strategy normalization: each minimum is at most its maximum, minimum allocations sum to at most 100%, and each maximum leaves room for the other minimum. Initial allocation remains a separate percentage preview subject to normalization on submission. Coincident or near-coincident handles move into separate vertical lanes without changing their true horizontal percentage positions; labels retain the exact values, including zero. Interior two-line limit labels are centered, while exact 0% and 100% labels align toward their respective track edges. The three bar components consume one foundation-backed allocation-range token family for compact geometry, title/detail type, and the resizer-handle material; Style tokens catalogs the three-segment distribution and two limit-bar variants together. Their custom collapse bodies remove only the trailing block padding. Return window uses intrinsic content width at the value-column edge, while the field-label column remains the sole wrapping region. Generic rotation labels preserve the two causal clocks without embedding the selected ticker symbols: `Enter leveraged: primary drop` uses the selected Return window, while `Rotate back to primary: leveraged gain since entry` starts from the actual leveraged open where the last entry rotation executed. The Return window and entry threshold form one uninterrupted visual group; the divider remains only before the since-entry exit threshold. The price subplot remains a single primary-ticker curve: primary trades keep their execution-price marker, while leveraged-ticker trades use the exact aligned transaction timestamp and the primary close at that timestamp as their display-only marker ordinate. The equity subplot retains the strategy curve and renders two independently calculated all-in references. Each reference buys the maximum integer shares of its own ticker at the first aligned open, carries residual cash, applies that ticker's dividend policy, and marks equity at each aligned close. Both references use the restrained shared muted token and the original one-pixel all-in reference width so the green strategy-equity curve remains visually dominant. Summary alpha and beat-rate metrics continue to use the primary ticker as their benchmark.

`assets/js/app/strategy-controls.js` owns `bindAllocationControls(root, options)`
for both production strategy controls and the Style tokens Allocation range
specimen. One binding synchronizes labels and track segments on input and owns
measured label collision, edge alignment, and close-handle geometry. The catalog
uses illustrative capital of 10,000 and displays proportional cash; production
retains its existing whole-share purchases and residual-cash calculation. The
catalog adapter does not submit forms or persist its demonstration values.

The same strategy is available through `scripts/strategy_tune.py --strategy leveraged-rotation --ticker QQQ --ticker TQQQ`, including JSON fixed parameters, numeric bounds, categorical Return window search, genetic search, and random-forest search. Runs read existing local history and write explicit research outputs, with validation ranking and a separate final holdout. The adapter retains pre-fold observations for return-window warmup while stamping the scored fold's first date as the decision boundary, so a stateful strategy cannot inherit a rotation that the fold-local portfolio never executed. The default ranking is risk-adjusted; `--objective net-return` ranks the two validation folds by their mean net return percentage without changing the disclosed drawdown or allowing holdout data into selection. The result records normalized parameters for reuse in Backtest URLs or subsequent CLI requests.

An all-cash initial allocation is valid when the declared minima permit it. The execution engine requires finite positive opening prices, not an initial purchase; it retains cash until a later permitted signal creates a position, or throughout the backtest when both maxima are zero.

`templates/_collapse.html` and `components/collapse.css` own the shared
`ui-collapse` primitive. The `Collapse` Style tokens sample edits the same
foundation tokens used by all Backtest groups and the Settings strategy-card
branch. Capital and the four return/exit/detail controls live in `Backtest
parameters`. Strategy definitions declare parameter/factor groups and optional
private action slots through `BaseStrategy.get_parameter_sections()`; the web
form builder and one field-grid partial render them without strategy-specific
DOM regrouping. Parameter definitions may also declare a controlling field/value,
content-sized right alignment, and user-facing choice labels that remain separate
from stable submitted values. The generic field-grid adapter owns those behaviors;
strategies do not add page-specific show/hide or width scripts. LSTM declares its training slot; Bayesian declares only model
parameters and shared factors. Changing a standard collapse token updates every
consumer; product branches do not copy the base component. Summary padding is `10px 0`,
so disclosure triangles align with adjacent field labels at every width. The shared modal uses
the standard frosted-glass material directly, without a separate white highlight layer.

The strategy catalog declares `presentation_renderer`. Price Field detection
uses that capability, not a hard-coded strategy-ID list. A model-neutral
`renderer_schema=probability-grid/v1` accompanies each model's own versioned
schema; the browser validates the common schema, renderer, and aligned dates.
Old Bayesian/LSTM payloads remain read-compatible. New models can opt into the
same grid without copying geometry, templates, colors, or hover behavior.

The strategy class metadata is also the only category authority. Backtest and
`/settings/strategies` consume the same grouped catalog, so each enabled strategy
appears exactly once under Baseline, Investment Automation, Technical Analysis,
Machine Learning, Portfolio Rotation, or Price Field Models. The Settings page
adds navigation, category descriptions, capability badges, and strategy-owned
parameter tables without maintaining a second classification list. The Price
Field category is reserved for strategies that use the shared probability-grid
renderer; MACD, SuperTrend AI, and the TradingView-derived Lorentzian classifier
share Technical Analysis, while DCA and Grid Trading share Investment Automation.

`strategies/tuning.py` derives search domains from the same parameter definitions.
Display thresholds, compute backends, and the LSTM seed are not optimized;
explicit fixed values are validated rather than silently clamped. Genetic search
uses elite crossover and mutation. The random-forest method fits a bootstrap
CART ensemble to measured validation scores and chooses proposals by predicted
mean and ensemble spread; it does not invent strategy scores or forecast prices.
Numeric search bounds must be a two-number array, excluding JSON booleans and
numeric strings. Malformed domains fail explicitly rather than being coerced
into a different search range.

`app/services/research/strategy_tuning.py` loads real read-only local OHLC or the
strategy-declared provider once, reserves candidate warmup/factors, and reuses
the canonical single/multi-ticker, grid, rotation, DCA, and interval-bridge engines.
It requires 40 distinct trading dates, uses the first half for warmup, scores
50–65% and 65–80% as chronological expanding validation folds, then evaluates
only the chosen configuration on the last 20%. The default objective is mean
validation return percentage minus half the maximum drawdown percentage; the
explicit net-return objective instead uses mean validation net return percentage.
Final holdout data never ranks candidates. Price-frame fingerprints,
provider/model provenance, fixed configuration, and every evaluation are
recorded outside production stores.
`scripts/strategy_tune.py` persists holdout errors alongside the successful
validation evidence and returns a failing exit code rather than claiming success.

Research adapter v1.1.0 retains loaded pre-range history when constructing each
model prefix; the prefix ends at that fold's final trading date. Warmup rows
initialize indicators/models but never contribute trades or equity to the scored
window. For mixed-frequency execution, pre-range intents are removed before the
daily-to-minute bridge. Prediction eligibility is checked on the scored dates
before bridging, and model provenance survives the bridge. Predictions that exist
only in warmup cannot make an otherwise unavailable validation/holdout eligible.

Research adapter v1.5.0 adds the `crps_skill` objective, which the CLI exposes as
`--objective crps-skill`. It accepts only a strategy whose presentation renderer
is `probability-grid-v1` with daily model and execution intervals, rejects any
other request before provider access, and requires at least 21 sessions in each
scored window. Validation and holdout windows are scored on the session's
frozen, warmup-inclusive inputs, loaded once with every searched numeric
dimension at its upper bound and every searched boolean on, identically for
every candidate: the model receives only that window's rows, while a strategy
that holds a warmup bundle receives a plain copy (`plain_market_bundle()`)
clipped by `clip_price_field_bundle()` at the window's last date, both from
`strategies/price_field/pipeline.py`, and the original bundle is restored
afterward, including after a failure. These entries record `history_basis`
`session-bundle-clipped-at-fold-end` (`SESSION_HISTORY_BASIS`) and no
`backtest_headline_pct`, because they are not an exact-range Backtest of the
fold dates. The score is `complete_distribution_skill()` from
`strategies/backtest.py`, the unrounded headline CRPS skill returned only under
the Backtest's complete-horizon and complete-pair gate; missing evidence fails
the candidate closed.

After the holdout, the CLI calls `ResearchSession.evaluate_full_window()` for
the best parameters. It builds a separate session with those parameters and
`bounds={}`, so the provider loads the requested `--from`..`--to` range exactly
as the Backtest does; the search session and its strategy state are never
touched. A reload whose trading dates differ from the session's raises
`ValueError`. The resulting `full_window` reproduces the exact-range Backtest
headline in every search mode and records `backtest_headline_pct`,
`history_basis` `exact-range-backtest-load` (`BACKTEST_HISTORY_BASIS`), and the
reload's own `data_fingerprint` and `sources`; it is flagged `reporting_only`
and `overlaps_selection_windows`. A failed reload, including an `OSError`, marks
`full_window` and the run `failed_closed` while keeping the selection and
holdout evidence. `--offline` sets `WORTHWARD_REMOTE_MARKET_ACCESS=disabled`
before any provider access, and `--output` inside the configured stores or the
repository's own `market_store/` or `settings_store/` is rejected even when the
store variables are redirected. The guard compares resolved paths and also
filesystem identity (`os.path.samefile()` against the output path and each of its
existing ancestors), so a case-variant spelling on a case-insensitive volume cannot reach a protected
store. The return objectives keep their existing window contract.

The guard lives in `app/services/research/output_guard.py` (v1.0.0):
`is_protected_output()` resolves the output path and checks it with
`is_within()` against `protected_store_roots()`, which reads the configured
market and settings stores and the repository's own `market_store/` and
`settings_store/` from `app.core.config` at call time. `scripts/strategy_tune.py`
v1.3.1 and `scripts/econometric_price_field_research.py` both call it before any
data access; the v1.3.1 extraction preserved the CLI's behavior.

## Shared Price Field evaluation orchestration

`strategies/price_field/scoring.py` owns `evaluate_gaussian_price_field()`, the
model-neutral part of a Gaussian log-return Price Field run. Given per-origin
predictive means, scales, probabilities, and AR(1) return state computed on the
complete causal frame, it joins predictions onto the visible backtest interval,
builds the probabilistic diagnostics from that visible frame, resolves the
visible scoring bounds, scores the causal grid while the hidden warm-up history
stays available to the scorer, stamps the distribution metadata, and converts
the probability column into threshold intent.

Bayesian Price Field and LSTM Price Field both call it and supply their own
column names through `PriceFieldPredictionColumns`. Bayesian posterior
inference, LSTM training, factor selection, and backend scheduling stay
strategy-owned, and the distribution definition is a caller-declared string so a
different forecasting distribution cannot be absorbed silently. The eight neural
adapters and the four econometric adapters use a separate direct-horizon path in
`strategies/price_field/direct_horizon.py`; they are not folded into this
contract.

`strategies/neighbor_indicators.py` is the neutral owner of the observed-bar
validation, explicit numeric parameter checking, and Wilder-smoothed indicators
shared by kNN Machine Learning and Lorentzian Classification. Neither strategy
imports the other's private helpers; both keep `_`-prefixed compatibility
aliases because existing tests address them by those names.

## Price Field startup profiles

The [Price Field default contract](PRICE_FIELD_DEFAULTS.md) owns the promotion
of all 11 frozen NVDA 1d validation selections and the provenance of the four
econometric profiles, which were selected on a 16-ticker panel pre-window rather
than by the NVDA GA. Strategy-owned definitions feed
Backtest, the catalog, and CLI consistently. Eight shared neural profiles also
own their seed and CPU backend defaults and enable selected Market context
factors. Cycle declares a separate Bayesian-field profile rather than inheriting
Bayesian's selected factors. The browser retires only complete records matching
the previous source defaults; custom parameters and explicit URLs retain precedence.
The immutable external study artifacts remain independent of product defaults.

## Direct-horizon neural Price Fields

PatchTST, TSMixer, N-HiTS, TimeXer, iTransformer, TiDE, ModernTCN, and TFT are discovered strategies using
one `NeuralPriceFieldStrategy`, causal input layer, Torch engine, and scorer.
They predict 1–20 session close-return marginals directly and share the existing
renderer through its direct-horizon distribution adapter. The declared
`neural-price-field-v1` capability connects them to one strategy-scoped training
manager and the existing training controller. The [neural research contract](NEURAL_PRICE_FIELD_RESEARCH.md)
owns model evidence, factor timing, probability-score interpretation, runtime
selection, and frozen validation boundaries. Legacy LSTM and Bayesian numerical
contracts remain separate.

The immutable `strategies/price_field/neural/registry.py` catalog owns architecture identity
and bounded research domains. `FrontierPriceFieldStrategy` narrows width defaults
for the four additional architectures while inheriting the complete existing
strategy contract. Their independently implemented cores live in
`strategies/price_field/neural/models.py` and `strategies/price_field/neural/tft.py`; dispatch preserves
the original four model construction paths. A new research process must explicitly
select its strategy group. The coordinator defaults to the original four and can
run CPU-only search, replicated validation, and reporting without creating a GPU
worker. It scales its final-evaluation reserve to the group, backend, and worker
count. Existing frozen experiments retain their own source and protocol version.

`strategies/price_field/direct_horizon.py` owns the plumbing shared by every
direct-horizon Price Field: the `pf_mean_hNN` and `pf_std_hNN` prediction
columns, next-session probability threshold intents from the horizon-1 marginal,
visible-window scoring through `score_neural_price_field()`, direct-horizon
geometry metadata, and the probability-grid presentation. The neural adapter was
refactored onto it in v1.6.1 with byte-identical output.

## Direct-horizon econometric Price Fields

HAR Range, Score-Driven, Rough Volatility, and CRPS Learning are discovered
strategies built on one `EconometricPriceFieldStrategy` in
`strategies/price_field/econometric/strategy.py`. They forecast Gaussian
marginals of `log(Close[t+h] / Close[t])` for `h = 1..20` with numpy-only models:
a shared Bayesian Sharpe-ratio drift (`location.py`), three scale models
(`har.py`, `score_driven.py`, `rough.py`), and a Bernstein Online Aggregation
combiner (`crps_learning.py`), composed in `forecasts.py`. Every row uses bars up
to its own origin only.

The adapter requests the warmup-inclusive Longbridge CLI bundle with every
provider factor switched off, so the only input is daily OHLCV, and sizes the
warmup as `base + ceil(0.08 * base) + 60` bars with
`base = max(fit window + refit interval + FIT_LOOKBACK_BARS, drift window + 252)`
and `FIT_LOOKBACK_BARS = 42 + MEDIAN_WINDOW` (294): 2,560 by default (1,693 for
Score-Driven, whose drift inputs set its base). The lookback covers the longest
target (20), the monthly aggregate (22), and the rolling 252-session variance
floor under the earliest fitted row of the refit block that holds the first
visible origin, so HAR Range and Score-Driven forecasts on the first visible rows
do not depend on the typed start date even where a floor binds, as on zero-range
or illiquid bars and routinely in close-only mode. Adapter v1.0.1 added the
252-bar floor term after the 1 Oct 2026 audit found the earlier 42-bar lookback
(2,287 bars by default) did not cover it; the 8% allowance
covers exchange holidays, which the bundle loader's 7/5 calendar-day conversion
does not count, in holiday-dense calendars such as Hong Kong. It takes the shared
`plain_market_bundle()` helper from the model-neutral
`strategies/price_field/pipeline.py`; `strategies/price_field/neural/inputs.py`
re-exports it for existing callers, and importing the econometric adapter does
not load that neural input module. There is no training slot, capability family,
or compute job; every fit is a deterministic causal re-estimation inside
`compute_signals`, and Backtest does not cache the result.

`compute_signals` passes the session dates with the prices (`PriceArrays.dates`),
so every scale model refits at date-anchored business-day blocks
(`measures.session_refit_origins()`, counted from a fixed 2000-01-03 epoch)
rather than every refit interval from the first loaded row. The `Refit interval`
parameter therefore counts weekdays, and exchange holidays only shorten a block;
pure-array callers
without dates keep the research index grid. HAR Range and Score-Driven forecasts
therefore do not depend on where the loaded history starts once their fit
windows lie inside it, while the frozen Rough Volatility expanding log-variance
mean and CRPS Learning weights still depend slightly on it. The standalone
Score-Driven model passes the first visible origin as
`EconometricSettings.first_origin` and skips fits that serve only hidden warmup
rows, leaving every visible output unchanged. The diagnostics report
`econometric.refit_schedule`, `econometric.first_visible_origin`, and, for the
two start-dependent models, `scale.log_variance_mean` or `scale.learning_state`.

Two factor switches, `use_drift` and `use_intraday_range`, change the model
inputs and appear in the presentation's factor list, where an enabled switch is
`active` when the forecasts use its input at least once and `insufficient`
otherwise. Rows without a complete,
positive 20-horizon forecast are masked, so the Backtest headline gate withholds
skill rather than scoring a partial model. The presentation reuses the
direct-horizon distribution kind with horizon mapping
`direct-estimated-1-through-20`, and the browser keys its direct-horizon
behavior on the distribution kind, so these models render through the same
direct-horizon path as the neural models. The
[econometric research contract](ECONOMETRIC_PRICE_FIELD_RESEARCH.md) owns the
formulas, selection protocol, evidence, and limitations.

`rough.py` v1.1.0 fits the variogram intercept and slope by exact constrained
least squares (`a >= 0`, `b >= rough.MIN_SLOPE`) and keeps only the `yz` and
`r2` proxies and priors that the registered strategies use.

`scripts/econometric_price_field_research.py` (v1.0.0) is the offline
provenance CLI for these models. It imports the registered strategies, the
model modules, and the official `score_neural_price_field` scorer rather than
copies of them, and reads prices only through the research loader
`load_research_history()` after setting `WORTHWARD_REMOTE_MARKET_ACCESS=disabled`.
`--describe` emits the frozen protocol without loading prices; `priors`
re-estimates the stored Rough Volatility and Score-Driven prior constants from
bars before 2016-10-01 and compares them at stored precision without changing
them; `panel` scores the default forecasts on the 16-ticker panel with either
the strategies' date-anchored refit blocks or the research row-index grid,
optionally across spawned worker processes. It writes one JSON file into a new
output directory checked by `output_guard.py` and records the code version and
SHA-256 of every module it used. Neither the web application nor the Backtest
imports it.

## Exact-configuration Web training and CLI-only LSTM GA

The web manager reserves a request before launching the worker. It passes the
exact reservation path with `--prepared-request`; the runner verifies the request
identity and claims it once under its run lock. A reservation alone is not a
previous run needing `--resume`. Existing worker/snapshot/status/checkpoint
artifacts cannot be silently resumed. A stale parent/worker fingerprint fails
with an explicit restart instruction. The manager exposes a bounded startup-log
error for an exited worker without rewriting historical files. This fixes the
former web launch failure caused by mistaking the manager's own request for
prior training work.

The web action snapshots the current ticker, relative or exact range, interval,
capital, return/exit settings, and all private factor/parameter controls. The LSTM form declares Compute backend in the training section and marks that control plus every market-factor switch as a training draft. A draft updates browser-local memory and the subgroup's plain enabled-count suffix, but does not submit or recalculate the current backtest. The canonical URL and chart continue to describe the last applied configuration until the user selects a completed training case; that selection navigates through the saved configuration and performs the recalculation. The manager validates the snapshot before creating a
job and passes the form state to the runner as `--selected-params`, with an
explicit direction diagnostic objective. That selected-configuration path
bypasses GA population generation, crossover, and mutation. Request identity,
launch metadata, and the market snapshot retain the interval. This trainer
supports only `1d`: missing or unsupported frequencies fail before launch,
never silently switching `1m` to daily bars. The market loader receives the
selected configuration and date bounds; provider source metadata and actual
OHLCV observations remain intact. Missing provider data fails closed.
Unavailable historical factor observations are never fabricated; the shared
model's factor-availability rules still apply.

Web-selected exact training allocates at least 180 seconds of completed
optimizer work across eligible causal origins. At each origin, the same weights
and Adam state continue beyond the requested epoch floor until that origin's
budget is met. GPU synchronization is included; loading, progress callbacks, and
artificial waiting are excluded. Auto retains NumPy CPU and skips optional accelerator imports and probes; an explicit GPU request requires PyTorch MPS or CUDA execution and
fails closed on accelerator failure. Explicit CPU remains supported.
The quick interactive Backtest backend policy is unchanged. Results report actual
optimizer steps, compute seconds, engine, and precision. Longer training does not
guarantee better holdout accuracy. SIGTERM/SIGINT cancellation and monotonic
deadlines work on Windows; POSIX also retains its alarm watchdog.

The standalone CLI owns genetic mutation tuning. Without `--selected-params`,
`scripts/lstm_ga_tune.py` defaults to a 36,000-second scheduling budget and the
validation-only, equal-horizon 1–20 day CRPS skill objective against the causal
baseline. `--base-params` may supply a starting configuration while uniform
crossover and mutation vary eligible hyperparameters and available factors. All
20 horizons and every eligible forecast pair must be valid in each fold;
holdout data remains physically absent from model inputs until selection is
frozen. The browser start action never selects this path.

A successful daily LSTM Backtest load records the actual completed inline training
in the same compute-job history. This record contains its actual data fingerprint,
parameters, exact visible dates, device timings, and backtest direction diagnostic;
it is labeled as Backtest training, not a holdout or the manual 180-second job.
No extra worker is launched. Identical data/configuration is deduplicated under the
workspace lock, including reloads and archived records. Replaying a completed
saved case reuses that record only when its full exact configuration matches;
invalid or mismatched identifiers do not suppress genuine recording. Failed or
zero-origin results create no completed entry. Only compute-job metadata is persisted.

Training history is a plain heading followed by button rows, never nested native
disclosures. One row may show monospace details. Exact-training rows use their
measured holdout accuracy badge. A genetic-mode result instead exposes its
mean validation CRPS skill, objective, budget, and submitted baseline when those
fields exist. Clicking a completed exact run restores its submitted configuration;
clicking a completed robust GA result restores the seed-42 member of the selected
cohort. Both restore ticker, original period, exact scored data dates, interval,
capital, return/exit controls, and all private parameters. The requested window remains
separate metadata when listing dates or unavailable sessions shortened the data.
The green check represents configuration equality, not reuse of frozen neural
weights. Session-scoped selection survives reload and polling; any manual edit
detaches it. The selected case's URL retains explicit values and a
`lstm_training_run` identifier rather than eliding defaults. A fresh session
resolves that identifier only against an available, matching saved configuration.
Intermediate form-hydration events do not discard the selection; a user edit
removes both the selection and its URL identifier. Navigation immediately shows
the selected row and a loading status. Old multi-seed aggregates without a complete seed-42 configuration
remain inspectable but are not guessed into selectable cases.

Active progress sits below the intrinsic-width start/stop button, outside history;
the outer training heading shows the shared SVG spinner. Its bar uses the positive
green token only. Terminal jobs have no bar. Rows show ticker, the score appropriate
to their exact-training or genetic mode, and right-aligned
monospace `yymmdd(##)` (UTC start day, chronological sequence per ticker/day).
Archives participate in numbering so deletion never renames surviving rows.
The CSRF-protected delete route moves one inactive, unlocked compute directory
to its workspace's `.deleted/` directory; market/settings stores are untouched.
Protocol version 3 prevents the updated UI from starting jobs through stale
pre-contract services. Activation of cached Python routes requires a user-owned
service restart, never an agent-triggered restart.

## Price Field detail view contract

Bayesian Price Field and LSTM Price Field share one Backtest history `Price Field`
option between `Metrics` and `Transactions` when a valid strategy presentation is
available. Both strategies emit the `probability-grid-v1` renderer payload defined
in `strategies/price_field/contract.py`. The browser uses three shared owners:

- `app/web/static/assets/js/backtest/chart-controller.js` exposes a controller
  factory with `mount(state)`, `update(state)`, and idempotent `destroy()`. It owns
  the synchronized Price/Equity charts, probability DOM, hover/pin/drag state,
  caches, listeners, observers, and scheduled work. Mount replaces the previous
  runtime; update with a different state object remounts, while update without
  new state refreshes layout. `backtest.js` owns workspace preferences, tabs,
  sharing, and controller wiring.
- `app/web/static/assets/js/backtest/probability-grid.js` owns geometry, cells,
  opacity, thresholding, and the pure pin-state reducer.
- `app/web/static/assets/js/backtest/distributions.js` owns probability math.
  Each controller receives an immutable registry whose adapters implement
  `probabilityBetweenPrices(parameters)` and `probabilityAboveAnchor(parameters)`.
  Bayesian and LSTM distribution kinds share the existing Gaussian/AR(1) adapter.
  Extensions are local to a registry and cannot overwrite built-ins. Omitted
  legacy kinds retain Gaussian behavior; explicit unknown kinds do not render a
  field. Invalid adapter probability masses reject the cell set. New distributions
  still need to supply the aligned predictive-series envelope required by v1.

The existing template `app/web/templates/_backtest_probability_field.html` and
shared styles remain common to both strategies. Neither model forks these files.

The model-neutral server-side foundation is
`strategies/price_field/pipeline.py`. It owns the warm-up-inclusive Longbridge
factor bundle request, OHLCV normalization, point-in-time as-of observation
merge, shared factor definitions and transforms, the executable
`Open[t+1] -> Open[t+2]` target, causal AR(1) return state, probabilistic
diagnostics, threshold intent, JSON normalization, and factor-status
presentation. Bayesian retains posterior inference, causal factor selection,
and Bayesian backend scheduling; LSTM retains sequence construction, training,
and its backend policy. Neither strategy is an infrastructure container for
the other.

The underlying read-only Longbridge provider is canonically named
`app/services/research/price_field_market_factors.py` and exposes model-neutral bundle
and cache APIs. `app/services/bayesian_market_factors.py` is only a live
backward-compatible import alias for older callers; the shared pipeline does
not import it.

The Backtest history surface exposes a third `Price Field` option between
`Metrics` and `Transactions` when the active Bayesian or LSTM strategy emits a
valid presentation. Selecting it renders the active model's product-specific
detail panel without replacing either existing view. `app/web/static/assets/js/backtest.js` builds separate
`probability-grid` models from the live Chart.js Y scale: the floating hover
model is clipped to the current Chart.js plot boundaries, while the persistent
detail model rebuilds the complete strategy-owned row lattice around the same
selected origin and scales it into its own viewport. A chart hover changes the
detail panel's selected origin; clearing hover hides only the floating overlay,
so the last valid forecast remains inspectable. Hovering any detail-grid row
shows its exact price interval and the cumulative raw probability mass across
all forecast cells in that row, including cells hidden by the display threshold;
the hovered row carries that summary without changing the status-line layout, and
only the contained detail grid makes those hidden cells hit-testable. With an
available forecast, the detail heading keeps the selected date as the sole
status-line text and omits the redundant `Forecast date` axis title while
retaining the forecast-date ticks. If the selected origin has no model output,
the detail panel remains visible at its normal minimum height, clears the prior
forecast cells, axes, and directional values, and explains that the period is
unavailable for the current model in both the status line and plot area. A
later valid hover restores the forecast without changing the history section's
height.
It intentionally has no price-probability legend: the two-dimensional cell
field is explained by its axes and grid, not by a misleading one-dimensional
color scale. The detail plot, main column, grid viewport, and complete lattice
are separately clipped and contained so the full 20 × 24 geometry cannot paint
outside its owning surface. The detail viewport places normalized higher-price
and lower-price shares at the right end of the horizontal price guide. For each
forecast horizon, divide each direction's complete lattice mass by the total
represented mass, including threshold-hidden cells, then average those shares
equally across nonempty horizons. These are conditional shares within the
represented lattice, not full-distribution directional probabilities. Accessible
labels explain the excluded tails and gaps. The detail heading omits the
longer scope explanation and Cycle of Price Action's separate Bayesian one-step
rise probability; the latter remains in the strategy result and still gates
cycle entries for the next-open to following-open target. Empty distributions show unavailable,
not an invented split. Round the higher share to a hundredth of a percent and
derive the lower label as its exact complement, totaling 100.00%. Individual cell
probabilities, thresholding, and model outputs remain unchanged. The right-aligned
percentage labels use a dedicated 17px value style so they remain
legible beside the guide without changing the grid or axis typography.

The detail panel keeps the renderer's integer-trading-day horizon, fixed 20
columns, 12 rows on each side of the anchor, 2px gaps, opacity mapping, and
square-cell geometry. A cell is green
only when its complete price interval is at or above the selected close; a cell
whose interval crosses the close remains red, so the horizontal guide is never
visually crossed by a green cell. The asymmetric grid is anchored to that guide
instead of being centered as one block, and a detail-viewport resize triggers a
fresh measurement after the surrounding layout settles. Its forecast-date ticks
call the Settings-owned date formatter and use only a small edge-aware tick set
to avoid collisions. Price ticks are derived from the exact cell price intervals
returned by the live scale. This is a Backtest-specific surface; it has no
equivalent in `agenticContext` and therefore remains Pending in the shared
UI synchronization ledger.

The renderer derives a target cell size from the trailing three-month data
density on the current chart. Every other available range reuses that target
when its integer trading-day lattice permits it, choosing the smallest
non-under-sized complete slot when quantization makes an exact match
impossible. Chart boundaries, the 20-column contract, the 4px floor, and the
existing strategy row limits remain authoritative; chart-boundary limits apply
to hover, not to the contained detail surface.

The history surface's shared vertical section-resizer minimum includes the
active detail panel's heading, lattice, and forecast-date axis budget. The
panel derives that budget from the owning container's inline size, while the
detail plot itself stretches across the complete panel content width. It never
publishes a narrower inline width from the available height. While `Price Field`
is active, the shared splitter makes this history minimum authoritative at its
maximum overview endpoint; `Metrics` and `Transactions` continue to prioritize
the overview minimum. This prevents splitter movement from reducing the detail
lattice below the resolution already imposed by its available width. The plot,
panel, and responsive result shell retain zero horizontal and vertical overflow.

The contained detail timeline uses `backtest/detail-chart.js` and
`chart-controller.js`. Its selected date stays at horizontal center, with the
complete square-cell forecast grid on the right and the same number of trading
sessions on the left. The chart frame fits the available width and height without
stretching cells. Unavailable earlier history remains empty; historical prices
outside the forecast price scale are clipped rather than changing cell geometry.
Both halves share one trading-session time scale and one linear price scale.
The axis column and tick positions depend only on the container geometry; hover
changes prices and dates without moving the axis. A fixed status row prevents
text wrapping from changing the plotting frame during hover.
Known dates come from the observed series. Beyond its endpoints, date ticks use
weekday projections, with the assumption available in their tooltip and no
approximation prefix. Historical start, origin, and forecast end remain visible;
intermediate labels are collision-filtered. No future prices are manufactured.

The forecast half also overlays observed prices when later bars already exist.
This read-only SVG layer ends at the earlier of the last real bar or the forecast
horizon. All segments use the same muted gray color and opacity as the crosshair
guides, below the probability grid and with the historical curve's stroke width. Missing prices remain gaps. Observations never alter the
forecast bins, fitting scale, or model inputs. Backtest's overview heading is
"Price and strategy analysis" for both prediction-only and trading analysis.

The contained detail surface reuses the overview price chart's axis typography.
Its Y-axis column has a fixed token-based width; Y ticks and date ticks use the
same Univers Next for HSBC 12px, regular-weight font and 10px line height as Canvas
labels. The centered frame fits the detail container's current dimensions,
including sidebar and resize changes, independently of the overview hover state.

The overview hover surface maps the pointer onto the visible price curve.
Tracking solves automatic overflow pan directly from screen-space pointer X and
static chart dimensions, independently of the previous pan. It then intersects
the settled visible curve and commits the date, lattice, and guides in one
animation frame. The vertical guide follows the cursor during pan as well as
before it; stationary and vertical-only moves cannot advance dates through
scroll feedback. The horizontal guide is the intersection of that vertical line with
the visible polyline, including linear interpolation across interrupted
gaps. The Price Field is drawn to the right of the
vertical guide, with green/up cells above the horizontal guide and
magenta/down cells below it. The vertical guide cannot travel past the
last finite curve point; a pointer over the overflow field stays clamped
to that endpoint instead of walking off the series. Overflow pan is
limited by the same endpoint: the chart may shift left only until the
vertical guide sits on the last trading day. Continued rightward tracking keeps
that endpoint under the cursor. The field origin never shifts away from the
guide merely to fit the viewport. When trailing columns are clipped, pressing
and dragging left pans the plot and forecast together. During the drag, the
cursor still owns the guide and its curve intersection. A four-pixel horizontal
gesture threshold distinguishes dragging from pinning. A curve press keeps its
immediate pin feedback but defers the viewport snap until release, allowing the
same press to become a drag without a jump. Pointer capture stays on the price
canvas so its compatibility click cannot be mistaken for an outside click.
Releasing a drag retains
the viewport, not a pinned date; stationary and vertical-only movement leave it
unchanged. The price-axis paint surface stays fixed, and blue price/date badges
remain visible at the settled intersection. Date badges are inset at the viewport
edges to avoid clipping. The detail panel retains the complete field. Leaving the chart stack
clears both guides and the floating field, except when the pointer enters
the native scroll rail to preserve manual field scrolling.
No Chart.js hover point is drawn for Price Field tracking;
a pinned field snaps back to the non-scrolling chart coordinate system and
returns both guides to its selected data point. Moving into
another chart subplot or leaving the stack still follows the existing
shared-tooltip ownership rules.

Threshold filtering never changes the raw cell probabilities. A finite forecast
whose cells all fall below the selected display threshold keeps its date and
guides and explicitly reports the threshold and largest cell mass in both views.
An empty-looking filtered lattice is not treated as missing training or an
unreachable chart endpoint.

## Holdings P&L display contract

The fixed Holdings summary keeps the cumulative account result separate from
the daily P&L badges shown on other Holdings surfaces:

- `Cumulative P&L` is cumulative realized P&L plus current cumulative
  unrealized P&L. The chart and table sum full-precision amounts before
  rounding their totals for display.
- Current Holdings and Metrics value the same snapshot quantities using one
  quote per canonical ticker and the same valuation date. Eligible live marks
  take precedence. A daily close covering the boundary or latest completed
  session takes precedence over a statement price. A newer dated statement
  mark can supply a missing or stale close. Conflicting same-date statement
  marks cannot win by insertion order. Historical rows require a price
  eligible on that row's date.
- Current market values and unrealized results share market FX across broker
  views. Realized conversions use the posting account's own eligible rates
  and shared market history. A different account's execution cannot change
  the attribution. Historical cash replay retains its dated ledger rates.
- Multiple income and security account types can reference the same position
  reconstruction. Count each reconstructed position basis once, keeping each
  income amount separate. A verified cumulative result without a verified
  timeline retains `latest_only` coverage. Its undated remainder participates
  in the arithmetic check and stays outside the daily map.
- Holdings builds its price index once per loaded close history. One ledger
  replay supplies the initial positions and aggregate metrics. Each live
  quote batch values the table and chart together. Applying URL filters
  precedes the first history table render. Transfer candidate searches use
  booking-day windows, and cash funding uses later same-day credits within
  the same broker, account and currency.
- Holdings shows one Cash amount. A leading `*` marks pending settlement,
  including pending orders whose amounts offset each other. The Cash tooltip
  explains the marker and identifies the contributing broker snapshots.
  Equity includes that displayed cash once and adds eligible interest accrual
  only on the reported date.
- Daily realized and unrealized P&L remain available beneath their respective
  values where those badges are rendered.
- A full liquidation retains the security's realized result for that session in
  both the ticker row and the daily total. Its remaining unrealized exposure is zero.
- Account realized P&L includes reported IBKR Forex gains and losses in the
  All brokers and IBKR scopes. Each account and reported currency contributes
  its authoritative Forex baseline once. A matched Forex P/L Details row
  supplements that baseline when its disposal falls outside the covered
  interval. Historical points admit the accepted baseline on its report date
  and individual details on or after their ledger booking date.
  Conversion notionals, translation adjustments, and fees already included in
  the reported result do not enter this component.
- Posted Schwab margin interest contributes to realized P&L as a signed cash
  expense on its ledger date. Legacy margin-interest rows use the same rule.
- With `All brokers` and `Lowest-cost lots first`, the daily realized badge uses
  the Stock details transactions for a session with a usable
  [Portfolio sale attribution](#data-ownership). It sums the Portfolio amounts
  for qualifying sales, the scoped Stock details amounts for other sales, and
  the session's other realized transactions, such as dividends and withholding.
  A broker-filtered view or a session with no usable Portfolio sale attribution
  uses the reconciled daily result.
- Holdings rows may be rendered in fixed and scrollable DOM layers; realtime
  synchronization must update every matching ticker row in both layers.

These values may have opposite signs. A daily badge must not be used as a
replacement for the cumulative account result.

### Holdings numeric motion

The annotated Unrealized P&L amount and its daily badge opt into the reusable
`animated-number.js` controller. The existing Holdings money formatters and
numeric-display parts remain the display authority; animation never computes
returns or changes quote polling. Other Holdings metrics retain their
existing presentation.

### Shared US quote snapshot

Investment and the current one-day Prices view use the same
`/api/investment/realtime-quotes` response. Active, visible views schedule
15-second polls and avoid overlapping requests. The server coalesces
overlapping symbols within one process, caches verified observations for
12 seconds from request start, and checks the exchange clock again on
delivery. The scope includes the New York session, trading date, and
exchange overnight phase. Age is measured from `observed_at`, independent
of provider receipt time in `fetched_at`. A missing ticker stays eligible for
the next request even when the other symbols are cached.

Opening or resuming a page requests `refresh=1`, which limits cache reuse
to two seconds and preserves in-flight coalescing. Investment rechecks the
calendar on focus, visibility, page restoration, resume, and reconnect. A
recent calendar response alone cannot suppress that check. Hidden tabs
request held symbols on a best-effort 60-second cadence while active.
Restoration replaces suspended requests. Results from canceled polls cannot
publish a calendar, update a price, or start another timer.

Each Investment poll applies the held tickers first. A second request can
update closed rows while the primary timer runs. The next poll cancels any
unfinished secondary request. Only the first batch can update portfolio
equity. A missing or older observation keeps a verified same-session
overnight price as last available with its original timestamp. That price
cannot light a marker or extend the live curve. The regular price baseline
remains separate and is restored when overnight eligibility ends.

The adapter chain tries Longbridge, yfinance, and Yahoo Chart. A regular
Longbridge CLI row with no timestamp can trigger a bounded lookup of
timestamped trades. An explicitly empty Longbridge overnight or post-market
session cannot supply a last trade. With no valid overnight trade, the
adapter can return the latest completed trading day's timestamped post-market
observation while other sources remain eligible. The snapshot rejects nonpositive prices, missing or
future timestamps, and inconsistent US trading dates. After 180 seconds,
or when an observation predates the exchange overnight open in its active
phase, a quote becomes `delayed`. A later valid observation can replace it.
A prior completed session can supply a `last_available` value during overnight
trading or a `market_closed` value during closure. Responses identify
`missing_tickers`, `failures`, and `partial` explicitly.

Holdings displays the daily price change and unrealized P&L for a delayed US
quote when its source timestamp belongs to the active session and trading
date. The regular close remains the baseline. A clock sits outside the
badge so that the amount keeps the same padding and alignment. Its tooltip
gives the source and observation time. Delayed prices never enable the live
chart or pulse.

The daily unrealized P&L badge sums eligible open positions in the selected
broker scope. If a required quote or prior close is missing, the badge shows
the available subtotal. One clock identifies delayed or incomplete coverage.
Its tooltip and accessible description list delayed contributors, the coverage
count and any symbols missing a quote or daily change. A verified zero remains
visible. The badge stays hidden when no position qualifies. Missing changes
never count as zero or change the cumulative valuation.

The Holdings summary starts with Cash and omits the instrument count.
Clicking the summary or activating its Portfolio overview button in the
first column toggles the chart.

Holdings retries interrupted image loads after 1, 4 and 15 seconds while the
page is visible. Returning to the page or reconnecting retries failed logos
without replacing healthy images or probing tickers without a supplied URL.

History freshness additionally considers completed US regular-session gaps.
The date-column projection counts distinct minutes for six months and daily
observations for a year, starting with available history. Automatic repair
uses the existing history refresh path. It reserves at most one two-day
minute window per cache every 15 minutes and retries each date after six
hours. Daily repair extends the incremental overlap to the earliest
eligible gap. Neither the quote endpoint nor its browser timer initiates
these repairs.

`createAnimatedNumber(element, {value, format, parts})` returns `update` and
`destroy`. Digit strips retain position and velocity when retargeted, using
the shared Motion Core frame scheduler. `ANIMATED_NUMBER_TUNING` owns stiffness
`340`, damping `26`, mass `1`, least-significant-first stagger `16` ms, and a
maximum frame step of `1/30` second. Increase damping for less overshoot or
stiffness for a faster response; adjust `staggerMs` for the column delay.
Sign and punctuation preserve the formatter output. The component reuses
existing sign colors and flashes the existing direction token at 15% opacity.
At rest it restores each original formatted text part and parks its digit strips
off the document, preserving native glyph shaping and exact resting pixels.

Initial, invalid, loading and hidden values render directly. Reduced motion
uses a 120 ms crossfade. Visual strips are hidden from assistive technology,
which receives one complete formatted value without a live region. Detached
controllers release their scheduler and lifecycle resources.

The development-only test page is
[`animated-number-demo.html`](../tests/e2e/fixtures/animated-number-demo.html).
The focused browser suite serves it through request interception; it does not
add a product route or write financial records. It includes 50 controllers,
rapid updates, sign changes and digit-count changes.

Open the interactive development preview with
`WORTHWARD_ANIMATED_NUMBER_DEMO=1 ./scripts/test_e2e.sh tests/e2e/shared/animated-number.spec.mjs --headed --grep 'manual preview'`.
Resume the paused browser test to close the preview and stop its isolated server.

## Runtime flow

```text
main.py
  -> app.create_app()
  -> app/web/routes_entry.py
  -> app/web/routes/*.py
  -> app/web/runtime.py
  -> app/services/* and app/infrastructure/*
```

`app/web/runtime.py` is the static `WebRuntime` facade and composition root. It
assembles explicit context-factory modules under `app/web/runtime_domains/` for
foundation services, comparison and training, workspace requests and
responses, Settings pages, investment imports, market/live reads, and
investment mutations. The facade keeps its public fields and late-bound
dependency seams stable for route consumers and tests; the factories own the
cohesive implementations without dynamic source execution. Route modules only
register canonical and compatibility URLs. The trade module also owns the
browser PIN unlock endpoint; live account and order APIs authorize either that
signed browser session or a valid strong access token at the request boundary.

IBKR Trade Notifications web paste keeps every full-page filled row, including
same-minute split fills that share an account, ticker, quantity, price, side,
and venue. The only exception is a compact Orders aggregate that declares the
same number of same-page fill details and closes exactly on quantity, gross,
commission, and net amount; the aggregate is the canonical representation and
the alternate full-page rows are removed. An optional paired Your Holdings
clipboard capture supplies the cash and position boundary at the latest
captured fill time. The server extracts every native-currency Cash Holdings row,
requires exactly one marked base-currency row, and reads each Instrument/Position
row. It requires the same IBKR account as Trade
Notifications, and retains the raw holdings page as separate immutable
evidence. This boundary creates neither an account-specific calibration record
nor synthetic transactions; because the pasted pages are not a complete ledger
history, the resulting snapshot remains partial-history evidence for P&L
validation.

A currency-pair fill such as `USD.CNH` is classified as a provisional
`forex_trade_component`, not a security buy or sell. The web capture retains the
base quantity, quote amount, direction, and quote-currency fee. It records no
cash-flow amount because the Trade Notifications page does not expose the
official base-currency residual used by Transaction History. A later official
row matching account, pair, displayed calendar date, quantity, and rate replaces
the provisional component idempotently.

Official IBKR Realized Summary reports are closed date intervals. A report that
partially overlaps an already covered interval may advance the performance
snapshot only after its stock and Forex realized components reconcile the whole
report. The aggregate then adds components strictly after the prior closed
boundary and takes unrealized marks from the newest accepted report; the shared
boundary date is never counted twice. Forex components use `Forex P/L Details`,
not Transaction History cash impact, because the broker-reported realized value
already includes the conversion fee. Missing, ambiguous, or unreconciled detail
keeps the older performance boundary. A newer date-only cash report likewise
replaces an older file boundary and clears its obsolete intraday timestamp so a
current balance cannot be projected backward.

Holdings and Metrics attribute accepted IBKR Forex totals to the reporting
account in the evidenced result currency. Historical valuation includes the
report only at its daily boundary. A native detail outside its covered symbol
and disposal interval contributes once both its disposal and booking are
effective. A later report can cover a previously visible detail. Neither
currency leg becomes a security position.

One Trade Notifications capture may include current-day rows that show only a
time and older rows with a full displayed date. The required Hong Kong page
date is applied only to those time-only current-day rows; full-date rows retain
their own broker-provided calendar date before each timestamp is converted to
the New York ledger timezone.

When immutable IBKR GainsKeeper evidence supplies the split fills for a
provisional compact web aggregate, GainsKeeper becomes canonical even if its
commission and net-cash precision differs. This replacement requires one
compact aggregate, unique GKX FITIDs, the declared split count, and exact
agreement on account, side, ticker, currency, trading date, minute, price,
signed quantity, and gross trade value. It never synthesizes a trade or
removes a web aggregate from an incomplete or ambiguous match.

### Console logging

`main.py` configures process-wide console logging before runtime bootstrap. Every
record uses the shared schema
`UTC timestamp | level | logger | job_id | message`, so Werkzeug startup
messages and application diagnostics use the same spaced delimiters. The
default `job_id=-` remains explicit until a background operation binds a job
context.

## Layers

- `app/core/`: configuration, persisted local settings, and dependency-neutral
  market-calendar primitives.
- `app/models/`: shared data schemas.
- `app/infrastructure/`: filesystem storage, network boundaries, and broker clients.
- `app/services/`: domain logic for comparisons, market data, investments, DCA, logos, and live trading.
- `app/web/`: Flask routes, templates, token registry, CSS, and browser JavaScript.
- `strategies/`: strategy discovery, signal generation, and backtest execution.

Dependencies should point inward: web handlers call services; services use infrastructure boundaries; templates and JavaScript do not own accounting rules.

Infrastructure may import `app/core`, models, and infrastructure peers, but it
must not import a service merely to reuse a domain-neutral primitive. NYSE
calendar and completed-session calculations therefore live in
`app/core/markets/calendar.py`; `app/services/market/date_constraints.py` re-exports
their established public names for compatibility.

## OpenAI Site tools and Agent Optimization boundary

Every canonical human page that extends `base.html` includes one static project manifest from
`_agent_optimization.html`. The byte-identical shared runtime in
`app/web/static/assets/js/agent-optimization.js` validates that manifest and conditionally registers
three OpenAI Site tools through `document.modelContext.registerTool`.

The v1 tools expose only bounded capability metadata, bounded current-page metadata, and navigation
to a manifest-owned same-origin route. They never serialize `WORTHWARD_APP`, chart series,
investment records, credentials, CSRF tokens, broker state, or settings values. They do not call a
Flask mutation endpoint. The Live trading PIN template does not extend `base.html` and remains
outside the Site tools surface. When WebMCP is unavailable or a document is framed, registration is
a no-op and the human interface remains complete.

Normal navigation may execute the destination page's existing market-data flow, so the navigation
tool declares a visible page change and normal page load. It does not claim that navigation is
network-free. The cross-project naming, schema, result, effects, security, evaluation, and promotion
rules may also be maintained in a private sibling contract; project-specific routes and
evidence live in [AGENT_OPTIMIZATION.md](AGENT_OPTIMIZATION.md).

## Beta module boundary

`app/beta` registers a separate optional Blueprint, with its own presentation
context, registry, bounded read-only daily-cache analysis, and scoped assets.
It has no strategy registration, training lifecycle, market refresh, or broker
mutation path. See [Beta research laboratory](BETA_LAB.md) for its removal
switch, numeric interpretation, and browser-only draft storage.

## Canonical navigation

```text
Workspace
  Return comparison  /workspaces/compare
  Ticker comparison  /workspaces/prices
                     /workspaces/prices?metric=market-cap
  Portfolio          /workspaces/portfolio
  Backtest           /workspaces/backtest

Trade
  Investment         /trade/investment
  Live trading       /trade/live-trading

Beta                 /beta/<experiment>

Settings             /settings/<section>

Settings includes a grouped `/settings/color-tokens` palette editor. Its Light
and Dark values are rendered from the versioned theme configuration, while
browser-local overrides remain in localStorage and never enter `settings_store/`.
```

Older route aliases are compatibility redirects, not independent renderers. The
complete matrix and removal rules live in
[`COMPATIBILITY.md`](COMPATIBILITY.md). The former market-cap route redirects
to `/workspaces/prices?metric=market-cap` while preserving canonical query
state.

## Shared Relative and Exact controls

`render_range_controls` in `_macros.html` owns the mode switch, period selector,
and date inputs for Return comparison, Price and Market cap comparison,
Portfolio, and Backtest including DCA. The same range change handler and date
pickers serve each form. When a user switches to Exact, the controls copy the
rendered ISO dates from `periodMetadata.renderedRange` before requesting date
constraints. The visible editors discard stale drafts. An untouched switch
preserves the current result.

Server rendering and same-page navigation publish the dates of the effective
range, including any history limits. Multi-day live updates carry the exchange
dates used for the summary. A single-day chart uses the active trading date
even when the reference axis shows an earlier session.

## Return comparison identity and live-date ownership

Return comparison, Price comparison, and Market cap comparison preserve the
security identities selected by the user. If a selected ticker has neither
usable remote history nor a usable local cache, the workspace keeps every
original ticker slot and reports an explicit error; it does not calculate with a
different security. Portfolio is the sole exception under its positional
allocation contract below.

For relative `1d`, `3d`, and `1w` live refreshes, the server owns the current
comparison date in `Asia/Shanghai`; a client-supplied `live_date` is ignored
unless the request also carries the exact comparison axis date. Server-rendered
state and live responses publish that current comparison date so exact one-day
clients can decide whether polling is applicable without using the browser's
local calendar. Same-page Return comparison hydration restarts this lifecycle
after a live-range transition and invalidates its prior timer or response when
the selected range changes.

### Daily prices and corporate actions

Daily charts and date controls use the trading date and closing price. A
provider may return prices without adjusted closes, distributions, or splits.
Those missing observations remain unknown when providers overlap. The daily
loader keeps valid quotes and uses an adjusted series as a fallback for
reinvestment only when that series is complete and positive.

When the calendar is current but optional fields are missing, the daily
reader can check a bounded Yahoo Chart window in memory. The window reaches
back up to 370 days from the last gap. The reader reuses results and failures
in 15-minute cache windows and skips the check when remote access is disabled.
It accepts missing fields only on unique matching dates with compatible quote
units and positive closes within one part per million. These lookups never
write to the market store.

Regular daily refreshes can fill missing fields even when the last trading
date stays the same. A shorter or price-only response preserves earlier
sessions, known actions, and adjusted closes. Missing split data disqualifies
the history from independent ETF distribution checks until confirmed.

### Return comparison distributions

The comparison starts with one share at the first visible close, or the first
open for intraday bars. Price-only returns use the quoted prices. Cash mode
adds the distributions per share with ex-dates strictly after the opening
trading date and through each observation. The denominator is the initial
price. Distributions earned before the window never enter opening capital.
The full daily history preserves ex-dates hidden by alignment across markets.

Reinvestment assumes fractional purchases at each ex-date close before taxes
and fees. During the ex-session the distribution is a receivable on the shares
already held. Subsequent sessions use the increased share count. Price series
and OHLC data keep the market quotes in every mode. A one-day session measures
price return. The secondary percentage divides the trailing 12 months of
cash distributions by the last available daily close through the comparison
end. Distributions can include a return of capital.

Return comparison checks each instrument independently. For eligible USD
symbols it queries Nasdaq's ETF feed first. A second Nasdaq lookup is
allowed only for a connection or send timeout, or to check the same symbol
as a stock after an explicit ETF lookup miss (null `data`, provider status
400 and code 1001). A stalled response goes straight to Digrin's ex-dividend table, as
does a failed or unverified feed. Other supported symbols can use that table
in their native quote unit. Both providers use a Worthward user agent, the
configured proxy and verified TLS client, per-operation timeouts, byte limits
and an exact final URL check. Disabled remote access prevents all requests.

Two consecutive matching prior ex-dates and amounts after the
last split establish the share basis, allowing for three-decimal rounding.
Only empty amounts on existing daily rows qualify. A conflicting ex-date
breaks the chain of matches. Earlier payments cannot justify a later addition
across that conflict. A Nasdaq response that only repeats local payments and
ends before the requested cutoff requires an independent check. The service
preserves recorded nonzero amounts and excludes nearby payments.

Verification covers the visible return interval and the trailing yield window
through the requested trading date. A later match cannot certify an earlier
gap inside that window. An announced ex-date reached by intraday prices but
missing from the daily history also leaves the result provisional.

Each process keeps verified events for up to 128 symbol and currency pairs.
The service rechecks them against each input history, refreshes after 15
minutes and can reuse compatible events for up to 24 hours during an outage.
Failed or truncated refreshes cannot erase a confirmed payment. The chart,
summary and trailing yield share the same history on initial render and live
refresh. When a payer cannot be verified, the page names the affected symbols
and shows provisional values from the last compatible history or local data.
It withholds rankings for yields and distribution-dependent returns until
verification succeeds. Price-only returns remain comparable. If a live refresh
fails or the summary and chart disagree on the instrument list, the page
keeps the last complete snapshot, removes the rankings, and reports the
refresh failure until a consistent update arrives. No supplemental values
are written to the market store or passed to Portfolio or Backtest.

## Portfolio allocation correctness

Portfolio keeps ticker, dataset, weight, and share values in one positional
contract. Repeated query values follow repeated ticker positions, while legacy
`ticker_N`, `weight_N`, and `shares_N` values retain their common numbered slot;
empty ticker slots may be removed only after their allocation positions are
identified. A ticker without usable remote or local history may be replaced
only by a successfully loaded ticker that is not already selected. The
replacement dataset occupies the missing ticker's original slot; if no unique
dataset is available, calculation fails explicitly instead of shifting another
ticker's data or allocation.

In `allocation=shares` mode, opening allocation is each positive whole-share
count multiplied by that ticker's aligned opening close. The server exposes the
opening close with each Portfolio bootstrap item. The browser uses the same
definition for the immediate donut preview and retains the last verified
preview when a newly entered ticker has no server-provided opening price; it
does not substitute the hidden weight control or guess a price.

## Shared Settings dimensions

The Settings workspace uses the foundation layout tokens
`--layout-content-width: 640px` and `--layout-control-width: 384px` as its
canonical content and control maxima. Feature-specific Settings width tokens
alias these values instead of introducing page-local pixel widths. A page may
still opt into a wider surface, such as the Style tokens specimen shell, when
its scrollable demo layout requires it.

The Style tokens Shared select and Strategy tuning specimens choose their width
from the preview column, not the viewport. Below the 640px content tier, their
outer controls are capped by `--layout-control-width` (384px); at or above that
tier, they use `--layout-content-width` (640px). Both shrink to their available
column width below 384px, and dragging the Style tokens divider can switch the
tier without a page resize. Standard Shared select menus keep their separate
384px maximum even when a specimen trigger uses the wider tier. Production
Shared select controls retain their standard 384px maximum.

The Style tokens Process List specimen assembles each step from structured
content: an ordered list, an unordered list, a paragraph, or a standard read-only
Settings field. The shared `.process-list-content` layout owns spacing for these
body types, so product workflows can compose them without copying specimen-only
styles. Dictionary-backed copy is accessed by key to avoid resolving a dictionary
method as visible text. The Investment Holdings allocation specimen keeps all
decimal values on `numeric-display.js`'s shared major/minor/suffix structure and
fraction scale. Its production badge may additionally use equal-width glyph
slots for stable live updates; those slots inherit the shared numeric hierarchy.

The Settings workspace shell itself stays `overflow: visible`. All non-Style-token
routes place their content in one `.settings-content-scrollport`, which is the only
page-level vertical overflow owner. The default scrollport remains inside the
workspace's inline border box and uses the shared
`--layout-physical-effect-bleed: 48px` as block-end clearance. A route whose first
child owns a broad physical effect may extend only the clipped start edge with a
token-derived negative margin and matching padding. This keeps content coordinates
unchanged and leaves the inline-end scrollbar reachable. Local Market Store uses
block-start and inline-start gutters for its leading action package; Strategies uses
the inline-start gutter for elevated cards. Animated service rows and similar local
effects clip at their smallest owning surface. Tables and parameter lists retain
their smaller internal scroll regions. When floating pagination requires the Local
Market Store table shell to remain `overflow: visible`, the named table scroll owner
inherits the shared `10px` radius and clips its own data surface.

## Shared spatial layout contract

The normative cross-project contract is maintained in
[`../SHARED_UI_LAYOUT_CONTRACT.md`](../SHARED_UI_LAYOUT_CONTRACT.md). This
project is the complete reference implementation; agenticContext adapts the
same contract to its local routes and single-file stylesheet.

The contract is geometry-first rather than selector-first. Production markup exposes
`data-layout-role` anchors for the sidebar toggle, sidebar title, global action rail,
global theme anchor, dock, title rails, result headings, result containers,
scrollports, actions, secondary headings, and pagination. Browser checks measure those
roles in the rendered DOM with a one CSS-pixel tolerance; XPath strings remain useful
diagnostic evidence but are not the implementation boundary.

The page edge inset is `P = max(10px, safe-area-inset)` per side and the shared edge
gap is `G = 10px`. The sidebar's outer rectangle uses `P` for its viewport edge
distance and `10px` for its radius. Fixed global actions use `P + G` for their top
and right anchors. The expanded sidebar toggle uses the same vertical anchor and a
right offset of `G` from the sidebar edge; the collapsed and overlay states preserve
that vertical coordinate and change only the horizontal translation. In overlay mode,
the collapsed toggle uses `P + G` for both top and left when the corresponding safe
areas match; the transparent full-viewport dismissal layer has zero radius and no
shadow. Workspace destination rows use a tokenized `36px` compact height, while the
default navigation height remains `48px`. The dock's
centerline is the sidebar centerline and its bottom clearance from the sidebar is
`G`. Content and control widths are `min(100%, 640px)` and `min(100%, 384px)`;
standard selects and dropdowns use the control width token.
Portfolio keeps its 640px result maximum on desktop, but at widths up to 767px
its single-column result stack expands to the full workspace width so it aligns
with the full-width controls surface.

At desktop widths the sidebar is a grid column. At widths up to `900px` it becomes a
safe-area-aware overlay, while the dock is centered in the overlay and the toggle and
global actions remain separate. At widths up to `600px`, content changes to the
compact flow without changing the token meanings. In every state, title rails,
secondary headings, share actions, and dates have explicit owners so they cannot
collide or silently extend into the sidebar. Portfolio uses the short one-line
`Portfolio` title; its date and share action belong to the result container. A
pagination control belongs to and is centered by its parent surface. Backtest Metrics
and Transactions share the same resizer endpoint. At `900px` and below, the Backtest
primary title rail reserves both left controls and centers its heading row on the same
vertical axis as the sidebar, Backtest-parameter, and theme buttons. The Backtest
result title remains below that rail in compact flow.

Overflow is an ownership decision. The page and workspace shells stay open wherever
card shadows, blur, translated controls, or focus rings must escape. Effect hosts set
`overflow: visible`. A named scrollport owns scrolling only for its data region and
uses the 48px effect bleed where needed. Chart canvases, tables, dropdowns, and long
text may retain local clipping only when that element is the documented viewport.

On Settings pages, the sidebar heading and toggle remain outside the scrolling
navigation. The `.settings-nav` is the sidebar's sole vertical scrollport and
keeps the dock clearance for its last section link. This applies to the desktop
sidebar and the narrow overlay without introducing a page-level scroll owner.

## Shared date-axis layout

`WORTHWARD_CHART_AXIS.layoutDateAxisTicks` is the reference x-axis layout for
date charts. New date charts use it, and legacy `buildTickIndexSet` consumers
migrate to it when their axis is touched. Investment Overview, Stock details,
Return comparison, Portfolio, Market cap, Price comparison, Backtest, DCA, and
Live trading use it on their current chart routes.

- Placement: the first label is left-aligned at its point and the last is
  right-aligned; every interior label is centered on its point.
- Collision and density: label boxes are measured in canvas pixels. The layout
  keeps the largest evenly spaced interior set (by pixel position, snapped to
  the nearest point) whose boxes stay inside the canvas and keep at least
  `48px` between neighbors; an empty or overcrowded axis is a defect. The
  count adapts to the plot width and label widths rather than a viewport
  breakpoint, capped at 12 labels.
- Special dates: with `includeSpecialIndexes: true`, `specialIndexes` are kept
  first when they fit, and evenly spaced labels fill the remaining room without
  colliding. They are ignored unless the flag is set, and an edge label always
  wins a collision.
- Deduplication: `getKey` collapses points that share a label, such as the
  minute points of one trading day, to the earliest point.
- Format: calendar-date axis and hover-axis labels contain only date and year,
  including when daily source timestamps happen to end in `00:00`. Time of day
  stays in the tooltip for multi-day and longer charts. Exact one-day Return
  comparison and Price comparison retain meaningful session `HH:mm` ticks;
  Live trading's minute-only candlestick chart likewise retains actual session
  `HH:mm` values for one- and three-day ranges. A midnight suffix on a daily
  record never becomes an axis time.

The shared `updateHoverDateLabel` positions the filled x-axis hover badge and
accepts an optional content offset for Backtest's horizontally scrolled Price
Field. Chart owners supply their own data-to-pixel mapping, while the shared
`drawYAxisValueBadge` handles the corresponding y-axis badge. Each chart keeps
its domain-specific y-axis values and tooltip content.

## Shared stock-price axis labels

Every chart whose Y-axis represents a stock price delegates label formatting to
`WORTHWARD_CHART_AXIS.formatStockPriceAxisValue`. Absolute prices at or above
`100` render as grouped integers, such as `1,234` or `567`; lower prices render
with exactly two decimals, such as `12.50` or `5.50`. Price comparison,
Backtest and DCA price subplots, Live trading candlesticks, Investment Stock
details, and their Settings share previews use this contract. Equity, return,
market-cap, volume, and share-count axes retain their domain-specific formats.
Price comparison suppresses three-letter currency prefixes on its left Y axes,
including mixed-market views, so its dynamically shared gutter is based on the
numeric labels alone. The shared hover tooltip retains the currency of every
price value.
The Investment filled hover badge is also the shared
`WORTHWARD_CHART_AXIS.drawYAxisValueBadge` primitive. Strategy-specific
Backtest overlays call that primitive instead of maintaining a second badge
renderer.

Stock-details personal chips keep display entry prices separate from accounting
unit costs. A view-local, object-identity-based tracker preserves entry-price
anchors across matched disposals and basis corrections without changing shared
position states. Average-cost disposal projects the surviving quantity
proportionally over the original entry anchors; it does not assert broker tax-lot
identity. New transaction anchors use the trade-marker rendered-price resolver
once, with their own historical reference for pre-range entries. Known carried
basis without original purchase-price evidence remains identified as a cost-basis
anchor. Snapshots validate original accounting lot quantities and costs before
applying display anchors, and accounting cost/P&L fields retain the accounting
basis. Hover changes quantity and profitability without repricing surviving
entry anchors. The price chart owns its domain; chip anchors never expand it.
Every chip bar has the same 1 CSS px vertical thickness, independent of quantity
and neighboring price gaps. Horizontal length alone encodes share quantity;
bar centers retain the price chart's exact vertical coordinates.

Investment Stock details keeps pointer work inside one animation-frame commit.
The active pointer replaces any earlier uncommitted pointer, so a high-frequency
mouse cannot start more than one Chart.js update per display frame. Buy and sell
trade-marker Glow fields are rasterized once per marker geometry and theme color;
ordinary hover redraws reuse those static fields. Repeated tooltip presentations
for the same point and anchor skip DOM replacement and layout measurement. A
theme change updates the connected Stock-details chart colors and cached marker
layer in place instead of destroying the chart, refetching intraday data, or
rebuilding the surrounding DOM.

Stock-details live metrics keep their value line boxes CSS-owned throughout a
quote transition. The realtime animator does not accumulate measured pixel
minimum heights or widths on those metric values; the two-column card grid
continues to own responsive width, and the metric cards, labels, adjacent
chart, and scroll region stay fixed while digits change. Animated character
slots use measured glyph widths without per-character integer expansion. The
Market value breakdown row retains its zero-bottom-padding line box.

The Bayesian Backtest overview reuses the same filled blue Y-axis badge for the
horizontal hover guide, with its value taken from the exact polyline intersection
under the vertical guide. The corresponding vertical guide also paints a filled
blue X-axis date badge at the Canvas axis baseline. Its two lines use the shared
typical date format, axis font, and axis line height; endpoint alignment rules do
not apply to this centered hover badge. Both badges are transient and clear with
the hover overlay.

## Cross-listed one-day Price comparison

A current one-day comparison builds a shared New York time axis from the
selected date and the included venues' session windows. Each bar retains its
observed timestamp. The venue's trading date, session boundaries, and the
request's as-of time determine which bars appear. Missing data and exchange
breaks remain visible gaps. The initial render and live endpoint use the
same alignment. Live refresh follows the effective range in the rendered
workspace, including a server-selected Exact date. A one-day live marker sits
on the observation within the listing's active segment. Longbridge bars
take precedence over overlapping Yahoo minutes. Five-minute bars retain
their interval and cover their own component minutes. A more recent
quote can update the line independently of a slower history request.
Zero-volume Yahoo observations retain a quote-only label and cannot become
traded candles. The panel distinguishes delayed and pending data.

From the first US exchange overnight trading date, Prices shows the aggregate
21:00–04:00 exchange window on its New York time axis. The preceding
20:00–21:00 window is exchange/SIP maintenance after a full trading day, or
the period before exchange open at the start of the week or after a holiday.
Nasdaq's launch cutoff is 03:55. These windows describe the exchange
schedule. Individual provider bars retain their own timestamps and carry
venue attribution only when the provider supplies it.

Price panels display each listing's native quote unit. For HSBC, the London
ordinary share uses GBX, the Hong Kong ordinary share uses HKD, and each
NYSE ADS is quoted in USD and represents five ordinary shares. Quote-unit
metadata takes precedence over a ticker suffix. Market cap converts the
native quote to major currency units before applying same-date USD FX and
matches the shares quantity to the price's ordinary-share or ADS basis.
An ambiguous shares basis cannot supply market capitalization.

## Price comparison cost-distribution snapshots

The Price comparison Canvas owns both the price series and the optional right-side estimated Cost Distribution. The idle profile represents the complete selected OHLCV range. While the shared price crosshair is active, every subplot switches to a cumulative snapshot containing only OHLCV rows at or before the crosshair timestamp. Snapshot distributions retain the complete range's price-bin domain, so the shared Y-axis and bar-price positions never move while the cursor scrubs horizontally.

Selected-range local OHLCV with sufficiently complete positive volume is authoritative for fallback coverage. Those tickers are omitted from remote chip requests and satisfy payload completeness even when Longbridge does not support their market. If the remote API's two-ticker minimum requires an otherwise complete ticker as an anchor, any provider error for that anchor is ignored because it does not affect the locally rendered profile.

Snapshot calculation remains separate from rendering. The calculator accepts an optional enclosing price domain and prepares cumulative bin-weight prefixes once per subplot; selecting a new hover date uses binary search plus the prepared prefix instead of filtering and replaying the historical rows. `price-compare.js` owns timestamp truncation, per-subplot bounded LRU caches, one animation-frame commit for tooltip DOM, layout measurement, snapshot selection, and chart redraw, plus restoration of the complete profile on pointer exit. Repeated callbacks for an unchanged hover index and source chart short-circuit before DOM or Canvas work. Canvas plugins read the chart's active distribution state instead of capturing one immutable initial profile. The active snapshot's last known price controls the established magenta underwater and green profitable chip colors. Date-bounded Longbridge requests, including exact one-day ranges, use market-local daily OHLCV and never substitute current `trade-stats`; `trade-stats` remains only an unbounded recent-price-level fallback. Successful ticker payloads retain bounded LRU reuse, while transient per-ticker errors are not cached and receive bounded exponential retries.

The former `/trade/timing` and `/trade/invest` aliases resolve to the current
Investment workspace. There is no separate Timing renderer in the current
runtime.

Backtest owns the shared result presentation and market-range components. It exposes every enabled strategy in the dynamic catalog, including `dca`, `grid-trading`, `bayesian-price-field`, and `lstm-price-field`, and renders its parameter fields directly from the selected `strategy_*.py` implementation. Every strategy with private parameters uses the shared `Tune strategy parameters` control; the control starts pressed and the panel starts open. The panel remains in normal document flow immediately below the Strategy row. Above the registered 900 px sidebar-overlay breakpoint, the page-level `Backtest` title rail remains in its own row above the results grid, the result column's `Performance` title rail begins below it, and the complete controls surface owns vertical scrolling as one logical sequence. At 900 px and below, the Backtest controls surface uses the shared workspace-controls overlay contract and becomes a fixed, safe-area-bounded left overlay. The result column then owns the full workspace width. A separate 44 px parameter toggle uses the shared round-control geometry; the overlay defaults closed, remembers its open state in session storage across parameter-driven reloads, closes through its transparent backdrop or Escape, and never remains open when the global navigation sidebar opens. The fixed panel retains one vertical scroll owner and marks its closed contents inert, so generic controls, Strategy, and every private parameter remain operable without adding a nested parameter-grid scrollbar. The Backtest-wide `Show trade details` preference defaults to disabled and is rendered between Stop loss and Strategy. Its browser controller gates trade markers, the equity comparison panel, and the Transactions history option together; disabling it selects Metrics, hides the lower subplot so the price chart expands in the same measured stack, and writes only `show_trade_details=0` to the canonical URL. The preference is excluded from computation and result-cache keys. Strategy tuning values are retained in `localStorage` under `worthward:backtest-strategy-params:v1`, keyed by strategy ID and field name, so every Backtest strategy restores its own last-used panel state across reloads and strategy switches. Explicit URL parameters take precedence for the current render, and this browser preference never writes to broker or server settings stores. For `lstm-price-field`, `app.services.research.lstm_training.LstmTrainingManager` launches the durable `scripts/lstm_ga_tune.py` runner in a detached process session, verifies process identity by script and request seed before termination, and reads only the current project's hashed compute-job state root for history. The private `Strategy parameters` collapse opened by the round `Tune strategy parameters` button contains the LSTM Start training and Stop training actions, while the strategy dropdown remains dedicated to strategy choices; each durable history item uses a section with an accessible button-controlled disclosure region. Browser writes require the existing same-origin session CSRF proof; no training metadata enters market, broker, or investment stores. Dollar-cost averaging uses the recurring-investment simulator while sharing Backtest's charts, metrics, contribution table, export, and 100-row pagination contract. Grid Trading interprets Initial cash as spendable cash in addition to Current holding. The first marked value of that existing holding and the cash define starting equity, return denominator, and the all-in benchmark, so a real existing position is never rejected merely because its marked value exceeds the cash balance. Frequency remains a right-aligned intrinsic-width shared select. Weekly day appears only for weekly schedules and exposes Monday through Sunday; weekend intentions use the existing next-trading-day alignment. Monthly calendar day appears only for monthly schedules. Daily chart tooltips omit a meaningless midnight suffix, while minute data retains its time. The legacy `/workspaces/grid-trading` and `/workspaces/dca` paths redirect to `/workspaces/backtest` with the corresponding strategy preselected for compatibility.

Strategies declare their input contract through `StrategySupportMatrix.required_tickers`, `BaseStrategy.get_default_tickers()`, supported execution intervals, optional execution-to-model interval overrides, causal signal bridges, and strategy-owned market-data hooks. The strategy registry carries the declared execution intervals into both the initial browser state and the strategy-fields response, so temporary data availability is never mistaken for permanent strategy capability. Backtest preserves the ordered ticker inputs, fetches their common local-history range for ordinary strategies, and passes a combined dataset to multi-asset strategies. The browser requests presence for the complete ordered required-ticker snapshot, intersects each interval's Period options across that set, and exposes `1m` only when the strategy declares it and every required ticker shares a real one-minute Period. A monotonic request token plus required-count and ordered-snapshot revalidation makes availability updates latest-wins after rapid ticker or strategy edits. A strategy-owned provider is called before visible-range slicing so it can retain a trailing training window without leaking future observations. When model and execution intervals differ, the strategy must declare a bridge; the runtime never treats a daily posterior as a native minute posterior. Strategies may opt out of the process result cache when their posterior depends on live factor snapshots. `leveraged-rotation` uses the first ticker as the primary and benchmark, defaults the pair to QQQ/TQQQ, and accepts any ordered primary/leveraged pair with aligned observations. Initial capital is divided among integer shares of both assets and cash. Its Return window maps Single day, 1 week, 1 month, and 3 months to 1, 5, 21, and 63 completed daily trading sessions and applies only to the primary-decline entry trigger. Minute execution retains those daily signals through the causal daily-close-to-next-session-open bridge. A primary drop across the window creates a next-open rebalance toward the primary minimum and leveraged maximum. That execution open becomes the leveraged entry basis; a later leveraged close that reaches the configured gain from this basis creates a next-open rebalance toward the primary maximum and leveraged minimum. The left Initial allocation boundary holds cash fixed and transfers only between the primary and leveraged assets; the right boundary holds the primary allocation fixed and transfers only between leveraged and cash. Percentage targets are market-value constraints before integer-share rounding, and no fee model is applied.

`BayesianPriceFieldStrategy` is a daily, single-ticker, Bayesian model whose default research ticker is `NVDA`. Its production model request uses the shared Price Field pipeline and the Longbridge CLI for forward-adjusted OHLCV, historical P/E, an opt-in current Dynamic P/E snapshot, daily volume, and daily option put/call volume and open-interest observations. The backward-compatible composite `Options` factor remains available, while independent opt-in controls expose the historical daily option put/call volume ratio, put/call open-interest ratio, call/put/total volume, and call/put/total open interest fields. All option subfactors share the one date-bounded `option volume daily` request and backward as-of merge; real-time-only contract quotes are not backfilled into historical rows. Selecting `1d` keeps the daily model and execution axes aligned and exposes the probability field. Selecting `1m` keeps the same causal daily model, refreshes only the required ticker's one-minute cache, then loads that file through a read-only path as the execution and equity axis. Refresh failure is reported before an existing cache may be reused; a missing cache fails closed. Daily intents and intraday bars are joined through the ticker exchange's local trading dates, not a global New York or UTC date. Each intent is placed on that session's final available one-minute bar, and the required `next_open` mode fills it at the next session's first available one-minute open. The bridge rejects missing, duplicate, out-of-order, or misaligned session mappings. The one-minute result intentionally omits the probability field rather than interpolating or forward-filling daily posterior values. When a selected daily Period exceeds the one-minute store, both server and client resolve it to the final actually supported one-minute Period, normally `max`, before execution.

The causal volume-at-price factor spreads each trailing Longbridge bar's volume uniformly across the fixed price bins intersecting its Low-High range, then records the current close's volume-weighted cumulative percentile; current `trade-stats` data is not rewritten into historical cost-basis evidence. Historical P/E and option observations join backward as-of with maximum ages of 14 and 7 calendar days respectively. Dynamic P/E is a separate opt-in `calc-index` snapshot bound only to its own market-local availability date, with a one-day maximum age, and is never backfilled across an earlier historical window. Optional research factors use Longbridge valuation history, capital flow, market temperature, shareholder and fund-holder reports, short-interest and short-volume reports, and HK broker holding history; each is disabled by default, fetched only when selected, filtered to dated observations, and joined backward as-of with a bounded 90-day staleness window. Snapshot-only values are never backfilled across a historical window. Quantitative-factor controls are registered once and sorted alphabetically; model parameters remain after the factor list. Every close-origin prediction targets `Open[t+1] -> Open[t+2]`, and training excludes the immediately preceding factor row until both opens required by its target are observable. Eligible factors are admitted sequentially only when they improve causal expanding-window Gaussian log score on identical validation rows after a one-parameter complexity penalty. Probability thresholds emit persistent buy or sell intent on every qualifying bar, while the backtest engine remains the sole owner of actual position state. The `Allow algorithmic stop-loss exits` switch is disabled by default; leaving it off blocks a strategy sell or cover from closing below its entry price. This is a price-only gate that excludes dividends and total return, and it does not add a separate fixed-price stop. A rejected exit intent can therefore be attempted again on the next qualifying bar. Because walk-forward origins are independent, `Auto` and `CPU` use the shared bounded spawn process pool for sufficiently large workloads, keep small workloads inline, and fall back to an ordered thread pool when a process cannot be started; neither mode imports Torch. Only an explicit `GPU` request probes Apple MPS on macOS or CUDA on supported Windows/NVIDIA systems; an unavailable device or ordinary Torch failure falls back to NumPy CPU without changing the strategy contract.

Factor metadata keeps provider `status` separate from latest-origin `eligible`,
`selected`, and `selection_status` fields, so data availability is not
presented as evidence that a factor entered the posterior.

The current execution amendment supersedes the selectable-backend portion of
the preceding release paragraph: Bayesian no longer exposes a compute-backend
parameter. Its internal `Auto` policy probes for an available Apple MPS or CUDA
device and coordinates independent walk-forward origins between that device
and the bounded CPU executor. If no accelerator is available, it uses the CPU
executor; if accelerator execution fails, the complete pass is recomputed on
clean NumPy CPU results. Legacy browser-local or URL values for
`compute_backend` are ignored. When the process
explicitly disables remote market access, the strategy instead reads the
existing local daily market store for its OHLCV model input and marks
Longbridge-only factors unavailable; it does not synthesize factor values or
change the production Longbridge provider path.

The v1.26.0 model amendment supersedes the preceding one-step target, prior,
factor-selection, multi-step, and diagnostic wording. `Prior Strength` now maps
to a direct ridge penalty equal to its percentage of the standardized sample
information diagonal. Each origin also estimates a stable causal AR(1) return
state. The first-step factor-conditioned posterior evolves through that state
for every viewport-selected integer horizon, including mean reversion,
autocorrelation, innovation variance, and cumulative state covariance; the
renderer no longer applies frozen `h * mean` and `sqrt(h) * scale` diffusion.
The executable-return diagnostics retain the observed 0-100% accuracy of the
50% next-open direction decision and the bounded transformation
`100% * (1 - mean Brier loss)` as machine-readable compatibility fields. Empty
or all-neutral direction samples remain unscored. The human-facing Metrics and
Markdown report instead use standardized 1–20 day CRPS skill and its coverage companion,
as specified below. The signal-close remains an explicitly declared display anchor
for absolute price cells; it is not the trading target or assumed fill price.
The shared `next_open` executor rejects a missing or nonpositive Open instead
of silently substituting Close.

The Longbridge factor provider is read-only and process-local. Aware provider timestamps and aware request boundaries are converted through the symbol market's timezone before they become naive local-trading-day midnights; relative provider windows also end on the selected ticker's market-local date rather than a global New York date. This keeps US, HK, SH, SZ, and SG daily OHLCV, P/E, Dynamic P/E, and option observations on the same causal date axis instead of shifting Asian midnight bars to the prior UTC date. Its factor bundles use a 32-entry, expiry-pruned LRU cache; concurrent requests for the same key share one in-flight CLI load, and cached status mappings are immutable. A strategy that declares a non-default market-data source must return a non-empty dataset list with `Date`, `Close`, and a matching `market_data_source` attribute. Missing, malformed, or source-mismatched strategy data fails closed and never falls through to the generic history provider.

`LSTMPriceFieldStrategy` reuses the Bayesian Longbridge factor pipeline, the executable `Open[t+1] -> Open[t+2]` target, `next_open` fills, and the shared 20-column probability-grid payload. Unavailable Longbridge factor columns are omitted rather than forcing every origin to fail closed, so the causal lag-return LSTM still emits a field when P/E or options history is missing. It trains a tiny causal LSTM at each origin on sequences that end at that origin and whose targets are already observable (`j <= origin - 2`). The NumPy LSTM uses the standard positive initialization bias on the forget-gate slice, matching the gate order used by its forward and backward passes rather than biasing the input gate. The one-step Gaussian mean and scale are converted to the same AR(1) multi-step field the renderer already understands. LSTM-only hyperparameters are namespaced (`lstm_lookback`, `lstm_hidden_size`, `lstm_epochs`, `lstm_learning_rate`, `lstm_seed`) so they cannot enter Bayesian cache keys. Compute backend defaults to `Auto`, which uses NumPy CPU for the tiny origin-local LSTM and skips unused accelerator imports and probes. Unprobed Torch availability is unknown, not absent. An explicit `GPU` request uses a confirmed Apple MPS or CUDA device only after a real tensor readback, then falls back to CPU. `Neural Engine` is reported only when Core ML compute-unit execution is confirmed. Torch, MLX, and coremltools are optional and are never imported at module load; a missing package falls back to CPU without crashing Backtest.

Signal strategies may return a JSON-safe `StrategySignalResult.presentation`
dictionary. The backtest engine validates finite numbers and requires any
presentation `data_keys` to match `chart.raw_dates` exactly before transmitting
the declarative payload; strategy-owned HTML and executable code are never
accepted. `bayesian-price-field/v1` and `lstm-price-field/v1` both supply aligned
predictive log-return means and scales plus a fixed 20-column contract to
`probability-grid-v1`. The renderer preserves strategy-owned bounded rows,
preferred width, requested gap, padding, opacity exponent, and opacity-tail ratio
while enforcing the product-owned 20 columns and 4 px minimum cell size. It
derives one stable daily step `s` from the median positive Chart.js point spacing
across the complete rendered series. Each column slot is an integer multiple
`k × s` of that step and at least one trading day. The requested gap is an upper
bound, not a reason to add a day to every column: the renderer chooses the
smallest `k` that preserves the 4 px cell floor, then applies
`effectiveGap = min(requestedGap, k × s - 4)`. The cell is
`k × s - effectiveGap`, so all 20 squares retain stable square geometry.
Autoregressive Price Fields use `k` as both the spatial and semantic
forecast-horizon step, preserving exact chart-time mapping. Direct-horizon
neural Price Fields instead use a semantic horizon step of one while retaining
`k × s` as a presentation-only overview spacing: columns 1 through 20 therefore
always consume the 20 separately learned distributions in both hover and detail,
even on a dense multi-year chart. The preferred field width is one quarter of
the price plot, but integer-day spatial quantization, the 20-column count, and
the 4 px minimum cell size take priority when those constraints require a wider
field. Overview rows use the live Y scale. The contained detail for a
direct-horizon neural model instead measures every learned horizon's conventional
central 95% Gaussian envelope and bounded recent-history context in log-return
space, then builds an anchor-centered log-price domain. Its finite 24-row lattice
therefore spends resolution on interpretable central mass rather than rows that
a normal tail and the explicit display threshold jointly guarantee will be
invisible. Its 24 rows have equal log-return width, with zero return at the exact
boundary between the 12 higher-price and 12 lower-price rows. Cell bounds,
history and observed paths, and Y-axis ticks all use the same transform. The
resulting positive price bounds are geometric mirrors around the anchor, so a
lognormal upper tail cannot create a matching but empty dollar range near zero.
One historical outlier remains capped at 1.5 times the forecast envelope. This
presentation transform does not change model means, standard deviations,
signals, or scores. The field uses a fixed 2 px logical gap and places cells in
a transparent, borderless, shadowless, non-blurred matrix with 8 px top, bottom,
and trailing padding.

The probability field is not a Frosted Glass consumer. Its matrix is explicitly transparent with no background image, blur, border, or shadow; legacy 50%-transparent material values are retained only in the historical note below. Standard Frosted Glass tokens and every other material consumer remain unchanged. For one hover instant, let the finite clamped raw posterior cell masses be `p`, the maximum be `m`, and the selected absolute display threshold be `t`. Visible cells use `u = clamp((p - t) / (m - t), 0, 1)` and opacity `u ^ exponent`, with the existing default exponent 1.6 and unchanged green/magenta colors. The threshold always maps to the transparent/lightest endpoint, and the maximum always maps to full opacity. If `m = t > 0`, tied winners remain fully opaque; if `m < t` or all masses are zero, every cell is invisible. The standalone legacy contrast helper retains its relative-tail mode only when no absolute floor is supplied. The shared hover and detail renderers always pass the user-selected floor. Raw masses, geometry, titles, diagnostics, and scores are unchanged. The strategy-private Cell display threshold defaults to 1%, is bounded to 0–50%, and includes its exact boundary; below-threshold cells remain non-interactive and inaccessible. Cell opacity has no temporal CSS transition, preventing the prior hover's visible tail from leaking into the new instant. On desktop the field remains to the right of its vertical guide and retains one stable width while the pointer moves. On the narrow responsive chart-stage breakpoint, the same field is clamped in screen space to the stack's right edge when needed so all cells remain visible; this only changes the overlay offset, not the selected origin or probability-grid geometry. If its right edge exceeds the visible chart stack on a wider layout, the stack derives the exact missing floating visual distance `V` and reuses Motion Core's bouncy spring to reach it. The browser-native rail uses the sufficient integer physical offset `P = ceil(V)`; the controller applies `C = P - V` to both chart panels, the crosshair, the summary tooltip, and the probability tooltip, so their shared visual position is exactly `V` and their 1:1 curve/grid relationship is unchanged. Content-space calculations use `V`, not physical `scrollLeft`; a manual rail position may move left naturally, but its rightmost visual position clamps to the current exact target. Every Price Field hit test maps the pointer onto the visible curve and clamps that X to the first and last finite points, so the vertical guide cannot travel past the last trading day into the overflow field. The horizontal guide is the visible polyline intersection at that clamped X. Overflow pan is limited by the last curve point: the chart may shift left only until the vertical guide sits on that endpoint. Leaving the chart stack still clears both guides and the field. The native horizontal scrollbar exists only while that extent is needed and is absolutely positioned inside the existing 10 px Backtest section-resizer grid slot, without changing the measured chart-stack, Canvas, or probability-grid dimensions. The resizer remains keyboard-accessible and keeps a 2 px center hit strip above the native rail while the rail is active, so pointer drag and keyboard resizing continue to work without stealing the rail's lower hit area. The native surface never uses the accent scrollbar token. Returning to a fitting point, hiding the field, clearing the pinned state, or destroying the controller springs back to zero, removes the temporary extent, and restores the full resizer hit area.

The current `bayesian-price-field/v1` amendment supersedes the historical
36-column, six-row, transparent-material, and no-radius descriptions above. The
reusable display lattice fixes 20 columns and 12 strategy-owned rows on each
side of the signal-close anchor. Each hover side is independently limited to
`min(12, floor(50% of the current plot height in complete cell slots), floor(the relevant chart-boundary distance in complete cell slots))`;
the half-plot cap prevents edge-adjacent hover fields from consuming the entire
plot. The contained Price Field detail surface renders the complete 20-by-24
lattice without the hover boundary cap and scales it inside its own viewport.
Its width is derived from the 20-column to 12-row-per-side aspect ratio instead
of a row-count literal. The floating overview grid uses a fixed 2 px logical
gap, and the same 2 px inset separates the vertical guide from the first
column. The contained detail grid requests 2 px, then reduces its horizontal
and vertical gaps together only when its available pitch cannot retain both
that gap and a visible square cell. The overview minimum-height conversion
reserves one CSS pixel for outer split-grid and fractional-track rounding, so
the twelfth complete row is not lost when the resizer is at Home. Overview cells map
their top and bottom pixels through the live Y scale to exact price intervals.
Detail cells for direct-horizon neural models use their independent
anchor-centered log-price domain; other detail cells retain live-Y-scale
intervals. Hover and detail therefore share model moments, horizon identities,
and Gaussian CDF semantics but intentionally use different price-band
boundaries. Horizontal cells map to an integer number of trading days. The field
therefore may span more than 20 days: the fixed count is columns, not
forecast-horizon days. The 24 display rows do not alter the 20 model horizons or
the viewport-independent CRPS scoring lattice. It has no cell or outer radius
and uses an explicitly transparent, borderless, shadowless, non-blurred matrix
with 8 px top, bottom, and trailing padding. The shared vertical resizer invokes
the Backtest overlay refresh after Chart.js has resized, so a pinned or tracking
field cannot retain a stale geometry frame. During native or visual probability
scrolling, the pointer-defined crosshair is recomputed in the same frame as the
overlay translation. Every chart layout refresh clears screen-space pointer
coordinates before recalculating geometry, so viewport, sidebar, and resizer
reflows cannot inherit a stale pointer anchor or overflowed field; the next real
pointer event re-establishes both guides from the current chart bounds. This
matrix has no dependency on Settings Frosted Glass tokens, and it never changes
the price Canvas range.

The `close-price-grid/v1.1.3` and `direct-close-price-grid/v1.1.3` diagnostics score a viewport-independent, standardized close-anchored distribution at horizons 1 through 20. The machine-readable target and Gaussian CRPS units are explicitly `log(close[t+h]/close[t])`; the renderer converts that distribution back to anchored prices. Each horizon compares Gaussian CRPS with a causal zero-drift reference whose scale comes only from prior realized volatility. The primary `CRPS skill vs baseline` value is the equal-weighted mean of all 20 horizon-specific relative skills; averaging relative skills prevents longer-horizon CRPS scale from silently receiving more weight. The headline is `N/A` unless all 20 horizons and every causally eligible forecast pair have valid model forecasts. This complete-pair gate prevents a model from improving the headline by omitting difficult origins. Finite but numerically unrepresentable forecast moments are retained in the eligible denominator and scored as missing instead of surfacing non-finite diagnostics. Positive values beat the reference, zero matches it, and negative values trail it.

Scoring runs on the warmup-inclusive frame, but `origin_start` and `origin_end` map the visible backtest date range into that frame. Hidden pre-range observations may therefore establish model state, price bands, and the causal reference without moving any scored outcome outside the visible range. Continuous diagnostics use valid forecasts only, so the adjacent `1–20d forecast coverage` card discloses valid and eligible pair counts. Skill aggregation is equal-horizon; central interval coverage and mean multiplicative price span are valid-pair-weighted. Origins and horizons overlap, so the pair count is not an independent-sample count. The visible skill card includes 1, 5, 10, and 20 day values to expose horizon deterioration that an aggregate could hide.

The executable next-open direction hit rate, binary Brier probability score, Gaussian log score, and one-step CRPS remain compatibility diagnostics for Bayesian and LSTM strategies. They are not the displayed full-grid skill and must not be compared numerically with it. No diagnostic is a model feature, signal input, or cache key. Autoregressive browser columns may represent more than one trading day, and their probability masses come from the origin's fitted return-state transition rather than a frozen one-day diffusion. Direct-horizon browser columns always represent learned horizons 1 through 20; their wider overview slots are a legibility constraint, not horizon downsampling.

Durable LSTM GPU workers use `scripts/lstm_runtime.py` before starting a run.
The worker checks the current interpreter, an explicit configured runtime, the
project virtual environment, PATH interpreters, and standard macOS framework
installations. Only an interpreter with compatible project imports and a real
MPS/CUDA readback is selected. `WORTHWARD_TRAINING_PYTHON` is authoritative when
set. Process replacement preserves the worker PID and arguments, including stop
ownership; Auto and CPU retain the launching interpreter. Failure to find a
usable GPU runtime is explicit and never silently changes a GPU request to CPU.
Training startup and execution use the progress bar without a heading spinner.

Research-factor time semantics fail closed. The provider accepts real `published_at`, `available_at`, or equivalent disclosure timestamps; it does not use `filing_date`, report period, settlement date, `updated_at`, or a snapshot timestamp as a historical availability date. Until a source exposes a verifiable availability timestamp and a causal aggregation rule, capital flow, broker holding, shareholder concentration, fund-holder weight, short interest, and short volume report `unsupported_history` or `unavailable_point_in_time` and cannot enter the factor matrix. The safe historical research set is limited to P/B, P/S, dividend yield, and market temperature when they meet the timestamp rule. A GPU failure restarts the complete walk-forward calculation with a fresh NumPy float64 CPU backend; it never combines prior GPU rows with later CPU rows, and its presentation exposes the effective device, numeric precision, and fallback reason.

For vertical containment, the price scale uses the unmodified chart range while the grid clips to the existing plot area. At widths up to 767 px, the normalized presentation marks the result stack with `has-probability-field`; the shared result/history splitter measures `.trade-chart-stack`, reserves its 254 px stage minimum, and raises the complete result stack to a 600 px minimum. This preserves independent report, resizer, and history grid rows on a fresh narrow load rather than relying on a desktop split ratio. Pointer movement is coalesced to the next animation frame and tracks the curve; only a point with a finite prediction can be pinned. A primary pointer press pins the current curve origin immediately, covering trackpad press, mouse click, and touch tap; the synthetic click that follows that press is consumed once so the pinned frame is not rendered twice. Blank-space clicks and Escape clear it. Non-primary pointer presses remain available to the chart context menu, including Download SVG, while probability and standard summary overlays retain their source chart and recompute after chart, viewport, or sidebar layout changes.

All `/workspaces/*` pages use the `Canonical URL State Contract`: semantic query names, repeated values whose order carries meaning, omitted defaults, and one stable serialization order. Relative windows use `range=<period>`; custom windows use `range=custom` with `period` and either `date` or `from` / `to`. Workspace tabs and result pagination use `tab` and `page`. Legacy aliases remain readable and are normalized to the canonical form on page hydration or the next state-changing interaction.

Settings uses the same contract: the section is always the path in `/settings/<section>`, General language mapping uses `tab=history` when History is active, and General or Local Market Store pagination uses `page=<n>`. Current and page one are defaults and are omitted. Legacy `section`, `settings_section`, `language_tab`, `settings_tab`, `local_page`, and `language_page` aliases remain readable and redirect or hydrate into the canonical form. The container deployment uses these same Flask routes; there is no Docker-specific URL dialect.

All client-side pagination surfaces reuse the five-page chunk builder and shared
active-page indicator. A single-page result omits the pagination shell entirely.
Hidden-page range menus remain keyboard accessible and keep vertical scrolling
available within the calculated viewport range while delegating scrollbar
painting to the native browser surface.

Return comparison and Ticker comparison share ticker, relative-range, exact-date, and per-view session-memory infrastructure. Ticker comparison defaults to Price and retains the existing 5-ticker price-subplot contract; its `metric=market-cap` mode reuses the comparison controls and range workflow while allowing 10 tickers. At 900 px and below, the Ticker comparison controls use the same workspace-controls overlay controller, responsive shell, transparent dismissal layer, inert closed state, Escape focus return, and global-sidebar mutual exclusion as Backtest. The comparison and Backtest overlays keep separate session-storage keys, so opening one never changes the remembered state of the other. Market-cap history is derived from authoritative cached prices and point-in-time Yahoo-reported shares outstanding, with SEC company facts and filing-level XBRL as rate-limit fallbacks. Funds without company-facts shares use SEC Form N-PORT net assets. For the latest trading day, Longbridge `mktcap` and `last_done` provide an independent implied-share cross-check and the preferred current point. Non-US market caps are converted at the same-date daily Yahoo FX close into the immutable USD base currency; the comparison axis remains America/New_York. The service records matched, review, or diverged status after normalizing comparable providers to the same price; missing pre-disclosure periods remain unknown, and current Longbridge shares are never backfilled into older dates.

Price and Market cap reuse one mounted sidebar form during same-page metric hydration. The selected metric, title, result main, Price-only chips availability, and 5-versus-10 ticker constraint synchronize from the returned canonical document without replacing the form or creating another document navigation. Metric intent is latest-wins: closing the progress dialog and selecting the other metric cancels the stale hydration token before starting the new request. Invalid ticker sets are rejected before mutating the selected metric, and a request that would move more than 5 Market cap tickers into Price stays in Market cap mode with a validation prompt rather than silently dropping the extra selections. The segmented metric shell exposes a radiogroup label and visible keyboard focus ring while retaining the existing elastic pill motion. A small pre-app navigation guard records comparison URLs and preserves the target workspace's remembered query if a user activates a workspace link during the page-script loading gap; once the full app binding is ready, the normal optimistic navigation path remains authoritative.

The Market cap canvas preserves every positive value as an absolute USD amount. When the visible positive maximum is at least 6 times the positive minimum, the Y scale becomes logarithmic so materially different capitalization tiers remain readable; a narrower span keeps the ordinary linear scale. Zero or negative placeholders mean unavailable history and are converted to Canvas gaps only at the presentation boundary. They are never rendered as a zero market cap or used to expand the logarithmic domain. Tooltip values remain absolute and currency-prefixed under both scale types.

## Data ownership

- `market_store/`: cached price histories, profiles, and logos.
- `settings_store/`: device-local settings and investment ledger data.
- `config.toml`: versioned defaults and UI labels.

Investment buy/sell cost attribution is a browser-side replay concern owned by
the shared `data-utils.js` engine. It tracks open lots inside each broker,
account, ticker, and currency scope, then aggregates the scoped results for
display. The persisted `Settings -> Investment` preference selects the matcher
(`lowest_cost_first` by default, with FIFO, LIFO, and moving-average options).
Broker-reported closed-trade P&L remains authoritative; security-transfer basis
reconstruction is explicitly labelled FIFO reconstructed in its transfer-basis
detail and remains separate from the selected buy/sell matcher shown in Stock
details.
Matched security receipts replay the individual carried allocations in both
ordinary lot replay and snapshot-boundary replay. Each allocation preserves
its share of the evidenced total basis, including when quantities are converted
to the position's split basis. A legacy receipt with only an evidenced total
retains that total. A nonempty allocation list must reconcile its quantities
and costs before it can support P&L.
An evidenced FIFO-reconstructed transfer may consume FIFO lots when the
available inventory reproduces that exact basis. Earlier selected-method sales
can leave a different inventory; in that case preserve the existing matcher
and adjust residual costs without inventing unavailable historical lot identity.
Remaining lot costs must sum to the residual total basis, without negative lot
prices or cost lost through per-lot clipping. Full liquidation must realize the
same residual basis previously reported by Holdings.

In All brokers Stock details, Lowest-cost lots first displays the Portfolio
value for qualifying sales by default. The Investment setting `Show broker
realized P&L alongside portfolio` adds the broker-scoped figure to those rows.
Broker-scoped P&L supplies the displayed amount when Portfolio attribution is
unavailable or a broker filter limits the view. Portfolio attribution replays recorded
trades in a single inventory per security and currency. It matches a sale's net
proceeds against the cheapest available basis and consumes each share once.
When the order of same-day cross-broker executions is uncertain, that day's
acquisitions enter the pool after that day's sales. Verified internal security
transfers remain neutral in this replay. Broker-based reconciliation and portfolio
valuations continue to use the scoped results described above.

Locally stored user assignments can reserve whole acquisitions for a specific
portfolio sale. The reserved quantity must cover exactly the sale quantity;
any remaining portfolio activity uses the ordinary chronological matcher over
unreserved lots. A user-confirmed same-day pair can establish eligibility when
the recorded intraday order is uncertain. The display identifies an applied
assignment and uses recorded acquisition costs and sale proceeds, including
evidenced fees. Assignments are stored in the Investment preferences and apply
to the `All brokers` Portfolio figures in Stock details and the Holdings daily
realized badge. Cumulative Holdings P&L uses the scoped reconciliation.

Futu statement and email cash distributions with an explicit symbol in the
source description resolve their missing ticker during normalization. The same
rule applies to dividends and their withholding, so the Holdings realized
total includes the signed net distribution in the existing ticker scope.

When a broker performance snapshot is older than its position snapshot, the
browser reads the performance snapshot's own canonical broker-snapshot as-of
date to determine which later trades supplement realized P&L. The position
snapshot remains an inventory-validation boundary only. A newer position
snapshot must never suppress a trade that is later than the performance
snapshot.
When a broker provides a validated current-position snapshot, explicit order
history coverage, and a quantity-reconciling complete replay, the same engine
may attest realized P&L for open lots; rolling or incomplete histories remain
unverified. An HSBC snapshot held in `review` qualifies only when its single
review reason is a Portfolio paste without the market-data update timestamp:
that reason leaves the capture moment unbounded, and the per-ticker quantity
match still withholds attestation from any ticker the Portfolio does not
reflect. Every other review reason, alone or combined, stays unverified.
The normalized Investment API emits one reconciliation record for every
broker/account/ticker scope. Each record carries `coverage_status`, independent
performance and position `as_of` boundaries, transaction-history coverage, and
the supplemental `replay` requirement and status. A performance snapshot that
needs later fills remains partial until the browser proves the replay; an
unavailable replay cannot be promoted to complete.
Holdings, Stock details, and historical timelines consume that same canonical
record, including its snapshot baseline, post-boundary increment, and dated
realized-P&L map. The reconciliation invariant is
`snapshot baseline + boundary increment = current realized P&L`, and the dated
map must sum to the same current value. The legacy ticker-level performance
fallback is compatibility-only and is eligible only when the sole account has
the same complete reconciliation and no replay requirement.

Realized and unrealized P&L have independent availability contracts. Realized
P&L requires complete account-level reconciliation and its own currency
conversion evidence. Unrealized P&L requires current quantities, verified
remaining cost, a usable price, and current valuation FX; a flat position has
no unrealized exposure. Missing historical realized proof does not invalidate
known current unrealized P&L, and missing current cost does not erase an
independently verified realized result. A partial realized subtotal is never
presented as the complete ticker total. Cumulative P&L requires both components
to be complete. Explicitly unresolved security transfers retain their hard
availability block, and unconfirmed execution prices never become verified
cost merely to produce a number.

A `grant` always opens a zero-cost lot, regardless of broker. A source-reported
grant value remains immutable transaction evidence and cannot be replayed as a
purchase cost basis. This includes IBKR stock grants; separately evidenced paid
purchases retain their own net acquisition cost.
The shared `aggregateInvestmentScopedPositionStates` helper owns the common
scope-to-ticker aggregation contract. Stock details replays the same scopes
independently at every visible chart point before calculating the aggregate
average-cost curve. A canonical ticker with multiple position currencies is not
reduced to one raw-unit average; its combined cost, market value, unrealized P&L,
and total P&L remain unavailable unless an authoritative snapshot provides a
valid aggregate basis. Converted account-level realized P&L evidence remains
  available in the scoped breakdown, even when the combined row remains
  unavailable.
Unknown carried basis on a security `transfer_in` is represented by an explicit
zero-cost lot while retaining the scope's unknown basis status. This preserves
the lot identities that existed before the receipt without fabricating the
transferred cost basis.

Tests must not rely on or mutate real device-local data. Unit tests patch store paths; browser tests avoid committing write actions.

## HSBC pending-sell transaction valuation contract

HSBC's posted USD Savings Ledger balance and current Portfolio position
snapshot remain the authoritative broker facts. The bank's Available balance
is separate audit evidence. Pending settlements remain a display projection,
are applied exactly once, and must not be treated as settled cash.

For row-level transaction valuation, the browser applies the following explicit
projection contract:

- The current authoritative broker position snapshot is treated as the
  post-trade endpoint for the broker's visible transaction sequence.
- The sequence is replayed in reverse. A pending sell row is valued using the
  current virtual holdings, representing the holdings immediately after that
  sell. After valuing the row, its sold quantity is added back before an earlier
  row is valued. This keeps sequential pending sells distinct; a later sell is
  not retroactively applied to an earlier sell row.
- `Market value` is the sum of each virtual holding quantity multiplied by the
  last available close in that trading day's one-minute intraday series. If no
  usable intraday row exists, the existing daily close fallback is used.
- `Equity` is the row's displayed broker cash projection plus that row's
  `Market value`.
- An unmatched pending buy or sell replaces only the native USD component
  with the posted USD Savings boundary. Foreign balances remain on that row's
  dated per-currency replay, are converted at that row's date, and are combined
  with the signed source-bounded pending amount exactly once. Historical USD
  settlement corrections are not added again to this authoritative USD basis.
  A later current-balance override must not conceal an earlier row's cash loss.
  When a buy preserves its sequential USD replay, private dated native balances
  still carry any eligible foreign-currency anchor into history presentation;
  neither a future anchor nor this private projection changes current Holdings.
- Because exact execution timestamps are unavailable, this convention is a
  deterministic display approximation. It must not be presented as a precise
  fill-time or settlement-time valuation.
- A DKIM-authenticated HSBC execution-result email may provide a second-level
  notification-time proxy for a date-only order. The reconciliation must match
  the order identity, direction, ticker, and total quantity; settled-order
  price normalization may be audited separately and must not be mistaken for
  the email's notification time.
- When a prior import stored that email-derived proxy in Asia/Shanghai wall
  time, a later verified Gmail reconciliation may refresh all matching HSBC
  orders into the canonical America/New_York wall time without changing
  prices, settlement evidence, or booking dates.

## Investment equity replay contract

The Investment overview curve is a deterministic historical replay, not a
second broker balance ledger. Its accounting boundaries are explicit:

- The canonical replay order is the broker ledger booking date. Execution
  datetime, source row, and stable ledger identity are tie-breakers within the
  same booking date; an earlier execution timestamp must not move a row into an
  earlier equity day.
- A cash settlement or available-cash boundary is valid only on its own ledger
  date. A source row may retain a future settlement date as evidence, but its
  balance must not replace cash on the execution or booking day.
- Transaction History applies an HSBC settlement correction only to the
  posting's exact customer-account, cash-account-type, and native-currency
  scope. A cash row may retire that correction only when its ledger date is
  later, or when both rows have the same immutable source-sequence digest and
  the cash row is not ledger-older than the settlement boundary. Same-day
  evidence from incomparable sequence domains fails closed. A bound-transfer
  predecessor may move ahead of its receipt, but that constraint cannot move
  the receipt behind unrelated same-day transactions.
- The immutable physical posting identity is `(SHA-256, source row)`, independent
  of presentation kind, sequence marker, or cash direction. One physical row
  cannot belong to two owners or two legs. Direct-cash and structured-posting
  SHA, row, date, amount, balance, account, currency, and account-type aliases
  form a closed evidence domain; a conflict removes the synthetic boundary and
  marks both the owner and direct cash history provisional.
- Same-day pasted HSBC cash rows follow ascending ledger sequence. Downloaded
  newest-first USD Savings CSV rows are normalized into chronological replay
  from their reverse physical row order. The replay retains the internal
  per-cash-account ledger alongside aggregate currency balances so a settlement
  boundary for one USD subaccount cannot absorb another USD subaccount.
- A direct cash row becomes a scoped balance boundary only when it satisfies
  the direct-cash evidence contract; otherwise its amount is an unscoped
  same-currency delta. A settlement boundary adds its correction to the whole
  native-currency broker balance, so its correction base is the exact scoped
  balance plus the unscoped delta of that currency when that scope is the only
  same-currency scope. With several same-currency scopes and a nonzero unscoped
  delta, attribution is ambiguous and the boundary fails closed.
- Direct-cash SHA aliases (`source_sequence_sha256`, `source_file_sha256`,
  `statement_pdf_source_sha256`) must name one artifact. When a statement PDF
  corroborates a CSV or pasted-text cash row, the merge keeps the PDF filename,
  period, and balance fields but records the PDF digest as
  `statement_pdf_corroboration_sha256`, outside the alias set.
- A legacy paste or CSV row with only a PDF digest and no PDF row identity
  cannot pair its local row number with that digest. A non-USD HSBC statement
  can establish a daily close when the artifact, period, account, currency,
  signed amounts, and running balances support a connected chain with a
  unique endpoint. A cycle requires a verified prior close. Ambiguous or
  conflicting evidence leaves the independent direct-boundary rules in force.
  USD Savings retains its separate securities settlement rules.
- A pasted HSBC page numbers its rows in ascending ledger order, so a direct
  cash row's `row_number` equals its `ledger_sequence`. A legacy pasted USD
  Savings row (`hsbc_usd_account_text`) may also carry the CSV
  `ledger_sequence_order: chronological` marker; the marker restates that same
  order and is accepted only when the row and ledger sequence are identical.
  Any other non-CSV kind, a divergent sequence, a direction override, or
  another marker value still fails the direct-cash contract. Settlement
  postings from non-CSV sources must omit the marker in both the Python
  importer and the browser.
- USD Savings CSV rows written before the chronological provenance contract
  lack `source_sequence_sha256` and `ledger_sequence_order`. Merging the
  current CSV through the import commit pipeline, with the configured HSBC
  account, upgrades them in place and re-points settlement postings to the
  same sequence domain. The parser is registered, but no HTTP or UI import
  mode exposes it yet.
- Historical equity is settled bank cash plus signed pending-settlement cash.
  When an HSBC buy or sell has matched future SEC postings, each exact posting
  accrues as a payable or receivable on the trade's booking date while the
  position changes on that same date. The posting clears only at its own
  settlement boundary; settlement therefore transfers value between pending
  and settled cash without changing equity.
- Overlapping settlements are tracked by owner transaction and posting amount,
  not by sign. Settling one buy cannot clear a later buy's payable merely
  because both amounts are negative. An unmatched order uses the existing
  source-bounded provisional pending amount until evidence is available.
- A confirmed internal cash-transfer pair is cash in transit between its two
  legs. The history-only bridge may keep the curve continuous until the receipt
  is posted, including a documented currency conversion or fee difference.
  Transfer rows remain excluded from external funding attribution.
- The raw aggregate cash, current Holdings Cash, Cash equivalents, and Total
  equity fields represent actual broker-account balances. History-only bridge
  fields must never modify the current endpoint.
- Authoritative ending-cash and position snapshots are dated boundaries. They
  may calibrate a replay row only when that row's booking date is on or after
  the snapshot's explicit as-of date. The final chart point must reconcile to
  the current Holdings endpoint. If a current cash-equivalent quote is valid,
  both surfaces use that quote; the historical money-market anchor is only a
  fallback when no usable live price exists.
- An explicit per-currency ending balance map (`ending_cash_by_currency`)
  holds native balances, including authoritative zeros. A base-currency scalar
  beside it, such as HSBC `ending_cash_base_currency`, is that currency's own
  balance, never total cash. Each native balance anchors only its own currency,
  from its own as-of boundary: HSBC uses the latest post date of that
  currency's `hsbc_cash_component_post_dates`, and a currency with an undated,
  malformed, or non-summing component stays on its replay balance. Other
  brokers use their shared snapshot as-of date and time. Anchored Cash is the
  sum of the projected native balances, each converted once at the row date,
  and a later direct balance in a currency retires only that currency's
  anchor. A declared map whose entries are malformed or conflicting stays on
  the replay instead of falling back to the scalar. A scalar-only snapshot
  remains total cash valued in the base currency.
- A current broker cash snapshot may project onto the latest broker row for
  Holdings, but HSBC settlement-boundary corrections must use that row's
  pre-projection broker ledger. Current presentation state must never enter the
  historical aggregate correction base or cancel earlier settled proceeds.
- Current broker and aggregate cash use only the top-level daily market FX
  history, separately retained from transaction execution and statement rates.
  The latest applicable market rate must be on or before the valuation date and
  at most seven calendar days old. This availability window permits weekends
  and short market closures; it does not certify that a provider has published
  its latest close. Missing, invalid, future-only, or older market FX leaves
  nonzero foreign-currency current Cash and Total equity unavailable while
  retaining native balances. Base-currency and zero foreign balances need no FX.
  Historical transaction, chart, and reward conversion keeps its dated accounting
  timeline, including evidenced execution rates. Card reward FX cannot supply
  current investment cash valuation.
- A dated native-currency anchor already holds its currency's settled balance.
  Transaction History therefore retires every settlement correction in that
  currency on an anchored row instead of adding it to the anchored Cash again.
  A settlement posting dated after the anchor cannot be ordered against it, so
  its correction is retired as well and every row that uses the anchor is
  provisional. The Overview replay corrects the unanchored replay basis and is
  unaffected.
- Broker-reported accrued interest is a separate NAV component:
  `broker_total_equity = broker_cash + broker_market_value +
  broker_interest_accrual`, and aggregate equity adds each broker's accrual
  exactly once. The IBKR importer retains the statement's `Interest Accruals`
  NAV row and `Ending Accrual Balance` as a dated `interest_accrual_snapshot`
  on the broker snapshot evidence, with the account base currency and native
  per-currency balances. The browser consumes the derived
  `interest_accrual_snapshots` boundaries. A boundary is authoritative only on
  its own as-of date; it never enters cash, is never carried to later dates,
  and a disagreement or missing evidence remains unknown rather than zero.
  Daily equity materializes an eligible boundary as an observed date even when
  no transaction or trading close lands on that date. If conversion into the
  workspace base currency lacks dated FX evidence, equity is unavailable rather
  than assuming parity or replacing the accrual with zero.
- Daily security valuation uses an end-of-day close on a split-only basis and
  a dynamic end-of-day position converted to that same split basis. Reverse
  splits use a factor below one. Dividend cash stays in the cash ledger and
  must not be embedded in a total-return-adjusted price series.
- When local close history starts after a split, the earliest verified
  non-trivial factor applies backward to earlier position trades that lack a
  same-day close. This preserves a flat historical position as flat rather
  than creating phantom shares from mixed share bases.
- The Investment API checks each loaded daily cache against the earliest
  ledger date that requires that ticker's valuation. If an existing cache
  starts later, it requests one full historical refresh through the resolved
  lineage store. If the provider still cannot supply an earlier authoritative
  close, the affected point remains unavailable and the coverage failure is
  reported; no transaction price, remembered quote, or fabricated value is
  substituted.

The implementation lives in `app/web/static/assets/js/investment.js` and
`app/web/static/assets/js/investment/data-utils.js`; regression coverage must
assert both historical continuity and current-endpoint equality.

## Stock details tooltip income

Stock details shows cumulative net dividends and realized trading P&L in the
portfolio base currency through the hovered ledger day, including earlier
dates outside the selected range. Net dividends use the Metrics classification
for distributions, payments in lieu, signed withholding and tax corrections.
Transfers and reinvested shares earn no additional income at acquisition.
The tooltip uses the Holdings realized timeline and each account's conversion
rate. When a broker baseline combines income with an earlier or later disposal,
cash returns to its posting date. Other realized adjustments stay separate.
The overnight endpoint identifies the session date if it differs from the
quote's calendar date. A missing basis leaves trading P&L unavailable.

The right margin of a current chart lets the pointer reach the last live
quote even when a nearby trade marker overlaps it. The position and income
include postings through the trading date. If the ledger is ahead of the
latest price, hovering in the margin shows the latest posting day with
market value and unrealized P&L unavailable. This adds no price point and
leaves the prior close and its historical position intact.

## Overview Tooltip P&L contract

Daily chart points reuse a history of posting-day shares and cost by lot scope.
The Holdings replay captures each state before current broker snapshots replace
any values. A lookup combines the open scopes, values them at the point's prices
and exchange rates, and adds the dated cash component to the realized timeline.
A partial replay order, a later split hint, an out-of-order fill, or a backdated
statement rate can invalidate a prefix. Those points and intraday observations
use the original as-of replay. Missing evidence still makes the affected
component unavailable.

Overview Tooltip P&L is not Equity less funding flows.

- Realized P&L follows the Holdings attribution. The Holdings ticker summaries
  behind the current Realized P&L are split into a dated timeline, and a
  historical point sums the events dated on or before it plus cash rewards,
  interest, and standalone fees effective at that point. The latest point
  therefore reconciles to Holdings.
- An independently supported daily replay that reconciles to an undated
  broker total preserves the transaction dates, including short covers and
  fund redemptions. Replay uses the signed execution cash and the account's
  lot selection. Foreign gains and losses retain their base-currency
  conversion even when they offset over the full history.
  For a confirmed closed position, its cumulative trading result is known
  once its final disposal has occurred. Separately dated dividends and taxes
  enter on their own dates, including after liquidation. If the allocation
  among several disposals cannot be verified against the broker, the tooltip
  can still show the complete dated ledger balance as `Realized P&L (ledger)`.
  The cumulative label identifies that same basis. If neither source covers
  the requested date, the affected total is unavailable. Later points carry
  the confirmed balance forward. The closing boundary does not date the
  broker report or assign the residual to the individual closing sale.
- Per-sale reconstruction dates are used as-is. A broker performance baseline
  (`baselineRealizedPnlLocal`) is dated to the scope's last `sell` or
  `transfer_out` on or before the baseline's performance as-of date, the
  latest date by which that realized amount must have occurred. It is never
  dated to the performance artifact's own as-of date. A ticker-level remainder
  uses the ticker's last disposal. An account residual without a supported boundary,
  or a ticker remainder without a disposal, enters only the latest daily point
  or the current Holdings valuation.
- Unrealized P&L remains a point-in-time tax-lot replay using ledger entries
  effective at that point and its observed historical close; incomplete basis
  or valuation evidence is unavailable rather than fabricated. Its replay basis
  is not yet rolled back from the Holdings lot state, so it can differ from
  Holdings methodology on dates where it is available.
- A chart point valued from current Holdings reuses that summary for all three
  values, including when live quotes are inactive. Cumulative P&L is realized
  plus unrealized when both components are complete.

## High-precision Overview intraday equity valuation contract

The high-precision Overview curve (`1W` and `1M`) is a historical minute-close projection. It must
not interpolate prices or use a remembered transaction quote as a substitute
for market-close evidence.

- Each visible minute uses the latest replay snapshot that is effective at that
  minute. Holdings and display cash therefore change together when a trade
  becomes effective.
- A trusted normalized regular-session execution time becomes effective on the
  following one-minute point, after the source bar's close is observable. A
  date-only transaction, the project convention time `20:00:00`, and any
  pre-market, post-market, or final-minute record become part of the next
  trading-day opening state.
- Realized P&L follows the same minute boundary as open lots. A timestamp is
  usable when the verified account replay reconciles its transaction amounts
  to the daily realized result. Date-only balances become visible from the
  next trading-day opening on the minute chart. The daily chart retains the
  full daily result and the current Holdings point uses current totals.
- For every held ticker, price is the latest positive one-minute close observed
  at or before the visible minute. The price is carried across sparse minute
  gaps. If the ticker has no usable one-minute row for that trading day, the
  latest available daily close on or before the valuation date is used. If
  neither price exists, the point is unavailable rather than valued at zero.
- Transaction prices, cached last-known prices, and broker snapshot prices are
  not historical closing-price fallbacks. Money-market anchors remain valid
  for their designated cash-equivalent positions.

During US overnight, pre-market, and post-market sessions, the high-precision
Overview ranges retain the completed regular-session minute curve through the
exchange calendar's scheduled close. They connect its last available point to
one live valuation at the newest eligible observation's New York minute,
which can precede the overnight trading date. A separate valuation timestamp
records when the total was computed. When the US session is active, all
held US securities that require market prices must have live observations
before Overview can append a live total. The live valuation equals Holdings
Total equity. Future minutes remain unavailable until the session starts.

Daily-range equity and Stock details price views also keep their observed
regular close and connect it to one eligible extended-hours endpoint. A
Stock details minute view preserves its observed OHLC candles and draws a
price segment from the last candle close to the eligible quote. The live marker
uses the rendered endpoint's coordinates. An unavailable or ineligible quote
leaves the historical curve at its last observed point.

## Longbridge performance-calibration contract

Longbridge HK and SG may supply an account-scoped, cumulative closed-position
P&L value when the local tax-lot history is incomplete. The value is explicitly
labelled `user_confirmed_broker_performance_calibration`; it is authoritative
only for that broker/account/ticker scope and does not imply an independently
reconstructed lot history or an account-balance snapshot. Calibration fixtures
remain synthetic and are kept out of user-facing documentation. Shared tickers
remain separate broker/account scopes before any all-broker aggregation.

The Longbridge paired-file importer retains both exact uploaded Fund Details
and History Orders files as SHA-256-addressed source artifacts in one bundle.
Those files prove the imported ledger and replay context, not the calibrated
P&L value. The broker P&L calibration itself has no invented as-of date or raw
report artifact. A future broker-native performance report must carry its own
source and replaces the complete fallback scope rather than blending the two
sets of values.

## High-risk invariants

- Broker imports are incremental and must remain idempotent.
- The production import composition holds one reentrant ledger lock from
  reading existing evidence keys through merge, materialization, atomic write,
  cache invalidation, persisted readback comparison, and evidence verification.
  A later legitimate import cannot change the snapshot being verified. A
  corrupted readback or source artifact still fails verification.
- Schwab securities rows with an explicit execution-status column must name a
  recognized executed state or an explicitly executed partial quantity in a
  supported canceled or working state. Price and order quantity alone cannot
  establish a fill; unfilled and unknown states are skipped with a warning. Standard
  Transactions exports without Status remain supported, and posted cash rows
  are not subject to this securities-only filter. An explicit filled-quantity
  column owns the executed quantity; a missing or zero fill never falls back
  to the requested order quantity. Stated amounts must still reconcile.
- Schwab provisional reconciliation reserves unique exact-price executions
  before considering explicitly evidenced limit-price improvements. Every
  match is confined to account, ticker, side, currency, absolute quantity,
  and eligible trade dates. Existing linked executions remain reserved for
  their own reference. A favorable-price fallback requires structured
  `order_type=limit`, `execution_status=FILLED`, and `limit_price_raw` equal
  to the provisional price. Only a lower buy price or a higher sell price is
  eligible; rows without this evidence remain strict. Multiple eligible fills
  fail for review rather than selecting the nearest price. A separate
  legitimate execution is retained as its own transaction.
- Timed thinkorswim workbook rows require a side- and ticker-consistent
  `TOS-PAGE-...` reference and matching Hong Kong timestamp. Explicitly
  user-confirmed date-only Schwab workbook rows use a stable
  `USER-REPORTED-...` reference, `source_has_intraday_timestamp=False`,
  `datetime_precision=day`,
  `execution_evidence_source=user_confirmed_trade_report`, and
  `requires_manual_official_reconciliation=True`. This path matches exact
  price and quantity without treating a conventional workbook time as an
  execution timestamp or creating a synthetic TOS reference.
- Linked provisional Schwab BUY and SELL trades retain their original
  eligible dates before and after CSV reconciliation. For timed page rows,
  these are the Hong Kong page date and the actual converted New York date;
  conversion observes daylight-saving rules and introduces a previous-day
  candidate only when it crosses midnight. Day-only rows retain their
  originally accepted ledger and Hong Kong source dates. Their linked window
  is reconstructed from the archived manual record only after its provisional
  reference revalidates against the link, never from an arbitrary saved date
  list. The native linked date is retained for compatibility. Exact-fill
  ambiguity and quantity, price, fee, and net-amount revision guards remain
  active within this same window on repeated imports.
- An official Schwab match preserves the CSV execution price, fee, net amount,
  and native date while archiving the superseded manual record, source digest,
  entered time and precision, eligible dates, and matching method. Both paired
  CSV artifacts and the original workbook remain immutable evidence. Replaying
  the original provisional row cannot reclaim another execution or overwrite
  its authoritative replacement. Reparsed workbook rows recover omitted
  confirmation metadata only from the same archived workbook digest, sheet,
  row, scope, and economics. A changed consumed reference or conflicting
  immutable row fails review. An eligible paired import first independently
  replays the native incoming history against its own Positions boundary,
  then validates the merged scoped ledger. A covered mismatch rejects import.
  The durable fresh claim is `summary.schwab_merged_positions_validation`.
  The fresh result carries its own scope and source instead of inheriting the
  incoming file's matched flag. Partial native coverage, unsupported split
  semantics, uncertain time boundaries, and an already selected newer snapshot
  produce no new merged-validation claim.
  Newer Positions evidence supplies native account cash; a transaction-only
  manual import cannot fabricate or clear that balance.
- CMB Wing Lung email builders retain only explicitly executed quantities and
  prices. A canceled order may contain a real partial execution; its requested
  quantity and limit price are never a fallback for missing execution evidence.
  Incomplete purchase history emits a warning while retaining an evidenced
  sale, since earlier purchases may already exist in the incremental ledger.
  It cannot authorize a synthetic zero-cost grant. The legacy grant-inference
  callable remains available for compatibility but returns no inferred records.
  This contract applies to the Python email builders and import registry; it
  does not establish a browser email-upload workflow.
- Browser investment writes require a local same-origin request and a
  session-bound CSRF token. Cross-site forms, non-local rebinding hosts, and
  requests without the rendered session proof fail before request bodies reach
  an investment parser or persistence boundary. The Flask secret is regenerated
  per server process, so a restart invalidates tokens rendered earlier. The
  Investment import dialog therefore refreshes the token from the same-origin,
  non-cacheable `GET /api/investment/session-token` route when it opens, keeps
  Import disabled until that succeeds, and refreshes it again immediately before
  each validation or import write. A refresh never bypasses the write boundary.
- IBKR is an offline import-only integration. Official CSV and GainsKeeper files,
  plus user-pasted Trade Notifications text, may enter the ledger. Pasted trades
  are provisional current-moment evidence and matching CSV or GainsKeeper rows
  supersede their rounded values. Flex Web Service, Client Portal, Gateway,
  credentials, sessions, market data, and order-routing must not be reintroduced
  without an explicit user-approved architecture and security decision.
- For one IBKR account and trading day, authoritative file snapshots are selected
  by exact observed time before row completeness, so a later CSV or GainsKeeper
  observation cannot be replaced by an older manual app capture. The compatibility
  broker summary must mirror the same verified CSV interval-union performance
  snapshot, including only reconciled uncovered tails; it must not expose a
  separate closed-trade subset.
- Zircon (HK) exposes the offline generic fallback-workbook integration. The
  downloadable XLSX provides controlled broker, transaction-type, and currency
  lists plus typed date/date-time and numeric validation. Date-only entries
  default to 23:00 Asia/Hong_Kong time. Trade totals are derived from Quantity,
  Trade Price, and Commission; Amount is used only for non-trade cash activity.
  The standard parser and exporter support up to 10,000 transaction rows; the
  blank template validates and formats its first 2,000 input rows, while
  populated exports extend those controls to the complete selected scope.
  Exported Reference IDs use a stable source fingerprint rather than browser
  display order, with deterministic collision suffixes for repeated broker
  references. Source rows that cannot satisfy strict security or cash sign
  rules are represented as annotated signed `Adjustment` rows, and a populated
  workbook must pass the same parser before it is returned to the browser.
  A currency conversion is represented by exactly two Forex trade component
  rows sharing broker, account, timestamp, and Reference ID. One signed Amount
  removes the sold currency and the other adds the acquired currency. Manual
  reconciliation scopes the shared correction identity by leg currency so the
  pair cannot collapse during an incremental correction.
  Its prevalidation endpoint runs the same parser as the
  commit route but never reaches persistence. The exact validated workbook must
  be resubmitted through the immutable-evidence and readback-verified commit
  boundary.
- Stock details exports its active, filtered transaction scope through the same
  typed workbook builder. The `No specified broker` import selector is a
  broker-neutral entrypoint to that shared parser; each workbook row, rather
  than the selector, remains authoritative for broker identity.
- Investment source evidence is immutable, SHA-256-addressed, capacity-bounded,
  and verified under the ledger lock at the import commit and persisted-readback
  boundary. Application startup and read-only ledger browsing intentionally
  require only the portable SQLite ledger; an explicit verifier checks the
  sidecar when evidence validation or a later import is required. A ledger
  manifest must never retain raw uploaded Base64 bytes.
- Each distinct source-artifact manifest digest maps to exactly one immutable `.bin` file at `investment_evidence_dir_for(ledger_path) / <sha256>.bin`; identical source bytes reuse that file. The evidence directory is derived from the ledger stem as `<ledger-stem>_evidence` and is not an independently configurable store.
- Historical sidecars may be recovered from an explicit broker-export archive
  only when both SHA-256 and byte count match the ledger manifest. The recovery
  command is all-or-nothing by default; its explicit partial mode writes only
  exact matches and leaves every unmatched digest visible to strict verification.
- `commit_investment_import` requires both the source-evidence materializer and persisted-payload verifier. Every production import path must provide and execute both callbacks; neither is an optional escape hatch.
- Evidence materialization, persisted-manifest verification, and `clear_investment_store` evidence-directory removal all hold the same reentrant `market_store_file_lock(ledger_path)`. A per-artifact file lock is supplementary and must never replace the ledger lock for an operation that changes or validates the manifest-to-directory relationship.
- Manually confirmed internal-transfer bindings are durable ledger facts. Import
  adapters must preserve their cross-import leg identities and must fail back to
  explicit review when an identity becomes ambiguous.
- IBKR Transaction History cash rows with an omitted currency are treated as
  base-currency-equivalent USD evidence only for manual matching to CNH bank
  withdrawals. Candidate ranking converts the CNH leg with the transaction-day
  CNY/CNH-per-USD FX history; the raw CNH amount is never compared as USD, and
  FPS is not inferred as a transfer fee. The persisted binding remains an
  explicit user-selected pair.
- Authoritative broker position snapshots reconcile synthesized grant quantities.
- Mixed-broker payloads retain authoritative position snapshots per broker/account;
  a scoped HSBC Holdings view may use its Portfolio snapshot even when the global
  portfolio intentionally disables a single top-level snapshot.
- HSBC Available cash calibrates cash-account rows, not individual unsettled order
  rows, and remains separate audit evidence. The posted Ledger balance is the
  authoritative USD cash boundary. The current display projection applies the
  source-bounded signed net of visible unsettled buy and sell orders exactly once.
  Unposted sell clearing-fee evidence is retained as unapplied metadata and remains
  excluded until a settled cash posting confirms it.
- All-brokers account-balance fields retain the aggregate broker cash ledgers and
  source-bounded pending buy/sell settlement amounts. Internal-transfer bridges are an
  external-flow attribution layer only; they must not subtract from the cash or
  equity balance displayed by Holdings.
- HSBC copy/paste and full monthly PDF imports preserve separate USD, HKD, and CNH cash ledgers. Each evidenced cash balance remains scoped by HSBC broker, account, account type, and currency until aggregation, so an RMB Savings zero cannot overwrite or offset USD Savings. A new balance boundary also removes same-currency replay deltas without verified subaccount scope, preventing stale trade cash from being double counted beside a later statement balance. An offshore-RMB statement label such as `CNY` is raw provenance only; the canonical HSBC currency is `CNH`.
- HSBC copy/paste first uses a read-only preflight. USD, HKD, and CNH cash pages can sync with Portfolio and Order Status both empty. A USD securities refresh requires both securities pages. Cash-only sync preserves the existing Portfolio snapshot and merges balances per account kind and currency. When a USD cash-only sync advances the posted date, it carries the page's Ledger and Available balances together when both are supplied. Existing securities orders remain subject to the same posting-based settlement checks.
- HSBC cash-only USD corporate-event attribution belongs to the atomic ledger
  merge, not the standalone paste parser. The merge inspects only a new,
  unlabelled USD dividend row. Candidate ticker names may come only from exact
  same-account USD HSBC Order Status records or USD positions in that account's
  broker-scoped snapshot. Missing-currency and non-USD candidates fail closed.
  Eligible quantity is replayed only from those Order Status records strictly
  before the dividend ex-date; the snapshot never substitutes for historical
  quantity. Local dividend histories are loaded as
  one fail-closed candidate set. A unique amount match may add derived
  attribution metadata, while missing, unreadable, or ambiguous evidence keeps
  the ticker empty. A matching ledger row that already has a ticker bypasses
  inference so manual and statement provenance cannot be rewritten by a later
  long cash-page paste.
- HSBC sell settlement references retain principal and fee postings as separate
  ordered components. A sell's all-in realized proceeds use those components
  only when one positive principal, one or more negative fees, and both raw and
  normalized order commission fields agree. The same evidence covers both a
  principal-only normalized amount and an amount that is already net of the
  fee, without double counting.
  Provenance repair is atomic: missing fields are staged, the entire owner and
  posting group is revalidated, and no partial SHA or cash-subaccount repair is
  retained when any leg crosses an evidence domain.
  Cash replay remains owned by the ordered settlement postings.
- An HSBC Limit Price Order with a separately posted sell deduction can confirm
  cash settlement without confirming the gross execution price. When Order
  Status supplies only a limit, price certainty remains unconfirmed in the source
  metadata. Verified ordered cash postings still own cash and realized proceeds. An estimated gross amount cannot establish a settlement
  residual. Reimporting the same complete transaction identity preserves its
  existing settled price evidence while accepting new cash evidence; it must
  not replace that price with a lower-authority limit.
- Every accepted HSBC pasted page is retained as exact UTF-8 parser-input bytes
  in one fingerprint-addressed immutable evidence bundle. The Portfolio
  snapshot stores `market_value` as exact `quantity * last_price`, preserves the
  broker's compact rounded row value separately as `reported_market_value`, and
  reconciles the calculated position total to the exact Portfolio total when
  that total is present. A holdings mismatch against visible Order Status rows
  is labelled as a partial-history comparison; it does not invalidate the
  authoritative current Portfolio snapshot.
- A cash-only pasted artifact's period metadata is the earliest through latest
  posting date visible in that capture. It describes the retained evidence
  range and does not claim that the capture is a complete monthly statement.
- HSBC monthly PDF imports accept one unordered bundle of full monthly cash statements, including a summary-only statement with no transaction history, while retaining the legacy composite-plus-Investment-services pair path. Full monthly cash rows carry per-currency balances and quoted conversion-rate provenance; paired investment rows still own security identity, and paired composite rows own reconciled USD cash. Historical statement snapshots cannot supersede a newer live paste snapshot.
- BOCHK imports accept one or more full Consolidated Statement PDFs per batch.
  The customer number is the parent account, while full deposit-account numbers
  and short subaccount identifiers remain source-scoped. HKD Savings and HKD
  Current remain distinct subaccounts; separate CNY/RMB (canonical CNH) and USD
  sections under one printed short marker remain separate cash ledgers, with
  that marker retained as raw provenance. The parser anchors the rightmost
  amount as the balance, reconciles each subaccount's running balance, rejects
  composite page-header continuations, and fails closed on non-zero securities
  cash activity because this adapter is cash-only. Its period/count/balance
  metadata is broker-scoped so it survives a mixed ledger.
- The browser UI exposes only the BOCHK PDF path. The backend retains a tested legacy fallback for `broker=boc_hk` with `zircon_hk_transactions_xlsx`; this compatibility path must not be removed as part of PDF UI changes.
- Canonical tickers are market-qualified only when the market needs to be
  distinguished: US securities are bare (`META`), Hong Kong uses `.HK`,
  Shanghai uses `.SH`, and Shenzhen uses `.SZ`. The format applies to display,
  routes, profiles, caches, and new market-store keys.
- `.US` is a Longbridge adapter format only. Inbound `.US` aliases normalize to
  the bare US ticker before persistence or display; the outbound Longbridge
  adapter adds `.US` only for a bare US request. The Yahoo adapter similarly
  converts canonical Shanghai `.SH` to Yahoo's `.SS` only for its remote
  request. Legacy aliases and raw import provenance can retain their original
  spelling for compatibility, but cannot become canonical project tickers.
- Live account and order APIs authorize a request through either a signed browser
  session established by the six-digit PIN or a configured, correctly presented
  access token of at least 32 characters. The PIN unlock remains browser-session-only.
- A Yahoo rate-limit signal pauses every yfinance request routed through the
  shared market-data service; the backoff is bounded and browser Investment
  polling must not bypass it with per-ticker request fan-out.
- Investment identity labels treat bare US tickers and their `.US` aliases as
  one placeholder family. A valid stored name is preserved across a degraded
  yfinance profile refresh; a vetted fallback is rendered in memory without
  rewriting the user's profile or investment stores.

## Shared web helpers

- `app/web/form_parsing.py`: pure query/form parsing and portfolio weight normalization used by WebRuntime.
- `app/web/navigation.py`: canonical workspace, settings, and trade path constants and builders.
- `app/web/market_history.py`: read-only local-history range and date-alignment helpers used by WebRuntime.
- `app/web/request_security.py`: local-host, same-origin, and session-CSRF
  validation for browser investment writes.
- `app/web/presentation/strategy_forms.py`: pure shared-category strategy selector,
  parameter-field, and Settings catalog presentation builders. WebRuntime
  supplies the strategy factory while retaining request assembly.
- `app/web/presentation/backtest_table_columns.py`: one pure definition of the Backtest
  transaction-table column order, CSS width tokens, and header labels. The
  `_macros.html` colgroup and header macros render it server side, and
  `base.html` publishes it as `window.WORTHWARD_BACKTEST_COLUMNS` so the
  optimistic hydration skeleton builds the same stable structure. It carries no
  transaction values.
- `app/web/templates/_macros.html`: `render_style_token_table` owns the Settings
  token-table body shared by the Style tokens and Export image sections.
- `app/web/presentation/style_token_rows.py`: pure Settings design-token presentation
  builders. WebRuntime supplies translated labels, the project display URL,
  and the Light / Dark theme mappings;
  the module has no request, storage, broker, or live-order dependency.
- `app/services/investment/investment_record_basics.py`: shared import text, decimal, and normalized transaction-view helpers reused by `investment_import.py`.
- `app/services/investment_import.py`: stable import facade. Broker parsing,
  statement evidence, merge identity, reconciliation, payload summaries, and
  shared support live in bounded `investment_import_*.py` domain modules. The
  facade preserves documented patch seams while avoiding dynamic source
  assembly.
- `app/services/investment/importing/compat.py`: the declared patch-seam bridge.
  Six facade names are addressed by both production code and tests, so a domain
  module resolves them through `investment_import` at call time instead of
  binding the owning module's function at import time. `PATCHABLE_SEAMS` names
  each seam's real owner, and
  `tests/python/architecture/test_investment_import_compat_boundary.py` proves that every seam
  still re-exports its owner when unpatched, is still observed through the
  bridge when patched, and that the bridge holds no logic of its own.
- `app/services/investment/importing/registry.py`: explicit broker and
  source-format parser dispatch plus the normalize, idempotent merge, atomic
  persistence, cache invalidation, and readback-verification boundary. The
  cohesive Zircon (HK) template and parser remain in `app/services/investment/importing/brokers/zircon_hk.py`.
- `app/web/static/assets/js/chart-axis-utils.js`: shared stock-price label, chart tick-index, market-session, timezone-conversion, theme-token, and dynamic logo-URL helpers loaded from `base.html` as `window.WORTHWARD_CHART_AXIS` before consumer scripts. `layoutDateAxisTicks` is the reference pixel-space date-axis layout used by Investment Overview, Stock details, Price comparison, Backtest, DCA, Live trading, Return comparison, Portfolio, and Market cap (see Shared date-axis layout). `buildTickIndexSet` remains a compatibility helper and must not be copied into a consumer. `base.html` loads this module before every classic chart consumer, and module entrypoints are deferred, so the ordering is the dependency contract; `tests/python/architecture/test_shared_chart_utility_contract.py` enforces it. `formatStockPriceAxisValue` owns the project-wide stock-price precision rule. `readThemeTokens` resolves CSS custom properties, then explicit fallbacks, then `WORTHWARD_APP.theme`, then empty strings. `normalizeSafeImageUrl` permits HTTP(S) URLs and controlled local logo paths only; dynamic tooltip data is rendered through DOM properties rather than interpolated HTML. Consumers that once carried a duplicate tick-selection fallback now depend on the enforced load order instead.
- `app/web/static/assets/js/export-image-config.js`: shared versioned export profile registry loaded before screenshot consumers. Settings previews and detached PNG exporters apply the same profile tokens and derived dimensions, while future exporters can register an isolated template profile through `window.WORTHWARD_EXPORT_IMAGE`.
- `app/web/static/assets/js/numeric-display.js`: one numeric parser, integer/fraction part builder, escaped HTML renderer, and progressive enhancement pass shared by workspace metrics, Investment realtime transitions, Compare, and Settings token previews. Font tokens own the fractional scale; Style tokens expose the workspace alias consumed by the same CSS rule.
- `app/web/static/assets/js/investment/realtime.js`: quote-poll lifecycle and numeric transition behavior.
- `app/web/static/assets/js/app.js`: shared workspace browser composition root.
  Versioned classic-script factories under `assets/js/app/` own chart export,
  optimistic navigation, workspace hydration, ticker and select controls, date
  and range controls, and strategy interactions. `base.html` loads factories
  before the composition root in explicit dependency order. The composition
  root can also load a missing versioned factory from the same origin so a
  long-running process with a cached pre-split template does not serve a
  half-adopted browser bundle.
- Holdings mounts the ticker-detail chart and share drawer in the selected
  table row. The active ticker selects the existing ticker-specific history
  renderer and ledger numbers. The URL uses `view=holdings&ticker=<symbol>`
  and restores the expanded row on navigation.
- `app/web/static/assets/js/investment/stock-details.js`: Stock-details
  composition with separate metrics, range, and trade-marker-glow owners.
- `app/web/static/assets/js/investment/data-utils.js`: stable data-utility
  facade over bounded modules for cash replay, position valuation,
  reconciliation, summaries, and transaction presentation.
- `app/web/static/assets/js/investment.js`: Investment workspace composition
  root. Context-factory modules under `assets/js/investment/runtime/` own
  controls, charts, holdings, history, imports, filters, pagination, funding
  metrics, linked hover, and realtime behavior.
- `app/web/static/assets/js/investment/transaction-filters.js`: broker, currency, type, and date-filter contracts.
- `app/web/static/assets/js/investment/transaction-table.js`: visible-row selection, stable descending order, page clamping, and ledger-to-page lookup.
- `app/web/static/assets/js/investment/url-state.js`: canonical query-string parsing and serialization for Investment views, ranges, broker scopes, table filters, Stock details dates, and pagination.
- `app/web/static/assets/js/workspace/url-state.js`: shared canonical query-string parsing and serialization for Workspace tickers, ranges, return modes, portfolio allocation, backtest and DCA parameters, detail tabs, and pagination.
- `app/web/static/assets/js/settings/url-state.js`: canonical Settings section, language-tab, and pagination parsing and serialization, including legacy aliases and default omission.
- `app/web/static/assets/js/investment/layout.js`: split-layout measurement, clamping, observers, and resizer cleanup.

Each extracted browser module retains a versioned cache key. Direct Node suites
protect pure contracts, static bundle helpers assert the true owner files, and
Playwright verifies assembled browser behavior.

Standard Shared select product adapters and the catalog consume the same
foundation menu and chevron tokens. The approved Backtest Period menu retains its
56%/16% theme-highlight gradient, 62% theme-background base, and 12px blur through
`--shared-select-dropdown-material` and its select-only surface-opacity token.
General Frosted Glass, trigger material, and explicitly opaque strategy-parameter
adapters remain independent. The current-color chevron points right while closed
and down while expanded, without changing controller focus, native selection
authority, or Reduced Motion behavior.

### Historical Bayesian Price Field geometry amendment

This release note describes a retired renderer and is retained solely for
compatibility archaeology. It is not an implementation contract; use the
current detail-view contract at the top of this document and the current
strategy notes below. That renderer used 20 columns, a one-pixel requested gap,
2 px cell radii inside a 10 px outer radius, and a 50%-transparent private
material. It bounded rows only by the chart edge and did not apply the current
half-plot cap. Those historical values must not be copied into the current
transparent, fixed-two-pixel-gap matrix. The old renderer still mapped square
cells to live-Y price intervals and integer trading-day horizons, which is why
the note remains useful when interpreting archived screenshots or payloads.

CPU execution parallelizes independent causal walk-forward origins through
`app/infrastructure/parallel.py`. In `Auto` mode, independent origins are
coordinated between that bounded CPU executor and an available Apple MPS or
CUDA device; without an accelerator, `Auto` uses the CPU executor. Large CPU
workloads use a
bounded, reusable `spawn` `ProcessPoolExecutor`; each worker caps nested BLAS
threads at one so the process pool, rather than nested native thread pools,
owns CPU parallelism. Small workloads remain inline, and an ordered
`ThreadPoolExecutor` fallback handles environments where a process cannot be
started. The same primitive is used by the independent kNN/Lorentzian
prediction passes and Futu (HK) PDF parsing. Results are collected in input
order, so parallel scheduling cannot alter signals or introduce a future
observation. Network probes and Longbridge fetches retain bounded I/O threads;
cash replay, stateful SuperTrend recurrences, and signal finite-state machines
remain serial because their ordering is a causal/accounting invariant.
Explicit GPU execution remains serialized at the origin level because the selected
MPS/CUDA device supplies its own parallelism; a GPU runtime failure still
restarts the complete pass on CPU.

The `spawn` boundary is safe for the supported `main.py` launcher: a worker
recognizes the `__mp_main__` import and skips Flask construction, Longbridge
prewarm, and network bootstrap. WSGI imports and the normal CLI path retain
their existing application initialization behavior.

The post-hoc model diagnostics retain executable next-open direction and Brier
fields for compatibility. The UI and Markdown report instead expose the
standardized close-anchored 1–20 day CRPS skill headline, its complete-horizon
and complete-pair availability gate, forecast coverage, central-80% interval
calibration, and selected horizon profile. Raw Gaussian log score remains
research metadata. None is a model input. Research-factor rows
require a verified availability or disclosure timestamp. `filing_date`, report
period, settlement date, `updated_at`, and snapshot timestamps are not accepted
as historical availability dates. Factors without that proof remain unavailable
to the model rather than being projected into the past.

## Quality-gate topology

`scripts/check.sh` is the single local and CI entry point. It runs Ruff,
JavaScript syntax checks, Python coverage, Node tests with source coverage, and
isolated Chromium E2E tests. `.github/workflows/quality.yml` invokes the same
script on pushes and pull requests, so CI does not maintain a parallel test
definition. The E2E launcher copies only Git-tracked logo assets into its
isolated runtime; it must not attach to an arbitrary existing server. CI retains
Playwright failure evidence when the browser stage fails.

## Bounded source ownership

First-party code under `main.py`, `app/`, `strategies/`, `scripts/`, and
`tests/` must remain at or below 100 KiB per file. The repository contract
excludes only explicitly vendored browser assets. Large composition surfaces
use static facades, explicit context factories, or thin test aggregators; they
must not reconstruct implementations through runtime source concatenation or
dynamic execution.

`tests/e2e/critical-flows.spec.mjs` is a thin import aggregator whose domain
files live under `tests/e2e/critical_flows/`. The collected title order is a
compatibility contract. `tests/python/services/test_investment_import.py` similarly preserves
its public test classes while composing broker-focused mixins. Add new coverage
to the owning domain file and keep both aggregators small.

## Shared component catalog, 8 Sep 2026

Style token rows and component CSS follow Shared UI Layout Contract v1.12.0.
Secondary button replaces the inverted-primary specimen with the intrinsic-width
agenticContext glass-chip action and has a 32px minimum height. The foundation owns
the 30px shared-select trigger, 36px shared-select option, and 30px strategy-stepper
heights; the 28px general numeric-input contract is unchanged. Options without media
use only check and text columns, so an empty media slot cannot truncate their labels.
The Settings rail uses the shared transparent monochrome icon treatment, Style tokens
uses the sparkles symbol, and the optional Beta Dock destination uses the same local
`sparkles.2.svg` asset in both projects. Style-token copy actions align to the global
theme action's right anchor.
Modal and notice dismiss controls reveal on owner hover or keyboard focus, and
remain visible for touch input. Their two-column, two-row grid keeps the upper-left
dismiss control absolutely positioned. The title is centered on that control in
row one; row two top-aligns the unchanged status icon with the paragraph or semantic
list. One shared row gap owns the vertical separation, and outside list markers keep
wrapped lines hanging; shared list-inset and marker-gap tokens own that indentation.
Dynamic banner content exposes one direct heading and one
direct body element; a heading-less fallback remains explicitly in row two. The
obsolete Workspace article catalog row and demo branch are removed, without
deleting role-governed live page containers.
Responsive acceptance lives in tests/e2e/settings/style-token-alignment.spec.mjs.
