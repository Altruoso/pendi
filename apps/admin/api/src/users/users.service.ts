import { Injectable, NotFoundException } from '@nestjs/common';
import { BillingDeletionService } from '@pendi/billing';
import { USER_PURGE_TABLES, userPurgeStatements } from '@pendi/data';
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

/** Epoch SECONDS → ISO, or null when the aggregate came back as anything a
 *  Date can't hold (NONE, a decimal wrapper, a corrupt session row). The
 *  admin page must degrade to "never seen", never 500 on one bad row. */
const unixToIso = (v: unknown): string | null => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  const d = new Date(n * 1000);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** Every user-scoped table — drives the 360 counts and the full-purge delete. */
const SCOPED = ADMIN_RESOURCES.filter(
  (r) => r.owner.kind !== 'none' && r.table !== 'user',
);

/** Sorts the list query actually honors — echoed to the web so it never
 *  offers a sort header the API would silently ignore. */
const SORTABLE = ['createdAt', 'updatedAt', 'email', 'name', 'emailVerified'];

/** A linked auth provider (read-only view over Better Auth's account rows). */
export interface ProviderLink {
  providerId: string;
  accountId: string;
}

export type UserListFilter =
  | 'unverified'
  | 'onboarding'
  | 'inactive'
  | 'banned';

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
    private readonly billingDeletion: BillingDeletionService,
  ) {}

  /** Paginated, lightly-enriched roster (last-seen, providers, issue flags).
   *  `q` matches email/name substring, an exact user id, or an exact OAuth
   *  provider account id (the Discord snowflake / GitHub id a requester may
   *  know); `filter` powers the Overview signal deep-links. */
  async list(query: {
    page?: string;
    pageSize?: string;
    q?: string;
    sort?: string;
    dir?: string;
    filter?: string;
    tier?: string;
    provider?: string;
  }): Promise<ListResult & { sortable: string[] }> {
    const db = this.db.getDb();
    const page = clampPage(query.page);
    const pageSize = clampPageSize(query.pageSize);

    const clauses: string[] = [];
    const vars: Record<string, unknown> = {};
    let preamble = '';

    if (query.q) {
      const qraw = query.q.trim();
      // Exact provider-account-id match → user ids (one indexed lookup).
      const acct = await db.query<[string[]]>(
        `SELECT VALUE userId FROM account WHERE accountId = $qraw;`,
        { qraw },
      );
      vars.q = qraw.toLowerCase();
      vars.qraw = qraw;
      vars.acctUids = (acct[0] ?? []).map(String);
      clauses.push(
        '(string::contains(string::lowercase(email), $q)' +
          ' OR string::contains(string::lowercase(name), $q)' +
          ' OR meta::id(id) = $qraw' +
          ' OR meta::id(id) IN $acctUids)',
      );
    }

    switch (query.filter as UserListFilter | undefined) {
      case 'unverified':
        clauses.push('(emailVerified = NONE OR emailVerified = false)');
        break;
      case 'banned':
        clauses.push('banned = true');
        break;
      case 'onboarding':
        preamble += `LET $profiled = (SELECT VALUE meta::id(id) FROM profile);`;
        clauses.push('meta::id(id) NOT IN $profiled');
        break;
      case 'inactive':
        preamble += `LET $active = array::distinct((SELECT VALUE userId FROM session WHERE (updatedAt ?? createdAt) >= type::datetime($cutoff)));`;
        vars.cutoff = new Date(
          Date.now() - INACTIVE_DAYS * DAY_MS,
        ).toISOString();
        clauses.push('meta::id(id) NOT IN $active');
        break;
      default:
        break;
    }

    if (query.tier && ['free', 'trial', 'paid', 'comp'].includes(query.tier)) {
      if (query.tier === 'free') {
        // Record-less users count as free too.
        preamble += `LET $nonFree = (SELECT VALUE meta::id(id) FROM subscription WHERE tier != 'free');`;
        clauses.push('meta::id(id) NOT IN $nonFree');
      } else {
        preamble += `LET $tierUids = (SELECT VALUE meta::id(id) FROM subscription WHERE tier = $tier);`;
        vars.tier = query.tier;
        clauses.push('meta::id(id) IN $tierUids');
      }
    }

    // Billing-provider slot filter (dodo/rc). The value is whitelisted, so it is
    // safe to interpolate as the field path (SurrealDB has no bind for a field).
    if (query.provider === 'dodo' || query.provider === 'rc') {
      preamble += `LET $provUids = (SELECT VALUE meta::id(id) FROM subscription WHERE ${query.provider}.subId != NONE);`;
      clauses.push('meta::id(id) IN $provUids');
    }

    const sortField = SORTABLE.includes(query.sort ?? '')
      ? query.sort!
      : 'createdAt';
    const dir = query.dir === 'asc' ? 'ASC' : 'DESC';

    const base = await runList<Record<string, unknown>>(db, {
      table: 'user',
      select: '*, meta::id(id) AS _key OMIT image',
      where: clauses.join(' AND '),
      orderBy: `${sortField} ${dir}`,
      preamble,
      vars,
      page,
      pageSize,
    });

    const ids = base.rows.map((r) => String(r._key));
    const [lastSeen, profiled, providers] = await Promise.all([
      this.lastSeenFor(ids),
      this.profiledSet(ids),
      this.providersFor(ids),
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
      return {
        ...u,
        id,
        lastSeenAt,
        hasProfile,
        flags,
        providers: providers.get(id) ?? [],
      };
    });
    return { ...base, sortable: SORTABLE };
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
       SELECT count() FROM invite WHERE status = 'pending' AND inviter = $uid GROUP ALL;
       SELECT providerId, accountId, createdAt FROM account WHERE userId = $uid;`,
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
    const lastSeenAt = unixToIso(sess.lastSeenUnix);
    const sessions = sess.sessions ?? 0;
    const cnt = (i: number) =>
      (fixed[i] as Array<{ count?: number }> | undefined)?.[0]?.count ?? 0;
    const feedErrors = cnt(4);
    const remindersStuck = cnt(5);
    const stuckInvites = cnt(6);
    const providers = ((fixed[7] as unknown[] | undefined) ?? []).map((r) => {
      const row = plainify(r) as Record<string, unknown>;
      return {
        providerId: String(row.providerId ?? ''),
        accountId: String(row.accountId ?? ''),
        linkedAt: (row.createdAt as string | undefined) ?? null,
      };
    });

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
      user: { ...userRow, lastSeenAt, sessions, hasAvatar, providers },
      profile,
      counts,
      signals,
    };
  }

  /** Resolve user ids → {id, email, name, image?} for the web's user-column
   *  links. `image` is included only when it's a plain http(s) URL (OAuth
   *  avatars) — data-URI avatars would bloat the payload. */
  async resolve(
    ids: string[],
  ): Promise<Record<string, { email: string; name: string; image?: string }>> {
    // Deduped + CHUNKED (500 per query), never sliced: callers legitimately
    // pass more than 500 ids (the alerts view feeds two sections in one call),
    // and a silent slice blanked email/name on every overflow row.
    const clean = [
      ...new Set(ids.filter((s) => typeof s === 'string' && s.length)),
    ];
    if (!clean.length) return {};
    const out: Record<string, { email: string; name: string; image?: string }> =
      {};
    for (let i = 0; i < clean.length; i += 500) {
      const rows = await this.db
        .getDb()
        .query<
          [Array<{ id: string; email?: string; name?: string; image?: string }>]
        >(
          `SELECT meta::id(id) AS id, email, name, image FROM user WHERE meta::id(id) IN $ids;`,
          { ids: clean.slice(i, i + 500) },
        );
      for (const r of rows[0] ?? []) {
        const image =
          typeof r.image === 'string' &&
          /^https?:\/\//.test(r.image) &&
          r.image.length <= 2048
            ? r.image
            : undefined;
        out[r.id] = {
          email: r.email ?? '',
          name: r.name ?? '',
          ...(image ? { image } : {}),
        };
      }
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

  /** Full erase: billing money-safety first, then every user-scoped table
   *  (same shared statement list as the product API's purge, so circle
   *  messages in circles the user doesn't own survive + get tombstoned),
   *  then the Better Auth rows. */
  async purge(userId: string, admin: AdminContext): Promise<{ ok: true }> {
    // MONEY SAFETY, before any rows disappear: capture provider ids into the
    // deletion-surviving tombstone/ledger and cancel Dodo / delete the RC
    // subscriber. Never throws — anything unfinished is drained by the
    // product API's retry cron off the tombstone.
    await this.billingDeletion.onBeforeDelete(userId);

    const db = this.db.getDb();
    await db.query(userPurgeStatements().join('\n'), { uid: userId });

    // Belt-and-braces: any registered user-scoped table the shared list
    // doesn't know about yet — minus deletion-surviving rows (trial ledger,
    // cancel tombstones, deleted-user markers) and the auth tables below.
    const AUTH_TABLES = new Set(['session', 'account']);
    const deletes = SCOPED.filter(
      (r) =>
        !r.excludeFromPurge &&
        !AUTH_TABLES.has(r.table) &&
        !USER_PURGE_TABLES.has(r.table),
    ).map((r) => `DELETE ${r.table} WHERE ${ownerWhere(r.owner)};`);
    // Better Auth rows live alongside the app tables in the same database.
    deletes.push(
      `DELETE session WHERE userId = $uid;`,
      `DELETE account WHERE userId = $uid;`,
      `DELETE type::record('user', $uid);`,
    );
    await db.query(deletes.join('\n'), { uid: userId });

    // Surviving circle messages render as "Deleted user" via the tombstone
    // (same semantics as the product purge). NOTE: S3 media (avatars/stories/
    // circle photos) is NOT deleted here — the admin API has no storage
    // client; the product API's sweeps reclaim orphans.
    const [survivors] = await db.query<[Array<{ c?: number }>]>(
      `SELECT count() AS c FROM message WHERE sender = $uid GROUP ALL;`,
      { uid: userId },
    );
    if ((survivors?.[0]?.c ?? 0) > 0) {
      await db.query(
        `UPSERT type::record('deleted_user', $uid) CONTENT { user: $uid, deletedAt: $at };`,
        { uid: userId, at: new Date().toISOString() },
      );
    }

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
      const iso = unixToIso(r.lastSeenUnix);
      if (iso) out.set(String(r.userId), iso);
    }
    return out;
  }

  /** Linked auth providers per user (read-only; never selects token columns). */
  private async providersFor(
    ids: string[],
  ): Promise<Map<string, ProviderLink[]>> {
    if (!ids.length) return new Map();
    const rows = await this.db
      .getDb()
      .query<
        [Array<{ userId: string; providerId?: string; accountId?: string }>]
      >(
        `SELECT userId, providerId, accountId FROM account WHERE userId IN $ids;`,
        { ids },
      );
    const out = new Map<string, ProviderLink[]>();
    for (const r of rows[0] ?? []) {
      const uid = String(r.userId);
      const list = out.get(uid) ?? [];
      list.push({
        providerId: String(r.providerId ?? ''),
        accountId: String(r.accountId ?? ''),
      });
      out.set(uid, list);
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
