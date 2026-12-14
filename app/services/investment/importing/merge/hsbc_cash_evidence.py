"""Preserve the physical identity of each HSBC cash posting during a merge.

Code version: v1.0.0
"""

from __future__ import annotations

from typing import Any

from app.services.investment.importing.support import _normalize_text


def statement_priority(record: dict[str, Any]) -> int:
    """Prefer a specific payment classification when two PDF postings match."""
    return {
        "deposit": 1,
        "withdrawal": 1,
        "credit_interest": 2,
        "debit_interest": 2,
        "dividend": 3,
        "kol_reward": 3,
        "cash_reward": 3,
    }.get(_normalize_text(record.get("type")).lower(), 0)


def _keep_hsbc_cash_sequence(source: dict[str, Any], preferred: dict[str, Any]) -> None:
    """Keep identity, order, and balance on the same producer's row."""
    for field in (
        "file_kind",
        "source_format",
        "source_filename",
        "source_file_sha256",
        "source_sequence_sha256",
        "row_number",
        "ledger_sequence",
        "ledger_sequence_order",
        "source_sequence_direction",
        "statement_period",
        "balance_after_raw",
        "cash_balance_scope",
        "cash_balance_authoritative",
        "statement_pdf_source_row_number",
        "statement_pdf_source_sha256",
    ):
        if field in preferred:
            source[field] = preferred[field]
        else:
            source.pop(field, None)


def preserve_reimport_sequence(
    merged: dict[str, Any], current: dict[str, Any], incoming: dict[str, Any]
) -> None:
    """Prevent an old unbound paste from renumbering an identified page."""

    def digest(source: dict[str, Any]) -> str:
        return _normalize_text(
            source.get("source_sequence_sha256") or source.get("source_file_sha256")
        )

    preferred = current if digest(current) and not digest(incoming) else incoming
    _keep_hsbc_cash_sequence(merged, preferred)


def add_statement_corroboration(
    source: dict[str, Any], preferred: dict[str, Any], statement: dict[str, Any]
) -> None:
    """A corroborating statement supplies evidence but owns no pasted row numbers."""
    if _normalize_text(statement.get("source_format")) != "statement_pdf":
        return
    _keep_hsbc_cash_sequence(source, preferred)
    source["statement_pdf_source_filename"] = statement.get("source_filename")
    digest = statement.get("source_file_sha256") or statement.get(
        "source_sequence_sha256"
    )
    if digest:
        source["statement_pdf_corroboration_sha256"] = digest
        if not _normalize_text(source.get("statement_pdf_source_row_number")):
            source.pop("statement_pdf_source_sha256", None)
    source["statement_pdf_statement_period"] = statement.get("statement_period")
    source["statement_pdf_balance_after_raw"] = statement.get("balance_after_raw")
