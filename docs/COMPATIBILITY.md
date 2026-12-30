# Compatibility routes and reserved source

Documentation version: `v1.6.0`

This document separates supported compatibility behavior from obsolete
renderers. Compatibility is a tested redirect or normalization contract, not a
license to revive an independent page.

## Explicit legacy storage compatibility

The browser-ablation tool and its tests use the built-in `node:sqlite`
transaction API. Use the [project Node.js toolchain](TESTING.md) for this
tool and the mock timer tests. The Python application has no npm runtime
dependency.

Canonical structured runtime paths use SQLite. Explicit Parquet/JSON paths
remain available for controlled migration, interchange, and isolated fixtures;
they do not enable default fallback or dual writes. Missing canonical investment
data beside a legacy ledger requires explicit migration, and a corrupt canonical
database fails closed. See [Local SQLite persistence](LOCAL_SQLITE.md) and the
[investment contract](INVESTMENT_SQLITE.md) for source and rollback ownership.

## Route matrix

| Compatibility entry | Canonical target | Contract |
| --- | --- | --- |
| `/compare` | `/workspaces/compare` | Preserve supported comparison query state |
| `/portfolio` | `/workspaces/portfolio` | Preserve supported portfolio query state |
| `/backtest` | `/workspaces/backtest` | Preserve supported backtest query state |
| `/trade-messages` | `/workspaces/backtest` | Historical Backtest alias; redirect only |
| `/dca`, `/workspaces/dca` | `/workspaces/backtest?strategy=dca` | DCA remains a Backtest strategy; preserve DCA query aliases |
| `/workspaces/market-caps` | `/workspaces/prices?metric=market-cap` | Market Cap remains a Ticker comparison metric; redirect only |
| `/workspaces/grid-trading` | `/workspaces/backtest?strategy=grid-trading` | Grid Trading remains a Backtest strategy; redirect only |
| `/more`, `/more/<section>` | `/trade/investment` or normalized `/trade/<section>` | Historical Trade navigation aliases |
| `/trade/investment?view=stock-details&ticker=<symbol>` | `/trade/investment?view=holdings&ticker=<symbol>` | Open the matching Holdings row and preserve supported ticker history filters |
| `/invest`, `/investment` | `/trade/investment` | Historical Investment aliases |
| `/?view=<legacy-view>` | The corresponding canonical workspace | Normalize supported legacy query state before redirecting |

Redirect behavior is covered by `tests/python/web/test_compatibility_routes.py` and the
domain route tests. New code and browser tests must use canonical URLs.

## Retired and quarantined renderers

- The standalone Market Cap and Grid Trading templates were removed on
  28 Aug 2026. Their compatibility URLs remain redirects.
- `app/web/templates/dca.html` and `_dca_form.html` are an isolated legacy
  renderer pair. Public DCA URLs do not render them. Do not extend this pair or
  treat it as the current DCA UI; the supported implementation is
  `/workspaces/backtest?strategy=dca` with `dca.js` and the
  `_dca_backtest_*` partials. Remove the pair only in a dedicated change that
  also proves no in-progress source work depends on it.
- `runtime.py` and `app.js` still accept selected legacy view names while
  normalizing requests. Do not remove individual branches without testing the
  complete redirect, URL-state, and Backtest DCA chain.

## Dynamic and reserved source

- Strategy modules under `strategies/algorithms/` are dynamically discovered.
  A missing direct import does not prove that a strategy is unused.
- The SF Symbols catalog reserves some currently unreferenced SVG assets. Read
  [`../app/web/static/images/SF_SYMBOLS.md`](../app/web/static/images/SF_SYMBOLS.md)
  before deleting an icon.
- Legacy ticker aliases, broker source spellings, and tracked logo aliases may
  be persistence or adapter contracts. Check Architecture and tests before
  normalizing or removing them.
- Tracked logo assets are the only logo inputs copied into the isolated E2E
  runtime. Machine-local logo caches are not fixtures.
- `market_store/logos/QQQI.svg` (asset `v1.0.0`) embeds the unmodified
  [official NEOS raster](https://neosfunds.com/wp-content/themes/HVM-ALTERA/img/assets/neos-logo.png)
  in a square viewport that crops out its N without stretching it. QQQI is
  pinned so logo refresh and cache clearing preserve this source asset; the
  SVG takes precedence over an older machine-local PNG.

## Retired unsafe entrypoints

The following paths or behaviors must not be restored without an explicit
architecture and security decision:

- `scripts/reconcile_longbridge_statement.py`, which rebuilt and overwrote the
  production investment ledger outside the import commit boundary.
- `playwright.reuse.config.mjs`, which allowed E2E to attach to an arbitrary
  existing server instead of the isolated runtime.
- Raw Longbridge authorization-code handling inside the application.
- The unused direct Bearer-token Longbridge asset REST transport. Current asset
  reads use the CLI; supported order operations use the SDK boundary.
- Independent DCA, Market Cap, or Grid Trading page renderers behind their
  compatibility URLs.

## Removal checklist

Before deleting a compatibility candidate:

1. Search exact names and semantic aliases with `rg`.
2. Inspect route registration, template maps, dynamic loaders, CSS classes, and
   tests.
3. Preserve the canonical feature and query-state conversion.
4. Add or retain an explicit redirect regression.
5. Update this matrix, Architecture or Known Issues as appropriate.
6. Run the affected domain and compatibility checks using the scope rules in
   [`TESTING.md`](TESTING.md); select `--full` when complete validation is warranted.

## HSBC card file evidence compatibility

The local HSBC Red PDF/CSV maintenance importer retains original file bytes in
the independent card ledger. Importing and verifying retained PDF evidence
requires Poppler's `pdftotext` on `PATH`; a later read must be able to reparse
the original PDF. An unavailable extractor keeps the card ledger unreadable
and the Metrics card rewards disclosure unavailable rather than trusting
unverified extracted text. The existing browser input remains a clipboard
account-page importer.

## GPU training interpreter compatibility

Web and durable training processes may use different installed Python interpreters.
The training CLI can replace its interpreter before creating run output when an
explicit GPU request cannot use the web process's environment. Candidates must
run Python 3.14 or newer, import the project, and confirm MPS/CUDA execution.
Set `WORTHWARD_TRAINING_PYTHON` to require a particular environment. Existing
training records and process identifiers are preserved. LSTM Auto and CPU keep
the launching interpreter, which must meet the same Python minimum.
The current English overview heading is upgraded in cached page shells while
custom and localized headings remain under their normal label configuration.
