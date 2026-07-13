import { Injectable, Logger } from '@nestjs/common';
import { isSourceActive, type SubscriptionRecord } from '@pendi/types';
import { DbService } from '../db/db.service';

const DAY_MS = 86_400_000;
const CACHE_MS = 60_000;

interface Series {
  day: string;
  n: number;
}
interface Slice {
  label: string;
  value: number;
}

/** Build the last `n` UTC day labels (oldest first) for filling chart gaps. */
function lastNDays(n: number): string[] {
  const out: string[] = [];
  const today = Date.now();
  for (let i = n - 1; i >= 0; i--) {
    out.push(new Date(today - i * DAY_MS).toISOString().slice(0, 10));
  }
  return out;
}

@Injectable()
export class OverviewService {
  private readonly logger = new Logger(OverviewService.name);
  private cache: { at: number; data: unknown } | null = null;

  constructor(private readonly db: DbService) {}

  async overview(): Promise<unknown> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) {
      return this.cache.data;
    }
    const data = await this.compute();
    this.cache = { at: Date.now(), data };
    return data;
  }

  /** Resolve a query defensively — a single bad statement never sinks the page. */
  private async safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      this.logger.warn(`overview query failed: ${(err as Error).message}`);
      return fallback;
    }
  }

  private async count(
    sql: string,
    vars: Record<string, unknown> = {},
  ): Promise<number> {
    const res = await this.db.getDb().query(sql, vars);
    return (res[0] as Array<{ count?: number }> | undefined)?.[0]?.count ?? 0;
  }

  private async scalar(
    sql: string,
    vars: Record<string, unknown> = {},
  ): Promise<number> {
    const res = await this.db.getDb().query(sql, vars);
    const v = res[0];
    return typeof v === 'number' ? v : 0;
  }

  private async series(
    sql: string,
    vars: Record<string, unknown>,
    days = 30,
  ): Promise<Series[]> {
    const res = await this.db.getDb().query(sql, vars);
    const rows = (res[0] as Array<{ day?: string; count?: number }>) ?? [];
    const byDay = new Map(rows.map((r) => [String(r.day), r.count ?? 0]));
    return lastNDays(days).map((day) => ({ day, n: byDay.get(day) ?? 0 }));
  }

  private async slices(
    sql: string,
    field: string,
    vars: Record<string, unknown> = {},
  ): Promise<Slice[]> {
    const res = await this.db.getDb().query(sql, vars);
    const rows = (res[0] as Array<Record<string, unknown>>) ?? [];
    return rows.map((r) => {
      const raw = r[field];
      return {
        label:
          typeof raw === 'string' || typeof raw === 'number'
            ? String(raw)
            : '—',
        value: Number(r.count ?? 0),
      };
    });
  }

  private async compute() {
    const now = new Date();
    const nowIso = now.toISOString();
    const d1 = new Date(now.getTime() - DAY_MS);
    const d7 = new Date(now.getTime() - 7 * DAY_MS);
    const d30 = new Date(now.getTime() - 30 * DAY_MS);
    const iso14 = new Date(now.getTime() - 14 * DAY_MS).toISOString();
    const iso30 = d30.toISOString();

    const [
      totalUsers,
      verifiedUsers,
      newUsers7d,
      newUsers30d,
      onboarded,
      dau,
      wau,
      mau,
      totalCircles,
      totalFeeds,
      totalPursuits,
      totalTodos,
      totalChat,
      plannedUsers,
      socialUsers,
    ] = await Promise.all([
      this.safe(() => this.count(`SELECT count() FROM user GROUP ALL;`), 0),
      this.safe(
        () =>
          this.count(
            `SELECT count() FROM user WHERE emailVerified = true GROUP ALL;`,
          ),
        0,
      ),
      this.safe(
        () =>
          this.count(
            `SELECT count() FROM user WHERE createdAt >= $d GROUP ALL;`,
            { d: d7 },
          ),
        0,
      ),
      this.safe(
        () =>
          this.count(
            `SELECT count() FROM user WHERE createdAt >= $d GROUP ALL;`,
            { d: d30 },
          ),
        0,
      ),
      this.safe(() => this.count(`SELECT count() FROM profile GROUP ALL;`), 0),
      this.safe(
        () =>
          this.scalar(
            `RETURN array::len(array::distinct((SELECT VALUE userId FROM session WHERE updatedAt >= $d)));`,
            { d: d1 },
          ),
        0,
      ),
      this.safe(
        () =>
          this.scalar(
            `RETURN array::len(array::distinct((SELECT VALUE userId FROM session WHERE updatedAt >= $d)));`,
            { d: d7 },
          ),
        0,
      ),
      this.safe(
        () =>
          this.scalar(
            `RETURN array::len(array::distinct((SELECT VALUE userId FROM session WHERE updatedAt >= $d)));`,
            { d: d30 },
          ),
        0,
      ),
      this.safe(() => this.count(`SELECT count() FROM circle GROUP ALL;`), 0),
      this.safe(() => this.count(`SELECT count() FROM feed GROUP ALL;`), 0),
      this.safe(() => this.count(`SELECT count() FROM pursuit GROUP ALL;`), 0),
      this.safe(() => this.count(`SELECT count() FROM todo GROUP ALL;`), 0),
      this.safe(
        () => this.count(`SELECT count() FROM chat_message GROUP ALL;`),
        0,
      ),
      this.safe(
        () =>
          this.scalar(
            `RETURN array::len(array::distinct((SELECT VALUE user FROM schedule)));`,
          ),
        0,
      ),
      this.safe(
        () =>
          this.scalar(
            `RETURN array::len(array::distinct(array::concat(
               (SELECT VALUE requester FROM friendship),
               (SELECT VALUE addressee FROM friendship),
               (SELECT VALUE user FROM circle_member))));`,
          ),
        0,
      ),
    ]);

    const [signups, activeSessions, chatMessages, focusSessions] =
      await Promise.all([
        this.safe(
          () =>
            this.series(
              `SELECT count(), time::format(time::floor(createdAt, 1d), '%Y-%m-%d') AS day
               FROM user WHERE createdAt >= $d GROUP BY day ORDER BY day;`,
              { d: d30 },
            ),
          [],
        ),
        this.safe(
          () =>
            this.series(
              `SELECT count(), time::format(time::floor(updatedAt, 1d), '%Y-%m-%d') AS day
               FROM session WHERE updatedAt >= $d GROUP BY day ORDER BY day;`,
              { d: d30 },
            ),
          [],
        ),
        this.safe(
          () =>
            this.series(
              `SELECT count(), time::format(time::floor(type::datetime(createdAt), 1d), '%Y-%m-%d') AS day
               FROM chat_message WHERE createdAt >= $iso GROUP BY day ORDER BY day;`,
              { iso: iso30 },
            ),
          [],
        ),
        this.safe(
          () =>
            this.series(
              `SELECT count(), time::format(time::floor(type::datetime(startedAt), 1d), '%Y-%m-%d') AS day
               FROM focus_session WHERE startedAt >= $iso GROUP BY day ORDER BY day;`,
              { iso: iso30 },
            ),
          [],
        ),
      ]);

    const [
      pursuitByStatus,
      todoByStatus,
      mediaByKind,
      inviteByStatus,
      circleMembership,
    ] = await Promise.all([
      this.safe(
        () =>
          this.slices(
            `SELECT status, count() FROM pursuit GROUP BY status;`,
            'status',
          ),
        [],
      ),
      this.safe(
        () =>
          this.slices(
            `SELECT status, count() FROM todo GROUP BY status;`,
            'status',
          ),
        [],
      ),
      this.safe(
        () =>
          this.slices(
            `SELECT kind, count() FROM tracked_media GROUP BY kind;`,
            'kind',
          ),
        [],
      ),
      this.safe(
        () =>
          this.slices(
            `SELECT status, count() FROM invite GROUP BY status;`,
            'status',
          ),
        [],
      ),
      this.safe(() => this.circleHistogram(), []),
    ]);

    const iso24h = new Date(now.getTime() - DAY_MS).toISOString();
    const [billing, tombstonesStuck] = await Promise.all([
      this.safe(() => this.billingStats(), {
        activeWeb: 0,
        activeStore: 0,
        activeComp: 0,
        inGrace: 0,
        duplicates: 0,
      }),
      // Mirrors the /billing/alerts stuck-tombstone rule: not terminal and no
      // longer making progress (abandoned / attempts piling up / >24h old).
      this.safe(
        () =>
          this.count(
            `SELECT count() FROM billing_cancel_tombstone
               WHERE status IN ['pending','failed','abandoned']
                 AND (status = 'abandoned' OR attempts >= 3 OR createdAt < $cutoff)
               GROUP ALL;`,
            { cutoff: iso24h },
          ),
        0,
      ),
    ]);

    const [feedsErroring, erroringFeeds, stuckInvites, remindersOverdue] =
      await Promise.all([
        this.safe(
          () =>
            this.count(
              `SELECT count() FROM feed WHERE lastError != NONE GROUP ALL;`,
            ),
          0,
        ),
        this.safe(
          () => this.erroringFeeds(),
          [] as Array<{
            id: string;
            title: string;
            url: string;
            lastError: string;
          }>,
        ),
        this.safe(
          () =>
            this.count(
              `SELECT count() FROM invite WHERE status = 'pending' AND createdAt < $iso GROUP ALL;`,
              { iso: iso14 },
            ),
          0,
        ),
        this.safe(
          () =>
            this.count(
              `SELECT count() FROM reminder WHERE status = 'pending' AND dueAt < $now GROUP ALL;`,
              { now: nowIso },
            ),
          0,
        ),
      ]);

    return {
      generatedAt: nowIso,
      kpis: {
        totalUsers,
        verifiedUsers,
        verifiedPct: totalUsers
          ? Math.round((verifiedUsers / totalUsers) * 100)
          : 0,
        newUsers7d,
        newUsers30d,
        dau,
        wau,
        mau,
        totalCircles,
        totalFeeds,
        totalPursuits,
        totalTodos,
        totalChat,
      },
      funnel: [
        { label: 'Signed up', value: totalUsers },
        { label: 'Onboarded', value: onboarded },
        { label: 'Planned', value: plannedUsers },
        { label: 'Social', value: socialUsers },
        { label: 'Active 7d', value: wau },
      ],
      series: { signups, activeSessions, chatMessages, focusSessions },
      distributions: {
        pursuitByStatus,
        todoByStatus,
        mediaByKind,
        inviteByStatus,
        circleMembership,
      },
      billing,
      signals: {
        unverifiedUsers: Math.max(0, totalUsers - verifiedUsers),
        noProfileUsers: Math.max(0, totalUsers - onboarded),
        inactiveUsers: Math.max(0, totalUsers - mau),
        feedsErroring,
        stuckInvites,
        remindersOverdue,
        erroringFeeds,
        duplicateBilling: billing.duplicates,
        tombstonesStuck,
      },
    };
  }

  /**
   * Point-in-time billing rollup: fold every subscription row through the
   * SHARED `isSourceActive` (the same semantics the entitlement gate applies),
   * so the KPIs can never disagree with what the paywall actually grants.
   * Duplicates = both billing methods live at once, or RC flagged multi-store.
   */
  private async billingStats(): Promise<{
    activeWeb: number;
    activeStore: number;
    activeComp: number;
    inGrace: number;
    duplicates: number;
  }> {
    const res = await this.db
      .getDb()
      .query(`SELECT sources FROM subscription;`);
    const rows = (res[0] ?? []) as Array<Pick<SubscriptionRecord, 'sources'>>;
    const now = Date.now();
    const out = {
      activeWeb: 0,
      activeStore: 0,
      activeComp: 0,
      inGrace: 0,
      duplicates: 0,
    };
    for (const r of rows) {
      const dodoActive = isSourceActive(r.sources?.dodo, now);
      const rcActive = isSourceActive(r.sources?.rc, now);
      if (dodoActive) out.activeWeb += 1;
      if (rcActive) out.activeStore += 1;
      if (isSourceActive(r.sources?.comp, now)) out.activeComp += 1;
      if (
        (dodoActive && r.sources?.dodo?.status === 'grace') ||
        (rcActive && r.sources?.rc?.status === 'grace')
      ) {
        out.inGrace += 1;
      }
      if ((dodoActive && rcActive) || (rcActive && r.sources?.rc?.multiStore)) {
        out.duplicates += 1;
      }
    }
    return out;
  }

  /** Histogram of circle memberships per user, bucketed for a bar chart. */
  private async circleHistogram(): Promise<Slice[]> {
    const res = await this.db
      .getDb()
      .query(`SELECT user, count() AS n FROM circle_member GROUP BY user;`);
    const rows = (res[0] as Array<{ n?: number }>) ?? [];
    const buckets: Record<string, number> = {
      '1': 0,
      '2': 0,
      '3': 0,
      '4': 0,
      '5+': 0,
    };
    for (const r of rows) {
      const n = r.n ?? 0;
      if (n <= 0) continue;
      buckets[n >= 5 ? '5+' : String(n)] += 1;
    }
    return Object.entries(buckets).map(([label, value]) => ({ label, value }));
  }

  private async erroringFeeds() {
    const res = await this.db.getDb().query<
      [
        Array<{
          id: string;
          title?: string;
          url?: string;
          lastError?: string;
        }>,
      ]
    >(
      `SELECT meta::id(id) AS id, title, url, lastError FROM feed
           WHERE lastError != NONE ORDER BY title LIMIT 25;`,
    );
    return (res[0] ?? []).map((f) => ({
      id: f.id,
      title: f.title ?? '',
      url: f.url ?? '',
      lastError: f.lastError ?? '',
    }));
  }
}
