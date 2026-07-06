import { Injectable, NotFoundException } from '@nestjs/common';
import { ContentReportRepository } from '@pendi/data';
import { EventsPublisher } from '@pendi/events';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { clampPage, clampPageSize } from '../common/query';
import type { AdminContext } from '../common/admin-request';
import { UsersService } from '../users/users.service';

export interface ResolveBody {
  note?: string;
  /** Delete the reported message (message reports only). */
  deleteMessage?: boolean;
  /** Suspend the offender (reported user, or a message's sender). */
  banUser?: boolean;
}

/** The moderation reports queue: list, resolve (with optional one-click delete
 *  message / suspend offender), and dismiss. Reuses the shared report repo over
 *  the admin's own connection. */
@Injectable()
export class ModerationService {
  private readonly reports: ContentReportRepository;

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly users: UsersService,
    private readonly events: EventsPublisher,
  ) {
    this.reports = new ContentReportRepository(this.db);
  }

  /** Paginated queue, optionally filtered by status, enriched for the table. */
  async list(query: {
    status?: string;
    page?: string;
    pageSize?: string;
    q?: string;
  }): Promise<{
    rows: Record<string, unknown>[];
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
  }> {
    const page = clampPage(query.page);
    const pageSize = clampPageSize(query.pageSize);
    const status =
      query.status && query.status !== 'all' ? query.status : undefined;
    const { rows, total } = await this.reports.listByStatus(
      status,
      page,
      pageSize,
      query.q?.trim() || undefined,
    );

    // Offender = the user a moderator would act on: a reported user directly,
    // or the sender of a reported message. Resolve message text + senders.
    const messageIds = rows
      .filter((r) => r.kind === 'message')
      .map((r) => r.targetId);
    const messages = await this.messagesByIds(messageIds);

    const enriched = rows.map((r) => {
      const msg = r.kind === 'message' ? messages.get(r.targetId) : undefined;
      const offenderId = r.kind === 'user' ? r.targetId : (msg?.sender ?? null);
      return {
        ...r,
        _key: r.id,
        offenderId,
        messageText: msg?.text ?? null,
      };
    });

    return {
      rows: enriched,
      total,
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async resolve(
    id: string,
    body: ResolveBody,
    admin: AdminContext,
  ): Promise<{ ok: true }> {
    const report = await this.reports.byId(id);
    if (!report) throw new NotFoundException('Report not found');

    if (body.deleteMessage && report.kind === 'message') {
      await this.db.getDb().query(`DELETE type::record('message', $mid);`, {
        mid: report.targetId,
      });
      await this.audit.record({
        admin,
        action: 'delete',
        entity: 'message',
        recordId: `message:${report.targetId}`,
        before: { viaReport: id },
        after: null,
      });
    }

    if (body.banUser) {
      const offenderId = await this.offenderOf(report);
      if (offenderId) {
        await this.users.setBanned(offenderId, true, `Report ${id}`, admin);
      }
    }

    await this.reports.setStatus(id, 'resolved', admin.email, body.note);
    await this.audit.record({
      admin,
      action: 'update',
      entity: 'content_report',
      recordId: `content_report:${id}`,
      before: { status: report.status },
      after: {
        status: 'resolved',
        deletedMessage: !!body.deleteMessage,
        bannedUser: !!body.banUser,
        note: body.note ?? null,
      },
    });
    // Refresh the Moderation view in other open dashboards.
    this.events.emitToAdmins({ type: 'moderation.changed' });
    return { ok: true };
  }

  async dismiss(
    id: string,
    body: { note?: string },
    admin: AdminContext,
  ): Promise<{ ok: true }> {
    const report = await this.reports.byId(id);
    if (!report) throw new NotFoundException('Report not found');
    await this.reports.setStatus(id, 'dismissed', admin.email, body.note);
    await this.audit.record({
      admin,
      action: 'update',
      entity: 'content_report',
      recordId: `content_report:${id}`,
      before: { status: report.status },
      after: { status: 'dismissed', note: body.note ?? null },
    });
    this.events.emitToAdmins({ type: 'moderation.changed' });
    return { ok: true };
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  /** The user to suspend for a report: a reported user, or a message's sender. */
  private async offenderOf(report: {
    kind: string;
    targetId: string;
  }): Promise<string | null> {
    if (report.kind === 'user') return report.targetId;
    if (report.kind === 'message') {
      const msg = (await this.messagesByIds([report.targetId])).get(
        report.targetId,
      );
      return msg?.sender ?? null;
    }
    return null;
  }

  private async messagesByIds(
    ids: string[],
  ): Promise<Map<string, { text: string; sender: string }>> {
    const out = new Map<string, { text: string; sender: string }>();
    const clean = [...new Set(ids)].filter(Boolean);
    if (!clean.length) return out;
    const [rows] = await this.db
      .getDb()
      .query<[Array<{ id: string; text?: string; sender?: string }>]>(
        `SELECT meta::id(id) AS id, text, sender FROM message WHERE meta::id(id) IN $ids;`,
        { ids: clean },
      );
    for (const r of rows ?? []) {
      out.set(String(r.id), {
        text: r.text ?? '',
        sender: String(r.sender ?? ''),
      });
    }
    return out;
  }
}
