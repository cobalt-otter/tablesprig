import type { Column, ForeignKey, Rule, Schema, Table } from "./types.js";
import {
  check,
  column,
  fields,
  identifier,
  integer,
  keys,
  object,
  orderGraph,
  own,
  same,
  str,
  validTime,
  value,
} from "./common.js";

const numeric = ["integer", "real"];
const temporal = ["date", "timestamp"];
const types = [...numeric, ...temporal, "boolean", "text"];
const max = Number.MAX_SAFE_INTEGER;
export const limits = { rows: 1_000_000, cells: 8_000_000, tables: 128, columns: 256 } as const;

function array(v: unknown, path: string, min = 0, max = 10000): asserts v is unknown[] {
  check(
    Array.isArray(v) && v.length >= min && v.length <= max,
    path,
    "expected an array with " + min + "–" + max + " items",
  );
}

function range(n: number | undefined, low: number, high: number, path: string) {
  check(
    Number.isFinite(n) && n! >= low && n! <= high,
    path,
    "expected number in [" + low + ", " + high + "]",
  );
}

function names(obj: object, limit: number, path: string) {
  const names = Object.keys(obj);
  array(names, path, 1, limit);
  for (const name of names) identifier(name, path + "." + name);
  check(
    new Set(names.map((n) => n.toLowerCase())).size === names.length,
    path,
    "case-insensitive name collision",
  );
}

function key(t: Table, names: string[], path: string) {
  array(names, path, 1, limits.columns);
  check(new Set(names).size === names.length, path, "repeated column");
  for (const n of names) {
    identifier(n, path);
    check(own(t.columns, n), path, "unknown column " + n);
  }
}

function tableShape(t: Table, path: string) {
  fields(t, ["rows", "columns", "primaryKey", "unique", "foreignKeys"], path);
  integer(t.rows, 0, limits.rows, path + ".rows");
  object(t.columns, path + ".columns");
  names(t.columns, limits.columns, path + ".columns");
  for (const [k, col] of Object.entries(t.columns)) {
    const p = path + "." + k;
    const c = column(col);
    fields(c, ["type", "nullable", "nullRate", "rule"], p);
    check(types.includes(c.type), p, "unsupported type, choose " + types.join(", "));
    if (c.nullable !== undefined) check(typeof c.nullable === "boolean", p, "nullable must be boolean");
    if (c.nullRate !== undefined) {
      check(c.nullable, p, "nullRate requires nullable");
      range(c.nullRate, 0, 1, p + ".nullRate");
    }
  }
  if (t.primaryKey !== undefined) {
    key(t, t.primaryKey, path + ".primaryKey");
    for (const k of t.primaryKey)
      check(!column(t.columns[k]).nullable, path + "." + k, "primary key must be required");
  }
  if (t.unique !== undefined) {
    array(t.unique, path + ".unique", 0, 128);
    for (const cols of t.unique) key(t, cols, path + ".unique");
  }
  if (t.foreignKeys !== undefined) array(t.foreignKeys, path + ".foreignKeys", 0, 128);
}

function relationship(
  schema: Schema,
  name: string,
  t: Table,
  fk: ForeignKey,
  used: Set<string>,
  aliases: Set<string>,
) {
  const path = name + ".foreignKeys";
  fields(fk, ["as", "columns", "table", "references", "skew", "nullRate", "minChildren", "weights"], path);
  identifier(fk.as, path + ".as");
  check(!aliases.has(fk.as), path, "duplicate alias " + fk.as);
  aliases.add(fk.as);
  identifier(fk.table, path + ".table");
  const parent = schema.tables[fk.table];
  check(parent, path, "unknown parent " + fk.table);
  key(t, fk.columns, path + ".columns");
  key(parent, fk.references, path + ".references");
  check(
    fk.columns.length === fk.references.length && keys(parent).some((k) => same(k, fk.references)),
    path,
    "reference a complete primary or unique key in declared order",
  );
  for (const [i, k] of fk.columns.entries()) {
    const c = column(t.columns[k]);
    const p = column(parent.columns[fk.references[i]]);
    check(!used.has(k), path, "overlapping foreign keys at " + k);
    used.add(k);
    check(c.type === p.type && !p.nullable, path, k + " requires a matching type and required parent column");
    check(c.rule === undefined && c.nullRate === undefined, path, "use relationship settings for " + k);
  }
  if (fk.weights !== undefined) {
    check(fk.skew === undefined, path, "choose weights or skew");
    array(fk.weights, path + ".weights", parent.rows, parent.rows);
    for (const weight of fk.weights) range(weight, 0, 1e9, path + ".weights");
    check(
      fk.weights.some((n) => n > 0),
      path,
      "a positive parent weight is required",
    );
  }
  if (fk.minChildren !== undefined) integer(fk.minChildren, 0, limits.rows, path + ".minChildren");
  if (fk.skew !== undefined) range(fk.skew, 0.1, 10, path + ".skew");
  if (fk.nullRate !== undefined) {
    range(fk.nullRate, 0, 1, path + ".nullRate");
    check(
      fk.columns.every((k) => column(t.columns[k]).nullable),
      path,
      "nullRate requires all foreign key columns to be nullable",
    );
  }
}

export function resolve(schema: Schema, table: string, ref: string, path: string) {
  str(ref, path);
  const parts = ref.split(".");
  const key = parts.pop()!;
  identifier(key, path);
  const fk = parts.length ? schema.tables[table].foreignKeys?.find((f) => f.as === parts[0]) : undefined;
  check(!parts.length || (parts.length === 1 && fk), path, "unknown relationship in " + ref);
  const name = fk?.table ?? table;
  const c = schema.tables[name].columns[key];
  check(c, path, "unknown column " + ref);
  return { name, key, fk, col: column(c) };
}

function rule(
  schema: Schema,
  name: string,
  dest: Column,
  r: Rule,
  deps: Set<string>,
  path: string,
  depth = 0,
) {
  check(depth <= 8, path, "rule nesting exceeds 8");
  object(r, path);
  const shape = (...more: string[]) => fields(r, ["kind", ...more], path);
  const target = (...allowed: string[]) =>
    check(allowed.includes(dest.type), path, r.kind + " expects " + allowed.join(" or "));
  const source = (ref: string, allowed?: string[]) => {
    const s = resolve(schema, name, ref, path);
    deps.add(s.name + "." + s.key);
    check(!allowed || allowed.includes(s.col.type), path, "incompatible type for " + ref);
    return s.col;
  };
  switch (r.kind) {
    case "sequence":
      shape("start", "step");
      target(...numeric);
      if (r.start !== undefined) integer(r.start, -max, max, path);
      if (r.step !== undefined) integer(r.step, -max, max, path);
      break;
    case "integer":
      shape("min", "max");
      target(...numeric);
      integer(r.min, -max, max, path);
      integer(r.max, r.min, max, path);
      check(Number.isSafeInteger(r.max - r.min + 1), path, "integer range too wide");
      break;
    case "real":
      shape("min", "max", "precision");
      target("real");
      range(r.min, -1e12, 1e12, path);
      range(r.max, r.min, 1e12, path);
      if (r.precision !== undefined) integer(r.precision, 0, 8, path);
      break;
    case "choice":
      shape("values", "weights");
      array(r.values, path + ".values", 1);
      for (const v of r.values) value(v, dest, path + ".values");
      if (r.weights !== undefined) {
        array(r.weights, path + ".weights", r.values.length, r.values.length);
        for (const n of r.weights) range(n, 0, 1e9, path + ".weights");
        check(
          r.weights.some((n) => n > 0),
          path,
          "at least one weight must be positive",
        );
      }
      break;
    case "constant":
      shape("value");
      value(r.value, dest, path);
      break;
    case "name":
      shape();
      target("text");
      break;
    case "email":
      shape("from");
      target("text");
      if (r.from !== undefined) source(r.from, ["text"]);
      break;
    case "template": {
      shape("pattern");
      target("text");
      str(r.pattern, path);
      const plain = r.pattern.replace(/\{([^{}]+)\}/g, (_, ref) => {
        if (ref !== "#") source(ref);
        return "";
      });
      check(!/[{}]/.test(plain), path, "unmatched or empty template braces");
      break;
    }
    case "date":
      shape("start", "end");
      target(...temporal);
      check(
        validTime(r.start, dest.type) &&
          validTime(r.end, dest.type) &&
          Date.parse(r.start) <= Date.parse(r.end),
        path,
        "expected ordered ISO " + dest.type + " bounds",
      );
      break;
    case "after":
      shape("from", "minDays", "maxDays");
      target(...temporal);
      source(r.from, [dest.type]);
      integer(r.minDays, 0, 3650000, path);
      integer(r.maxDays, r.minDays, 3650000, path);
      break;
    case "copy":
      shape("from");
      source(r.from, [dest.type]);
      break;
    case "multiply":
      shape("left", "right");
      target(...numeric);
      source(r.left, numeric);
      source(r.right, numeric);
      break;
    case "sum": {
      shape("table", "via", "column");
      target(...numeric);
      identifier(r.table, path);
      identifier(r.column, path);
      identifier(r.via, path);
      const child = schema.tables[r.table];
      check(
        child?.foreignKeys?.some((f) => f.as === r.via && f.table === name),
        path,
        "unknown child relationship " + r.table + "." + r.via,
      );
      check(
        child.columns[r.column] && numeric.includes(column(child.columns[r.column]).type),
        path,
        "sum requires a numeric child column",
      );
      deps.add(r.table + "." + r.column);
      break;
    }
    case "when":
      shape("from", "equals", "then", "else");
      value(r.equals, { ...source(r.from), nullable: true }, path);
      rule(schema, name, dest, r.then, deps, path + ".then", depth + 1);
      rule(schema, name, dest, r.else, deps, path + ".else", depth + 1);
      break;
    default:
      check(false, path, "unknown rule kind");
  }
}

function cases(schema: Schema) {
  if (schema.scenarios === undefined) return;
  object(schema.scenarios, "scenarios");
  for (const [name, scenario] of Object.entries(schema.scenarios)) {
    const path = "scenarios." + name;
    check(
      /^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/.test(name) && !(name in Object.prototype),
      path,
      "invalid scenario name",
    );
    fields(scenario, ["description", "set", "counts"], path);
    str(scenario.description, path + ".description");
    if (scenario.set !== undefined) array(scenario.set, path + ".set", 1);
    if (scenario.counts !== undefined) array(scenario.counts, path + ".counts", 1);
    check(scenario.set || scenario.counts, path, "provide set or counts");
    for (const s of scenario.set ?? []) {
      fields(s, ["table", "row", "values", "links"], path);
      identifier(s.table, path);
      const t = schema.tables[s.table];
      check(t, path, "unknown table " + s.table);
      integer(s.row, 1, t.rows, path + ".row");
      if (s.values !== undefined) object(s.values, path + ".values");
      if (s.links !== undefined) object(s.links, path + ".links");
      check(
        Object.keys(s.values ?? {}).length || Object.keys(s.links ?? {}).length,
        path,
        "empty row override",
      );
      for (const [k, v] of Object.entries(s.values ?? {})) {
        identifier(k, path);
        check(
          t.columns[k] && !t.foreignKeys?.some((f) => f.columns.includes(k)),
          path,
          "unknown column or use links for " + k,
        );
        const c = column(t.columns[k]);
        check(
          !c.rule || !["sum", "after", "multiply", "copy", "when", "template", "email"].includes(c.rule.kind),
          path,
          "override the inputs to derived column " + k,
        );
        value(v, c, path + "." + k);
      }
      for (const [alias, n] of Object.entries(s.links ?? {})) {
        const fk = t.foreignKeys?.find((f) => f.as === alias);
        check(fk, path, "unknown relationship " + alias);
        if (n === null)
          check(
            fk.columns.every((k) => column(t.columns[k]).nullable),
            path,
            "required relationship " + alias,
          );
        else integer(n, 1, schema.tables[fk.table].rows, path + "." + alias);
      }
    }
    for (const s of scenario.counts ?? []) {
      fields(s, ["table", "via", "parent", "count"], path);
      identifier(s.table, path);
      const t = schema.tables[s.table];
      const fk = t?.foreignKeys?.find((f) => f.as === s.via);
      check(fk, path, "unknown relationship " + s.table + "." + s.via);
      integer(s.parent, 1, schema.tables[fk.table].rows, path + ".parent");
      integer(s.count, 0, t.rows, path + ".count");
    }
  }
}

export function compile(input: unknown) {
  fields(input, ["version", "tables", "seed", "scenarios"], "schema");
  const schema = input as Schema;
  check(schema.version === 1, "version", "expected 1");
  if (schema.seed !== undefined) str(schema.seed, "seed");
  object(schema.tables, "tables");
  names(schema.tables, limits.tables, "tables");
  const tables = new Map<string, Set<string>>();
  const columns = new Map<string, Set<string>>();
  let rows = 0,
    cells = 0,
    width = 0;
  for (const [name, t] of Object.entries(schema.tables)) {
    tableShape(t, name);
    rows += t.rows;
    const n = Object.keys(t.columns).length;
    width += n;
    cells += n * t.rows;
  }
  check(
    rows <= limits.rows && cells <= limits.cells && width <= 2048,
    "schema",
    "exceeds 1M rows, 8M cells or 2048 columns in total",
  );
  for (const [name, t] of Object.entries(schema.tables)) {
    const used = new Set<string>(),
      aliases = new Set<string>();
    for (const f of t.foreignKeys ?? []) relationship(schema, name, t, f, used, aliases);
    tables.set(name, new Set(t.foreignKeys?.map((f) => f.table)));
  }
  for (const [name, t] of Object.entries(schema.tables)) {
    for (const [k, col] of Object.entries(t.columns)) {
      const path = name + "." + k,
        c = column(col);
      const deps = new Set<string>();
      const fk = t.foreignKeys?.find((f) => f.columns.includes(k));
      if (fk) deps.add(fk.table + "." + fk.references[fk.columns.indexOf(k)]);
      if (c.rule !== undefined) rule(schema, name, c, c.rule, deps, path + ".rule");
      columns.set(path, deps);
    }
  }
  cases(schema);
  return { schema, order: orderGraph(tables, "foreignKeys"), fields: orderGraph(columns, "rules") };
}

/** Structural validation. Generate to check concrete row constraints as well. */
export function validateSchema(input: unknown): Schema {
  return compile(input).schema;
}
