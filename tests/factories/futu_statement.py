"""Generate self-contained, text-extractable Futu HK statement fixtures.

Code version: v1.0.0
"""

from pathlib import Path


def _stream(content: str) -> bytes:
    return f"<< /Length {len(content)} >>\nstream\n{content}\nendstream".encode("ascii")


def _statement_pdf(rows: list[str]) -> bytes:
    # Explicit Unicode mappings keep Chinese labels independent of host fonts
    # and optional Poppler CMap packages. The page contains only fixture text.
    characters = sorted(set("".join(rows)))
    mappings = "\n".join(f"<{ord(c):04X}> <{ord(c):04X}>" for c in characters)
    cmap = _stream(
        "/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n"
        "/CMapName /Fixture def /CMapType 2 def\n"
        "1 begincodespacerange <0000> <FFFF> endcodespacerange\n"
        f"{len(characters)} beginbfchar\n{mappings}\nendbfchar\n"
        "endcmap CMapName currentdict /CMap defineresource pop end end"
    )
    lines = "\n".join(f"<{row.encode('utf-16-be').hex()}> Tj T*" for row in rows)
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >>",
        b"<< /Type /Font /Subtype /Type0 /BaseFont /Fixture /Encoding /Identity-H "
        b"/DescendantFonts [5 0 R] /ToUnicode 6 0 R >>",
        b"<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Fixture /DW 600 "
        b"/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> >>",
        cmap,
        _stream(f"BT /F1 10 Tf 40 780 Td 16 TL\n{lines}\nET"),
    ]
    data = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data.extend(f"{number} 0 obj\n".encode() + obj + b"\nendobj\n")
    xref = len(data)
    size = len(objects) + 1
    data.extend(f"xref\n0 {size}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        data.extend(f"{offset:010d} 00000 n \n".encode())
    data.extend(f"trailer << /Size {size} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return bytes(data)


def futu_monthly_statements(directory: Path, account: str) -> list[Path]:
    """Fund three purchases in February, then pay a dividend and sell two lots in March."""
    months = {
        "02": [
            "資金進出",
            "In 2023/02/01 1,000.00 2023/02/01 1001 TRANSFER FROM HK STOCKS ACCOUNT",
            "股票訂單",
            "買入 訂單合計 1002 MSFT(Microsoft) 2023/02/02 2 200.00 400.00 -401.00",
            "買入 訂單合計 1003 SPLG(ETF) 2023/02/03 3 40.00 120.00 -121.00",
            "買入 訂單合計 1004 TSM(ADR) 2023/02/06 1 90.00 90.00 -91.00",
        ],
        "03": [
            "資金進出",
            "In 2023/03/09 1.50 2023/03/09 2001 MSFT 2 SHARES DIVIDEND",
            "股票訂單",
            "賣出 訂單合計 2002 MSFT(Microsoft) 2023/03/13 2 210.00 420.00 419.00",
            "賣出 訂單合計 2003 SPLG(ETF) 2023/03/14 3 45.00 135.00 134.00",
        ],
    }
    paths = []
    for month, rows in months.items():
        path = directory / f"{account}-2-2023{month}-fixture.pdf"
        path.write_bytes(_statement_pdf([f"美股保證金賬戶月結單（2023年{month}月）", f"賬戶號碼：{account}", *rows]))
        paths.append(path)
    return paths
