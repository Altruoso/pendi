import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { RecordId } from 'surrealdb';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import {
  clampPage,
  clampPageSize,
  isIdent,
  runList,
  type ListResult,
} from '../common/query';
import { plainify, recordIdFor, type RecordKey } from '../db/plain';
import type { AdminContext } from '../common/admin-request';
import {
  buildSelect,
  getResource,
  ownerWhere,
  searchClause,
  sortClause,
  type AdminResource,
} from './registry';

export interface ListQuery {
  page?: string;
  pageSize?: string;
  q?: string;
  sort?: string;
  dir?: string;
  userId?: string;
  /** Optional exact-match filter on a single column (e.g. circle, feedId). */
  filterField?: string;
  filterValue?: string;
}

/** Generic, registry-driven CRUD over any registered table. Every list is
 *  server-paginated; every mutation is gated by the resource's caps and
 *  recorded in the audit log. */
@Injectable()
export class ResourcesService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private resource(table: string): AdminResource {
    const r = getResource(table);
    if (!r) throw new NotFoundException(`Unknown resource: ${table}`);
    return r;
  }

  async list(table: string, query: ListQuery): Promise<ListResult> {
    const r = this.resource(table);
    const page = clampPage(query.page);
    const pageSize = clampPageSize(query.pageSize);

    const clauses: string[] = [];
    const vars: Record<string, unknown> = {};

    if (query.userId) {
      const ow = ownerWhere(r.owner);
      if (ow) {
        clauses.push(ow);
        vars.uid = query.userId;
      }
    }
    const search = searchClause(r, query.q);
    if (search) {
      clauses.push(search);
      vars.q = query.q!.toLowerCase();
    }

    // Exact-match column filter (powers the Circles/Feeds child tables). The
    // field is validated as an identifier and must not be a secret column; the
    // value is always a bound param. 'true'/'false' bind as booleans so
    // filters over boolean columns (abuseFlag, read, …) actually match.
    if (query.filterField && query.filterValue != null) {
      const f = query.filterField;
      if (isIdent(f) && !r.secret.includes(f)) {
        clauses.push(`${f} = $filterValue`);
        vars.filterValue =
          query.filterValue === 'true'
            ? true
            : query.filterValue === 'false'
              ? false
              : query.filterValue;
      }
    }

    return runList(this.db.getDb(), {
      table: r.table,
      select: buildSelect(r, false),
      where: clauses.join(' AND '),
      orderBy: sortClause(r, query.sort, query.dir),
      vars,
      page,
      pageSize,
    });
  }

  async get(table: string, key: RecordKey): Promise<Record<string, unknown>> {
    const r = this.resource(table);
    const rid = recordIdFor(r.table, key);
    const res = await this.db
      .getDb()
      .query(`SELECT ${buildSelect(r, true)} FROM $rid;`, {
        rid,
      });
    const row = (res[0] as unknown[] | undefined)?.[0];
    if (!row) throw new NotFoundException('Record not found');
    return plainify(row) as Record<string, unknown>;
  }

  async create(
    table: string,
    body: unknown,
    admin: AdminContext,
  ): Promise<Record<string, unknown>> {
    const r = this.resource(table);
    if (!r.caps.create) {
      throw new ForbiddenException(`Creating ${table} is not allowed`);
    }
    const data = this.sanitize(body);
    const res = await this.db
      .getDb()
      .query(`CREATE type::table($tb) CONTENT $data;`, {
        tb: r.table,
        data,
      });
    const created = (res[0] as unknown[] | undefined)?.[0] as
      | Record<string, unknown>
      | undefined;
    const after = plainify(created) as Record<string, unknown> | null;
    await this.audit.record({
      admin,
      action: 'create',
      entity: r.table,
      recordId: this.idStr(after),
      before: null,
      after,
    });
    const key = this.keyOf(created);
    return key !== undefined ? this.get(table, key) : (after ?? {});
  }

  async update(
    table: string,
    key: RecordKey,
    body: unknown,
    admin: AdminContext,
  ): Promise<Record<string, unknown>> {
    const r = this.resource(table);
    if (!r.caps.update) {
      throw new ForbiddenException(`Editing ${table} is not allowed`);
    }
    const before = await this.get(table, key); // 404s if missing
    const patch = this.sanitize(body);
    const rid = recordIdFor(r.table, key);
    await this.db.getDb().query(`UPDATE $rid MERGE $patch;`, { rid, patch });
    const after = await this.get(table, key);
    await this.audit.record({
      admin,
      action: 'update',
      entity: r.table,
      recordId: this.idStr(before),
      before,
      after,
    });
    return after;
  }

  async remove(
    table: string,
    key: RecordKey,
    admin: AdminContext,
  ): Promise<{ ok: true }> {
    const r = this.resource(table);
    if (!r.caps.delete) {
      throw new ForbiddenException(`Deleting ${table} is not allowed`);
    }
    const before = await this.get(table, key); // 404s if missing
    const rid = recordIdFor(r.table, key);
    await this.db.getDb().query(`DELETE $rid;`, { rid });
    await this.audit.record({
      admin,
      action: 'delete',
      entity: r.table,
      recordId: this.idStr(before),
      before,
      after: null,
    });
    return { ok: true };
  }

  /** The record's display id as a string (plainify already stringified it). */
  private idStr(row: Record<string, unknown> | null | undefined): string {
    const id = row?.id;
    return typeof id === 'string' ? id : '';
  }

  /** Drop client-managed fields; reject anything that isn't a JSON object. */
  private sanitize(body: unknown): Record<string, unknown> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('Body must be a JSON object');
    }
    const out = { ...(body as Record<string, unknown>) };
    delete out.id;
    delete out._key;
    return out;
  }

  /** Extract the JSON-safe record key from a freshly-created row's RecordId. */
  private keyOf(
    row: Record<string, unknown> | undefined,
  ): RecordKey | undefined {
    const id = row?.id;
    if (id instanceof RecordId) return plainify(id.id) as RecordKey;
    return undefined;
  }
}
