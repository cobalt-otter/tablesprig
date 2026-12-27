# Third-party notices

The npm archive has no runtime npm dependencies. The workbench includes the
TableSprig core, original UI code, original SVG artwork and synthetic examples.
It loads system fonts. No third-party fonts, datasets, icons, hosted scripts or
analytics are distributed with the workbench.

The SQLite adapter requires the user's own Node.js runtime and its built-in
`node:sqlite` module. Neither Node.js nor SQLite is redistributed here.

## Development tools

These packages are used for builds or tests and excluded from the release archive.
Their respective licenses are available with installed copies.

| Package | Purpose | License |
| --- | --- | --- |
| TypeScript | Type checking and JS output | Apache-2.0 |
| @types/node and undici-types | Node.js declarations | MIT |
| esbuild and its platform binaries | Browser bundle | MIT |
| Playwright and playwright-core | Browser integration tests | Apache-2.0 |
| fsevents (optional on macOS) | File watching support in tooling | MIT |

The optional Chromium test browser is installed separately by Playwright.
Its own license and bundled third-party notices apply.
