import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  DeviceTokenRepository,
  PlanBlockNoticeRepository,
  ProfileRepository,
  type PlanBlockNoticeInput,
  type PlanBlockNoticeRow,
} from '@pendi/data';
import {
  DEFAULT_NOTIFY_LEAD_MIN,
  fmtClock,
  type GeneratedDayPlan,
  type OnboardingProfile,
  type PlanBlock,
} from '@pendi/types';
import { CacheService } from '../cache/cache.service';
import {
  bandOf,
  instantOfLocal,
  localClock,
  resolveZone,
  type LocalClock,
  type Zone,
} from '../notifications/local-time';
import { NotificationsService } from '../notifications/notifications.service';
import {
  PlanChangeNotifier,
  type PlanChangeHandler,
} from './plan-change.notifier';
import { PlansService } from './plans.service';

/** Released in a `finally`, so the TTL is only the crash backstop: longer than
 *  the sweep interval, shorter than two of them. */
const TICK_TTL_SEC = 4 * 60;
const TICK_KEY = 'plans:block-notice:sweep:tick';

const DUE_PAGE = 5000;

/** Only the candidates whose local wake has just passed do any real work. */
const CANDIDATE_PAGE = 20_000;

/** 5m, 10m, 20m … capped. Short, because unlike a release roll-up this row
 *  expires on its own the moment its block starts. */
const RETRY_BACKOFF_BASE_MS = 5 * 60 * 1000;
const RETRY_BACKOFF_MAX_MS = 60 * 60 * 1000;

/**
 * "That block is about to start" nudges — the per-block opt-in, gated by BOTH
 * the `planBlocks` category and the block's own `notifyAtStart`
 * (docs/NOTIFICATIONS.md § "Defaults are a decision about people who never
 * opened the screen"). Two passes over the durable `plan_block_notice` queue:
 * materialize once per user per local day, then deliver what is due.
 *
 * State lives in SurrealDB, never the cache: CacheService returns null on any
 * Valkey error, drops failed writes, and degrades to a per-process Map when
 * VALKEY_URL is unset, so cache-held markers would mean duplicate pushes from
 * every replica. Valkey is the cross-replica TICK LOCK only.
 */
@Injectable()
export class PlanBlockNotificationsService
  implements OnModuleInit, PlanChangeHandler
{
  private readonly log = new Logger(PlanBlockNotificationsService.name);
  /** A sweep that overruns its interval must not be joined by the next tick in
   *  THIS process — both would read the queue before either writes. */
  private running = false;

  constructor(
    private readonly notices: PlanBlockNoticeRepository,
    private readonly plans: PlansService,
    private readonly profiles: ProfileRepository,
    private readonly deviceTokens: DeviceTokenRepository,
    private readonly notifications: NotificationsService,
    private readonly cache: CacheService,
    private readonly planChanges: PlanChangeNotifier,
  ) {}

  onModuleInit(): void {
    this.planChanges.register(this);
  }

  /**
   * The cadence is the promise: a row due at `start - lead` is sent by the next
   * sweep, so a default ten-minute lead lands between ten and five minutes ahead
   * — always early, never late, never more than the lead the user asked for. An
   * hourly beat cannot keep a ten-minute promise; a per-minute one costs twelve
   * times the work to move a boundary nobody can perceive.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweep(now: number = Date.now()): Promise<void> {
    if (this.running) return;
    // Fail OPEN on infra errors: a bare `setNx` cannot tell "another replica
    // holds the tick" from "Valkey is down", so a cache outage would stop every
    // replica sweeping and age every queued row past its block. Worst case here
    // is two replicas sweeping at once, which the durable queue tolerates.
    const tick = await this.cache.tryAcquireLock(TICK_KEY, TICK_TTL_SEC);
    if (tick === 'held') return;
    if (tick === 'unavailable') {
      this.log.warn(
        'Plan-block sweep: tick lock unavailable (cache degraded); sweeping anyway rather than going silent.',
      );
    }
    this.running = true;
    try {
      await this.materialize(now);
      await this.deliver(now);
    } finally {
      this.running = false;
      await this.cache.del(TICK_KEY).catch(() => undefined);
    }
  }

  /** Separate from the sweep so the five-minute beat stays a pure read/write of
   *  due work. */
  @Cron(CronExpression.EVERY_HOUR)
  async prune(now: number = Date.now()): Promise<void> {
    const dropped = await this.notices.prune(new Date(now)).catch(() => 0);
    if (dropped) {
      this.log.log(
        `Plan-block sweep: dropped ${dropped} nudge(s) whose block had already started.`,
      );
    }
  }

  /** Pass 1: once per user per local day. Idempotent by construction — rows are
   *  keyed by (user, local date, block uid), so re-running RECONCILES rather
   *  than duplicates. */
  private async materialize(now: number): Promise<void> {
    let candidates: string[];
    try {
      candidates = await this.deviceTokens.usersWithDevices(CANDIDATE_PAGE);
    } catch (err) {
      this.log.warn(
        `Plan-block candidate read failed: ${(err as Error).message}`,
      );
      return;
    }
    if (!candidates.length) return;

    const deviceZones = await this.deviceTokens
      .timezonesForUsers(candidates)
      .catch(() => new Map<string, string>());

    const prefsByUser = await this.notifications
      .getPrefsForUsers(candidates)
      .catch(() => new Map<string, { planBlocks: boolean }>());

    // Local days first, then ONE batched read of which are already done, so the
    // common case (nothing to do) costs no plan work.
    const due: Array<{
      userId: string;
      profile: OnboardingProfile;
      zone: Zone;
      clock: LocalClock;
    }> = [];
    let zoneless = 0;
    for (const userId of candidates) {
      // The common exit: the category is opt-IN, so checking it before any plan
      // work keeps the pass cheap for everyone who never asked for this.
      if (!prefsByUser.get(userId)?.planBlocks) continue;
      const profile = await this.profiles.get(userId).catch(() => null);
      if (!profile) continue;
      const zone = resolveZone(profile, deviceZones.get(userId));
      const clock = localClock(zone, now);
      // Hold rather than guess — the app re-registers its timezone on every
      // launch, so this resolves itself, and a guess schedules their nudges
      // against the wrong clock.
      if (!clock.known) {
        zoneless += 1;
        continue;
      }
      // Anchored to wake rather than local midnight so a day edited overnight is
      // read AFTER the edits.
      if (clock.minutes < bandOf(profile).wake) continue;
      due.push({ userId, profile, zone, clock });
    }
    // An opted-in user we cannot place in time gets NOTHING, forever. Once per
    // sweep rather than per user, so it is visible without being a flood.
    if (zoneless) {
      this.log.warn(
        `Plan-block sweep: ${zoneless} opted-in user(s) held with no resolvable timezone.`,
      );
    }
    if (!due.length) return;

    const alreadyDone = await this.notices
      .materializedPairs(
        due.map((d) => ({ user: d.userId, date: d.clock.date })),
      )
      .catch(() => new Set<string>());

    let materialized = 0;
    for (const d of due) {
      if (alreadyDone.has(`${d.userId}|${d.clock.date}`)) continue;
      try {
        await this.materializeUserDay(d.userId, d.clock.date, now, {
          profile: d.profile,
          zone: d.zone,
        });
        materialized += 1;
      } catch (err) {
        // Never fatal: one bad profile must not stop everybody else's day.
        this.log.warn(
          `Plan-block materialization for ${d.userId} failed: ${(err as Error).message}`,
        );
      }
    }
    if (materialized) {
      this.log.log(`Plan-block sweep: materialized ${materialized} day(s).`);
    }
  }

  /** Public so the plan edit path can re-run it the moment a day changes. */
  async materializeUserDay(
    userId: string,
    date: string,
    now: number = Date.now(),
    ctx: { profile?: OnboardingProfile; zone?: Zone } = {},
  ): Promise<void> {
    const profile =
      ctx.profile ?? (await this.profiles.get(userId).catch(() => null));
    if (!profile) return;
    let zone = ctx.zone;
    if (zone === undefined) {
      const zones = await this.deviceTokens
        .timezonesForUsers([userId])
        .catch(() => new Map<string, string>());
      zone = resolveZone(profile, zones.get(userId));
    }
    // Without a zone a wall-clock block cannot become an instant at all.
    if (!zone) return;

    // `refine: false` is the deterministic engine only — no AI key needed, and
    // identical output for the same inputs, which is what makes
    // re-materialization a safe reconcile rather than a re-roll.
    const plan = await this.plans.generateForDate(userId, date, {
      profile,
      refine: false,
    });

    const desired = desiredNotices(plan, zone, userId, date, now);
    await this.notices.reconcileDay(userId, date, desired, new Date(now));
  }

  /**
   * Re-reconcile one changed day, so a pending nudge never points at a block
   * that has moved. Deliberately a no-op for a day not yet materialized: the
   * daily pass builds it from the edited plan anyway, and materializing early
   * would burn the once-per-day marker before the morning read.
   */
  async dayChanged(userId: string, date: string): Promise<void> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const done = await this.notices
      .materializedPairs([{ user: userId, date }])
      .catch(() => new Set<string>());
    if (!done.has(`${userId}|${date}`)) return;
    await this.materializeUserDay(userId, date);
  }

  /** Every day built off the old schedule is suspect at once — a recurring
   *  block's `notifyAtStart` lives on the master, and a recreate wipes upcoming
   *  per-day edits outright. Days not yet built are left to the daily pass. */
  async scheduleChanged(userId: string): Promise<void> {
    const profile = await this.profiles.get(userId).catch(() => null);
    const zones = await this.deviceTokens
      .timezonesForUsers([userId])
      .catch(() => new Map<string, string>());
    const zone = resolveZone(profile, zones.get(userId));
    const clock = localClock(zone, Date.now());
    if (!clock.known) return;
    const dates = await this.notices
      .materializedDatesFrom(userId, clock.date)
      .catch(() => [] as string[]);
    for (const date of dates) {
      // One bad day must not stop the rest from being reconciled.
      await this.materializeUserDay(userId, date).catch((err) =>
        this.log.warn(
          `Plan-block reconcile for ${userId} ${date} failed: ${(err as Error).message}`,
        ),
      );
    }
  }

  /** Pass 2: send what is due, and drop what has gone stale. */
  private async deliver(now: number): Promise<void> {
    let due: PlanBlockNoticeRow[];
    try {
      due = await this.notices.listDue(new Date(now), DUE_PAGE);
    } catch (err) {
      this.log.warn(`Plan-block queue read failed: ${(err as Error).message}`);
      return;
    }
    if (!due.length) return;
    if (due.length >= DUE_PAGE) {
      this.log.warn(
        `Plan-block queue page saturated (${DUE_PAGE}); some nudges deferred to a later sweep.`,
      );
    }

    const stale: PlanBlockNoticeRow[] = [];
    const drop: PlanBlockNoticeRow[] = [];
    const park: PlanBlockNoticeRow[] = [];
    const sentRows: PlanBlockNoticeRow[] = [];

    for (const row of due) {
      // "About to start" after the fact is a plain untruth, and a late nudge is
      // worse than none.
      if (Date.parse(row.startAt) <= now) {
        stale.push(row);
        continue;
      }
      // The category is re-read here (not just at materialization) so switching
      // it off goes quiet immediately — but drop ONLY on an affirmative "off".
      // `catch(() => null)` cannot tell that from "the database blipped", and
      // this delete is IRREVERSIBLE: a hiccup at 13:50 would destroy the 14:00
      // nudge with no retry and no trace. An unknown answer parks the row
      // instead, which costs one sweep.
      const prefs = await this.notifications
        .getPrefs(row.user)
        .catch(() => null);
      if (prefs && prefs.planBlocks === false) {
        drop.push(row);
        continue;
      }
      if (!prefs) {
        park.push(row);
        continue;
      }

      const outcome = await this.notifications
        .notifyUser(
          row.user,
          {
            title: `${row.title} at ${formatBlockTime(row)}`,
            body: 'Whenever you are ready.',
            data: {
              kind: 'planBlock',
              // The block itself, so a tap lands ON it rather than on the tab.
              entityId: row.uid,
              date: row.date,
              // Per block per day: a later nudge must never REPLACE an earlier
              // unread one in the shade.
              collapseKey: `plan-block:${row.date}:${row.uid}`,
            },
          },
          'planBlocks',
        )
        .catch(() => null);

      // `notifyUser` resolves even when nobody was reachable, so the OUTCOME is
      // the only honest signal that they were told.
      if (!outcome || outcome.delivered === 0) {
        park.push(row);
        continue;
      }
      sentRows.push(row);
    }

    await Promise.all([
      sentRows.length
        ? this.notices
            .markSent(sentRows, new Date(now).toISOString())
            .catch((err) =>
              this.log.warn(
                `Plan-block markSent failed (will retry): ${(err as Error).message}`,
              ),
            )
        : undefined,
      stale.length || drop.length
        ? this.notices.deleteMany([...stale, ...drop]).catch(() => undefined)
        : undefined,
      // Backoff is PER ROW. A batch-wide delay would apply one user's long-dead
      // token (attempts 4 → a 60-minute park) to another user's first failure on
      // a block ten minutes out, parking it past its own start.
      ...groupByBackoff(now, park).map(([next, rows]) =>
        this.notices.deferMany(rows, next, true).catch(() => undefined),
      ),
    ]);

    if (sentRows.length) {
      this.log.log(`Plan-block sweep: sent ${sentRows.length} nudge(s).`);
    }
    if (stale.length) {
      // A nudge expiring unsent means the sweep did not run when it should have,
      // which must not be silent.
      this.log.warn(
        `Plan-block sweep: ${stale.length} nudge(s) expired before delivery.`,
      );
    }
  }
}

/**
 * Which nudges a resolved day owes, as durable rows. A nudge whose lead has
 * already elapsed but whose block is still ahead is clamped to now, so flagging
 * something twenty minutes out still nudges rather than missing its window.
 *
 * There is deliberately NO waking-band filter: reaching this queue already takes
 * three deliberate acts (category, per-block flag, lead), so dropping a flagged
 * 05:00 departure would overrule the person silently. The editor raises it at
 * the point of consent instead — docs/NOTIFICATIONS.md § "Defaults are a
 * decision about people who never opened the screen". The one time check left is
 * `startAt <= now`, which is about truth, not protection.
 */
export function desiredNotices(
  plan: GeneratedDayPlan,
  zone: Zone,
  userId: string,
  date: string,
  now: number,
): PlanBlockNoticeInput[] {
  const out: PlanBlockNoticeInput[] = [];
  const seen = new Set<string>();
  for (const block of plan.blocks) {
    if (!block.notifyAtStart) continue;
    if (!block.uid) continue;
    // The record id is (user, date, uid); a duplicate uid on one day would
    // otherwise collapse two rows into one and lose a nudge silently.
    if (seen.has(block.uid)) continue;

    const startMin = minutesOfPlanTime(block.start);
    if (startMin == null) continue;
    const startAt = instantOfLocal(zone, date, startMin);
    if (startAt == null) continue;
    if (startAt <= now) continue; // already under way

    const lead = leadMinOf(block);
    const notifyAt = Math.max(startAt - lead * 60_000, now);

    seen.add(block.uid);
    out.push({
      user: userId,
      date,
      uid: block.uid,
      title: block.title,
      startAt: new Date(startAt).toISOString(),
      startLocal: fmtClock(Math.floor(startMin / 60), startMin % 60, false),
      notifyAt: new Date(notifyAt).toISOString(),
      leadMin: lead,
    });
  }
  return out;
}

/** Minutes, clamped to the range the type allows — a hand-written override could
 *  carry anything. */
export function leadMinOf(block: Pick<PlanBlock, 'notifyLeadMin'>): number {
  const raw = block.notifyLeadMin;
  if (raw == null || !Number.isFinite(raw)) return DEFAULT_NOTIFY_LEAD_MIN;
  return Math.max(0, Math.min(120, Math.round(raw)));
}

/**
 * Minutes-of-day for a plan block's `start`, read as WALL CLOCK deliberately:
 * the engine renders a local time with a `Z` suffix it does not mean
 * (`2026-07-20T14:00:00Z` is 14:00 wherever the user is), so `Date.parse` would
 * schedule a Los Angeles afternoon block for their breakfast.
 * {@link instantOfLocal} turns the literal HH:MM into a real instant.
 */
export function minutesOfPlanTime(iso: string): number | null {
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min)) return null;
  return h * 60 + min;
}

/**
 * The clock time a nudge names, read off the row's stored WALL CLOCK and never
 * off `startAt` — that is a real instant, so formatting it would tell a Tokyo
 * user their 14:00 block starts at 05:00.
 *
 * 12-hour because the user's 24-hour display preference lives client-side in
 * `pendi_prefs` and the server cannot see it.
 */
export function formatBlockTime(
  row: Pick<PlanBlockNoticeRow, 'startLocal'>,
): string {
  const [h, m] = row.startLocal.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return row.startLocal;
  return fmtClock(h, m, true);
}

/** From this row's OWN attempt count. */
export function backoffFor(now: number, row: PlanBlockNoticeRow): string {
  const attempts = Math.max(0, row.attempts ?? 0);
  const delay = Math.min(
    RETRY_BACKOFF_BASE_MS * 2 ** attempts,
    RETRY_BACKOFF_MAX_MS,
  );
  return new Date(now + delay).toISOString();
}

/** One `deferMany` per distinct delay, so a batched write still gives each row
 *  the backoff it earned. */
export function groupByBackoff(
  now: number,
  rows: PlanBlockNoticeRow[],
): Array<[string, PlanBlockNoticeRow[]]> {
  const byNext = new Map<string, PlanBlockNoticeRow[]>();
  for (const row of rows) {
    const next = backoffFor(now, row);
    const bucket = byNext.get(next);
    if (bucket) bucket.push(row);
    else byNext.set(next, [row]);
  }
  return [...byNext.entries()];
}
