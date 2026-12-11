"""Read split CSS ownership bundles for static contract tests.

Code version: v1.0.2
"""

from __future__ import annotations

from pathlib import Path


CSS_BUNDLE_MEMBERS = {
    "investment.css": (
        "investment-live-trading.css",
        "investment.css",
        "investment-tables.css",
    ),
    "settings.css": ("settings.css", "settings-sections.css"),
}


def read_css_bundle(path: Path, *, encoding: str = "utf-8") -> str:
    """Read a split stylesheet bundle in manifest order."""
    names = CSS_BUNDLE_MEMBERS.get(path.name, (path.name,))
    return "\n".join(path.with_name(name).read_text(encoding=encoding) for name in names)
