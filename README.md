# TableSprig

**Reproducible relational fixtures from a schema and a seed.** Generate a linked dataset for integration tests, exercise edge cases in a browser, and take the same rows into a local SQLite database.

[Open the workbench](https://cobalt-otter.github.io/tablesprig/) · [Watch the quick tour](https://cobalt-otter.github.io/tablesprig/tour/) · [Offline HTML](https://github.com/cobalt-otter/tablesprig/releases/latest/download/tablesprig.html) · [CLI package](https://github.com/cobalt-otter/tablesprig/releases/latest/download/tablesprig-0.1.0.tgz) · [简体中文](README.zh-CN.md) · [API & schema reference](docs/api.md) · [Contributing](CONTRIBUTING.md)

[![TableSprig showing the store schema, the power buyer and Unicode scenarios, and linked synthetic customers](docs/workbench.png)](https://cobalt-otter.github.io/tablesprig/)

## Try a difficult order

The [store](examples/shop.json) starts with 48 customers, 128 orders, 360 line items and 24 products. Turn on **Power buyer** and **No orders**. Open customer 2 to see exactly 32 orders, then customer 1 to see none. Select **Late delivery** and open order 1001. Its arrival date follows the promised day. Change a price rule and the line amounts and order totals update together.

The [help desk](examples/support.json) uses a nullable two-column assignment. Follow either part of a ticket's foreign key to the matching agent. Try an unassigned ticket, a 20-reply escalation or a ticket without a reply.

- **Schema map** draws relationships. Select a table header to browse it, a column to edit its generator or a row number to follow links in either direction.
- **Rules** adjusts sizes, weighted choices, null rates, distributions, and linked expressions. **Edit schema** accepts JSON and a limited SQL grammar.
- **Compare** shows the first 100 changed cells against a pinned run, matched by table and row position. Set a new baseline before testing another seed.
- **Export** downloads JSON, a SQL script, inserts, a CSV ZIP or the current specification. A spec saves the seed and scenario definitions. Record enabled scenario IDs separately for the CLI.

Use **Enter** to regenerate and **Shift+Enter** to insert a line break in the seed. Seeds and template patterns preserve surrounding whitespace. Imported values containing a carriage return appear as quoted JSON strings, so you can distinguish `\r\n` from `\n`. Applying an unchanged rule preserves the original settings, including omitted defaults. JSON and SQL drafts survive switching tabs within the open schema editor.

The app runs in one tab, including from `file://` after building. There is no server, telemetry, CDN or browser storage. Reloading resets the session. Built-in data is synthetic. Email addresses use `example.test`.

## Run from source

Use **Node.js 22.18+** with the built-in `node:sqlite` module. Node 24 LTS is recommended. SQLite may print an experimental warning on stderr. Initial development dependency installation and Chromium provisioning require a connection or a prepared cache.

```sh
npm ci --ignore-scripts
npm run build
node dist/cli.js validate --example shop
node dist/cli.js generate --example shop -s checkout-12 \
  -c no-orders -c whale -c late -c cancelled -c unicode -c boundary \
  -f sqlite -o checkout.db
```

Open `site/index.html` directly. The entire `site/` directory is the static Pages artifact for `/tablesprig/`. All asset references are relative. The verification workflow does not publish it.

### Take the CLI offline

```sh
npm pack
# Copy the archive to the target machine with a compatible Node.js installation.
npm install --offline --ignore-scripts ./tablesprig-0.1.0.tgz
./node_modules/.bin/tablesprig validate --example support -c escalation
```

There are zero runtime npm dependencies. The archive includes `dist/`, both sample schemas, documentation and `site/`. On Windows use the equivalent `.cmd` launcher.

## CLI

Use `node dist/cli.js` in a source checkout, or the installed `tablesprig` executable.

```sh
tablesprig schema app.sql --rows 20 -o app.json
tablesprig schema closed.sqlite -o inspected.json
tablesprig validate app.json --seed ci-5
tablesprig generate --example shop --size customers=80 -c whale -f csv -o shop.zip
tablesprig generate --example support -c unassigned -f sql -o demo.sql
tablesprig generate --example shop -f inserts -o rows.sql
tablesprig generate app.json -f json -o fixtures.json
```

| Command | Behavior |
| --- | --- |
| `schema INPUT` | Convert `.sql`, `.db`, `.sqlite` or `.sqlite3` to a JSON spec, or check and print a `.json` spec |
| `validate INPUT` | Dry-run the actual generator with the chosen sizes, seed and cases |
| `generate INPUT` | Produce `json` (default), `sql`, `inserts`, `csv` (ZIP) or `sqlite` |
| `--example shop` / `--example support` | Replace the input path with a bundled example |
| `--rows N` / `--size TABLE=N` | Set the import default (10) for SQL or SQLite, or resize individual tables repeatedly |
| `-s TEXT` / `-c ID` | Override the seed or enable a named scenario. Repeat `-c` to combine cases |
| `-o PATH` | Create a new file. Binary formats require it. Text otherwise goes to stdout |

Existing output files and symlinks are refused. The parent directory must exist on a filesystem supporting hard links. TableSprig builds in a private sibling directory, then links the finished file into place. Use `-o` for this protection. Shell redirection can truncate an existing file before TableSprig runs.

## Library

```ts
import { generate, parseDDL, toJSON } from "tablesprig";
import { writeSQLite } from "tablesprig/node";

const schema = parseDDL(`
  CREATE TABLE teams(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE members(
    id INTEGER PRIMARY KEY,
    team_id INTEGER NOT NULL REFERENCES teams(id),
    email TEXT NOT NULL UNIQUE
  );
`, 8);
schema.tables.members.rows = 64;
const run = generate(schema, { seed: "team-demo" });
console.log(toJSON(run));
writeSQLite("teams.db", run);
```

The pure ESM entry point is shared by the browser and CLI. The separate Node entry point handles SQLite and filesystem writes. See the [reference](docs/api.md) for all generators, constraints, scenarios and errors.

## What is supported

- Required and nullable integer, real, boolean, text, date and UTC timestamp fields. Primary, unique and foreign keys may use multiple columns. Relationships target an entire required primary or unique key.
- Exact scenario counts, pinned links, per-parent weights or skew, integer-cent products and sums, related values, conditional fields and date offsets. Topological ordering rejects cycles, including self-links. Overlapping foreign keys are unsupported.
- DDL and SQLite schema inspection use a small `CREATE TABLE` parser. Supplied SQL is never run. Inspection opens an immutable read-only URI and queries only `main.sqlite_schema`. Use a closed, checkpointed standalone database without sidecars. No application row sampling or database connections over a network.
- Unsupported objects or clauses such as views, explicit indexes, triggers, arbitrary `CHECK` expressions, defaults, generated columns and cascades fail validation. The importer reconstructs supported constraints, without original generator rules or original row counts. The [grammar and limits](docs/api.md#sql-input) explain details.
- New SQLite exports use STRICT tables, bound values, foreign key enforcement, a transaction, `foreign_key_check` and `integrity_check`. The `sql` format emits compatible CREATE and INSERT statements. CSV preserves raw text. Treat spreadsheet formulas as untrusted and import cells as text.
- Generation is in memory, with ceilings of 1 million rows and 8 million cells. The workbench caps runs at 25,000 rows and 200,000 cells. Uniqueness search is bounded. A failed attempt can require a wider domain or a different seed even when a solution exists. Failures give a path and a nonzero CLI exit.

Integer and timestamp ranges with more than 2³² possible values use a second seeded stream for finer resolution. Regenerate these fields if comparing against a development build. Custom scenario switches always show the IDs from your specification.

Reproducing a run requires the same TableSprig version, specification, seed, sizes and scenario IDs. The seed defaults to `sprig`. An omitted seed stays implicit when exporting an unchanged specification. Each branch of a `when` rule has its own deterministic stream. If you used a development build before this fix, regenerate fixtures that sample inside conditionals. Sequence arithmetic is exact and each result must be a safe integer. Integer sums check contributions and running totals only for rows that select the sum.

Synthetic data can coincidentally resemble real information. Use synthetic literals and schemas only.

## Verification

```sh
./node_modules/.bin/playwright install --only-shell chromium
npm run check
```

Checks cover 105,000 generated rows, repeated seeds, linked totals and dates, composite relationships, error cases, SQL execution against temporary test databases, SQLite integrity, CLI output safety, offline package installation and offline Chromium interactions across five viewport sizes. Both the site and portable HTML are tested for specification and row equality after editing. The ZIP test uses the `unzip` utility.

[MIT](LICENSE) © 2026 cobalt-otter · [Third-party notices](THIRD_PARTY_NOTICES.md)

For an offline copy, take just `portable/tablesprig.html` from the build and open it directly in a browser. Creating SQLite files requires the CLI.
