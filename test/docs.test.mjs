import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseSpec, parseDDL, generate } from "../dist/index.js";

test("the complete API example generates exactly the two documented edge cases", () => {
  const doc = readFileSync("docs/api.md", "utf8");
  const json = doc.split("```json\n")[1].split("```")[0];
  const spec = parseSpec(json);
  const d = generate(spec, { seed: "ci-11", scenarios: ["empty", "small"] });
  assert.equal(d.tables.accounts[0].total_cents, 0);
  assert.equal(d.tables.payments[0].amount_cents, 1);
  assert.equal(d.tables.payments[0].account_id, 2);
});

test("both README library snippets share one executable DDL schema and screenshot", () => {
  const docs = ["README.md", "README.zh-CN.md"].map((name) => readFileSync(name, "utf8"));
  const blocks = docs.map((doc) => doc.split("```ts\n")[1].split("```")[0]);
  assert.equal(blocks[0], blocks[1]);
  const spec = parseDDL(blocks[0].split("parseDDL(`")[1].split("`")[0], 8);
  spec.tables.members.rows = 64;
  const d = generate(spec, { seed: "team-demo" });
  assert.equal(d.tables.members.length, 64);
  for (const doc of docs) assert.match(doc, /\]\(docs\/workbench\.png\)/);
  const png = readFileSync("docs/workbench.png");
  assert.equal(png.readUInt32BE(16), 1440);
  assert.equal(png.readUInt32BE(20), 900);
});
