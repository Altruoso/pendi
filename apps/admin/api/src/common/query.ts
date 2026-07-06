import type { Surreal } from 'surrealdb';
import { plainify } from '../db/plain';

/** A safe SQL identifier (table or field name). Defense-in-depth on top of the
 *  registry allowlist — nothing user-supplied is ever interpolated raw. */
const IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
export function isIdent(name: string): boolean {
  return IDENT.test(name);
}
export function assertIdent(name: string): string {
  if (!isIdent(name)) throw new Error(`Unsafe identifier: ${name}`);
  return name;
}

export function clampPage(raw: unknown, def = 1): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : def;
}

export function clampPageSize(raw: unknown, def = 25, max = 200): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return def;
  return Math.min(Math.max(Math.floor(n), 1), max);
}

export interface ListResult<T = Record<string, unknown>> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface RunListArgs {
  table: string;
  /** Pre-validated, comma-joined SELECT projection. */
  select: string;
  /** Pre-validated WHERE body (without the WHERE keyword), or empty. */
  where?: string;
  /** Pre-validated ORDER BY body (without the keyword), or empty. */
  orderBy?: string;
  /**
   * Pre-validated `LET` statements (each ending in `;`) prepended before the
   * page and count statements. Bindings persist across statements within one
   * query() call, so both the page select and the count see them — used for
   * "id IN precomputed set" filters without per-row correlated subqueries.
   */
  preamble?: string;
  vars?: Record<string, unknown>;
  page: number;
  pageSize: number;
}

/**
 * Runs a paginated list as a single two-statement query: the page of rows plus
 * a `count() … GROUP ALL` total. One round-trip, server-side pagination — never
 * pulls the whole table to count in memory.
 */
export async function runList<T = Record<string, unknown>>(
  db: Surreal,
  args: RunListArgs,
): Promise<ListResult<T>> {
  const table = assertIdent(args.table);
  const start = (args.page - 1) * args.pageSize;
  const whereSql = args.where ? `WHERE ${args.where}` : '';
  const orderSql = args.orderBy ? `ORDER BY ${args.orderBy}` : '';
  const preamble = args.preamble ?? '';
  const preambleCount = preamble ? (preamble.match(/;/g)?.length ?? 0) : 0;
  const sql =
    preamble +
    `SELECT ${args.select} FROM ${table} ${whereSql} ${orderSql} LIMIT $limit START $start;` +
    `SELECT count() FROM ${table} ${whereSql} GROUP ALL;`;
  const res = await db.query(sql, {
    ...args.vars,
    limit: args.pageSize,
    start,
  });
  const rows = (plainify(res[preambleCount] ?? []) as T[]) ?? [];
  const countRows = (res[preambleCount + 1] ?? []) as Array<{ count?: number }>;
  const total = countRows[0]?.count ?? 0;
  return {
    rows,
    total,
    page: args.page,
    pageSize: args.pageSize,
    pageCount: Math.max(1, Math.ceil(total / args.pageSize)),
  };
}
