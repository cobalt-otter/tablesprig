import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  existsSync,
  symlinkSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDDL, generate, toSQL, toCSV, toJSON, csvBundle } from "../dist/index.js";
import { inspectSQLite, writeSQLite, writeNew } from "../dist/node.js";

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), "tablesprig-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function cli(args, success = true) {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("../dist/cli.js", import.meta.url)), ...args],
    { encoding: "utf8" },
  );
  assert.equal(result.status, success ? 0 : 1, JSON.stringify(args) + " " + result.stderr);
  if (!success) assert.equal(result.stdout, "");
  return success ? result.stdout : result.stderr;
}
const ddl =
  '/* example */ CREATE TABLE "child" (id INTEGER PRIMARY KEY AUTOINCREMENT, p1 TEXT NOT NULL, p2 INTEGER NOT NULL, FOREIGN KEY(p1,p2) REFERENCES parent(code, number));\n' +
  "-- forward reference\nCREATE TABLE IF NOT EXISTS parent ([code] VARCHAR(20), number INT, note TEXT UNIQUE, CONSTRAINT cpk PRIMARY KEY(code,number));";
const load = (name) =>
  JSON.parse(readFileSync(new URL("../examples/" + name + ".json", import.meta.url), "utf8"));

test("DDL is parsed as data, with forward references, comments, quoting and table constraints", () => {
  const schema = parseDDL(ddl, 25);
  assert.deepEqual(schema.tables.child.foreignKeys[0].references, ["code", "number"]);
  assert.equal(schema.tables.parent.columns.note.nullable, true);
  const d = generate(schema);
  assert.deepEqual(d.order, ["parent", "child"]);
  for (const c of d.tables.child)
    assert.ok(d.tables.parent.some((p) => p.code === c.p1 && p.number === c.p2));
  for (const invalid of [
    "DROP TABLE foo;",
    "PRAGMA journal_mode=delete;",
    "ATTACH 'file' AS db;",
    "CREATE TABLE t(id INTEGER CHECK(id > 0));",
    "CREATE TABLE t(a TEXT DEFAULT 'value');",
    "CREATE TABLE t(a BLOB);",
    "CREATE TABLE t(a TEXT, A TEXT);",
    "CREATE TABLE t(a TEXT REFERENCES missing(id));",
    "CREATE TABLE t(a TEXT); INSERT INTO t VALUES('data');",
    "CREATE TABLE t(a TEXT); CREATE INDEX idx ON t(a);",
    "CREATE TABLE t(a TEXT); /* unterminated",
    'CREATE TABLE "a/b"(id INTEGER);',
    "CREATE TABLE t(a INTEGER REFERENCES t, b INTEGER PRIMARY KEY);",
  ])
    assert.throws(() => parseDDL(invalid), undefined, invalid);
});

test("inspection reads a closed catalog only and leaves the source and directory intact", (t) => {
  const dir = workspace(t),
    file = join(dir, "synthetic #?春.db");
  const db = new DatabaseSync(file);
  db.exec(
    "CREATE TABLE sample(id INTEGER PRIMARY KEY, title TEXT NOT NULL); INSERT INTO sample VALUES(567,'SYNTHETIC_SENTINEL');",
  );
  db.close();
  const bytes = readFileSync(file),
    files = readdirSync(dir);
  const schema = inspectSQLite(file, 2);
  assert.equal(schema.tables.sample.rows, 2);
  assert.ok(!JSON.stringify(schema).includes("SYNTHETIC_SENTINEL"));
  assert.deepEqual(generate(schema).tables.sample, [
    { id: 1, title: "title-1" },
    { id: 2, title: "title-2" },
  ]);
  assert.deepEqual(bytes, readFileSync(file));
  assert.deepEqual(files, readdirSync(dir));
  writeFileSync(file + "-wal", "fixture");
  assert.throws(() => inspectSQLite(file), /sidecar/);
  assert.throws(() => inspectSQLite(join(dir, "missing.db")));
  assert.ok(!existsSync(join(dir, "missing.db")));
});

test("unsupported catalog objects fail closed", (t) => {
  const file = join(workspace(t), "schema.db");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE t(a TEXT); CREATE UNIQUE INDEX idx ON t(a);");
  db.close();
  assert.throws(() => inspectSQLite(file), /unsupported catalog object/);
});

function verify(db, d) {
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  for (const name of d.order) {
    const rows = db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all();
    assert.deepEqual(
      rows.map((r) => ({ ...r })),
      d.tables[name].map((row) =>
        Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "boolean" ? Number(v) : v])),
      ),
    );
    assert.equal(db.prepare("SELECT strict FROM pragma_table_list WHERE name=?").get(name).strict, 1);
  }
}

for (const name of ["shop", "support"])
  test(name + " SQL script, inserts-only and verified SQLite agree with generated rows", (t) => {
    const schema = load(name),
      d = generate(schema, { scenarios: Object.keys(schema.scenarios) });
    const file = join(workspace(t), "export.sqlite");
    writeSQLite(file, d);
    const inspected = inspectSQLite(file, 4);
    if (name === "support") assert.equal(inspected.tables.tickets.columns.resolved.type, "boolean");
    assert.equal(generate(inspected).order.length, 4);
    const db = new DatabaseSync(file, { readOnly: true });
    const memory = new DatabaseSync(":memory:");
    try {
      verify(db, d);
      memory.exec(toSQL(d));
      verify(memory, d);
      for (const table of [...d.order].reverse()) memory.exec('DELETE FROM "' + table + '"');
      const inserts = toSQL(d, { insertsOnly: true });
      assert.ok(!inserts.includes("CREATE TABLE"));
      memory.exec(inserts);
      verify(memory, d);
    } finally {
      db.close();
      memory.close();
    }
  });

test("literals survive escaping; invalid rows cannot publish partial SQLite output", (t) => {
  const spec = parseDDL('CREATE TABLE "group" ("index" INTEGER PRIMARY KEY, body TEXT NOT NULL);');
  const text = "a'); DROP TABLE t; -- \nO'Brien 🌿";
  spec.tables.group.columns.body.rule = { kind: "constant", value: text };
  const d = generate(spec);
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(toSQL(d));
    verify(db, d);
  } finally {
    db.close();
  }
  d.tables.group[1].index = 1;
  const dir = workspace(t);
  assert.throws(() => writeSQLite(join(dir, "bad.db"), d), /UNIQUE/);
  assert.deepEqual(readdirSync(dir), []);
});

test("outputs never clobber paths including dangling symlinks or input paths", (t) => {
  const dir = workspace(t),
    target = join(dir, "keep.sql"),
    link = join(dir, "link.json");
  writeNew(target, "CREATE TABLE t(id INTEGER PRIMARY KEY);");
  symlinkSync(join(dir, "missing"), link);
  assert.throws(() => writeNew(link, "x"), /already exists/);
  assert.throws(() => writeSQLite(target, generate(load("shop"))), /already exists/);
  assert.match(cli(["generate", target, "-o", target], false), /already exists/);
  assert.equal(readFileSync(target, "utf8"), "CREATE TABLE t(id INTEGER PRIMARY KEY);");
  assert.ok(!existsSync(join(dir, "missing")));
  assert.deepEqual(readdirSync(dir).sort(), ["keep.sql", "link.json"]);
});

test("CLI modes, new output paths, ZIP interoperability, and SQLite conversion", (t) => {
  const dir = workspace(t),
    src = join(dir, "example.sql"),
    json = join(dir, "spec.json"),
    file = join(dir, "out.sqlite3"),
    zip = join(dir, "bundle.zip");
  writeFileSync(src, ddl);
  cli(["schema", src, "--rows", "8", "-o", json]);
  const spec = JSON.parse(readFileSync(json, "utf8"));
  assert.deepEqual(spec, parseDDL(ddl, 8));
  assert.match(cli(["validate", json, "--size", "child=15"]), /23 rows/);
  assert.equal(cli(["generate", json, "--seed", "foo"]), toJSON(generate(spec, { seed: "foo" })));
  cli(["generate", json, "-f", "sqlite", "-o", file]);
  assert.match(cli(["validate", file, "--rows", "3"]), /6 rows/);
  cli(["generate", "--example", "shop", "-c", "unicode", "-f", "csv", "-o", zip]);
  const d = generate(load("shop"), { scenarios: ["unicode"] });
  assert.deepEqual(readFileSync(zip), Buffer.from(csvBundle(d)));
  const unzip = spawnSync("unzip", ["-p", zip, "customers.csv"], { encoding: "utf8" });
  assert.equal(unzip.status, 0, unzip.stderr);
  assert.equal(unzip.stdout, toCSV(d, "customers"));
  assert.equal(
    cli(["generate", "--example", "shop", "-f", "inserts"]),
    toSQL(generate(load("shop")), { insertsOnly: true }),
  );
  assert.match(cli(["--version"]), /^0\.1\.0/);
  assert.match(cli(["--help"]), /TableSprig/);
});

test("CLI exits nonzero without files or stdout for invalid combinations", (t) => {
  const dir = workspace(t),
    file = join(dir, "out.db");
  for (const args of [
    ["generate", "--example", "shop", "-f", "sqlite"],
    ["generate", "--example", "shop", "--format", "csv"],
    ["generate", "--example", "shop", "--format", "bogus", "-o", file],
    ["generate", "--example", "support", "--size", "agents=0", "-o", file],
    ["generate", "--example", "shop", "-c", "unknown", "-o", file],
    ["generate", "--example", "shop", "--rows", "abc", "-o", file],
    ["validate", "--example", "shop", "-o", file],
    ["schema", "--example", "shop", "--seed", "bad"],
    ["generate", "--example", "../../x"],
    ["generate", "--unknown"],
    ["generate", "missing.db", "-o", file],
  ])
    assert.match(cli(args, false), /tablesprig:/);
  assert.deepEqual(readdirSync(dir), []);
});

test("CLI validates and writes cancellation-sensitive sequences exactly", (t) => {
  const dir = workspace(t),
    path = join(dir, "sequence.json");
  const spec = {
    version: 1,
    tables: {
      lines: {
        rows: 4,
        columns: {
          n: {
            type: "integer",
            rule: {
              kind: "sequence",
              start: -Number.MAX_SAFE_INTEGER,
              step: 3002399751580331,
            },
          },
        },
      },
    },
  };
  writeFileSync(path, JSON.stringify(spec));
  assert.match(cli(["validate", path]), /4 rows/);
  assert.equal(JSON.parse(cli(["generate", path])).lines[3].n, 2);
  spec.tables.lines.rows = 7;
  writeFileSync(path, JSON.stringify(spec));
  assert.match(cli(["validate", path], false), /row 7/);
  const target = join(dir, "invalid.db");
  assert.match(cli(["generate", path, "-f", "sqlite", "-o", target], false), /row 7/);
  assert.ok(!existsSync(target));
});
