#!/usr/bin/env node
import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import { parseArgs } from "node:util";
import { generate, parseDDL, parseSpec, validateSchema, toJSON, toSQL, csvBundle } from "./index.js";
import { inspectSQLite, writeNew, writeSQLite } from "./node.js";
import { check, integer, own } from "./common.js";

const help = `TableSprig 0.1.0 • schema-only relational test data

  tablesprig schema   INPUT [--rows N] [-o spec.json]
  tablesprig validate INPUT [options]
  tablesprig generate INPUT [options] [-f FORMAT] [-o PATH]

INPUT   .json specification, .sql DDL, or closed .sqlite/.sqlite3/.db file
        Use --example shop or --example support in place of INPUT.
        schema prints a specification. validate performs a full dry run.

  --rows N            rows per table for DDL and SQLite (default 10)
  --size TABLE=N      override one table size, repeatable
  -s, --seed TEXT     override the schema seed
  -c, --scenario ID   apply a named case, repeatable
  -f, --format NAME   json (default), sql, inserts, csv (ZIP) or sqlite
  -o, --out PATH      new file only; required for csv and sqlite
  -h, --help          show this message
  -v, --version       show version

Examples
  tablesprig generate --example shop -c whale -s demo -f sqlite -o shop.db
  tablesprig schema app.sql --rows 30 -o spec.json
  tablesprig validate spec.json --size users=200
`;

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
      example: { type: "string" },
      out: { type: "string", short: "o" },
      format: { type: "string", short: "f" },
      rows: { type: "string" },
      size: { type: "string", multiple: true },
      seed: { type: "string", short: "s" },
      scenario: { type: "string", short: "c", multiple: true },
    },
  });
  if (values.version) return console.log("0.1.0");
  if (values.help || process.argv.length === 2) return process.stdout.write(help);
  const [command, file] = positionals;
  check(
    ["schema", "validate", "generate"].includes(command),
    "command",
    "choose schema, validate or generate (see --help)",
  );
  check(
    positionals.length === (values.example === undefined ? 2 : 1),
    "input",
    "provide one file or --example NAME",
  );
  if (command !== "generate") check(values.format === undefined, "--format", "only valid for generate");
  if (command === "validate") check(values.out === undefined, "--out", "validate never writes files");
  if (command === "schema")
    check(
      values.seed === undefined && !values.scenario,
      "schema",
      "seed and scenario apply only to generation",
    );
  const format = values.format ?? "json";
  check(
    ["json", "sql", "inserts", "csv", "sqlite"].includes(format),
    "--format",
    "choose json, sql, inserts, csv or sqlite",
  );
  if (format === "csv" || format === "sqlite") check(values.out, "--out", "required for " + format);
  const rows = Number(values.rows ?? "10");
  if (values.rows !== undefined) check(/^\d+$/.test(values.rows), "--rows", "expected a row count");
  integer(rows, 0, 1000000, "--rows");
  const ext = file && extname(file).toLowerCase();
  function load() {
    if ([".db", ".sqlite", ".sqlite3"].includes(ext)) return inspectSQLite(file, rows);
    if (file) {
      check([".json", ".sql"].includes(ext), "input", "expected .json, .sql, .db, .sqlite or .sqlite3");
      const info = statSync(file);
      check(info.isFile() && info.size <= 4000000, "input", "expected a regular file up to 4 MB");
      if (ext === ".sql")
        return parseDDL(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file)), rows);
    }
    check(values.rows === undefined, "--rows", "use --size TABLE=N for JSON specifications");
    if (!file) check(["shop", "support"].includes(values.example!), "--example", "choose shop or support");
    const source = file ?? new URL("../examples/" + values.example + ".json", import.meta.url);
    return parseSpec(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(source)));
  }
  const schema = load();
  for (const size of values.size ?? []) {
    const [name, n, extra] = size.split("=");
    check(
      own(schema.tables, name) && n && /^\d+$/.test(n) && extra === undefined,
      "--size",
      "expected a known TABLE=N",
    );
    schema.tables[name].rows = Number(n);
  }
  validateSchema(schema);
  function output(body: string | Uint8Array) {
    if (values.out !== undefined) writeNew(values.out, body);
    else process.stdout.write(body);
  }
  if (command === "schema") return output(JSON.stringify(schema, null, 2) + "\n");
  const data = generate(schema, { seed: values.seed, scenarios: values.scenario });
  if (command === "validate") {
    const total = data.order.reduce((n, name) => n + data.tables[name].length, 0);
    return console.log(
      "Valid • " + data.order.length + " tables • " + total + " rows • seed " + JSON.stringify(data.seed),
    );
  }
  if (format === "sqlite") return writeSQLite(values.out!, data);
  if (format === "csv") return output(csvBundle(data));
  output(format === "json" ? toJSON(data) : toSQL(data, { insertsOnly: format === "inserts" }));
}

try {
  main();
} catch (err) {
  console.error("tablesprig: " + (err instanceof Error ? err.message : String(err)));
  process.exitCode = 1;
}
