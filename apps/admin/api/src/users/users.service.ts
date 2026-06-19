import { Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import {
  clampPage,
  clampPageSize,
  runList,
  type ListResult,
} from '../common/query';
import { plainify } from '../db/plain';
import type { AdminContext } from '../common/admin-request';
import { ADMIN_RESOURCES, ownerWhere } from '../resources/registry';

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;
const DAY_MS = 86_400_000;
const INACTIVE_DAYS = 30;

/** Every user-scoped table — drives the 360 counts and the full-purge delete. */
const SCOPED = ADMIN_RESOURCES.filter((r) => r.owner.kind !== 'none');

export interface UserSignal {
  key: string;
  label: string;
  severity: 'info' | 'warning';
}

@Injectable()
export class UsersService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /** Paginated, lightly-enriched roster (last-seen + a few issue flags). */
  async list(query: {
    page?: string;
    pageSize?: string;
    q?: string;
    sort?: string;
    dir?: string;
  }): Promise<ListResult> {
    const db = this.db.getDb();
    const page = clampPage(query.page);
    const pageSize = clampPageSize(query.pageSize);

    const where = query.q
      ? '(string::contains(string::lowercase(email), $q) OR string::contains(string::lowercase(name), $q))'
      : '';
    const sortField = ['createdAt', 'updatedAt', 'email', 'name'].includes(
      query.sort ?? '',
    )
      ? query.sort!
      : 'createdAt';
    const dir = query.dir === 'asc' ? 'ASC' : 'DESC';

    const base = await runList<Record<string, unknown>>(db, {
      table: 'user',
      select: '*, meta::id(id) AS _key OMIT image',
      where,
      orderBy: `${sortField} ${dir}`,
      vars: query.q ? { q: query.q.toLowerCase() } : {},
      page,
      pageSize,
    });

    const ids = base.rows.map((r) => String(r._key));
    const [lastSeen, profiled] = await Promise.all([
      this.lastSeenFor(ids),
      this.profiledSet(ids),
    ]);

    const now = Date.now();
    base.rows = base.rows.map((u) => {
      const id = String(u._key);
      const lastSeenAt = lastSeen.get(id) ?? null;
      const hasProfile = profiled.has(id);
      const flags: string[] = [];
      if (!u.emailVerified) flags.push('emailUnverified');
      if (!hasProfile) flags.push('onboardingIncomplete');
      if (!lastSeenAt || now - Date.parse(lastSeenAt) > INACTIVE_DAYS * DAY_MS)
        flags.push('inactive');
      return { ...u, id, lastSeenAt, hasProfile, flags };
    });
    return base;
  }

  /** The 360° view: identity, profile, per-table counts, and issue signals. */
  async detail(userId: string) {
    const db = this.db.getDb();
    const now = new Date().toISOString();

    const fixed = await db.query(
      `SELECT *, meta::id(id) AS id OMIT image FROM type::record('user', $uid);
       SELECT * FROM type::record('profile', $uid);
       SELECT mime FROM type::record('avatar', $uid);
       SELECT math::max(time::unix(updatedAt ?? createdAt)) AS lastSeenUnix, count() AS sessions
         FROM session WHERE userId = $uid GROUP ALL;
       SELECT count() FROM feed WHERE lastError != NONE
         AND meta::id(id) IN (SELECT VALUE feedId FROM feed_sub WHERE ${USER_WHERE}) GROUP ALL;
       SELECT count() FROM reminder WHERE status = 'pending' AND dueAt < $now AND ${USER_WHERE} GROUP ALL;
       SELECT count() FROM invite WHERE status = 'pending' AND inviter = $uid GROUP ALL;`,
      { uid: userId, now },
    );

    const userRow = plainify((fixed[0] as unknown[] | undefined)?.[0]) as
      | Record<string, unknown>
      | undefined;
    if (!userRow) throw new NotFoundException('User not found');

    const profile =
      (plainify((fixed[1] as unknown[] | undefined)?.[0]) as Record<
        string,
        unknown
      > | null) ?? null;
    const hasAvatar = Boolean(
      (fixed[2] as Array<{ mime?: string }> | undefined)?.[0]?.mime,
    );
    const sess =
      (fixed[3] as Array<{ lastSeenUnix?: number; sessions?: number }>)?.[0] ??
      {};
    const lastSeenAt = sess.lastSeenUnix
      ? new Date(sess.lastSeenUnix * 1000).toISOString()
      : null;
    const sessions = sess.sessions ?? 0;
    const cnt = (i: number) =>
      (fixed[i] as Array<{ count?: number }> | undefined)?.[0]?.count ?? 0;
    const feedErrors = cnt(4);
    const remindersStuck = cnt(5);
    const stuckInvites = cnt(6);

    // Per-table counts in a single round-trip.
    const countSql = SCOPED.map(
      (r) =>
        `SELECT count() FROM ${r.table} WHERE ${ownerWhere(r.owner)} GROUP ALL;`,
    ).join('\n');
    const countRes = await db.query(countSql, { uid: userId });
    const counts: Record<string, number> = {};
    SCOPED.forEach((r, i) => {
      counts[r.table] =
        (countRes[i] as Array<{ count?: number }> | undefined)?.[0]?.count ?? 0;
    });

    const signals = this.signalsFor({
      verified: Boolean(userRow.emailVerified),
      hasProfile: Boolean(profile),
      lastSeenAt,
      counts,
      feedErrors,
      remindersStuck,
      stuckInvites,
    });

    return {
      user: { ...userRow, lastSeenAt, sessions, hasAvatar },
      profile,
      counts,
      signals,
    };
  }

  /** Resolve user ids → {id, email, name} for the web's user-column links. */
  async resolve(
    ids: string[],
  ): Promise<Record<string, { email: string; name: string }>> {
    const clean = ids
      .filter((s) => typeof s === 'string' && s.length)
      .slice(0, 500);
    if (!clean.length) return {};
    const rows = await this.db
      .getDb()
      .query<[Array<{ id: string; email?: string; name?: string }>]>(
        `SELECT meta::id(id) AS id, email, name FROM user WHERE meta::id(id) IN $ids;`,
        { ids: clean },
      );
    const out: Record<string, { email: string; name: string }> = {};
    for (const r of rows[0] ?? []) {
      out[r.id] = { email: r.email ?? '', name: r.name ?? '' };
    }
    return out;
  }

  async verifyEmail(
    userId: string,
    admin: AdminContext,
  ): Promise<{ ok: true }> {
    await this.db
      .getDb()
      .query(
        `UPDATE type::record('user', $uid) MERGE { emailVerified: true };`,
        {
          uid: userId,
        },
      );
    await this.audit.record({
      admin,
      action: 'update',
      entity: 'user',
      recordId: `user:${userId}`,
      before: null,
      after: { emailVerified: true },
    });
    return { ok: true };
  }

  async revokeSessions(
    userId: string,
    admin: AdminContext,
  ): Promise<{ ok: true; revoked: number }> {
    const res = await this.db.getDb().query(
      `SELECT count() FROM session WHERE userId = $uid GROUP ALL;
         DELETE session WHERE userId = $uid;`,
      { uid: userId },
    );
    const revoked =
      (res[0] as Array<{ count?: number }> | undefined)?.[0]?.count ?? 0;
    await this.audit.record({
      admin,
      action: 'delete',
      entity: 'session',
      recordId: `user:${userId}`,
      before: { revoked },
      after: null,
    });
    return { ok: true, revoked };
  }

  /** Suspend or reinstate an account. Suspending also revokes sessions; the
   *  main API's AuthGuard + Better Auth session hook keep them locked out. */
  async setBanned(
    userId: string,
    banned: boolean,
    reason: string | undefined,
    admin: AdminContext,
  ): Promise<{ ok: true }> {
    const data = banned
      ? {
          banned: true,
          bannedReason: reason ?? null,
          bannedAt: new Date().toISOString(),
        }
      : { banned: false, bannedReason: null, bannedAt: null };
    const sql = banned
      ? `UPDATE type::record('user', $uid) MERGE $data;
         DELETE session WHERE userId = $uid;`
      : `UPDATE type::record('user', $uid) MERGE $data;`;
    await this.db.getDb().query(sql, { uid: userId, data });
    await this.audit.record({
      admin,
      action: 'update',
      entity: 'user',
      recordId: `user:${userId}`,
      before: null,
      after: { banned, bannedReason: reason ?? null },
    });
    return { ok: true };
  }

  /** Full erase: every user-scoped table plus the auth user/session/account. */
  async purge(userId: string, admin: AdminContext): Promise<{ ok: true }> {
    const deletes = SCOPED.map(
      (r) => `DELETE ${r.table} WHERE ${ownerWhere(r.owner)};`,
    );
    // Better Auth rows live alongside the app tables in the same database.
    deletes.push(
      `DELETE session WHERE userId = $uid;`,
      `DELETE account WHERE userId = $uid;`,
      `DELETE type::record('user', $uid);`,
    );
    await this.db.getDb().query(deletes.join('\n'), { uid: userId });
    await this.audit.record({
      admin,
      action: 'delete',
      entity: 'user',
      recordId: `user:${userId}`,
      before: { purged: true },
      after: null,
    });
    return { ok: true };
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  private async lastSeenFor(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await this.db
      .getDb()
      .query<[Array<{ userId: string; lastSeenUnix?: number }>]>(
        `SELECT userId, math::max(time::unix(updatedAt ?? createdAt)) AS lastSeenUnix
           FROM session WHERE userId IN $ids GROUP BY userId;`,
        { ids },
      );
    const out = new Map<string, string>();
    for (const r of rows[0] ?? []) {
      if (r.lastSeenUnix)
        out.set(
          String(r.userId),
          new Date(r.lastSeenUnix * 1000).toISOString(),
        );
    }
    return out;
  }

  private async profiledSet(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.db
      .getDb()
      .query<[Array<{ id: string }>]>(
        `SELECT meta::id(id) AS id FROM profile WHERE meta::id(id) IN $ids;`,
        { ids },
      );
    return new Set((rows[0] ?? []).map((r) => String(r.id)));
  }

  private signalsFor(ctx: {
    verified: boolean;
    hasProfile: boolean;
    lastSeenAt: string | null;
    counts: Record<string, number>;
    feedErrors: number;
    remindersStuck: number;
    stuckInvites: number;
  }): UserSignal[] {
    const s: UserSignal[] = [];
    if (!ctx.verified)
      s.push({
        key: 'emailUnverified',
        label: 'Email not verified',
        severity: 'warning',
      });
    if (!ctx.hasProfile)
      s.push({
        key: 'onboardingIncomplete',
        label: 'Onboarding incomplete',
        severity: 'warning',
      });
    if ((ctx.counts.schedule ?? 0) === 0)
      s.push({ key: 'noSchedule', label: 'No schedule yet', severity: 'info' });
    const inactive =
      !ctx.lastSeenAt ||
      Date.now() - Date.parse(ctx.lastSeenAt) > INACTIVE_DAYS * DAY_MS;
    if (inactive)
      s.push({
        key: 'inactive',
        label: `Inactive ${INACTIVE_DAYS}d+`,
        severity: 'info',
      });
    if ((ctx.counts.friendship ?? 0) + (ctx.counts.circle_member ?? 0) === 0)
      s.push({
        key: 'zeroSocial',
        label: 'No friends or circles',
        severity: 'info',
      });
    if (ctx.feedErrors > 0)
      s.push({
        key: 'feedErrors',
        label: `${ctx.feedErrors} feed(s) erroring`,
        severity: 'warning',
      });
    if (ctx.remindersStuck > 0)
      s.push({
        key: 'remindersStuck',
        label: `${ctx.remindersStuck} reminder(s) overdue`,
        severity: 'warning',
      });
    if (ctx.stuckInvites > 0)
      s.push({
        key: 'stuckInvites',
        label: `${ctx.stuckInvites} invite(s) pending`,
        severity: 'info',
      });
    return s;
  }
}
