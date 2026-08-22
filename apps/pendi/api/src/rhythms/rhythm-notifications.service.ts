import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  DeviceTokenRepository,
  ProfileRepository,
  RhythmRepository,
} from '@pendi/data';
import { cadenceDaysOf } from '@pendi/engine';
import type { OnboardingProfile, Rhythm } from '@pendi/types';
import { CacheService } from '../cache/cache.service';
import {
  bandOf,
  localClock,
  resolveZone,
  type LocalClock,
} from '../notifications/local-time';
import { NotificationsService } from '../notifications/notifications.service';

/** Cross-replica per-sweep tick lock TTL. Released in a `finally`, so this is
 *  only the crash backstop, not the normal path. */
const TICK_TTL_SEC = 55 * 60;
const TICK_KEY = 'rhythms:nudge:sweep:tick';

/** How many device-carrying users one sweep considers. Only the handful whose
 *  weekly moment has just arrived do any real work. */
const CANDIDATE_PAGE = 20_000;

/**
 * How long one lapse stays speakable, in days. Exactly the gap between two of a
 * person's weekly moments, so a lapse gets **one** chance to be mentioned and
 * then goes quiet for good. Widening this to 8 would let two consecutive
 * moments fall inside one window and say the same thing twice.
 */
const SPEAKABLE_WINDOW_DAYS = 7;

/** Floor on the grace below, so a 1-3 day cadence still gets a couple of days
 *  of ordinary life before anything is said about it. */
const MIN_GRACE_DAYS = 2;

/** A rhythm has "gone quiet" once it is past its own gap by this fraction of
 *  that gap again — a third. Proportional rather than absolute because three
 *  days late on a three-day habit is a different fact from three days late on a
 *  yearly one. */
const GRACE_FRACTION = 3;

/**
 * "Something you keep coming back to has gone quiet" — the one notice Pendi sends
 * entirely on its own initiative. docs/NOTIFICATIONS.md §"Rhythm nudges".
 *
 * **There is no queue and no marker table; arithmetic replaces them.** A lapse is
 * speakable only inside a {@link SPEAKABLE_WINDOW_DAYS} window from `lastDoneAt`,
 * and a person's moments are 7 days apart, so exactly ONE moment can fall inside
 * one lapse's window. The nudge cannot repeat because there is nothing for it to
 * repeat about — and anything that stores state here, least of all the cache,
 * reintroduces the "you still haven't" PRODUCT.md rejects. The two DST residues
 * arithmetic misses are measured in the doc and deliberately unfixed.
 *
 * NOTE: the candidate set is `DeviceTokenRepository.usersWithDevices`, so
 * somebody reachable ONLY through a chat link is never considered — while
 * `rhythms` is deliberately kept OUT of `CHAT_NUDGE_EXCLUDED`, so the two halves
 * disagree. Same doc, §"Who a sweep can reach".
 */
@Injectable()
export class RhythmNotificationsService {
  private readonly log = new Logger(RhythmNotificationsService.name);
  /** In-process re-entrancy guard: a sweep that overruns the hour must not be
   *  joined by the next tick in THIS process. */
  private running = false;

  constructor(
    private readonly rhythms: RhythmRepository,
    private readonly profiles: ProfileRepository,
    private readonly deviceTokens: DeviceTokenRepository,
    private readonly notifications: NotificationsService,
    private readonly cache: CacheService,
  ) {}

  /**
   * Hourly because the moment is one hour wide in each person's own clock.
   *
   * **The lock FAILS CLOSED, unlike the plan-block sweep's**, which must survive
   * a cache outage because its rows are nudges somebody asked for. Nobody asked
   * for this one, so silence is the cheaper error than a second buzz at somebody
   * having a bad week — hence `setNx` and not `tryAcquireLock`.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async sweep(now: number = Date.now()): Promise<void> {
    if (this.running) return;
    const won = await this.cache.setNx(TICK_KEY, '1', TICK_TTL_SEC);
    if (!won) return;
    this.running = true;
    try {
      await this.run(now);
    } finally {
      this.running = false;
      // Released rather than left to the TTL, so a long sweep cannot have the
      // next hour's tick start beside it on another replica.
      await this.cache.del(TICK_KEY).catch(() => undefined);
    }
  }

  private async run(now: number): Promise<void> {
    let candidates: string[];
    try {
      candidates = await this.deviceTokens.usersWithDevices(CANDIDATE_PAGE);
    } catch (err) {
      this.log.warn(`Rhythm candidate read failed: ${(err as Error).message}`);
      return;
    }
    if (!candidates.length) return;

    // The FIRST filter: the category is opt-in and defaults false, so this is
    // the common exit and everything below is paid for only by people who said
    // yes.
    const prefsByUser = await this.notifications
      .getPrefsForUsers(candidates)
      .catch(() => new Map<string, { rhythms: boolean }>());
    const optedIn = candidates.filter((id) => prefsByUser.get(id)?.rhythms);
    if (!optedIn.length) return;

    const deviceZones = await this.deviceTokens
      .timezonesForUsers(optedIn)
      .catch(() => new Map<string, string>());

    let sent = 0;
    let zoneless = 0;
    for (const userId of optedIn) {
      const profile = await this.profiles.get(userId).catch(() => null);
      const zone = resolveZone(profile, deviceZones.get(userId));
      const clock = localClock(zone, now);
      // No usable zone means no way to say which day it is for them, let alone
      // whether it is their morning. Held rather than guessed: the app
      // re-registers its zone on every launch.
      if (!clock.known) {
        zoneless += 1;
        continue;
      }
      if (!isWeeklyMoment(userId, clock, profile)) continue;

      const rhythms = await this.rhythms.listByUser(userId).catch(() => null);
      // Distinguished from "nothing has gone quiet": treating a failed read as
      // an answer would burn this week's moment on a database blip.
      if (!rhythms) {
        this.log.warn(`Rhythm read for ${userId} failed; nothing sent.`);
        continue;
      }
      const quiet = pickQuietRhythm(rhythms, clock.date);
      if (!quiet) continue;

      const { title, body } = buildRhythmPush(quiet.label);
      await this.notifications
        .notifyUser(
          userId,
          {
            title,
            body,
            data: {
              kind: 'rhythmNudge',
              // No router interpolates this yet — there is no per-rhythm page.
              // Sent anyway so the tap can land ON the rhythm the day one exists.
              entityId: quiet.id,
              // Per local DAY, not per rhythm: two nudges in one day is the
              // failure being guarded, so they must collapse into each other.
              collapseKey: `rhythm-nudge:${clock.date}`,
            },
          },
          'rhythms',
        )
        .catch(() => undefined);
      // Published, not delivered: there is no retry for this to gate, and the
      // inbox row is written regardless.
      sent += 1;
    }

    if (sent) this.log.log(`Rhythm sweep: nudged ${sent} user(s).`);
    // An opted-in user who can never be placed in time gets nothing, ever, so
    // it has to be visible somewhere.
    if (zoneless) {
      this.log.warn(
        `Rhythm sweep: ${zoneless} opted-in user(s) held with no resolvable timezone.`,
      );
    }
  }
}

/**
 * How far past its own gap a rhythm must be before Pendi says anything.
 *
 * **Not `rankRhythms`' due-at-cadence rule**, which is right for a list somebody
 * opened and would nudge a person who does a weekly thing every Wednesday, every
 * Wednesday, about a rhythm they have never missed. A third of the gap again,
 * floored at two days, so somebody keeping their own cadence never reaches it.
 */
export function graceDaysFor(cadenceDays: number): number {
  return Math.max(MIN_GRACE_DAYS, Math.ceil(cadenceDays / GRACE_FRACTION));
}

/** Both dates are calendar dates in the user's own zone, so this is plain date
 *  arithmetic and never an instant. */
export function daysBetweenDates(from: string, to: string): number | null {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

interface Quiet {
  rhythm: Rhythm;
  /** Days past its own gap. */
  overdue: number;
  /** Those days as a fraction of the gap. */
  ratio: number;
}

/**
 * **A rhythm never logged is excluded on purpose**, unlike in `rankRhythms`,
 * which scores it as just-due: being offered a fresh start in a list you opened
 * is welcome, being messaged "you have not done this yet" about a thing you typed
 * in hopefully is not.
 *
 * Of the survivors it takes the one furthest out of its OWN rhythm rather than
 * the biggest raw number; ties break on days then label, so the choice is stable
 * for a given day rather than dependent on row order.
 */
export function pickQuietRhythm(
  rhythms: Rhythm[],
  date: string,
): Rhythm | null {
  const quiet: Quiet[] = [];
  for (const rhythm of rhythms) {
    if (rhythm.archived) continue;
    if (rhythm.lastDoneAt == null) continue;
    const daysSince = daysBetweenDates(rhythm.lastDoneAt, date);
    if (daysSince == null || daysSince < 0) continue;
    const cadence = cadenceDaysOf(rhythm);
    const overdue = daysSince - cadence;
    const grace = graceDaysFor(cadence);
    if (overdue < grace) continue;
    if (overdue >= grace + SPEAKABLE_WINDOW_DAYS) continue;
    quiet.push({ rhythm, overdue, ratio: overdue / cadence });
  }
  if (!quiet.length) return null;
  quiet.sort(
    (a, b) =>
      b.ratio - a.ratio ||
      b.overdue - a.overdue ||
      a.rhythm.label.localeCompare(b.rhythm.label),
  );
  return quiet[0].rhythm;
}

/**
 * Which weekday (0 = Sunday) this person's one nudge may land on — derived from
 * the user id, because a fixed day is a weekly thundering herd and any day named
 * in code is somebody's worst one.
 *
 * **FNV-1a because it must be stable across processes AND releases.** A hash that
 * changed between deploys would move somebody's moment and hand one lapse two
 * chances to be mentioned.
 */
export function nudgeWeekdayFor(userId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < userId.length; i += 1) {
    h ^= userId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 7;
}

/** 0 = Sunday. The date is already the user's own, so reading it as UTC asks the
 *  calendar question and not a timezone one. */
export function weekdayOfDate(date: string): number | null {
  const at = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(at) ? null : new Date(at).getUTCDay();
}

/**
 * The hour after their usual wake. MORNING, because the same words in the evening
 * are a verdict on the day just spent — the reading to avoid on the bad week this
 * is likeliest to land in.
 *
 * Exactly one hour against an hourly sweep is what makes one moment mean one
 * nudge. Modular, so a wake late enough for `wake + 60` to cross midnight lands on
 * a different weekday and shortens that person's window rather than duplicating it.
 */
export function isWeeklyMoment(
  userId: string,
  clock: LocalClock,
  profile: OnboardingProfile | null,
): boolean {
  if (!clock.known) return false;
  const weekday = weekdayOfDate(clock.date);
  if (weekday == null || weekday !== nudgeWeekdayFor(userId)) return false;
  const { wake } = bandOf(profile);
  return (clock.minutes - wake + 1440) % 1440 < 60;
}

/**
 * Four constraints on any edit (PRODUCT.md): the RHYTHM is the subject and never
 * the person; no NUMBER, because a count is the scoreboard vocabulary this
 * product rejects; no QUESTION, because this must be ignorable with nothing left
 * hanging; and permission given SYMMETRICALLY, so not doing it is stated out loud
 * as a fine answer.
 */
export function buildRhythmPush(label: string): {
  title: string;
  body: string;
} {
  return {
    title: `${label}, whenever you like`,
    body: "It's gone a bit quiet. Pick it up if it fits, leave it if it doesn't.",
  };
}
