import { SprigError } from "./types.js";
import type { Column, DataType, ForeignKey, Schema, Table } from "./types.js";
import { check, column, identifier, integer, own } from "./common.js";
import { validateSchema } from "./validate.js";

interface Token {
  raw: string;
  line: number;
}

function tokenize(text: string): Token[] {
  check(typeof text === "string" && text.length <= 2_000_000, "SQL", "expected up to 2M characters");
  const regex =
    /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|[A-Za-z_][A-Za-z_0-9]*|[0-9]+|"[^"]*"|\x60[^\x60]*\x60|\[[^\]]*\]|[(),;]|./gy;
  const tokens: Token[] = [];
  let line = 1;
  for (const match of text.matchAll(regex)) {
    const raw = match[0];
    if (!/^\s|^--|^\/\*/.test(raw)) tokens.push({ raw, line });
    line += raw.split("\n").length - 1;
    check(tokens.length <= 100000, "SQL", "too many tokens");
  }
  return tokens;
}

const typeMap = new Map<string, DataType>([
  ["INT", "integer"],
  ["INTEGER", "integer"],
  ["BIGINT", "integer"],
  ["SMALLINT", "integer"],
  ["REAL", "real"],
  ["FLOAT", "real"],
  ["DOUBLE", "real"],
  ["TEXT", "text"],
  ["VARCHAR", "text"],
  ["CHAR", "text"],
  ["DATE", "date"],
  ["TIMESTAMP", "timestamp"],
  ["DATETIME", "timestamp"],
  ["BOOLEAN", "boolean"],
  ["BOOL", "boolean"],
]);

/** Parse a strict CREATE TABLE grammar without a SQL connection or expression evaluator. */
export function parseDDL(text: string, rows = 10): Schema {
  integer(rows, 0, 1000000, "rows");
  const tokens = tokenize(text);
  let i = 0;
  const schema: Schema = { version: 1, tables: {} };
  const where = () => "SQL line " + (tokens[i]?.line ?? tokens.at(-1)?.line ?? 1);
  const fail = (detail: string): never => {
    throw new SprigError(where(), detail + " near " + (tokens[i]?.raw.slice(0, 50) ?? "end of input"));
  };
  function eat(token: string) {
    if (tokens[i]?.raw.toUpperCase() !== token) return false;
    i++;
    return true;
  }
  function expect(token: string) {
    if (!eat(token)) fail("expected " + token);
  }
  function id() {
    const raw = tokens[i]?.raw ?? fail("expected identifier");
    const name = /^["\x60\[]/.test(raw) ? raw.slice(1, -1) : raw;
    identifier(name, where());
    i++;
    return name;
  }
  function list() {
    expect("(");
    const names = [id()];
    while (eat(",")) names.push(id());
    expect(")");
    return names;
  }
  while (i < tokens.length) {
    expect("CREATE");
    expect("TABLE");
    if (eat("IF")) {
      expect("NOT");
      expect("EXISTS");
    }
    const name = id();
    check(!own(schema.tables, name), where(), "duplicate table " + name);
    const t: Table = { rows, columns: {} };
    schema.tables[name] = t;
    const primary = (cols: string[]) => {
      if (t.primaryKey) fail("multiple primary keys");
      t.primaryKey = cols;
    };
    const unique = (cols: string[]) => (t.unique ??= []).push(cols);
    const reference = (cols: string[]) => {
      const table = id();
      const refs = tokens[i]?.raw === "(" ? list() : [];
      const fk: ForeignKey = { as: cols[0], columns: cols, table, references: refs };
      (t.foreignKeys ??= []).push(fk);
    };
    const declared = new Map<string, string>();
    expect("(");
    do {
      if (eat("CONSTRAINT")) id();
      if (eat("PRIMARY")) {
        expect("KEY");
        primary(list());
      } else if (eat("UNIQUE")) unique(list());
      else if (eat("FOREIGN")) {
        expect("KEY");
        const cols = list();
        expect("REFERENCES");
        reference(cols);
      } else {
        if (tokens[i]?.raw.toUpperCase() === "CHECK") fail("CHECK expressions are unsupported");
        const k = id();
        if (own(t.columns, k)) fail("duplicate column " + k);
        const sqlType = tokens[i]?.raw.toUpperCase();
        const type = typeMap.get(sqlType) ?? fail("unsupported type");
        declared.set(k, sqlType);
        i++;
        if (["VARCHAR", "CHAR"].includes(sqlType) && eat("(")) {
          if (!/^[1-9]\d*$/.test(tokens[i]?.raw ?? "")) fail("expected positive length");
          i++;
          expect(")");
        }
        const c: Column = { type, nullable: true };
        t.columns[k] = c;
        let nullability = false;
        for (;;) {
          if (eat("PRIMARY")) {
            expect("KEY");
            primary([k]);
            if (eat("AUTOINCREMENT") && sqlType !== "INTEGER")
              fail("AUTOINCREMENT requires INTEGER PRIMARY KEY");
          } else if (eat("UNIQUE")) unique([k]);
          else if (eat("REFERENCES")) reference([k]);
          else if (eat("CHECK")) {
            // The only accepted predicate is the boolean shape emitted by createStatement.
            if (c.type !== "integer") fail("only integer boolean CHECK is supported");
            expect("(");
            if (id() !== k) fail("CHECK must refer to its own column");
            expect("IN");
            expect("(");
            expect("0");
            expect(",");
            expect("1");
            expect(")");
            expect(")");
            c.type = "boolean";
          } else if (eat("NOT")) {
            if (nullability) fail("duplicate nullability");
            expect("NULL");
            c.nullable = false;
            nullability = true;
          } else if (eat("NULL")) {
            if (nullability) fail("duplicate nullability");
            nullability = true;
          } else break;
        }
      }
    } while (eat(","));
    expect(")");
    if (eat("STRICT")) {
      for (const sqlType of declared.values()) {
        if (!["INT", "INTEGER", "REAL", "TEXT"].includes(sqlType)) fail("unsupported STRICT type " + sqlType);
      }
    }
    for (const k of t.primaryKey ?? []) {
      check(own(t.columns, k), where(), "unknown primary key column " + k);
      column(t.columns[k]).nullable = false;
    }
    if (i < tokens.length) expect(";");
  }
  for (const t of Object.values(schema.tables)) {
    for (const f of t.foreignKeys ?? []) {
      if (!f.references.length) f.references = schema.tables[f.table]?.primaryKey?.slice() ?? [];
    }
  }
  return validateSchema(schema);
}
