import { linkSync, lstatSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { check } from "./common.js";
import { parseDDL } from "./ddl.js";
import { createStatement, insertPrefix } from "./export.js";
import { validateSchema } from "./validate.js";
import type { Dataset } from "./types.js";

function sqlite(): typeof import("node:sqlite") {
  return createRequire(import.meta.url)("node:sqlite");
}

function absent(path: string) {
  return lstatSync(path, { throwIfNoEntry: false }) === undefined;
}

function noSidecars(file: string) {
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    check(absent(file + suffix), "SQLite", "sidecar present; use a closed, checkpointed standalone file");
  }
}

/** The only query against an input database reads the schema catalog. */
export function inspectSQLite(file: string, rows = 10) {
  const path = realpathSync(file);
  check(statSync(path).isFile(), "SQLite", "expected a regular database file");
  noSidecars(path);
  const { DatabaseSync } = sqlite();
  const db = new DatabaseSync(pathToFileURL(path).href + "?mode=ro&immutable=1", {
    readOnly: true,
    allowExtension: false,
  });
  try {
    const sql: string[] = [];
    const entries = db.prepare(
      "SELECT type, name, sql FROM main.sqlite_schema WHERE sql IS NOT NULL ORDER BY name",
    );
    let length = 0;
    for (const entry of entries.iterate()) {
      if (String(entry.name).toLowerCase().startsWith("sqlite_")) continue;
      check(
        entry.type === "table" && typeof entry.sql === "string",
        "SQLite",
        "unsupported catalog object: " + entry.type,
      );
      length += entry.sql.length;
      check(length <= 2000000, "SQLite", "schema exceeds 2M characters");
      sql.push(entry.sql);
    }
    return parseDDL(sql.join(";\n"), rows);
  } finally {
    db.close();
  }
}

// The target is published with a same-directory hard link. Even a racing writer,
// dangling symlink or existing directory will cause EEXIST, never replacement.
function publish(file: string, build: (tmp: string) => void) {
  check(file && !/[\\/]$/.test(file), "output", "provide a new file path");
  const path = resolve(file);
  check(absent(path), "output", "already exists: " + path);
  const dir = mkdtempSync(join(dirname(path), ".tablesprig-"));
  try {
    const tmp = join(dir, "new");
    build(tmp);
    linkSync(tmp, path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function writeNew(file: string, body: string | Uint8Array) {
  publish(file, (tmp) => writeFileSync(tmp, body, { flag: "wx" }));
}

/** Build a new STRICT SQLite file using only generated statements and bound values. */
export function writeSQLite(file: string, data: Dataset) {
  validateSchema(data.schema);
  const { DatabaseSync } = sqlite();
  noSidecars(resolve(file));
  publish(file, (tmp) => {
    const db = new DatabaseSync(tmp, { enableForeignKeyConstraints: true, allowExtension: false });
    try {
      db.exec("BEGIN");
      for (const name of data.order) {
        const table = data.schema.tables[name];
        db.exec(createStatement(name, table));
        const cols = Object.keys(table.columns);
        const insert = db.prepare(insertPrefix(name, cols) + "(" + cols.map(() => "?").join(",") + ")");
        for (const row of data.tables[name]) {
          insert.run(...cols.map((k) => (typeof row[k] === "boolean" ? Number(row[k]) : row[k])));
        }
      }
      db.exec("COMMIT");
      check(!db.prepare("PRAGMA foreign_key_check").get(), "SQLite", "foreign_key_check failed");
      const result = db.prepare("PRAGMA integrity_check").all();
      check(result.length === 1 && result[0].integrity_check === "ok", "SQLite", "integrity_check failed");
      noSidecars(resolve(file));
    } finally {
      db.close();
    }
  });
}
