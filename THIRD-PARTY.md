# Third-party content

The license in [LICENSE](LICENSE) and the permission in [LICENSE-PAGES.md](LICENSE-PAGES.md) cover what is ours. What is listed here belongs to others and stays under its own license.

## In this repository

| What | License | Where |
| --- | --- | --- |
| [frontend-slides](https://github.com/zarazhangrui/frontend-slides), the design method | MIT, © 2025 Zara Zhang | `themes/README.md`; notice in `themes/NOTICE` |
| [beautiful-html-templates](https://github.com/zarazhangrui/beautiful-html-templates), adapted into 8 themes: Emerald Editorial, Signal, Monochrome, Blue Professional, Cobalt Grid, Cartesian, Biennale Yellow, Vellum | MIT, © 2026 Zara Zhang | `themes/<name>/`; notice in `themes/NOTICE` |
| [SheetJS](https://sheetjs.com) xlsx 0.20.3 | Apache-2.0 | `apps/web/vendor/xlsx/`, with its `LICENSE` |

Pages made with one of the 8 themes carry its styles, and with them a line that names the copyright holder and the source.

## Source not recorded

The source of these two files was not recorded. They are not part of what we license to you.

| What | Where |
| --- | --- |
| The picture of the hands on the home page | `apps/web/public/landing/hands.webp` |
| The site icon | `apps/web/app/favicon.ico` |

## Loaded from elsewhere

| What | License | How it is used |
| --- | --- | --- |
| Noto Sans SC, Noto Serif SC | OFL-1.1 | npm packages, embedded in exported PDFs. The OFL does not extend to documents made with a font. |
| The fonts of the themes: Archivo, Be Vietnam Pro, Bodoni Moda, Cormorant Garamond, Courier Prime, DM Mono, DM Sans, Geist, Hanken Grotesk, IBM Plex Mono, Instrument Sans, Instrument Serif, JetBrains Mono, Jost, LXGW WenKai TC, Lora, Manrope, Newsreader, Noto Sans SC, Noto Serif SC, Playfair Display, Schibsted Grotesk, Source Serif 4 | OFL-1.1 | Pages refer to them by address, and the reader's browser loads them from Google Fonts |
| Inter, Space Grotesk | OFL-1.1 | Fonts of the site itself, downloaded when it is built |
| Photos on the home page and in `examples/proposal-demo.html` | [Unsplash License](https://unsplash.com/license) | Referred to by address |

## npm packages

`package-lock.json` names every package with its version and license. They are installed by npm, not copied into this repository. Most are MIT, ISC, BSD or Apache-2.0. The others:

- LGPL-3.0-or-later: the libvips builds of sharp.
- MIT or GPL-3.0: jszip, used under MIT.
- MIT and Zlib: pako.
- 0BSD, Unlicense, MIT-0, CC-BY-4.0: tslib, fast-sha256, postal-mime, caniuse-lite.
- For development only: lightningcss and axe-core (MPL-2.0), minimatch (BlueOak-1.0.0), argparse (Python-2.0), language-subtag-registry (CC0-1.0).
