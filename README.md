# Worthward

Documentation version: `v3.52.0`

`Worthward` is a local-first Flask web app for comparing supported-market stock tickers and historical market caps, building weighted portfolios, simulating dollar-cost averaging, running single- and multi-ticker strategy backtests, and inspecting locally imported investment records from a server-rendered workspace backed by on-disk caches. Optional Longbridge connectivity powers protected live-trading workflows, while IBKR remains file-import-only.

The product name is `Worthward`. `WORTHWARD_*` environment variables and
`WORTHWARD_*` browser namespaces are canonical. Legacy `ANTIGRAVITY_*` environment
variables, browser namespaces, and persisted transaction identifiers remain
read-compatible interfaces; the application writes only the Worthward names.

## What the app does

- Explore the isolated [Beta research laboratory](docs/BETA_LAB.md): ten guided experiments covering market regimes, historical analogs, stress, start-date sensitivity, reordered return paths, recovery duration, interval calibration, the Buy Analysis committee, local research briefs, and sourced frontier ideas. Beta appears before Settings in the Dock and can be removed with `WORTHWARD_BETA_ENABLED=0`.

- Compare up to 5 tickers over the same window on a normalized return basis
- Use `Ticker comparison` to compare original price scales for up to 5 tickers or historical market-cap series for up to 10 tickers. Price mode can overlay an OHLCV-derived estimated cost distribution on the right side of each price canvas; hovering a price cross-section updates every profile to the cumulative estimate from the selected range start through the shared vertical guide. This remains a historical volume-profile estimate, not shareholder-level holding data. Market-cap series use same-date daily FX closes for non-USD listings while retaining USD and New York wall time; direct Yahoo shares-out recovery, SEC company facts, and filing-level XBRL preserve access to authoritative share history when a provider transport omits or rate-limits it. The unified Market cap canvas keeps absolute USD values and uses a logarithmic Y axis only when positive values span at least a 6:1 ratio; narrower peer groups stay linear, and nonpositive unknown-history placeholders render as gaps rather than false zero market caps.
- Build weighted portfolios with custom allocations
- Simulate dollar-cost averaging from the Backtest strategy selector with configurable contribution amounts, schedules, date ranges, dividends, and transaction details
- Run strategy-declared single-ticker and multi-ticker backtests across the dynamically discovered strategy library
- Retain each Backtest strategy's tuning values in browser-local memory and restore them when returning to that strategy; explicit URL parameters remain authoritative
- Use one strategy-owned category map in both Backtest and Settings: Baseline, Investment Automation, Technical Analysis, Machine Learning, Portfolio Rotation, and Price Field Models
- Use Grid Trading from the Backtest strategy selector, with current, minimum, and maximum integer holding quantities, a fixed share quantity per grid execution, and asymmetric rise and fall percentages declared by `strategy_grid_trading.py`; the execution quantity defaults to initial cash divided by ten times the initial price
- Start all 15 Price Field models with frozen startup profiles automatically: the 11 original models use their NVDA 1d GA factors and matching training parameters, and the four econometric models use research specifications selected on a 16-ticker panel; see the [startup default contract](docs/PRICE_FIELD_DEFAULTS.md) for provenance and browser precedence
- Use Bayesian Price Field, whose default research ticker is `NVDA`, to run a daily walk-forward probability forecast from the shared causal Price Field pipeline and Longbridge CLI factors and, when a local intraday store exists, execute its causal daily signals on real `1m` bars; each refresh automatically selects the best available local CPU and Apple MPS or CUDA execution path, with no manual backend control and a complete CPU fallback
- Use LSTM Price Field through the same model-neutral factor, target, state, diagnostic, and probability-grid pipeline, with independent namespaced LSTM training hyperparameters and Apple Silicon backend detection that falls back to NumPy CPU when MPS, MLX, or Neural Engine are unavailable
- Compare eight additional neural Price Fields: PatchTST, TSMixer, N-HiTS, TimeXer, iTransformer, TiDE, ModernTCN, and TFT. They share training controls and Market factors, predict 20 daily return distributions directly, and use verified Torch MPS/CUDA or CPU. [The research contract](docs/NEURAL_PRICE_FIELD_RESEARCH.md) explains their standardized distribution diagnostics, causal factor timing, compact architecture adaptations, and held-out evaluation.
- Compare four econometric Price Fields: HAR Range, Score-Driven, Rough Volatility, and CRPS Learning. They forecast 20 daily Gaussian return marginals around a shared Bayesian Sharpe-ratio drift from daily OHLCV only, need no training, and run on NumPy CPU. [The econometric research contract](docs/ECONOMETRIC_PRICE_FIELD_RESEARCH.md) documents their formulas, frozen panel selection, dated evidence, and limitations, including that most of their NVDA skill comes from a positive drift that scores worse than a zero drift in bear markets.
- Start or stop exact-configuration LSTM training using the selected ticker, relative or exact range, `1d` interval, and the currently selected private controls. Compute backend appears at the head of LSTM training. Market-factor switches and the backend are staged without recalculating the current chart; each factor subgroup shows its enabled count. The browser action passes the complete state through `--selected-params`, bypasses crossover and mutation, performs at least 180 seconds of optimizer work, and makes the completed configuration available for recalculating LSTM Price Field. History shows measured accuracy, stable date codes, and recoverable deletion. Compute-job state stays outside market and investment stores.
- Run `scripts/lstm_ga_tune.py` independently from the CLI for genetic mutation tuning. Its default scheduling budget is 36,000 seconds and its default validation-only objective is the same strict, equal-horizon 1–20 day `CRPS skill vs baseline` contract shown in Backtest; incomplete horizon or forecast-pair coverage fails closed, and the final holdout is reported only after selection is frozen. CLI GA results written to the standard compute workspace remain readable in training history and can provide a seed-42 representative configuration, but the browser training action never starts the genetic search.
- Configure a primary/leveraged pair such as QQQ/TQQQ or DRAM/RAM, allocate Initial capital across both assets and cash with integer shares, enter the leveraged asset after a primary decline over a selectable single-day, one-week, one-month, or three-month return window, and rotate back after the leveraged asset gains a configured percentage from the actual entry open
- Switch between relative periods and exact date ranges
- Include or exclude cash dividends in comparison, portfolio, and backtest calculations
- Use `1d` data by default and run `1m` backtests only when the strategy declares that execution interval, local intraday data exists for every required ticker, and the complete ticker set shares at least one supported Period
- Choose the backtest execution mode between `signal_close` and `next_open`
- Import broker files, including the validated Zircon HK manual XLSX template, into a local investment ledger used by `Trade -> Investment`
- Protect browser investment writes with a same-origin check and a session-bound CSRF token
- Review imported holdings, equity history, Metrics, Stock details, and transaction history from `Trade -> Investment`
- Filter Transaction history by broker, currency, type, date, and unresolved internal-transfer status; HSBC USD, HKD, and CNH cash remains scoped by source account
- Read broker account data and submit protected Longbridge orders from `Trade -> Live trading`
- Manage theme, date format, broker access, Yahoo Mail SMTP, cash-equivalent instruments, local cache maintenance, strategy metadata, export-image profiles, and design tokens from `Settings`
- Use a conservative OpenAI Site tools (WebMCP) adapter for bounded capability discovery,
  current-page metadata, and allowlisted same-origin navigation without exposing financial records,
  broker authorization, settings writes, cache mutation, or live orders

## Runtime requirements

- Python `3.13` or newer
- Dependencies from `requirements.txt`
- `pyarrow` for typed Arrow frames and explicit legacy Parquet interchange
- Node.js `24.x` (at least `24.21.0`) for the JavaScript and browser quality gate
- Optional Longbridge credentials for broker-backed market-data fallback
- Yahoo Mail app password for SMTP alerts

The supported launch and test workflows use host Python `3.13` or newer.
Direct `python3` commands must resolve to Python `3.13` or newer.
The helper scripts use the first supported `python3` or `python` on PATH.
There is no upper version limit or pinned interpreter path.

Keep the host interpreter on a maintained security patch. For the additional
proxy-tunnel invalid-character safeguards described in the
[urllib3 changelog](https://urllib3.readthedocs.io/en/stable/changelog.html),
Python 3.13 and 3.14 require at least `3.13.14` and `3.14.5`, respectively.
Upgrading the dependencies alone does not patch the Python standard library.

## Quick start

Install dependencies into the selected host interpreter:

```bash
./scripts/setup_python.sh
```

If your Python `3.13` or newer executable lives elsewhere, override it explicitly:

```bash
WORTHWARD_PYTHON=/absolute/path/to/python3 ./scripts/setup_python.sh
```

For a PEP 668 externally managed host Python, including Homebrew Python, the
setup script installs upgraded packages into that interpreter's user package
site while leaving the package-manager-owned base environment unchanged.

To keep personal data outside the checkout, prepare the two local stores
before the first launch. Set `WORTHWARD_DATA_ROOT` or create an ignored
`.worthward-data-root` file containing the absolute directory path.
Follow [Private store placement](docs/LOCAL_SQLITE.md#private-store-placement)
for a new installation, a verified transfer, or recovery.

Run the app from the project root with the selected interpreter:

```bash
./scripts/run_app.sh
```

The launcher invokes Python `3.13` or newer. Direct `python3 main.py` is
supported when `python3 --version` reports 3.13 or newer; otherwise the
entrypoint exits with an explicit version error.

The local launcher uses `debug = true` from `config.toml`: Python source and
configuration edits automatically restart the serving process. Template edits
are reloaded on the next request; refresh the browser to load changed HTML,
CSS, or JavaScript. This is server reload, not browser hot module replacement.
The interactive browser debugger stays disabled. Broker prewarm runs only in
the serving child, and a reload replaces process-local sessions and jobs.
Use `WORTHWARD_DEBUG=0 ./scripts/run_app.sh` when a stable, non-reloading process
is needed. The isolated E2E launcher always sets this override to `0`.
An already-running process started with debug disabled needs one manual restart
before automatic reload can take effect.

On Windows PowerShell, install dependencies and launch with the Python
Launcher for Windows:

```powershell
py -3 -m pip install --upgrade -r requirements.txt
py -3 main.py
```

The default server bind is:

```text
0.0.0.0:8688
```

Open `http://127.0.0.1:8688` on the host computer or
`http://<host-lan-ip>:8688` from another device on the same trusted local
network. Host and port are configured in `config.toml`.

The Live trading workspace is separately protected by a 6-digit browser PIN.
The configured PIN can be overridden for one launch with
`WORTHWARD_LIVE_TRADING_PIN`. A successful unlock lasts for the current
browser session; the existing strong access-token header remains available for
non-browser API clients.

## Architecture at a glance

### Backtest research CLI

`scripts/strategy_tune.py` v1.3.1 discovers the same enabled strategy registry as
the Backtest dropdown, including new strategy modules without a CLI allowlist.
It supports genetic search and a
random-forest regression surrogate, reuses each strategy's production execution
engine, ranks two chronological validation windows, and evaluates the winner on
an untouched final holdout. Buy and hold has no tunable parameters and is evaluated
once as a baseline. Research results are not recommendations or promised returns.
The default objective subtracts half the maximum drawdown percentage from net
return; `--objective net-return` instead ranks candidates by mean validation net
return while continuing to disclose drawdown and keeping holdout out of selection.
Price Field strategies also accept `--objective crps-skill`, described below.

```bash
python3 scripts/strategy_tune.py --catalog
python3 scripts/strategy_tune.py --describe macd
python3 scripts/strategy_tune.py --strategy macd --ticker NVDA \
  --from 2025-09-04 --to 2026-09-04 --method genetic --trials 16 \
  --bounds '{"fast_span":[4,20],"slow_span":[24,50],"signal_span":[3,15]}' \
  --output /tmp/worthward-macd-research
python3 scripts/strategy_tune.py --strategy cycle-of-price-action --ticker DRAM \
  --from 2026-04-02 --to 2026-09-23 --trials 2 \
  --params '{"training_window":30,"chip_window":20}' \
  --bounds '{"fast_ema":[9,11]}' \
  --output /tmp/worthward-cycle-research
```

Use a new output directory for every run; an existing directory is refused
with exit code 1. An output directory equal to or inside the configured market
or settings store, or the repository's own `market_store/` or `settings_store/`,
is refused with exit code 2 before provider access, even when
`WORTHWARD_MARKET_STORE_DIR` or `WORTHWARD_SETTINGS_STORE_DIR` redirects the
stores or the path uses a different letter case on a case-insensitive volume.
Change `--method` to `random-forest`
for surrogate search; repeat `--ticker` in the strategy's required order for
rotation strategies. `--params` fixes JSON values; `--bounds` explicitly chooses
the searched dimensions. The default 600-second budget stops scheduling new
evaluations, allowing an in-flight evaluation to finish. Local price stores are
read-only; strategies with a declared Longbridge source use that canonical
provider. Missing real data fails explicitly. See the architecture and operating
constraints for chronology, provenance, and interval requirements.

`--describe STRATEGY` prints the complete parameter definitions (types, defaults,
limits, choices, and whether each field can be optimized), the required ticker
order, the market-data source, and supported model/execution intervals. Discovery
does not load prices or require a running web server. `--version` prints the CLI
version, which is also recorded in `result.json`.

For a single fixed configuration, pass `--bounds '{}'`; unspecified parameters
retain their strategy defaults, and the configuration is evaluated once across
the same two validation folds and separate final holdout. This is a research
evaluation, not a full-range Backtest equity report. To reuse configuration files,
pass `--params @params.json` and/or `--bounds @bounds.json`; each UTF-8 file must
contain a JSON object. Paths containing spaces should be quoted, for example
`--params '@research files/params.json'`.

```bash
python3 scripts/strategy_tune.py --strategy macd --ticker NVDA \
  --from 2025-09-04 --to 2026-09-04 \
  --params '{"fast_span":8,"slow_span":26,"signal_span":9}' --bounds '{}' \
  --no-stop-loss --output /tmp/worthward-macd-fixed
```

The existing CLI default allows loss-making algorithmic exits; add
`--no-stop-loss` to match the Backtest UI's default exit gate. A run requires
at least 40 distinct trading dates and real complete OHLC data. Price Field
strategies require their declared Longbridge source and the selected model's
runtime dependencies. Invalid configuration or missing data returns a nonzero
exit code. Progress goes to stderr; stdout contains the final `result.json` path.
The result includes normalized winning parameters, per-trial metrics, data
provenance, and the final holdout; `evaluations.jsonl` retains each trial.
Buy and hold enters independently at the beginning of each scored fold, so
warmup history cannot consume its only entry signal.

Cycle of Price Action uses the same CLI path. Its `result.json` records stage
counts, latest state, and buy/sell intent counts for each scored window under
`model_evidence.price_action_cycle`; these counts exclude warmup observations.

`--objective crps-skill` evaluates any Price Field strategy (a
`probability-grid-v1` presentation on `--interval 1d`) headlessly with the
Backtest's own CRPS skill: the unrounded headline skill percentage against the
causal zero-drift volatility baseline (the equal mean of all 20 horizon skills,
with every in-window origin and horizon pair scored). Incomplete evidence fails
the candidate closed. Every scored window needs at least 21 sessions, so request
about 140 or more trading dates. Other strategies and `--interval 1m` exit with
code 1 before provider access; `--describe` lists each strategy's supported
`objectives`.

The validation and holdout windows share the search session's frozen,
warmup-inclusive inputs: one provider load from `--from` minus the strategy's
warmup, sized with every searched numeric parameter at its upper bound and every
searched switch on. For each window the model receives only that window's rows
plus that history clipped at the window's last date, identically for every
candidate. These entries carry `history_basis`
`session-bundle-clipped-at-fold-end` and no `backtest_headline_pct`; they rank
candidates on equal inputs but are not reproducible as a Backtest of the fold
dates.

After the holdout, a `crps-skill` run also records `full_window`, the
recommended KPI. It reloads the provider with the best parameters for the exact
requested range, as the Backtest loads it, in a separate session, so in every
mode, whether a fixed configuration, a `--bounds` search, or the default search,
it reproduces the headline of a Backtest whose From and To are the typed
`--from` and `--to`. Parity needs the typed dates rather than `full_window.from`
(the first trading date), because the warmup is sized from the typed start.
`--bounds '{}'` is therefore not needed for parity; it only fixes the evaluated
configuration. `full_window` carries `backtest_headline_pct` (the rounded
Backtest value), `history_basis` `exact-range-backtest-load`, and its own
`data_fingerprint` and `sources`; the top-level `data_fingerprint` and
`sources` describe the search session's load. It is flagged `reporting_only`
and `overlaps_selection_windows` because it contains the validation and holdout
windows, so tune parameters on an earlier range before treating it as
out-of-sample evidence. The reload is a second provider load, and a second fetch
when online. A failed reload, including an I/O error or changed trading dates,
marks `full_window` and the run `failed_closed`, still writes `result.json`, and
exits with code 1. Every scored window reports `crps_skill_pct`, `coverage_pct`,
`valid_pairs`, `eligible_pairs`, the 1-, 5-, 10-, and 20-day `horizon_profile`,
and `interval_80_coverage_pct`.
`--offline` sets `WORTHWARD_REMOTE_MARKET_ACCESS=disabled` before any provider
access, so Price Field inputs come only from the local daily store without
valuation, option, or benchmark factors; compare it with a Backtest that uses the
same connectivity. Use exact `--from`/`--to` dates, because `--period` ends on the
current UTC date. Replace the strategy with any Price Field id and fix tuned
values with `--params`:

```bash
python3 scripts/strategy_tune.py --offline --strategy bayesian-price-field \
  --ticker NVDA --from 2023-10-01 --to 2026-09-30 --objective crps-skill \
  --bounds '{}' --trials 1 --output /tmp/worthward-bayesian-crps-kpi
```

v1.3.1 moved the store guard into `app/services/research/output_guard.py`,
which the provenance CLI below shares, without changing any CLI behavior.

### Econometric Price Field provenance CLI

`scripts/econometric_price_field_research.py` v1.0.0 reproduces the active prior
constants and current default panel scores of the four econometric Price Field
strategies offline under their frozen protocol: the 16-ticker panel, priors read
only from bars before 2016-10-01, the
2016-10-01 to 2023-09-30 selection window, and the KPI window from 2023-10-01.
`--describe` prints the protocol, defaults, stored prior constants, and module
code versions and hashes without loading prices. It labels historical selection
as reported and candidate-generation independence as unverified; it does not
reproduce historical candidate grids or selection decisions. `priors` re-estimates
every active Rough Volatility and Score-Driven prior constant from local history
truncated before the cutoff and compares it with the stored value at its stored
precision, writing `priors.json`; stored constants are never changed. `panel`
scores the four strategies' default forecasts on every panel ticker with the
official CRPS scorer, writing `manifest.json`; `--refit-schedule row-index-grid`
reproduces the research harness's refit grid instead of the strategies'
date-anchored blocks. The CLI disables remote market access before any data
access, reads only the local daily store, requires a new `--output` directory,
and refuses an output inside the market or settings stores with the same guard
as `strategy_tune.py`. Exit codes are 0 (reproduced or complete), 1 (failure),
2 (usage error), and 3 (a value did not reproduce or a window is incomplete;
the output is still written). Run it against scratch copies of the panel
parquets, prepared under `$SCRATCH` as the research contract shows:

```bash
WORTHWARD_MARKET_STORE_DIR="$SCRATCH/market" \
WORTHWARD_SETTINGS_STORE_DIR="$SCRATCH/settings" \
WORTHWARD_COMPUTE_ROOT="$SCRATCH/compute" \
WORTHWARD_REMOTE_MARKET_ACCESS=disabled WORTHWARD_LONGBRIDGE_CLI_ACCESS=disabled \
python3 -B scripts/econometric_price_field_research.py priors --output "$SCRATCH/priors"
```

The [econometric research contract](docs/ECONOMETRIC_PRICE_FIELD_RESEARCH.md#provenance-cli)
gives the complete commands, the dated 1 Oct 2026 results (all 66 stored prior
values reproduced, and the research-harness panel reproduced on the row-index
grid), and the disclosures that matter for auditing them.

### Runtime structure

The runtime entry chain is:

```text
main.py
  -> app.create_app()
  -> app/web/routes_entry.py
  -> app/web/routes/{compare,portfolio,dca,backtest,trade,settings}.py
```

There is no Node.js build step, Docker setup, or alternate app runner in this repository. The supported local workflow is the pinned Python shell-script flow under `scripts/`.

## Workspace map

- `Return comparison`
  Compare the normalized percentage returns of up to 5 tickers, with optional cash dividend inclusion.
- `Ticker comparison`
  Use the Price metric to review up to 5 tickers on separate charts using their original market-price scales, or the Market cap metric to compare up to 10 historical series. At the registered 900 px sidebar-overlay breakpoint and below, its controls sidebar reuses the Backtest overlay contract: it defaults closed, remembers its own session state, leaves the complete width to results, closes through its backdrop or Escape, and is mutually exclusive with the global navigation sidebar. Mixed-market Price Y axes omit three-letter currency prefixes so their shared numeric gutter remains compact; the shared hover tooltip retains each value's currency. Switching the metric keeps the current sidebar and chart context mounted while the target result hydrates, so the selected segmented pill completes its existing elastic motion without a document reload. A busy metric request can be cancelled by closing its progress dialog and choosing the latest metric intent; invalid ticker sets are rejected before the metric state changes, and a Price switch with more than 5 selected tickers stays in Market cap mode with an explicit validation prompt instead of silently discarding selections. Comparison workspace links also retain their per-view remembered query during the brief page-script loading gap, so a fast click cannot fall back to a blank default workspace. The Price-only `Show chips` control derives an estimated cost distribution from the selected historical OHLCV range, distributes each candle's volume across its low-to-high interval, and renders the result in a cached right-side Canvas profile that shares the price scale. Hovering the price plot truncates each ticker's OHLCV at the shared crosshair timestamp and redraws every profile as the cumulative estimate from the visible range start through that timestamp. Snapshot bins retain the full-range price domain to prevent vertical drift; each subplot prepares cumulative bin prefixes once, and one animation-frame commit owns tooltip content, layout measurement, snapshot selection, and chart redraw while unchanged hover indexes short-circuit. Leaving the chart restores the complete selected-range profile. The profile reports estimated POC, weighted average cost, profit ratio, and central 70% and 90% cost ranges. When a single ticker changes, same-period and same-date successful chip profiles for unchanged tickers are reused; transient ticker errors are excluded from the LRU cache and receive bounded exponential retries. A ticker whose selected-range local OHLCV is sufficiently populated counts as complete and is excluded from fallback requests, preventing an unsupported provider market from producing a false warning for an already rendered profile. The Longbridge request is limited to missing profiles plus one selected anchor ticker when its two-ticker API minimum requires one, and loading is scoped to the missing subplots. When a legacy local history file has no Volume column, every request with valid date bounds, including a one-day exact range, uses range-bounded Longbridge daily OHLCV sequentially and retries the documented one-second rate limit. Current `trade-stats` remains only an unbounded recent-price-level fallback and is never substituted for a historical date-bounded request. Market-cap history uses cached prices and point-in-time yfinance shares with SEC company-facts, filing-level XBRL, and Form N-PORT fallbacks. Non-US quote currencies use same-date daily Yahoo FX closes for USD conversion. Longbridge is optional and can cross-check or replace only the latest trading-day point. The canonical route is `/workspaces/prices`; `?metric=market-cap` selects Market cap, while `/workspaces/market-caps` remains a compatibility redirect.
- `Portfolio`
  Build weighted portfolios and inspect allocation plus aggregate return.
- `Backtest`
  Run any discovered strategy with configurable capital, interval, dividends, and strategy-owned parameters. Every strategy with private parameters exposes them through the shared `Tune strategy parameters` control, which starts pressed and its panel open immediately below Strategy. The complete desktop controls surface scrolls vertically as one logical sequence. At the registered 900 px sidebar-overlay breakpoint and below, Backtest controls leave the results grid and become a default-collapsed, session-remembered left overlay; Performance retains the complete workspace width. The dedicated 44 px parameter button, outside-click backdrop, Escape handling, and mutual exclusion with the global navigation sidebar preserve touch and keyboard access without two overlays colliding. The default-off `Allow algorithmic stop-loss exits` switch prevents a strategy sell or cover signal from closing below its entry price; enabling it permits loss-making algorithmic exits and is not a separate fixed-price stop. This gate compares execution price with entry price only; dividends and total return do not change the decision. For a backtest that follows every Bayesian sell intent regardless of price loss, pass `stop_loss=1` explicitly. Select `Bayesian Price Field` or `LSTM Price Field` for the daily Longbridge CLI probability model; both default to the `NVDA` research ticker and share one probability-grid renderer. LSTM-only controls are namespaced and do not enter Bayesian cache keys. Select `Cycle of Price Action` for a rules-based interpretation of Oliver Kell's 10/20 EMA stage framework (Reversal Extension, Wedge Pop, EMA Crossback, Base n Break, Exhaustion Extension, Wedge Drop): Wedge Pop, EMA Crossback, and Base n Break emit entry intent only when the unchanged Bayesian Price Field rise probability reaches `Field Confirmation`; Wedge Drop, an optional Exhaustion Extension take-profit, or a rise probability at or below `Field Exit Probability` emit exit intent. Stages are causal daily events on the warm-up-inclusive history, reuse the same probability-grid renderer, and are exposed per bar under the presentation's `price_action_cycle` field. Cycle stages do not enter the independent Bayesian probability model, so changing stages alone does not change its forecast. The round `Tune strategy parameters` control opens strategy-declared collapses for model parameters, shared market factors, and optional private actions. LSTM supplies a training action slot with one right-aligned Start/Stop button and a plain history heading; individual history rows have mutually exclusive details, not nested arrow collapses. Capital and return/exit/detail switches belong to the separate `Backtest parameters` collapse. On a strategy switch, that common collapse starts closed when all of its switches are off and stays open when at least one switch is on. All of these groups reuse the `Collapse` component in Style tokens; the strategy selector remains dedicated to strategy choices. The actions are CSRF-protected and the runner state is isolated from market and investment stores. Historical legacy renderer note (not the current contract): the old implementation added a price-anchored crosshair, a stable-width 36-column probability field, six rows per side, and the legacy radii and 4 px cell floor described in the archived release prose below. The current implementation is defined by the authoritative contract in the next paragraph.

  Historical legacy material note (not the current contract): the old probability field used a strategy-private 50%-transparent background, six rows per side, a fixed 36-column horizon, and the legacy opacity and geometry values preserved in the archived release prose below. The current renderer, including its transparent material, row bounds, integer-bar lattice, and responsive panning behavior, is defined by the authoritative contract above and in `docs/ARCHITECTURE.md`.
  The current Bayesian probability-grid contract supersedes the legacy six-row and private-material wording above: the reusable display lattice fixes 20 horizontal columns and 12 strategy-owned rows on each side of the signal-close anchor. Each hover side is independently bounded by `min(12, floor(50% of the current plot height in complete slots), floor(the relevant chart-boundary distance in complete slots))`. The half-plot cap prevents an edge-adjacent guide from consuming the whole hover field, while the boundary cap preserves strict clipping. The `Price Field` detail panel uses a separate complete-row geometry, so it renders all 12 rows above and below the selected guide even when the floating hover field is edge-capped; its 20-by-24 grid is then scaled to fit the detail viewport. The renderer derives the required plot height from the actual quantized horizontal cell size, then publishes that private requirement to the generic Backtest resizer callback. At the overview-priority resizer minimum used by `Metrics` and `Transactions`, the nearest forecastable curve point within 10% of the plot midpoint retains the intended 12 rows above and below. While the contained `Price Field` view is active, the detail minimum takes priority and a constrained overview may reduce floating rows through the same fit calculation, never by distorting squares, the 2 px logical gap, or integer-bar slots. The probability field remains clipped within the existing plot area and does not change the curve Canvas drawing range. The 24 display rows change presentation resolution only; the 20 forecast horizons and viewport-independent CRPS scoring contract remain unchanged.

  When a Price Field strategy presentation is available, the history surface adds a third `Price Field` option between `Metrics` and `Transactions`; selecting it preserves both existing views and opens a large Price Field detail panel. It follows the same selected chart index as the hover field, but rebuilds the complete strategy-owned row lattice so edge-capped hover rows are not lost; the detail cells then scale to fit their own viewport. The detail plot stretches across the complete content width assigned by its panel instead of deriving a narrower inline size from available height. Its container-responsive minimum preserves the square 20-by-24 lattice, and the shared vertical splitter gives that minimum priority while `Price Field` is active; Metrics and Transactions retain the overview-priority endpoint. Direct-horizon neural models give this contained detail view an independent, anchor-centered log-price domain derived from the learned horizons' 95% Gaussian log-return envelope and bounded recent-history context. Its 24 rows have equal log-return width, the anchor is the exact middle boundary between the 12 higher-price and 12 lower-price rows, and every cell retains its true positive price bounds. This avoids wasting the lower half of the lattice when a lognormal upper tail spans more dollars than its lower tail, without altering model moments, probabilities, signals, or scores; the overview hover field remains mapped to the live Y scale. The panel retains the latest valid field after the pointer leaves the overview chart. Its status discloses the log-price scale, its horizontal axis uses the configured Settings date formatter for forecast horizons and limits labels to collision-safe edge-aware ticks, and its vertical axis labels the same transformed price range used by cells and observed paths. The detail panel keeps cells square and preserves row semantics. It requests the shared 2 px logical gap, but a genuinely compressed detail viewport reduces the horizontal and vertical gaps together, never below a positive value or at the cost of erasing the cells. The plot and panel remain internally overflow-free, and the responsive result shell does not acquire document-level scrollbars. The panel exposes the selected origin through an accessible region and live status.

  The current Bayesian model targets the executable `Open[t+1] -> Open[t+2]` log return from information available at the close of `t`; the immediately preceding factor row is excluded until both required opens are observable. Multi-column probabilities evolve through a causal AR(1) return state fitted independently at every walk-forward origin, so the renderer no longer freezes one daily conditional mean across the complete horizon. The signal-close remains the display anchor for the absolute-price grid; trading probabilities remain next-open-to-following-open. `Prior Strength` is a percentage of standardized sample information, and enabled factors enter only after positive expanding-window log-score evidence net of a complexity penalty. For every Price Field model, the UI and Markdown export now report the equal-weighted mean of horizon-specific CRPS skill for the standardized close-anchored 1–20 day distribution versus a causal zero-drift volatility baseline. The headline is withheld unless all 20 horizons and every causally eligible forecast pair are scored, preventing incomplete models from improving the displayed result by omitting hard cases. A companion card reports valid-versus-eligible forecast coverage, realized coverage of the central 80% interval, its valid-pair-weighted mean price span relative to each forecast median, and the 1, 5, 10, and 20 day skill profile. Hidden pre-range history supplies causal context, while every scored outcome remains inside the visible backtest range. Overlapping origins and horizons are not independent observations. The legacy next-open direction hit rate and Brier probability score remain machine-readable compatibility diagnostics but are no longer the primary human metrics. Research factors still require a verified historical availability timestamp, and report-period-only fields are discarded to prevent point-in-time leakage.

  The Backtest-wide `Show trade details` switch defaults off for every strategy, including DCA. Turning it off hides the trade markers and equity comparison subplot, gives the price subplot the released space while retaining its time axis, and disables the `Transactions` history option in favor of `Metrics`; it is a display preference and never changes strategy computation or the result cache. The history surface remembers the user's most recent `Metrics`, `Price field`, or `Transactions` choice in browser-local storage and restores it after a strategy change or reload whenever that view is available. An explicit Price Field training run still opens its requested result view first.
  Every choice control in every Backtest strategy parameter panel shares one compact menu contract: the trigger padding, label overflow behavior, page-level menu positioning, and option styling all reuse Leveraged Rotation `Return window`.

  The long Bayesian contract immediately below is retained as historical release prose. The current implementation version is v1.35.0; its accepted probability-grid geometry remains unchanged. Direction diagnostics exclude flat executable returns and neutral 50/50 forecasts; empty samples are reported as unavailable rather than 0%.

  Bayesian `Auto` execution coordinates independent causal walk-forward origins across the shared bounded CPU executor and an available Apple MPS or CUDA device; without an accelerator it uses the CPU executor. The same process layer serves independent kNN/Lorentzian predictions and Futu (HK) PDF parsing; it caps nested BLAS threads, preserves deterministic input order, and falls back to an ordered thread pool when process execution is unavailable. I/O probes and Longbridge fetches remain thread-parallel, while cash replay, stateful SuperTrend recurrences, and signal finite-state machines remain serial by design because their ordering is part of the causal contract. The presentation reports the effective executor and worker count; explicit GPU execution remains device-parallel and restarts cleanly on CPU after a runtime failure.

  Historical Bayesian Price Field compatibility contract (strategy v1.21.0; superseded by current strategy v1.22.0): the preceding release-history prose is retired. The renderer fixes 20 columns, not 36, and renders up to 10 rows independently above and below the price guide. Each square remains exactly mapped to an integer number of trading days and its live-Y-scale price interval; a 20-column field can therefore span more than 20 trading days when integer-day quantization is needed. The preferred width is one quarter of the price plot, while exact time and price mapping, the fixed column count, and the 4 px cell floor take precedence. Cells have no radius and the field is transparent, with 8 px top, bottom, and trailing padding. The production 2 px logical gap applies both between cells and from the vertical guide to the first column. The count on each side is `min(10, floor(50% of current plot height capacity), floor(relevant chart-boundary capacity))` in complete cell slots. `computeGridMinimumPlotHeight` reuses the actual horizontal lattice cell size to set a private Backtest stage minimum through the generic resizer callback. The shared vertical resizer invokes the Backtest overlay refresh only after Chart.js has resized, so a pinned or tracking field cannot retain a stale frame. That lower bound applies on desktop and narrow layouts, protects a real forecastable curve point within 10% of the plot midpoint at 10 rows above and below, and permits edge-only cropping or a true viewport-fit reduction without aspect-ratio, gap, or integer-bar drift. The transparent matrix has no frosted material, blur, border, shadow, or Settings Frosted Glass dependency. `Metrics` and `Transactions` remain unchanged; Bayesian adds a third `Price Field` option between them, and selecting it shows the detail panel rather than replacing either existing view. The detail legend is a horizontal bar gradient from `Lower price` magenta to `Higher price` green. Forecast-date labels keep the Settings formatter and are reduced when the available width would cause overlap. `Bayesian realized-cell score` and `Bayesian lattice coverage` are strictly post-hoc causal-model-lattice diagnostics over horizons 1 through 20. They are not a hit rate for the viewport-sized probability field and never enter signals, fitting, or cache keys. The left strategy panel exposes a private `Cell Display Threshold` parameter from 0% through 50%, defaulting to 5%; cells whose absolute probability is below that value are hidden in the presentation only, while grid geometry, signals, and scores remain unchanged. Historical P/E and options remain causal factors; the backward-compatible `Options` composite is supplemented by independent, opt-in historical `option volume daily` controls for call/put/total volume, call/put/total open interest, and put/call volume/open-interest ratios. These controls share one as-of-safe history request and never admit real-time-only option contract quotes into earlier dates. Dynamic P/E Ratio is a separate opt-in current `calc-index` snapshot bound only to its own market-local availability date and never backfilled into earlier dates. P/B, P/S, dividend yield, and market temperature are admitted only with an actual disclosure or safe historical observation timestamp. Capital flow, broker holding, shareholder concentration, fund-holder weight, short interest, and short volume remain exposed for research but are unavailable to the historical model until Longbridge supplies a verified point-in-time availability timestamp and, where needed, a causal aggregation definition. Quantitative-factor controls are registered once and sorted alphabetically, with model parameters after the factor list. A GPU runtime failure restarts the complete walk-forward calculation on clean NumPy CPU rather than mixing backend results; the presentation records the selected device, numeric precision, and fallback reason.

  The historical paragraph above retains its original v1.22.0 label for compatibility; its Auto scheduler wording is superseded by the v1.23.0 execution contract stated above.
  The rendered cell-size target is derived from the trailing three-month data density on the current chart. Other available ranges reuse that target when the integer trading-day lattice permits it; when exact matching is impossible, the renderer chooses the smallest complete slot that does not undershoot the three-month target. For direct-horizon neural models, this integer-day quantization controls only legible overview spacing: the 20 columns still represent learned horizons 1 through 20 in both hover and detail. Autoregressive Price Fields retain the quantized multi-day horizon stride. Chart boundaries remain authoritative for hover, while the detail panel's separate complete-row geometry is authoritative for its own contained grid; the 20-column density, 4 px floor, and existing strategy row limits remain shared.

  The current implementation version is strategy v1.35.0. Its `Auto` walk-forward scheduler coordinates the shared CPU executor with an available GPU as described above; when remote market access is explicitly disabled, the strategy reads the existing local daily store and marks Longbridge-only factors unavailable instead of failing the Backtest page. The v1.26.0 executable-target, dynamic multi-step, prior-scaling, factor-evidence, and scoring contract is stated above. Factor metadata now separates provider status, latest-origin eligibility, and actual latest-origin selection. The historical v1.21.0 release note remains only as a compatibility record.

- `Grid Trading`
  Select Grid Trading directly from Backtest. Its private parameter panel is generated from `strategies/algorithms/strategy_grid_trading.py` and opens through the shared tune control with Current holding, Shares per grid trade, Minimum holding, Maximum holding, Rise %, and Fall %. Each buy or sell is capped at the configured share quantity; its automatic default is the whole-share result of Initial cash divided by ten times the initial price. Current holding represents shares already owned when the simulation starts; Initial cash remains available for later grid purchases, while the first marked value of those shares and the cash together define starting equity and the all-in benchmark. The legacy `/workspaces/grid-trading` URL redirects here with Grid Trading preselected.
- `Trade`
  Inspect the `Investment` and `Live trading` views. The former Timing and
  investment aliases redirect to `/trade/investment` for compatibility.
- `Settings`
  Review app metadata, appearance and date preferences, backtest execution mode, design tokens, service health, broker access, Yahoo Mail SMTP, Local Market Store maintenance, strategy metadata, and cache controls.

## Documentation conventions for handoff

- Language: American English
- Currency: USD
- Default full date format: `D Mmm yyyy` (for example, `2 Jul 2026`); additional full and compact formats are available in `Settings -> General`
- Timezone: America/New_York for handoff records and comparison chart axes
- Market-cap base currency and comparison timezone are application invariants: USD and America/New_York

## Settings navigation

The current `Settings` navigation includes:

- `About`
- `General`
- `Investment`
- `Backtest`
- `Broker access`
- `Cash equivalents`
- `Clear caches`
- `Email (SMTP)`
- `Export images`
- `Font tokens`
- `Color tokens`
- `Material tokens`
- `Style tokens`
- `Network self-check`
- `Local market store`
- `Strategies`

`Settings -> Color tokens` exposes the semantic palette in grouped Light and Dark
rows. Color edits are browser-local overrides stored in localStorage; Reset
controls restore the configured defaults. Positive accent, success, and strong
success intentionally keep distinct Light and Dark green values.

## Data sources and local storage

### Canonical ticker notation

The project has one canonical ticker format for visible labels, URLs, cache
keys, profiles, and market-history filenames. Normalize symbols at every input
boundary before they reach those surfaces.

| Market | Canonical format | Example | Boundary rule |
| --- | --- | --- | --- |
| United States | Bare symbol | `META` | Accept `META.US` only as an input compatibility alias. Normalize it to `META` before display or persistence. Longbridge receives `META.US` only in its outbound adapter call. |
| Hong Kong | `.HK` suffix | `700.HK` | Retain the suffix to distinguish the market. Normalize leading-zero code variants to one canonical code. |
| Shanghai | `.SH` suffix | `600519.SH` | Retain the suffix. The Yahoo adapter converts it to Yahoo's `.SS` request form only while making that remote call. |
| Shenzhen | `.SZ` suffix | `000001.SZ` | Retain the suffix to distinguish the market. |

Longbridge's `.US` notation and Yahoo's `.SS` notation are provider transport
formats, not project ticker formats. Legacy aliases and raw import provenance
may retain their original spelling for compatibility or auditability, but they
must never become the canonical ticker shown to users or written as a new
market-store key.

### Daily history

- Stored in `market_store/historical/` as typed SQLite frame databases
- Used by comparison views, portfolio views, investment valuation, and default backtests
- Downloaded through `yfinance` first
- Retries the same authoritative Yahoo Chart endpoint through the standard-library network stack when the `yfinance` transport fails, including on Windows
- Falls back to Longbridge only when both Yahoo transports fail, valid Longbridge credentials are configured, and the ticker's market is covered by Longbridge. A `yfinance` rate limit still permits the direct Yahoo Chart retry.

### 1-minute history

- Stored in `market_store/historical/` as typed SQLite frame databases
- Preferred source is `yfinance`, using bounded recent-data windows supported by the free service
- When `yfinance` returns no usable bars without an explicit rate-limit signal, the same bounded request falls back to Yahoo Chart directly before the optional Longbridge provider
- An explicit Yahoo rate-limit signal stops further Yahoo transport retries; an optional Longbridge provider may still supply the requested bars
- Falls back to Longbridge only after both `yfinance` windows fail and valid Longbridge credentials are configured
- Persisted data is trimmed to the latest 6 months of trading days
- Used when local `1m` data exists for the selected ticker

US history checks count distinct observations in completed regular sessions
over six months of minute data and one year of daily data. Early closes and
exchange holidays follow the New York calendar. Ordinary history refreshes
can fill missing dates from provider data. Minute repair covers at most two
consecutive calendar days per pass. Attempts are spaced at least 15 minutes
apart per cache, with a six-hour retry interval per affected date. A missing
minute can also reflect an absence of trading. The app leaves unobserved
prices empty.

### US quotes and one-day charts

Holdings, Overview, Stock details, and the current one-day Prices view use
`/api/investment/realtime-quotes`. Visible pages poll every 15 seconds during
active sessions, including eligible overnight, pre-market, regular, and
post-market hours. Slow requests can skip a tick. A poll does not guarantee
a new trade. Overlapping requests share results per ticker within the server
process. The ordinary cache expires after 12 seconds or at a session,
trading-date, or exchange overnight phase change.

Opening the page, returning to it, or reconnecting requests a fresh check.
These requests can share a result for two seconds. Holdings refreshes open
positions first and updates Total equity before requesting closed rows.
Hover over Total equity to see the source, status, and observation time of
each US price. Hidden Investment tabs check held symbols about once a minute
during active sessions. Browsers can suspend background work until you return.

Longbridge is the preferred US source when configured. Regular-session CLI
responses without a timestamp require a separate timed trade or a Yahoo
fallback. Longbridge can timestamp the previous close at the overnight open
before any shares have traded. An explicit zero-volume reset cannot replace
a verified post-market price. Missing and delayed symbols can use `yfinance`
and then Yahoo Chart.
An explicit rate limit pauses `yfinance` for 5 to 30 minutes. Chart has a
separate cooldown and checks up to four unresolved symbols per batch in
rotation. Quotes carry their provider, observation time, fetch time, session,
trading date, age, and status. Incomplete batches identify missing symbols.

Only verified current-session quotes up to 180 seconds old can appear live.
A broker quote from before the exchange overnight open loses live status at
the boundary. Closed sessions retain a verified price from the latest
completed trading day. Holdings can show a delayed valuation, while a
partial US batch cannot create a live portfolio point. Overview separates
the observation minute from the time the total was calculated.

Prices prefers Longbridge bars when available. Yahoo can fill uncovered
minutes. A quote without positive volume can show a price with a
`Quote only` label. It cannot add a trade or change stored OHLCV. The US
market-session endpoint reports scheduled exchange windows independently of
quote availability. Neither the presence of a quote nor the schedule proves
an execution venue or continuous weekend trading.

Longbridge is optional for standard comparison views and Investment valuation.
Price Field strategies that declare `longbridge-cli` require that provider
during normal operation. Their local-store fallback requires explicitly
disabled remote access and existing daily history. It marks Longbridge-only
factors unavailable.

### Yahoo Finance proxy and TLS configuration

The Yahoo transport uses one shared curl_cffi session for daily, intraday,
extended-hours, realtime, search, and profile yfinance requests. Yahoo Chart
fallbacks, remote logo downloads, and Network self-check probes reuse a separate
scoped urllib opener with the same verified trust bundle. Neither transport
injects a proxy; both read the standard `HTTP_PROXY`, `HTTPS_PROXY`, and
`NO_PROXY` environment variables.

For a corporate HTTPS interception proxy, export the corporate CA PEM path
before starting the app:

```bash
export HTTP_PROXY="http://proxy.example:8080"
export HTTPS_PROXY="http://proxy.example:8080"
export WORTHWARD_YAHOO_CA_PEM="/absolute/path/to/corporate-ca.pem"
./scripts/run_app.sh
```

The CA path can instead be stored in the existing versioned configuration:

```toml
[network]
yahoo_ca_pem = "/absolute/path/to/corporate-ca.pem"
```

`WORTHWARD_YAHOO_CA_PEM` takes precedence over
`[network].yahoo_ca_pem`. When both settings are empty on macOS, the app
automatically exports the System Roots and System keychains as a third-precedence
fallback. The selected corporate or system CA bundle is appended to certifi's
public CA bundle, so both intercepted Yahoo certificates and normal public
certificate chains remain verified. The same scoped trust bundle is used only
for Yahoo, remote logo providers, and Network self-check probes; broker, SMTP,
and other transports are not changed. Restart the app after changing either CA
setting because the verified clients are created during runtime bootstrap. A
corporate CA installed only in a macOS user keychain must be exported to a PEM
file and configured explicitly.

On a non-macOS computer that connects directly, leave both CA settings empty and
do not set proxy environment variables. The session then uses `verify=True`
with the secure curl_cffi default. Never work around `CertificateVerifyError`
or curl error `60` with `verify=False`; configure the corporate CA PEM instead.
The focused offline regression command is documented in
[the testing guide](docs/TESTING.md).

After pulling a dependency update on Windows, refresh the active Python `3.13` or newer
environment before launching the app:

```powershell
py -3 -m pip install --upgrade -r requirements.txt
```

### Metadata and search caches

- `market_store/profiles/profiles.sqlite3` stores cached company profiles
- `market_store/logos/` stores cached ticker logos
- `settings_store/search/search_cache.sqlite3` stores search-result caches
- `settings_store/search/ticker_usage.sqlite3` stores ticker usage frequency
- `settings_store/search/strategy_usage.sqlite3` stores strategy usage frequency

Investment ticker identities prefer a valid provider name, then an exact local
search-cache name, then a vetted standard-name fallback. A symbol-only provider
response, including a bare-US alias mismatch such as `META.US` for `META`, is
never treated as a company name or allowed to replace an existing non-placeholder
profile name.

### Runtime-only local settings

`settings_store/` is created locally at runtime and is ignored by Git. It is used for device-local data such as:

- `settings_store/settings.sqlite3`
- `settings_store/investment.sqlite3`
- `settings_store/investment_cache/`
- `settings_store/search/`

## SQLite storage and explicit migration

All active structured runtime stores use SQLite, including daily and intraday
market history, profiles, FX, settings, ledgers, derived caches, and compute
state. Existing Parquet/JSON sources require explicit verified migration;
runtime readers do not silently fall back to historical copies after a missing
or corrupt canonical database. Immutable broker source bytes and native assets
remain in their original formats.

See [Local SQLite persistence](docs/LOCAL_SQLITE.md) for the complete storage,
migration, source-preserving archive, and performance-measurement contract, and
[Investment SQLite ledger](docs/INVESTMENT_SQLITE.md) for ledger locking,
provenance, unknown-value preservation, and isolated input/browser ablation.
Keep local migration reports and account-level acceptance evidence outside Git.

## Investment ledger notes

- Investment transactions are read from `settings_store/investment.sqlite3`
- The investment API may cache derived transaction, profile, and local price-history payloads under `settings_store/investment_cache/`; these device-local files are ignored by Git, are never required for startup, and are rebuilt from `investment.sqlite3` plus local market history files
- The `Trade -> Investment` workspace renders holdings, equity history, metrics, and transaction history from that ledger
- `Settings -> Investment` controls the shared buy-lot matching method used by Holdings, Stock details, and local realized P&L. The default is `Lowest-cost lots first`, which attributes a sale to the cheapest open lots first; FIFO, LIFO, and moving-average alternatives remain available.
- Holdings remaining shares, cost basis, and unrealized P&L are aggregated only after each broker/account/ticker/currency scope has replayed its own transactions, so one account's sale cannot consume another account's lots.
- A stock `grant`, including an IBKR stock grant, adds a zero-cost lot. Its
  imported per-share value remains immutable source evidence, not paid cost
  basis; any separately imported purchase continues to contribute its own net
  acquisition cost to the aggregate average price.
- If one canonical ticker has open lots in multiple currencies, Holdings preserves shares but leaves combined cost basis, market value, average price, and local unrealized P&L unavailable rather than adding incompatible raw currency units; an authoritative broker performance snapshot still supplies realized P&L. Unknown carried basis on an in-kind `transfer_in` remains explicitly disclosed as a reconstruction limitation.
- Broker-reported closed-trade P&L remains authoritative when present. Stock details displays the selected buy/sell matcher beside Average price; security-transfer basis reconstruction remains a separate FIFO-reconstructed detail and does not inherit or replace that preference.
- The Overview and Transaction history surfaces share a responsive horizontal separator that appears on hover or focus and supports pointer, touch, and keyboard resizing
- Holdings reuse locally cached ticker profiles and logos when available
- Configured money market funds can use the transaction `description` field as a display-name fallback when no local profile exists
- IBKR internal FX conversion symbols such as `USD.HKD` are treated as ledger-only cash-conversion artifacts rather than queryable securities
- Confirmed internal-transfer bindings are persisted in `investment.sqlite3` with
  cross-import `v2` leg identities. Broker re-imports preserve cash-transfer
  identities across source-file, row-number, description, IBKR account-mask,
  and USD blank-field presentation changes. In-kind security-transfer identities
  additionally require broker, account, date, direction, ticker, and quantity.
- IBKR Realized Summary `Transfers` rows record FOP security transfers as
  non-cash `transfer_out` or `transfer_in` ledger events. Charles Schwab imports
  require the paired Transactions and Positions CSV exports; the Positions file
  provides the authoritative broker snapshot. Same-ticker lots are aggregated,
  and the reported `Positions Total` must reconcile to securities plus cash or
  the import fails closed. A same-day, cross-broker in-kind transfer is never
  linked merely from matching date, broker, ticker, quantity, or currency. The
  user must explicitly select an imported source broker and account. One unique,
  exact source `transfer_out` then becomes evidence-backed; without that source
  leg, a confirmed source account can create only a net-neutral aggregate overlay
  after its prior inventory is verified. Until every Schwab receipt is confirmed,
  All brokers Holdings, Equity, P&L, and stock details fail closed. Neither path
  creates a source-broker transfer-out or assumes a carried cost basis.

`config.toml` contains an `investment.money_market_funds` rule family for cash-like instruments whose valuation should not depend on normal daily mark-to-market history.

## HSBC import convention

This section documents the privacy-safe import contract rather than a personal
account snapshot. Historical equity uses settled bank cash plus exact signed
pending-settlement receivables or payables. Each matched posting enters pending
cash on its booking date and clears on its own settlement date; unmatched orders
remain explicitly provisional.

- HSBC clipboard pages are validated as one composite snapshot when the source
  requires multiple pages. Duplicate chunks are deduplicated and conflicting
  boundaries fail closed before the local store changes.
- Current HSBC cash uses the posted USD Savings Ledger balance as its USD
  boundary. The bank's Available balance remains separate audit evidence;
  visible pending settlements are applied exactly once, and retained foreign
  cash is converted with the dated project FX history. This estimated current
  amount is marked as provisional in the browser.
- Historical HSBC settlement corrections use the broker ledger before any
  current-cash presentation projection. A bank cash row clears a correction
  only when its ledger date is later, or when same-day evidence belongs to the
  same immutable source sequence and is not ledger-older than the settlement.
  Each correction remains scoped to its exact customer account, cash account
  type, and native currency. A zero balance in one scope therefore cannot
  erase another same-currency cash account, retained foreign cash, or earlier
  settled proceeds.
- A settlement group is accepted only when one principal and every later fee
  share one account, cash-account type, currency, booking date, source kind,
  order reference, SHA-256 digest, and unique physical source row. Digest,
  row, amount, balance, and owner aliases must agree. A repair is staged and
  committed only after the complete group validates; malformed or conflicting
  evidence stays provisional and cannot synthesize a cash boundary.
- Same-day rows from the official USD Savings CSV are normalized only when
  balance continuity identifies one unique chronological direction. Ambiguous
  or non-finite rows fail closed instead of receiving an inferred order.
- Cash-only non-USD captures remain separate by source account kind and
  currency; they cannot replace an unrelated portfolio snapshot. A cash-only
  source artifact records the earliest and latest posting dates visible in the
  pasted capture, not an inferred complete statement period.
- A USD cash-only corporate-event payment remains the bank-authoritative net
  cash row. During the atomic incremental merge, an otherwise unlabelled
  dividend may draw candidate names only from the same HSBC account's existing
  USD Order Status history or USD position snapshot. Eligible quantity is
  derived strictly from the USD Order Status history, and attribution still
  requires a unique local dividend-action match. An existing
  manual or statement-backed attribution is preserved verbatim; missing local
  history, a second plausible ticker, or incomplete eligible-share history
  leaves the ticker unresolved instead of guessing.
- An unresolved corporate-event dividend exposes a ticker dropdown in the
  Transaction history `Description` cell. Choices come from securities already
  imported for the same HSBC account and currency, including closed positions.
  Selecting a ticker records a user-confirmed attribution while preserving the
  bank description, cash amount, balances, and immutable source evidence. The
  choice can be corrected or cleared, survives incremental re-imports, and is
  read back from the saved ledger before the table updates. This confirmation
  identifies the security only; it does not establish the distribution's tax
  classification. Exports retain the description without interactive controls.
- A sell reference can contain separate proceeds and fee postings. Both remain
  attached to the order in ledger sequence; the fee enters commission, cash,
  and realized proceeds exactly once rather than being hidden with the matched
  proceeds row or deducted twice from an already-net amount.
- Account validation is opt-in through local environment variables. No account
  number, balance, position quantity, or order reference is documented here.

### HSBC debit-card cashback

HSBC bank-cash records recognize standard debit-card cashback and the supported
transit and Meituan campaign rewards in USD, CNH, and HKD accounts. Posted
cashback uses the distinct `cash_reward` type. Existing records imported as
interest, deposits, or withdrawals are recognized in memory from the same
verified account context and supported description; this does not rewrite the
saved ledger by itself.

Metrics includes these amounts in `Rewards`, with separate ordinary and
campaign breakdowns in each native currency. A negative cashback reversal
reduces the ordinary cashback total. Each row enters bank cash once and
realized P&L once, using the activity date's FX for income, without becoming
KOL income, interest, or an external deposit. Missing FX leaves the aggregate
unavailable while retaining its native amounts. Generic merchant refunds and
unrecognized promotions retain their original treatment.

### HSBC credit-card import

In Investment import, select HSBC, then Copy/paste. Paste one complete English
credit-card account page into the first account-page field. The same panel
automatically previews purchases, repayments, RewardCash offsets, explicitly
labeled rebates, and pending authorizations. Select Import now to save the
reviewed entries and read them back from the card ledger. Use the local
reconciliation command below for credit-card PDF and CSV files.

For local statement reconciliation, run
`python3 scripts/reconcile_hsbc_credit_card.py /path/to/card-files` to preview
English HSBC Red statement PDFs and posted HKD transaction CSVs. An explicit
`--commit` saves through the separate card ledger service and creates a
timestamped backup first. `--expected-ledger-sha256` can bind the commit to a
reviewed ledger fingerprint. Include a same-account PDF in each CLI bundle
containing CSV files. A CSV has no account number; the service API can also
bind it to retained non-CSV evidence with an explicit full account number.
An account suffix alone is insufficient. PDF import and subsequent
source verification require Poppler's `pdftotext` executable on `PATH`.

The first Copy/paste field recognizes complete cash or credit-card account
pages. A detected card page starts a read-only preview; recognition never imports
records automatically. Keep cash and credit-card captures
separate, and resolve mixed content before importing. Portfolio and Order
Status drafts remain separate. If a card page reaches cash validation,
the error explains how to refresh Import and preview the card page in the
first Copy/paste field without interpreting card liability as investment cash.

Credit-card records live in `settings_store/credit_cards.sqlite3`, separate from
the investment ledger. Posted purchases increase card liability. Posted
repayments, RewardCash offsets, and explicitly labeled rebates reduce it.
Pending authorizations stay outside posted totals. The bank's displayed
balance, current amount due, minimum payment, due date, and RewardCash balance
remain separate source facts. A visible transaction window cannot establish
the statement's opening balance.
Statement imports retain their dated signed balances and RewardCash summaries
without replacing the selected webpage snapshot. Original file bytes and
their hashes remain available for verification. Overlapping file and webpage
rows share one transaction, retain each source identity, and can promote an
exact same-date pending purchase to posted.

Holdings `Rewards` includes posted RewardCash redemption offsets and verified
posted card rebates alongside coupon rebates, cash rewards, and KOL rewards.
Metrics includes the same card amount in `Rewards`, separately from
`KOL rewards`, with its native HKD amount in the breakdown. Each card activity
is converted at its own date's exchange rate and contributes once to realized
and cumulative P&L. Historical P&L includes card reward activity dated on or
before the selected point. Statement
earned and closing balances remain separate facts, not additional redemptions.
Missing card evidence or required FX makes affected rewards and P&L totals
unavailable rather than zero. All and HSBC scopes include the card amount;
other broker scopes exclude it. Card rewards do not change investment cash,
equity, positions, or the asset-value curve.

Repeated and overlapping captures are merged by account, card, transaction
identity, and occurrence. A later posted record replaces a same-date pending
authorization with the same identity once. An otherwise matching posted row
requires review when its transaction date is one to seven days after the
pending row's transaction date. HSBC's separately displayed `Post date` is
retained when available. A pending authorization remains in the ledger when
it disappears from a later capture. Raw source text is retained locally with
its SHA-256 digest. Browser responses show only masked account identity.
Preview performs no writes. A successful card import reads locally cached
dated FX without waiting for a remote exchange-rate refresh, then refreshes
Holdings, Metrics, and Overview P&L from existing investment data.
Missing cached FX preserves the saved card entries
and native rewards without inventing a converted total.

### HSBC statement import

- Statement mode accepts one or more HSBC full monthly PDFs. It also retains the legacy unordered composite-plus-Investment-services pair path for older statement formats.
- Full monthly cash histories may contain HKD Savings or Current, USD Savings, and Foreign Currency Savings or offshore-RMB pages. Cash rows are stored as USD, HKD, or CNH; the latest per-currency balance map is retained, and the base-currency scalar is calculated from the statement's quoted rates.
- A bank statement's `CNY` label means offshore RMB in this account. It is normalized to `CNH`; `CNY` remains available only as raw source provenance and is never emitted as the HSBC ledger currency.
- The legacy paired path keeps the investment statement authoritative for settled trades, closing holdings, transaction charges, and ticker-linked income such as cash dividends. Its HSBC One composite statement remains authoritative for the reconciled USD cash postings and closing cash.
- Every trade, charge, and dividend in the legacy paired path must reconcile to a same-date and same-amount USD cash posting. The statement import fails closed when reconciliation is incomplete.
- Historical statement snapshots do not replace a newer copy/paste Portfolio or posted-ledger cash snapshot. Matching order references and corporate actions upgrade existing rows idempotently.
- When a historical HSBC statement overlaps an existing cash-account import, the same-account event is deduplicated by date, type, currency, signed amount, and occurrence count. Existing USD cash rows remain the current snapshot, while statement-only HKD and CNH rows are added to the ledger.
- The read-only validator can independently audit the four official account CSVs with `python3 scripts/validate_hsbc_statement_import.py /path/to/statements --official-csv-dir /path/to/official-csvs`. It checks each CSV's descending-date balance continuity, compares per-account date-and-amount multisets across the PDF/CSV overlap, and verifies the imported cutoff balance. The CSVs are never imported into `investment.sqlite3`.

### BOCHK statement import

- BOCHK mode accepts one or more `Consolidated Statement` PDFs in a single batch. Later batches are merged incrementally, and re-uploading the same PDF is idempotent.
- The customer number is retained as the parent account, while each full deposit-account number, short subaccount number, account type, source currency, and statement balance remain attached to the imported rows. A short subaccount that contains multiple currency sections keeps them separate, and one HKD subaccount is never collapsed into another account at parse time.
- BOCHK statement currencies remain source currencies: `HKD`, `CNY`, and `USD` are not converted or relabeled. No securities positions or trades are created.
- The securities cash-balance section is accepted only when it contains no non-zero activity. A non-zero securities cash row fails closed so the statement cannot silently discard securities activity.
- Flow amounts are classified with stable printed-column boundaries and each subaccount's running balance. Right-aligned withdrawals are retained, while ambiguous rows, balance discontinuities, and page headers outside the transaction-detail region fail closed.
- The browser UI exposes only the BOCHK Consolidated Statement PDF importer. For compatibility, the API still accepts `broker=boc_hk` with `zircon_hk_transactions_xlsx` through the tested legacy standard-workbook fallback; do not remove that backend path without an explicit migration.

## IBKR import convention (handover reference)

The Investment import dialog omits IBKR. The offline parser and import API
retain support for existing file-based workflows, and imported IBKR records
remain visible in Holdings, transaction history, and exports.

IBKR is separate from HSBC behavior. Under the current repository convention, entries are booked directly from IBKR transaction flow and no HSBC-style unsettled replay is applied. For handoff and sanity checks:

- Import source rule:
  - Use official IBKR CSV exports or GainsKeeper files as the source of truth.
  - Use pasted Trade Notifications as supplemental transaction evidence after
    the available file-snapshot cutoff, especially while the prior-day files are
    stale or not yet available. Unique filled trades are added to the ledger;
    Trade Notifications alone are not treated as a replacement holdings or cash snapshot.
    Displayed Beijing times are converted to New York ledger times.
  - A pasted currency-pair fill such as `USD.CNH` is retained as a provisional
    forex component, never a stock trade. Its acquired base amount, paid quote
    amount, quote-currency fee, and direction remain explicit; no cash delta is
    invented before the official Transaction History row is available.
  - An optional same-account Your Holdings capture supplies every listed native
    cash balance and the visible position boundary. A later matching official
    Transaction History row supersedes the provisional forex component without
    creating a duplicate.
  - A later matching CSV or GainsKeeper row replaces the web row's rounded fee,
    net amount, and timestamp precision without creating a duplicate trade.
  - If the IBKR app supplies a user-verified post-fill cash value with the
    paste, it is anchored to the latest captured fill. An older CSV or
    GainsKeeper cash snapshot cannot roll that boundary back.
  - A broker realized-P&L snapshot is likewise treated as valid only through
    its dated file boundary. Later evidenced fills are replayed from the
    complete transaction-history inventory in broker-consistent FIFO order;
    they are not discarded merely because the older snapshot already reports
    a ticker total. If the history cannot establish an exact FIFO inventory,
    the supplemental P&L fails closed instead of silently using a stale
    aggregate average cost.
  - Do not apply HSBC pending logic to IBKR data.
- Booking and reconciliation:
  - Record each row using imported fields for gross amount, commission, taxes, and cash movement.
  - Treat ledger cash changes as ledger data from transaction rows, with no HSBC-style "transferable cash" manual offset.
- Failure modes:
  - With consistent IBKR imports, positions and equity should progress on a stable accounting basis without abrupt cross-row resets to zero.
  - If equity suddenly drops abnormally, first check for overlapping CSV or GainsKeeper imports and duplicate date ranges.

## Broker and email support

### Longbridge

- Used for broker-backed market data
- Optional fallback source for `1m` and `1d` history when `yfinance` fails
- Broker Access launches the installed Longbridge CLI's browser OAuth flow; the CLI keeps its OAuth session in the signed-in user's CLI profile, and the app never receives or stores an authorization code or OAuth token
- An existing terminal `longbridge auth login` session is detected automatically
- The browser Live trading page requires the configured 6-digit PIN and creates a
  signed browser session. Live account balances, positions, and order-submission
  APIs authorize a request through either that signed PIN session or a correctly
  presented configured server access token of at least 32 characters:
  ```bash
  export WORTHWARD_LIVE_TRADING_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
  ./scripts/run_app.sh
  ```
- Non-browser API clients present the token through the
  `X-Worthward-Live-Trading-Token` header. The browser unlock uses the PIN
  session and does not expose or persist the server token.

### IBKR

- IBKR has no direct connection or credential configuration in this app. It cannot place orders, request live data, or start a brokerage session.
- IBKR Flex Web Service, Client Portal, and Gateway integrations are deliberately retired, not deferred fallbacks. Do not reintroduce a direct IBKR transport without an explicit user-approved architecture and security review.
- Import only user-supplied offline evidence; the app never connects to IBKR:
  - **CSV**: Transaction History plus Realized Summary exports for historical backfills.
  - **GainsKeeper**: OFX/GKX files for precision upgrades and overlapping historical coverage.
  - **Web paste**: copied Trade Notifications page text for immediate provisional
    filled trades. It is not a browser session, API, or direct broker transport.
- Each newly imported file or pasted evidence capture is retained locally as an immutable source-evidence artifact keyed by its SHA-256 digest. For the default ledger, artifacts live under `settings_store/investment_evidence/`; for every ledger, the evidence directory is derived from its ledger stem as `<ledger-stem>_evidence`. The ledger stores the matching manifest, statement metadata, and source role; a re-import of identical bytes reuses the same artifact instead of duplicating it. A single source file is capped at 64 MiB and the evidence directory at 256 MiB. On POSIX systems, evidence directories are owner-only (`0700`) and artifacts, including staging files, are owner-only (`0600`).
- Application startup and read-only Investment browsing require only `investment.sqlite3`. Source-evidence verification remains mandatory at the investment-import commit boundary, so a device without the matching evidence sidecar can inspect the portable ledger but cannot silently extend it with unauditable imports.
- Existing ledger records remain readable after a SQLite-only transfer and
  remain mergeable when their matching evidence sidecar is present. Legacy
  imports that predate source-evidence persistence remain explicitly without a
  reconstructed raw artifact; the application never fabricates one.

### Cross-platform evidence recovery

`settings_store/` is intentionally ignored by Git. Therefore, a Git pull never
transfers the investment ledger or its device-local derived cache. To start the
app and browse the ledger on another macOS or Windows device, transfer only
`investment.sqlite3` through a binary-safe copy method. Do not transfer
`investment_cache/`; it contains disposable machine-local fingerprints and is
rebuilt automatically. A stale, malformed, or unwritable cache is treated as a
cache miss and never blocks ledger startup.

The sibling `investment_evidence/` directory is optional for startup and
read-only browsing, but remains necessary to verify old source files and to
commit later imports against the complete audit trail. Copy it separately when
those operations are required. Do not regenerate an evidence `.bin` file from a
CSV or text editor, and do not permit line-ending conversion: the SHA-256 value
represents the exact original upload.

On Windows PowerShell, inspect the local ledger and any evidence sidecar before
performing another broker import:

```powershell
py -3 scripts/verify_investment_evidence.py
```

For a non-default ledger location, pass its ledger path explicitly:

```powershell
py -3 scripts/verify_investment_evidence.py --store D:\worthward\settings_store\investment.sqlite3
```

If verification reports a missing or changed artifact, read-only startup remains
available, but do not perform another broker import until the exact matching
evidence has been restored from the Mac that created that ledger. After copying
that directory, or the original broker export files, into a temporary Windows
folder, safely materialize only exact manifest matches:

```powershell
py -3 scripts/verify_investment_evidence.py --restore-from D:\worthward-evidence-recovery
```

The recovery mode does not rewrite the ledger and does not overwrite an existing
artifact. It writes a missing artifact only when both its SHA-256 digest and byte
count match the ledger manifest, then runs the complete verification again.

### Investment import adapters

The Investment workspace currently exposes import adapters for HSBC, Bank of China
(Hong Kong), IBKR,
Futu (HK), Longbridge (HK), Longbridge (SG), Charles Schwab, Tiger Trade,
uSMART (HK), CMB Wing Lung Bank, and Zircon HK. The Zircon HK flow downloads a
plain generic fallback XLSX template whose Broker dropdown covers every cataloged
broker. It provides transaction-type, currency, date/date-time, and numeric
validation; the browser prevalidates the completed workbook without writing the
ledger, then enables the ordinary incremental import only for that exact file.
Date-only entries default to 23:00 Hong Kong time. Trade cash is derived from
Quantity, Trade Price, and Commission; the Amount column is reserved for
non-trade cash activity.
Reusing a non-empty Reference ID within the same account lets a later corrected
workbook replace that manual entry instead of duplicating it.
Currency conversions use exactly two Forex trade component rows at the same
date and time with one shared Reference ID: the sold-currency Amount is
negative, while the acquired-currency Amount is positive. The shared ID is
scoped by currency during reconciliation so both legs remain distinct and a
later corrected pair replaces both original legs safely.
Each adapter preserves its source-specific reconciliation rules; imports are
local and incremental.
The import chooser defaults to HSBC when no previous choice is available and
remembers the last selected broker in this browser. It stores only the broker
code, not imported text, files, account identifiers, or credentials. Numbered
import inputs use the shared Process List while keeping each broker's existing
validation and import semantics.

### Yahoo Mail SMTP

- Uses `smtp.mail.yahoo.com:587` with `STARTTLS`
- Uses a Yahoo Mail app password stored locally for authentication

## Strategy system

- Strategy implementations live under `strategies/algorithms/`
- Runtime strategy discovery is dynamic and is handled by `strategies/loader.py`
- Runtime strategy metadata is derived directly from strategy classes and no longer relies on `strategies/registry.json`
- Strategy classes can declare ordered ticker defaults and a required ticker count through `StrategySupportMatrix`
- Strategy classes can optionally declare supported intervals, provide their own read-only market datasets, disable result caching for live-factor models, and return a validated declarative browser-presentation payload
- Backtest execution logic, including aligned multi-ticker histories and rotation execution, lives in `strategies/backtest.py`

## Project layout

```text
AGENTS.md                       -> Root compatibility pointer to docs/AGENTS.md
main.py                         -> Flask runtime entry point
config.toml                     -> App metadata, defaults, server bind, labels, and integration settings
README.md                       -> Project documentation
docs/README.md                  -> Documentation authority, ownership, and cleanup map
docs/AGENTS.md                  -> Agent workflow, safety, and quality boundaries
docs/ARCHITECTURE.md            -> Runtime layers, routes, data ownership, and invariants
docs/TESTING.md                 -> Test commands, factories, coverage, and E2E isolation
docs/AGENT_OPTIMIZATION.md      -> OpenAI Site tools adapter, privacy boundary, and verification
docs/STATIC_FILE_HOUSEKEEPING.md -> Project entrypoint for shared numbered-copy housekeeping
docs/KNOWN_ISSUES.md            -> Current debt and classified historical failures
docs/COMPATIBILITY.md           -> Canonical routes, aliases, retired renderers, and reserved source
docs/HANDOFF_TEMPLATE.md        -> Required agent handoff evidence structure
docs/INVESTMENT_FRONTEND_CHANGELOG.md -> Historical Investment frontend changes
requirements.txt                -> Python runtime, test, coverage, and static-check dependency pins
ruff.toml                       -> Ruff lint rule selection pinned to the quality-gate baseline
scripts/setup_python.sh         -> Supported host-Python dependency installer
scripts/run_app.sh              -> Supported host-Python app launcher
scripts/test.sh                 -> Supported host-Python pytest wrapper
scripts/test_js.sh              -> Node unit tests and gradual JavaScript coverage thresholds
scripts/check.sh                -> Composable checks and explicit complete gate
.github/workflows/quality.yml   -> Push and pull-request quality-gate workflow
app/core/preferences/           -> Persisted settings and shared settings storage
app/core/markets/               -> Shared ticker identity, calendars, and sessions
app/infrastructure/             -> Storage, connectivity, and broker market-data integration
app/services/                   -> Market, analysis, research, and investment domain packages
app/services/investment/importing/ -> Broker adapters, merge rules, and shared import support
app/web/routes/                 -> Flask route registration by workspace
app/web/runtime.py              -> Static WebRuntime facade and dependency composition
app/web/runtime_domains/        -> Bounded request, page, import, market, and mutation factories
app/web/presentation/           -> Token registries, strategy forms, and table metadata
app/web/templates/              -> Server-rendered HTML templates
app/web/static/assets/js/app/   -> Shared workspace browser factories
app/web/static/assets/js/investment/runtime/ -> Investment workspace browser factories
app/web/static/                 -> Versioned CSS, JavaScript, and image assets
strategies/                     -> Strategy framework, loader, backtest engine, and algorithms
strategies/price_field/         -> Shared Price Field pipeline, direct-horizon plumbing, and neural and econometric packages
tests/python/                  -> Python tests grouped by architectural layer and domain
tests/support/                 -> Shared source readers and broker-import test mixins
tests/js/                      -> Node unit tests grouped by feature
tests/e2e/                     -> Browser tests grouped by feature
market_store/                   -> Local market history, profile, and logo caches
settings_store/                 -> Runtime-generated local settings, investment ledger, and search caches
outputs/                        -> Ignored, potentially sensitive local review output; never canonical docs
tmp/                            -> Ignored disposable task scratch; clean only when no active owner remains
```

## Agent documentation

Agents should begin with the documentation map, which defines authority,
ownership, cleanup classes, and the required reading path:

- [Root agent compatibility pointer](AGENTS.md)
- [Documentation map and repository ownership](docs/README.md)
- [Canonical agent operating guide](docs/AGENTS.md)
- [Architecture guide](docs/ARCHITECTURE.md)
- [Testing guide](docs/TESTING.md)
- [OpenAI Site tools and Agent Optimization](docs/AGENT_OPTIMIZATION.md)
- [Static-file numbered-copy housekeeping](docs/STATIC_FILE_HOUSEKEEPING.md)
- [Known issues and operating constraints](docs/KNOWN_ISSUES.md)
- [Compatibility routes and reserved source](docs/COMPATIBILITY.md)
- [Shared UI workflow](docs/SHARED_UI_WORKFLOW.md) (required only for shared UI work)
- [Agent handoff template](docs/HANDOFF_TEMPLATE.md)
- [Investment frontend changelog](docs/INVESTMENT_FRONTEND_CHANGELOG.md) (historical reference only)

## Versioning note

The version displayed in the web UI comes from `config.toml` under
`[app].version`. Change that release metadata only as part of an explicit
application release. The documentation version markers in this README and
`docs/*.md` track document revisions independently and are not expected to
match the application version. File-level `Code version:` comments are source
revision markers, not the app metadata shown in the interface.

## Running tests

Run Python tests through the selected host interpreter:

```bash
./scripts/test.sh
```

You can also pass normal `pytest` arguments through the wrapper:

```bash
./scripts/test.sh -q
```

Assemble checks for the affected layers. A backend-only change can run just
Python lint and its relevant tests:

```bash
./scripts/check.sh --group python-lint --group python \
  --python-test tests/python/services/test_market_data_freshness.py
```

Use repeated `--group` options to combine `python-lint`, `js-syntax`, `python`,
`js`, and `e2e`; `--python-test`, `--js-test`, and `--e2e-test` narrow their
respective groups. `--list` previews exact commands without starting tests.
Without arguments, the runner checks static code and Python/JavaScript units,
excluding tagged local-model integration and browser tests. Local forecasting
model integration tests are explicitly marked and require `--ml include` or
`--ml only`.

Run every layer, real ML, and the existing global coverage thresholds explicitly:

```bash
./scripts/check.sh --full
```

GitHub Actions uses this explicit complete command for pushes and pull requests.
Focused runs do not overwrite global coverage reports or apply whole-suite
coverage floors. Current commands, scope rules, and coverage baselines are
documented in [the testing guide](docs/TESTING.md).

The committed test suite, coverage baseline, shared factories, and E2E isolation rules are documented in [the testing guide](docs/TESTING.md).
