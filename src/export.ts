import type { Dataset, Table, Value } from "./types.js";
import { check, column, identifier } from "./common.js";
import { validateSchema } from "./validate.js";

function quote(k: string) {
  identifier(k, "SQL identifier");
  return '"' + k + '"';
}
function list(cols: string[]) {
  return "(" + cols.map(quote).join(", ") + ")";
}
function literal(v: Value) {
  if (v === null) return "NULL";
  if (typeof v === "string") {
    check(!v.includes("\0"), "SQL", "NUL is unsupported");
    return "'" + v.replaceAll("'", "''") + "'";
  }
  check(typeof v === "boolean" || Number.isFinite(v), "SQL", "expected a finite scalar");
  return String(Number(v));
}

export function createStatement(name: string, t: Table) {
  const definitions = Object.entries(t.columns).map(([k, col]) => {
    const c = column(col),
      id = quote(k);
    const type =
      c.type === "integer" || c.type === "boolean" ? "INTEGER" : c.type === "real" ? "REAL" : "TEXT";
    return (
      id +
      " " +
      type +
      (c.nullable ? "" : " NOT NULL") +
      (c.type === "boolean" ? " CHECK (" + id + " IN (0, 1))" : "")
    );
  });
  if (t.primaryKey) definitions.push("PRIMARY KEY " + list(t.primaryKey));
  for (const cols of t.unique ?? []) definitions.push("UNIQUE " + list(cols));
  for (const f of t.foreignKeys ?? [])
    definitions.push(
      "FOREIGN KEY " + list(f.columns) + " REFERENCES " + quote(f.table) + " " + list(f.references),
    );
  return "CREATE TABLE " + quote(name) + " (\n  " + definitions.join(",\n  ") + "\n) STRICT;";
}

export function insertPrefix(name: string, cols: string[]) {
  return "INSERT INTO " + quote(name) + " " + list(cols) + " VALUES ";
}

export function toSQL(data: Dataset, options: { insertsOnly?: boolean } = {}): string {
  validateSchema(data.schema);
  const lines = ["PRAGMA foreign_keys = ON;", "BEGIN;"];
  for (const name of data.order) {
    const t = data.schema.tables[name],
      cols = Object.keys(t.columns);
    if (!options.insertsOnly) lines.push(createStatement(name, t));
    const prefix = insertPrefix(name, cols);
    for (const row of data.tables[name])
      lines.push(prefix + "(" + cols.map((k) => literal(row[k])).join(", ") + ");");
  }
  return lines.join("\n") + "\nCOMMIT;\n";
}

export function toJSON(data: Dataset): string {
  return JSON.stringify(data.tables, null, 2) + "\n";
}

// Quote every non-null field so that "" (empty text) is distinct from unquoted NULL.
export function toCSV(data: Dataset, name: string): string {
  check(Object.hasOwn(data.tables, name), "CSV", "unknown table " + name);
  const cell = (v: Value) => (v === null ? "" : '"' + String(v).replaceAll('"', '""') + '"');
  const cols = Object.keys(data.schema.tables[name].columns);
  const lines = [cols.map(cell).join(",")];
  for (const row of data.tables[name]) lines.push(cols.map((k) => cell(row[k])).join(","));
  return lines.join("\r\n") + "\r\n";
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let n = value;
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n >>> 0;
});

// ZIP store method. Fixed DOS date, UTF-8, no host paths or wall clock metadata.
export function csvBundle(data: Dataset): Uint8Array {
  validateSchema(data.schema);
  const encoder = new TextEncoder();
  const entries = data.order.map((name) => {
    identifier(name, "CSV name");
    const path = encoder.encode(name + ".csv");
    const body = encoder.encode(toCSV(data, name));
    let crc = -1;
    for (const b of body) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255];
    return { path, body, crc: (crc ^ -1) >>> 0, offset: 0 };
  });
  const size = entries.reduce((n, e) => n + 76 + 2 * e.path.length + e.body.length, 22);
  check(size <= 0xffffffff, "CSV", "archive too large");
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let pos = 0;
  function u16(n: number) {
    view.setUint16(pos, n, true);
    pos += 2;
  }
  function u32(n: number) {
    view.setUint32(pos, n, true);
    pos += 4;
  }
  function bytes(b: Uint8Array) {
    out.set(b, pos);
    pos += b.length;
  }
  function metadata(e: (typeof entries)[number]) {
    u16(20);
    u16(2048);
    u16(0);
    u16(0);
    u16(33);
    u32(e.crc);
    u32(e.body.length);
    u32(e.body.length);
    u16(e.path.length);
    u16(0);
  }
  for (const e of entries) {
    e.offset = pos;
    u32(0x04034b50);
    metadata(e);
    bytes(e.path);
    bytes(e.body);
  }
  const start = pos;
  for (const e of entries) {
    u32(0x02014b50);
    u16(20);
    metadata(e);
    u16(0);
    u16(0);
    u16(0);
    u32(0);
    u32(e.offset);
    bytes(e.path);
  }
  const length = pos - start;
  u32(0x06054b50);
  u16(0);
  u16(0);
  u16(entries.length);
  u16(entries.length);
  u32(length);
  u32(start);
  u16(0);
  return out;
}
