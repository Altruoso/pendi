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

/**
 * Cross-replica per-sweep tick lock TTL. Released in a `finally`, so this is
 * only the crash backstop, not the normal path. Comfortably longer than the
 * sweep interval, comfortably shorter than two of them.
 */
const TICK_TTL_SEC = 4 * 60;
const TICK_KEY = 'plans:block-notice:sweep:tick';

/** How many due notices one sweep will look at. */
const DUE_PAGE = 5000;

/** How many device-carrying users the materialization pass considers per sweep.
 *  Only the ones whose local wake has just passed do any real work. */
const CANDIDATE_PAGE = 20_000;

/** Backoff for rows that could not be delivered at all (no device, transport
 *  down): 5m, 10m, 20m … capped. Short, because unlike a release roll-up this
 *  row expires on its own the moment its block starts. */
const RETRY_BACKOFF_BASE_MS = 5 * 60 * 1000;
const RETRY_BACKOFF_MAX_MS = 60 * 60 * 1000;

/**
 * "That block is about to start" nudges — the per-block opt-in.
 *
 * TWO opt-ins gate every push here, and both are deliberate. The `planBlocks`
 * CATEGORY is off by default, and on top of that each block carries its own
 * `notifyAtStart` flag. A blanket "tell me about every block on my plan" is a
 * taskmaster standing over the day, which is the one thing this product will
 * not be; marking the two or three things you actually want a hand remembering
 * is a companion. Category off means nothing fires regardless of any flag.
 *
 * The sweep is two passes over a DURABLE QUEUE (`plan_block_notice`), never a
 * per-minute plan regeneration:
 *
 *  1. MATERIALIZE — once per user per LOCAL day, at the first sweep after their
 *     local wake, the day is regenerated deterministically (`refine: false`, so
 *     it is free and needs no AI key), the blocks flagged `notifyAtStart` are
 *     found, and one row per block is enqueued at `start - lead`. Keyed by
 *     (user, local date, block uid), which is what makes RECONCILIATION fall
 *     out for free: re-running the pass for a day that has changed moves the
 *     pending row of a block that moved and deletes the row of a block that is
 *     gone, because both address the very same record id.
 *  2. DELIVER — rows whose moment has arrived are sent. A row flips to `sent`
 *     ONLY on a real delivery (`delivered > 0`); an unreachable device leaves it
 *     pending for a later sweep, and a row whose block has already STARTED is
 *     deleted rather than sent, because "about to start" after the fact is
 *     simply false.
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
  /** In-process re-entrancy guard: a sweep that overruns its interval must not
   *  be joined by the next tick in THIS process, which would let both read the
   *  queue before either writes. */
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
   * Every five minutes.
   *
   * The cadence is set by what this feature promises: a nudge a few minutes
   * BEFORE a block, never after it. A row becomes due at `start - lead` and is
   * sent by the next sweep, so with the default ten-minute lead the push lands
   * between ten and five minutes ahead of the block — always early, never late,
   * and never more than the lead the user asked for. The release sweep's hourly
   * beat would be useless here (an hour of slack on a ten-minute promise), and a
   * per-minute beat would cost twelve times the work to move a boundary nobody
   * can perceive. Five minutes is where those meet.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweep(now: number = Date.now()): Promise<void> {
    if (this.running) return;
    // Fail OPEN on infra errors. `setNx` cannot tell "another replica holds the
    // tick" apart from "Valkey is down" — both are false — so using it would
    // mean that while Valkey is degraded NO replica sweeps at all, and every
    // queued row silently ages past its block and is pruned. A cache outage
    // must not be able to switch the feature off. The in-process `running`
    // guard still holds, so the worst case is two replicas sweeping at once,
    // which the durable queue already tolerates: delivery marks `sent` only on
    // a real delivery, and a double-send is a far smaller harm than silence.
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
      // Release rather than lean on the TTL, so a long sweep cannot have the
      // next tick start beside it on another replica.
      await this.cache.del(TICK_KEY).catch(() => undefined);
    }
  }

  /** Hourly housekeeping: settled rows and expired markers. Separate from the
   *  sweep so the five-minute beat stays a pure read/write of due work. */
  @Cron(CronExpression.EVERY_HOUR)
  async prune(now: number = Date.now()): Promise<void> {
    const dropped = await this.notices.prune(new Date(now)).catch(() => 0);
    if (dropped) {
      this.log.log(
        `Plan-block sweep: dropped ${dropped} nudge(s) whose block had already started.`,
      );
    }
  }

  /**
   * Pass 1: once per user per local day, turn the day's flagged blocks into
   * queued nudges. Idempotent by construction — running it again for the same
   * day RECONCILES rather than duplicates.
   */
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

    // One batched prefs read for the whole candidate set. Awaiting this per
    // user inside the loop was a round trip each for up to CANDIDATE_PAGE
    // users, every five minutes, to answer a question that is `false` for
    // almost all of them.
    const prefsByUser = await this.notifications
      .getPrefsForUsers(candidates)
      .catch(() => new Map<string, { planBlocks: boolean }>());

    // Who is due for materialization right now? Resolve each user's local day
    // first, then ask the queue in ONE batched read which of those days are
    // already done, so the common case (nothing to do) costs no plan work.
    const due: Array<{
      userId: string;
      profile: OnboardingProfile;
      zone: Zone;
      clock: LocalClock;
    }> = [];
    let zoneless = 0;
    for (const userId of candidates) {
      // The category is opt-IN and defaults false, so this is the common exit.
      // Checking it BEFORE any plan work keeps the pass cheap for everyone who
      // never asked for this.
      if (!prefsByUser.get(userId)?.planBlocks) continue;
      const profile = await this.profiles.get(userId).catch(() => null);
      if (!profile) continue;
      const zone = resolveZone(profile, deviceZones.get(userId));
      const clock = localClock(zone, now);
      // No usable zone means we cannot place their day at all. Hold: the app
      // re-registers its timezone on every launch, so this resolves itself,
      // and guessing would schedule their nudges against the wrong clock.
      if (!clock.known) {
        zoneless += 1;
        continue;
      }
      // Wait for their morning. Materializing at local midnight would work, but
      // anchoring to wake means a day edited overnight is read AFTER the edits.
      if (clock.minutes < bandOf(profile).wake) continue;
      due.push({ userId, profile, zone, clock });
    }
    // An opted-in user we can never place in time gets NOTHING, forever, and
    // the first cut said so nowhere. Surfaced once per sweep rather than per
    // user, so it is visible without being a flood.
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

  /**
   * Build (or rebuild) one user's queue for one local date. Public so the plan
   * edit path can re-run it the moment the day changes, rather than leaving a
   * stale nudge pointing at a block that has moved.
   */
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
    // Without a zone a wall-clock block cannot be turned into an instant at
    // all. Hold rather than guess.
    if (!zone) return;

    // `refine: false` is the deterministic engine only — no AI credits, no key
    // required, and identical output for the same inputs, which is what makes
    // re-materialization a safe reconcile rather than a re-roll.
    const plan = await this.plans.generateForDate(userId, date, {
      profile,
      refine: false,
    });

    const desired = desiredNotices(plan, zone, userId, date, now);
    await this.notices.reconcileDay(userId, date, desired, new Date(now));
  }

  /**
   * One day changed under us. Re-reconcile it so a pending nudge never points
   * at a block that has moved, been renamed, or been deleted.
   *
   * Deliberately a no-op for a day not yet materialized: those rows do not
   * exist, the daily pass will build them from the edited plan anyway, and
   * materializing early would burn the once-per-day marker before the morning
   * read.
   */
  async dayChanged(userId: string, date: string): Promise<void> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const done = await this.notices
      .materializedPairs([{ user: userId, date }])
      .catch(() => new Set<string>());
    if (!done.has(`${userId}|${date}`)) return;
    await this.materializeUserDay(userId, date);
  }

  /**
   * The standing schedule changed, so every day built off the old one is
   * suspect at once — a recurring block's `notifyAtStart` lives on the master,
   * and a schedule recreate wipes upcoming per-day edits outright. Re-reconcile
   * every already-materialized day from today onward; days not yet built are
   * left to the daily pass, which will read the new schedule anyway.
   */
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
      // The block has already begun. An "about to start" push now would be a
      // plain untruth, and a late one is worse than none — bin it.
      if (Date.parse(row.startAt) <= now) {
        stale.push(row);
        continue;
      }
      // Either opt-in can be withdrawn between materialization and delivery;
      // the block-level one is reconciled by the next materialization, but the
      // category is checked here so switching it off goes quiet immediately.
      //
      // Drop ONLY on an affirmative "off". `catch(() => null)` collapses "the
      // category is off" and "the database blipped for two seconds" into the
      // same IRREVERSIBLE delete — a hiccup at 13:50 would destroy the 14:00
      // nudge with no retry and no trace, while every other failure in this
      // file is a retry. An unknown answer parks the row instead; it costs one
      // sweep, and the row self-expires at `startAt` anyway.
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

      // notifyUser resolves even when nobody was reachable, so the OUTCOME is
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
      // Stale rows and affirmative opt-outs are both simply gone; neither is
      // owed to anyone.
      stale.length || drop.length
        ? this.notices.deleteMany([...stale, ...drop]).catch(() => undefined)
        : undefined,
      // Backoff is computed PER ROW. Taking the batch-wide max let one user's
      // long-dead token (attempts 4 → a 60-minute park) be applied to another
      // user's very first failure, whose block starts in ten minutes: the row
      // would sit parked past its own start and be deleted, logged as
      // "expired before delivery" — a line that means the sweep did not run,
      // so the misattribution actively sent you looking in the wrong place.
      ...groupByBackoff(now, park).map(([next, rows]) =>
        this.notices.deferMany(rows, next, true).catch(() => undefined),
      ),
    ]);

    if (sentRows.length) {
      this.log.log(`Plan-block sweep: sent ${sentRows.length} nudge(s).`);
    }
    if (stale.length) {
      // Visible on purpose: a nudge expiring unsent means the sweep did not run
      // when it should have, and that must not be silent.
      this.log.warn(
        `Plan-block sweep: ${stale.length} nudge(s) expired before delivery.`,
      );
    }
  }
}

// ── Materialization (unit-tested directly) ───────────────────────────────────

/**
 * Which nudges a resolved day owes, as durable rows.
 *
 * Every filter here is a promise the feature makes:
 *  - only blocks the user FLAGGED (`notifyAtStart`) are ever considered;
 *  - a block that has already started is skipped — there is nothing to be early
 *    for;
 *  - a nudge whose lead has already elapsed but whose block is still ahead is
 *    clamped to now, so flagging something twenty minutes out still nudges
 *    rather than silently missing its window.
 *
 * There is deliberately NO waking-band filter, and that is a reversal worth
 * recording. An earlier cut dropped any nudge landing outside the profile's
 * wake/sleep band. But reaching this queue at all already takes three
 * deliberate acts: turning the category on, flipping the switch on this
 * specific block, and choosing a lead. Silencing a flagged 05:00 departure
 * would be Pendi overruling a decision the person made three separate times,
 * and it did so SILENTLY — nothing in the editor, the details sheet, or any
 * log said the nudge would never come. The honest place to raise it is the
 * point of consent, so the editor now says "that lands at 4:50 AM, before your
 * usual 7:00 start" and still lets them have it.
 *
 * It also fixed a bug the filter created: `notifyAt` is by construction earlier
 * than `startAt`, so a flagged block AT the wake time (07:00 with a 07:00 wake)
 * computed a 06:50 nudge that fell outside the band and could never fire — the
 * first block of the day being exactly the one you would flag.
 *
 * The one time check that remains is `startAt <= now`, which is about truth
 * rather than protection: "about to start" is simply false after the fact.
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

/** The block's requested head start, defaulted and clamped to the range the
 *  type allows (a hand-written override could carry anything). */
export function leadMinOf(block: Pick<PlanBlock, 'notifyLeadMin'>): number {
  const raw = block.notifyLeadMin;
  if (raw == null || !Number.isFinite(raw)) return DEFAULT_NOTIFY_LEAD_MIN;
  return Math.max(0, Math.min(120, Math.round(raw)));
}

/**
 * Minutes-of-day for a plan block's `start`.
 *
 * Read as WALL CLOCK, deliberately. The engine stamps block times with `isoAt`,
 * which renders a local time with a `Z` suffix it does not mean
 * (`2026-07-20T14:00:00Z` is 14:00 wherever the user is). `Date.parse` here
 * would silently schedule a Los Angeles user's afternoon block for their
 * breakfast, so the literal HH:MM is what we take, and
 * {@link instantOfLocal} turns it into a real instant with their zone.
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
 * The clock time a nudge names.
 *
 * Read off the row's stored WALL CLOCK, never off `startAt` — that is a real
 * instant, so formatting it would print a UTC hour and tell a Tokyo user their
 * 14:00 block starts at 05:00.
 *
 * Rendered 12-hour because the server has no view of the user's 24-hour
 * display preference (it lives client-side in `pendi_prefs`); see the deferral
 * note. The stored value is the unambiguous 24-hour form, so the day a profile
 * carries that preference this becomes a one-line change.
 */
export function formatBlockTime(
  row: Pick<PlanBlockNoticeRow, 'startLocal'>,
): string {
  const [h, m] = row.startLocal.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return row.startLocal;
  return fmtClock(h, m, true);
}

/** This row's own backoff instant, from its OWN attempt count. */
export function backoffFor(now: number, row: PlanBlockNoticeRow): string {
  const attempts = Math.max(0, row.attempts ?? 0);
  const delay = Math.min(
    RETRY_BACKOFF_BASE_MS * 2 ** attempts,
    RETRY_BACKOFF_MAX_MS,
  );
  return new Date(now + delay).toISOString();
}

/**
 * Bucket rows by their own backoff instant, so one `deferMany` per distinct
 * delay still writes the RIGHT delay to each row. Rows share a bucket only when
 * they genuinely earned the same backoff.
 */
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
