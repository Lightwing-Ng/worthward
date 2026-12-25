"""Tests for standard table and shared-filter presentation contracts. Code version: v1.22.6."""

from __future__ import annotations

import re
from pathlib import Path

from app import create_app
from tests.support.css_test_utils import read_css_bundle


PROJECT_ROOT = Path(__file__).resolve().parents[3]
JAVASCRIPT_ROOT = PROJECT_ROOT / "app/web/static/assets/js"


def _read_javascript_sources(*relative_paths: str) -> str:
    return "\n".join(
        (JAVASCRIPT_ROOT / relative_path).read_text(encoding="utf-8")
        for relative_path in relative_paths
    )


def test_settings_css_has_no_legacy_ibkr_gateway_selectors() -> None:
    project_root = Path(__file__).resolve().parents[3]
    settings_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/settings.css"
    )
    assert "settings-ibkr-gateway" not in settings_css
    assert "settings-broker-guide" not in settings_css
    assert "settingsIbkrGatewayPulse" not in settings_css


def test_settings_general_option_uses_the_half_pixel_border_token() -> None:
    project_root = Path(__file__).resolve().parents[3]
    foundation_tokens = (
        project_root / "app/web/static/assets/css/foundation/tokens.css"
    ).read_text(encoding="utf-8")
    style_token_rows = (
        project_root / "app/web/presentation/style_token_rows.py"
    ).read_text(encoding="utf-8")

    expected = "0.5px solid color-mix(in srgb, var(--theme-text) 8%, transparent)"
    assert f"--settings-general-option-border: {expected};" in foundation_tokens
    assert f'raw_token("--settings-general-option-border", "{expected}")' in style_token_rows


def test_style_token_stepper_input_has_a_compact_demo_height_fallback() -> None:
    project_root = Path(__file__).resolve().parents[3]
    settings_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/settings.css"
    )

    stepper_rule = settings_css.split(
        ".style-token-stepper-input {", 1
    )[1].split("}", 1)[0]
    assert "height: var(--strategy-param-control-height, 30px);" in stepper_rule
    assert "min-height: var(--strategy-param-control-height, 30px);" in stepper_rule


def test_style_tokens_expose_the_shared_switch_contract() -> None:
    project_root = Path(__file__).resolve().parents[3]
    tokens_css = (
        project_root / "app/web/static/assets/css/foundation/tokens.css"
    ).read_text(encoding="utf-8")
    workspace_css = (
        project_root / "app/web/static/assets/css/views/workspace.css"
    ).read_text(encoding="utf-8")
    style_token_rows = (
        project_root / "app/web/presentation/style_token_rows.py"
    ).read_text(encoding="utf-8")
    html = create_app().test_client().get("/settings/style-tokens").get_data(as_text=True)

    assert 'data-style-token-card="switch"' in html
    assert 'data-style-token-switch-demo' in html
    assert 'id="style_token_switch_demo"' in html
    assert 'data-style-token-switch-input' in html
    assert "Reinvest cash dividends" in html
    for token_name in (
        "--switch-width",
        "--switch-height",
        "--switch-track-background-checked",
        "--switch-thumb-offset",
    ):
        assert token_name in tokens_css
        assert token_name in workspace_css
        assert token_name in style_token_rows


def test_style_tokens_render_the_shared_process_list_component() -> None:
    tokens_css = (
        PROJECT_ROOT / "app/web/static/assets/css/foundation/tokens.css"
    ).read_text(encoding="utf-8")
    component_css = (
        PROJECT_ROOT / "app/web/static/assets/css/components/process-list.css"
    ).read_text(encoding="utf-8")
    html = create_app().test_client().get("/settings/style-tokens").get_data(as_text=True)
    process_html = html.split('data-style-token-card="process-list"', 1)[1].split(
        '</section>', 1
    )[0]
    assert '<ol class="process-list"' in process_html
    assert process_html.count('class="process-list-step"') == 4
    assert process_html.count('data-process-continues') == 3
    assert process_html.count('class="process-list-marker"') == 4
    assert process_html.count('class="process-list-heading"') == 4
    assert '<ol class="process-list-detail-list" role="list">' in process_html
    assert '<ul class="process-list-detail-list" role="list">' in process_html
    assert 'Open the latest account statement.' in process_html
    assert 'Cash and cash equivalents' in process_html
    assert 'class="style-token-process-list-copy"' in process_html
    assert 'where each figure came from' in process_html
    assert 'class="field style-token-settings-input-shell style-token-process-list-field"' in process_html
    assert 'for="style_token_process_list_field"' in process_html
    assert 'value="Weekly portfolio review" readonly' in process_html
    assert '<built-in method copy' not in process_html
    assert '--process-list-marker-size' in process_html
    assert '--process-list-marker-background' in process_html
    assert 'transparent' in process_html
    assert '--process-list-marker-background: transparent;' in tokens_css
    marker_rule = component_css.split('.process-list-marker {', 1)[1].split('}', 1)[0]
    assert 'box-shadow:' not in marker_rule
    assert '.process-list-content > :is(ol, ul)' in component_css


def test_style_tokens_expose_shared_filter_and_complete_table_contract() -> None:
    client = create_app().test_client()

    response = client.get("/settings/style-tokens")

    html = response.get_data(as_text=True)
    assert response.status_code == 200
    assert 'id="shared-select-filter"' in html
    assert "--shared-select-option-padding" in html
    assert "--shared-select-option-min-height" in html
    assert "--shared-select-option-radius" in html
    assert "--scrollable-data-table-header-height" in html
    assert "--scrollable-data-table-summary-background" in html
    assert 'data-summary-scope="both"' in html


def test_field_titles_use_the_shared_agent_reference_role() -> None:
    project_root = Path(__file__).resolve().parents[3]
    tokens_css = (
        project_root / "app/web/static/assets/css/foundation/tokens.css"
    ).read_text(encoding="utf-8")
    forms_css = (
        project_root / "app/web/static/assets/css/components/forms.css"
    ).read_text(encoding="utf-8")
    investment_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/investment.css"
    )
    settings_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/settings.css"
    )
    style_token_rows = (
        project_root / "app/web/presentation/style_token_rows.py"
    ).read_text(encoding="utf-8")

    for declaration in (
        "--field-title-font-size: var(--font-ui-lg);",
        "--field-title-line-height: normal;",
        "--field-title-letter-spacing: normal;",
        "--field-title-font-weight: var(--font-weight-regular);",
        "--field-title-color: var(--text);",
    ):
        assert declaration in tokens_css
    for stylesheet in (forms_css, investment_css, settings_css):
        assert "font-size: var(--field-title-font-size);" in stylesheet
        assert "font-weight: var(--field-title-font-weight);" in stylesheet
    for token_name in (
        "--field-title-font-size",
        "--field-title-line-height",
        "--field-title-letter-spacing",
        "--field-title-font-weight",
        "--field-title-color",
    ):
        assert style_token_rows.count(token_name) >= 2


def test_style_tokens_render_examples_inside_the_collapse_specimen() -> None:
    html = create_app().test_client().get("/settings/style-tokens").get_data(as_text=True)

    collapse_html = html.split('data-style-token-card="collapse"', 1)[1].split(
        'data-style-token-card="', 1
    )[0]
    assert 'data-style-token-collapse-example' in collapse_html
    assert "LSTM Price Field" in collapse_html
    assert ">8</span><span class=\"style-token-collapse-example-unit\">bars</span>" in collapse_html
    assert ">0.050</span>" in collapse_html
    assert ">60.0</span><span class=\"style-token-collapse-example-unit\">%</span>" in collapse_html
    assert "--collapse-icon-closed-rotation" in collapse_html
    assert "--collapse-icon-open-rotation" in collapse_html
    assert "-90deg" in collapse_html
    assert "0deg" in collapse_html


def test_collapse_style_tokens_publish_canonical_directions() -> None:
    project_root = Path(__file__).resolve().parents[3]
    tokens_css = (
        project_root / "app/web/static/assets/css/foundation/tokens.css"
    ).read_text(encoding="utf-8")
    style_token_rows = (
        project_root / "app/web/presentation/style_token_rows.py"
    ).read_text(encoding="utf-8")

    for declaration in (
        "--collapse-icon-closed-rotation: -90deg;",
        "--collapse-icon-open-rotation: 0deg;",
    ):
        assert declaration in tokens_css
    for token_name in (
        "--collapse-icon-closed-rotation",
        "--collapse-icon-open-rotation",
    ):
        assert style_token_rows.count(token_name) == 1


def test_style_token_shared_filter_demo_uses_the_shared_select_contract() -> None:
    client = create_app().test_client()

    response = client.get("/settings/style-tokens")

    html = response.get_data(as_text=True)
    assert response.status_code == 200
    demo_start = html.index('data-style-token-shared-select-demo')
    demo_html = html[demo_start:]
    assert 'data-shared-select-field' in demo_html
    assert 'data-shared-select-trigger' in demo_html
    assert 'data-shared-select-dropdown' in demo_html
    assert 'id="style_token_shared_select_demo"' in demo_html
    assert 'value="buy"' in demo_html
    assert 'value="sell"' in demo_html


def test_style_token_period_dropdown_demo_uses_the_standard_period_options() -> None:
    client = create_app().test_client()

    response = client.get("/settings/style-tokens")

    html = response.get_data(as_text=True)
    assert response.status_code == 200
    card_start = html.index('data-style-token-card="shared-select-dropdown"')
    next_card = html.find('data-style-token-card="', card_start + 1)
    card_html = html[card_start:next_card if next_card >= 0 else None]
    assert 'data-style-token-shared-select-dropdown-demo' in card_html
    assert 'id="style_token_shared_select_dropdown"' in card_html
    assert 'aria-label="Period: 1 year"' in card_html
    for value, label in (
        ("1d", "1 day"),
        ("3d", "3 days"),
        ("1w", "1 week"),
        ("1mo", "1 month"),
        ("3mo", "3 months"),
        ("6mo", "6 months"),
        ("1y", "1 year"),
        ("2y", "2 years"),
        ("3y", "3 years"),
        ("5y", "5 years"),
        ("10y", "10 years"),
        ("max", "Max"),
    ):
        assert f'<option value="{value}"' in card_html
        assert f'data-value="{value}"' in card_html
        assert label in card_html
    assert 'href="/settings/material-tokens#frosted-glass"' in card_html


def test_style_tokens_expose_the_optional_strategy_tuning_control() -> None:
    project_root = Path(__file__).resolve().parents[3]
    tokens_css = (
        project_root / "app/web/static/assets/css/foundation/tokens.css"
    ).read_text(encoding="utf-8")
    forms_css = (
        project_root / "app/web/static/assets/css/components/forms.css"
    ).read_text(encoding="utf-8")
    settings_style_tokens_js = (
        project_root / "app/web/static/assets/js/settings/style-token-controller.js"
    ).read_text(encoding="utf-8")
    html = create_app().test_client().get("/settings/style-tokens").get_data(as_text=True)

    for token in (
        "--strategy-tune-button-size: var(--shared-select-control-height);",
        "--strategy-tune-button-icon-size: 14px;",
        "--strategy-tune-button-active-background: var(--color-white-adaptive);",
        "--strategy-tune-button-active-border: 1px solid var(--theme-accent-primary);",
        "--strategy-tune-button-active-color: var(--theme-accent-primary);",
        "--strategy-tune-panel-gap: 4px;",
        "--strategy-tune-panel-padding: 10px;",
        "--strategy-tune-panel-row-gap: 10px;",
        "--strategy-tune-panel-row-height: 35px;",
        "--strategy-tune-panel-label-share: 60%;",
    ):
        assert token in tokens_css
    # Dark mode reveals the sidebar, so both dark-theme selectors use a legible blue tint.
    for token in (
        "--strategy-tune-button-active-color: color-mix(in srgb, var(--theme-accent-primary) 70%, white);",
        "--strategy-tune-button-active-border: 1px solid var(--strategy-tune-button-active-color);",
    ):
        assert tokens_css.count(token) == 2
    assert "width: var(--strategy-tune-button-size);" in forms_css
    assert "background: var(--strategy-tune-button-active-background);" in forms_css
    assert "border: var(--strategy-tune-button-active-border);" in forms_css
    assert "color: var(--strategy-tune-button-active-color);" in forms_css
    assert "padding: var(--strategy-tune-panel-padding);" in forms_css
    assert 'data-style-token-card="strategy-tuning-control"' in html
    assert "data-style-token-strategy-tune-button" in html
    assert "data-style-token-strategy-tuning-panel" in html
    assert 'aria-label="Tune strategy parameters"' in html
    assert "Strategy parameters" in html
    assert 'event.target.closest("[data-style-token-strategy-tune-button]")' in settings_style_tokens_js
    assert "panel.hidden = !nextOpen;" in settings_style_tokens_js


def test_workspace_metric_label_reuses_the_agent_field_typography_contract() -> None:
    project_root = Path(__file__).resolve().parents[3]
    tokens_css = (
        project_root / "app/web/static/assets/css/foundation/tokens.css"
    ).read_text(encoding="utf-8")
    trade_css = (
        project_root / "app/web/static/assets/css/views/trade.css"
    ).read_text(encoding="utf-8")
    html = create_app().test_client().get("/settings/style-tokens").get_data(as_text=True)

    for token in (
        "--workspace-metric-label-font-size: var(--font-ui-lg);",
        "--workspace-metric-label-line-height: normal;",
        "--workspace-metric-label-letter-spacing: normal;",
        "--workspace-metric-label-font-weight: var(--font-weight-regular);",
        "--workspace-metric-label-color: var(--text);",
        "--workspace-metric-card-label-min-height: 18px;",
        "--workspace-metric-card-min-height: 48px;",
        "--workspace-metric-card-row-gap: 2px;",
    ):
        assert token in tokens_css
    for token in (
        "--trade-metric-label-font-size: var(--workspace-metric-label-font-size);",
        "--trade-metric-label-line-height: var(--workspace-metric-label-line-height);",
        "--trade-metric-label-font-weight: var(--workspace-metric-label-font-weight);",
        "--trade-metric-label-color: var(--workspace-metric-label-color);",
        "min-height: var(--workspace-metric-card-min-height);",
    ):
        assert token in trade_css
    card_start = html.index('data-style-token-card="workspace-metric-value"')
    card_end = html.find('data-style-token-card="', card_start + 1)
    card_html = html[card_start:card_end if card_end >= 0 else None]
    assert ">Total trades</span>" in card_html
    assert ">2</span>" in card_html


def test_requested_style_token_components_link_to_frosted_glass() -> None:
    client = create_app().test_client()

    response = client.get("/settings/style-tokens")
    html = response.get_data(as_text=True)
    card_ids = (
        "circular-icon-button",
        "modal-dialog",
        "modal-dialog-banner-message",
            "scrollable-table",
        "segmented-control",
        "settings-action-package",
        "shared-select-filter",
        "shared-select-dropdown",
        "strategy-tuning-control",
    )

    assert response.status_code == 200
    for card_id in card_ids:
        card_start = html.index(f'data-style-token-card="{card_id}"')
        next_card = html.find('data-style-token-card="', card_start + 1)
        card_html = html[card_start:next_card if next_card >= 0 else None]
        assert 'href="/settings/material-tokens#frosted-glass"' in card_html


def test_requested_shared_surfaces_use_the_canonical_frosted_glass_properties() -> None:
    project_root = Path(__file__).resolve().parents[3]
    forms_css = (
        project_root / "app/web/static/assets/css/components/forms.css"
    ).read_text(encoding="utf-8")
    tables_css = (
        project_root / "app/web/static/assets/css/components/tables.css"
    ).read_text(encoding="utf-8")
    settings_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/settings.css"
    )
    tokens_css = (
        project_root / "app/web/static/assets/css/foundation/tokens.css"
    ).read_text(encoding="utf-8")

    segmented_rule = forms_css.split(
        ".segmented-control,\n.range-mode-shell {", 1
    )[1].split(".segmented-control::-webkit-scrollbar", 1)[0]
    shared_select_rule = forms_css.rsplit(
        ".backtest-shared-select-trigger.form-select {", 1
    )[1].split(".backtest-shared-select-trigger.form-select:hover", 1)[0]
    action_package_rule = settings_css.split(
        ".settings-action-package {", 1
    )[1].split(".settings-action-package-icon-shell", 1)[0]
    table_filter_rule = tables_css.split(
        ".scrollable-data-table-filter-trigger {", 1
    )[1].split("}", 1)[0]

    for declaration in (
        "background: var(--shared-select-trigger-material);",
        "border: var(--shared-select-border) !important;",
        "box-shadow: var(--shared-select-shadow);",
        "backdrop-filter: var(--shared-select-blur);",
    ):
        assert declaration in shared_select_rule
    for declaration in (
        "--shared-select-trigger-material: var(--frosted-glass-background);",
        "--shared-select-border: var(--frosted-glass-border);",
        "--shared-select-shadow: var(--frosted-glass-shadow);",
        "--shared-select-blur: var(--frosted-glass-blur);",
    ):
        assert declaration in tokens_css
    assert "var(--frosted-glass-background" in table_filter_rule
    assert "var(--frosted-glass-border)" in table_filter_rule
    assert "var(--frosted-glass-shadow" in table_filter_rule
    assert "var(--frosted-glass-blur)" in table_filter_rule
    assert "var(--frosted-glass-background" in segmented_rule
    assert "border: 0;" in segmented_rule
    assert "var(--frosted-glass-shadow" in segmented_rule
    assert "var(--frosted-glass-blur)" in segmented_rule
    style_token_range_rule = settings_css.split(
        ".settings-shell-style-tokens .range-mode-shell {", 1
    )[1].split("}", 1)[0]
    assert "background: var(--control-glass-background);" in style_token_range_rule
    assert "saturate(200%) blur(26px)" in style_token_range_rule
    assert "linear-gradient" not in style_token_range_rule
    assert "background: var(--settings-action-package-background);" in action_package_rule
    assert "border: var(--settings-action-package-border);" in action_package_rule
    assert "box-shadow: var(--frosted-glass-shadow);" in action_package_rule
    assert "backdrop-filter: var(--frosted-glass-blur);" in action_package_rule
    assert "--settings-action-package-background: var(--frosted-glass-background);" in tokens_css
    assert "--settings-action-package-border: var(--frosted-glass-border);" in tokens_css


def test_style_token_reference_links_share_the_value_text_alignment_contract() -> None:
    project_root = Path(__file__).resolve().parents[3]
    settings_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/settings.css"
    )

    link_rule = settings_css.split(
        ".style-token-value-link {", 1
    )[1].split("}", 1)[0]
    value_text_rule = settings_css.split(
        ".style-token-value-text {", 1
    )[1].split("}", 1)[0]
    related_value_rule = settings_css.split(
        ".style-token-related-value {", 1
    )[1].split("}", 1)[0]

    for declaration in (
        "padding-right: calc(var(--strategy-stepper-width) + 8px);",
        "text-align: right;",
    ):
        assert declaration in link_rule
        assert declaration in value_text_rule
        assert declaration in related_value_rule
    for declaration in (
        "display: block;",
        "width: 100%;",
        "box-sizing: border-box;",
    ):
        assert declaration in value_text_rule
        assert declaration in related_value_rule


def test_style_tokens_are_alphabetized_without_the_shared_primitives_specimen() -> None:
    client = create_app().test_client()

    response = client.get("/settings/style-tokens")

    html = response.get_data(as_text=True)
    titles = [
        fragment.split("</p>", maxsplit=1)[0]
        for fragment in html.split('<p class="style-token-title">')[1:]
    ]
    assert response.status_code == 200
    assert titles == sorted(titles, key=str.casefold)
    assert 'data-style-token-card="tooltip"' in html
    assert '<p class="style-token-title">Tooltip</p>' in html
    assert "chart tooltip" not in html.casefold()
    assert 'data-style-token-card="pagination"' in html
    assert '<p class="style-token-title">Pagination</p>' in html
    assert "local store pagination" not in html.casefold()
    assert 'data-style-token-card="shared-style-primitives"' not in html
    assert '<p class="style-token-title">Shared style primitives</p>' not in html
    assert 'style-token-inventory-demo' not in html
    assert 'data-active="overview" data-option-count="3"' in html
    assert 'data-segmented-pill="measured"' in html
    assert 'value="overview" checked' in html
    assert 'value="details"' in html
    assert 'value="metrics"' in html
    assert 'data-style-token-card="primary-button"' in html
    assert 'class="settings-inline-button settings-inline-button-primary"' in html
    assert 'data-pagination-page-count="64"' in html
    assert 'data-pagination-current-page="23"' in html
    assert 'class="local-store-page-button local-store-page-nav"' in html
    assert 'icon-page-prev' in html
    assert 'icon-page-next' in html
    assert html.count('class="local-store-page-ellipsis"') >= 2
    assert '>21</span>' in html
    assert '>22</span>' in html
    assert '>23</span>' in html
    assert '>24</span>' in html
    assert '>25</span>' in html
    assert '>64</span>' in html


def test_shared_segmented_and_pagination_controls_use_semantic_label_states() -> None:
    project_root = Path(__file__).resolve().parents[3]
    forms_css = (project_root / "app/web/static/assets/css/components/forms.css").read_text(encoding="utf-8")
    settings_css = read_css_bundle(project_root / "app/web/static/assets/css/views/settings.css")

    segmented_rule_start = forms_css.index(".segmented-control-option span,")
    segmented_rule_end = forms_css.index(".segmented-control[data-segmented-pill=", segmented_rule_start)
    segmented_rule = forms_css[segmented_rule_start:segmented_rule_end]
    selected_rule_start = forms_css.index(".segmented-control-option input:checked + span,")
    selected_rule_end = forms_css.index(
        "/* Fallback for segmented controls", selected_rule_start
    )
    selected_rule = forms_css[selected_rule_start:selected_rule_end]
    pagination_rule_start = settings_css.index("\n.local-store-page-button {\n") + 1
    pagination_rule_end = settings_css.index(".local-store-page-button.is-active {", pagination_rule_start)
    pagination_rule = settings_css[pagination_rule_start:pagination_rule_end]
    assert "font-weight: var(--font-weight-regular);" in segmented_rule
    assert "color: var(--mode-switch-label-color);" in segmented_rule
    assert "font-weight: var(--font-weight-bold);" in selected_rule
    assert "color: var(--mode-switch-label-color-active);" in selected_rule
    assert (
        ".range-mode-shell > .segmented-control-option input:checked + span"
        not in forms_css
    )
    assert "font-weight: var(--font-weight-regular);" in pagination_rule


def test_shared_select_option_highlights_use_pill_geometry() -> None:
    project_root = Path(__file__).resolve().parents[3]
    forms_css = (
        project_root / "app/web/static/assets/css/components/forms.css"
    ).read_text(encoding="utf-8")

    option_rule = forms_css.split(
        "\n.trade-strategy-dropdown-option {", maxsplit=1
    )[1].split("}", maxsplit=1)[0]

    assert "border-radius: var(--shared-select-option-radius);" in option_rule


def test_pagination_range_menu_can_blur_content_outside_the_pill() -> None:
    settings_css = read_css_bundle(
        PROJECT_ROOT / "app/web/static/assets/css/views/settings.css"
    )

    def rule(selector: str) -> str:
        return settings_css.split(selector + " {", 1)[1].split("}", 1)[0]

    host = ":is(.local-store-pagination--floating, .settings-language-pagination).has-open-range"
    container = rule(host)
    pill = rule(host + "::before")
    menu = rule(".local-store-pagination-range-menu")
    assert "background: transparent;" in container
    assert "background: var(--frosted-glass-background);" in pill
    assert "pointer-events: none;" in pill
    assert "background: var(--glass-popover-background);" in menu
    for prefix in ("", "-webkit-"):
        prop = f"\n    {prefix}backdrop-filter: "
        assert prop + "none;" in container
        assert prop + "var(--frosted-glass-blur);" in pill
        assert prop + "var(--glass-popover-blur);" in menu


def test_pagination_range_menu_hides_the_scrollbar_track() -> None:
    project_root = Path(__file__).resolve().parents[3]
    settings_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/settings.css"
    )

    menu_rule = settings_css.split(
        ".local-store-pagination-range-menu {", maxsplit=1
    )[1].split("}", maxsplit=1)[0]
    assert "overflow-y: auto;" in menu_rule
    assert "scrollbar-width: none;" in menu_rule
    assert "-ms-overflow-style: none;" in menu_rule
    assert "border-radius: var(--radius-soft);" in menu_rule
    assert "scrollbar-gutter:" not in menu_rule
    assert "scrollbar-color:" not in menu_rule
    scrollbar_start = settings_css.index(
        ".local-store-pagination-range-menu::-webkit-scrollbar {"
    )
    scrollbar_rule = settings_css[
        scrollbar_start:settings_css.index("\n}", scrollbar_start)
    ]
    assert "width: 0;" in scrollbar_rule
    assert "height: 0;" in scrollbar_rule
    assert "background: transparent;" in scrollbar_rule
    track_start = settings_css.index(
        ".local-store-pagination-range-menu::-webkit-scrollbar-track {"
    )
    track_rule = settings_css[
        track_start:settings_css.index("\n}", track_start)
    ]
    assert "background: transparent;" in track_rule


def test_pagination_range_menu_respects_clipping_ancestors() -> None:
    """Keep the range menu inside the nearest scrollable workspace boundary."""
    project_root = Path(__file__).resolve().parents[3]
    script = (
        project_root / "app/web/static/assets/js/local-store-pagination.js"
    ).read_text(encoding="utf-8")

    for token in (
        "function getLocalStorePaginationRangeMenuClipBounds(picker)",
        "style.overflowX !== 'visible' || style.overflowY !== 'visible'",
        "const clipTop = Math.max(viewportInset, clipBounds.top);",
        "const clipBottom = Math.min(window.innerHeight - viewportInset, clipBounds.bottom);",
        "const spaceAbove = Math.max(0, pickerRect.top - clipTop - menuGap);",
        "const spaceBelow = Math.max(0, clipBottom - pickerRect.bottom - menuGap);",
    ):
        assert token in script


def test_pagination_indicator_remeasures_after_responsive_geometry_changes() -> None:
    """Keep the active indicator aligned when its viewport or container changes."""
    project_root = Path(__file__).resolve().parents[3]
    script = (
        project_root / "app/web/static/assets/js/local-store-pagination.js"
    ).read_text(encoding="utf-8")

    for token in (
        "function scheduleLocalStorePaginationIndicatorGeometrySync(pagination = null)",
        "window.addEventListener('resize', scheduleAll, {passive: true});",
        "window.visualViewport?.addEventListener('resize', scheduleAll, {passive: true});",
        "localStorePaginationIndicatorResizeObserver = new ResizeObserver((entries) => {",
        "positionLocalStorePaginationIndicator(pagination, active, {immediate: true});",
    ):
        assert token in script


def test_investment_history_scroll_shell_keeps_rounded_bottom_corners() -> None:
    project_root = Path(__file__).resolve().parents[3]
    investment_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/investment.css"
    )

    scroll_rule = investment_css.split(
        ".investment-history-table-shell > .investment-history-table-scroll {",
        maxsplit=1,
    )[1].split("}", maxsplit=1)[0]
    first_corner_rule = investment_css.split(
        ".investment-history-table-shell > .investment-history-table-scroll > "
        ".investment-history-table tbody tr:last-child > :first-child {",
        maxsplit=1,
    )[1].split("}", maxsplit=1)[0]
    last_corner_rule = investment_css.split(
        ".investment-history-table-shell > .investment-history-table-scroll > "
        ".investment-history-table tbody tr:last-child > :last-child {",
        maxsplit=1,
    )[1].split("}", maxsplit=1)[0]
    assert "border-radius: 0 0 var(--radius-panel) var(--radius-panel);" in scroll_rule
    assert "border-bottom-left-radius: var(--radius-panel);" in first_corner_rule
    assert "border-bottom-right-radius: var(--radius-panel);" in last_corner_rule


def test_ordinary_ten_pixel_radii_use_foundation_tokens() -> None:
    project_root = Path(__file__).resolve().parents[3]
    css_root = project_root / "app/web/static/assets/css"
    foundation_tokens = css_root / "foundation/tokens.css"
    literal_radius_pattern = re.compile(
        r"(?m)^\s*(?:--[a-z0-9_-]*radius|border(?:-[a-z]+)*-radius)"
        r"\s*:[^;\n]*\b10px\b"
    )

    violations = []
    for css_path in sorted(css_root.rglob("*.css")):
        if css_path == foundation_tokens:
            continue
        css_text = css_path.read_text(encoding="utf-8")
        for match in literal_radius_pattern.finditer(css_text):
            line_number = css_text.count("\n", 0, match.start()) + 1
            violations.append(f"{css_path}:{line_number}: {match.group(0).strip()}")

    assert violations == []


def test_style_tokens_expose_the_action_package_live_marker_contract() -> None:
    client = create_app().test_client()

    response = client.get("/settings/style-tokens")

    html = response.get_data(as_text=True)
    assert response.status_code == 200
    assert 'data-style-token-action-package' in html
    assert 'data-style-token-action-package-live' in html
    assert 'data-action-package-live-marker' in html
    assert 'data-action-package-pending-copy' in html
    assert "--settings-action-package-live-marker-size" in html
    assert "--settings-action-package-live-marker-color" in html
    assert "--settings-action-package-live-marker-duration" in html
    for token in (
        "--live-marker-core-size",
        "--live-marker-inner-ring-size",
        "--live-marker-outer-ring-size",
        "--live-marker-ring-border-width",
        "--live-marker-inner-start-scale",
        "--live-marker-outer-start-scale",
        "--live-marker-duration",
        "--live-marker-stagger",
    ):
        assert token in html


def test_style_tokens_expose_the_investment_holdings_allocation_badge_contract() -> None:
    client = create_app().test_client()

    response = client.get("/settings/style-tokens")

    html = response.get_data(as_text=True)
    assert response.status_code == 200
    assert 'data-style-token-card="investment-holdings-allocation-badge"' in html
    assert "style-token-holdings-allocation-badge-demo" in html
    assert "--investment-holdings-allocation-badge-inline-size" in html
    assert "--investment-holdings-allocation-badge-glyph-width" in html
    assert "--investment-holdings-allocation-badge-radius" in html
    assert "--investment-holdings-allocation-badge-background-positive" in html
    assert "--investment-holdings-allocation-badge-background-negative" in html
    assert "--investment-holdings-allocation-badge-color" in html
    assert "--theme-muted-soft" in html
    assert "1.11%" in html
    assert "8.88%" in html


def test_allocation_badge_specimen_keeps_complete_numeric_values_until_shared_rendering() -> None:
    rows_source = (PROJECT_ROOT / "app/web/presentation/style_token_rows.py").read_text(
        encoding="utf-8"
    )
    template_source = (
        PROJECT_ROOT / "app/web/templates/settings/_style_tokens.html"
    ).read_text(encoding="utf-8")
    controller_source = (
        JAVASCRIPT_ROOT / "settings/style-token-controller.js"
    ).read_text(encoding="utf-8")
    html = create_app().test_client().get("/settings/style-tokens").get_data(
        as_text=True
    )

    for obsolete_key in (
        "amount_integer",
        "amount_fraction",
        "percent_integer",
        "percent_fraction",
    ):
        assert obsolete_key not in rows_source
        assert obsolete_key not in template_source
    assert rows_source.count('"label_value":') == 2
    assert "data-style-token-allocation-badge-value" in template_source
    assert "getNumericDisplayParts(value).forEach((part) => {" in controller_source
    assert "Array.from(part.text).forEach((glyph) => {" in controller_source
    assert 'element.setAttribute("aria-label", value);' in controller_source
    assert 'partElement.setAttribute("aria-hidden", "true");' in controller_source
    for value in (
        "22,032.02",
        "30.51%",
        "32,098.02",
        "44.44%",
        "72,224.12",
        "99.00%",
        "1.11",
        "1.11%",
        "8.88",
        "8.88%",
    ):
        assert f'data-numeric-display-value="{value}"' in html


def test_shared_pagination_interaction_color_is_tokenized_for_hover_and_focus() -> None:
    tokens = (
        PROJECT_ROOT / "app/web/static/assets/css/foundation/tokens.css"
    ).read_text(encoding="utf-8")
    settings_css = read_css_bundle(
        PROJECT_ROOT / "app/web/static/assets/css/views/settings.css"
    )
    rows_source = (PROJECT_ROOT / "app/web/presentation/style_token_rows.py").read_text(
        encoding="utf-8"
    )

    assert "--local-store-pagination-button-color: var(--theme-text);" in tokens
    assert (
        "--local-store-pagination-button-color-hover: var(--accent-text);" in tokens
    )
    interaction_selector = (
        ".local-store-page-button:not(.is-active):not(.local-store-page-placeholder)"
        ":is(:hover, :focus-visible) {"
    )
    interaction_rule = settings_css.split(interaction_selector, maxsplit=1)[1].split(
        "}", maxsplit=1
    )[0]
    assert "color: var(--local-store-pagination-button-color-hover);" in interaction_rule
    assert 'raw_token("--local-store-pagination-button-color"' in rows_source
    assert 'raw_token("--local-store-pagination-button-color-hover"' in rows_source


def test_style_token_shared_primitives_reuse_canonical_dom_and_macro_contracts() -> None:
    template_source = (
        PROJECT_ROOT / "app/web/templates/settings/_style_tokens.html"
    ).read_text(encoding="utf-8")
    rendered = create_app().test_client().get("/settings/style-tokens").get_data(
        as_text=True
    )

    assert "render_segmented_control(" in template_source
    assert 'class="segmented-control range-mode-shell"' in rendered
    assert 'data-option-count="3"' in rendered

    shell_index = rendered.index(
        "scrollable-data-table-shell local-store-pagination-host style-token-table-demo"
    )
    header_index = rendered.index("data-table-header", shell_index)
    scroll_index = rendered.index("data-table-scroll", header_index)
    body_index = rendered.index("data-table-body", scroll_index)
    pagination_index = rendered.index("data-style-token-table-pagination", body_index)
    assert shell_index < header_index < scroll_index < body_index < pagination_index
    assert "--scrollable-data-table-header-padding" in rendered
    assert "--scrollable-data-table-cell-padding" in rendered
    assert "--scrollable-data-table-scrollbar-gutter" in rendered

    tokens = (
        PROJECT_ROOT / "app/web/static/assets/css/foundation/tokens.css"
    ).read_text(encoding="utf-8")
    table_css = (
        PROJECT_ROOT / "app/web/static/assets/css/views/investment-tables.css"
    ).read_text(encoding="utf-8")
    rows_source = (PROJECT_ROOT / "app/web/presentation/style_token_rows.py").read_text(
        encoding="utf-8"
    )
    assert (
        "--scrollable-data-table-header-material: "
        "var(--frosted-glass-background);"
    ) in tokens
    assert '"--scrollable-data-table-header-material"' in rows_source
    header_color = "--scrollable-data-table-header-color"
    assert re.findall(rf"{header_color}:\s*([^;]+);", tokens) == ["var(--field-title-color)"]
    header_row = rendered.split(header_color, 1)[1].split("</tr>", 1)[0]
    assert "var(--field-title-color)" in header_row
    assert (
        table_css.count(
            "background: var(--scrollable-data-table-header-material);"
        )
        == 2
    )


def test_color_tokens_settings_expose_paired_light_dark_rows_and_local_override_script() -> None:
    client = create_app().test_client()

    response = client.get("/settings/color-tokens")

    html = response.get_data(as_text=True)
    assert response.status_code == 200
    assert 'data-color-token-layout' in html
    assert 'data-color-token-group="positive-green"' in html
    assert 'data-color-token-name="--theme-accent-positive" data-color-token-mode="light"' in html
    assert 'data-color-token-name="--theme-accent-positive" data-color-token-mode="dark"' in html
    assert 'data-color-token-name="--theme-success"' in html
    assert 'value="#16a34a"' in html
    assert 'value="#2fff9c"' in html
    assert 'assets/js/color-tokens.js' in html
    assert 'href="/settings/color-tokens"' in html


def test_holdings_allocation_badge_uses_the_active_theme_background_for_text() -> None:
    project_root = Path(__file__).resolve().parents[3]
    investment_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/investment.css"
    )
    badge_rule = investment_css.split(
        ".investment-holdings-allocation-badge {", maxsplit=1
    )[1].split("}", maxsplit=1)[0]

    assert "color: var(--theme-background);" in badge_rule
    assert "color: var(--investment-holdings-allocation-badge-color);" not in badge_rule


def test_neutral_holdings_badge_and_investment_hover_guides_share_soft_muted_gray() -> None:
    project_root = Path(__file__).resolve().parents[3]
    tokens_css = (
        project_root / "app/web/static/assets/css/foundation/tokens.css"
    ).read_text(encoding="utf-8")
    investment_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/investment.css"
    )
    investment_js = _read_javascript_sources(
        "investment.js",
        "investment/runtime/equity-chart.js",
    )
    stock_details_js = (
        project_root / "app/web/static/assets/js/investment/stock-details.js"
    ).read_text(encoding="utf-8")

    assert "--theme-muted-soft: color-mix(in srgb, var(--theme-muted) 72%, var(--theme-background));" in tokens_css
    neutral_rule = investment_css.split(
        ".investment-holdings-daily-pnl-badge.investment-holdings-daily-pnl-badge-neutral {",
        maxsplit=1,
    )[1].split("}", maxsplit=1)[0]
    assert "background: var(--theme-muted-soft);" in neutral_rule
    assert "color: var(--theme-background);" in neutral_rule
    assert "mutedSoft: computed.getPropertyValue(\"--theme-muted-soft\").trim()" in investment_js
    assert "ctx.strokeStyle = resolvedTheme.mutedSoft;" in investment_js
    assert "ctx.strokeStyle = resolvedTheme.mutedSoft;" in stock_details_js


def test_style_tokens_portfolio_orbit_uses_four_distinct_mega_cap_logos() -> None:
    client = create_app().test_client()

    response = client.get("/settings/style-tokens")

    html = response.get_data(as_text=True)
    assert response.status_code == 200
    for ticker in ("AAPL", "GOOGL", "NVDA", "MSFT"):
        assert f'data-ticker="{ticker}"' in html
        assert f'src="/market-store/logos/{ticker}.svg"' in html


def test_style_tokens_portfolio_orbit_centers_logos_on_their_segments() -> None:
    client = create_app().test_client()

    response = client.get("/settings/style-tokens")

    html = response.get_data(as_text=True)
    assert response.status_code == 200
    for ticker, start, end, midpoint in (
        ("AAPL", "0", "159.84", "79.92"),
        ("GOOGL", "161.04", "249.84", "205.44"),
        ("NVDA", "251.04", "322.08", "286.56"),
        ("MSFT", "323.28", "358.8", "341.04"),
    ):
        logo = f'data-ticker="{ticker}"'
        assert f'{logo} data-style-token-donut-angle="{midpoint}"' in html
        assert f'{logo} data-style-token-donut-angle="{midpoint}" data-style-token-donut-segment-start="{start}" data-style-token-donut-segment-end="{end}"' in html


def test_style_tokens_modal_title_reuses_the_waiting_notification_weight() -> None:
    project_root = Path(__file__).resolve().parents[3]
    trade_css = (
        project_root / "app/web/static/assets/css/views/trade.css"
    ).read_text(encoding="utf-8")

    workspace_css = (
        project_root / "app/web/static/assets/css/views/workspace.css"
    ).read_text(encoding="utf-8")
    modal_title_rule = workspace_css.split(
        ".workspace-modal-title {",
        maxsplit=1,
    )[1].split("}", maxsplit=1)[0]

    assert "font-weight: var(--font-weight-semibold);" in modal_title_rule
    assert ".style-token-modal-demo .workspace-modal-title {" not in trade_css


def test_style_tokens_notification_rows_expose_the_approved_material_variant() -> None:
    rows_source = (PROJECT_ROOT / "app/web/presentation/style_token_rows.py").read_text(
        encoding="utf-8"
    )
    modal_row = rows_source.split('"name": "Modal dialog",', maxsplit=1)[1]
    modal_row = modal_row.split('"related_styles":', maxsplit=1)[0]
    for suffix in ("background", "border", "shadow", "blur"):
        token = f"--frosted-glass-notice-{suffix}"
        assert f'raw_token("{token}", foundation_token_value("{token}"))' in modal_row
    banner_row = rows_source.split('"name": "Modal dialog banner message",', maxsplit=1)[1]
    assert '"target_id": style_token_id("Modal dialog")' in banner_row


def test_investment_ranges_reuse_the_investment_view_segmented_control_contract() -> None:
    project_root = Path(__file__).resolve().parents[3]
    investment_js = _read_javascript_sources(
        "investment/runtime/config.js",
        "investment/runtime/range-transfer.js",
    )
    investment_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/investment.css"
    )

    assert (
        "'segmented-control--compact investment-view-segmented "
        "investment-stock-details-range-segmented'"
    ) in investment_js
    assert "<span>${option.label}</span>" in investment_js
    assert "investment-stock-details-range-label" not in investment_js
    assert ".investment-stock-details-range-segmented {" not in investment_css
    assert ".investment-stock-details-range-shell > .segmented-control" in investment_css
    assert "pointer-events: auto" in investment_css


def test_blue_pill_variants_reuse_the_segmented_thumb_background_token() -> None:
    project_root = Path(__file__).resolve().parents[3]
    forms_css = (
        project_root / "app/web/static/assets/css/components/forms.css"
    ).read_text(encoding="utf-8")
    workspace_css = (
        project_root / "app/web/static/assets/css/views/workspace.css"
    ).read_text(encoding="utf-8")
    trade_css = (
        project_root / "app/web/static/assets/css/views/trade.css"
    ).read_text(encoding="utf-8")
    investment_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/investment.css"
    )

    assert "background: var(--mode-switch-thumb-background);" in forms_css
    switch_rule = workspace_css.split(
        ".ios-switch-shell input:checked + .ios-switch-slider {", 1
    )[1].split("}", 1)[0]
    trade_detail_rule = trade_css.split(
        ".trade-detail-shell::before {", 1
    )[1].split("}", 1)[0]
    live_buy_rule = investment_css.split(
        '.live-trading-side-segmented[data-active="buy"]::before {', 1
    )[1].split("}", 1)[0]

    assert "background: var(--switch-track-background-checked);" in switch_rule
    for rule in (trade_detail_rule, live_buy_rule):
        assert "background: var(--mode-switch-thumb-background);" in rule
    assert "background: #0055cc;" not in live_buy_rule


def test_investment_import_modal_uses_page_blur_and_standard_action_package() -> None:
    project_root = Path(__file__).resolve().parents[3]
    investment_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/investment.css"
    )
    client = create_app().test_client()

    response = client.get("/trade/investment")
    html = response.get_data(as_text=True)

    assert response.status_code == 200
    assert 'id="investment_form"' in html
    assert 'data-card-shadow="false"' in html
    assert 'class="investment-import-stack" data-layout-role="content-scrollport"' in html
    assert 'id="investment_import_close_button"' in html
    assert 'aria-hidden="true">➋</span>' in html
    assert 'aria-hidden="true">➌</span>' in html
    assert 'class="settings-action-package settings-callout-card-primary investment-import-action-package"' in html
    assert 'class="settings-action-package-copy settings-callout-text"' in html
    assert '<p class="settings-service-name">Investment import</p>' in html
    assert '.investment-import-form[data-card-shadow="true"] {' in investment_css
    assert '.investment-import-form[data-card-shadow="false"] {' in investment_css
    assert "--investment-import-bridge-shadow: none;" in investment_css
    assert "--investment-import-action-package-shadow" not in investment_css
    assert ".investment-import-close-icon" in investment_css
    assert "body.is-investment-import-modal-open #toggle_form_button" in investment_css
    assert "body.is-investment-import-modal-open #sidebar_toggle" in investment_css
    assert "body.is-investment-import-modal-open #investment_section_resizer" in investment_css
    assert "body.is-investment-import-modal-open #global_quick_actions" in investment_css
    assert "position: sticky;" in investment_css
    assert "pointer-events: none;" in investment_css
    assert "border-radius: var(--radius-soft);" in investment_css
    assert "inset: 0;" in investment_css
    assert "backdrop-filter: saturate(84%) blur(18px);" in investment_css
    assert "body.is-investment-import-modal-open" in investment_css
    assert ".investment-import-calibration-table" not in investment_css
    assert "width: min(780px, calc(100vw - (var(--page-edge-pad) * 2)));" in investment_css
    assert ".investment-import-method-segmented[data-segmented-pill=\"measured\"]::before" in investment_css


def test_investment_table_header_is_interactive_and_body_is_measurable() -> None:
    client = create_app().test_client()

    response = client.get("/trade/investment")

    html = response.get_data(as_text=True)
    assert response.status_code == 200
    assert "data-table-interactive-header" in html
    assert 'aria-label="Side"' in html
    assert '<th aria-label="Side" data-markdown-export-label="Type">Type</th>' in html
    assert "data-table-body" in html
    assert 'aria-hidden="true"' not in html.split("investment-ledger-table", 1)[1].split("</table>", 1)[0]


def test_interactive_table_header_retains_standard_frosted_material() -> None:
    project_root = Path(__file__).resolve().parents[3]
    investment_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/investment.css"
    )
    investment_js = _read_javascript_sources(
        "investment/runtime/export-history.js",
    )

    header_rule = investment_css.split(
        ".scrollable-data-table-shell > .scrollable-data-table[data-table-header],",
        1,
    )[1].split("}", 1)[0]
    assert "background: var(--scrollable-data-table-header-material);" in header_rule
    assert "backdrop-filter: var(--frosted-glass-blur);" in header_rule
    assert "border: var(--frosted-glass-border);" in header_rule
    assert "[data-table-header], table[aria-hidden=\"true\"]" in investment_js


def test_scrollable_table_headers_allow_standard_line_wrapping() -> None:
    project_root = Path(__file__).resolve().parents[3]
    investment_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/investment.css"
    )
    trade_css = (
        project_root / "app/web/static/assets/css/views/trade.css"
    ).read_text(encoding="utf-8")

    shared_header_rule = investment_css.split(
        ".scrollable-data-table thead th {",
        1,
    )[1].split("}", 1)[0]
    backtest_header_rule = trade_css.split(
        ".backtest-history-table-shell .backtest-history-table thead th {",
        1,
    )[1].split("}", 1)[0]

    for rule in (shared_header_rule, backtest_header_rule):
        assert "white-space: normal" in rule
        assert "overflow-wrap: break-word" in rule
        assert "word-break: normal" in rule


def test_transaction_date_time_and_backtest_ticker_alignment_contracts() -> None:
    project_root = Path(__file__).resolve().parents[3]
    trade_css = (
        project_root / "app/web/static/assets/css/views/trade.css"
    ).read_text(encoding="utf-8")

    date_time_rule = trade_css.split(
        ".trade-transactions-date {",
        1,
    )[1].split("}", 1)[0]
    backtest_ticker_rule = trade_css.split(
        ".backtest-history-table tbody .trade-transactions-ticker {",
        1,
    )[1].split("}", 1)[0]

    assert "text-align: center !important;" in date_time_rule
    assert "text-align: center !important;" in backtest_ticker_rule


def test_investment_holdings_body_omits_vertical_cell_borders() -> None:
    project_root = Path(__file__).resolve().parents[3]
    investment_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/investment.css"
    )

    holdings_body_rule = investment_css.split(
        ".investment-holdings-table tbody td+td {",
        1,
    )[1].split("}", 1)[0]
    assert "border-left: 0;" in holdings_body_rule
    assert "var(--frosted-glass-border)" not in holdings_body_rule


def test_investment_type_filter_uses_progressive_disclosure() -> None:
    project_root = Path(__file__).resolve().parents[3]
    investment_css = read_css_bundle(
        project_root / "app/web/static/assets/css/views/investment.css"
    )
    investment_js = _read_javascript_sources(
        "investment/runtime/binding-pagination.js",
    )

    assert 'investment-side-filter-default-label" aria-hidden="true">Type<' in investment_js
    assert 'aria-label="Type filter: ${selectedLabel}"' in investment_js
    side_header_rule = investment_css.split(
        ".investment-history-side-filter-header {",
        1,
    )[1].split("}", 1)[0]
    default_label_rule = investment_css.split(
        ".investment-side-filter-default-label {",
        1,
    )[1].split("}", 1)[0]
    side_filter_rule = investment_css.split(
        ".investment-side-filter-field {",
        1,
    )[1].split("}", 1)[0]

    assert "padding: var(--scrollable-data-table-header-padding);" in side_header_rule
    assert "vertical-align: top;" in side_header_rule
    assert "position: static;" in default_label_rule
    assert "font: inherit;" in default_label_rule
    assert "text-align: inherit;" in default_label_rule
    assert "position: absolute;" in side_filter_rule
    assert ".investment-history-side-filter-header:hover .investment-side-filter-field" in investment_css
    assert ".investment-history-side-filter-header:focus-within .investment-side-filter-field" in investment_css


def test_investment_compact_filters_share_the_type_hover_contract() -> None:
    project_root = Path(__file__).resolve().parents[3]
    tables_css = (
        project_root / "app/web/static/assets/css/components/tables.css"
    ).read_text(encoding="utf-8")
    investment_js = _read_javascript_sources(
        "investment/runtime/binding-pagination.js",
        "investment/runtime/import-workflows.js",
    )

    assert "scrollable-data-table-filter-header" in investment_js
    assert "scrollable-data-table-filter-default-label" in investment_js
    assert "scrollable-data-table-filter-field" in investment_js
    assert "scrollable-data-table-filter-trigger" in investment_js
    assert ".scrollable-data-table-filter-header:hover .scrollable-data-table-filter-field" in tables_css
    assert ".scrollable-data-table-filter-header:focus-within .scrollable-data-table-filter-field" in tables_css
    assert ".scrollable-data-table-filter-header:hover .scrollable-data-table-filter-default-label" in tables_css
    assert ".scrollable-data-table-filter-trigger" in tables_css
    assert "font: inherit;" in tables_css.split(
        ".scrollable-data-table-filter-trigger {",
        1,
    )[1].split("}", 1)[0]
    assert ".scrollable-data-table-filter-trigger .trade-strategy-trigger-label" in tables_css
    assert "justify-content: center;" in tables_css.split(
        ".scrollable-data-table-filter-trigger .trade-strategy-trigger-label {",
        1,
    )[1].split("}", 1)[0]
    assert "font-size: var(--font-tooltip);" not in tables_css.split(
        ".scrollable-data-table-filter-trigger {",
        1,
    )[1].split("}", 1)[0]


def test_style_tokens_render_the_interactive_standard_table_filter_demo() -> None:
    client = create_app().test_client()

    response = client.get("/settings/style-tokens")

    html = response.get_data(as_text=True)
    assert response.status_code == 200
    assert 'data-style-token-card="scrollable-table"' in html
    assert '<p class="style-token-title">Scrollable table</p>' in html
    assert "scrollable data table" not in html.casefold()
    assert 'data-style-token-table-filter-demo' in html
    assert 'data-table-interactive-header' in html
    assert 'data-style-token-table-filter-trigger' in html
    assert 'data-style-token-table-filter-option="buy"' in html
    assert 'data-style-token-table-filter-summary' in html
    assert 'local-store-pagination-host style-token-table-demo' in html
    assert 'data-style-token-table-page-size="6"' in html
    assert 'data-style-token-table-pagination' in html
    assert 'data-table-header' in html
    assert 'data-table-body' in html
    assert html.count('data-style-token-table-demo-row') == 12
