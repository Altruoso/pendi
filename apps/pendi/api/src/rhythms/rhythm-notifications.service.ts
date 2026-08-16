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
 * "Something you keep coming back to has gone quiet" — the one notice Pendi
 * sends entirely on its own initiative.
 *
 * WHAT IT IS FOR. A person tells Pendi which handful of things they like coming
 * back to, and roughly how often. This says, once, that one of them has slipped
 * — and then drops it. It is not a habit tracker reporting a miss; there is no
 * count, no streak, and nothing to get back on top of. `PRODUCT.md` names
 * "guilt-trip notifications" as a thing this product rejects outright, and a
 * recurring "you still haven't" is precisely that, so the design makes it
 * structurally impossible rather than merely discouraged.
 *
 * WHEN IT FIRES — four gates, and each one is a promise:
 *
 *  1. **The `rhythms` category is on.** Opt-IN, defaulting false, so no existing
 *     account is enrolled by a deploy (docs/NOTIFICATIONS.md).
 *  2. **It is this person's weekly moment** — one weekday, in the hour after
 *     their usual wake. At most one of these a week, so at most one nudge a
 *     week, whatever else is true.
 *  3. **Some rhythm has gone quiet, and recently.** Past its own gap by a
 *     proportional grace, and not yet a week past THAT. See
 *     {@link pickQuietRhythm}.
 *  4. **Quiet hours.** `rhythms` is deliberately NOT in `QUIET_HOURS_EXEMPT`:
 *     the three that are exempt are all things the person asked for by name at
 *     a moment they picked, which is the one thing that is not true here. Pendi
 *     chose this moment, so Pendi's moment yields. `notifyUser` applies that
 *     itself; the row still lands in the inbox, which is the whole of what is
 *     owed.
 *
 * WHY THERE IS NO QUEUE, and why that is right rather than a compromise. The
 * plan-block and release senders both keep a durable row per owed notice,
 * because news and appointments must survive a missed sweep. This owes nobody
 * anything: an observation that a practice went quiet ages badly, and delivering
 * last week's version of it a week late is worse than silence. So the schedule
 * carries no state at all — no marker table, and emphatically not the cache,
 * which degrades to a per-process Map and would mean one nudge per replica.
 *
 * What replaces it is arithmetic. A lapse is speakable only inside a 7-day
 * window computed from `lastDoneAt`, and a person's moments are 7 days apart, so
 * **exactly one moment can ever fall inside one lapse's window**. Ticking the
 * rhythm ends the lapse and starts the clock again; ignoring it lets the window
 * close, permanently, until they do it again of their own accord. The nudge
 * cannot repeat because there is nothing for it to repeat about.
 *
 * The residue that arithmetic does not cover is two sweeps inside one person's
 * one-hour window — a late tick, a replica racing the lock, and once a year the
 * unavoidable one: an autumn DST fall-back REPEATS a local hour, and both of
 * those instants really are that person's 01:30. `collapseKey` is per local
 * date, so the transports replace rather than stack and `appendOnce` writes one
 * inbox row per day: the worst case is a second buzz, never a second item and
 * never a second day. The spec walks a real fall-back morning and pins that both
 * hits carry the same key.
 *
 * DST has a second half, and it runs the other way: a spring-forward SKIPS a
 * local hour, and the person who loses their moment is the one whose single
 * qualifying TICK would have fallen in it — which is a wake in the hour ENDING
 * at that tick, not a wake inside the skipped hour. In America/New_York on the
 * morning the clocks jump 02:00 → 03:00, the qualifying tick is local 02:00, so
 * the wakes that lose it are 01:01–02:00. Their moment does not arrive, and a
 * lapse whose only window was that week is never spoken.
 *
 * State it about the tick, because stating it about the wake falsifies the wrong
 * way. A wake INSIDE the skipped hour almost always still fires — 02:30 in New
 * York simply lands at 03:00 — so a maintainer who tests that case sees the
 * nudge arrive, concludes this paragraph is wrong, and deletes something that is
 * load-bearing. Measured over ten DST zones × three years at quarter-hour
 * granularity: of 132 affected wake slots only 39 sit inside the skipped hour,
 * and of the 126 slots that ARE inside one, 87 get their moment anyway. The
 * half-hour zones (St John's, Chatham, Lord Howe) split differently again,
 * because an hourly sweep does not land on their local :00 at all — which is the
 * other reason the rule cannot be phrased about the wake.
 *
 * Deliberately left alone. Every other residue in this file is resolved toward
 * silence, and buying that one morning back means either a marker (which this
 * design does not have) or speaking outside the moment (which is the thing the
 * moment exists to prevent). It costs one unsaid sentence a year, to a person
 * who is owed nothing.
 *
 * KNOWN LIMIT, stated rather than hidden, and stated PRECISELY because the
 * price of the fix is the whole point: the candidate set is
 * `DeviceTokenRepository.usersWithDevices`, so somebody reachable ONLY through
 * a linked chat account is never considered.
 *
 * The single missing piece is an enumeration. `IntegrationLinkRepository` has no
 * `usersWithLinks` — no mirror of `usersWithDevices` — so chat-linked people
 * cannot be listed at all; `listForUser`/`listForUsers` both need the answer
 * first. Everything else this sweep would need is already there: the
 * `integration_link_user` index would serve exactly that query, and
 * `IntegrationLink.timezone` is captured from the browser at approval time for
 * precisely this population, so their week can be placed without a device (it
 * is what `chat-nudge.port.ts` already judges their quiet hours against).
 *
 * That is the sharp part. `rhythms` is deliberately kept OUT of
 * `CHAT_NUDGE_EXCLUDED` — the system says, in as many words, that a chat-linked
 * person who opted in should hear this — and then the candidate set quietly
 * guarantees the device-less ones never can. The two halves disagree, and only
 * this comment says so.
 *
 * It is NOT fixable from here: the method belongs beside its siblings in
 * `packages/ts/data`. Naming it this way prices the work at "mirror one existing
 * repository method" rather than the much larger thing an earlier draft of this
 * comment implied ("make rhythms cross-user"), which is how a small gap becomes
 * a permanent one.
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
   * Every hour, because the moment this is looking for is one hour wide in each
   * person's own clock and hourly is the coarsest beat that lands in it exactly
   * once. A finer beat would visit the same window twice for no gain.
   *
   * "Exactly once" is true of every ordinary week and of neither DST morning —
   * a fall-back offers the hour twice, a spring-forward not at all. Both are
   * accounted for in the class docstring's residue paragraph; neither is worth
   * a code branch.
   *
   * The lock FAILS CLOSED, unlike the plan-block sweep's. That one reasons a
   * cache outage must not switch the feature off, because every row it holds is
   * a nudge somebody asked for three times over and will notice missing. Nobody
   * asked for this one, and nobody will notice its absence — whereas two
   * replicas both sweeping is a second buzz at somebody who is having a bad
   * week. Silence is the cheaper error here, so `setNx` (false on any Valkey
   * error) is the right primitive and `tryAcquireLock` is not.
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
      // Release rather than lean on the TTL, so a long sweep cannot have the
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

    // One batched prefs read for the whole candidate set, and the FIRST filter
    // applied. The category is opt-in and defaults false, so this is the common
    // exit and everything below it is paid for only by people who said yes.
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
      // No usable zone means we cannot say which day it is for them, let alone
      // whether it is their morning. Hold: the app re-registers its zone on
      // every launch, so this resolves itself, and there is no UTC hour that is
      // morning everywhere.
      if (!clock.known) {
        zoneless += 1;
        continue;
      }
      if (!isWeeklyMoment(userId, clock, profile)) continue;

      const rhythms = await this.rhythms.listByUser(userId).catch(() => null);
      // Distinguished from "nothing has gone quiet": a failed read is not an
      // answer, and treating it as one would burn this week's moment on a
      // database blip. Nothing is sent either way, so the only cost of saying
      // so is a log line.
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
              // No router interpolates this yet — every one of the three sends
              // `rhythmNudge` to `/life?tab=you`, because no per-rhythm page
              // exists. Sent anyway, exactly as `reminder` does, so the tap can
              // land ON the rhythm the day one does.
              entityId: quiet.id,
              // Per local day, not per rhythm: two nudges in one day is the
              // failure this is guarding, so they must collapse INTO each other
              // rather than sit side by side.
              collapseKey: `rhythm-nudge:${clock.date}`,
            },
          },
          'rhythms',
        )
        .catch(() => undefined);
      // Counted as published, not as delivered. Unlike the two queue senders
      // there is no retry for this to gate, and an unreachable device is not a
      // failure worth a warning — the inbox row is written regardless and is
      // waiting in Pendi whenever they next look.
      sent += 1;
    }

    if (sent) this.log.log(`Rhythm sweep: nudged ${sent} user(s).`);
    // Fail-open and fail-closed are both invisible unless they are counted. An
    // opted-in user we can never place in time gets nothing, ever, and that
    // must be visible somewhere.
    if (zoneless) {
      this.log.warn(
        `Rhythm sweep: ${zoneless} opted-in user(s) held with no resolvable timezone.`,
      );
    }
  }
}

// ── Selection (unit-tested directly) ─────────────────────────────────────────

/**
 * How far past its own gap a rhythm must be before Pendi says anything.
 *
 * The margin exists to protect the person who is doing fine. `rankRhythms`
 * treats a rhythm as due the moment `daysSince` reaches its cadence, which is
 * the right rule for a list you chose to open — but as a trigger for an
 * unprompted notification it would nudge somebody who does a weekly thing every
 * Wednesday, every Wednesday, forever, about a rhythm they have not missed
 * once. That is the exact failure this feature must not have.
 *
 * A third of the gap again, floored at two days: a 3-day movement rhythm speaks
 * at 5 days, a weekly chore at 10, a monthly one at 40. Someone keeping their
 * own cadence never reaches any of them, and so is never written to at all.
 */
export function graceDaysFor(cadenceDays: number): number {
  return Math.max(MIN_GRACE_DAYS, Math.ceil(cadenceDays / GRACE_FRACTION));
}

/** Whole days from one YYYY-MM-DD to another. Both are calendar dates in the
 *  user's own zone, so this is plain date arithmetic and never an instant. */
export function daysBetweenDates(from: string, to: string): number | null {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

/** A rhythm that qualifies, with the numbers that ordered it. */
interface Quiet {
  rhythm: Rhythm;
  /** Days past its own gap. */
  overdue: number;
  /** Those days as a fraction of the gap — how far out of ITS rhythm it is. */
  ratio: number;
}

/**
 * The one rhythm worth a sentence today, or null.
 *
 * Every exclusion here is a promise:
 *
 *  - **Archived** — soft-hidden keeps the history and drops the nudge, which is
 *    what archiving is for.
 *  - **Never logged** — nothing has gone quiet if it never started, and "you
 *    have not done this yet" about a thing somebody typed in hopefully is the
 *    cruellest sentence this feature could produce. `rankRhythms` scores these
 *    as just-due on purpose, because opening a list and being offered a fresh
 *    start is welcome; being messaged about it is not.
 *  - **Still within grace** — see {@link graceDaysFor}. Doing fine is not news.
 *  - **Past the window** — a lapse is speakable for seven days from the day it
 *    became speakable, and then never again until the rhythm is done. Something
 *    quiet since February is not a rhythm any more, and raising it is dredging.
 *  - **A `lastDoneAt` in the future** — a backfilled tick or a clock skew; not
 *    quiet by any reading.
 *
 * Of the survivors it takes the one furthest out of its OWN rhythm, not the one
 * with the biggest raw number: five days past a three-day habit is a bigger
 * change in somebody's week than six days past a fortnightly one. Ties break on
 * raw days and then on label, so the choice is stable for a given day rather
 * than dependent on row order.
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

// ── The weekly moment (unit-tested directly) ─────────────────────────────────

/**
 * Which weekday (0 = Sunday) this person's one nudge may land on.
 *
 * Derived from the user id rather than fixed, for two reasons. Every opted-in
 * account would otherwise reach its moment in the same few hours, turning a
 * gentle feature into a weekly thundering herd across every timezone. And any
 * day named in code is somebody's worst day — a Sunday-evening review is a
 * productivity ritual, not a companion — while Pendi has nothing that would
 * tell it whose. So it picks one, keeps it, and the settings copy promises the
 * frequency rather than the day, because the frequency is the part anyone
 * actually cares about.
 *
 * FNV-1a: stable across processes and releases, which is the whole requirement.
 * A hash that changed between deploys would move somebody's moment and hand one
 * lapse two chances to be mentioned.
 */
export function nudgeWeekdayFor(userId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < userId.length; i += 1) {
    h ^= userId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 7;
}

/** The local weekday of a YYYY-MM-DD, 0 = Sunday. The date is already the
 *  user's own, so reading it as UTC asks the calendar question, not a
 *  timezone one. */
export function weekdayOfDate(date: string): number | null {
  const at = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(at) ? null : new Date(at).getUTCDay();
}

/**
 * Is this the hour, on the day, that this person's nudge may go out?
 *
 * The hour after their usual wake. Morning because a rhythm nudge is an offer
 * about the day ahead: the same words in the evening are a verdict on the day
 * just spent, which is the reading to avoid on the bad week this is most likely
 * to land in. It is inside the waking band by construction — `bandOf` starts
 * the band AT wake and widens it to at least ninety minutes — so no separate
 * band check is needed or wanted.
 *
 * The window is exactly one hour and the sweep is hourly, which is what makes
 * one moment mean one nudge. Modular so a wake time late enough for `wake + 60`
 * to cross midnight is still handled; the far side of that lands on the next
 * date, hence on a different weekday, which shortens that person's window
 * rather than duplicating it.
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

// ── Copy (unit-tested directly) ──────────────────────────────────────────────

/**
 * The whole of what this feature says.
 *
 * Written for somebody having a bad week, because that is when it fires — a
 * rhythm goes quiet when life gets in the way, so the reader is far likelier to
 * be underwater than idle.
 *
 * Every clause is load-bearing:
 *
 *  - **The rhythm is the subject, never the person.** "It's gone a bit quiet",
 *    not "you haven't". Nothing here is addressed to somebody's character.
 *  - **No number.** The publisher knows exactly how many days it has been and
 *    deliberately does not say. A count is a scoreboard, and a scoreboard is the
 *    streak-casino vocabulary `PRODUCT.md` rejects; "19 days" reads as an
 *    accusation to a person who spent them ill.
 *  - **No question.** A question wants answering, and this must be ignorable
 *    without anything left hanging.
 *  - **Permission, symmetrically.** "Pick it up if it fits, leave it if it
 *    doesn't" gives the two outcomes equal weight, which is the sentence doing
 *    the actual work: it says out loud that not doing it is a fine answer.
 *  - **"Whenever you like"** in the title, so the offer is unconditional before
 *    the body is even read — a notification is often only ever seen as one line
 *    on a lock screen.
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
