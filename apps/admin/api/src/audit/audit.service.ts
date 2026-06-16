import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { clampPage, clampPageSize, runList } from '../common/query';
import type { AdminContext } from '../common/admin-request';

export type AuditAction = 'create' | 'update' | 'delete';

export interface AuditEntry {
  admin: AdminContext;
  action: AuditAction;
  /** The table/entity affected. */
  entity: string;
  /** The affected record's canonical id (display form). */
  recordId: string;
  /** Snapshot before the change (null for create). */
  before?: unknown;
  /** Snapshot after the change (null for delete). */
  after?: unknown;
}

/** Append-only log of every admin mutation. */
@Injectable()
export class AuditService {
  constructor(private readonly db: DbService) {}

  async record(entry: AuditEntry): Promise<void> {
    await this.db.getDb().query(
      `CREATE admin_audit CONTENT {
        adminEmail: $adminEmail, action: $action, entity: $entity,
        recordId: $recordId, before: $before, after: $after, at: time::now()
      }`,
      {
        adminEmail: entry.admin.email || 'unknown',
        action: entry.action,
        entity: entry.entity,
        recordId: entry.recordId,
        before: entry.before ?? null,
        after: entry.after ?? null,
      },
    );
  }

  list(query: { page?: unknown; pageSize?: unknown; entity?: string }) {
    const page = clampPage(query.page);
    const pageSize = clampPageSize(query.pageSize);
    return runList(this.db.getDb(), {
      table: 'admin_audit',
      select: '*',
      where: query.entity ? 'entity = $entity' : '',
      orderBy: 'at DESC',
      vars: { entity: query.entity },
      page,
      pageSize,
    });
  }
}
