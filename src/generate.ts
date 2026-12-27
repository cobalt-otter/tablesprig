import type { Column, Dataset, Options, Row, Rule, Table, Value } from "./types.js";
import { check, column, keys, value } from "./common.js";
import { compile, resolve } from "./validate.js";
import { overrides, planLinks } from "./links.js";
import { stream, weightedIndex } from "./random.js";

const first = [
  "Maya",
  "Theo",
  "Ari",
  "Zoe",
  "Luca",
  "Iris",
  "Amal",
  "Sofía",
  "Hana",
  "Noah",
  "Mei",
  "Idris",
  "Anika",
  "Jin",
  "Omar",
  "Kai",
];
const last = [
  "Chen",
  "Silva",
  "Patel",
  "Bennett",
  "Kim",
  "Martin",
  "Sato",
  "Nguyen",
  "Müller",
  "Jones",
  "Okafor",
  "Rossi",
  "Costa",
  "Lin",
  "García",
  "Dubois",
];
const cities = ["Lisbon", "Montréal", "Seoul", "São Paulo", "Taipei", "Melbourne", "Cairo", "Helsinki"];
const day = 86400000;
type Getter = (i: number) => Value;

function format(ms: number, c: Column) {
  const iso = new Date(ms).toISOString();
  return c.type === "date" ? iso.slice(0, 10) : iso;
}

function fallback(table: Table, k: string, c: Column): Rule {
  const key = keys(table).some((cols) => cols.includes(k));
  if (c.type === "boolean") return { kind: "choice", values: [true, false] };
  if (c.type === "integer")
    return key || /^id$/i.test(k) ? { kind: "sequence" } : { kind: "integer", min: 1, max: 1000 };
  if (c.type === "real") return key ? { kind: "sequence" } : { kind: "real", min: 0, max: 500 };
  if (c.type === "text" && /^e_?mail$/i.test(k)) return { kind: "email" };
  if (c.type === "text" && !key && /^(full_?)?name$/i.test(k)) return { kind: "name" };
  if (c.type === "text" && !key && /^city$/i.test(k)) return { kind: "choice", values: cities };
  if (c.type === "text") return { kind: "template", pattern: k + "-{#}" };
  const time = c.type === "date" ? "" : "T00:00:00Z";
  return { kind: "date", start: "2024-01-01" + time, end: "2026-01-01" + time };
}

function makeGetter(
  data: Dataset,
  links: Map<string, Int32Array>,
  name: string,
  key: string,
  c: Column,
  r: Rule,
  branch = "",
): Getter {
  const path = name + "." + key;
  // The branch address and the column name occupy different components.
  // ':' cannot occur in a table or column identifier. Preserve root streams.
  const address = branch ? "when:" + branch + ":" + path : "value:" + path;
  const random = stream(data.seed, address);
  function offsets(width: number) {
    const radix = 2 ** 32;
    if (width <= radix) return (i: number) => Math.floor(random(i) * width);
    // A single 32-bit draw skips low bits in wide ranges. Combine two named
    // streams, then scale before converting back to a safe integer.
    const low = stream(data.seed, "wide:" + address);
    const size = BigInt(width);
    return (i: number) => {
      const draw = (BigInt(random(i) * radix) << 32n) | BigInt(low(i) * radix);
      return Number((draw * size) >> 64n);
    };
  }
  function read(ref: string): Getter {
    const s = resolve(data.schema, name, ref, path);
    const rows = data.tables[s.name];
    const indexes = s.fk && links.get(name + "." + s.fk.as);
    return indexes ? (i) => rows[indexes[i]]?.[s.key] ?? null : (i) => rows[i][s.key];
  }
  switch (r.kind) {
    case "sequence": {
      // Cancellation can bring step * i back into range after an unsafe product.
      const start = BigInt(r.start ?? 1),
        step = BigInt(r.step ?? 1);
      return (i) => {
        const n = Number(start + step * BigInt(i));
        check(Number.isSafeInteger(n), path + " row " + (i + 1), "sequence exceeds the safe integer range");
        return n;
      };
    }
    case "integer": {
      const offset = offsets(r.max - r.min + 1);
      return (i) => r.min + offset(i);
    }
    case "real":
      return (i) =>
        Math.max(
          r.min,
          Math.min(r.max, Number((r.min + random(i) * (r.max - r.min)).toFixed(r.precision ?? 2))),
        );
    case "choice": {
      if (!r.weights) return (i) => r.values[Math.floor(random(i) * r.values.length)];
      const index = weightedIndex(r.weights);
      return (i) => r.values[index(random(i))];
    }
    case "name":
      return (i) =>
        first[Math.floor(random(i) * first.length)] + " " + last[Math.floor(random(i, 1) * last.length)];
    case "constant":
      return () => r.value;
    case "email": {
      const source = r.from && read(r.from);
      return (i) => {
        const label = String((source && source(i)) || "user")
          .normalize("NFKD")
          .toLowerCase()
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, ".")
          .slice(0, 48)
          .replace(/^\.|\.$/g, "");
        return (label || "user") + "+" + (i + 1) + "@example.test";
      };
    }
    case "copy":
      return read(r.from);
    case "template": {
      const parts = r.pattern
        .split(/\{([^{}]+)\}/)
        .map((v, n): Getter => (n % 2 === 0 ? () => v : v === "#" ? (i) => i + 1 : read(v)));
      return (i) => parts.map((get) => get(i)).join("");
    }
    case "date": {
      const start = Date.parse(r.start),
        step = c.type === "date" ? day : 1;
      const offset = offsets((Date.parse(r.end) - start) / step + 1);
      return (i) => format(start + step * offset(i), c);
    }
    case "after": {
      const source = read(r.from);
      return (i) => {
        const base = source(i);
        if (base === null) return null;
        const delta = r.minDays + Math.floor(random(i) * (r.maxDays - r.minDays + 1));
        return format(Date.parse(String(base)) + day * delta, c);
      };
    }
    case "multiply": {
      const left = read(r.left),
        right = read(r.right);
      return (i) => {
        const a = left(i),
          b = right(i);
        return a === null || b === null ? null : Number(a) * Number(b);
      };
    }
    case "sum": {
      const indexes = links.get(r.table + "." + r.via)!;
      const totals = new Float64Array(data.tables[name].length);
      data.tables[r.table].forEach((row, i) => {
        const n = indexes[i];
        if (n >= 0) {
          const amount = Number(row[r.column]);
          const next = totals[n] + amount;
          // An invalid running total stays invalid, even if later inputs
          // cancel it. Only parents that read this branch should fail.
          totals[n] =
            c.type === "integer" && (!Number.isSafeInteger(amount) || !Number.isSafeInteger(next))
              ? NaN
              : next;
        }
      });
      return (i) => {
        check(
          c.type !== "integer" || Number.isSafeInteger(totals[i]),
          path + " row " + (i + 1),
          "unsafe or fractional intermediate sum",
        );
        return totals[i];
      };
    }
    case "when": {
      const source = read(r.from);
      let yes: Getter | undefined, no: Getter | undefined;
      return (i) => {
        if (source(i) === r.equals) {
          yes ??= makeGetter(data, links, name, key, c, r.then, branch + "T");
          return yes(i);
        }
        no ??= makeGetter(data, links, name, key, c, r.else, branch + "F");
        return no(i);
      };
    }
  }
}

function verifyKeys(data: Dataset) {
  for (const name of data.order) {
    const t = data.schema.tables[name];
    for (const cols of keys(t)) {
      const seen = new Map<string, number>();
      data.tables[name].forEach((row, i) => {
        const tuple = cols.map((k) => row[k]);
        if (tuple.includes(null)) return;
        const token = JSON.stringify(tuple);
        check(
          !seen.has(token),
          name + "(" + cols.join(", ") + ")",
          "duplicate key at rows " +
            ((seen.get(token) ?? 0) + 1) +
            " and " +
            (i + 1) +
            "; widen the domain or use sequence / {#}",
        );
        seen.set(token, i);
      });
    }
  }
}

/** Generate a complete in-memory dataset or throw. Input objects are never mutated. */
export function generate(input: unknown, options: Options = {}): Dataset {
  const { schema, order, fields } = compile(input);
  const plan = overrides(schema, options);
  const links = planLinks(schema, plan);
  const tables: Record<string, Row[]> = {};
  const data: Dataset = { schema, seed: plan.seed, scenarios: plan.scenarios, order, tables };
  for (const name of order) {
    const t = schema.tables[name];
    const template = Object.fromEntries(Object.keys(t.columns).map((k) => [k, null]));
    tables[name] = Array.from({ length: t.rows }, () => ({ ...template }));
  }
  let textLength = 0;
  for (const path of fields) {
    const [name, k] = path.split(".");
    const t = schema.tables[name],
      c = column(t.columns[k]);
    const fk = t.foreignKeys?.find((f) => f.columns.includes(k));
    const fixed = plan.values.get(path);
    const nullRate = c.nullRate ?? (c.nullable && !c.rule ? 0.1 : 0);
    const random = stream(data.seed, "null:" + path);
    let get: Getter;
    if (fk) {
      const indexes = links.get(name + "." + fk.as)!;
      const target = fk.references[fk.columns.indexOf(k)];
      get = (i) => tables[fk.table][indexes[i]]?.[target] ?? null;
    } else if (
      !c.rule &&
      (c.type === "date" || c.type === "timestamp") &&
      keys(t).some((cols) => cols.includes(k))
    ) {
      get = (i) => format(Date.UTC(2024, 0, 1) + i * day, c);
    } else {
      get = makeGetter(data, links, name, k, c, c.rule ?? fallback(t, k, c));
    }
    // Reserve scenario values first. Primitive single-column unique domains use
    // a bounded retry, independent of all other columns and downstream rules.
    const kind = c.rule?.kind ?? (c.type === "boolean" ? "choice" : "");
    const retry =
      !fk &&
      keys(t).some((cols) => cols.length === 1 && cols[0] === k) &&
      ["integer", "choice", "date", "name", "real"].includes(kind);
    const used = retry ? new Set(fixed?.values()) : undefined;
    tables[name].forEach((row, i) => {
      let v = fixed?.has(i) ? fixed.get(i)! : !fk && nullRate > 0 && random(i) < nullRate ? null : get(i);
      if (used && !fixed?.has(i)) {
        for (let n = 1; n <= 256 && v !== null && used.has(v); n++) v = get(i + n * t.rows);
        if (v !== null) used.add(v);
      }
      value(v, c, path + " row " + (i + 1));
      if (typeof v === "string") {
        textLength += v.length;
        check(textLength <= 128_000_000, path, "generated text exceeds 128M character budget");
      }
      row[k] = Object.is(v, -0) ? 0 : v;
    });
  }
  verifyKeys(data);
  return data;
}
