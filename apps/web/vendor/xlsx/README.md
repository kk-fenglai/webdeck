# xlsx (SheetJS) 0.20.3

The library that reads uploaded spreadsheets. Its author no longer publishes new versions on npm, so the package is kept here exactly as published.

- Source: https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz
- License: Apache-2.0, see `LICENSE` (the copy inside the package)
- sha256: `8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8`
- sha512: `a0b0eade3c3b01c2ea2961f60210a9553665f267fa5f661178ff8d7a1d12254cd5fc1759623b61f78b46e6da22301d4f3eb62dc4e09f6a850292fb6e1fedc024`

`lib/vendored-xlsx.test.ts` reads the version and the sums from this file. It fails when the package, the lock file or the installed copy is anything else.

## Watching for new versions

`npm audit` does not look at a package that is kept in the repository. Once a month, the maintainer looks at both:

- https://cdn.sheetjs.com/advisories/ for the author's own notices
- https://github.com/advisories?query=xlsx for notices on GitHub

## Changing the version

1. Download the new package from https://cdn.sheetjs.com into an empty folder and look at its contents. Do not run its scripts.
2. Replace the `.tgz` and `LICENSE` here, and the version, address and sums above.
3. Point `xlsx` in `apps/web/package.json` at the new file and run `npm install`.
4. Read the same spreadsheets with the old and the new version and compare every cell before merging.
