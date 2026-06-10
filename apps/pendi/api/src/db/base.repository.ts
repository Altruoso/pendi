import { RecordId, type Surreal } from 'surrealdb';
import type { DbService } from './db.service';

/**
 * Generic CRUD over one SurrealDB table — the syren repository pattern.
 * Repositories are thin; services compose them and own the business logic.
 *
 * Conventions:
 *  - User-owned rows carry a plain `user` (userId string) field, filterable.
 *  - Entities use NORMAL surreal record ids; `id` is exposed to the app as
 *    `meta::id(id)` via {@link rowsOf}/{@link rowOf} or the SDK's RecordId.
 *  - Natural-key tables (override, friendship, media_release) use composite
 *    record ids for upsert semantics — see their concrete repositories.
 */
export abstract class BaseRepository<
  T extends Record<string, unknown> = Record<string, unknown>,
> {
  protected abstract tableName: string;

  constructor(protected readonly dbService: DbService) {}

  protected get db(): Surreal {
    return this.dbService.getDb();
  }

  protected toRecordId(id: RecordId | string): RecordId {
    return typeof id === 'string' ? new RecordId(this.tableName, id) : id;
  }

  /** Strip SurrealDB NULLs (zod optionals want undefined) + stringify the id. */
  protected plain(row: unknown): Record<string, unknown> | null {
    if (row == null || typeof row !== 'object') return null;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row as Record<string, unknown>)) {
      if (v === null) continue;
      if (k === 'id' && Array.isArray(v)) {
        // Legacy composite record ids surface as arrays via meta::id.
        out[k] = v.map(String).join(':');
        continue;
      }
      out[k] = v instanceof RecordId ? String(v.id) : v;
    }
    return out;
  }

  // ── CREATE ────────────────────────────────────────────────────────────────

  async create(data: Partial<T>): Promise<Record<string, unknown>> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `CREATE type::table($__tb) CONTENT $__data`,
      { __tb: this.tableName, __data: data },
    );
    const row = rows?.[0];
    const p = this.plain(row) ?? {};
    if (row && typeof row === 'object' && 'id' in row) {
      const rid = (row as { id: unknown }).id;
      p.id = typeof rid === 'string' ? rid : String((rid as { id: unknown }).id);
    }
    return p;
  }

  // ── READ ──────────────────────────────────────────────────────────────────

  protected buildWhere(filters: Record<string, unknown>): {
    where: string;
    bindings: Record<string, unknown>;
  } {
    const clauses = Object.keys(filters).map((key) => `${key} = $${key}`);
    return {
      where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '',
      bindings: { ...filters },
    };
  }

  async findOne(
    filters: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    const rows = await this.findMany(filters, { limit: 1 });
    return rows[0] ?? null;
  }

  async findMany(
    filters: Record<string, unknown> = {},
    options: {
      sort?: { field: string; order?: 'asc' | 'desc' };
      limit?: number;
    } = {},
  ): Promise<Record<string, unknown>[]> {
    const { where, bindings } = this.buildWhere(filters);
    const order = options.sort
      ? `ORDER BY ${options.sort.field} ${(options.sort.order ?? 'asc').toUpperCase()}`
      : '';
    const limit = options.limit !== undefined ? `LIMIT ${options.limit}` : '';
    const sql = [
      `SELECT *, meta::id(id) AS id FROM ${this.tableName}`,
      where,
      order,
      limit,
    ]
      .filter(Boolean)
      .join(' ');
    const result = await this.db.query<[Record<string, unknown>[]]>(
      sql,
      bindings,
    );
    return (result[0] ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p] : [];
    });
  }

  // ── UPDATE ────────────────────────────────────────────────────────────────

  async merge(
    id: RecordId | string,
    data: Partial<T>,
  ): Promise<Record<string, unknown> | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `UPDATE $__rid MERGE $__data`,
      { __rid: this.toRecordId(id), __data: data },
    );
    return this.plain(rows?.[0]);
  }

  async mergeWhere(
    filters: Record<string, unknown>,
    data: Partial<T>,
  ): Promise<void> {
    const { where, bindings } = this.buildWhere(filters);
    await this.db.query(`UPDATE ${this.tableName} MERGE $__data ${where}`, {
      ...bindings,
      __data: data,
    });
  }

  // ── DELETE ────────────────────────────────────────────────────────────────

  async delete(id: RecordId | string): Promise<void> {
    await this.db.delete(this.toRecordId(id));
  }

  async deleteWhere(filters: Record<string, unknown>): Promise<void> {
    const { where, bindings } = this.buildWhere(filters);
    if (!where) throw new Error('deleteWhere requires filters');
    await this.db.query(`DELETE ${this.tableName} ${where}`, bindings);
  }
}
