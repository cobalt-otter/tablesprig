import { check } from "./common.js";
import { validateSchema } from "./validate.js";

/** Handle decimal edits and JSON numeric tokens with the same range checks. */
export function decimal(raw: string, path: string) {
  const text = raw.trim();
  const n = Number(text);
  check(
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) &&
      Number.isFinite(n) &&
      (n !== 0 || !/[1-9]/.test(text.split(/e/i, 1)[0])),
    path,
    "expected a finite decimal number in range",
  );
  return n;
}

/** JSON.parse accepts repeated keys and can turn very small numbers into zero. */
export function parseJSON(text: string): unknown {
  check(typeof text === "string", "schema", "expected JSON text");
  const raw: unknown = JSON.parse(text);
  const stack: Set<string>[] = [];
  // Syntax has already been checked. Consume quoted strings whole before
  // examining member names or numeric literals, including in nested rules.
  const tokens = /[{}]|"(?:[^"\\]|\\.)*"\s*:?|-?\d[\d.eE+-]*/g;
  for (const [token] of text.matchAll(tokens)) {
    if (token === "{") stack.push(new Set());
    else if (token === "}") stack.pop();
    else if (token.endsWith(":")) {
      const key = JSON.parse(token.slice(0, -1));
      const names = stack.at(-1)!;
      check(!names.has(key), "schema", "duplicate JSON member " + key);
      names.add(key);
    } else if (!token.startsWith('"')) decimal(token, "JSON number");
  }
  return raw;
}

export function parseSpec(text: string) {
  return validateSchema(parseJSON(text));
}
