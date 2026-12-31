"""Static contract tests for the shared spatial layout system.

Code version: v0.26.6
"""

from pathlib import Path

from tests.support.app_test_utils import read_app_bundle
from tests.support.css_test_utils import read_css_bundle
from tests.support.runtime_test_utils import read_runtime_bundle
from tests.support.template_test_utils import read_template_bundle


PROJECT_ROOT = Path(__file__).resolve().parents[3]
ASSET_ROOT = PROJECT_ROOT / "app/web/static/assets"
TEMPLATE_ROOT = PROJECT_ROOT / "app/web/templates"


def _read(path: Path) -> str:
    if path.name == "app.js":
        return read_app_bundle()
    if path.name in {"investment.css", "settings.css"}:
        return read_css_bundle(path)
    if path.name == "settings.html":
        return read_template_bundle(path)
    if path.name == "chart-controller.js":
        mount_helper = path.with_name("chart-controller-mount.js")
        entry_source = path.read_text(encoding="utf-8")
        # Preserve the legacy semantic-source assertions across the explicit
        # mount context introduced by the physical file split.
        mount_source = mount_helper.read_text(encoding="utf-8").replace(
            "continuation.", ""
        )
        return mount_source + entry_source.replace("mount.", "")
    return path.read_text(encoding="utf-8")


def _css_code_version(path: Path) -> str:
    first_line = path.read_text(encoding="utf-8").splitlines()[0]
    assert first_line.startswith("/* Code version: v")
    assert first_line.endswith(" */")
    return first_line.removeprefix("/* Code version: ").removesuffix(" */")


def test_circular_icon_button_is_one_semantic_primitive_with_legacy_aliases() -> None:
    tokens = _read(ASSET_ROOT / "css/foundation/tokens.css")
    shell = _read(ASSET_ROOT / "css/layout/shell.css")
    responsive = _read(ASSET_ROOT / "css/utilities/responsive.css")

    expected_tokens = {
        "size": "32px",
        "icon-size": "18px",
        "radius": "var(--radius-pill)",
        "background": "var(--circular-icon-button-material)",
        "background-hover": "var(--frosted-glass-background-hover)",
        "border": "var(--frosted-glass-border)",
        "shadow": "var(--frosted-glass-shadow)",
        "shadow-hover": "var(--frosted-glass-shadow-hover)",
        "shadow-active": "var(--frosted-glass-shadow-active)",
        "color": "color-mix(in srgb, var(--theme-text) 70%, transparent)",
        "color-hover": "var(--accent-text)",
    }
    for suffix, value in expected_tokens.items():
        assert f"--circular-icon-button-{suffix}: {value};" in tokens
        assert (
            f"--settings-round-icon-button-{suffix}: "
            f"var(--circular-icon-button-{suffix});"
        ) in tokens
    assert (
        "--circular-icon-button-material: "
        "var(--frosted-glass-background);"
    ) in tokens

    primitive_rule = shell[
        shell.index(".circular-icon-button,") : shell.index(
            ".circular-icon-button:hover,"
        )
    ]
    for suffix in ("size", "radius", "background", "border", "shadow", "color"):
        assert f"var(--circular-icon-button-{suffix})" in primitive_rule
    assert ".circular-icon-button .icon," in shell
    assert "var(--circular-icon-button-icon-size)" in shell
    assert "--circular-icon-button-hit-size: 44px;" in tokens
    assert "--circular-icon-button-size: 44px;" not in responsive
    assert "--settings-round-icon-button-size: 44px;" not in responsive
    assert "--layout-global-action-rail-gap: max(" in responsive
    assert "calc(var(--circular-icon-button-hit-size) - var(--circular-icon-button-size))" in responsive
    assert "width: var(--circular-icon-button-hit-size);" in responsive
    assert "height: var(--circular-icon-button-hit-size);" in responsive
    assert "transform: translate(-50%, -50%);" in responsive
    assert ".page > #sidebar_toggle::before," in responsive
    assert "#global_quick_actions > .global-quick-action-button::before," in responsive
    assert ":is(.circular-icon-button, .settings-round-icon-button, .global-quick-action-button, .sidebar-toggle)::before" not in responsive
    assert "--global-quick-action-gap: var(--layout-global-action-rail-gap);" in shell
    assert "px_token(\"--circular-icon-button-size\", 32, 1)" in _read(
        PROJECT_ROOT / "app/web/presentation/style_token_rows.py"
    )
    import_runtime = _read(
        ASSET_ROOT / "js/investment/runtime/metrics-import.js"
    )
    assert "getPropertyValue('--circular-icon-button-size')" in import_runtime
    assert "getPropertyValue('--settings-round-icon-button-size')" not in import_runtime
    assert "const buttonSize = quickActionsRect?.height || Number.parseFloat(" in import_runtime
    assert "getComputedStyle(circularOwner).getPropertyValue" in import_runtime
    assert "runtime.globalQuickActions || document.querySelector('.page') || runtime.formContainer" in import_runtime
    assert ") || 32;" in import_runtime
    for independent_token in (
        "--workspace-modal-close-size: 24px;",
        "--workspace-modal-icon-size: 36px;",
        "--process-list-marker-size: 32px;",
    ):
        assert independent_token in tokens
    compact = responsive[
        responsive.index("@media (max-width: 600px)"):
        responsive.index("@media (max-width: 500px)")
    ]
    compact_toggle = compact[compact.index(".page > .sidebar-toggle {"):]
    assert "--workspace-title-rail-pad-block-start: var(--global-quick-actions-top);" in compact
    assert "--workspace-title-rail-height: calc(var(--workspace-title-rail-pad-block-start) + var(--workspace-title-rail-control-height));" in compact
    assert "top: var(--sidebar-overlay-inset-top);" not in compact_toggle
    assert "left: var(--sidebar-overlay-inset-left);" not in compact_toggle
    assert "top: var(--global-quick-actions-top);" in compact_toggle
    assert "left: var(--layout-global-anchor-left);" in compact_toggle
    settings = _read(ASSET_ROOT / "css/views/settings.css")
    assert ".workspace > .settings-shell-style-tokens:first-child > .settings-summary-card {" in settings
    assert "padding-block-start: var(--workspace-title-rail-pad-block-start);" in settings
    assert "padding-inline-start: var(--workspace-title-rail-collapsed-pad-inline-start);" in settings
    workspace = _read(ASSET_ROOT / "css/views/workspace.css")
    investment = _read(ASSET_ROOT / "css/views/investment.css")
    list_toggle_offset = (
        "calc(-1 * (var(--sidebar-width) - "
        "var(--circular-icon-button-size) - var(--layout-edge-gap)))"
    )
    assert f"--timing-list-toggle-x: {list_toggle_offset};" in workspace
    assert f"--live-trading-list-toggle-x: {list_toggle_offset};" in investment
    compact_workspace_start = workspace.index("@media (max-width: 600px) {")
    compact_workspace_toggle = workspace[
        compact_workspace_start:
        workspace.index("\n.portfolio-summary {", compact_workspace_start)
    ]
    assert "top: var(--global-quick-actions-top);" in compact_workspace_toggle
    assert "var(--layout-global-anchor-left)" in compact_workspace_toggle
    assert "top: var(--sidebar-overlay-inset-top);" not in compact_workspace_toggle
    coarse_toggle = responsive[responsive.index("@media (hover: none) and (pointer: coarse)"):]
    for property_name in ("width", "min-width", "height", "min-height"):
        assert f"{property_name}: var(--circular-icon-button-size);" in coarse_toggle
        assert f"{property_name}: 44px;" not in coarse_toggle
    assert "var(--settings-round-icon-button-" not in "\n".join(
        _read(path)
        for path in (ASSET_ROOT / "css").rglob("*.css")
    )

    for relative_path in (
        "base.html",
        "_macros.html",
        "investment.html",
        "backtest.html",
        "price_compare.html",
        "settings/_general.html",
    ):
        assert "circular-icon-button" in _read(TEMPLATE_ROOT / relative_path)


def test_shell_anchors_are_tokenized_and_redundantly_constrained() -> None:
    tokens = _read(ASSET_ROOT / "css/foundation/tokens.css")
    shell = _read(ASSET_ROOT / "css/layout/shell.css")
    trade = _read(ASSET_ROOT / "css/views/trade.css")
    workspace = _read(ASSET_ROOT / "css/views/workspace.css")
    responsive = _read(ASSET_ROOT / "css/utilities/responsive.css")

    for fragment in (
        "--page-edge-pad: 10px;",
        "--layout-edge-gap: var(--page-edge-pad);",
        "--layout-page-inset-top: max(var(--page-edge-pad), env(safe-area-inset-top, 0px));",
        "--layout-page-inset-right: max(var(--page-edge-pad), env(safe-area-inset-right, 0px));",
        "--layout-global-anchor-top: calc(var(--layout-page-inset-top) + var(--layout-edge-gap));",
        "--layout-global-anchor-right: calc(var(--layout-page-inset-right) + var(--layout-edge-gap));",
        "--layout-global-anchor-inset: calc(var(--layout-edge-gap) * 2);",
        "--layout-glass-border-width: 1px;",
        "--workspace-mode-result-heading-gap: 8px;",
        "--global-quick-actions-top: var(--layout-global-anchor-top);",
        "--global-quick-actions-right: var(--layout-global-anchor-right);",
        "--sidebar-overlay-toggle-inset: var(--layout-edge-gap);",
        "--layout-sidebar-dock-bottom-gap: var(--layout-edge-gap);",
        "--sidebar-dock-bottom-gap: var(--layout-sidebar-dock-bottom-gap);",
        "--layout-sidebar-dock-block-size: calc(",
        "--layout-sidebar-overlay-inline-size: min(",
        "--sidebar-shell-width: 312px;",
        "--sidebar-width: var(--sidebar-shell-width);",
        "--sidebar-shell-padding:",
        "--sidebar-shell-overlay-padding:",
        "--sidebar-shell-background:",
        "--sidebar-shell-border:",
        "--sidebar-shell-shadow:",
        "--sidebar-shell-blur: saturate(160%) blur(18px);",
        "--layout-sidebar-dock-block-size: calc(",
        "--settings-nav-item-block-size: 48px;",
        "--settings-nav-item-padding-block: 10px;",
        "--settings-nav-item-gap: 8px;",
    ):
        assert fragment in tokens

    for fragment in (
        "width: var(--sidebar-shell-width);",
        "padding: var(--sidebar-shell-padding);",
        "border: var(--sidebar-shell-border);",
        "border-radius: var(--sidebar-shell-radius);",
        "background: var(--sidebar-shell-background);",
        "box-shadow: var(--sidebar-shell-shadow);",
        "backdrop-filter: var(--sidebar-shell-blur);",
        "top: var(--global-quick-actions-top);",
        "--global-quick-action-gap: var(--layout-global-action-rail-gap);",
    ):
        assert fragment in shell
    for fragment in (
        "padding-block: var(--layout-sidebar-dock-padding-block);",
        "height: var(--layout-sidebar-dock-item-block-size);",
    ):
        assert fragment in trade

    for fragment in (
        "gap: var(--settings-nav-item-gap);",
        "height: var(--settings-nav-item-block-size);",
        "* (var(--settings-nav-item-block-size) + var(--settings-nav-item-gap))",
        "padding: var(--settings-nav-item-padding-block) 12px;",
        "min-height: var(--settings-nav-item-block-size);",
    ):
        assert fragment in workspace

    for fragment in (
        "--layout-global-action-rail-gap: max(",
        "--workspace-mode-result-heading-lift: calc(var(--workspace-title-rail-height) + var(--workspace-mode-result-heading-gap));",
        "--layout-global-action-inline-size: calc(",
        "--layout-sidebar-overlay-inline-size: min(",
        "--sidebar-toggle-x: calc(",
        "top: calc(var(--layout-page-inset-top) + var(--sidebar-toggle-top));",
        "top: var(--global-quick-actions-top);",
        "left: var(--layout-global-anchor-left);",
        "--settings-nav-item-block-size: 36px;",
        "border-radius: 0;",
        "appearance: none;",
        "left: calc(var(--sidebar-overlay-inset-left) + (var(--layout-sidebar-overlay-inline-size) / 2)) !important;",
        "padding: var(--sidebar-shell-overlay-padding);",
        "scroll-padding-bottom: var(--sidebar-shell-scroll-padding-bottom);",
    ):
        assert fragment in responsive

    assert "align-items: stretch; overflow: visible; position: relative;" in tokens
    responsive_page_start = responsive.index("@media (max-width: 900px) {")
    responsive_page_rule_start = responsive.index("\n\t.page {", responsive_page_start) + 1
    responsive_page_rule = responsive[
        responsive_page_rule_start:responsive.index("\n\t}", responsive_page_rule_start)
    ]
    assert "overflow: hidden;" in responsive_page_rule

    assert "--sidebar-toggle-top: 20px;" not in responsive
    assert "--sidebar-toggle-left: 20px;" not in responsive


def test_theme_switch_motion_is_bounded_to_the_composited_toggle_icon() -> None:
    tokens = _read(ASSET_ROOT / "css/foundation/tokens.css")
    ticker_controls = _read(ASSET_ROOT / "js/app/ticker-controls.js")

    assert "html.is-theme-transitioning .global-theme-toggle .icon {" in tokens
    assert "animation: global-theme-toggle-icon-swap 180ms" in tokens
    assert "will-change: transform, opacity;" in tokens
    assert "html.is-theme-transitioning *," not in tokens
    assert "html.is-theme-transitioning *::before" not in tokens
    assert 'classList.remove("is-theme-transitioning"), 180' in ticker_controls


def test_sidebar_dock_stays_icon_only_at_every_breakpoint() -> None:
    """Keep responsive layouts on the shared icon-only Dock geometry."""
    trade = _read(ASSET_ROOT / "css/views/trade.css")
    responsive = _read(ASSET_ROOT / "css/utilities/responsive.css")

    label_start = trade.index(".sidebar-dock-label {")
    label_rule = trade[label_start : trade.index("\n}", label_start)]
    indicator_start = trade.index(".sidebar-dock::before {")
    indicator_rule = trade[indicator_start : trade.index("\n}", indicator_start)]
    item_start = trade.index(".sidebar-dock-item {")
    item_rule = trade[item_start : trade.index("\n}", item_start)]

    assert "display: none;" in label_rule
    assert "width: 44px;" in indicator_rule
    assert "* 50px" in indicator_rule
    assert "width: 44px;" in item_rule
    assert "min-width: 44px;" in item_rule
    assert "height: var(--layout-sidebar-dock-item-block-size);" in item_rule
    for obsolete_fragment in (
        ".sidebar-dock-label {",
        "width: 72px;",
        "min-width: 72px;",
        "height: 52px;",
        "min-height: 52px;",
        "* 74px",
        "--layout-sidebar-dock-item-block-size: 52px;",
    ):
        assert obsolete_fragment not in responsive


def test_modal_and_notice_use_aligned_title_and_body_rows() -> None:
    workspace = _read(ASSET_ROOT / "css/views/workspace.css")
    settings = _read(ASSET_ROOT / "css/views/settings.css")

    modal_start = workspace.index(".workspace-modal-dialog {")
    modal_rule = workspace[modal_start : workspace.index("\n}", modal_start)]
    banner_start = workspace.index(".notice-floating-banner {")
    banner_rule = workspace[banner_start : workspace.index("\n}", banner_start)]

    for rule in (modal_rule, banner_rule):
        columns_start = rule.index("grid-template-columns:")
        columns = rule[columns_start : rule.index(";", columns_start)]
        rows_start = rule.index("grid-template-rows:")
        rows = rule[rows_start : rule.index(";", rows_start)]
        assert "var(--workspace-modal-close-size)" not in columns
        assert "var(--workspace-modal-icon-size)" in columns
        assert "minmax(0, 1fr)" in columns
        assert "var(--workspace-modal-title-row-min-height)" in rows
        assert "row-gap: var(--workspace-modal-row-gap);" in rule

    for fragment in (
        ".workspace-modal-icon {\n    grid-column: 1;\n    grid-row: 2;",
        ".workspace-modal-title {\n    grid-column: 2;\n    grid-row: 1;",
        ".workspace-modal-copy {\n    grid-column: 2;\n    grid-row: 2;",
        ".workspace-modal-list {\n    grid-column: 2;\n    grid-row: 2;",
        ".notice-floating-banner-icon {\n    grid-column: 1;\n    grid-row: 2;",
        ".notice-floating-banner-content {\n    grid-column: 2;\n    grid-row: 2;",
        ".notice-floating-banner-content:has(> .notice-floating-banner-heading) {\n    display: contents;",
        ".notice-floating-banner-heading {\n    grid-column: 2;\n    grid-row: 1;",
        ".notice-floating-banner-list {\n    grid-column: 2;\n    grid-row: 2;",
        ".notice-floating-banner-copy {\n    grid-column: 2;\n    grid-row: 2;",
    ):
        assert fragment in workspace

    tokens = _read(ASSET_ROOT / "css/foundation/tokens.css")
    assert (
        "--workspace-modal-title-row-min-height: "
        "var(--workspace-modal-close-size);"
    ) in tokens
    assert "--workspace-modal-list-padding-inline-start: 1.35rem;" in tokens
    assert "--workspace-modal-list-marker-gap: 0.18rem;" in tokens
    assert (
        "padding-inline-start: var(--workspace-modal-list-padding-inline-start);"
        in workspace
    )
    assert "padding-inline-start: var(--workspace-modal-list-marker-gap);" in workspace

    assert (
        'data-style-token-density="compact"] .workspace-modal-dialog'
        not in settings
    )
    assert (
        'data-style-token-density="tight"] .workspace-modal-dialog'
        not in settings
    )


def test_compare_share_and_date_rows_use_the_same_summary_grid() -> None:
    stylesheet = _read(ASSET_ROOT / "css/views/investment.css")
    share_script = _read(ASSET_ROOT / "js/workspace-share.js")

    for fragment in (
        "padding-block-start: calc(var(--circular-icon-button-size) + var(--layout-global-action-gap));",
        "right: var(--layout-edge-gap);",
        "#compare_summary_panel > .compare-summary-date-range {",
        "margin-inline-start: var(--workspace-article-pad-inline);",
    ):
        assert fragment in stylesheet

    summary_branch = share_script[
        share_script.index('dataset.sharePlacement === "summary-panel"') :
    ]
    summary_branch = summary_branch[
        : summary_branch.index('dataset.sharePlacement === "summary-heading"')
    ]
    assert 'drawer.style.removeProperty("top");' in summary_branch
    assert "drawer.style.top =" not in summary_branch


def test_portfolio_uses_a_single_line_short_title() -> None:
    portfolio = _read(TEMPLATE_ROOT / "portfolio.html")
    navigation = _read(TEMPLATE_ROOT / "_workspace_mode_nav.html")

    assert '<p class="report-heading">Portfolio</p>' in portfolio
    assert '<section class="workspace-mode-shell portfolio-workspace">' in portfolio
    workspace = _read(ASSET_ROOT / "css/views/workspace.css")
    assert (
        ".portfolio-workspace .workspace-mode-results-stack > .chart-surface {"
        in workspace
    )
    assert "padding-inline: var(--workspace-article-pad-inline);" in workspace
    assert "labels.dock_portfolio" in navigation


def test_portfolio_result_owns_date_and_share_action() -> None:
    portfolio = _read(TEMPLATE_ROOT / "portfolio.html")
    workspace = _read(ASSET_ROOT / "css/views/workspace.css")

    heading_block = portfolio[
        portfolio.index(
            '<div class="report-heading-row workspace-result-heading-stack"'
        ) :
    ]
    heading_block = heading_block[: heading_block.index("</div>")]
    assert "{{ display_range }}" not in heading_block
    assert '<div class="portfolio-summary-main">' in portfolio
    assert (
        '<p class="portfolio-summary-range workspace-result-date-range" data-workspace-mask="result-date-range">{{ display_range }}</p>'
        in portfolio
    )
    assert "placement='summary-panel'" in portfolio

    result_stack_start = workspace.index(
        ".portfolio-workspace .workspace-mode-main > .workspace-header {"
    )
    result_stack_rule = workspace[
        result_stack_start : workspace.index("\n}", result_stack_start)
    ]
    for fragment in (
        "width: 100%;",
        "max-width: none;",
        "align-self: stretch;",
    ):
        assert fragment in result_stack_rule
    assert "var(--layout-content-width)" not in result_stack_rule

    for fragment in (
        ".portfolio-summary-content-card {\n    overflow: visible;\n}",
        '#portfolio_summary_region > .investment-share-actions[data-share-placement="summary-panel"] {',
        "right: var(--layout-edge-gap);",
    ):
        assert fragment in workspace


def test_portfolio_chart_precedes_summary_content() -> None:
    portfolio = _read(TEMPLATE_ROOT / "portfolio.html")

    chart_position = portfolio.index("{{ render_chart_surface(")
    summary_position = portfolio.index(
        '<article class="report-card workspace-content-card '
        'portfolio-summary-content-card"'
    )
    assert chart_position < summary_position


def test_broker_feedback_uses_the_copy_column_and_own_layout_row() -> None:
    settings_css = _read(ASSET_ROOT / "css/views/settings.css")
    app_css = _read(ASSET_ROOT / "css/app.css")

    for fragment in (
        "grid-column: 1 / -1;\n    grid-row: 3;",
        "display: grid;\n    grid-template-columns: 36px minmax(0, 1fr);",
        "column-gap: var(--settings-action-package-column-gap);\n    width: 100%;",
        "max-width: 100%;\n    min-width: 0;",
        "margin: 0;\n    justify-self: stretch;",
        ".settings-broker-test-feedback-icon {",
        "grid-column: 1;\n    align-self: start;\n    justify-self: center;",
        "grid-column: 2;\n    min-width: 0;",
        ".settings-action-package:has(.settings-service-name):has([data-broker-test-feedback]:not([hidden]))",
        "grid-template-rows: auto auto auto auto;",
        ".settings-action-package:has(.settings-service-name):has([data-broker-test-feedback]:not([hidden])) .settings-action-package-form",
        "grid-row: 4;",
        "overflow-wrap: anywhere;\n    word-break: break-word;",
    ):
        assert fragment in settings_css

    version = _css_code_version(ASSET_ROOT / "css/views/settings.css").removeprefix("v")
    assert f'@import url("./views/settings.css?v={version}");' in app_css
    assert (
        f'@import url("./foundation/tokens.css?v={_css_code_version(ASSET_ROOT / "css/foundation/tokens.css").removeprefix("v")}");'
        in app_css
    )
    assert (
        f'@import url("./components/forms.css?v={_css_code_version(ASSET_ROOT / "css/components/forms.css").removeprefix("v")}");'
        in app_css
    )
    investment_version = _css_code_version(
        ASSET_ROOT / "css/views/investment.css"
    ).removeprefix("v")
    assert f'@import url("./views/investment.css?v={investment_version}");' in app_css


def test_app_stylesheet_consumers_share_the_current_cache_buster() -> None:
    app_css = ASSET_ROOT / "css/app.css"
    cache_buster = f"-app-css-{_css_code_version(app_css)}"

    for template_name in ("base.html", "live_trading_unlock.html"):
        assert cache_buster in _read(TEMPLATE_ROOT / template_name)


def test_bayesian_compute_backend_value_is_centered_in_its_own_column() -> None:
    trade_css = _read(ASSET_ROOT / "css/views/trade.css")
    app_css = _read(ASSET_ROOT / "css/app.css")

    assert (
        '.trade-strategy-param[data-strategy-param-key="compute_backend"] .trade-strategy-param-select-shell {'
        in trade_css
    )
    assert "justify-self: center;" in trade_css
    assert "width: min(100%, 160px);" in trade_css
    assert (
        '.trade-strategy-param[data-strategy-param-key="compute_backend"] .trade-strategy-trigger {'
        in trade_css
    )
    assert "justify-content: center;" in trade_css
    assert "--compute-backend-trigger-label-offset" in trade_css
    assert (
        "transform: translateX(var(--compute-backend-trigger-label-offset));"
        in trade_css
    )
    trade_version = _css_code_version(ASSET_ROOT / "css/views/trade.css").removeprefix(
        "v"
    )
    assert f'@import url("./views/trade.css?v={trade_version}");' in app_css


def test_backtest_history_labels_use_intrinsic_centering() -> None:
    trade_css = _read(ASSET_ROOT / "css/views/trade.css")

    option_start = trade_css.index(".trade-detail-shell .segmented-control-option {")
    option_rule = trade_css[option_start : trade_css.index("\n}", option_start)]
    label_start = trade_css.index(
        ".trade-detail-shell .segmented-control-option span {",
        option_start,
    )
    label_rule = trade_css[label_start : trade_css.index("\n}", label_start)]

    assert "align-items: center;" in option_rule
    assert "height: auto;" in label_rule
    assert "min-height: calc(var(--trade-detail-track-height) - 8px);" in label_rule
    assert "height: 100%;" not in label_rule


def test_backtest_annotated_surfaces_use_compact_spacing_contract() -> None:
    trade_css = _read(ASSET_ROOT / "css/views/trade.css")

    result_card_start = trade_css.index(".backtest-trade-performance-card {")
    result_card_rule = trade_css[
        result_card_start : trade_css.index("\n}", result_card_start)
    ]
    for fragment in (
        "--workspace-article-pad-block-start: 2px;",
        "--workspace-article-pad-block-end: 2px;",
        "--backtest-result-surface-pad-inline: 12px;",
    ):
        assert fragment in result_card_rule

    view_surface_start = trade_css.index(
        '.backtest-trade-performance-card:has(> .investment-share-actions[data-share-placement="summary-panel"])',
    )
    view_surface_rule = trade_css[
        view_surface_start : trade_css.index("\n}", view_surface_start)
    ]
    assert "padding-block-start: 0;" in view_surface_rule

    detail_panel_start = trade_css.index(
        ".backtest-history-view-body > .backtest-probability-detail-panel {",
    )
    detail_panel_rule = trade_css[
        detail_panel_start : trade_css.index("\n}", detail_panel_start)
    ]
    assert "margin: 2px 0 0;" in detail_panel_rule
    assert "padding: 2px;" in detail_panel_rule

    assert (
        ".trade-chart-stack.has-probability-field {\n    padding-bottom: 6px;"
        in trade_css
    )
    assert (
        ".backtest-history-view-body > .backtest-probability-detail-panel {\n"
        "        --backtest-probability-detail-min-height: max(300px, calc(60cqi + 76px));\n"
        "        flex-basis: auto;\n"
        "        margin-inline: 0;\n"
        "        padding-inline: 2px;" in trade_css
    )

    assert "--backtest-result-surface-pad-inline: 12px;" in result_card_rule
    overview_surface_start = trade_css.index(
        "#backtest_overview_panel > .backtest-surface {"
    )
    overview_surface_rule = trade_css[
        overview_surface_start : trade_css.index("\n}", overview_surface_start)
    ]
    assert "box-sizing: border-box;" in overview_surface_rule


def test_shared_select_overlay_sits_above_modal_drawers() -> None:
    forms_css = _read(ASSET_ROOT / "css/components/forms.css")
    overlay_start = forms_css.index("[data-shared-select-overlay] {")
    overlay_rule = forms_css[overlay_start : forms_css.index("\n}", overlay_start)]

    assert "z-index: var(--layer-modal-dialog);" in overlay_rule


def test_backtest_transaction_columns_fill_each_responsive_table_width() -> None:
    trade_css = _read(ASSET_ROOT / "css/views/trade.css")
    backtest_template = _read(TEMPLATE_ROOT / "backtest.html")
    single_widths = {
        "no": 5,
        "date-time": 12,
        "side": 6,
        "price": 8,
        "quantity": 8,
        "realized-pnl": 12,
        "unrealized-pnl": 12,
        "cash": 10,
        "market-value": 15,
        "equity": 12,
    }
    multi_widths = {
        "no": 5,
        "date-time": 12,
        "ticker": 8,
        "side": 5,
        "price": 8,
        "quantity": 8,
        "realized-pnl": 10,
        "unrealized-pnl": 10,
        "cash": 10,
        "market-value": 12,
        "equity": 12,
    }

    assert sum(single_widths.values()) == 100
    assert sum(multi_widths.values()) == 100
    assert all(value % 2 == 0 or value % 5 == 0 for value in single_widths.values())
    assert all(value % 2 == 0 or value % 5 == 0 for value in multi_widths.values())
    for name, value in single_widths.items():
        if name == "ticker":
            continue
        assert f"--backtest-col-{name}-width: {value}%;" in trade_css

    multi_start = trade_css.index(
        ".backtest-history-table-shell--multi-asset .backtest-history-table {"
    )
    multi_rule = trade_css[multi_start : trade_css.index("\n}", multi_start)]
    for name in ("side", "realized-pnl", "unrealized-pnl", "market-value"):
        assert f"--backtest-col-{name}-width: {multi_widths[name]}%;" in multi_rule
    assert "--backtest-col-ticker-width: 8%;" in trade_css
    assert "--scrollable-data-table-min-width: 100%;" in trade_css
    assert "@container (max-width: 600px)" in trade_css
    assert "--scrollable-data-table-min-width: 720px;" in trade_css
    legacy_width_override_start = trade_css.index(
        ".backtest-history-table .trade-transactions-index,"
    )
    legacy_width_override = trade_css[
        legacy_width_override_start : trade_css.index(
            "\n}", legacy_width_override_start
        )
    ]
    assert ".backtest-history-table .trade-transactions-date," in legacy_width_override
    assert ".backtest-history-table .trade-transactions-side," in legacy_width_override
    assert (
        ".backtest-history-table .trade-transactions-number {" in legacy_width_override
    )
    assert "width: auto;" in legacy_width_override
    assert "backtest-history-table-shell--multi-asset" in backtest_template


def test_backtest_shared_controls_use_the_sampled_geometry_contract() -> None:
    forms_css = _read(ASSET_ROOT / "css/components/forms.css")
    trade_css = _read(ASSET_ROOT / "css/views/trade.css")

    controls_start = forms_css.index(".trade-controls,\n")
    controls_block = forms_css[
        controls_start : forms_css.index('input[type="number"]', controls_start)
    ]
    assert "--strategy-param-field-height: 35px;" in controls_block

    parameter_start = forms_css.index(".trade-strategy-param + .trade-strategy-param {")
    parameter_rule = forms_css[
        parameter_start : forms_css.index("\n}", parameter_start)
    ]
    assert "padding-top: 0;" in parameter_rule
    assert (
        "min-height: calc(var(--strategy-tune-panel-row-height) + 1px);"
        in parameter_rule
    )
    assert "box-sizing: border-box;" in parameter_rule

    date_start = forms_css.index(".date-picker-trigger-value {")
    date_rule = forms_css[date_start : forms_css.index("\n}", date_start)]
    assert "min-height: 30px;" in date_rule

    history_start = trade_css.index(".lstm-training-history-select {")
    history_rule = trade_css[history_start : trade_css.index("\n}", history_start)]
    assert "border-radius: var(--radius-pill);" in history_rule


def test_backtest_boolean_switches_share_the_plain_switch_row_contract() -> None:
    forms_css = _read(ASSET_ROOT / "css/components/forms.css")
    backtest_template = _read(TEMPLATE_ROOT / "_backtest_form.html")
    dca_template = _read(TEMPLATE_ROOT / "_dca_form.html")
    strategy_template = _read(TEMPLATE_ROOT / "_trade_strategy_param_grid.html")

    plain_rule_start = forms_css.index(".switch-row.switch-row--plain,")
    plain_rule = forms_css[plain_rule_start : forms_css.index("\n}", plain_rule_start)]
    for fragment in (
        "padding: 0;",
        "background: transparent;",
        "border: none;",
        "box-shadow: none;",
    ):
        assert fragment in plain_rule

    assert backtest_template.count('row_class="switch-row switch-row--plain"') == 4
    assert dca_template.count('row_class="switch-row switch-row--plain"') == 2
    assert (
        'row_class="switch-row switch-row--plain trade-strategy-boolean-row"'
        in strategy_template
    )
    assert (
        ".trade-strategy-boolean-row .switch-label > span:not(.field-tooltip)"
        not in forms_css
    )

    label_start = forms_css.index(".trade-strategy-param > label {")
    label_rule = forms_css[label_start : forms_css.index("\n}", label_start)]
    assert "font-weight: var(--font-weight-regular);" in label_rule
    assert (
        '.trade-strategy-param[data-strategy-param-key="use_broker_holding"] > label {'
        not in forms_css
    )


def test_backtest_chart_heading_uses_compact_regular_typography() -> None:
    trade_css = _read(ASSET_ROOT / "css/views/trade.css")

    assert ".backtest-surface {" in trade_css
    assert "--backtest-chart-heading-font-size: 20px;" in trade_css
    assert ".backtest-surface > .chart-heading-row > .chart-heading {" in trade_css
    assert "font-size: var(--backtest-chart-heading-font-size);" in trade_css
    assert "font-weight: var(--font-weight-regular);" in trade_css


def test_backtest_section_resizer_uses_compact_handle_contract() -> None:
    trade_css = _read(ASSET_ROOT / "css/views/trade.css")

    assert "--backtest-section-resizer-size: 10px;" in trade_css
    assert (
        "--investment-section-resizer-size: var(--backtest-section-resizer-size);"
        in trade_css
    )
    resizer_start = trade_css.index(".backtest-section-resizer {")
    resizer_block = trade_css[resizer_start : trade_css.index("\n}", resizer_start)]
    assert "font-size: 12px;" in resizer_block


def test_investment_section_resizer_uses_compact_handle_contract() -> None:
    investment_css = _read(ASSET_ROOT / "css/views/investment.css")

    assert "--investment-section-resizer-size: 10px;" in investment_css
    resizer_start = investment_css.index(".investment-section-resizer {")
    resizer_block = investment_css[
        resizer_start : investment_css.index("\n}", resizer_start)
    ]
    assert "font-size: 12px;" in resizer_block


def test_backtest_probability_scroll_delegates_paint_to_the_native_browser() -> None:
    trade_css = _read(ASSET_ROOT / "css/views/trade.css")
    backtest_script = _read(ASSET_ROOT / "js/backtest.js") + _read(
        ASSET_ROOT / "js/backtest/chart-controller.js"
    )
    backtest_template = _read(TEMPLATE_ROOT / "backtest.html")
    pending_app = _read(ASSET_ROOT / "js/app.js")
    stack_contract = trade_css[
        trade_css.index(".trade-chart-stack {") : trade_css.index(
            ".backtest-probability-scroll-spacer {"
        )
    ]
    scroll_contract = trade_css[
        trade_css.index(".backtest-probability-scrollport {") : trade_css.index(
            ".backtest-probability-scrollport-spacer {",
            trade_css.index(".backtest-probability-scrollport {"),
        )
    ]

    for fragment in (
        "position: absolute;",
        "inset-block: -2px;",
        "overflow-x: auto;",
        "overflow-y: hidden;",
        "overscroll-behavior-inline: contain;",
        "scrollbar-gutter: auto;",
        "scrollbar-width: auto;",
        "scrollbar-color: auto;",
        "-ms-overflow-style: auto;",
        ".backtest-probability-scrollport::-webkit-scrollbar {",
        "all: revert;",
        "width: auto;",
        "height: auto;",
        ".backtest-probability-scrollport::-webkit-scrollbar-track,",
        ".backtest-probability-scrollport::-webkit-scrollbar-thumb,",
        ".backtest-results-stack.has-probability-scrollport .backtest-section-resizer {",
        "clip-path: inset(4px 0);",
    ):
        assert fragment in trade_css
    assert (
        ".backtest-probability-detail-plot {\n"
        "    --backtest-probability-detail-plot-inline-start: 28px;\n"
        "    width: 100%;\n"
        "    max-width: 100%;\n"
        "    display: grid;\n"
        "    flex: 1 1 auto;\n"
        "    align-self: stretch;\n"
        "    grid-template-columns: calc(\n"
        "        var(--backtest-chart-y-axis-width)\n"
        "        - var(--backtest-probability-detail-plot-inline-start)\n"
        "    ) minmax(0, 1fr);\n"
        "    min-height: 0;\n"
        "    min-width: 0;\n"
        "    box-sizing: border-box;\n"
        "    overflow: hidden;\n"
    ) in trade_css
    for fragment in (
        "--backtest-chart-y-axis-width: 72px;",
        "--backtest-chart-axis-font-family: var(--font-family-base);",
        "--backtest-chart-axis-font-size: 12px;",
        "--backtest-chart-axis-font-weight: 400;",
        "--backtest-chart-axis-line-height: 10px;",
        "font-family: var(--backtest-chart-axis-font-family);",
        "font-size: var(--backtest-chart-axis-font-size);",
        "font-weight: var(--backtest-chart-axis-font-weight);",
        "line-height: var(--backtest-chart-axis-line-height);",
    ):
        assert fragment in trade_css
    assert (
        ".backtest-probability-detail-main {\n"
        "    display: flex;\n"
        "    flex-direction: column;\n"
        "    min-width: 0;\n"
        "    min-height: 0;\n"
        "    overflow: hidden;\n"
    ) in trade_css
    assert (
        ".backtest-probability-detail-grid-viewport {\n"
        "    position: relative;\n"
        "    flex: 1 1 auto;\n"
        "    min-width: 0;\n"
        "    min-height: 0;\n"
        "    contain: layout paint;\n"
        "    overflow: hidden;\n"
    ) in trade_css
    detail_start = trade_css.index(".backtest-probability-detail-grid {")
    detail_rule = trade_css[detail_start : trade_css.index("\n}", detail_start)]
    for declaration in (
        "position: absolute;",
        "z-index: 1;",
        "top: 50%;",
        "left: 0;",
        "display: grid;",
        "box-sizing: border-box;",
        "align-content: stretch;",
        "justify-content: stretch;",
        "min-width: 0;",
        "min-height: 0;",
        "contain: strict;",
        "overflow: hidden;",
    ):
        assert declaration in detail_rule

    assert "var(--accent-scrollbar)" not in scroll_contract
    assert ".trade-chart-stack.has-probability-scroll {" not in trade_css
    assert "overflow: hidden;" in stack_contract

    for markup in (backtest_template, pending_app):
        assert (
            'class="backtest-section-resizer-slot" data-backtest-section-resizer-slot'
            in markup
        )
        assert "data-backtest-probability-scrollport" in markup
        assert "data-backtest-probability-scrollport-spacer" in markup

    for fragment in (
        '"[data-backtest-probability-scrollport]"',
        '"[data-backtest-probability-scrollport-spacer]"',
        "const setProbabilityScrollPortActive = (active) => {",
        "probabilityScrollPortIsActive = isActive;",
        "probabilityScrollResizer.contains(target)",
        'probabilityScrollResizer?.addEventListener("mouseleave",',
        "const setProbabilityScrollPosition = (scrollLeft) => {",
        "const stackScrollWidth = Math.ceil(",
        "const stackScrollWidth = Math.ceil(stackWidth + nextDistance);",
        "const nativeScrollLeft = Math.ceil(next);",
        "const setProbabilityScrollVisualOffset = (offsetValue) => {",
        "const probabilityScrollVisualNodes = [",
        'priceCanvas.closest(".trade-chart-panel"),',
        'equityCanvas.closest(".trade-chart-panel"),',
        "probabilityScrollVisualPosition = next;",
        "setProbabilityScrollVisualOffset(actualNativeScrollLeft - probabilityScrollVisualPosition);",
        'probabilityScrollPort.addEventListener("scroll", () => {',
        "const visualNext = probabilityScrollTarget > 0",
        "Math.min(nativeNext, probabilityScrollTarget)",
        "setProbabilityScrollPosition(visualNext);",
        "if (probabilityScrollTarget <= 0.01) {",
        "completeProbabilityScroll();",
        'resultsStack?.classList.toggle("has-probability-scrollport", isActive);',
    ):
        assert fragment in backtest_script

    for fragment in (
        "maxWidth: Math.max(0, tradeChartStack.clientWidth - 1),",
        "grid.dataset.requestedColumnCount = String(geometry.requestedColumnCount);",
        "requestedColumnCount",
        "probabilityScrollTarget = Math.ceil(",
        "distance + (distance > 0 ? 1 : 0)",
    ):
        assert fragment not in backtest_script


def test_bayesian_backtest_routes_dynamic_grid_minimum_through_shared_resizer() -> None:
    tokens = _read(ASSET_ROOT / "css/foundation/tokens.css")
    trade_css = _read(ASSET_ROOT / "css/views/trade.css")
    backtest_script = _read(ASSET_ROOT / "js/backtest.js") + _read(
        ASSET_ROOT / "js/backtest/chart-controller.js"
    )
    backtest_layout = _read(ASSET_ROOT / "js/backtest/layout.js")
    probability_grid = _read(ASSET_ROOT / "js/backtest/probability-grid.js")
    app_script = _read(ASSET_ROOT / "js/app.js")
    backtest_template = _read(TEMPLATE_ROOT / "backtest.html")

    for fragment in (
        '.classList.toggle("has-probability-field", Boolean(strategyPresentation))',
        '.classList.remove("has-probability-field")',
        'probabilityScrollSpacer.className = "backtest-probability-scroll-spacer";',
        '"[data-backtest-probability-scrollport]"',
        "const setProbabilityScrollPortActive = (active) => {",
        "const setProbabilityScrollPosition = (scrollLeft) => {",
        'probabilityScrollPort.addEventListener("scroll", () => {',
        "probabilityScrollTarget = Math.max(0, Number(targetValue) || 0);",
        'tradeChartStack.dataset.probabilityPanMotion = "shared-pointer-follow";',
        "const getStaticStackContentLeft = (element) => {",
        "const getPriceCanvasContentLeft = () => getStaticStackContentLeft(priceCanvas);",
        "const isProbabilityPriceHover = chart.canvas === priceCanvas && strategyPresentation;",
        "const canvasContentLeft = getPriceCanvasContentLeft();",
        "const resolveProbabilityPointerIntersection = (stackRelativeX, stackRect) => {",
        "const pointerContentX = Number(stackRelativeX) + probabilityScrollVisualPosition;",
        "const commitProbabilityPointerFrame = ({synchronizeScroll = true} = {}) => {",
        "Math.max(0, pointerX + fieldWidth - stackRect.width + probabilityManualPanOffset)",
        "Math.max(0, initial.lastContentX - pointerX)",
        "probabilityScrollCleanup?.();",
        "setProbabilityScrollPosition(probabilityScrollTarget);",
        "x: contentLeft + point.x,",
        "const canvasOffsetX = getPriceCanvasContentLeft();",
        'tradeChartStack.dataset.probabilityPanTarget = "0";',
        "columnCount: strategyPresentation.columns,",
        "rowsAbove: strategyPresentation.rows_above,",
        "rowsBelow: strategyPresentation.rows_below,",
        "opacityExponent: strategyPresentation.cell_opacity_exponent,",
        "opacityTailRatio: strategyPresentation.cell_opacity_tail_ratio,",
        "cellDisplayThresholdPct: strategyPresentation.cell_display_threshold_pct,",
        "probabilityDetailPanel.dataset.cellDisplayThresholdPct = String(",
        "is-threshold-hidden",
        "thresholdVisible",
        'tradeChartStack.classList.remove("has-probability-field");',
    ):
        assert fragment in backtest_script

    for fragment in (
        "if (parts.triggerLabel.textContent !== nextLabel) parts.triggerLabel.textContent = nextLabel;",
        "if (parts.triggerLabel.dataset.fallbackLabel !== nextLabel)",
        'const nextEmptyState = nextLabel ? "0" : "1";',
        "if (parts.trigger.dataset.empty !== nextEmptyState)",
    ):
        assert fragment in app_script

    for fragment in (
        "--backtest-probability-narrow-results-min-height: 600px;",
        "--backtest-probability-narrow-overview-min-height: 320px;",
        "--backtest-probability-narrow-chart-stage-min-height: 254px;",
        ".backtest-results-stack.investment-workspace-header.has-probability-field {",
        "--investment-overview-content-min-height: var(--backtest-probability-narrow-overview-min-height);",
        "min-height: var(--backtest-probability-narrow-results-min-height);",
        ".backtest-results-stack.has-probability-field .trade-chart-stack {",
        "min-height: var(--backtest-probability-narrow-chart-stage-min-height);",
        ".trade-chart-stack.has-probability-field {\n    padding-bottom: 6px;",
        "@media (min-width: 1008px) {",
        ".workspace-mode-layout:has(.backtest-results-stack.has-probability-field) {",
        "clamp(264px, calc(100% - 398px), var(--sidebar-width))",
        "minmax(386px, 1fr);",
        ".backtest-section-resizer-slot {",
        "height: var(--investment-section-resizer-size);",
        ".backtest-probability-scrollport {",
        "inset-block: -2px;",
        "overflow-x: auto;",
        "scrollbar-width: auto;",
        "scrollbar-color: auto;",
        ".backtest-probability-scrollport::-webkit-scrollbar {",
        "all: revert;",
        "width: auto;",
        "height: auto;",
        ".backtest-probability-scroll-spacer {",
        ".backtest-probability-tooltip.chart-tooltip {",
        "background: transparent;",
        "background-image: none;",
        "border: 0;",
        "border-radius: 0;",
        "box-shadow: none;",
        "backdrop-filter: none;",
        "-webkit-backdrop-filter: none;",
        ".backtest-probability-tooltip.chart-tooltip[hidden] {",
        "display: none;",
        '.backtest-probability-tooltip[data-pinned="true"] {',
        ".backtest-probability-cell {",
        ".backtest-probability-cell.is-threshold-hidden {",
        "border-radius: 0;",
        "transition: none;",
    ):
        assert fragment in trade_css

    for fragment in (
        "const DEFAULT_ROWS_ABOVE = 12;",
        "const DEFAULT_ROWS_BELOW = 12;",
        "const DEFAULT_COLUMN_COUNT = 20;",
        "const DEFAULT_GAP_PX = 2;",
        "const DEFAULT_PADDING_PX = 8;",
        "const DEFAULT_MIN_CELL_PX = 4;",
        'const CELL_OPACITY_MAPPING = "instant-contrast-power-v1";',
        "const DEFAULT_CELL_OPACITY_EXPONENT = 1.6;",
        "const DEFAULT_CELL_OPACITY_TAIL_RATIO = 0.02;",
        "const DEFAULT_CELL_DISPLAY_THRESHOLD_PCT = 5;",
        "const symmetricRows = normalizeSymmetricRows(value.rows_above, value.rows_below);",
        "rows_above: symmetricRows.rowsAbove,",
        "rows_below: symmetricRows.rowsBelow,",
        "columns: DEFAULT_COLUMN_COUNT,",
        "minCell: Object.freeze([DEFAULT_MIN_CELL_PX, 32]),",
        "cell_opacity_exponent: boundedNumber(",
        "cell_opacity_tail_ratio: boundedNumber(",
        "cell_display_threshold_pct: boundedNumber(",
        "delete presentation.cell_radius_px;",
        "delete presentation.tooltip_radius_px;",
        "delete presentation.tooltip_transparency_pct;",
        'time_quantization: "integer-trading-days",',
        "const requestedGap = boundedNumber(gapPx, DEFAULT_GAP_PX, GEOMETRY_LIMITS.gap);",
        "Math.ceil(((minimumCell + requestedGap) / normalizedStepPixels) - 1e-12),",
        "const gap = requestedGap;",
        "const slotWidth = daysPerColumn * normalizedStepPixels;",
        "const cellSize = slotWidth - gap;",
        "const availableRowsWithinHalfPlot = rowsThatFit((bottom - top) / 2);",
        "const availableRowsPerSide = Math.min(",
        "MAX_ROWS_PER_SIDE",
        "const computeGridMinimumPlotHeight = ({",
        "const geometry = computeGridGeometry({",
        "const halfHeight = computeMaximumGridHalfHeight({",
        "maxCellPx: geometry.cellSize,",
        "chartAreaMinimumHeight: 2 * halfHeight,",
        "const requestedCellSize = finiteOrNull(maxCellPx);",
        "requestedGap,",
        "const horizon = (visualColumn + 1) * normalizedHorizonStep;",
        "horizonStep: normalizedHorizonStep,",
        "const opacityProfile = computeInstantOpacityProfile(",
        "const minimumProbabilityRatio = minimumProbability / maximumProbability;",
        "const baselineRatio = displayFloor !== null",
        "displayFloor: displayThresholdPct / 100",
        "const probabilityRatio = probability / maximumProbability;",
        'direction: "right",',
    ):
        assert fragment in probability_grid

    for fragment in (
        "maxWidth = null",
        "maximumVisibleColumns",
        "requestedColumnCount",
        "const MAX_ROWS_ABOVE",
        "const MAX_ROWS_BELOW",
        "normalizeRows(rowsAbove, rowsBelow)",
        "boundedInteger(value.columns, DEFAULT_COLUMN_COUNT, GEOMETRY_LIMITS.columns)",
        "MAX_VERTICAL_PLOT_FRACTION",
        "MAX_VERTICAL_PLOT_FRACTION",
    ):
        assert fragment not in probability_grid

    assert "probabilityHoverLogicalX" not in backtest_script
    assert "logicalRelativeX" not in backtest_script

    assert "--backtest-probability-tooltip-transparency" not in tokens
    assert "--backtest-probability-tooltip-radius" not in tokens
    assert "--backtest-probability-cell-radius" not in tokens
    assert "--backtest-probability-tooltip-transparency" not in trade_css
    assert "--backtest-probability-tooltip-radius" not in trade_css

    price_panel = backtest_template.index('<div class="trade-chart-panel">')
    price_canvas = backtest_template.index('<canvas id="tradePriceChart"></canvas>')
    equity_panel = backtest_template.index(
        '<div class="trade-chart-panel trade-chart-panel-equity"'
    )
    equity_canvas = backtest_template.index('<canvas id="tradeEquityChart"></canvas>')
    assert price_panel < price_canvas < equity_panel < equity_canvas
    assert "data-backtest-section-resizer-slot" in backtest_template
    assert "data-backtest-probability-scrollport" in backtest_template

    assert "overviewStageSelector: '.trade-chart-stack'," in backtest_layout
    for fragment in (
        "import {bindInvestmentSectionResizer} from '../investment/layout.js?v=investment-layout-v",
        "const PROBABILITY_STAGE_MINIMUM_PROPERTY = '--backtest-probability-stage-min-height';",
        "const PROBABILITY_HISTORY_MINIMUM_PROPERTY = '--backtest-probability-history-min-height';",
        "const PROBABILITY_STAGE_MINIMUM_CHANGE_EVENT = 'worthward:backtest-probability-stage-minimum-change';",
        "const getProbabilityStageMinimum = () => {",
        "const isProbabilityHistoryViewActive = () => (",
        "const setProbabilityHistoryMinimum = (height) => {",
        "getOverviewStageMinimum: getProbabilityStageMinimum,",
        "getAdditionalHistoryMinimumHeight: getProbabilityHistoryMinimumHeight,",
        "overviewMinimumChangeEvent: PROBABILITY_STAGE_MINIMUM_CHANGE_EVENT,",
        "preferOverviewMinimum: () => !isProbabilityHistoryViewActive(),",
        "preferHistoryMinimum: isProbabilityHistoryViewActive,",
        "ignoreMutationSelector: '[data-backtest-probability-detail-panel]',",
        "observeHistorySurfaceResize: false,",
    ):
        assert fragment in backtest_layout

    for fragment in (
        'const PROBABILITY_STAGE_MINIMUM_PROPERTY = "--backtest-probability-stage-min-height";',
        'const PROBABILITY_STAGE_MINIMUM_CHANGE_EVENT = "worthward:backtest-probability-stage-minimum-change";',
        "const publishProbabilityStageMinimum = () => {",
        "probabilityGridApi.computeGridMinimumPlotHeight?.({",
        "const centralAnchor = pricePoints.reduce((closest, point, index) => {",
        "const centerOffsetRatio = centralAnchor",
        "const minimumBoundaryRatio = centerOffsetRatio <= 0.1",
        "const requiredChartAreaHeight = requirement.chartAreaMinimumHeight",
        "const requiredPlotHeight = requiredChartAreaHeight * canvasScaleY;",
        "const pricePanelShare = canvasRect.height / stackRect.height;",
        "const PROBABILITY_STAGE_MINIMUM_LAYOUT_BUFFER_PX = 1;",
        ") + PROBABILITY_STAGE_MINIMUM_LAYOUT_BUFFER_PX;",
        "resultsStack.style.setProperty(",
        "resultsStack.dispatchEvent(new Event(PROBABILITY_STAGE_MINIMUM_CHANGE_EVENT));",
        "clearProbabilityStageMinimum();",
    ):
        assert fragment in backtest_script

    investment_layout = _read(ASSET_ROOT / "js/investment/layout.js")
    for fragment in (
        "getOverviewStageMinimum = () => 0,",
        "getAdditionalHistoryMinimumHeight = () => 0,",
        "preferOverviewMinimum = false,",
        "preferHistoryMinimum = false,",
        "const resolveBooleanOption = (option) => (",
        "layoutMinimum: liveMinimum,",
        "overviewMinimumChangeEvent = null,",
        "onChartsResized = null,",
        "const requestedDynamicStageMinimum = typeof getOverviewStageMinimum === 'function'",
        "const dynamicStageMinimum = Number.isFinite(requestedDynamicStageMinimum)",
        "dynamicStageMinimum,",
        "const requestedAdditionalMinimum = typeof getAdditionalHistoryMinimumHeight === 'function'",
        "const additionalMinimum = Number.isFinite(requestedAdditionalMinimum)",
        "additionalMinimum,",
        "overviewMinimumChangeEvent",
        "onChartsResized",
        "ignoreMutationSelector",
        "const stackedLayoutMedia = typeof windowRef?.WORTHWARD_RESPONSIVE?.media === 'function'",
        "const isStackedLayout = () => Boolean(stackedLayoutMedia?.matches);",
        "const clearInlineSplitLayoutStyles = (retainDetailFloor = false) => {",
        "if (!retainDetailFloor) removeInlineStyleIfPresent(workspaceHeader, '--investment-overview-min-height');",
        "if (!isStackedLayout() || !hasHoldingsPanel()) {",
        "removeInlineStyleIfPresent(workspaceHeader, '--investment-history-min-height');",
        "clearInlineSplitLayoutStyles();",
        "clearInlineSplitLayoutStyles(Boolean(detail));",
        "overviewRatio = Number.NaN;",
        "if (!isStackedLayout()) {",
        "stackedLayoutMedia.addEventListener('change', onStackedLayoutChange);",
        "stackedLayoutMedia.removeEventListener('change', onStackedLayoutChange);",
        "workspaceHeader.addEventListener(overviewMinimumChangeEvent, onOverviewMinimumChange);",
        "workspaceHeader.removeEventListener(overviewMinimumChangeEvent, onOverviewMinimumChange);",
        "'--investment-overview-content-min-height'",
    ):
        assert fragment in investment_layout

    base_template = _read(TEMPLATE_ROOT / "base.html")
    for fragment in (
        f"-app-{_css_code_version(ASSET_ROOT / 'js/app.js')}",
        "-backtest-probability-grid-v0.35.0",
        (
            "-backtest-chart-controller-mount-"
            f"{_css_code_version(ASSET_ROOT / 'js/backtest/chart-controller-mount.js')}"
        ),
        (
            "-backtest-chart-controller-"
            f"{_css_code_version(ASSET_ROOT / 'js/backtest/chart-controller.js')}"
        ),
        f"-backtest-{_css_code_version(ASSET_ROOT / 'js/backtest.js')}",
        "filename='assets/js/backtest/layout.js', v=version ~ '-backtest-layout-v",
    ):
        assert fragment in base_template

    backtest_asset_order = (
        "assets/js/backtest/probability-grid.js",
        "assets/js/backtest/detail-chart.js",
        "assets/js/backtest/chart-controller-mount.js",
        "assets/js/backtest/chart-controller.js",
        "assets/js/backtest.js",
    )
    assert [base_template.index(path) for path in backtest_asset_order] == sorted(
        base_template.index(path) for path in backtest_asset_order
    )


def test_bayesian_history_detail_preserves_hover_and_complete_geometry() -> None:
    backtest_template = _read(TEMPLATE_ROOT / "backtest.html")
    probability_field_partial = _read(
        TEMPLATE_ROOT / "_backtest_probability_field.html"
    )
    backtest_script = _read(ASSET_ROOT / "js/backtest.js") + _read(
        ASSET_ROOT / "js/backtest/chart-controller.js"
    )
    pending_app = _read(ASSET_ROOT / "js/app.js")
    trade_css = _read(ASSET_ROOT / "css/views/trade.css")
    probability_grid = _read(ASSET_ROOT / "js/backtest/probability-grid.js")
    lstm_strategy = _read(
        PROJECT_ROOT / "strategies/algorithms/strategy_lstm_price_field.py"
    )
    bayesian_strategy = _read(
        PROJECT_ROOT / "strategies/algorithms/strategy_bayesian_price_field.py"
    )

    assert '{% include "_backtest_probability_field.html" %}' in backtest_template
    assert "show_probability_field" in backtest_template
    assert "selected_strategy_id == 'bayesian-price-field'" not in backtest_template
    assert "lstm-price-field" in probability_grid
    assert "computeGridGeometry" not in lstm_strategy
    assert "backtest-probability-grid" not in lstm_strategy
    assert "backtest-probability-grid" not in bayesian_strategy
    assert "build_probability_grid_presentation" in lstm_strategy
    assert "build_probability_grid_presentation" in bayesian_strategy
    assert (
        "PROBABILITY_GRID_RENDERER" in lstm_strategy
        or "probability-grid-v1" in lstm_strategy
    )

    for fragment in (
        'id="backtest_probability_detail_panel"',
        'data-backtest-history-view-panel="probability"',
        "data-backtest-probability-detail-grid",
        "data-backtest-probability-detail-y-axis",
        "data-backtest-probability-detail-x-axis",
        "data-backtest-probability-detail-up-summary",
        "data-backtest-probability-detail-down-summary",
        'class="backtest-probability-detail-status-row"',
        'aria-live="polite"',
    ):
        assert fragment in probability_field_partial
        assert fragment in pending_app
    for fragment in (
        '"value": "probability", "label": "Price field"',
        '"data-option-count":',
    ):
        assert fragment in backtest_template
    assert "backtest-probability-detail-contract" not in backtest_template
    assert "backtest-probability-detail-legend" not in backtest_template
    assert "backtest-probability-detail-legend" not in pending_app
    assert "backtest-probability-detail-y-axis-title" not in backtest_template
    assert "backtest-probability-detail-y-axis-title" not in pending_app
    assert "backtest-probability-detail-x-axis-title" not in backtest_template
    assert ">Forecast date<" not in backtest_template
    assert "backtest-probability-detail-x-axis-title" not in pending_app
    assert "Forecast date" not in pending_app
    assert (
        'aria-label="Normalized directional shares of represented probability mass"'
        in probability_field_partial
    )
    assert (
        ".backtest-history-view-body > "
        "[data-backtest-history-view-panel]:not([hidden]):not(.backtest-probability-detail-panel)"
    ) in trade_css
    assert (
        ".backtest-history-view-body > [data-backtest-history-view-panel]:not([hidden]) {"
    ) not in trade_css
    assert backtest_template.index('"value": "metrics"') < backtest_template.index(
        '"value": "probability"'
    )
    assert backtest_template.index('"value": "probability"') < backtest_template.index(
        '"value": "transactions"'
    )
    assert backtest_template.index(
        'data-backtest-history-view-panel="metrics"'
    ) < backtest_template.index('{% include "_backtest_probability_field.html" %}')
    assert backtest_template.index(
        '{% include "_backtest_probability_field.html" %}'
    ) < backtest_template.index('data-backtest-history-view-panel="transactions"')
    for fragment in (
        "pointRadius: 0,\n\t\t\t\t\t\tpointHoverRadius: 0,",
        "const buildProbabilityForecastDateParts = (anchorIndex, horizon) => {",
        "const applyProbabilityCellNode = (",
        "const renderProbabilityDetail = (index, model) => {",
        "const formatSelectedDate = (dateParts) => {",
        "formatFullDateParts(dateParts, { includeTime: false })",
        "latestProbabilityDetailBaseStatus = `Selected date: ${selectedDate}`;",
        "const chartAxisFontFamily = chartAxisStyles.getPropertyValue(",
        'const chartAxisFontSize = readPxToken(tradeChartStack, "--backtest-chart-axis-font-size", 12);',
        "const chartAxisCanvasFont = `${chartAxisFontWeight} ${chartAxisFontSize}px ${chartAxisFontFamily}`;",
        'const fixedYAxisWidth = readPxToken(tradeChartStack, "--backtest-chart-y-axis-width", 72);',
        "ctx.font = chartAxisCanvasFont;",
        "family: chartAxisFontFamily,",
        'const hoverDateLabel = document.createElement("div");',
        "const updateHoverDateLabel = (x, top, index) => {",
        "updateHoverDateLabel(x, plotFrame.bottom, activeIndex);",
        "priceChart?.draw?.();",
        "chartAxis.drawYAxisValueBadge(chart, {",
        "const pinProbabilityAtPointer = (event) => {",
        "event.button === 0",
        'event.pointerType === "touch"',
        'hoverSurface.addEventListener("pointerdown", (event) => {',
        "if (suppressNextProbabilityClick && event.detail > 0)",
        "const isProbabilityHistoryViewActive = () => (",
        "const buildProbabilityGridModel = (index, pricePoint) => {",
        "const buildProbabilityDetailModel = (index, model) => {",
        "const hasDetailModuleApi = () => (",
        'typeof window.WORTHWARD_PRICE_FIELD_DETAIL_CHART?.computePlotWidth === "function"',
        '"--backtest-probability-detail-plot-inline-start",',
        'detailPlot.style.removeProperty("width");',
        "const renderProbabilityDetailRowHover = (row) => {",
        "const renderProbabilityDetailSideSummary = (cells) => {",
        "const upUnits = Math.round(summary.upProbability * 10000);",
        "const upText = formatProbabilityMass(upUnits / 10000);",
        "const downText = formatProbabilityMass((10000 - upUnits) / 10000);",
        "probabilityDetailUpSummary.textContent = upText;",
        "probabilityDetailDownSummary.textContent = downText;",
        "Higher-price share, normalized within each complete grid horizon then averaged across ${horizonDescription}",
        "Lower-price share, normalized within each complete grid horizon then averaged across ${horizonDescription}",
        "Cumulative probability across all ${summary.cellCount} forecast cells",
        "including ${summary.hiddenCellCount} hidden",
        "probabilityDetailGrid.dataset.hoverSummary = hoverSummary;",
        'probabilityDetailGrid.setAttribute("title", hoverSummary);',
        'cell.setAttribute("title", hoverSummary);',
        "probabilityGridApi.summarizeProbabilityRow?.(",
        "probabilityGridApi.summarizeProbabilityField?.(cells)",
        "if (!showTradeDetails || index === null) {",
        "limitRowsToChartArea: false,",
        "const resolveProbabilityFieldReferenceCellSize = (chart, stepPixels) => {",
        "const referenceWindow = rangeEnd - referenceStart;",
        "const hasFullReferenceWindow = (rangeEnd - rangeStart) >= (referenceWindow * 0.9);",
        "const chartHoverPointCaches = new Map();",
        "const probabilityModelCache = new Map();",
        "const getProbabilityHoverLayout = () => {",
        "const visualTop = Number.isFinite(intersectionTop)",
        "intersectionTop - Number(geometry.aboveExtent || 0)",
        "const getProbabilityHoverGuide = (stackRect) => {",
        "intersectPolylineAtX",
        "const updateHoverCrosshair = (x, y, plotFrame, horizontalEnd = null) =>",
        "Math.max(plotFrame.right, horizontalEnd)",
        "const fieldRight = fieldLeft + Number(probabilityBounds.width || 0);",
        "const snapProbabilityScrollToFit = () => {",
        "const canvasContentLeft = (canvasRect.left - currentStackRect.left)",
        "const PROBABILITY_HOVER_EDGE_HANDOFF_PX = 2;",
        "const getStaticStackContentLeft = (element) => {",
        "const getPriceCanvasContentLeft = () => getStaticStackContentLeft(priceCanvas);",
        "const updatePointerHoverLine = () => {",
        "syncProbabilityFieldVisualPosition(currentStackRect, probabilityBounds);",
        "resetProbabilityHoverPointer();",
        "if (!isProbabilityHoverPointerOverStack(tradeChartStack.getBoundingClientRect())) {",
        "dataset.probabilityLayoutViewportWidth",
        "const fieldLeft = getProbabilityFieldContentLeft(currentStackRect, probabilityBounds);",
        "const isProbabilityPriceHover = chart.canvas === priceCanvas && strategyPresentation;",
        "const canvasContentLeft = getPriceCanvasContentLeft();",
        "const resolveProbabilityPointerIntersection = (stackRelativeX, stackRect) => {",
        "const pointerContentX = Number(stackRelativeX) + probabilityScrollVisualPosition;",
        "Math.max(firstContentX, pointerContentX),",
        'hoverSurface.addEventListener("mouseleave", (event) => {',
        "resetProbabilityHoverPointer();",
        "resetProbabilityHoverPointer();",
        "const cachedModel = probabilityModelCache.get(index);",
        "const shouldRenderCells = shouldUpdateDomMirror",
        "&& (!canReuseCells || grid.dataset.renderKey !== renderKey);",
        "const shouldUpdateDomMirror = !hasDomMirror",
        "const drawProbabilityCanvas = (geometry, cells) => {",
        "if (chart === equityChart && !showTradeDetails) return;",
        "let latestProbabilityDetailIndex = null;",
        "const scheduleProbabilityDetailRefresh = (passes = 1) => {",
        "const refreshProbabilityDetailAfterViewChange = () => {",
        "probabilityDetailLayoutObserver = new ResizeObserver(() => {",
        "probabilityDetailLayoutObserver.observe(probabilityDetailGrid.parentElement);",
        "cellSizeTargetPx",
        "if (detailModel) renderProbabilityDetail(detailIndex, detailModel);",
        "formatChartDateLines(item.parts)",
        "window.WORTHWARD_PRICE_FIELD_DETAIL_CHART.computeLayout({",
        "const history = close.slice(historyStart, index + 1);",
        '{key: "origin", x: layout.anchorX',
        "probabilityDetailPanel.dataset.activeIndex = String(index);",
        "gridTemplateColumns: `repeat(${geometry.columnCount}, ${layout.cellWidth}px)`,",
        "gridTemplateRows: `repeat(${geometry.rowCount}, ${layout.cellHeight}px)`,",
    ):
        assert fragment in backtest_script
    assert (
        'readPxToken(tradeChartStack, "--backtest-chart-y-axis-width", 72) - 28'
        not in backtest_script
    )
    for fragment in (
        ".backtest-probability-detail-panel",
        ".backtest-probability-detail-status-row",
        "--backtest-probability-detail-min-height: max(300px, calc(60cqi + 80px));",
        "flex: 1 1 auto;",
        "max-height: none;",
        "min-height: var(--backtest-probability-detail-min-height);",
        "width: 100%;",
        "align-self: stretch;",
        "min-height: calc(60cqi + 8px);",
        'var(--backtest-probability-history-min-height, var(--investment-section-min-height))',
        "transform: translateY(-50%);",
        ".backtest-probability-detail-cell",
        ".backtest-probability-detail-cell.is-threshold-hidden",
        ".backtest-probability-detail-cell.is-row-hovered",
        ".backtest-probability-detail-x-tick.is-first",
        ".backtest-probability-detail-x-tick.is-last",
        ".backtest-probability-detail-side-summary",
        ".backtest-probability-detail-side-summary-value {\n    color: var(--muted);\n    font-size: 17px;",
        ".backtest-probability-detail-side-summary-value.is-up",
        ".backtest-probability-detail-side-summary-value.is-down",
        "z-index: calc(var(--layer-chart-overlay-line) + 2);",
        ".trade-chart-hover-date-label",
        "background: var(--theme-accent-primary);",
        "font-size: var(--backtest-chart-axis-font-size);",
    ):
        assert fragment in trade_css


def test_settings_layout_dimensions_are_canonical_and_color_groups_follow_the_intro() -> (
    None
):
    tokens = _read(ASSET_ROOT / "css/foundation/tokens.css")
    settings_css = _read(ASSET_ROOT / "css/views/settings.css")
    settings_template = _read(TEMPLATE_ROOT / "settings.html")

    for fragment in (
        "--layout-content-width: 640px;",
        "--layout-control-width: 384px;",
        "--layout-physical-effect-bleed: 48px;",
        "--settings-general-option-max-width: var(--layout-content-width);",
        "--settings-action-package-max-width: var(--layout-content-width);",
        "--settings-form-shell-max-width: var(--layout-content-width);",
        "--settings-form-control-max-width: var(--layout-control-width);",
        "--settings-reading-guard-single-column-width: min(var(--layout-content-width), var(--responsive-breakpoint-layout-switch-min));",
        "--style-token-demo-width: var(--layout-control-width);",
    ):
        assert fragment in tokens

    for fragment in (
        "--settings-shell-content-max-width: var(--layout-content-width);",
        ".settings-shell-material-tokens,\n.settings-shell-strategies {",
        ".settings-shell-network > .settings-content-scrollport > .settings-content-grid > .settings-action-package,",
        ".settings-shell-material-tokens > .settings-content-scrollport > .settings-content-grid > .style-token-shell,",
        ".settings-shell-material-tokens .style-token-card {\n    overflow: visible;\n}",
        ".settings-content-scrollport {",
        "padding-block-end: var(--layout-physical-effect-bleed);",
        "overflow-x: hidden;\n    overflow-y: auto;",
        ".settings-shell-network .settings-service-row {\n    overflow: clip;\n}",
        "width: min(100%, var(--layout-control-width));",
        "max-width: var(--layout-control-width);",
        "grid-template-columns: minmax(0, 1fr);",
        "width: min(100%, var(--layout-content-width));",
        ".settings-shell-investment > .settings-content-scrollport > .settings-content-grid > .settings-general-panel {",
        ".settings-shell-strategies > .settings-content-scrollport > .settings-content-grid > .settings-summary {\n    width: min(100%, var(--settings-shell-content-max-width));",
        "width: min(100%, var(--settings-shell-content-max-width));\n    max-width: 100%;\n    border-radius: var(--radius-panel);",
        ".settings-shell-local-market-store > .settings-content-scrollport > .settings-content-grid > .settings-summary {\n    width: min(100%, var(--settings-shell-content-max-width));",
        ".settings-shell-local-market-store > .settings-content-scrollport > .settings-content-grid > .local-store-table-shell {\n    width: min(100%, var(--settings-shell-content-max-width));",
        ".font-preview-card {\n    border: 0;\n}",
    ):
        assert fragment in settings_css

    assert (
        ".settings-shell-strategies > .settings-content-scrollport {\n"
        "    margin-inline-start: calc(-1 * var(--layout-physical-effect-bleed));\n"
        "    padding-inline-start: var(--layout-physical-effect-bleed);\n"
        "}"
    ) in settings_css

    assert (
        'class="settings-content-scrollport" data-layout-role="content-scrollport" '
        "data-settings-content-scrollport"
    ) in settings_template

    intro_position = settings_template.index(
        'class="settings-color-token-intro settings-card"'
    )
    sidebar_position = settings_template.index('class="settings-color-token-sidebar"')
    group_position = settings_template.index(
        'class="settings-color-token-group settings-card"'
    )
    assert intro_position < sidebar_position < group_position


def test_workspace_routes_publish_the_twelve_track_content_owner() -> None:
    tokens = _read(ASSET_ROOT / "css/foundation/tokens.css")
    grid_path = ASSET_ROOT / "css/components/workspace-grid.css"
    grid_css = _read(grid_path)
    manifest = _read(ASSET_ROOT / "css/app.css")

    for fragment in (
        "--layout-grid-columns: 12;",
        "--layout-grid-gutter: 12px;",
        "--layout-grid-row-gap: 12px;",
    ):
        assert fragment in tokens
    assert 'repeat(var(--layout-grid-columns), minmax(0, 1fr))' in grid_css
    assert 'grid-column: 1 / -1;' in grid_css
    grid_version = _css_code_version(grid_path).removeprefix("v")
    assert f"components/workspace-grid.css?v={grid_version}" in manifest

    for template in (
        "price_compare.html",
        "compare.html",
        "portfolio.html",
        "backtest.html",
        "dca.html",
        "investment.html",
        "live_trading.html",
        "beta.html",
        "settings.html",
        "settings/_style_tokens.html",
    ):
        assert 'data-layout-role="content-grid"' in _read(TEMPLATE_ROOT / template)

    settings = _read(TEMPLATE_ROOT / "settings.html")
    beta = _read(TEMPLATE_ROOT / "beta.html")
    assert 'data-layout-role="content-scrollport"' in settings
    assert 'data-layout-role="content-scrollport"' in beta
    assert '.workspace-mode-layout' not in grid_css


def test_period_controls_use_the_shared_dropdown_width_token() -> None:
    forms_css = _read(ASSET_ROOT / "css/components/forms.css")
    investment_css = _read(ASSET_ROOT / "css/views/investment.css")
    macros = _read(TEMPLATE_ROOT / "_macros.html")

    assert 'data-shared-select-kind="period"' in macros
    assert "backtest-shared-select-trigger" in macros
    assert (
        ".ticker-controls .field.range-panel > .backtest-shared-select-row {"
        in forms_css
    )
    assert "width: min(100%, var(--settings-form-control-max-width));" in forms_css
    assert "max-width: var(--settings-form-control-max-width);" in forms_css
    assert "width: fit-content;" in forms_css
    assert "max-width: 100%;" in forms_css
    assert "width: min(100%, var(--layout-control-width));" in investment_css
    assert "width: min(100%, 384px);" not in investment_css


def test_investment_broker_selector_uses_the_standard_control_width_token() -> None:
    investment_css = _read(ASSET_ROOT / "css/views/investment.css")
    selector_start = investment_css.index(".investment-broker-summary-selector-shell {")
    selector_rule = investment_css[
        selector_start : investment_css.index("\n}", selector_start)
    ]

    assert "width: min(100%, var(--layout-control-width));" in selector_rule
    assert "max-width: var(--layout-control-width);" in selector_rule
    assert "--settings-action-package-max-width" not in selector_rule
    assert "384px" not in selector_rule


def test_shared_segmented_controls_shrink_wrap_without_disabling_true_overflow_tracks() -> (
    None
):
    forms_css = _read(ASSET_ROOT / "css/components/forms.css")
    investment_css = _read(ASSET_ROOT / "css/views/investment.css")
    settings_css = _read(ASSET_ROOT / "css/views/settings.css")

    backtest_interval_rule = forms_css[
        forms_css.index(
            ".trade-controls .backtest-interval-field > .backtest-interval-segmented {"
        ) : forms_css.index(".trade-controls .range-mode-field > .range-mode-shell {")
    ]
    range_mode_rule = forms_css[
        forms_css.index(
            ".trade-controls .range-mode-field > .range-mode-shell {"
        ) : forms_css.index(".trade-controls .range-mode-field {")
    ]
    peek_rule = forms_css[
        forms_css.index(
            '.segmented-control[data-segmented-overflow-mode="peek"] {'
        ) : forms_css.index(
            '.segmented-control[data-segmented-overflow-mode="peek"][data-segmented-overflow="1"] {'
        )
    ]
    overflow_track_rule = forms_css[
        forms_css.index(
            '.segmented-control[data-segmented-overflow-mode="peek"][data-segmented-overflow="1"] {'
        ) : forms_css.index(".segmented-control,\n.range-mode-shell {")
    ]

    for rule in (backtest_interval_rule, range_mode_rule, peek_rule):
        assert "width: fit-content;" in rule
        assert "max-width: 100%;" in rule
    assert "justify-self: center;" in backtest_interval_rule
    assert "justify-self: center;" in range_mode_rule
    assert "width: var(--segmented-track-width, 100%);" in overflow_track_rule
    assert "margin-inline: 0;" in overflow_track_rule

    for selector in (
        ".live-trading-range-segmented {",
        ".investment-view-segmented {",
        ".investment-import-method-segmented {",
    ):
        rule_start = investment_css.index(selector)
        rule_end = investment_css.index("}\n", rule_start) + 2
        rule = investment_css[rule_start:rule_end]
        assert "width: fit-content;" in rule
        assert "max-width: 100%;" in rule
        assert "margin-inline: auto;" in rule

    language_tabs_start = settings_css.index(".settings-language-tabs {")
    language_tabs_end = settings_css.index("}\n", language_tabs_start) + 2
    language_tabs_rule = settings_css[language_tabs_start:language_tabs_end]
    assert "width: fit-content;" in language_tabs_rule
    assert "max-width: 100%;" in language_tabs_rule


def test_strategy_parameters_reveal_downward_without_crossing_the_strategy_row() -> (
    None
):
    forms_css = _read(ASSET_ROOT / "css/components/forms.css")

    popover_rule = forms_css[
        forms_css.index(".trade-strategy-params-popover {") : forms_css.index(
            ".trade-controls:has(.trade-strategy-field.is-open)"
        )
    ]
    assert "position: static;" in popover_rule
    assert "margin-top: var(--strategy-tune-panel-gap);" in popover_rule
    assert "overflow: visible;" in popover_rule
    assert "overflow-x: clip;" not in popover_rule

    animation = forms_css[
        forms_css.index("@keyframes strategy-params-flow-in {") : forms_css.index(
            "@media (prefers-reduced-motion: reduce)"
        )
    ]
    assert "clip-path" not in animation
    assert "transform-origin: top center;" in animation
    assert "animation: strategy-params-flow-in" in animation
    assert "translateY(-" not in animation
    assert "will-change: transform, opacity, filter;" in animation


def test_broker_select_options_are_name_only() -> None:
    macros = _read(TEMPLATE_ROOT / "_macros.html")
    broker_macro = macros[macros.index("{% macro render_broker_select_options") :]

    assert "data-icon-url=\"{{ url_for('market_store_logo'" in broker_macro
    assert 'data-sort-key="{{ entry.label }}"' in broker_macro
    assert 'data-description="{{ entry.description }}"' not in broker_macro


def test_language_tabs_use_the_shared_button_tab_segmented_contract() -> None:
    template = _read(TEMPLATE_ROOT / "settings.html")
    forms_css = _read(ASSET_ROOT / "css/components/forms.css")
    settings_css = _read(ASSET_ROOT / "css/views/settings.css")
    app_js = _read(ASSET_ROOT / "js/app.js")

    assert (
        'class="settings-language-tabs segmented-control segmented-control--tabs"'
        in template
    )
    assert 'role="tablist"' in template
    assert 'data-active="{{ settings_tab }}"' in template
    assert 'class="settings-language-tab segmented-control-option"' in template
    assert ".segmented-control--tabs > .segmented-control-option" in forms_css
    assert '[aria-selected="true"] > span' in forms_css
    assert 'option.getAttribute("aria-selected") === "true"' in app_js
    assert ".settings-language-tab.is-active" not in settings_css


def test_shared_segmented_controls_keep_visible_disabled_options_in_their_slots() -> (
    None
):
    forms_css = _read(ASSET_ROOT / "css/components/forms.css")
    app_js = _read(ASSET_ROOT / "js/app.js")
    trade_css = _read(ASSET_ROOT / "css/views/trade.css")

    assert ".filter((option) => !option.hidden);" in app_js
    assert ".segmented-control-option:has(input:disabled)," in forms_css
    assert '.segmented-control-option[aria-disabled="true"] > span,' in forms_css
    assert (
        '[data-backtest-history-transactions-option][aria-disabled="true"]'
        not in trade_css
    )


def test_simplified_chinese_label_uses_the_ascii_parenthesis_contract() -> None:
    language_settings = _read(PROJECT_ROOT / "app/core/preferences/language.py")
    runtime = read_runtime_bundle()
    template = _read(TEMPLATE_ROOT / "settings.html")

    assert '"zh_hans_cn": "简体中文(中国大陆)"' in language_settings
    assert '"简体中文（中国大陆）": "简体中文(中国大陆)"' in language_settings
    assert 'LANGUAGE_LABELS["zh_hans_cn"]' in runtime
    assert "language_labels['zh_hans_cn']" in template


def test_production_templates_publish_the_shared_layout_role_registry() -> None:
    base = _read(TEMPLATE_ROOT / "base.html")
    macros = _read(TEMPLATE_ROOT / "_macros.html")

    for fragment in (
        'data-layout-role="sidebar-toggle"',
        'data-layout-role="sidebar-shell"',
        'data-layout-role="global-action-column"',
        'data-layout-role="global-theme-anchor"',
        'data-layout-role="sidebar-title"',
        'data-layout-role="sidebar-dock"',
    ):
        assert fragment in base

    for fragment in (
        'data-layout-role="result-actions"',
        'data-layout-role="result-action"',
    ):
        assert fragment in macros

    for template_name in (
        "compare.html",
        "dca.html",
        "investment.html",
        "backtest.html",
        "portfolio.html",
        "price_compare.html",
    ):
        template = _read(TEMPLATE_ROOT / template_name)
        for fragment in (
            'data-layout-role="title-rail"',
            'data-layout-role="title-heading"',
        ):
            assert fragment in template, (template_name, fragment)

    for template_name in (
        "compare.html",
        "dca.html",
        "investment.html",
        "backtest.html",
        "portfolio.html",
    ):
        assert 'data-layout-role="result-container"' in _read(
            TEMPLATE_ROOT / template_name
        )

    for template_name in ("compare.html", "dca.html", "backtest.html"):
        template = _read(TEMPLATE_ROOT / template_name)
        assert 'data-layout-role="result-title-rail"' in template
        assert 'data-layout-role="result-heading"' in template

    assert 'data-layout-role="secondary-heading"' in _read(
        TEMPLATE_ROOT / "investment.html"
    )
    assert 'data-layout-role="pagination"' in _read(
        TEMPLATE_ROOT / "_dca_backtest_table.html"
    )
    assert 'data-layout-role="content-scrollport"' in _read(
        TEMPLATE_ROOT / "settings.html"
    )


def test_backtest_title_rails_reuse_shared_control_alignment() -> None:
    template = _read(TEMPLATE_ROOT / "backtest.html")
    workspace = _read(ASSET_ROOT / "css/views/workspace.css")

    assert (
        '<article class="report-card workspace-article-card workspace-summary-card workspace-mode-title-card" data-layout-role="title-rail">'
        in template
    )
    assert (
        '<article class="report-card workspace-article-card workspace-summary-card" data-layout-role="result-title-rail">'
        in template
    )
    assert ".workspace-mode-main.backtest-workspace-main {" not in workspace
    assert (
        "height: calc(100% + var(--workspace-mode-result-heading-lift));" in workspace
    )
    assert (
        "transform: translateY(calc(-1 * var(--workspace-mode-result-heading-lift)));"
        in workspace
    )
    assert (
        ".workspace > .workspace-controls-overlay-shell:first-child > .workspace-mode-title-card,"
        in workspace
    )
    assert (
        ".workspace > .navigation-skeleton-root > .workspace-controls-overlay-shell:first-child > .workspace-mode-title-card {\n"
        "        width: 100%;\n"
        "        box-sizing: border-box;\n"
        "        align-self: stretch;\n"
        "        min-height: var(--workspace-title-rail-height);\n"
        "        padding-top: var(--workspace-title-rail-pad-block-start);\n"
        "        padding-bottom: 0;\n"
        "        padding-left: var(--workspace-title-rail-collapsed-pad-inline-start);\n"
        "        display: flex;\n"
        "        align-items: flex-start;"
    ) in workspace
    assert (
        ".workspace-controls-overlay-shell > .workspace-mode-title-card > .report-heading-row {\n"
        "        width: 100%;\n"
        "        min-height: var(--workspace-title-rail-control-height);\n"
        "        margin-bottom: 0;"
    ) in workspace


def test_workspace_controls_use_the_registered_sidebar_overlay_breakpoint() -> None:
    backtest_template = _read(TEMPLATE_ROOT / "backtest.html")
    price_template = _read(TEMPLATE_ROOT / "price_compare.html")
    workspace = _read(ASSET_ROOT / "css/views/workspace.css")
    app_script = _read(ASSET_ROOT / "js/app.js")

    for fragment in (
        "data-workspace-controls-shell",
        "data-workspace-controls-toggle",
        "data-workspace-controls-backdrop",
        "data-workspace-controls-panel",
    ):
        assert fragment in backtest_template
        assert fragment in price_template
    for fragment in (
        "data-backtest-workspace-shell",
        "data-backtest-parameter-toggle",
        'aria-controls="backtest_parameter_panel"',
        "data-backtest-parameter-backdrop",
        'id="backtest_parameter_panel"',
    ):
        assert fragment in backtest_template
    for fragment in (
        'aria-controls="price_compare_controls_panel"',
        'id="price_compare_controls_panel"',
        'data-workspace-controls-storage-key="worthward:price-comparison-controls-open"',
    ):
        assert fragment in price_template
    for fragment in (
        "@media (max-width: 900px)",
        ".workspace-controls-overlay-shell > .workspace-mode-layout {",
        "grid-template-columns: minmax(0, 1fr);",
        "width: var(--layout-sidebar-overlay-inline-size);",
        "top: var(--sidebar-overlay-inset-top);",
        "bottom: var(--sidebar-overlay-inset-bottom);",
        ".workspace-controls-overlay-shell.is-controls-overlay-open",
    ):
        assert fragment in workspace
    for fragment in (
        'responsive.media("sidebarOverlayMax")',
        "workspaceControlsStorageKey",
        "panel.inert = isOverlay && !isOpen",
        'event.key !== "Escape"',
        'sidebarToggle.getAttribute("aria-expanded") === "true"',
        "toggle.hidden = !isToggleAvailable",
        "new MutationObserver(onGlobalSidebarStateChange)",
    ):
        assert fragment in app_script


def test_effect_hosts_and_scrollports_have_explicit_overflow_ownership() -> None:
    app_css = _read(ASSET_ROOT / "css/app.css")
    settings_css = _read(ASSET_ROOT / "css/views/settings.css")
    settings_sections_css = _read(
        ASSET_ROOT / "css/views/settings-sections.css"
    )
    workspace_css = _read(ASSET_ROOT / "css/views/workspace.css")
    trade_css = _read(ASSET_ROOT / "css/views/trade.css")
    investment_tables_css = _read(
        ASSET_ROOT / "css/views/investment-tables.css"
    )

    assert ".chart-panel.workspace {\n    overflow: visible;" in workspace_css
    settings_header_start = settings_css.index(".settings-workspace-header {")
    settings_header = settings_css[settings_header_start : settings_header_start + 260]
    assert "overflow: visible;" in settings_header

    scrollport_start = settings_css.index(".settings-content-scrollport {")
    scrollport = settings_css[
        scrollport_start : settings_css.index("\n}", scrollport_start)
    ]
    for fragment in (
        "padding-block-end: var(--layout-physical-effect-bleed);",
        "overflow-x: hidden;",
        "overflow-y: auto;",
    ):
        assert fragment in scrollport
    assert "margin-inline" not in scrollport
    assert "padding-inline" not in scrollport

    strategy_scrollport_start = settings_css.index(
        ".settings-shell-strategies > .settings-content-scrollport {"
    )
    strategy_scrollport = settings_css[
        strategy_scrollport_start : settings_css.index("\n}", strategy_scrollport_start)
    ]
    assert (
        "margin-inline-start: calc(-1 * var(--layout-physical-effect-bleed));"
        in strategy_scrollport
    )
    assert (
        "padding-inline-start: var(--layout-physical-effect-bleed);"
        in strategy_scrollport
    )

    local_store_scrollport_start = settings_css.index(
        ".settings-shell-local-market-store > .settings-content-scrollport {"
    )
    local_store_scrollport = settings_css[
        local_store_scrollport_start : settings_css.index(
            "\n}", local_store_scrollport_start
        )
    ]
    for fragment in (
        "margin-block-start: calc(-1 * var(--layout-physical-effect-bleed));",
        "margin-inline-start: calc(-1 * var(--layout-physical-effect-bleed));",
        "padding-block-start: var(--layout-physical-effect-bleed);",
        "padding-inline-start: var(--layout-physical-effect-bleed);",
    ):
        assert fragment in local_store_scrollport

    for fragment in (
        ".scrollable-data-table-shell.local-store-table-shell {\n    overflow: visible;",
        ".scrollable-data-table-shell.local-store-table-shell\n"
        "    > .local-store-table-wrap.scrollable-data-table-scroll {\n"
        "    border-radius: var(--radius-panel);\n"
        "}",
    ):
        assert fragment in settings_sections_css

    for fragment in (
        ".settings-shell-material-tokens .style-token-card {\n    overflow: visible;",
        ".settings-shell-network .settings-service-row {\n    overflow: clip;",
        ".settings-action-package {\n    position: relative;",
    ):
        assert fragment in settings_css

    import_form_start = investment_tables_css.index(".investment-import-form {")
    import_form = investment_tables_css[
        import_form_start : investment_tables_css.index("\n}", import_form_start)
    ]
    for fragment in (
        "--investment-import-effect-gutter-inline: clamp(",
        "overflow: visible;",
    ):
        assert fragment in import_form

    import_scrollport_start = investment_tables_css.index(
        ".investment-import-stack {"
    )
    import_scrollport = investment_tables_css[
        import_scrollport_start : investment_tables_css.index(
            "\n}", import_scrollport_start
        )
    ]
    for fragment in (
        "var(--investment-import-effect-gutter-inline) * 2",
        "box-sizing: border-box;",
        "overflow-x: hidden;",
        "overflow-y: auto;",
        "24px",
        "var(--layout-physical-effect-bleed)",
    ):
        assert fragment in import_scrollport

    for selector in (
        ".investment-import-field-group {",
        ".investment-import-field {",
    ):
        rule_start = investment_tables_css.index("\n" + selector) + 1
        rule = investment_tables_css[
            rule_start : investment_tables_css.index("\n}", rule_start)
        ]
        assert "overflow: visible;" in rule

    import_tables_version = _css_code_version(
        ASSET_ROOT / "css/views/investment-tables.css"
    ).removeprefix("v")
    assert (
        f'@import url("./views/investment-tables.css?v={import_tables_version}");'
        in app_css
    )

    trade_stack_start = trade_css.rindex(".trade-chart-stack {")
    trade_stack = trade_css[
        trade_stack_start : trade_css.index("\n}", trade_stack_start)
    ]
    assert "overflow: hidden;" in trade_stack
    workspace_version = _css_code_version(
        ASSET_ROOT / "css/views/workspace.css"
    ).removeprefix("v")
    assert f'@import url("./views/workspace.css?v={workspace_version}");' in app_css
