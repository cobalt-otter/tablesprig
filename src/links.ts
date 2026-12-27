import type { ForeignKey, Options, Schema, Table, Value } from "./types.js";
import { check, column, fields, keys, own, str } from "./common.js";
import { shuffle, stream, weightedIndex } from "./random.js";

type Overrides<T> = Map<string, Map<number, T>>;

function pin<T>(map: Overrides<T>, key: string, i: number, v: T) {
  if (!map.has(key)) map.set(key, new Map());
  const values = map.get(key)!;
  check(!values.has(i) || v === values.get(i), key, "conflicting scenarios at row " + (i + 1));
  values.set(i, v);
}

export function overrides(schema: Schema, options: Options) {
  fields(options, ["seed", "scenarios"], "options");
  if (options.seed !== undefined) str(options.seed, "options.seed");
  if (options.scenarios !== undefined)
    check(Array.isArray(options.scenarios), "options.scenarios", "expected a list");
  const scenarios = [...new Set(options.scenarios)].sort();
  const values: Overrides<Value> = new Map();
  const links: Overrides<number> = new Map(),
    counts: Overrides<number> = new Map();
  for (const name of scenarios) {
    str(name, "scenario");
    check(schema.scenarios && own(schema.scenarios, name), "scenario", "unknown scenario " + name);
    const s = schema.scenarios[name];
    for (const set of s.set ?? []) {
      for (const [k, v] of Object.entries(set.values ?? {})) pin(values, set.table + "." + k, set.row - 1, v);
      for (const [k, v] of Object.entries(set.links ?? {}))
        pin(links, set.table + "." + k, set.row - 1, v === null ? -1 : v - 1);
    }
    for (const c of s.counts ?? []) pin(counts, c.table + "." + c.via, c.parent - 1, c.count);
  }
  return { seed: options.seed ?? schema.seed ?? "sprig", scenarios, values, links, counts };
}
type Plan = ReturnType<typeof overrides>;

// Exact counts include explicit links. Reserve those slots before sampling the rest.
function slots(schema: Schema, plan: Plan, name: string, t: Table, fk: ForeignKey) {
  const path = name + "." + fk.as;
  const indexes = new Int32Array(t.rows).fill(-2);
  const counts = new Map(plan.counts.get(path));
  const min = fk.minChildren ?? 0;
  const pinned = new Map<number, number>();
  for (const n of counts.values()) check(n >= min, path, "exact count is less than minChildren");
  for (const [i, n] of plan.links.get(path) ?? []) {
    indexes[i] = n;
    pinned.set(n, (pinned.get(n) ?? 0) + 1);
    if (counts.has(n)) counts.set(n, counts.get(n)! - 1);
  }
  const random = stream(plan.seed, "fk:" + path);
  const nullable = fk.columns.every((k) => column(t.columns[k]).nullable);
  const nullRate = fk.nullRate ?? (nullable ? 0.1 : 0);
  const free = Array.from(indexes.keys()).filter((i) => indexes[i] === -2);
  if (counts.size || min) shuffle(free, plan.seed, "count:" + path);
  for (const [n, count] of [...counts].sort(([a], [b]) => a - b)) {
    check(
      count >= 0 && count <= free.length,
      path,
      "exact counts conflict with pinned rows or exceed available rows",
    );
    for (let j = 0; j < count; j++) indexes[free.pop()!] = n;
  }
  const parentRows = schema.tables[fk.table].rows;
  // Uniform and skewed links can address the parent array directly. Avoid a
  // parent-sized allocation for every alias in a wide child table.
  if (min)
    for (let n = 0; n < parentRows; n++) {
      if (counts.has(n)) continue;
      const need = min - (pinned.get(n) ?? 0);
      check(need <= free.length, path, "not enough rows to meet minChildren");
      for (let j = 0; j < need; j++) indexes[free.pop()!] = n;
    }
  const pool =
    counts.size || fk.weights
      ? Array.from({ length: parentRows }, (_, i) => i).filter(
          (i) => !counts.has(i) && (!fk.weights || fk.weights[i] > 0),
        )
      : undefined;
  const size = pool?.length ?? parentRows;
  const draw =
    fk.weights && size
      ? weightedIndex(pool!.map((i) => fk.weights![i]))
      : (u: number) => Math.min(size - 1, Math.floor(size * u ** (fk.skew ?? 1)));
  for (const i of free) {
    if (nullable && ((!size && nullRate > 0) || random(i, 1) < nullRate)) indexes[i] = -1;
    else check(size, path, "no eligible parent for required relationship (check counts or empty parent)");
  }
  return { indexes, pool, size, random, draw };
}

/** Avoid repeated tuples for unique keys made entirely of complete FKs. */
function assign(t: Table, name: string, schema: Schema, plan: Plan, result: Map<string, Int32Array>) {
  const fks = t.foreignKeys ?? [];
  if (!fks.length) return;
  const groups = fks.map((f) => slots(schema, plan, name, t, f));
  fks.forEach((fk, j) => result.set(name + "." + fk.as, groups[j].indexes));
  const unique = keys(t).flatMap((key) => {
    const js = fks.map((_, i) => i).filter((j) => fks[j].columns.every((k) => key.includes(k)));
    return js.reduce((n, j) => n + fks[j].columns.length, 0) === key.length
      ? [{ js, seen: new Set<string>() }]
      : [];
  });
  // Process the most constrained rows first, including scenario-pinned tuples.
  const rows = Array.from({ length: t.rows }, (_, i) => i);
  if (unique.length) {
    const freedom = rows.map((i) => groups.filter((g) => g.indexes[i] === -2).length);
    rows.sort((a, b) => freedom[a] - freedom[b]);
  }
  for (const i of rows) {
    const open = groups.filter((g) => g.indexes[i] === -2);
    const size = open.reduce((n, g) => n * g.size, 1);
    let success = false;
    for (let attempt = 0; attempt < 48 + Math.min(100000, size); attempt++) {
      let offset = attempt - 48;
      for (const g of open) {
        const n = g.size;
        // Bounded enumeration after random draws handles near-full junctions.
        const pos =
          attempt < 48 ? g.draw(g.random(i, attempt + 2)) : ((offset % n) + Math.floor(n * g.random(i))) % n;
        g.indexes[i] = g.pool ? g.pool[pos] : pos;
        offset = Math.floor(offset / n);
      }
      const tuples = unique.map(({ js }) => {
        const ns = js.map((j) => groups[j].indexes[i]);
        return ns.includes(-1) ? null : ns.join(",");
      });
      if (tuples.every((v, j) => v === null || !unique[j].seen.has(v))) {
        tuples.forEach((v, j) => {
          if (v !== null) unique[j].seen.add(v);
        });
        success = true;
        break;
      }
      if (!open.length) break;
    }
    check(
      success,
      name + " row " + (i + 1),
      "cannot allocate unique foreign key tuple within search limit; check cardinalities and pinned links",
    );
  }
}

export function planLinks(schema: Schema, plan: Plan) {
  const result = new Map<string, Int32Array>();
  for (const [name, t] of Object.entries(schema.tables)) assign(t, name, schema, plan, result);
  return result;
}
