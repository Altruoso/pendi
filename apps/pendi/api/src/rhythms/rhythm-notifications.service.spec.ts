import {
  QUIET_HOURS_EXEMPT,
  CHAT_NUDGE_EXCLUDED,
  NotificationPrefs,
  resolveNotificationPrefs,
  type OnboardingProfile,
  type Rhythm,
} from '@pendi/types';
import { cadenceDaysOf } from '@pendi/engine';
import {
  RhythmNotificationsService,
  buildRhythmPush,
  daysBetweenDates,
  graceDaysFor,
  isWeeklyMoment,
  nudgeWeekdayFor,
  pickQuietRhythm,
  weekdayOfDate,
} from './rhythm-notifications.service';
import { localClock, type Zone } from '../notifications/local-time';

const rhythm = (over: Partial<Rhythm> = {}): Rhythm => ({
  id: 'r1',
  label: 'Beat Saber',
  category: 'play', // default cadence 10
  tags: [],
  archived: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

// ── The gap, and the grace on top of it ──────────────────────────────────────

describe('graceDaysFor', () => {
  it('is a third of the gap again, so the margin scales with the habit', () => {
    expect(graceDaysFor(30)).toBe(10);
    expect(graceDaysFor(10)).toBe(4);
    expect(graceDaysFor(9)).toBe(3);
  });

  it('floors at two days, so a short cadence still gets ordinary life', () => {
    // A daily rhythm at a third of its gap would speak the morning after one
    // missed day, which is a nag by any reading.
    expect(graceDaysFor(1)).toBe(2);
    expect(graceDaysFor(3)).toBe(2);
    expect(graceDaysFor(6)).toBe(2);
  });
});

describe('daysBetweenDates', () => {
  it('counts whole calendar days', () => {
    expect(daysBetweenDates('2026-08-01', '2026-08-08')).toBe(7);
    expect(daysBetweenDates('2026-08-08', '2026-08-08')).toBe(0);
  });

  it('crosses a DST boundary without gaining or losing a day', () => {
    // Both ends are read as UTC midnight precisely so a zone that springs
    // forward between them cannot round a 7-day gap to 6.
    expect(daysBetweenDates('2026-03-26', '2026-04-02')).toBe(7);
  });

  it('returns null rather than NaN for an unparseable date', () => {
    expect(daysBetweenDates('not-a-date', '2026-08-08')).toBeNull();
  });
});

// ── Which rhythm, if any ─────────────────────────────────────────────────────

describe('pickQuietRhythm', () => {
  it('says nothing about a rhythm the person is keeping', () => {
    // Cadence 10, done 10 days ago: due by the recommender's rule, and exactly
    // the case an unprompted notification must NOT fire on. Someone who keeps
    // their own cadence is never written to at all.
    expect(
      pickQuietRhythm([rhythm({ lastDoneAt: '2026-07-31' })], '2026-08-10'),
    ).toBeNull();
  });

  it('still says nothing one day inside the grace', () => {
    // Cadence 10 → grace 4 → speaks at 14 days. Thirteen is not yet quiet.
    expect(
      pickQuietRhythm([rhythm({ lastDoneAt: '2026-07-28' })], '2026-08-10'),
    ).toBeNull();
  });

  it('speaks on the day the grace is reached', () => {
    const pick = pickQuietRhythm(
      [rhythm({ lastDoneAt: '2026-07-27' })],
      '2026-08-10',
    );
    expect(pick?.id).toBe('r1');
  });

  it('goes quiet for good once the window has passed', () => {
    // Speakable from day 14 for seven days, so day 21 is out and everything
    // after it stays out. Something untouched since February is not a rhythm
    // any more, and raising it is dredging.
    expect(
      pickQuietRhythm([rhythm({ lastDoneAt: '2026-07-20' })], '2026-08-10'),
    ).toBeNull();
    expect(
      pickQuietRhythm([rhythm({ lastDoneAt: '2026-02-01' })], '2026-08-10'),
    ).toBeNull();
  });

  it('gives one lapse exactly one weekly moment, never two', () => {
    // The property the whole no-queue design rests on. Whichever weekday a
    // person's moment falls on, stepping through a lapse in 7-day strides can
    // land inside the speakable window once and only once.
    const lastDone = '2026-07-27'; // cadence 10, grace 4 → speakable [14, 21)
    for (let offset = 0; offset < 7; offset += 1) {
      const hits: string[] = [];
      for (let day = 0; day < 60; day += 1) {
        if (day % 7 !== offset) continue;
        const date = new Date(
          Date.parse(`${lastDone}T00:00:00Z`) + day * 86_400_000,
        )
          .toISOString()
          .slice(0, 10);
        if (pickQuietRhythm([rhythm({ lastDoneAt: lastDone })], date)) {
          hits.push(date);
        }
      }
      expect(hits).toHaveLength(1);
    }
  });

  it('never speaks about something never logged', () => {
    // `rankRhythms` scores these as just-due on purpose — a fresh start is
    // welcome in a list you opened. Being messaged about it is not.
    expect(pickQuietRhythm([rhythm({})], '2026-08-10')).toBeNull();
  });

  it('never speaks about an archived rhythm', () => {
    expect(
      pickQuietRhythm(
        [rhythm({ lastDoneAt: '2026-07-27', archived: true })],
        '2026-08-10',
      ),
    ).toBeNull();
  });

  it('ignores a lastDoneAt in the future', () => {
    expect(
      pickQuietRhythm([rhythm({ lastDoneAt: '2026-09-01' })], '2026-08-10'),
    ).toBeNull();
  });

  it('honours an explicit cadence over the category default', () => {
    // cadenceDays 2 → grace 2 → speaks at 4 days, where the category default of
    // 10 would still be well inside its own gap.
    const pick = pickQuietRhythm(
      [rhythm({ lastDoneAt: '2026-08-06', cadenceDays: 2 })],
      '2026-08-10',
    );
    expect(pick?.id).toBe('r1');
  });

  it('takes the one furthest out of its OWN rhythm, not the biggest number', () => {
    // Movement, cadence 3, quiet 8 days → 5 over, ratio 1.67.
    // Other, cadence 14, quiet 20 days → 6 over, ratio 0.43.
    // The raw count favours the second; the person's week has changed far more
    // in the first.
    const pick = pickQuietRhythm(
      [
        rhythm({
          id: 'slow',
          label: 'Sort the loft',
          category: 'other',
          lastDoneAt: '2026-07-21',
        }),
        rhythm({
          id: 'fast',
          label: 'Walk',
          category: 'movement',
          lastDoneAt: '2026-08-02',
        }),
      ],
      '2026-08-10',
    );
    expect(pick?.id).toBe('fast');
  });

  it('is stable regardless of row order', () => {
    const a = rhythm({ id: 'a', label: 'Aaa', lastDoneAt: '2026-07-27' });
    const b = rhythm({ id: 'b', label: 'Bbb', lastDoneAt: '2026-07-27' });
    expect(pickQuietRhythm([a, b], '2026-08-10')?.id).toBe(
      pickQuietRhythm([b, a], '2026-08-10')?.id,
    );
  });

  it('measures against the same gap the recommender ranks by', () => {
    // Not a tautology dressed as a test: it pins that this file reads the
    // engine's cadence rather than re-declaring the per-category defaults, so
    // the two can never drift apart.
    expect(cadenceDaysOf(rhythm({ category: 'movement' }))).toBe(3);
    expect(
      pickQuietRhythm(
        [rhythm({ category: 'movement', lastDoneAt: '2026-08-05' })],
        '2026-08-10',
      )?.id,
    ).toBe('r1');
  });
});

// ── The weekly moment ────────────────────────────────────────────────────────

describe('nudgeWeekdayFor', () => {
  it('is stable for a user id', () => {
    expect(nudgeWeekdayFor('user-1')).toBe(nudgeWeekdayFor('user-1'));
  });

  it('spreads users across the week rather than piling them on one day', () => {
    const days = new Set(
      Array.from({ length: 500 }, (_, i) => nudgeWeekdayFor(`user-${i}`)),
    );
    expect(days.size).toBe(7);
  });

  it('only ever names a real weekday', () => {
    for (let i = 0; i < 200; i += 1) {
      const day = nudgeWeekdayFor(`u${i}`);
      expect(day).toBeGreaterThanOrEqual(0);
      expect(day).toBeLessThan(7);
    }
  });
});

describe('weekdayOfDate', () => {
  it('reads the calendar day of a local date', () => {
    expect(weekdayOfDate('2026-08-09')).toBe(0); // a Sunday
    expect(weekdayOfDate('2026-08-10')).toBe(1);
  });

  it('returns null rather than NaN for an unparseable date', () => {
    expect(weekdayOfDate('nope')).toBeNull();
  });
});

describe('isWeeklyMoment', () => {
  const zone: Zone = { kind: 'iana', id: 'UTC' };
  const profile = { wake: '07:00', sleep: '22:00' } as OnboardingProfile;
  /** A user id whose weekday is Monday, found rather than assumed. */
  const mondayUser = (() => {
    for (let i = 0; ; i += 1) {
      if (nudgeWeekdayFor(`u${i}`) === 1) return `u${i}`;
    }
  })();

  const at = (iso: string) => localClock(zone, Date.parse(iso));

  it('fires in the hour after wake on the chosen day', () => {
    expect(
      isWeeklyMoment(mondayUser, at('2026-08-10T07:00:00Z'), profile),
    ).toBe(true);
    expect(
      isWeeklyMoment(mondayUser, at('2026-08-10T07:59:00Z'), profile),
    ).toBe(true);
  });

  it('is silent before wake and after the hour', () => {
    expect(
      isWeeklyMoment(mondayUser, at('2026-08-10T06:59:00Z'), profile),
    ).toBe(false);
    expect(
      isWeeklyMoment(mondayUser, at('2026-08-10T08:00:00Z'), profile),
    ).toBe(false);
  });

  it('is silent on every other day of the week', () => {
    for (let d = 9; d <= 15; d += 1) {
      if (d === 10) continue;
      const day = String(d).padStart(2, '0');
      expect(
        isWeeklyMoment(mondayUser, at(`2026-08-${day}T07:30:00Z`), profile),
      ).toBe(false);
    }
  });

  it('is hit exactly once by an hourly sweep across a whole week', () => {
    // The property that replaces a durable marker: one moment per week means
    // one nudge per week, with nothing written down anywhere.
    let hits = 0;
    const start = Date.parse('2026-08-09T00:00:00Z');
    for (let h = 0; h < 24 * 7; h += 1) {
      const clock = localClock(zone, start + h * 3_600_000);
      if (isWeeklyMoment(mondayUser, clock, profile)) hits += 1;
    }
    expect(hits).toBe(1);
  });

  it('is hit exactly once in a half-hour-offset zone too', () => {
    // Kolkata's :30 offset puts the local hour boundary mid-sweep. A 60-minute
    // window still contains exactly one of a 60-minute beat.
    const kolkata: Zone = { kind: 'iana', id: 'Asia/Kolkata' };
    let hits = 0;
    const start = Date.parse('2026-08-09T00:00:00Z');
    for (let h = 0; h < 24 * 7; h += 1) {
      const clock = localClock(kolkata, start + h * 3_600_000);
      if (isWeeklyMoment(mondayUser, clock, profile)) hits += 1;
    }
    expect(hits).toBe(1);
  });

  it('is entered twice on a fall-back day — the one real duplicate path', () => {
    // Named rather than left to be discovered. An autumn DST fall-back REPEATS a
    // local hour, so somebody whose wake sits in it has their window entered by
    // two sweeps on that one morning a year. Nothing in the arithmetic can
    // prevent that, because both instants genuinely are their 01:30.
    const ny: Zone = { kind: 'iana', id: 'America/New_York' };
    const earlyRiser = { wake: '01:00', sleep: '20:00' } as OnboardingProfile;
    const sundayUser = (() => {
      for (let i = 0; ; i += 1) {
        if (nudgeWeekdayFor(`u${i}`) === 0) return `u${i}`;
      }
    })();
    // 2026-11-01 is a Sunday, and 02:00 EDT falls back to 01:00 EST.
    const hits: string[] = [];
    const start = Date.parse('2026-11-01T00:00:00Z');
    for (let h = 0; h < 36; h += 1) {
      const clock = localClock(ny, start + h * 3_600_000);
      if (isWeeklyMoment(sundayUser, clock, earlyRiser)) hits.push(clock.date);
    }
    expect(hits).toHaveLength(2);
    // And the mitigation, proven rather than asserted: both land on the SAME
    // local date, so both carry the same `collapseKey`. `appendOnce` writes one
    // inbox row for it and the transports replace rather than stack — a second
    // buzz, never a second item.
    expect(new Set(hits).size).toBe(1);
  });

  it('uses the profile wake rather than a fixed hour', () => {
    const late = { wake: '11:00', sleep: '23:00' } as OnboardingProfile;
    expect(isWeeklyMoment(mondayUser, at('2026-08-10T07:30:00Z'), late)).toBe(
      false,
    );
    expect(isWeeklyMoment(mondayUser, at('2026-08-10T11:30:00Z'), late)).toBe(
      true,
    );
  });

  it('never fires on a clock we could not place', () => {
    expect(
      isWeeklyMoment(mondayUser, localClock(null, Date.now()), profile),
    ).toBe(false);
  });
});

// ── Copy ─────────────────────────────────────────────────────────────────────

describe('buildRhythmPush', () => {
  it('names the rhythm and offers it unconditionally', () => {
    const { title, body } = buildRhythmPush('Beat Saber');
    expect(title).toBe('Beat Saber, whenever you like');
    expect(body).toBe(
      "It's gone a bit quiet. Pick it up if it fits, leave it if it doesn't.",
    );
  });

  /**
   * The vocabulary PRODUCT.md rejects, pinned so a later "helpful" rewrite has
   * to argue with a test rather than slip past a reviewer.
   *
   * The elapsed-time terms are spelled out to the WEEK and MONTH deliberately.
   * Banning `days` alone only guards short cadences: `lastDoneLabel` in
   * `@pendi/engine` switches to weeks at 14 days and months at 60, and `play`
   * and `hobby` default to a 14-day gap with `other` at 19 — so the categories
   * this feature fires on most often are exactly the ones whose elapsed string
   * is never spelled in days at all.
   *
   * `?` is banned for the same reason as `!`. `CATEGORY_CTA` is a table of eight
   * questions, and `reasonFor` composes one onto every suggestion the API
   * already serves, so "reuse the warm line the engine wrote" is the single most
   * available rewrite here — and it is a question that wants answering, which is
   * the one thing a nudge for somebody's bad week must not be.
   */
  const REJECTED = [
    'streak',
    'missed',
    'behind',
    'due', // subsumes "overdue"
    'still',
    "haven't",
    'forgot',
    'should',
    'days',
    'week',
    'month',
    '!',
    '?',
  ];

  it('never counts, blames or hurries', () => {
    const { title, body } = buildRhythmPush('Walk');
    const all = `${title} ${body}`.toLowerCase();
    for (const word of REJECTED) {
      expect(all).not.toContain(word);
    }
  });

  it('rejects the engine suggestion line, which is the rewrite most likely to be tried', () => {
    // Asserts the GUARD has teeth, not merely that today's copy is clean — the
    // two are different claims, and only this one survives someone rewriting
    // `buildRhythmPush`. This is `reasonFor`'s real shape for a lapsed hobby:
    // an elapsed count in weeks and a question, both of which the list above
    // must catch. Before `week` and `?` were added it passed unchallenged.
    const engineLine =
      'Beat Saber — last done 2 weeks ago. Fancy a session today?';
    const caught = REJECTED.filter((w) => engineLine.toLowerCase().includes(w));
    expect(caught).toEqual(expect.arrayContaining(['week', '?']));
  });

  it('gives doing it and not doing it equal weight', () => {
    // The sentence doing the real work: it says out loud that leaving it is a
    // fine answer, which is what stops this being a nag.
    expect(buildRhythmPush('Piano').body).toContain("leave it if it doesn't");
  });
});

// ── The category's standing in the notification system ───────────────────────

describe('the rhythms category', () => {
  it('is opt-IN, so no existing account is enrolled by a deploy', () => {
    expect(NotificationPrefs.parse({}).rhythms).toBe(false);
    expect(resolveNotificationPrefs(null).rhythms).toBe(false);
  });

  it('is NOT exempt from quiet hours', () => {
    // The three that are exempt are all things somebody asked for by name at a
    // moment they picked. Pendi picks this one, so it yields.
    expect(QUIET_HOURS_EXEMPT).not.toContain('rhythms');
  });

  it('is NOT withheld from a linked chat account', () => {
    // Two separate opt-ins were given — the category and the channel. Honour
    // both rather than second-guessing one of them.
    expect(CHAT_NUDGE_EXCLUDED).not.toContain('rhythms');
  });
});

// ── The sweep ────────────────────────────────────────────────────────────────

interface Notified {
  userId: string;
  payload: {
    title: string;
    body: string;
    data: Record<string, string | undefined>;
  };
  category: string;
}

function makeSweep(
  opts: {
    users?: string[];
    prefs?: Record<string, boolean>;
    zones?: Record<string, string>;
    rhythms?: Record<string, Rhythm[]>;
    profile?: OnboardingProfile | null;
    lockHeld?: boolean;
    rhythmsThrow?: boolean;
  } = {},
) {
  const users = opts.users ?? ['u-mon'];
  const notified: Notified[] = [];
  const listed: string[] = [];

  const deviceTokens = {
    usersWithDevices: async () => users,
    timezonesForUsers: async () => new Map(Object.entries(opts.zones ?? {})),
  };
  const profiles = {
    get: async () =>
      opts.profile === undefined
        ? ({ wake: '07:00', sleep: '22:00' } as OnboardingProfile)
        : opts.profile,
  };
  const rhythmsRepo = {
    listByUser: async (userId: string) => {
      listed.push(userId);
      if (opts.rhythmsThrow) throw new Error('db down');
      return opts.rhythms?.[userId] ?? [];
    },
  };
  const notifications = {
    getPrefsForUsers: async (ids: string[]) =>
      new Map(
        ids.map((id) => [
          id,
          NotificationPrefs.parse(opts.prefs ?? { rhythms: true }),
        ]),
      ),
    notifyUser: async (
      userId: string,
      payload: Notified['payload'],
      category: string,
    ) => {
      notified.push({ userId, payload, category });
      return { delivered: 1, suppressed: 0, failed: 0 };
    },
  };
  const cache = {
    setNx: async () => !opts.lockHeld,
    del: async () => undefined,
  };

  const svc = new RhythmNotificationsService(
    rhythmsRepo as never,
    profiles as never,
    deviceTokens as never,
    notifications as never,
    cache as never,
  );
  return { svc, notified, listed };
}

/** A Monday 07:30 UTC instant — the moment `u-mon` is due. */
const MONDAY_MORNING = Date.parse('2026-08-10T07:30:00Z');
/** A user id whose weekday really is Monday. */
const MON_USER = (() => {
  for (let i = 0; ; i += 1) {
    if (nudgeWeekdayFor(`u${i}`) === 1) return `u${i}`;
  }
})();

describe('RhythmNotificationsService.sweep', () => {
  const quiet = [rhythm({ lastDoneAt: '2026-07-27' })];

  it('sends one nudge at the moment, in the rhythms category', async () => {
    const { svc, notified } = makeSweep({
      users: [MON_USER],
      zones: { [MON_USER]: 'UTC' },
      rhythms: { [MON_USER]: quiet },
    });
    await svc.sweep(MONDAY_MORNING);
    expect(notified).toHaveLength(1);
    expect(notified[0].category).toBe('rhythms');
    expect(notified[0].payload.data.kind).toBe('rhythmNudge');
  });

  it('carries the rhythm id in entityId, though no router reads it yet', async () => {
    const { svc, notified } = makeSweep({
      users: [MON_USER],
      zones: { [MON_USER]: 'UTC' },
      rhythms: { [MON_USER]: quiet },
    });
    await svc.sweep(MONDAY_MORNING);
    expect(notified[0].payload.data.entityId).toBe('r1');
  });

  it('collapses on the local date, so two sweeps in one hour are one notice', async () => {
    const { svc, notified } = makeSweep({
      users: [MON_USER],
      zones: { [MON_USER]: 'UTC' },
      rhythms: { [MON_USER]: quiet },
    });
    await svc.sweep(MONDAY_MORNING);
    expect(notified[0].payload.data.collapseKey).toBe(
      'rhythm-nudge:2026-08-10',
    );
  });

  it('sends nothing to a user who never opted in', async () => {
    // The default, and the one that matters: nobody is enrolled by a deploy.
    const { svc, notified, listed } = makeSweep({
      users: [MON_USER],
      prefs: {},
      zones: { [MON_USER]: 'UTC' },
      rhythms: { [MON_USER]: quiet },
    });
    await svc.sweep(MONDAY_MORNING);
    expect(notified).toHaveLength(0);
    // And costs nothing either — the opt-in is checked before any rhythm read.
    expect(listed).toHaveLength(0);
  });

  it('sends nothing at any other hour of the week', async () => {
    const start = Date.parse('2026-08-09T00:00:00Z');
    let total = 0;
    for (let h = 0; h < 24 * 7; h += 1) {
      const { svc, notified } = makeSweep({
        users: [MON_USER],
        zones: { [MON_USER]: 'UTC' },
        rhythms: { [MON_USER]: quiet },
      });
      await svc.sweep(start + h * 3_600_000);
      total += notified.length;
    }
    // An hourly beat over a full week, one nudge. This is the guarantee that
    // stands in for a durable marker.
    expect(total).toBe(1);
  });

  it('holds a user whose zone cannot be resolved rather than guessing', async () => {
    // No device zone and no profile location: there is no UTC hour that is
    // morning everywhere, so a guess is somebody's small hours.
    const { svc, notified } = makeSweep({
      users: [MON_USER],
      profile: null,
      rhythms: { [MON_USER]: quiet },
    });
    await svc.sweep(MONDAY_MORNING);
    expect(notified).toHaveLength(0);
  });

  it('says nothing when no rhythm has gone quiet', async () => {
    const { svc, notified } = makeSweep({
      users: [MON_USER],
      zones: { [MON_USER]: 'UTC' },
      rhythms: { [MON_USER]: [rhythm({ lastDoneAt: '2026-08-09' })] },
    });
    await svc.sweep(MONDAY_MORNING);
    expect(notified).toHaveLength(0);
  });

  it('sends nothing when a rhythm read fails', async () => {
    // A failed read is not "nothing has gone quiet"; treating it as one would
    // spend this week's moment on a database blip.
    const { svc, notified } = makeSweep({
      users: [MON_USER],
      zones: { [MON_USER]: 'UTC' },
      rhythmsThrow: true,
    });
    await expect(svc.sweep(MONDAY_MORNING)).resolves.toBeUndefined();
    expect(notified).toHaveLength(0);
  });

  it('stands down when another replica holds the tick', async () => {
    const { svc, notified } = makeSweep({
      users: [MON_USER],
      zones: { [MON_USER]: 'UTC' },
      rhythms: { [MON_USER]: quiet },
      lockHeld: true,
    });
    await svc.sweep(MONDAY_MORNING);
    expect(notified).toHaveLength(0);
  });

  it('sends at most one nudge per user, however many have gone quiet', async () => {
    const { svc, notified } = makeSweep({
      users: [MON_USER],
      zones: { [MON_USER]: 'UTC' },
      rhythms: {
        [MON_USER]: [
          rhythm({ id: 'a', label: 'Aaa', lastDoneAt: '2026-07-27' }),
          rhythm({ id: 'b', label: 'Bbb', lastDoneAt: '2026-07-26' }),
          rhythm({
            id: 'c',
            label: 'Ccc',
            category: 'movement',
            lastDoneAt: '2026-08-05',
          }),
        ],
      },
    });
    await svc.sweep(MONDAY_MORNING);
    expect(notified).toHaveLength(1);
  });
});
