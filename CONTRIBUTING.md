# Contributing to TableSprig

Start with a synthetic reproducer. A useful issue includes the smallest schema that shows the problem, the exact command or workbench steps, seed, enabled scenario IDs, expected invariant, observed diagnostic, Node version and OS. Do not include databases with user records, credentials, proprietary schemas or real customer details.

## Local setup

Use Node.js 22.18+ and npm. Node 24 LTS is recommended. Install `unzip` for the CSV interoperability test. Run from the repository root.

```sh
npm ci
./node_modules/.bin/playwright install --only-shell chromium
npm run check
```

On a minimal Linux host, Playwright may also need system libraries. The verification workflow shows the Linux install command. Browser downloads are only for testing. Runtime generation has no network dependency.

| Command | Scope |
| --- | --- |
| `npm run build` | Compile ESM and declarations into `dist/`, type-check the UI and assemble `site/` |
| `npm test` | Core invariants, seed sweeps, 105,000-row test, schema inspection, SQLite, SQL and CLI |
| `npm run test:browser` | Offline Chromium interactions and screenshots in ignored `test-results/` |
| `npm run test:package` | Pack the current build, install the tarball offline in a temporary directory, run CLI and library smoke checks |
| `node test/browser.mjs --readme` | Refresh the actual desktop screenshot in `docs/workbench.png` |
| `npm pack` | Rebuild and create the release archive locally |

Open `site/index.html` directly after a build. The directory is suitable for static hosting at `/tablesprig/`. The verification workflow uses read-only repository permissions and runs on main pushes and pull requests to main.

## Code map

- `src/types.ts` defines the public schema, rules and output. Keep `src/index.ts` and its dependencies browser-safe.
- `src/validate.ts` validates input and orders dependency graphs. `src/links.ts` allocates parent positions. `src/generate.ts` evaluates column rules and verifies concrete values.
- `src/ddl.ts` parses a strict grammar. Keep user SQL out of database execution. `src/node.ts` owns catalog inspection and new-file publication.
- `src/export.ts` provides shared serializers. `src/cli.ts` handles command-line arguments and paths.
- `web/` contains the workbench source. `examples/` supplies the same scenarios to both interfaces. Do not edit generated `dist/` or `site/` files.

## Before a pull request

1. Add a failing test for the behavior. Include infeasible cases and multiple seeds when changing generators.
2. Preserve stable streams for unrelated columns. Explain any intentional fixture changes and their migration impact.
3. Check keyboard and narrow-screen interactions for UI changes. Keep imports and exports local and escape text before inserting it into HTML.
4. Run `npm run check`. Update the API reference and both README files together when behavior changes. Include license notices for any distributed third-party material.
5. Describe the observed failure or use case, changes and exact verification in the pull request.

Contributions are licensed under the [MIT license](LICENSE).
