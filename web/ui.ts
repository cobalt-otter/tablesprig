import type { Column, DataType, Value } from "../src/index.js";

const paths: Record<string, string> = {
  code: "M8 6l-6 6 6 6m8-12 6 6-6 6m-2-15-4 18",
  external: "M6 18 18 6M7 6h11v11",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  down: "M6 9l6 6 6-6",
  left: "M15 6l-6 6 6 6",
  right: "M9 6l6 6-6 6",
  data: "M3 6a9 3.5 0 1 0 18 0 9 3.5 0 1 0-18 0v12a9 3.5 0 0 0 18 0V6M3 12a9 3.5 0 0 0 18 0",
  table: "M3 4h18v16H3zM3 9h18M9 9v11M3 14.5h18",
  grid: "M3 4h18v16H3zM3 9h18M9 9v11m6-11v11M3 14.5h18",
  map: "M8 3h8v6H8zM2 16h7v5H2zm13 0h7v5h-7zM12 9v3m-7 4v-4h14v4",
  sliders: "M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11M8 4h4v4H8zm6 6h4v4h-4zm-8 6h4v4H6z",
  compare: "M4 7h16l-4-4M20 17H4l4 4",
  braces: "M9 3H7q-2 0-2 2v4q0 3-3 3 3 0 3 3v4q0 2 2 2h2M15 3h2q2 0 2 2v4q0 3 3 3-3 0-3 3v4q0 2-2 2h-2",
  dice: "M6 3H18Q21 3 21 6V18Q21 21 18 21H6Q3 21 3 18V6Q3 3 6 3ZM7.5 7.5v.5h.5v-.5zM16 16v.5h.5V16zM12 12v.5h.5V12zM16 7.5V8h.5v-.5zM7.5 16v.5H8V16z",
  refresh: "M20 10a8 8 0 0 0-14-4l-2 3m0-6v6h6m-6 5a8 8 0 0 0 14 4l2-3m0 6v-6h-6",
  leaf: "M5 19C-1 6 14 8 20 3c3 17-9 19-15 16zm-2 3 12-11",
  user: "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M5 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0m12 4h5",
  whale: "M3 20V12h4v8zm7 0V8h4v12zm7 0V4h4v16z",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  cancel: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M6 6l12 12",
  globe: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3Q4 12 12 21q8-9 0-18",
  bounds: "M7 3H3v18h4m10-18h4v18h-4M8 12h8m-5-3-3 3 3 3",
  shop: "M3 10l2-7h14l2 7q-3 5-6 0-3 5-6 0-3 5-6 0zm2 2v9h14v-9m-9 9v-5h4v5",
  key: "M14 4a5 5 0 1 1-3 9l-2 2v3H6v3H3v-5l7-7a5 5 0 0 1 4-5zm1 4h.5",
  link: "M9 8l2-2a5 5 0 0 1 7 7l-2 2m-1 1-2 2a5 5 0 0 1-7-7l2-2m1 6 6-6",
  check: "M4 12l5 5L20 6",
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  fit: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5",
  search: "M17 10A7 7 0 1 1 3 10a7 7 0 1 1 14 0zm-2 5 6 6",
  close: "M6 6l12 12M6 18 18 6",
  upload: "M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5",
  edit: "M4 20l1-5L17 3l4 4L9 19zM14 6l4 4",
  arrow: "M3 12h17m-6-6 6 6-6 6",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3",
  pin: "M8 3h8v7l3 3v2H5v-2l3-3zM12 15v6",
  spark: "M12 3Q13 11 21 12 13 13 12 21 11 13 3 12 11 11 12 3Z",
};

export const icon = (name: string, size = 17) =>
  '<svg aria-hidden="true" width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  paths[name] +
  '"/></svg>';
export const esc = (s: unknown) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
export const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const col = (c: DataType | Column): Column => (typeof c === "string" ? { type: c } : c);
export const num = (n: number) => n.toLocaleString("en-US");
export function display(v: Value | undefined) {
  if (v === null) return "<em>NULL</em>";
  if (v === undefined) return "<em>—</em>";
  if (v === "") return '<em>""</em>';
  if (typeof v === "boolean") return '<span class="mono">' + v + "</span>";
  if (typeof v === "number") return '<span class="num">' + v + "</span>";
  const tags: Record<string, string> = {
    Standard: "slate",
    Plus: "blue",
    Pro: "purple",
    Late: "gold",
    Delivered: "jade",
    Cancelled: "red",
    "In transit": "blue",
    High: "gold",
    Normal: "jade",
    Low: "slate",
    Urgent: "red",
  };
  return Object.hasOwn(tags, v) ? '<span class="badge ' + tags[v] + '">' + esc(v) + "</span>" : esc(v);
}

export function button(action: string, glyph: string, title: string, extra = "") {
  return (
    '<button type="button" class="square" data-action="' +
    action +
    '" aria-label="' +
    esc(title) +
    '" title="' +
    esc(title) +
    '" ' +
    extra +
    ">" +
    icon(glyph) +
    "</button>"
  );
}
export const pretty = (v: unknown) => JSON.stringify(v, null, 2);
