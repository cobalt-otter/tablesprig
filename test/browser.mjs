import { roundTrip } from "./roundtrip.mjs";
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync } from "node:fs";
import { generate, toSQL, toJSON, csvBundle } from "../dist/index.js";

const url = pathToFileURL("site/index.html").href;
const browser = await chromium.launch();
const failures = [],
  outbound = [];
mkdirSync("test-results", { recursive: true });
async function pageFor(width, height, touch = false, address = url) {
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile: touch,
    hasTouch: touch,
    offline: true,
    acceptDownloads: true,
  });
  page.setDefaultTimeout(3500);
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") failures.push(msg.text());
  });
  page.on("request", (request) => {
    if (!request.url().startsWith("file:") && !request.url().startsWith("blob:"))
      outbound.push(request.url());
  });
  await page.goto(address);
  await page.locator(".entity").first().waitFor();
  assert.equal(await page.locator(".entity").count(), 4);
  assert.equal(await page.locator(".wire").count(), 3);
  assert.equal(await page.locator(".rows tbody tr").count(), 25);
  return page;
}
async function fits(p) {
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    "overflow at width " + p.viewportSize().width,
  );
}
async function download(page, id) {
  await page.click('[data-action="export"]');
  const awaited = page.waitForEvent("download");
  await page.click('[data-action="download"][data-id="' + id + '"]');
  const file = await awaited;
  return readFileSync(await file.path());
}

try {
  if (process.argv.includes("--portable")) {
    const localPage = await pageFor(1280, 820, false, pathToFileURL("portable/tablesprig.html").href);
    const sample = JSON.parse(readFileSync("examples/shop.json", "utf8"));
    assert.equal((await download(localPage, "json")).toString(), toJSON(generate(sample)));
    await roundTrip(localPage, download);
    await localPage.close();
    assert.deepEqual(failures, []);
    assert.deepEqual(outbound, []);
    console.log("Self-contained HTML opened offline with the expected relational data");
  }
  const p = await pageFor(1440, 900);
  await fits(p);
  const spec = JSON.parse(readFileSync("examples/shop.json", "utf8"));
  const current = generate(spec, { scenarios: ["whale", "unicode"] });
  const click = (selector) => p.locator(selector).first().click();
  const act = (name) => click('[data-action="' + name + '"]');
  await click('[data-id="whale"]');
  await click('[data-id="unicode"]');
  assert.equal(await p.locator('[data-id="whale"]').getAttribute("aria-checked"), "true");
  assert.match(await p.locator("#rows").innerText(), /林 O’Connor/);
  await p.locator("#toast.show").waitFor({ state: "hidden", timeout: 5000 });
  await p.mouse.move(3, 3);
  await p.screenshot({
    path: process.argv.includes("--readme") ? "docs/workbench.png" : "test-results/desktop.png",
  });
  assert.equal((await download(p, "json")).toString(), toJSON(current));
  assert.equal((await download(p, "sql")).toString(), toSQL(current));
  assert.equal((await download(p, "inserts")).toString(), toSQL(current, { insertsOnly: true }));
  assert.deepEqual(await download(p, "csv"), Buffer.from(csvBundle(current)));
  assert.deepEqual(JSON.parse(await download(p, "schema")), spec);
  await click('[data-action="row"][data-index="1"]');
  assert.match(await p.locator("dialog").innerText(), /32 rows/);
  await act("child");
  assert.match(await p.locator("#modal-title").innerText(), /orders/);
  await click("dialog .link");
  assert.match(await p.locator("#modal-title").innerText(), /customers · Row 2/);
  await p.keyboard.press("Escape");
  await act("next");
  assert.match(await p.locator("#pager").innerText(), /26–48/);
  await p.fill("#search", "杭州");
  assert.equal(await p.locator("#rows tr").count(), 1);
  await p.fill("#search", "");
  await click('[data-id="compare"]');
  assert.match(await p.locator(".sheet").innerText(), /林 O’Connor/);
  await act("pin");
  assert.match(await p.locator(".sheet").innerText(), /No differences/);
  await p.fill("#seed", "next-run");
  await p.press("#seed", "Enter");
  assert.match(await p.locator(".sheet").innerText(), /next-run/);
  assert.doesNotMatch(await p.locator(".sheet").innerText(), /No differences/);
  await click('[data-id="sliders"]');
  await p.fill("#row-count", "52");
  await act("size");
  assert.match(await p.locator("#pager").innerText(), /52/);
  await p.selectOption("#rules-table", "products");
  await click('.rules-table [data-col="price_cents"]');
  await p.selectOption("#kind", "constant");
  await p.fill('[data-param="value"]', "771");
  await act("apply-rule");
  assert.equal(await p.locator("dialog").isVisible(), false);
  assert.equal(await p.locator("#rows tr:first-child td:last-child").textContent(), "771");
  await click('[data-id="map"]');
  await act("in");
  await act("fit");
  await click('.field[data-name="orders"][data-col="customer_id"]');
  await p.fill("#minimum", "1000");
  await act("apply-rule");
  assert.match(await p.locator("#problem").innerText(), /minChildren/);
  await act("close");
  await act("edit");
  await p.fill("#spec", '{"version":1,"tables":{}}');
  await act("apply");
  assert.match(await p.locator("#problem").innerText(), /tables/);
  await act("sql-mode");
  await p.fill("#spec", "DROP TABLE products;");
  await act("check");
  assert.match(await p.locator("#problem").innerText(), /expected CREATE/);
  await p.fill("#spec", "CREATE TABLE tasks(id INTEGER PRIMARY KEY, title TEXT NOT NULL);");
  await act("check");
  assert.match(await p.locator("#problem").innerText(), /Valid/);
  await act("apply");
  assert.equal(await p.locator(".entity").count(), 1);
  assert.equal(await p.locator("#rows tr").count(), 10);
  await act("edit");
  const raw = "<img src='https://invalid.test/pixel' onerror='window.alert(1)'>";
  const custom = {
    version: 1,
    tables: { texts: { rows: 1, columns: { s: { type: "text", rule: { kind: "constant", value: raw } } } } },
  };
  await p.fill("#spec", JSON.stringify(custom));
  await act("apply");
  assert.equal(await p.locator("#rows img").count(), 0);
  assert.equal(await p.locator("#rows td:last-child").innerText(), raw);
  await act("project");
  await click('[data-id="support"]');
  await p.selectOption("#browse-table", "tickets");
  const fk = p.locator('#rows [data-action="follow"]').first();
  const ticket = Number(await fk.getAttribute("data-index"));
  const support = generate(JSON.parse(readFileSync("examples/support.json", "utf8")));
  const row = support.tables.tickets[ticket];
  const agent = support.tables.agents.findIndex(
    (a) => a.team_id === row.team_id && a.badge === row.agent_badge,
  );
  await fk.click();
  assert.equal(await p.locator("#modal-title").innerText(), "agents · Row " + (agent + 1));
  await p.keyboard.press("Escape");
  await roundTrip(p, download);
  await p.close();
  console.log(
    "Desktop: 1440×900, 5 byte-checked exports, links in both directions, edits, scenarios, comparison, DDL, escaped text, composite links",
  );

  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [768, 1024],
    [1024, 768],
  ]) {
    const m = await pageFor(width, height, true);
    const heights = await m
      .locator(".entity .field")
      .evaluateAll((fields) => fields.map((node) => node.getBoundingClientRect().height));
    assert.ok(heights.length > 0 && heights.every((h) => h >= 24), "touch targets at " + width);
    await fits(m);
    if (width <= 820) await m.tap('[data-action="expand"]');
    await m.tap('[data-id="late"]');
    await fits(m);
    if (width <= 820) await m.tap('[data-action="expand"]');
    await m.selectOption("#browse-table", "orders");
    assert.match(await m.locator("#rows tr").first().innerText(), /Late/);
    await m.locator("#rows .link").first().tap();
    assert.match(await m.locator("#modal-title").innerText(), /customers/);
    await m.tap('[data-action="close"]');
    await m.tap('[data-action="random"]');
    assert.match(await m.locator("#seed").inputValue(), /^sprig-/);
    await m.tap('[data-id="sliders"]');
    await fits(m);
    await m.tap('[data-id="compare"]');
    await fits(m);
    await m.tap('[data-id="map"]');
    await m.screenshot({ path: "test-results/" + width + ".png" });
    await m.close();
    console.log("Touch: " + width + "×" + height + " passed");
  }
  assert.deepEqual(failures, []);
  assert.deepEqual(outbound, []);
  console.log("Zero outbound requests, zero browser errors. All sessions offline.");
} finally {
  await browser.close();
}
