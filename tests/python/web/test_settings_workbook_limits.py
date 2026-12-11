"""Exercise language workbook limits using in-memory workbooks.

Code version: v1.0.0
"""

from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile

from openpyxl import Workbook
import pytest

from app.web.runtime_domains import pages_settings


def _language_workbook(*, last_row=2):
    workbook = Workbook()
    try:
        worksheet = workbook.active
        worksheet.append(["ID", "English", "繁體中文（香港）", "简体中文（中国大陆）"])
        worksheet.cell(row=last_row, column=2, value="Sample")
        worksheet.cell(row=last_row, column=3, value="樣本")
        worksheet.cell(row=last_row, column=4, value="样本")
        output = BytesIO()
        workbook.save(output)
        return output.getvalue()
    finally:
        workbook.close()


def test_reads_valid_translation_rows():
    assert pages_settings._language_rows_from_xlsx_bytes(_language_workbook()) == [
        {"en": "Sample", "zh_hant_hk": "樣本", "zh_hans_cn": "样本"},
    ]


def test_rejects_sparse_sheet_beyond_row_limit(monkeypatch):
    monkeypatch.setattr(pages_settings, "_LANGUAGE_XLSX_MAX_ROWS", 2)
    with pytest.raises(ValueError, match="row limit"):
        pages_settings._language_rows_from_xlsx_bytes(_language_workbook(last_row=4))


def test_rejects_high_ratio_workbook_entry_before_loading(monkeypatch):
    output = BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("xl/workbook.xml", " " * (1024 * 1024 + 1))
    monkeypatch.setattr(
        pages_settings, "load_workbook", lambda **kwargs: pytest.fail("workbook was opened")
    )
    with pytest.raises(ValueError, match="compression ratio"):
        pages_settings._language_rows_from_xlsx_bytes(output.getvalue())


def test_rejects_invalid_worksheet_xml():
    output = BytesIO()
    with (
        ZipFile(BytesIO(_language_workbook())) as original,
        ZipFile(output, "w", compression=ZIP_DEFLATED) as archive,
    ):
        for name in original.namelist():
            payload = b"<worksheet" if name == "xl/worksheets/sheet1.xml" else original.read(name)
            archive.writestr(name, payload)
    with pytest.raises(ValueError, match="invalid workbook data"):
        pages_settings._language_rows_from_xlsx_bytes(output.getvalue())
