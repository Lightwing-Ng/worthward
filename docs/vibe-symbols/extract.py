"""Verify a project's Vibe subset or extract one symbol from a local manual.

Code version: v1.2.0
"""

import argparse
import csv
import hashlib
import io
import json
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCES = {
    "93dd222c86e0515634ea454b08e6f2e5800e6f0a39bd95eac9cc46bc89d433a4": "catalog.tsv",
    "501465901745c842e2170de0398d240cc31734ec047a7b1fa0e5692c21d8a191": "index.tsv",
    "9a0ee22902b7e6f93ff13c130b54a84dcd25af99088c9a0157f1bbbd4729c673": "index.tsv",
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify(source, symbol=None):
    """Check only the entries for this project in the selected edition."""
    raw = source.read_bytes()
    table = SOURCES.get(digest(raw))
    if not table:
        raise ValueError("Unknown manual or checksum mismatch.")
    if raw.startswith(b"%PDF"):
        from pypdf import PdfReader

        raw = PdfReader(io.BytesIO(raw)).attachments["svg-library.zip"][0]

    with (HERE / table).open(encoding="utf-8", newline="") as stream:
        rows = {row["id"]: row for row in csv.DictReader(stream, delimiter="\t")}
    if symbol is not None:
        if symbol not in rows:
            raise ValueError(f"Choose an ID from {table} for this project.")
        if rows[symbol].get("apple_specific_alternative", "-") != "-":
            raise ValueError("Apple-specific symbol. Review the catalog alternative.")

    with zipfile.ZipFile(io.BytesIO(raw)) as library:
        manifest = json.loads(library.read("manifest.json"))
        for key, row in rows.items():
            file = f"{key}.svg"
            item = manifest["items"].get(key)
            if (
                not item
                or item["file"] != file
                or item["symbol"] != row["symbol"]
                or item["sha256"] != row["sha256"]
                or digest(library.read(file)) != row["sha256"]
            ):
                raise ValueError(f"Catalog mismatch for {key}.")
        if symbol is not None:
            return library.read(f"{symbol}.svg"), rows[symbol]
        print(f"Verified {len(rows)} project symbols from Vibe {manifest['edition']}.")
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Original PDF or reserve ZIP")
    parser.add_argument("symbol", nargs="?", help="Project catalog ID")
    parser.add_argument("--out", type=Path, help="New directory outside the checkout")
    args = parser.parse_args()
    if (args.symbol is None) != (args.out is None):
        parser.error("Supply both the ID and --out to extract one symbol.")
    try:
        if args.out and args.out.resolve().is_relative_to(HERE.parents[1]):
            raise ValueError("Choose a directory outside this checkout.")
        result = verify(args.source, args.symbol)
        if result:
            svg, row = result
            args.out.mkdir(mode=0o700, parents=True, exist_ok=False)
            (args.out / f"{args.symbol}.svg").write_bytes(svg)
            (args.out / f"{args.symbol}.json").write_text(
                json.dumps(row, indent=2) + "\n", encoding="utf-8"
            )
            print(f"Extracted {args.symbol} and its project metadata.")
    except (ValueError, OSError, ImportError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
