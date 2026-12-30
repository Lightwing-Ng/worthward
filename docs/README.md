# Documentation map and repository ownership

Documentation version: `v1.7.1`

This file is the entrypoint for project documentation. It defines which files
are authoritative, which records are historical, and how local artifacts must
be classified before an agent edits or removes them.

## Persistence contracts

- [Local SQLite persistence](LOCAL_SQLITE.md): Typed market frames, structured
  documents and ordered events, explicit migration, verified rollback archives,
  and workload-specific measurements.
- [Investment SQLite ledger](INVESTMENT_SQLITE.md): Lossless ordered snapshots,
  canonical-ledger authority, evidence locks, auxiliary cache dependencies, and
  isolated API/browser ablation tools.

## Authority order

Use the narrowest applicable current contract. When two sources disagree,
verify the behavior in source code and tests, then repair the stale document in
the same change.

| Priority | Document | Role |
| --- | --- | --- |
| 1 | [`AGENTS.md`](AGENTS.md) | Safety, workflow, versioning, and quality-gate policy |
| 2 | [`README.md`](README.md) | Documentation ownership, authority order, and cleanup classification |
| 3 | [`../README.md`](../README.md) | Operator-facing setup, supported features, and current routes |
| 4 | [`ARCHITECTURE.md`](ARCHITECTURE.md) | Runtime boundaries, data ownership, and domain invariants |
| 5 | [`TESTING.md`](TESTING.md) | Supported commands, isolation, measured baselines, and test topology |
| 6 | [`AGENT_OPTIMIZATION.md`](AGENT_OPTIMIZATION.md) | OpenAI Site tools adapter, privacy boundary, compatibility, and verification |
| 7 | [`KNOWN_ISSUES.md`](KNOWN_ISSUES.md) | Current limitations and operating constraints |
| 8 | [`COMPATIBILITY.md`](COMPATIBILITY.md) | Canonical routes, retained aliases, retired renderers, and reserved assets |
| 9 | [`STATIC_FILE_HOUSEKEEPING.md`](STATIC_FILE_HOUSEKEEPING.md) | Project entrypoint for the shared numbered-copy housekeeping contract |
| 10 | [`../SHARED_UI_LAYOUT_CONTRACT.md`](../SHARED_UI_LAYOUT_CONTRACT.md) | Version-controlled cross-project spatial layout contract |
| 11 | [`SHARED_UI_WORKFLOW.md`](SHARED_UI_WORKFLOW.md) | Conditional workflow for shared UI changes |

[`INVESTMENT_FRONTEND_CHANGELOG.md`](INVESTMENT_FRONTEND_CHANGELOG.md) is a
historical record. It can explain why a change was made, but it is not a current
implementation contract. Git history is the authority for deleted historical
files and superseded code.

The [Vibe symbol guide](vibe-symbols/README.md) maps control states to
existing symbols and optional design candidates.

Component documentation applies only within its directory:

- [`../app/web/static/assets/css/README.md`](../app/web/static/assets/css/README.md)
- [`../app/web/static/assets/fonts/README.md`](../app/web/static/assets/fonts/README.md)
- [`../app/web/static/images/SF_SYMBOLS.md`](../app/web/static/images/SF_SYMBOLS.md)

## Required reading paths

- Cross-cutting work: this map, `AGENTS.md`, the root README, Architecture,
  Testing, Known Issues, and Compatibility.
- Shared UI work: also read `../SHARED_UI_LAYOUT_CONTRACT.md`,
  `SHARED_UI_WORKFLOW.md`, and the external shared UI ledger named there.
- Site tools, WebMCP, or agent-facing metadata work: also read
  `AGENT_OPTIMIZATION.md` and the canonical shared contract it names.
- Static-file generation or housekeeping: read `STATIC_FILE_HOUSEKEEPING.md` and its canonical
  shared contract before writing, copying, exporting, or removing a static file; complete the
  numbered-copy scan after the operation.
- CSS, font, or icon work: also read the nearest component README or catalog.
- Investment import or accounting work: re-read the relevant Architecture and
  Testing sections before touching persistence.
- Handoff: use [`HANDOFF_TEMPLATE.md`](HANDOFF_TEMPLATE.md) and report exact
  commands and outcomes rather than inferred status.

## Repository ownership and cleanup classes

Being ignored by Git or having no `rg` references does not make a path safe to
delete. Classify it first and check for an active process with `ps` and `lsof`.

| Class | Representative paths | Required treatment |
| --- | --- | --- |
| Protected local state | `settings_store/`, non-bundled `market_store/` data, `.lb-home/`, broker exports, credentials | Never rewrite or clean without explicit user scope; preserve byte-level financial evidence |
| User and tool configuration | `.idea/`, `.vercel/`, `.vercelignore` | Preserve unless the user explicitly retires the owning tool |
| Git repository metadata | `.git/`, worktree registrations, the live `.git/index` | Never clean recursively; move an exact collision copy such as `index 2` only after confirming the live index is valid and no Git process owns it |
| Sensitive local review output | `outputs/` | Not canonical documentation; inspect before removal and retain evidence the user has not authorized for cleanup |
| Disposable task scratch | `tmp/`, `.codex_tmp/` | Remove only after confirming no active process or unfinished task owns it |
| Reproducible test output | `test-results/`, `playwright-report/`, `.coverage*`, `coverage.json`, `htmlcov/` | Safe to recreate; retain failed-run evidence until the result has been recorded |
| Reproducible caches | `__pycache__/`, `*.pyc`, `.pytest_cache/`, `.ruff_cache/`, stale `.dbg/` captures | Clean only when no test or debug process is using them; debug captures may contain sensitive values |
| Numbered collision copies | Untracked or ignored files matching the shared ` <digits>` copy shape | Apply [`STATIC_FILE_HOUSEKEEPING.md`](STATIC_FILE_HOUSEKEEPING.md); exact-byte evidence and active-process checks are required before recoverable cleanup |
| Installed dependencies | `node_modules/` | Reproducible but not garbage during an active development checkout |
| Bundled source assets | tracked `market_store/logos/`, static images, templates, strategy modules | Treat as source; consult Compatibility and component catalogs before deletion |

The E2E launcher owns port `8699` and an isolated store under
`test-results/runtime-store`. The user normally owns port `8688`. Do not stop,
reuse, or replace a user-owned service merely to run a clean test. An
agent-started server must be stopped before handoff.

## Documentation maintenance rules

- Update factual or contractual Markdown and its `Documentation version` in
  the same change.
- Record a test baseline only from a dated completed command. A collection
  count is inventory, not a pass result.
- Keep private account identifiers, balances, positions, transaction dates,
  and acceptance datasets out of versioned documentation.
- Do not copy ignored `outputs/**/*.md`, `.pytest_cache/README.md`, terminal
  transcripts, or transient audit reports into the authority chain.
- Link to the current contract instead of duplicating it. One fact should have
  one maintained owner.
- Keep the cross-project numbered-copy rules in the shared contract at
  `../../shared_docs/SHARED_STATIC_FILE_HOUSEKEEPING.md`; this repository's entrypoint may
  only add Worthward-specific boundaries.
- When a tracked file appears unused, check dynamic loading, route aliases,
  template maps, strategy discovery, and reserved-asset catalogs before
  removal.

## Domain references and historical evidence

- [Beta research laboratory](BETA_LAB.md): removable experiments, read-only history diagnostics, local thesis briefs, and research sources.

- [LSTM probability tuning](LSTM_PROBABILITY_TUNING.md): offline tuning workflow.
- [Price Field startup defaults](PRICE_FIELD_DEFAULTS.md): all 15 startup profiles (11 frozen NVDA GA selections and four panel-selected econometric specifications), validation and holdout provenance, source ownership, and browser precedence.
- [Neural Price Field research](NEURAL_PRICE_FIELD_RESEARCH.md): eight shared neural strategies, direct horizon probability scores, Apple Silicon training, explicit research groups, and frozen validation.
- [Econometric Price Field research](ECONOMETRIC_PRICE_FIELD_RESEARCH.md): HAR Range, Score-Driven, Rough Volatility, and CRPS Learning models, the shared Bayesian Sharpe drift, the frozen panel selection protocol, the offline provenance CLI, dated research and CLI evidence, and limitations.
- [Classic strategy repair](CLASSIC_STRATEGY_REPAIR.md): causal indicators, mature neighbor labels, DCA validation, and rotation execution boundaries.
- [Historical testing evidence](TESTING_HISTORY.md): dated results, not current gate status.
- [Style token alignment validation](STYLE_TOKEN_ALIGNMENT_VALIDATION.md): dated UI evidence.

## Recent verification records

- [Price Field reuse validation](PRICE_FIELD_REUSE_VALIDATION.md): controller lifecycle,
  distribution adapters, and isolated verification boundaries.

- [Backtest market-factor validation](BACKTEST_MARKET_FACTORS_VALIDATION.md): disabled defaults, strategy input ownership, shared sections, and isolated verification.

- [Settings annotation validation](SETTINGS_ANNOTATIONS_VALIDATION.md): control ownership, responsive geometry, risk-copy sources, and isolated verification.

## Release metadata

`config.toml` owns the application version and About-page update date. Change
those values only as part of an explicit application release. Documentation
housekeeping and file-level `Code version` bumps do not implicitly create a
release.
