# TableSprig 0.1 API and schema

[Quick start](../README.md) · [Online store](../examples/shop.json) · [Help desk](../examples/support.json)

## Pure ESM API

Import these synchronous functions and TypeScript types from `tablesprig`. The package includes declarations for `Schema`, `Table`, `Column`, `ForeignKey`, `Rule`, `Scenario`, `Options`, `Dataset`, `Value` and `Row`.

| Function | Result |
| --- | --- |
| `parseSpec(text)` | Parse JSON, reject duplicate member names and numeric overflow or underflow to zero, validate and return a `Schema` |
| `parseDDL(text, rows = 10)` | Translate a limited SQL schema to a `Schema` |
| `validateSchema(input)` | Check shape, references, all scenario definitions and dependency graphs. Returns the same schema object |
| `generate(input, {seed?, scenarios?} = {})` | Validate, allocate links, generate fields, check keys and return a `Dataset` |
| `toJSON(dataset)` | Pretty JSON table-name to row-array mapping, with trailing LF |
| `toSQL(dataset, {insertsOnly?} = {})` | SQLite script with a transaction and foreign keys enabled. The default includes STRICT DDL |
| `toCSV(dataset, table)` | Header and rows with CRLF delimiters. Every non-null value is quoted, doubled quotes escape quotes. NULL is an unquoted empty field |
| `csvBundle(dataset)` | `Uint8Array` with one UTF-8 `TABLE.csv` per table, uncompressed ZIP with fixed entry dates |

A dataset contains its original `schema`, effective `seed`, sorted and deduplicated `scenarios`, parent-first table `order` and `tables: Record<string, Row[]>`. Values are strings, numbers, booleans or null. Generation does not mutate input. The schema reference is shared. Treat a generated dataset as immutable when passing it to exporters. JSON, CSV and SQL strings are materialized in full. Plain CSV readers may collapse nulls and empty strings. For exact types use JSON.

`validateSchema` checks structure. To test cardinalities, uniqueness, scenario interactions and resulting values call `generate`, or use `tablesprig validate`. Schema and generation failures throw `SprigError` with a `path` and message. JSON syntax failures throw `SyntaxError`. I/O, CLI argument and SQLite errors retain their native diagnostics. CLI errors go to stderr with exit status 1.

## A complete specification

```json
{
  "version": 1,
  "seed": "welcome",
  "tables": {
    "accounts": {
      "rows": 12,
      "primaryKey": ["id"],
      "unique": [["email"]],
      "columns": {
        "id": "integer",
        "name": { "type": "text", "rule": { "kind": "name" } },
        "email": { "type": "text", "rule": { "kind": "email", "from": "name" } },
        "opened": { "type": "date", "rule": { "kind": "date", "start": "2025-01-01", "end": "2025-03-31" } },
        "total_cents": { "type": "integer", "rule": { "kind": "sum", "table": "payments", "via": "account", "column": "amount_cents" } }
      }
    },
    "payments": {
      "rows": 40,
      "primaryKey": ["id"],
      "columns": {
        "id": "integer",
        "account_id": "integer",
        "paid": { "type": "date", "rule": { "kind": "after", "from": "account.opened", "minDays": 0, "maxDays": 90 } },
        "amount_cents": { "type": "integer", "rule": { "kind": "integer", "min": 99, "max": 30000 } }
      },
      "foreignKeys": [
        { "as": "account", "columns": ["account_id"], "table": "accounts", "references": ["id"], "skew": 1.4 }
      ]
    }
  },
  "scenarios": {
    "empty": {
      "description": "The first account has no activity",
      "counts": [{ "table": "payments", "via": "account", "parent": 1, "count": 0 }]
    },
    "small": {
      "description": "One cent on the second account",
      "set": [{ "table": "payments", "row": 1, "links": { "account": 2 }, "values": { "amount_cents": 1 } }]
    }
  }
}
```

```ts
import { generate, parseSpec } from "tablesprig";
import { readFileSync } from "node:fs";

const spec = parseSpec(readFileSync("accounts.json", "utf8"));
const run = generate(spec, { seed: "ci-11", scenarios: ["empty", "small"] });
console.log(run.tables.accounts[0].total_cents); // 0
console.log(run.tables.payments[0].amount_cents); // 1
```

### Tables and columns

Use a plain object with `version: 1` and a nonempty `tables` map. `seed` and `scenarios` are optional. Use identifiers matching `[A-Za-z_][A-Za-z0-9_]{0,62}`. The `sqlite_` prefix, names inherited from `Object.prototype` and case-insensitive collisions among table names or a table's columns are rejected. References always use exact spelling. Use the same character set for scenario IDs with a leading letter and optional hyphens. Unknown fields are errors.

Each table requires `rows` (nonnegative integer) and a nonempty `columns` object. `primaryKey` is an optional array of column names. `unique` is an array of such arrays. Primary key columns are always required. As in SQLite, any unique tuple containing null is exempt from duplicate detection.

A column is either a type string or `{ type, nullable?, nullRate?, rule? }`. JSON columns are required unless explicitly nullable. A nullable field with inferred data has a 10% null rate, an explicit rule defaults to 0%. Use a rate in [0, 1] on nullable columns only. An explicit rule may also produce null. Inferred values are convenience samples. Configure generators for business semantics.

| Type | Generated representation and SQLite storage |
| --- | --- |
| `integer` | Safe JS integer, SQLite INTEGER. Inferred key fields use a one-based sequence |
| `real` | Finite JS number, SQLite REAL. Use integer minor units for money |
| `boolean` | JSON boolean, SQLite INTEGER constrained to 0 or 1 |
| `text` | Unicode excluding NUL and unpaired surrogates, SQLite TEXT |
| `date` | Valid `YYYY-MM-DD` calendar day, SQLite TEXT |
| `timestamp` | UTC `YYYY-MM-DDTHH:mm:ss[.sss]Z`, SQLite TEXT. Generated times include milliseconds |

Auto text recognizes name, full_name, city and email, with a column-and-row label otherwise. Unique text usually gets a row label or numbered email. For automatic dates the non-key window starts in 2024 and ends at the start of 2026. Auto key dates advance one day per row.

### Rules

A reference is a local column or one direct parent hop, using the FK alias as in `account.opened`. Rules are data only. There is no evaluation of JavaScript or SQL. Dependencies in both branches of `when` are included in cycle checks. Only the selected branch supplies a value for each row. For example, an out-of-range sum for a parent that takes a constant branch cannot invalidate another parent that selects the sum.

| `kind` | Fields and behavior |
| --- | --- |
| `sequence` | Optional integer `start` and `step`, both 1 by default. Calculates `start + step × zero-based index` with exact integers before checking the safe range, even for a real destination |
| `integer` | Inclusive integer `min` and `max`. Width must be a safe integer. Can populate integer or real columns |
| `real` | `min`, `max` in ±10¹² and optional `precision` from 0 to 8 (default 2). Round then clamp to bounds |
| `choice` | Nonempty `values` of the destination type and optional same-length `weights`. Relative weights are nonnegative with positive total |
| `constant` | A typed `value`, including null on nullable columns |
| `name` | Synthetic full name |
| `email` | Optional text reference `from`. Builds a numbered ASCII local part and `@example.test` |
| `template` | Text `pattern` with `{#}` for one-based row, `{column}` or `{alias.column}`. Nulls render empty. Braces are reserved |
| `date` | Inclusive `start` and `end` matching the date or timestamp destination |
| `after` | `from` of the same temporal type, plus inclusive nonnegative integer `minDays` and `maxDays` in UTC. Null propagates |
| `copy` | `from` reference of identical type. Missing optional parent yields null |
| `multiply` | Numeric references `left` and `right`. Null propagates |
| `sum` | Child `table`, child FK alias `via` pointing here, and numeric child `column`. Null and absent children contribute zero |
| `when` | Compare `from` with typed `equals` using strict equality. Supply two rules `then` and `else` for the same destination |

Every emitted value must match its declared type. Integer sums require safe integer inputs and running totals on each selected parent. Safe integers range from −9,007,199,254,740,991 to 9,007,199,254,740,991. Real fields use JavaScript binary64 arithmetic. JSON numeric literals must remain finite and nonzero values must not underflow to zero. Decimal spelling and JSON formatting may change when re-serialized. Boolean and date inputs use actual booleans and exact ISO strings. Missing parent references resolve to null, so use nullable destinations or guard optional values.

### Workbench editing

Both builds preserve valid field values when reopening a rule or regenerating a seed. An omitted `seed` means `sprig` and remains omitted until a different seed is used. **Enter** regenerates and **Shift+Enter** inserts a line break in the seed. The **Apply rule** and table size controls also regenerate using the seed in the field.

A seed or template pattern containing `\r` is shown in JSON mode, including its quotes and escape sequences. For example, `"A\r\nB"` retains both characters of the line break. Other multiline seeds and patterns are edited as plain text. Choice values and weights use JSON arrays. The visual editor accepts `[]` in the optional choice weights control to clear the weights. Inline JSON edits reject duplicate member names just like full specification imports.

### Relationships and scenario planning

Each entry of `foreignKeys` has an `as` alias, local `columns`, a parent `table` and matching `references`. Target a complete, required primary or unique key in declared order. Types must match exactly. Local foreign key columns have no independent rules or rates. Whole-link nulls are allowed only when all local components are nullable. A partially nullable composite always generates complete links.

| Optional FK field | Effect |
| --- | --- |
| `minChildren` | Lower bound per parent. Reserve these slots before sampling |
| `skew` | Between 0.1 and 10. A uniform draw raised to this power selects a position in the eligible parent list. 1 is uniform, values above 1 favor early rows |
| `weights` | One relative weight per parent, exclusive with `skew`. Zero removes a parent from random draws. Explicit counts, pinned links and minimums take precedence |
| `nullRate` | Fraction of unreserved links sampled as null. Defaults to 0.1 for optional links, 0 otherwise |

Scenario row positions and parent positions are **one-based ordinals**, independent of the actual key. In `set` supply a table, row and `values` or `links`. Assign a link by alias to a parent position or null. Override primitive inputs, including values outside a normal sampling range. Computed fields (`after`, `copy`, `multiply`, `sum`, `when`, `template`, `email`) are regenerated from inputs. In `counts` specify child `table`, `via`, `parent` and an exact `count`. The count includes pinned links and must meet the minimum. Counts redistribute a fixed number of child rows. They never grow tables.

Conflicting pins fail. Equal pins coalesce. The planner reserves explicit links, exact counts, then minimums. Remaining rows use the configured distribution. If every eligible parent is exhausted an optional link with a positive null rate may become null. Required links fail. Counts, pins and uniqueness affect realized distributions.

Table-level foreign key cycles, including self-references, are unsupported. Rule dependencies form a separate graph so a parent can sum child amounts when those amounts depend on other parent fields. Overlapping foreign keys are rejected. There is no general constraint solver. Entire FK tuples used as keys try 48 seeded draws followed by at most 100,000 combinations per row. Selected primitive single-column unique generators retry collisions up to 256 times. Arbitrary composite keys are checked after generation. For guaranteed uniqueness include a sequence or `{#}`. Reduce row counts, widen domains or change the seed if retries run out.

## SQL input

`parseDDL` tokenizes DDL without opening a database. Each statement is `CREATE TABLE [IF NOT EXISTS] name (...) [STRICT]` with semicolons between statements. Simple double-quoted, backtick and bracketed identifiers and SQL line and block comments are accepted. A final semicolon is optional. Names must follow the identifier policy above.

- Supported types are `INT`, `INTEGER`, `BIGINT`, `SMALLINT`, `REAL`, `FLOAT`, `DOUBLE`, `TEXT`, `CHAR`, `VARCHAR`, `BOOL`, `BOOLEAN`, `DATE`, `DATETIME` and `TIMESTAMP`. SQLite ignores CHAR/VARCHAR lengths and so does the importer. STRICT input accepts INT, INTEGER, REAL and TEXT.
- Use inline `PRIMARY KEY`, `INTEGER PRIMARY KEY AUTOINCREMENT`, `NOT NULL`, `NULL`, `UNIQUE` or `REFERENCES table [(cols)]`. Table constraints include primary, unique and foreign keys, optionally named. Omitted reference columns use the parent's primary key. Forward references work. DDL columns are nullable by default except primary keys. Imported FK aliases use the first local column name.
- The only supported CHECK form is the inline integer boolean constraint `CHECK (column IN (0, 1))`. General expressions, defaults, collations, actions, partial indexes, views, triggers, generated fields, BLOBs, composite references to nullable parents, schema qualification, other dialects and arbitrary statements are outside this grammar. Convert unsupported schema details manually to JSON. Never paste a dump with records.
- This is a schema translator. It does not certify dialect syntax or recreate storage properties like SQLite autoincrement counters. New database exports map temporal values to TEXT, so re-inspection loses temporal types, explicit generation rules, scenario definitions and row counts. Keep the original specification.

## Node-only API

```ts
import { inspectSQLite, writeNew, writeSQLite } from "tablesprig/node";
import { generate, csvBundle } from "tablesprig";

const spec = inspectSQLite("closed.db", 25);
const run = generate(spec, { seed: "sqlite-demo" });
writeNew("bundle.zip", csvBundle(run));
writeSQLite("new.db", run);
```

`inspectSQLite(path, rows = 10)` opens a regular, closed SQLite file read-only with `mode=ro&immutable=1`. It rejects WAL, SHM and journal sidecars and reads only metadata from `main.sqlite_schema`. Internal SQLite objects are ignored. It does not sample records, discover row counts, execute catalog DDL, load extensions or connect to a service. Keep the input static while inspecting it. A read-only open is not a sandbox for corrupt database files. Use your own synthetic, known-good files.

`writeNew(path, stringOrBytes)` and `writeSQLite(path, dataset)` require fresh local paths. The latter builds new STRICT tables from validated identifiers, binds all generated values, commits the transaction, and checks foreign keys and integrity before publication. It never opens an existing output database. Both writers use a new temporary directory inside the destination's parent and a no-replace hard link. They require an existing writable parent with hard link support. On failure no incomplete database is published. Shell redirection is outside this guarantee.

## Limits and repeatability

| Boundary | Limit |
| --- | --- |
| Combined generation | 1,000,000 rows, 8,000,000 cells, 128,000,000 UTF-16 code units of generated text |
| Schema | 128 tables, 256 columns per table, 2,048 columns total, 128 unique keys and 128 FKs per table |
| Rule inputs | 4,096 UTF-16 code units per text value, 10,000 choices, weights up to 10⁹, eight nested branch levels |
| Inputs | CLI JSON or SQL file up to 4 MB. DDL up to 2 million characters and 100,000 tokens. Browser file picker up to 2 MB |
| Workbench | 25,000 rows, 200,000 cells, 32 tables and 64 columns per table |

These are rejection limits, not memory guarantees. The whole dataset and selected export are held in memory. Complex rules, very wide tables and near-saturated unique keys may hit resource limits earlier. For large runs start small and size tables explicitly. Seeded draws are scoped to column or relationship paths and row positions. For integer and timestamp ranges wider than 2³² possible values, the generator combines two named 32-bit streams and scales the result using exact integer arithmetic. Narrower ranges retain their single draw. The generator produces repeatable fixtures and makes no statistical or security guarantees. A conditional rule also includes the full sequence of branch choices in a separate part of the stream name. For example, the false branch of `j` and an ordinary column named `jF` have distinct stream names. Individual drawn values can still coincide. There is no current-clock dependency. Pin the TableSprig version for fixtures. SQL and CSV exports preserve raw values, including formula-looking text. Use data import mode with text cells for untrusted spreadsheet inputs.
