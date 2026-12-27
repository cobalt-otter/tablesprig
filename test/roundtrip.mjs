import assert from "node:assert/strict";
import { generate, toJSON } from "../dist/index.js";

// Exercise actual dialog controls, including values which HTML normalizes
// when parsed into a single-line input or an unescaped textarea.
export async function roundTrip(page, download) {
  const act = (name) => page.click('[data-action="' + name + '"]');
  const open = (key) => page.click('.field[data-name="sales"][data-col="' + key + '"]');
  async function submit(action) {
    await act(action);
    if (await page.locator("dialog").isVisible()) {
      assert.fail("Unexpected validation error: " + (await page.locator("#problem").textContent()));
    }
  }
  async function load(spec) {
    await act("edit");
    await page.fill("#spec", JSON.stringify(spec));
    await submit("apply");
  }
  async function verify(spec) {
    assert.deepEqual(JSON.parse(await download(page, "schema")), spec);
    assert.equal((await download(page, "json")).toString(), toJSON(generate(spec)));
  }
  const columns = {
    id: "integer",
    fixed: { type: "real", rule: { min: 7, kind: "integer", max: 7 } },
    lines: { type: "text", rule: { kind: "template", pattern: "\n  row\t\n{#}  \n" } },
    cr: { type: "text", rule: { kind: "template", pattern: "\r\nrow\r{#} & </textarea>" } },
    whitespace: { type: "text", rule: { kind: "template", pattern: " \t  " } },
    amount: {
      type: "real",
      nullable: true,
      nullRate: 1e-30,
      rule: { kind: "real", min: -1e12, max: 1.234567890123456e-8 },
    },
    sequence: {
      type: "integer",
      rule: { kind: "sequence", start: -Number.MAX_SAFE_INTEGER, step: 3002399751580331 },
    },
    implicit: { type: "integer", rule: { kind: "sequence" } },
    choice: {
      type: "text",
      nullable: true,
      rule: { kind: "choice", values: ["\r\n", " \t", "", null, "<&> '\" 🌿"], weights: [0, 1, 2, 0, 3] },
    },
    numbers: {
      type: "real",
      rule: { kind: "choice", values: [Number.MIN_VALUE, 1.23e-30, Number.MAX_VALUE] },
    },
    flag: { type: "boolean", nullable: true, rule: { kind: "choice", values: [false, null, true] } },
    conditional: {
      type: "text",
      rule: {
        kind: "when",
        from: "flag",
        equals: false,
        then: { kind: "template", pattern: "T\n{#}" },
        else: { kind: "constant", value: "\nF\r " },
      },
    },
    nullable: { type: "text", nullable: true },
    team: { type: "integer", nullable: true },
    agent: "integer",
  };
  const spec = {
    version: 1,
    seed: "\n   branch\nseed \t \n",
    tables: {
      sales: {
        rows: 4,
        columns,
        foreignKeys: [
          {
            as: "parent",
            columns: ["team"],
            table: "teams",
            references: ["id"],
            nullRate: Number.MIN_VALUE,
            weights: [0, 1e-303],
          },
          { as: "assignee", columns: ["agent"], table: "teams", references: ["id"] },
        ],
      },
      teams: { rows: 2, columns: { id: "integer" }, primaryKey: ["id"] },
    },
    scenarios: {
      quiet: { description: "Mute notifications", set: [{ table: "sales", row: 2, values: { flag: true } }] },
      late: { description: "Evening shift", set: [{ table: "sales", row: 3, values: { flag: true } }] },
      on: { description: "  Synthetic\ncase  ", set: [{ table: "sales", row: 1, values: { flag: false } }] },
    },
  };
  await load(spec);
  for (const id of ["quiet", "late"]) {
    assert.equal(await page.locator('[data-action="case"][data-id="' + id + '"] strong').innerText(), id);
  }
  await verify(spec);
  for (const [key, c] of Object.entries(columns)) {
    await open(key);
    if (c.rule) assert.equal(await page.inputValue("#kind"), c.rule.kind, key + " generator");
    await submit("apply-rule");
  }
  await act("generate");
  await verify(spec);
  assert.equal(await page.inputValue("#seed"), spec.seed);
  assert.equal(await page.inputValue("#browse-table"), "sales");

  // Edits must change only the requested fields and preserve hidden defaults.
  await open("amount");
  await page.fill('[data-param="min"]', "-1.0000000000000002e-12");
  await submit("apply-rule");
  columns.amount.rule.min = -1.0000000000000002e-12;
  await open("lines");
  const pattern = "\n  {#}\n  <tag> \t";
  await page.fill('[data-param="pattern"]', pattern);
  await submit("apply-rule");
  columns.lines.rule.pattern = pattern;
  await open("choice");
  await page.fill('[data-param="weights"]', "[0, 0, 1, 0, 0]");
  await submit("apply-rule");
  columns.choice.rule.weights = [0, 0, 1, 0, 0];
  await verify(spec);

  for (const seed of ["", " \t ", "\nnew\nseed🌿\n"]) {
    await page.fill("#seed", seed);
    await act("generate");
    spec.seed = seed;
    await verify(spec);
  }
  spec.seed = "\r\nbranch\rseed\n";
  await load(spec);
  await page.click('[data-action="case"][data-id="on"]');
  await act("clear");
  await act("generate");
  await verify(spec);
  delete spec.seed;
  await load(spec);
  await act("generate");
  await verify(spec);
  // A failed edit leaves the previous committed values in place.
  await open("fixed");
  await page.fill('[data-param="max"]', "");
  await act("apply-rule");
  assert.ok(await page.locator("#problem").isVisible());
  await act("close");
  await verify(spec);

  // Switching editor modes or applying another control must not drop drafts.
  await act("edit");
  const draft = JSON.stringify(spec);
  await page.fill("#spec", draft);
  await act("sql-mode");
  await page.fill("#spec", "CREATE TABLE c(id INT);");
  await act("json-mode");
  assert.equal(await page.inputValue("#spec"), draft);
  await act("sql-mode");
  assert.equal(await page.inputValue("#spec"), "CREATE TABLE c(id INT);");
  await act("close");
  await page.fill("#seed", "pending");
  await page.press("#seed", "End");
  await page.press("#seed", "Shift+Enter");
  await page.keyboard.insertText("seed");
  spec.seed = "pending\nseed";
  await open("agent");
  await page.fill("#skew", "1.0000000000000002");
  await submit("apply-rule");
  spec.tables.sales.foreignKeys[1].skew = 1.0000000000000002;
  await verify(spec);
  await open("conditional");
  await page.fill('[data-param="then"]', '{"kind":"constant","value":"a","value":"b"}');
  await act("apply-rule");
  assert.match(await page.locator("#problem").innerText(), /duplicate JSON/);
  await act("close");
  await open("numbers");
  await page.fill('[data-param="values"]', "[1e-400]");
  await act("apply-rule");
  assert.match(await page.locator("#problem").innerText(), /range/);
  await act("close");
  await verify(spec);
  await page.click('[data-id="sliders"]');
  assert.match(await page.locator('.rules-table tr:has([data-col="fixed"])').innerText(), /min=7/);
}
