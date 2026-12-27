import shop from "../examples/shop.json" with { type: "json" };
import support from "../examples/support.json" with { type: "json" };
import { generate, parseDDL, parseSpec, validateSchema, csvBundle, toJSON, toSQL } from "../src/index.js";
import type { Dataset, ForeignKey, Row, Rule, Schema, Value } from "../src/index.js";
import { decimal, parseJSON } from "../src/json.js";
import { diagram, fieldIcon, theme } from "./diagram.js";
import { byId, button, col, display, esc, icon, num, pretty } from "./ui.js";

const modal = byId<HTMLDialogElement>("modal");
const input = (id: string) => byId<HTMLInputElement>(id);
const area = (id: string) => byId<HTMLTextAreaElement>(id);
const select = (id: string) => byId<HTMLSelectElement>(id);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const templates: Record<string, unknown> = { shop, support };
const titles: Record<string, string> = {
  shop: "Online store",
  support: "Help desk",
  custom: "Custom schema",
};
const tabs: Record<string, string> = { map: "Schema map", sliders: "Rules", compare: "Compare" };
const caseNames: Record<string, [string, string]> = {
  "no-orders": ["No orders", "user"],
  whale: ["Power buyer", "whale"],
  late: ["Late delivery", "clock"],
  cancelled: ["Cancellation", "cancel"],
  unicode: ["Unicode text", "globe"],
  boundary: ["Price boundary", "bounds"],
  unassigned: ["Unassigned", "user"],
  quiet: ["Quiet ticket", "clock"],
  escalation: ["Escalation", "whale"],
};

let project = "shop",
  bundledCases = true,
  schema = validateSchema(shop);
let data = generate(schema),
  baseline = data;
let selected = "customers",
  tab = "map",
  zoom = 1,
  page = 0,
  search = "";
let editing = "",
  editingKey = "",
  editorMode: "json" | "sql" = "json";
const drafts = { json: "", sql: "" };
let expanded = false,
  timer = 0;
const pageSize = 25;
const total = (d: Dataset) => d.order.reduce((sum, name) => sum + d.tables[name].length, 0);
function announce(text: string, error = false) {
  const toast = byId("toast");
  toast.textContent = text;
  toast.className = "show" + (error ? " error" : "");
  clearTimeout(timer);
  timer = window.setTimeout(() => (toast.className = ""), error ? 7000 : 2700);
}
function openDialog(title: string, body: string, wide = false) {
  modal.className = wide ? "wide" : "";
  modal.innerHTML = `<div class="dialog-top"><h2 id="modal-title">${esc(title)}</h2>${button("close", "close", "Close")}</div>
    ${body}<p id="problem" role="alert"></p>`;
  if (!modal.open) modal.showModal();
}
function pinned() {
  return data.scenarios.length ? data.scenarios.join(", ") : "No scenarios";
}
function build(next: Schema, seed: string, scenarios: string[]) {
  const ts = Object.values(next.tables);
  if (
    ts.reduce((n, t) => n + t.rows, 0) > 25000 ||
    ts.reduce((n, t) => n + t.rows * Object.keys(t.columns).length, 0) > 200000 ||
    ts.length > 32 ||
    ts.some((t) => Object.keys(t.columns).length > 64)
  ) {
    throw new Error(
      "Workbench limit is 25,000 rows, 200,000 cells, 32 tables and 64 columns per table. Use the CLI for larger jobs.",
    );
  }
  return generate(next, { seed, scenarios });
}
function apply(next: Schema, name: string, reset = true) {
  const result = build(next, reset ? (next.seed ?? "sprig") : readSeed(), reset ? [] : data.scenarios);
  project = name;
  schema = next;
  data = result;
  if (reset) {
    bundledCases = Object.hasOwn(templates, name);
    baseline = data;
    selected = Object.keys(schema.tables)[0];
    tab = "map";
    zoom = 1;
  }
  modal.close();
  page = 0;
  search = "";
  render();
  announce(reset ? "Schema loaded" : "Rules applied to " + num(total(data)) + " rows");
}
function regenerate(seed: string, scenarios = data.scenarios) {
  const next = build(schema, seed, scenarios);
  data = next;
  page = 0;
  render();
  announce(`Generated ${num(total(data))} rows · ${escText(data.seed)}`);
}
function escText(s: string) {
  return s.length > 40 ? s.slice(0, 40) + "…" : s;
}

function currentSpec(seed = data.seed): Schema {
  // Keep an omitted default seed omitted on a no-op edit or export.
  return (schema.seed ?? "sprig") === seed ? schema : { ...schema, seed };
}

// Browsers normalize CR and CRLF even in textarea.value. Only fields containing
// CR need JSON string notation. Ordinary newlines remain directly editable.
function readSeed(): string {
  const field = area("seed");
  if (field.dataset.type !== "json") return field.value;
  const seed: unknown = JSON.parse(field.value);
  if (typeof seed !== "string") throw new Error("Seed must be a JSON string");
  return seed;
}

function controls() {
  const jsonSeed = data.seed.includes("\r");
  byId("project").innerHTML =
    `<button class="select-project" data-action="project">${icon(project === "shop" ? "shop" : "data")}<span>${titles[project]}</span>${icon("down", 14)}</button>`;
  const cases = Object.entries(schema.scenarios ?? {});
  byId("controls").innerHTML = `
    <div class="seed">
      <h2>${icon("sliders", 18)}Generator</h2>
      <div class="seed-heading"><label for="seed">Seed${jsonSeed ? " (JSON)" : ""}</label><button class="text" data-action="random" aria-label="Randomize seed">${icon("dice", 15)}Randomize</button></div>
      <textarea id="seed" rows="1" class="mono" data-type="${jsonSeed ? "json" : "string"}" spellcheck="false" autocomplete="off"
        title="${jsonSeed ? "Enter a quoted JSON string" : "Shift+Enter inserts a line break"}"></textarea>
      <button class="primary generate" data-action="generate">${icon("refresh", 16)}Regenerate</button>
    </div>
    <div class="cases ${expanded ? "expanded" : ""}">
      <div class="cases-top">
        <h2>Edge cases <span class="counter">${data.scenarios.length} / ${cases.length}</span></h2>
        <button class="text clear" data-action="clear" ${data.scenarios.length ? "" : "disabled"}>Clear</button>
        <button class="toggle-cases" data-action="expand" aria-label="Show edge cases" aria-expanded="${expanded}">${icon("down")}</button>
      </div>
      <div class="case-list">${
        cases.length
          ? cases
              .map(([id, s], i) => {
                const [label, glyph] =
                  bundledCases && Object.hasOwn(caseNames, id) ? caseNames[id] : [id, "spark"];
                const on = data.scenarios.includes(id);
                return `<button class="case" data-action="case" data-id="${id}" role="switch" aria-checked="${on}">
          <span class="case-icon ${["blue", "purple", "gold", "red", "jade", "slate"][i % 6]}">${icon(glyph, 16)}</span>
          <span class="case-copy"><strong>${esc(label)}</strong><small>${esc(s.description)}</small></span>
          <span class="switch"></span></button>`;
              })
              .join("")
          : '<p class="quiet">Add named scenarios in the specification.</p>'
      }
      </div>
    </div>
    <div class="side-end">
      <button class="secondary" data-action="edit">${icon("braces", 16)}Edit schema</button>
      <span>TableSprig <span class="mono">v0.1.0</span></span>
    </div>`;
  const seed = area("seed");
  seed.defaultValue = jsonSeed ? JSON.stringify(data.seed) : data.seed;
  seed.classList.toggle("multiline", seed.value.includes("\n"));
}

function toolbar() {
  byId("toolbar").innerHTML = `<div class="tabs">${Object.entries(tabs)
    .map(
      ([id, label]) =>
        `<button data-action="tab" data-id="${id}" aria-pressed="${id === tab}">${icon(id, 16)}${label}</button>`,
    )
    .join("")}</div>
    <div class="metrics"><span>${data.order.length} tables</span><span>${num(total(data))} rows</span><span class="valid">${icon("check", 14)}Valid</span></div>`;
}
function tableSelect(id: string) {
  return `<div class="table-chooser ${theme(schema, selected)}">${icon("table", 17)}
    <select id="${id}" aria-label="Select table">${Object.keys(schema.tables)
      .map((name) => `<option ${selected === name ? "selected" : ""}>${name}</option>`)
      .join("")}</select>${icon("down", 14)}</div>`;
}

function rulesView() {
  const t = schema.tables[selected];
  byId("canvas").innerHTML = `<div class="sheet">
    <div class="sheet-top">${tableSelect("rules-table")}
      <label>Rows <input type="number" id="row-count" min="0" max="25000" value="${t.rows}"></label>
      <button data-action="size" class="secondary">Apply</button>
    </div>
    <div class="scroll"><table class="rules-table"><thead><tr><th>Column</th><th>Type</th><th>Generator</th><th>Settings</th><th></th></tr></thead>
    <tbody>${Object.entries(t.columns)
      .map(([k, raw]) => {
        const c = col(raw),
          fk = t.foreignKeys?.find((f) => f.columns.includes(k));
        const settings = fk
          ? `${fk.table} (${fk.references.join(", ")}) · ${fk.weights ? "weighted" : "skew " + (fk.skew ?? 1)}`
          : c.rule
            ? Object.entries(c.rule)
                .filter(([key]) => key !== "kind")
                .map(([k, v]) => k + "=" + JSON.stringify(v))
                .join(" ")
            : "Inferred from schema";
        return `<tr><td><button class="text" data-action="rule" data-name="${selected}" data-col="${k}">${fieldIcon(schema, selected, k)}${k}</button></td>
        <td>${c.type}${c.nullable ? "?" : ""}</td><td><span class="badge jade">${fk ? "relationship" : (c.rule?.kind ?? "auto")}</span></td>
        <td class="mono" title="${esc(settings)}">${esc(settings)}</td>
        <td>${button("rule", "edit", "Edit " + k, `data-name="${selected}" data-col="${k}"`)}</td></tr>`;
      })
      .join("")}</tbody></table></div></div>`;
}

function summary(d: Dataset) {
  return esc(d.seed) + " · " + (d.scenarios.length ? d.scenarios.map(esc).join(", ") : "base");
}
function compareView() {
  let changed = 0;
  const rows: string[] = [];
  for (const name of data.order) {
    const before = baseline.tables[name],
      after = data.tables[name];
    const cols = Object.keys(schema.tables[name].columns);
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      const changes = cols.filter((k) => before[i]?.[k] !== after[i]?.[k]);
      if (!changes.length) continue;
      changed++;
      if (rows.length < 100) {
        for (const k of changes)
          if (rows.length < 100)
            rows.push(`<tr><td>${name} #${i + 1}</td><td>${k}</td>
          <td>${display(before[i]?.[k])}</td><td>${display(after[i]?.[k])}</td></tr>`);
      }
    }
  }
  byId("canvas").innerHTML = `<div class="sheet">
    <div class="sheet-top"><strong>${num(changed)} changed rows</strong><small>By position · first 100 cell changes</small>
    <button data-action="pin" class="secondary">${icon("pin", 14)}Set baseline</button></div>
    <div class="compare-seeds"><b>Before</b> ${summary(baseline)} ${icon("arrow", 14)} <b>Now</b> ${summary(data)}</div>
    <div class="scroll">${
      rows.length
        ? `<table><thead><tr><th>Table &amp; row</th><th>Column</th><th>Before</th><th>Now</th></tr></thead><tbody>${rows.join("")}</tbody></table>`
        : '<p class="empty">No differences. Randomize the seed or enable an edge case to compare.</p>'
    }</div></div>`;
}
function view() {
  const canvas = byId("canvas");
  canvas.className = tab;
  if (tab === "map") diagram(schema, selected, zoom);
  else if (tab === "sliders") rulesView();
  else compareView();
}

let indexes: number[] = [];
function explorer() {
  const t = schema.tables[selected];
  byId("explorer").innerHTML = `<div class="explorer-top">${tableSelect("browse-table")}
    <span class="count">${num(t.rows)} rows</span>
    <div class="spacer"></div>
    <label class="search">${icon("search", 16)}<input id="search" type="search" placeholder="Search rows" aria-label="Search rows" value="${esc(search)}"></label>
    <div class="pager" id="pager"></div></div>
    <div class="scroll rows"><table><thead><tr><th>#</th>${Object.keys(t.columns)
      .map(
        (k) =>
          `<th><button data-action="rule" data-name="${selected}" data-col="${k}">${fieldIcon(schema, selected, k)}${k}</button></th>`,
      )
      .join("")}</tr></thead>
    <tbody id="rows"></tbody></table></div>`;
  filter();
}
function filter() {
  const needle = search.toLowerCase();
  indexes = data.tables[selected]
    .map((_, i) => i)
    .filter(
      (i) =>
        !needle ||
        Object.values(data.tables[selected][i]).some((v) => String(v).toLowerCase().includes(needle)),
    );
  rows();
}
function rows() {
  const t = schema.tables[selected],
    n = indexes.length,
    start = page * pageSize;
  byId("pager").innerHTML = `<span>${n ? start + 1 : 0}–${Math.min(n, start + pageSize)} of ${num(n)}</span>
    ${button("prev", "left", "Previous page", page ? "" : "disabled")}${button("next", "right", "Next page", start + pageSize >= n ? "disabled" : "")}`;
  byId("rows").innerHTML =
    indexes
      .slice(start, start + pageSize)
      .map((i) => {
        const row = data.tables[selected][i];
        return `<tr data-row="${i}"><td><button data-action="row" data-index="${i}" aria-label="Inspect ${selected} row ${i + 1}">${i + 1}</button></td>
      ${Object.keys(t.columns)
        .map((k) => {
          const fk = t.foreignKeys?.find((f) => f.columns.includes(k));
          return `<td title="${esc(row[k])}">${
            fk && row[k] !== null
              ? `<button class="link" data-action="follow" data-index="${i}" data-id="${fk.as}">${display(row[k])} ${icon("external", 12)}</button>`
              : display(row[k])
          }</td>`;
        })
        .join("")}</tr>`;
      })
      .join("") ||
    `<tr><td colspan="${Object.keys(t.columns).length + 1}" class="empty">No rows found</td></tr>`;
  byId("rows").closest(".scroll")!.scrollTop = 0;
}
function render() {
  controls();
  toolbar();
  view();
  explorer();
}
function chooseTable(name: string, index = 0) {
  selected = name;
  page = Math.floor(index / pageSize);
  search = "";
  view();
  explorer();
  if (tab === "map") {
    const scroller = document.querySelector(".map-scroll")!;
    const viewport = scroller.getBoundingClientRect();
    const card = document.querySelector(".entity.selected")!.getBoundingClientRect();
    if (card.left < viewport.left || card.right > viewport.right) {
      scroller.scrollBy((card.left + card.right - viewport.left - viewport.right) / 2, 0);
    }
    if (card.top < viewport.top || card.bottom > viewport.bottom)
      scroller.scrollBy(0, card.top - viewport.top - 15);
  }
}
function matches(row: Row, fk: ForeignKey, parent: Row) {
  return fk.columns.every((k, j) => row[k] !== null && row[k] === parent[fk.references[j]]);
}
function follow(index: number, alias: string) {
  const fk = schema.tables[selected].foreignKeys!.find((f) => f.as === alias)!;
  const row = data.tables[selected][index];
  const i = data.tables[fk.table].findIndex((parent) => matches(row, fk, parent));
  if (i >= 0) inspect(fk.table, i);
}
function inspect(name: string, i: number) {
  chooseTable(name, i);
  const tr = document.querySelector<HTMLElement>('tr[data-row="' + i + '"]')!;
  tr.classList.add("highlight");
  tr.scrollIntoView({ block: "nearest" });
  const t = schema.tables[name],
    row = data.tables[name][i];
  const childLinks: string[] = [];
  for (const child of data.order)
    for (const fk of schema.tables[child].foreignKeys ?? []) {
      if (fk.table !== name) continue;
      const related = data.tables[child].flatMap((r, j) => (matches(r, fk, row) ? [j] : []));
      childLinks.push(`<h3>${child} via ${fk.as} · ${related.length} rows</h3>
      <div class="related">${related.map((j) => `<button class="secondary" data-action="child" data-name="${child}" data-index="${j}">#${j + 1} ${icon("arrow", 12)}</button>`).join("")}</div>`);
    }
  openDialog(
    `${name} · Row ${i + 1}`,
    `<dl>${Object.entries(row)
      .map(([k, v]) => {
        const fk = t.foreignKeys?.find((f) => f.columns.includes(k));
        return `<dt>${k}</dt><dd>${fk && v !== null ? `<button class="link" data-action="follow" data-id="${fk.as}" data-index="${i}">${display(v)} → ${fk.table}</button>` : display(v)}</dd>`;
      })
      .join("")}</dl>${childLinks.join("")}`,
  );
}

function editor(mode: "json" | "sql") {
  if (modal.open && area("spec")) {
    drafts[editorMode] = area("spec").value;
  } else {
    drafts.json = pretty(currentSpec(readSeed()));
    drafts.sql = "";
  }
  editorMode = mode;
  const sql = mode === "sql";
  openDialog(
    "Edit schema",
    `<div class="editor-options"><div class="tabs">
      <button data-action="json-mode" aria-pressed="${!sql}">JSON specification</button>
      <button data-action="sql-mode" aria-pressed="${sql}">SQL DDL</button></div>
      <label class="upload">${icon("upload", 15)} Open file<input type="file" id="file" accept=".json,.sql"></label></div>
    <p>${
      sql
        ? "CREATE TABLE only. The parser never runs your SQL. Imported tables start with 10 rows."
        : "Edit tables, rules and scenarios. Applying a specification starts a new comparison."
    }</p>
    <textarea id="spec" aria-label="Schema source" spellcheck="false" maxlength="2000000"></textarea>
    <div class="actions"><button class="secondary" data-action="check">Check schema</button>
    <button class="primary" data-action="apply">Apply schema</button></div>`,
    true,
  );
  area("spec").value = drafts[mode];
}
function parseEditor() {
  const s = area("spec").value;
  return editorMode === "sql" ? parseDDL(s) : parseSpec(s);
}

const presets: Record<string, Rule> = {
  name: { kind: "name" },
  email: { kind: "email" },
  template: { kind: "template", pattern: "value-{#}" },
  integer: { kind: "integer", min: 1, max: 100 },
  sequence: { kind: "sequence", start: 1, step: 1 },
  real: { kind: "real", min: 0, max: 100, precision: 2 },
  date: { kind: "date", start: "2025-01-01", end: "2025-12-31" },
  choice: { kind: "choice", values: ["A", "B"], weights: [7, 3] },
  constant: { kind: "constant", value: "" },
  after: { kind: "after", from: "created", minDays: 1, maxDays: 5 },
  copy: { kind: "copy", from: "parent.name" },
  multiply: { kind: "multiply", left: "quantity", right: "price" },
  sum: { kind: "sum", table: "items", via: "order", column: "amount" },
  when: {
    kind: "when",
    from: "status",
    equals: "open",
    then: { kind: "constant", value: true },
    else: { kind: "constant", value: false },
  },
};
function ruleDialog(name: string, key: string) {
  editing = name;
  editingKey = key;
  const t = schema.tables[name],
    c = col(t.columns[key]),
    fk = t.foreignKeys?.find((f) => f.columns.includes(key));
  const kinds = {
    text: ["name", "email", "template"],
    integer: ["sequence", "integer", "multiply", "sum"],
    real: ["sequence", "integer", "real", "multiply", "sum"],
    boolean: [] as string[],
    date: ["date", "after"],
    timestamp: ["date", "after"],
  }[c.type].concat(["choice", "constant", "copy", "when"]);
  // An imported rule must never fall through to the first option ("auto").
  if (c.rule && !kinds.includes(c.rule.kind)) kinds.push(c.rule.kind);
  openDialog(
    name + "." + key,
    `<p>${c.type} · ${c.nullable ? "Nullable" : "Required"} · ${t.rows} rows</p>
    ${
      fk
        ? `<p>Linked through <b>${fk.as}</b> to ${fk.table} (${fk.references.join(", ")}). Changes affect the entire relationship.</p>
      ${
        fk.weights
          ? '<label>Parent weights (JSON)<textarea class="mini" id="weights">' +
            esc(JSON.stringify(fk.weights)) +
            "</textarea></label>"
          : '<label>Parent skew <input id="skew" inputmode="decimal" value="' + (fk.skew ?? 1) + '"></label>'
      }
      <label>Minimum children per parent <input id="minimum" type="number" min="0" value="${fk.minChildren ?? 0}"></label>`
        : `<label>Generator<select id="kind">${["auto", ...kinds]
            .map((kind) => `<option ${(c.rule?.kind ?? "auto") === kind ? "selected" : ""}>${kind}</option>`)
            .join("")}</select></label>
      <div id="rule-fields"></div>`
    }
    ${
      (fk ? fk.columns.every((k) => col(t.columns[k]).nullable) : c.nullable)
        ? `<label>Null rate (0–1)<input inputmode="decimal" id="nullRate" value="${fk?.nullRate ?? c.nullRate ?? (c.rule ? 0 : 0.1)}"></label>`
        : ""
    }
    <div class="actions"><button class="secondary" data-action="close">Cancel</button><button class="primary" data-action="apply-rule">Apply rule</button></div>`,
  );
  if (!fk) ruleFields();
}
function ruleFields() {
  const c = col(schema.tables[editing].columns[editingKey]);
  const kind = select("kind").value;
  const rate = input("nullRate");
  if (rate && c.nullRate === undefined && !changed(rate)) {
    rate.value = rate.defaultValue = kind === "auto" ? "0.1" : "0";
  }
  const rule = c.rule?.kind === kind ? c.rule : structuredClone(presets[kind]);
  if (rule && rule !== c.rule) {
    const sample =
      data.tables[editing][0]?.[editingKey] ??
      {
        integer: 1,
        real: 1,
        text: "Sample",
        date: "2025-01-01",
        timestamp: "2025-01-01T00:00:00Z",
        boolean: true,
      }[c.type];
    if (rule.kind === "constant") rule.value = sample;
    if (rule.kind === "choice" && c.type !== "text") {
      rule.values = [sample];
      rule.weights = [1];
    }
    if (rule.kind === "date" && c.type === "timestamp") {
      rule.start += "T00:00:00Z";
      rule.end += "T00:00:00Z";
    }
  }
  const values =
    rule?.kind === "sequence"
      ? { start: 1, step: 1, ...rule }
      : rule?.kind === "real"
        ? { precision: 2, ...rule }
        : rule;
  const entries = values ? Object.entries(values).filter(([k]) => k !== "kind") : [];
  if (kind === "email" && !entries.length) entries.push(["from", ""]);
  if (kind === "choice" && !entries.some(([k]) => k === "weights")) entries.push(["weights", []]);
  const fields = byId("rule-fields");
  fields.replaceChildren();
  if (!entries.length) fields.innerHTML = "<p>Uses built-in defaults for this column.</p>";
  for (const [key, v] of entries) {
    const json =
      ["values", "weights", "value", "equals", "then", "else"].includes(key) ||
      (key === "pattern" && v.includes("\r"));
    const label = document.createElement("label");
    label.textContent = key + (json ? " (JSON)" : "");
    const field = document.createElement(json || key === "pattern" ? "textarea" : "input");
    if (field instanceof HTMLTextAreaElement) field.className = "mini";
    if (typeof v === "number" && !json) field.inputMode = "decimal";
    field.dataset.param = key;
    field.dataset.type = json ? "json" : typeof v;
    // Setting the DOM property avoids the HTML parser dropping a leading LF.
    field.defaultValue = json ? JSON.stringify(v) : String(v);
    label.append(field);
    fields.append(label);
  }
}

function changed(el: HTMLInputElement | HTMLTextAreaElement) {
  return el.value !== el.defaultValue;
}

function saveRule() {
  const next = structuredClone(schema),
    t = next.tables[editing],
    c = col(t.columns[editingKey]);
  const fk = t.foreignKeys?.find((f) => f.columns.includes(editingKey));
  if (fk) {
    if (changed(input("minimum"))) fk.minChildren = decimal(input("minimum").value, "minChildren");
    if (fk.weights) {
      if (changed(area("weights"))) fk.weights = parseJSON(area("weights").value) as number[];
    } else if (changed(input("skew"))) fk.skew = decimal(input("skew").value, "skew");
  } else {
    const kind = select("kind").value;
    if (kind === "auto") delete c.rule;
    else {
      // Patch only edited fields. Defaults displayed for convenience must not
      // silently add options to the specification or replace existing values.
      const original = c.rule?.kind === kind ? c.rule : undefined;
      const config: Record<string, unknown> = original ? { ...original } : { kind };
      for (const el of modal.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-param]")) {
        if (original && !changed(el)) continue;
        const key = el.dataset.param!,
          raw = el.value;
        const result =
          el.dataset.type === "json"
            ? parseJSON(raw)
            : el.dataset.type === "number"
              ? decimal(raw, key)
              : raw;
        if (
          (key === "from" && kind === "email" && raw === "") ||
          (key === "weights" && Array.isArray(result) && !result.length)
        )
          delete config[key];
        else config[key] = result;
      }
      c.rule = config as Rule;
    }
    if (c.rule || typeof t.columns[editingKey] !== "string") t.columns[editingKey] = c;
  }
  const rate = input("nullRate");
  if (rate && changed(rate)) (fk ?? c).nullRate = decimal(rate.value, "nullRate");
  apply(validateSchema(next), "custom", false);
}
function exportsMenu() {
  const formats = [
    ["json", "JSON", "One object containing all tables"],
    ["sql", "SQLite script", "STRICT tables and INSERT statements"],
    ["inserts", "SQL inserts", "Existing compatible tables"],
    ["csv", "CSV bundle", "ZIP with one UTF-8 file per table"],
    ["schema", "Specification", "Reusable JSON schema and current seed"],
  ];
  openDialog(
    "Export fixtures",
    `<p>${num(total(data))} rows · ${esc(data.seed)} · ${esc(pinned())}</p>
    ${formats
      .map(
        ([id, name, desc]) => `<button class="option" data-action="download" data-id="${id}">
      ${icon("download")}<span><strong>${name}</strong><small>${desc}</small></span>${icon("right")}</button>`,
      )
      .join("")}
    <p>Specifications include scenario definitions. Pass active IDs with <code>--scenario</code> in the CLI. For a verified database file, use <code>-f sqlite -o demo.db</code>.</p>`,
  );
}
function download(id: string) {
  const body =
    id === "csv"
      ? csvBundle(data)
      : id === "schema"
        ? pretty(currentSpec())
        : id === "json"
          ? toJSON(data)
          : toSQL(data, { insertsOnly: id === "inserts" });
  const ext = id === "csv" ? "zip" : id === "schema" || id === "json" ? "json" : "sql";
  const blob = new Blob([typeof body === "string" ? body : new Uint8Array(body)], {
    type: "application/octet-stream",
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "tablesprig-" + id + "." + ext;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  modal.close();
}
function action(el: HTMLElement) {
  const { action, id = "", name = "", col = "", index = "" } = el.dataset;
  switch (action) {
    case "about":
      openDialog(
        "Local by design",
        `<p>This tab builds synthetic rows from a schema and a seed. Nothing is uploaded or saved. Reloading resets the workbench.</p>
      <p>Click a table header to browse rows, a column to edit its rule, or a row number to explore links. Use Compare to review changes.</p>
      <p>The browser supports JSON and a limited CREATE TABLE grammar. Only the offline CLI can inspect a closed SQLite database.</p>`,
      );
      break;
    case "project":
      openDialog(
        "Choose a schema",
        `<p>Loading a schema replaces the current workbench and comparison.</p>
      <button class="option" data-action="load" data-id="shop">${icon("shop")}<span><strong>Online store</strong><small>Customers, orders, products and totals</small></span>${icon("right")}</button>
      <button class="option" data-action="load" data-id="support">${icon("user")}<span><strong>Help desk</strong><small>Tickets and composite assignments</small></span>${icon("right")}</button>
      <button class="option" data-action="edit">${icon("braces")}<span><strong>Custom schema</strong><small>Open or paste JSON or SQL DDL</small></span>${icon("right")}</button>`,
      );
      break;
    case "load":
      apply(validateSchema(templates[id]), id);
      break;
    case "close":
      modal.close();
      break;
    case "generate":
      regenerate(readSeed());
      break;
    case "random":
      regenerate("sprig-" + crypto.getRandomValues(new Uint32Array(1))[0].toString(36));
      break;
    case "case":
      regenerate(
        readSeed(),
        data.scenarios.includes(id) ? data.scenarios.filter((n) => n !== id) : [...data.scenarios, id],
      );
      break;
    case "clear":
      regenerate(readSeed(), []);
      break;
    case "expand":
      expanded = !expanded;
      el.closest(".cases")!.classList.toggle("expanded", expanded);
      el.setAttribute("aria-expanded", String(expanded));
      break;
    case "tab":
      tab = id;
      toolbar();
      view();
      break;
    case "pin":
      baseline = data;
      view();
      announce("Current rows saved as baseline");
      break;
    case "in":
      zoom = Math.min(1.8, zoom + 0.1);
      view();
      break;
    case "out":
      zoom = Math.max(0.4, zoom - 0.1);
      view();
      break;
    case "fit":
      zoom = 1;
      view();
      break;
    case "table":
      chooseTable(name);
      break;
    case "prev":
      page--;
      rows();
      break;
    case "next":
      page++;
      rows();
      break;
    case "row":
      inspect(selected, +index);
      break;
    case "child":
      inspect(name, +index);
      break;
    case "follow":
      follow(+index, id);
      break;
    case "rule":
      ruleDialog(name, col);
      break;
    case "apply-rule":
      saveRule();
      break;
    case "size": {
      const next = structuredClone(schema);
      next.tables[selected].rows = decimal(input("row-count").value, "rows");
      apply(validateSchema(next), "custom", false);
      break;
    }
    case "edit":
    case "json-mode":
      editor("json");
      break;
    case "sql-mode":
      editor("sql");
      break;
    case "check": {
      const next = parseEditor(),
        d = build(next, next.seed ?? "sprig", []);
      byId("problem").className = "success";
      byId("problem").textContent = "Valid · " + num(total(d)) + " rows";
      break;
    }
    case "apply":
      apply(parseEditor(), "custom");
      break;
    case "export":
      exportsMenu();
      break;
    case "download":
      download(id);
      break;
  }
}
function problem(err: unknown) {
  if (modal.open) {
    byId("problem").className = "";
    byId("problem").textContent = message(err);
    byId("problem").scrollIntoView({ block: "nearest" });
  } else announce(message(err), true);
}

document.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  const el = target.closest<HTMLElement>("[data-action]");
  try {
    if (el) {
      action(el);
      if (!modal.open && !el.isConnected && event.detail === 0) {
        const selector = ["action", "id", "name", "col"]
          .filter((k) => el.dataset[k])
          .map((k) => "[data-" + k + '="' + el.dataset[k] + '"]')
          .join("");
        document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
      }
    } else {
      const tr = target.closest<HTMLElement>("tr[data-row]");
      if (tr && !window.getSelection()?.toString()) inspect(selected, Number(tr.dataset.row));
    }
  } catch (err) {
    problem(err);
  }
});
document.addEventListener("change", async (event) => {
  const el = event.target as HTMLInputElement;
  try {
    if (el.id === "kind") ruleFields();
    if (el.id === "browse-table" || el.id === "rules-table") chooseTable(el.value);
    if (el.id === "file" && el.files?.length) {
      const file = el.files[0];
      if (file.size > 2000000 || !/\.(json|sql)$/i.test(file.name))
        throw new Error("Choose .json or .sql up to 2 MB.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (!el.isConnected) return;
      editor(file.name.toLowerCase().endsWith(".sql") ? "sql" : "json");
      area("spec").value = text;
    }
  } catch (err) {
    problem(err);
  }
});
document.addEventListener("input", (event) => {
  const el = event.target as HTMLInputElement;
  if (el.id === "seed") el.classList.toggle("multiline", el.value.includes("\n"));
  if (el.id === "search") {
    search = el.value;
    page = 0;
    filter();
  }
});
document.addEventListener("keydown", (event) => {
  if (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.isComposing &&
    document.activeElement?.id === "seed"
  ) {
    event.preventDefault();
    try {
      regenerate(readSeed());
    } catch (err) {
      problem(err);
    }
  }
});
document
  .querySelectorAll<HTMLElement>("[data-icon]")
  .forEach((el) => (el.innerHTML = icon(el.dataset.icon!, el.dataset.icon === "external" ? 13 : 16)));
new ResizeObserver(() => {
  if (tab === "map") view();
}).observe(byId("canvas"));
render();
