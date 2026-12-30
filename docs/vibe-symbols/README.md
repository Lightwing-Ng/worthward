# Worthward symbol reference

Documentation version: `v1.2.0` · 30 Dec 2026

Start with the [42 controls](control-index.tsv). Look up an asset in the
[141 existing symbols](catalog.tsv) or compare [30 design candidates](index.tsv).
The `style_token` column maps 26 entries to Settings → Style tokens.
A dash means there is no project-specific entry in that field.

| Control | Choice | Candidate IDs |
| --- | --- | --- |
| D31 Market metric | Distinguish delayed, last available, closed and missing quotes. Only live quotes can pulse. | X041–X044 |
| D39 Broker import | Separate card data, a mixed capture warning and a statement. | X051, X053, X085 |
| D55 Rewards breakdown | Keep rewards and repayments distinct from purchases. | X052, X083 |
| D65 Export and share | Pair Reveal with the existing P05 mask. | X008 |

The [35 source references](evidence.tsv) point to the UI contexts for these
candidates at commit `57c08674f314a2d8cf3e3260a9a55474cc117d17`.
X005, X006 and X011 describe standalone verification and availability
states in Settings. A reference identifies the reason for a design choice.
It does not establish that a candidate is already rendered. Line numbers
start at one. The hash covers the UTF-8 source line after trimming surrounding
whitespace.

Six original IDs refer to Apple-specific products or features. Review
`apple_specific_alternative` for generic options. The
[production asset catalog](../../app/web/static/images/SF_SYMBOLS.md)
still governs exports and the trading reserve. No runtime SVG changes here.

## Use the reference offline

The tables work without a manual. Page numbers for controls and existing
symbols refer to Vibe Controls v1.1.0. X numbers refer to the Vibe Symbol
Reserve v1.2.0 supplement. IDs retain their original numbers, including gaps
and suffixes. The catalog covers existing files, embedded CSS glyphs and
reserved assets. Presence alone does not imply use.

If you already have the local manuals, run [extract.py](extract.py) from
this directory. Set `MANUALS` to their directory first. PDF input requires
`pypdf`. The standalone supplement ZIP works with the Python standard library.

```sh
python3 extract.py "$MANUALS/Vibe-Controls-Letter-v1.1.0.pdf"
python3 extract.py "$MANUALS/Vibe-Symbol-Reserve-Letter-v1.2.0.pdf"
python3 extract.py "$MANUALS/Vibe-Symbol-Reserve-v1.2.0.zip" X034 --out "$MANUALS/page-ranges"
```

The first two commands check the source checksum and every project symbol in
that edition. The last command writes one SVG and a JSON copy of its project
row into a new directory outside the checkout. The tool rejects IDs outside
this project and entries with an Apple-specific alternative, including
`text-only`. Keep the manuals, archives and extractions local.

## Source and usage

The reserve uses monochrome paths derived from Apple SF Symbols 27.3
(build 157), Regular Large at 20 pt. The platform columns describe native
monochrome availability. The original audit verified the command-line tool
and a separate framework individually. An additional framework prevented
verification of the full application bundle.

For permitted Apple UI design work, review the applicable license and
[Apple's symbol guidance](https://developer.apple.com/design/human-interface-guidelines/sf-symbols/).
This index grants no rights to publish glyphs or use them across platforms.
Do not use symbols as app icons, logos or trademarks.
