"""Extract layout-preserving text from statement PDFs through Poppler.

Code version: v1.0.0
"""

import subprocess


def extract_statement_pdf_text(pdf_bytes: bytes, broker_label: str) -> str:
    if not pdf_bytes:
        raise ValueError(f"The uploaded {broker_label} statement PDF is empty.")

    try:
        result = subprocess.run(
            ["pdftotext", "-layout", "-", "-"],
            input=pdf_bytes,
            capture_output=True,
            check=False,
            timeout=30,
        )
    except subprocess.TimeoutExpired as exc:
        raise ValueError(f"Text extraction for the {broker_label} statement PDF timed out.") from exc
    except OSError as exc:
        raise ValueError(
            f"Could not run pdftotext for the {broker_label} statement PDF. "
            "Make sure a working Poppler installation is available."
        ) from exc
    if result.returncode != 0:
        raise ValueError(f"Could not extract text from the {broker_label} statement PDF.")

    text = result.stdout.decode("utf-8")
    if not text.strip():
        raise ValueError(f"The uploaded {broker_label} statement PDF contains no extractable text.")
    return text
