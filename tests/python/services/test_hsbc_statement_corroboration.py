"""HSBC statement corroboration and independent source ordering.

Code version: v1.0.0
"""

from copy import deepcopy

import pytest

from app.services.investment.importing.merge import identity


PDF_DIGEST = "a" * 64
PASTE_DIGEST = "b" * 64


def _record(**source):
    return {
        "broker": "hsbc",
        "account": "TEST-HSBC",
        "date": "2026-01-02",
        "type": "deposit",
        "description": "CREDIT",
        "currency": "HKD",
        "net_amount_raw": "10.00",
        "source": {
            "file_kind": "hsbc_multi_currency_cash_account_text",
            "account_number": "TEST-HSBC",
            "account_type": "HKD Savings",
            "row_number": 2,
            "ledger_sequence": 2,
            "balance_after_raw": "30.00",
            **source,
        },
    }


@pytest.mark.parametrize("pdf_first", [True, False])
@pytest.mark.parametrize("has_paste_digest", [True, False])
def test_statement_supplement_does_not_donate_its_identity(
    pdf_first, has_paste_digest
):
    pdf = _record(
        file_kind="hsbc_statement_cash",
        source_format="statement_pdf",
        source_filename="statement.pdf",
        source_file_sha256=PDF_DIGEST,
        source_sequence_sha256=PDF_DIGEST,
        statement_period="2026-01",
        statement_date="2026-01-10",
        row_number=9,
        ledger_sequence=9,
        balance_after_raw="40.00",
    )
    paste = _record()
    if has_paste_digest:
        paste["source"]["source_sequence_sha256"] = PASTE_DIGEST
    original = deepcopy((pdf, paste))
    inputs = (pdf, paste) if pdf_first else (paste, pdf)
    merged = identity._merge_transaction_records(*inputs)
    assert (pdf, paste) == original
    source = merged["source"]
    assert source["row_number"] == source["ledger_sequence"] == 2
    assert source["file_kind"] == "hsbc_multi_currency_cash_account_text"
    assert source["balance_after_raw"] == "30.00"
    assert source["statement_pdf_balance_after_raw"] == "40.00"
    assert source["statement_pdf_corroboration_sha256"] == PDF_DIGEST
    assert source["statement_pdf_statement_period"] == "2026-01"
    assert source["statement_date"] == "2026-01-10"
    assert source.get("source_sequence_sha256") == (
        PASTE_DIGEST if has_paste_digest else None
    )
    assert "source_file_sha256" not in source
    assert "statement_pdf_source_sha256" not in source
    assert "statement_pdf_source_row_number" not in source
    assert identity._merge_transaction_records(merged, pdf)["source"] == source


def test_legacy_corroboration_moves_on_reimport_even_without_paste_digest():
    legacy = _record(
        statement_pdf_source_sha256=PDF_DIGEST,
        statement_pdf_statement_period="2026-01",
        statement_pdf_balance_after_raw="30.00",
    )
    source = identity._merge_transaction_records(legacy, _record())["source"]
    assert source["statement_pdf_corroboration_sha256"] == PDF_DIGEST
    assert "statement_pdf_source_sha256" not in source
    assert "source_sequence_sha256" not in source
    assert legacy["source"]["statement_pdf_source_sha256"] == PDF_DIGEST


def test_real_statement_identity_is_preserved():
    pdf = _record(
        file_kind="hsbc_statement_cash",
        source_format="statement_pdf",
        source_file_sha256=PDF_DIGEST,
        source_sequence_sha256=PDF_DIGEST,
        statement_pdf_source_sha256=PDF_DIGEST,
        statement_pdf_source_row_number=2,
    )
    source = identity._merge_transaction_records(pdf, deepcopy(pdf))["source"]
    assert source["statement_pdf_source_sha256"] == PDF_DIGEST
    assert source["statement_pdf_source_row_number"] == 2
    assert "statement_pdf_corroboration_sha256" not in source


@pytest.mark.parametrize("legacy_first", [True, False])
def test_weak_paste_cannot_renumber_an_identified_page(legacy_first):
    legacy = _record(
        statement_pdf_source_sha256=PDF_DIGEST,
        statement_pdf_statement_period="2026-01",
        statement_pdf_balance_after_raw="30.00",
    )
    identified = _record(
        row_number=17,
        ledger_sequence=17,
        source_sequence_sha256=PASTE_DIGEST,
        source_file_sha256=PASTE_DIGEST,
        source_filename="cash.txt",
    )
    inputs = (legacy, identified) if legacy_first else (identified, legacy)
    source = identity._merge_transaction_records(*inputs)["source"]
    assert source["statement_pdf_corroboration_sha256"] == PDF_DIGEST
    assert "statement_pdf_source_sha256" not in source
    assert source["source_sequence_sha256"] == source["source_file_sha256"] == PASTE_DIGEST
    assert source["source_filename"] == "cash.txt"
    assert source["row_number"] == source["ledger_sequence"] == 17
