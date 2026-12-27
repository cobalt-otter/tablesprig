import { SprigError } from "./types.js";
import type { Column, DataType, Table, Value } from "./types.js";

export function check(ok: unknown, path: string, detail: string): asserts ok {
  if (!ok) throw new SprigError(path, detail);
}

export function object(v: unknown, path: string): asserts v is Record<string, unknown> {
  check(
    v !== null &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(v)),
    path,
    "expected an object",
  );
}

export function fields(v: unknown, allowed: string[], path: string) {
  object(v, path);
  for (const key of Object.keys(v)) check(allowed.includes(key), path + "." + key, "unknown field");
}

export function integer(n: unknown, min: number, max: number, path: string): asserts n is number {
  check(
    Number.isSafeInteger(n) && Number(n) >= min && Number(n) <= max,
    path,
    "expected an integer in [" + min + ", " + max + "]",
  );
}

export function str(s: unknown, path: string): asserts s is string {
  check(
    typeof s === "string" && s.length <= 4096 && !/[\u0000\uD800-\uDFFF]/u.test(s),
    path,
    "expected valid Unicode text of up to 4096 characters without NUL",
  );
}

export function identifier(s: unknown, path: string): asserts s is string {
  check(
    typeof s === "string" &&
      /^[A-Za-z_][A-Za-z_0-9]{0,62}$/.test(s) &&
      !/^sqlite_/i.test(s) &&
      !(s in Object.prototype),
    path,
    "expected a safe identifier (1–63 ASCII letters, digits or underscores, no leading digit, sqlite_ or Object names)",
  );
}

export const column = (c: Column | DataType): Column => (typeof c === "string" ? { type: c } : c);
export const keys = (t: Table) => [...(t.primaryKey ? [t.primaryKey] : []), ...(t.unique ?? [])];
export const same = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => b[i] === v);
export const own = (o: object, key: string) => Object.hasOwn(o, key);

export function validTime(s: unknown, type: DataType): s is string {
  if (typeof s !== "string") return false;
  const date = type === "date";
  if (!(date ? /^\d{4}-\d\d-\d\d$/ : /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/).test(s)) return false;
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return false;
  const iso = new Date(ms).toISOString();
  return s === (date ? iso.slice(0, 10) : s.length === 20 ? iso.replace(".000Z", "Z") : iso);
}

export function value(v: unknown, c: Column, path: string): asserts v is Value {
  if (v === null) return check(c.nullable, path, "NULL is not allowed");
  if (c.type === "text") return str(v, path);
  const ok =
    c.type === "integer"
      ? Number.isSafeInteger(v)
      : c.type === "real"
        ? typeof v === "number" && Number.isFinite(v)
        : c.type === "boolean"
          ? typeof v === "boolean"
          : validTime(v, c.type);
  check(ok, path, "expected a valid " + c.type + " value");
}

/** Iterative ordering with explicit diagnostics, shared by table and rule graphs. */
export function orderGraph(graph: Map<string, Set<string>>, path: string): string[] {
  const result: string[] = [];
  const remaining = new Map([...graph].map(([k, v]) => [k, new Set(v)]));
  while (remaining.size) {
    const ready = [...remaining].filter(([, deps]) => !deps.size).map(([k]) => k);
    check(
      ready.length,
      path,
      "cycle or unresolved dependency involving " + [...remaining.keys()].slice(0, 8).join(", "),
    );
    for (const k of ready) {
      result.push(k);
      remaining.delete(k);
      for (const deps of remaining.values()) deps.delete(k);
    }
  }
  return result;
}
