/** Dates are calendar days in YYYY-MM-DD and timestamps are UTC ISO strings. */
export type DataType = "integer" | "real" | "text" | "boolean" | "date" | "timestamp";
export type Value = string | number | boolean | null;
export type Row = Record<string, Value>;
export type Rule =
  | { kind: "sequence"; start?: number; step?: number }
  | { kind: "integer"; min: number; max: number }
  | { kind: "real"; min: number; max: number; precision?: number }
  | { kind: "choice"; values: Value[]; weights?: number[] }
  | { kind: "constant"; value: Value }
  | { kind: "name" }
  | { kind: "email"; from?: string }
  | { kind: "template"; pattern: string }
  | { kind: "date"; start: string; end: string }
  | { kind: "after"; from: string; minDays: number; maxDays: number }
  | { kind: "copy"; from: string }
  | { kind: "multiply"; left: string; right: string }
  | { kind: "sum"; table: string; via: string; column: string }
  | { kind: "when"; from: string; equals: Value; then: Rule; else: Rule };

export interface Column {
  type: DataType;
  nullable?: boolean;
  nullRate?: number;
  rule?: Rule;
}

export interface ForeignKey {
  /** Relationship name for use in expressions, sums and scenarios. */
  as: string;
  columns: string[];
  table: string;
  references: string[];
  /** 1 is uniform, higher favors earlier parent rows. */
  skew?: number;
  /** Per-parent relative weights for remaining links, in row order. */
  weights?: number[];
  minChildren?: number;
  nullRate?: number;
}

export interface Table {
  rows: number;
  columns: Record<string, DataType | Column>;
  primaryKey?: string[];
  unique?: string[][];
  foreignKeys?: ForeignKey[];
}

export interface Scenario {
  description: string;
  set?: { table: string; row: number; values?: Row; links?: Record<string, number | null> }[];
  counts?: { table: string; via: string; parent: number; count: number }[];
}

export interface Schema {
  version: 1;
  seed?: string;
  tables: Record<string, Table>;
  scenarios?: Record<string, Scenario>;
}

export interface Options {
  seed?: string;
  scenarios?: string[];
}

export interface Dataset {
  schema: Schema;
  seed: string;
  scenarios: string[];
  /** Parents precede children. */
  order: string[];
  tables: Record<string, Row[]>;
}

export class SprigError extends Error {
  constructor(
    public path: string,
    detail: string,
  ) {
    super(path + ": " + detail);
    this.name = "SprigError";
  }
}
