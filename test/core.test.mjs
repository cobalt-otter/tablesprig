import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  generate,
  validateSchema,
  parseSpec,
  parseDDL,
  toSQL,
  toJSON,
  toCSV,
  csvBundle,
  SprigError,
} from "../dist/index.js";

const example = (name) =>
  parseSpec(readFileSync(new URL("../examples/" + name + ".json", import.meta.url), "utf8"));
const one = (columns, rows = 3, other = {}) => ({ version: 1, tables: { t: { columns, rows, ...other } } });

test("a fixed seed, scenarios and exports repeat without mutation", () => {
  const spec = example("shop");
  const before = structuredClone(spec);
  const a = generate(spec, { scenarios: ["late", "whale", "late"] });
  const b = generate(spec, { scenarios: ["whale", "late"] });
  assert.deepEqual(a, b);
  for (const encode of [toSQL, toJSON, csvBundle]) assert.deepEqual(encode(a), encode(b));
  assert.deepEqual(spec, before);
  assert.notEqual(toJSON(a), toJSON(generate(spec, { seed: "other", scenarios: ["whale", "late"] })));
  assert.deepEqual(generate(spec).tables.customers[0], {
    id: 1,
    name: "Ari Müller",
    email: "ari.muller+1@example.test",
    city: "Melbourne",
    joined_on: "2024-07-06",
    tier: "Standard",
  });
  const extended = structuredClone(spec);
  extended.tables.customers.columns.extra = "boolean";
  assert.deepEqual(generate(spec).tables.orders, generate(extended).tables.orders);
});

test("64 store seeds preserve junction keys, linked dates, totals and every scenario", () => {
  const spec = example("shop");
  for (let seed = 0; seed < 64; seed++) {
    const { customers, orders, products, items } = generate(spec, {
      seed: String(seed),
      scenarios: Object.keys(spec.scenarios),
    }).tables;
    assert.equal(new Set(customers.map((c) => c.email)).size, 48);
    assert.equal(customers[2].name, "林 O’Connor 🌿");
    assert.equal(customers[2].email, "o.connor+3@example.test");
    assert.equal(orders.filter((o) => o.customer_id === 1).length, 0);
    assert.equal(orders.filter((o) => o.customer_id === 2).length, 32);
    assert.equal(orders[0].status, "Late");
    assert.ok(orders[0].arrived_on > orders[0].due_on);
    assert.equal(orders[1].arrived_on, null);
    assert.equal(items[0].unit_cents, 1);
    const tuples = new Set(),
      sums = new Map();
    for (const item of items) {
      const key = [item.order_id, item.product_id].join(":");
      assert.ok(!tuples.has(key));
      tuples.add(key);
      assert.equal(item.unit_cents, products[item.product_id - 201].price_cents);
      assert.equal(item.line_cents, item.unit_cents * item.quantity);
      sums.set(item.order_id, (sums.get(item.order_id) ?? 0) + item.line_cents);
    }
    for (const o of orders) {
      assert.equal(o.total_cents, sums.get(o.id));
      assert.ok(o.placed_on >= customers[o.customer_id - 1].joined_on);
      assert.ok(o.placed_on <= o.due_on);
      if (o.arrived_on) assert.ok(o.arrived_on >= o.placed_on);
      if (o.status === "Delivered") assert.ok(o.arrived_on <= o.due_on);
    }
  }
});

test("16 support seeds preserve whole optional composite links, conditional timestamps and exact counts", () => {
  const spec = example("support");
  for (let n = 0; n < 16; n++) {
    const { agents, tickets, replies } = generate(spec, {
      seed: "s" + n,
      scenarios: Object.keys(spec.scenarios),
    }).tables;
    assert.equal(tickets[0].agent_badge, null);
    assert.equal(replies.filter((r) => r.ticket_id === 2).length, 20);
    assert.equal(replies.filter((r) => r.ticket_id === 3).length, 0);
    for (const row of tickets) {
      if (row.team_id === null) assert.equal(row.agent_badge, null);
      else assert.ok(agents.some((a) => a.team_id === row.team_id && a.badge === row.agent_badge));
      if (row.resolved) assert.ok(Date.parse(row.closed_at) > Date.parse(row.opened_at));
      else assert.equal(row.closed_at, null);
    }
  }
});

test("weight and skew distributions, minChildren and pinned links", () => {
  const spec = parseDDL(
    "CREATE TABLE p(id INTEGER PRIMARY KEY); CREATE TABLE c(pid INTEGER NOT NULL REFERENCES p);",
    3,
  );
  spec.tables.c.rows = 10000;
  const fk = spec.tables.c.foreignKeys[0];
  fk.weights = [1, 0, 9];
  const counts = (s) =>
    generate(spec, { scenarios: s }).tables.c.reduce(
      (a, r) => {
        a[r.pid - 1]++;
        return a;
      },
      [0, 0, 0],
    );
  const weighted = counts();
  assert.equal(weighted[1], 0);
  assert.ok(weighted[2] > 8800 && weighted[2] < 9200);
  fk.minChildren = 2;
  assert.equal(counts()[1], 2);
  delete fk.weights;
  fk.skew = 2;
  assert.ok(counts()[0] > 5500);
  spec.scenarios = {
    exact: {
      description: "pin",
      set: [{ table: "c", row: 1, links: { pid: 1 } }],
      counts: [{ table: "c", via: "pid", parent: 1, count: 2 }],
    },
  };
  assert.equal(counts(["exact"])[0], 2);
  spec.scenarios.exact.counts[0].count = 1;
  assert.throws(() => counts(["exact"]), /less than minChildren/);
});

test("a full many-to-many junction and one-to-one FK draw without replacement", () => {
  const spec = parseDDL(
    "CREATE TABLE a(id INT PRIMARY KEY); CREATE TABLE b(id INT PRIMARY KEY); CREATE TABLE j(x INT REFERENCES a,y INT REFERENCES b,PRIMARY KEY(x,y)); CREATE TABLE c(z INT NOT NULL UNIQUE REFERENCES a);",
    7,
  );
  spec.tables.j.rows = 49;
  const { j, c } = generate(spec).tables;
  assert.equal(new Set(j.map((row) => JSON.stringify(row))).size, 49);
  assert.equal(new Set(c.map((row) => row.z)).size, 7);
  spec.tables.j.rows++;
  assert.throws(() => generate(spec), /unique foreign key tuple/);
});

test("uniques allow many NULLs and reject exhausted choices", () => {
  const spec = one(
    {
      x: { type: "text", nullable: true, nullRate: 1 },
      y: { type: "integer", rule: { kind: "choice", values: [2, 5, 8] } },
    },
    3,
    { unique: [["x"], ["y"]] },
  );
  const rows = generate(spec).tables.t;
  assert.deepEqual(
    rows.map((r) => r.x),
    [null, null, null],
  );
  assert.deepEqual(rows.map((r) => r.y).sort(), [2, 5, 8]);
  spec.tables.t.rows++;
  assert.throws(() => generate(spec), /duplicate key/);
});

test("cycles, untrusted keys, invalid domains, missing fields and overflow fail with useful paths", () => {
  const bad = [
    [one({ a: "blob" }), /unsupported type/],
    [one({ a: { type: "date", rule: { kind: "constant", value: "2025-02-29" } } }), /date/],
    [one({ a: { type: "text", rule: { kind: "constant", value: "\0" } } }), /NUL/],
    [one({ a: { type: "text", rule: { kind: "constant", value: "\uD800" } } }), /Unicode/],
    [one({ a: "text", A: "integer" }), /collision/],
    [one({ constructor: "integer" }), /safe identifier/],
    [one({ x: { type: "integer", rules: [] } }), /unknown field/],
    [one({ a: { type: "integer", rule: { kind: "choice", values: [1], weights: [0] } } }), /positive/],
    [one({ a: { type: "integer", rule: { kind: "sequence", start: Number.MAX_SAFE_INTEGER } } }), /row 2/],
    [one({ a: { type: "integer", rule: { kind: "copy", from: "a" } } }), /cycle/],
    [
      one({ a: "integer", b: "integer" }, 2, {
        primaryKey: ["a"],
        foreignKeys: [{ as: "boss", columns: ["b"], table: "t", references: ["a"] }],
      }),
      /cycle/,
    ],
    [one({ a: { type: "text", rule: { kind: "template", pattern: "{missing}" } } }), /unknown column/],
    [one({ a: { type: "text", nullable: true } }, 3, { primaryKey: ["a"] }), /must be required/],
    [one({ a: "integer" }, 1000001), /1000000/],
    [one({ a: { type: "real", rule: { kind: "real", min: 10, max: 1 } } }), /expected number/],
    [one({ a: "text" }, 0, { unique: [["b"]] }), /unknown column/],
  ];
  for (const [spec, re] of bad)
    assert.throws(
      () => generate(spec),
      (e) => e instanceof SprigError && re.test(e.message),
      String(re),
    );
  assert.throws(() => validateSchema({}), /version/);
  assert.throws(() => parseSpec('{"version":1,"vers\\u0069on":1}'), /duplicate JSON/);
  assert.throws(() => generate(one({ x: "text" }), { seeds: "test" }), /unknown field/);
  assert.throws(() => generate(one({ x: "text" }), { scenarios: ["missing"] }), /unknown scenario/);
});

test("contradictory cases and empty required parents cannot silently change the fixture", () => {
  const s = example("shop");
  s.scenarios.conflict = {
    description: "test",
    set: [{ table: "orders", row: 1, values: { status: "Cancelled" } }],
  };
  assert.throws(() => generate(s, { scenarios: ["conflict", "late"] }), /conflicting scenarios/);
  s.scenarios.conflict.set[0].values = { total_cents: 123 };
  assert.throws(() => generate(s), /derived column/);
  const p = parseDDL(
    "CREATE TABLE p(id INTEGER PRIMARY KEY); CREATE TABLE c(id INTEGER NOT NULL REFERENCES p);",
  );
  p.tables.p.rows = 0;
  assert.throws(() => generate(p), /no eligible parent/);
  p.tables.c.columns.id.nullable = true;
  assert.ok(generate(p).tables.c.every((r) => r.id === null));
});

test("choice zero weights and real range bounds, escaped CSV and nullable values", () => {
  const spec = one(
    {
      text: { type: "text", rule: { kind: "choice", values: ["x", 'a,"\r\nb'], weights: [0, 2] } },
      empty: { type: "text", rule: { kind: "constant", value: "" } },
      missing: { type: "integer", nullable: true, nullRate: 1 },
    },
    1,
  );
  assert.equal(toCSV(generate(spec), "t"), '"text","empty","missing"\r\n"a,""\r\nb","",\r\n');
  const x = generate(
    one({ v: { type: "real", rule: { kind: "real", min: 0.75, max: 0.88, precision: 2 } } }, 100),
  );
  assert.ok(x.tables.t.every((r) => r.v >= 0.75 && r.v <= 0.88));
});

test("105,000 relational rows repeat, with references and nonnegative integer totals", () => {
  const spec = example("shop");
  Object.assign(spec.tables.customers, { rows: 10000 });
  Object.assign(spec.tables.products, { rows: 5000 });
  Object.assign(spec.tables.orders, { rows: 25000 });
  Object.assign(spec.tables.items, { rows: 65000 });
  const options = { scenarios: ["whale", "late", "boundary"], seed: "load" };
  const d = generate(spec, options);
  assert.equal(Object.values(d.tables).flat().length, 105000);
  const sums = new Map();
  for (const r of d.tables.items) {
    assert.equal(d.tables.products[r.product_id - 201].price_cents, r.unit_cents);
    sums.set(r.order_id, (sums.get(r.order_id) ?? 0) + r.line_cents);
  }
  for (const o of d.tables.orders) {
    assert.equal(o.total_cents, sums.get(o.id));
    assert.ok(o.total_cents > 0);
    assert.ok(o.placed_on >= d.tables.customers[o.customer_id - 1].joined_on);
  }
  assert.deepEqual(generate(spec, options).tables, d.tables);
});

test("sequence evaluates the full expression exactly, including cancellation and negative steps", () => {
  for (const sign of [1, -1]) {
    const start = sign * -Number.MAX_SAFE_INTEGER,
      step = sign * 3002399751580331;
    const spec = one(
      {
        n: { type: "integer", rule: { kind: "sequence", start, step } },
        r: { type: "real", rule: { kind: "sequence", start, step } },
      },
      4,
    );
    const rows = generate(spec).tables.t;
    assert.equal(rows[3].n, sign * 2);
    assert.equal(rows[3].r, sign * 2);
    for (const [i, row] of rows.entries()) {
      const exact = Number(BigInt(start) + BigInt(step) * BigInt(i));
      assert.deepEqual(row, { n: exact, r: exact });
    }
    spec.tables.t.rows = 7;
    assert.throws(() => generate(spec), /row 7/);
  }
});

function conditionalTotal() {
  const sum = { kind: "sum", table: "entries", via: "account", column: "amount" };
  const schema = one(
    {
      id: "integer",
      total: {
        type: "integer",
        rule: {
          kind: "when",
          from: "id",
          equals: 1,
          then: { kind: "constant", value: 0 },
          else: sum,
        },
      },
    },
    2,
    { primaryKey: ["id"] },
  );
  schema.tables.entries = {
    rows: 3,
    columns: {
      owner: "integer",
      amount: { type: "real", rule: { kind: "constant", value: Number.MAX_SAFE_INTEGER } },
    },
    foreignKeys: [{ as: "account", columns: ["owner"], table: "t", references: ["id"] }],
  };
  schema.scenarios = {
    pinned: {
      description: "Overflow only on account 1",
      set: [
        { table: "entries", row: 1, links: { account: 1 } },
        { table: "entries", row: 2, links: { account: 1 } },
        { table: "entries", row: 3, links: { account: 2 }, values: { amount: 9 } },
      ],
    },
  };
  return schema;
}

test("integer sums diagnose only the selected parents, including mixed and unused branches", () => {
  const spec = conditionalTotal(),
    options = { scenarios: ["pinned"] };
  assert.deepEqual(
    generate(spec, options).tables.t.map((r) => r.total),
    [0, 9],
  );
  const rule = spec.tables.t.columns.total.rule;
  rule.equals = 2;
  assert.throws(() => generate(spec, options), /t\.total row 1.*unsafe or fractional/);
  rule.equals = 1;
  spec.tables.t.rows = 1;
  spec.tables.entries.rows = 2;
  delete spec.scenarios;
  assert.equal(generate(spec).tables.t[0].total, 0);
  spec.tables.entries.columns.amount.rule = { kind: "copy", from: "account.total" };
  spec.tables.entries.columns.amount.type = "integer";
  assert.throws(() => generate(spec), /cycle/);
});

test("integer sums catch fractional or unsafe inputs even when the rounded result looks safe", () => {
  const spec = conditionalTotal(),
    options = { scenarios: ["pinned"] };
  spec.tables.t.columns.total.rule.equals = 2;
  spec.scenarios.pinned.set[1].values = { amount: 0.25 };
  assert.throws(() => generate(spec, options), /unsafe or fractional/);
  spec.scenarios.pinned.set[1].values = { amount: -9007199254740992 };
  assert.throws(() => generate(spec, options), /unsafe or fractional/);
});

test("random branches have independent, stable streams for suffixes and nested paths", () => {
  const integer = { kind: "integer", min: 1, max: 1_000_000 };
  const when = (taken, rule) => ({
    kind: "when",
    from: "fixed",
    equals: taken,
    then: taken ? rule : { kind: "constant", value: 0 },
    else: taken ? { kind: "constant", value: 0 } : rule,
  });
  const spec = one(
    {
      fixed: { type: "boolean", rule: { kind: "constant", value: true } },
      j: { type: "integer", rule: when(false, integer) },
      jF: { type: "integer", rule: integer },
      k: { type: "integer", rule: when(true, integer) },
      kT: { type: "integer", rule: integer },
      m: { type: "integer", rule: when(true, when(false, integer)) },
      mT: { type: "integer", rule: when(false, integer) },
      mTF: { type: "integer", rule: integer },
    },
    100,
  );
  const first = generate(spec);
  assert.deepEqual(first, generate(spec));
  const samples = ["j", "jF", "k", "kT", "m", "mT", "mTF"].map((key) =>
    first.tables.t.map((row) => row[key]).join(","),
  );
  assert.equal(new Set(samples).size, samples.length);
  delete spec.tables.t.columns.jF;
  assert.deepEqual(
    generate(spec).tables.t.map((r) => r.j),
    first.tables.t.map((r) => r.j),
  );
});

test("tiny positive choice weights never select zero-weight entries", () => {
  const spec = one(
    {
      label: {
        type: "text",
        rule: { kind: "choice", values: ["keep", "skip"], weights: [Number.MIN_VALUE, 0] },
      },
    },
    100,
  );
  assert.ok(generate(spec).tables.t.every((row) => row.label === "keep"));
});

test("rescaling very small equal weights preserves both choices and parent assignments", () => {
  const spec = parseDDL(
    "CREATE TABLE p(id INTEGER PRIMARY KEY); CREATE TABLE c(pid INTEGER NOT NULL REFERENCES p);",
    2,
  );
  const child = spec.tables.c;
  child.rows = 100;
  child.columns.label = { type: "text", rule: { kind: "choice", values: ["a", "b"] } };
  function rows(weight) {
    child.columns.label.rule.weights = [weight, weight];
    child.foreignKeys[0].weights = [weight, weight];
    return generate(spec).tables.c;
  }
  assert.deepEqual(rows(Number.MIN_VALUE), rows(1));
});

test("sequences never silently round their final value even in a real column", () => {
  const spec = one(
    { amount: { type: "real", rule: { kind: "sequence", start: Number.MAX_SAFE_INTEGER, step: 2 } } },
    2,
  );
  assert.throws(() => generate(spec), /row 2/);
});

test("JSON refuses nonzero numbers outside representable range without interpreting quoted text as numbers", () => {
  const spec = one({
    a: { type: "real", rule: { kind: "choice", values: [Number.MIN_VALUE, Number.MAX_VALUE] } },
  });
  const text = JSON.stringify({ ...spec, seed: '1e-400 "1e500" -1.2e-999' });
  assert.equal(parseSpec(text).tables.t.columns.a.rule.values[0], Number.MIN_VALUE);
  assert.throws(() => parseSpec(text.replace("5e-324", "1e-400")), /range/);
  assert.throws(() => parseSpec(text.replace("5e-324", "-1.123E-999")), /range/);
  assert.throws(() => parseSpec(text.replace("5e-324", "1e500")), /range/);
  assert.equal(parseSpec(text.replace("5e-324", "0.00e-999")).tables.t.columns.a.rule.values[0], 0);
});

test("wide integer and timestamp ranges keep their low bits", () => {
  const integer = (min, max) => ({ type: "integer", rule: { kind: "integer", min, max } });
  const millis = 2 ** 33;
  const start = Date.UTC(2024, 0, 1);
  const iso = (offset) => new Date(start + offset).toISOString();
  const sample = one(
    {
      spread: integer(0, millis - 1),
      signed: integer(-(2 ** 52), 2 ** 52 - 2),
      upper: integer(Number.MAX_SAFE_INTEGER - millis + 1, Number.MAX_SAFE_INTEGER),
      date: { type: "timestamp", rule: { kind: "date", start: iso(0), end: iso(millis - 1) } },
    },
    2048,
  );
  const { t } = generate(sample).tables;
  assert.deepEqual(generate(sample).tables.t, t);
  const check = (values, min, max) => {
    assert.ok(values.every((v) => Number.isSafeInteger(v) && v >= min && v <= max));
    assert.equal(new Set(values.map((v) => v & 31)).size, 32);
  };
  check(t.map((r) => r.spread), 0, millis - 1);
  check(t.map((r) => r.signed), -(2 ** 52), 2 ** 52 - 2);
  check(t.map((r) => r.upper), Number.MAX_SAFE_INTEGER - millis + 1, Number.MAX_SAFE_INTEGER);
  check(t.map((r) => Date.parse(r.date) - start), 0, millis - 1);
});
