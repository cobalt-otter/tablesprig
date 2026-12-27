import type { Schema } from "../src/index.js";
import { byId, button, col, esc, icon, num } from "./ui.js";

export const themes = ["jade", "blue", "purple", "gold", "red"];
export function theme(schema: Schema, name: string) {
  return themes[Object.keys(schema.tables).indexOf(name) % themes.length];
}
export function fieldIcon(schema: Schema, name: string, k: string) {
  const t = schema.tables[name];
  const key = t.primaryKey?.includes(k),
    fk = t.foreignKeys?.find((f) => f.columns.includes(k));
  return fk
    ? `<span class="fk ${theme(schema, fk.table)}" title="${key ? "Primary and foreign key" : "Foreign key"} to ${fk.table}">${icon("link", 14)}</span>`
    : key
      ? `<span class="pk" title="Primary key">${icon("key", 14)}</span>`
      : '<span class="dot"></span>';
}

export function diagram(schema: Schema, selected: string, zoom: number) {
  const canvas = byId("canvas");
  const names = Object.keys(schema.tables);
  const width = canvas.clientWidth,
    height = canvas.clientHeight;
  const previous = canvas.querySelector(".map-scroll");
  const left = previous?.scrollLeft ?? 0,
    top = previous?.scrollTop ?? 0;
  const compact = width < 900;
  const count = Math.min(4, names.length);
  // Use a single horizontal strip for short schemas, then wrap in groups.
  const gap = compact ? 36 : Math.min(74, Math.max(54, width * 0.05));
  const w = compact
    ? 190
    : Math.round(Math.max(198, Math.min((width - gap * (count - 1) - 68) / count, 244)));
  const contentWidth = count * w + (count - 1) * gap + 60;
  const fit =
    width <= 620 && count > 1
      ? Math.min(1, Math.max(0.72, width / (w * 2 + gap + 28)))
      : Math.min(1, Math.max(0.82, width / contentWidth));
  const scale = zoom * fit;
  // Keep field targets at least 24 CSS pixels tall at the default zoom.
  // Use the same spacing for table heights and relationship endpoints.
  const rowHeight = Math.max(26, Math.ceil(24.5 / fit));
  const offset = Math.max(width <= 620 ? 14 : 30, (width / scale - (contentWidth - 60)) / 2);
  const heights = names.map((name) => 57 + Object.keys(schema.tables[name].columns).length * rowHeight);
  const stride = Math.max(...heights) + 116;
  const base = Math.max(22, (height / scale - Math.max(...heights) - 38) / 2);
  const layout = names.map((name, i) => ({
    name,
    x: offset + (i % count) * (w + gap),
    y:
      base +
      Math.floor(i / count) * stride +
      (Math.max(...heights) - heights[i]) / 2 +
      (i % 2 === 0 ? -15 : 14),
    h: heights[i],
  }));
  const innerWidth = Math.max(contentWidth, width / scale);
  const innerHeight = Math.max(height / scale, ...layout.map((p) => p.y + p.h + 48));
  const anchor = (name: string, key: string) =>
    49 + Object.keys(schema.tables[name].columns).indexOf(key) * rowHeight + rowHeight / 2;
  const lines: string[] = [];
  let relationships = 0;
  for (const p of layout) {
    const child = schema.tables[p.name];
    for (const fk of child.foreignKeys ?? []) {
      const parent = layout.find((item) => item.name === fk.table)!;
      const right = parent.x > p.x;
      const dir = right ? 1 : -1;
      relationships++;
      fk.columns.forEach((k, j) => {
        const x = p.x + (right ? w : 0),
          y = p.y + anchor(p.name, k);
        const tx = parent.x + (right ? 0 : w),
          ty = parent.y + anchor(parent.name, fk.references[j]);
        const mid = (x + tx) / 2 + ((j % 3) - 1) * 6;
        const radius = Math.min(9, Math.abs(y - ty) / 2);
        const sy = Math.sign(ty - y);
        let d = `M${x} ${y} H${mid - radius * dir} Q${mid} ${y} ${mid} ${y + sy * radius} V${ty - sy * radius} Q${mid} ${ty} ${mid + radius * dir} ${ty} H${tx}`;
        if (Math.abs(ty - y) < 6) d = "M" + x + " " + y + "L" + tx + " " + ty;
        if (
          Math.abs(p.x - parent.x) > w + gap + 1 ||
          p.x === parent.x ||
          Math.abs(p.y - parent.y) > stride / 2
        ) {
          const lane = Math.max(p.y + p.h, parent.y + parent.h) + 10 + (relationships % 4) * 4;
          d = `M${x} ${y}h${dir * 14} V${lane} H${tx - dir * 14} V${ty} H${tx}`;
        }
        lines.push(`<g class="wire ${theme(schema, parent.name)}">
          <title>${p.name}.${k} → ${parent.name}.${fk.references[j]}</title>
          <path d="${d}"/><path d="M${x} ${y - 5}l${dir * 9} 5-0.01 0L${x} ${y + 5}"/>
          <circle cx="${tx}" cy="${ty}" r="3.5"/></g>`);
      });
    }
  }
  const cards = layout
    .map(({ name, x, y }) => {
      const t = schema.tables[name];
      return `<article class="entity ${theme(schema, name)} ${name === selected ? "selected" : ""}" style="left:${x}px;top:${y}px;width:${w}px">
      <button class="entity-head" data-action="table" data-name="${name}" aria-pressed="${name === selected}" title="Browse ${name}">
        <span class="tile">${icon("table", 15)}</span><strong>${esc(name)}</strong><small>${num(t.rows)}</small>
      </button>
      <div class="entity-body">${Object.entries(t.columns)
        .map(
          ([k, c]) => `
        <button data-action="rule" data-name="${name}" data-col="${k}" class="field" title="Edit ${name}.${k}">
          ${fieldIcon(schema, name, k)}<span>${k}</span><small>${col(c).type}${col(c).nullable ? "?" : ""}</small>
        </button>`,
        )
        .join("")}</div>
    </article>`;
    })
    .join("");
  canvas.innerHTML = `<div class="map-scroll"><div style="width:${Math.ceil(innerWidth * scale)}px;height:${Math.ceil(innerHeight * scale)}px">
    <div class="drawing" style="--field-height:${rowHeight}px;transform:scale(${scale});width:${innerWidth}px;height:${innerHeight}px">
      <svg class="wires" width="${innerWidth}" height="${innerHeight}" aria-label="${relationships} foreign key relationships">${lines.join("")}</svg>
      ${cards}
    </div></div></div>
    <div class="zoom">${button("out", "minus", "Zoom out")}<span>${Math.round(scale * 100)}%</span>${button("in", "plus", "Zoom in")}${button("fit", "fit", "Reset zoom")}</div>
    <div class="legend"><span class="pk">${icon("key", 14)}</span> Primary key <span class="fk blue">${icon("link", 14)}</span> Foreign key</div>`;
  const scroller = canvas.querySelector(".map-scroll")!;
  scroller.scrollTo(left, top);
}
