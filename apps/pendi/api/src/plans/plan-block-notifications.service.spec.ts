import type {
  PlanBlockNoticeInput,
  PlanBlockNoticeKey,
  PlanBlockNoticeRow,
} from '@pendi/data';
import type {
  GeneratedDayPlan,
  OnboardingProfile,
  PlanBlock,
} from '@pendi/types';
import {
  instantOfLocal,
  localClock,
  resolveZone,
} from '../notifications/local-time';
import {
  PlanBlockNotificationsService,
  backoffFor,
  desiredNotices,
  groupByBackoff,
  formatBlockTime,
  leadMinOf,
  minutesOfPlanTime,
} from './plan-block-notifications.service';

/**
 * The queue for "this block is about to start" nudges.
 *
 * The fake repository below is STATEFUL on purpose: `markSent` really flips the
 * row, `deferMany` really parks it, `reconcileDay` really reconciles. A
 * stateless fake (one that records the call and returns) makes every one of
 * these tests pass while production re-sends the same push every five minutes,
 * because the whole question being asked is "did the row actually leave
 * pending?".
 */

const UTC = 'UTC';
const DATE = '2026-07-20';
/** 13:00 UTC on the test day. */
const NOW = Date.parse(`${DATE}T13:00:00Z`);

// Paths that default `now` (dayChanged → materializeUserDay) must see the
// test day's frozen clock, not the machine's — with the real Date.now the
// whole suite silently rots the moment the wall clock passes the fixture
// blocks' start times. Explicit-`now` calls are unaffected.
beforeAll(() => jest.spyOn(Date, 'now').mockReturnValue(NOW));
afterAll(() => jest.restoreAllMocks());

const profile = (over: Partial<OnboardingProfile> = {}): OnboardingProfile =>
  ({
    wake: '07:00',
    sleep: '23:00',
    location: { label: 'x', timezone: UTC },
    ...over,
  }) as unknown as OnboardingProfile;

/** A plan block. `start`/`end` are WALL CLOCK stamped with a `Z` — exactly what
 *  the engine's `isoAt` emits, and the trap this feature had to survive. */
const block = (over: Partial<PlanBlock> = {}): PlanBlock =>
  ({
    id: `${DATE}-b1`,
    uid: 'b1',
    recurring: true,
    title: 'Deep work',
    start: `${DATE}T14:00:00Z`,
    end: `${DATE}T15:30:00Z`,
    kind: 'work',
    energy: 'high',
    recommendation: '',
    activityType: 'focus',
    energyRequirement: 0.5,
    expectedEnergyDelta: 0,
    value: 0.5,
    ...over,
  }) as unknown as PlanBlock;

const plan = (blocks: PlanBlock[], over: Partial<GeneratedDayPlan> = {}) =>
  ({
    date: DATE,
    intro: '',
    targetEvents: 7,
    energyCurve: [],
    blocks,
    conflictNotes: [],
    ...over,
  }) as unknown as GeneratedDayPlan;

const zoneOf = (p: OnboardingProfile) => resolveZone(p);

// ── Wall-clock → instant ─────────────────────────────────────────────────────

describe('minutesOfPlanTime', () => {
  it('reads the LITERAL wall clock, never a parsed instant', () => {
    // The `Z` on an engine block time is a lie of convenience: 14:00 means
    // 14:00 wherever the user is. Parsing it as UTC would fire a Los Angeles
    // user's afternoon block at breakfast.
    expect(minutesOfPlanTime(`${DATE}T14:00:00Z`)).toBe(14 * 60);
    expect(minutesOfPlanTime(`${DATE}T07:45:00Z`)).toBe(7 * 60 + 45);
  });

  it('returns null for something that is not a time at all', () => {
    expect(minutesOfPlanTime('nonsense')).toBeNull();
  });
});

describe('instantOfLocal', () => {
  it('places a wall clock in a real zone, not in UTC', () => {
    // 14:00 in Los Angeles on 2026-07-20 (PDT, UTC-7) is 21:00 UTC.
    const at = instantOfLocal(
      { kind: 'iana', id: 'America/Los_Angeles' },
      DATE,
      14 * 60,
    );
    expect(new Date(at as number).toISOString()).toBe(`${DATE}T21:00:00.000Z`);
  });

  it('places a wall clock east of UTC', () => {
    // 14:00 in Tokyo (UTC+9) is 05:00 UTC.
    const at = instantOfLocal(
      { kind: 'iana', id: 'Asia/Tokyo' },
      DATE,
      14 * 60,
    );
    expect(new Date(at as number).toISOString()).toBe(`${DATE}T05:00:00.000Z`);
  });

  it('handles a fixed longitude-derived offset', () => {
    const at = instantOfLocal({ kind: 'offset', minutes: -300 }, DATE, 12 * 60);
    expect(new Date(at as number).toISOString()).toBe(`${DATE}T17:00:00.000Z`);
  });

  it('converges across a DST boundary', () => {
    // 2026-03-08 is the US spring-forward. 09:00 local in New York is 13:00 UTC
    // (already EDT), which a naive single-pass guess gets wrong.
    const at = instantOfLocal(
      { kind: 'iana', id: 'America/New_York' },
      '2026-03-08',
      9 * 60,
    );
    expect(new Date(at as number).toISOString()).toBe(
      '2026-03-08T13:00:00.000Z',
    );
  });

  it('holds rather than guesses with no zone', () => {
    expect(instantOfLocal(null, DATE, 600)).toBeNull();
  });

  /**
   * A wall clock inside a spring-forward gap does not exist. Naive iteration
   * oscillates there and was measured returning an instant EARLIER than asked
   * (01:45 for a requested 02:15 in Lord Howe, 02:45 in Chatham). For a nudge
   * that is the one unacceptable failure: arriving before the time you were
   * told is how you wake someone at 01:45. Late by the gap is fine; early is
   * not.
   */
  describe('DST gaps', () => {
    const asked = (date: string, min: number) =>
      Date.parse(`${date}T00:00:00Z`) + min * 60_000;
    const readsAs = (id: string, at: number) => {
      const c = localClock({ kind: 'iana', id }, at);
      return Date.parse(`${c.date}T00:00:00Z`) + c.minutes * 60_000;
    };

    it.each([
      ['America/New_York', '2026-03-08', 2 * 60 + 30],
      ['Australia/Lord_Howe', '2026-10-04', 2 * 60 + 15],
      ['Pacific/Chatham', '2026-09-27', 2 * 60 + 45],
    ])('never returns an instant earlier than asked in %s', (id, date, min) => {
      const at = instantOfLocal({ kind: 'iana', id }, date, min);
      expect(at).not.toBeNull();
      const drift = readsAs(id, at as number) - asked(date, min);
      expect(drift).toBeGreaterThanOrEqual(0); // never early
      expect(drift).toBeLessThanOrEqual(60 * 60_000); // at most a gap late
    });

    it.each([
      ['Asia/Kathmandu', 45],
      ['Asia/Kolkata', 30],
      ['Australia/Eucla', 45],
    ])('resolves %s exactly (sub-hour offset)', (id) => {
      const at = instantOfLocal({ kind: 'iana', id }, DATE, 14 * 60);
      expect(readsAs(id, at as number)).toBe(asked(DATE, 14 * 60));
    });

    it('resolves an ambiguous fall-back hour exactly', () => {
      const id = 'America/New_York';
      const at = instantOfLocal({ kind: 'iana', id }, '2026-11-01', 90);
      expect(readsAs(id, at as number)).toBe(asked('2026-11-01', 90));
    });
  });
});

describe('leadMinOf', () => {
  it('defaults to ten minutes', () => {
    expect(leadMinOf({})).toBe(10);
  });

  it('clamps a value outside what the type allows', () => {
    expect(leadMinOf({ notifyLeadMin: 999 })).toBe(120);
    expect(leadMinOf({ notifyLeadMin: -5 })).toBe(0);
  });
});

describe('formatBlockTime', () => {
  it('formats the stored WALL CLOCK, never the instant', () => {
    // The row's `startAt` is a real instant; formatting that would print a UTC
    // hour and tell a Tokyo user their 14:00 block starts at 05:00.
    expect(formatBlockTime({ startLocal: '14:00' })).toBe('2:00 PM');
    expect(formatBlockTime({ startLocal: '09:05' })).toBe('9:05 AM');
  });
});

// ── Materialization ──────────────────────────────────────────────────────────

describe('desiredNotices', () => {
  const p = profile();
  const z = zoneOf(p);

  it('owes nothing for a block that was never flagged', () => {
    // The whole point of the design: a plan full of blocks is silent by default.
    const out = desiredNotices(
      plan([block(), block({ uid: 'b2' })]),
      z,
      'u1',
      DATE,
      NOW,
    );
    expect(out).toHaveLength(0);
  });

  it('queues a flagged block at start minus its lead', () => {
    const out = desiredNotices(
      plan([block({ notifyAtStart: true })]),
      z,
      'u1',
      DATE,
      NOW,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      user: 'u1',
      date: DATE,
      uid: 'b1',
      title: 'Deep work',
      startLocal: '14:00',
      leadMin: 10,
    });
    // 14:00 minus a 10-minute lead.
    expect(out[0].notifyAt).toBe(`${DATE}T13:50:00.000Z`);
    expect(out[0].startAt).toBe(`${DATE}T14:00:00.000Z`);
  });

  it('honours a custom lead', () => {
    const out = desiredNotices(
      plan([block({ notifyAtStart: true, notifyLeadMin: 30 })]),
      z,
      'u1',
      DATE,
      NOW,
    );
    expect(out[0].notifyAt).toBe(`${DATE}T13:30:00.000Z`);
    expect(out[0].leadMin).toBe(30);
  });

  it('resolves the moment against the USER\u2019s zone, not the server\u2019s', () => {
    const tokyo = profile({
      location: { label: 'x', timezone: 'Asia/Tokyo' },
    } as Partial<OnboardingProfile>);
    // 03:00 UTC is noon in Tokyo, so their 14:00 block is still ahead.
    const now = Date.parse(`${DATE}T03:00:00Z`);
    const out = desiredNotices(
      plan([block({ notifyAtStart: true })]),
      zoneOf(tokyo),
      'u1',
      DATE,
      now,
    );
    // 13:50 in Tokyo is 04:50 UTC \u2014 NOT 13:50 UTC.
    expect(out[0].notifyAt).toBe(`${DATE}T04:50:00.000Z`);
    expect(out[0].startLocal).toBe('14:00');
  });

  it('skips a block that has already started', () => {
    // There is nothing to be early for.
    const out = desiredNotices(
      plan([block({ notifyAtStart: true, start: `${DATE}T09:00:00Z` })]),
      z,
      'u1',
      DATE,
      NOW,
    );
    expect(out).toHaveLength(0);
  });

  it('clamps to now when the lead has passed but the block has not', () => {
    // Flagging something twenty minutes out must still nudge, not silently miss.
    const now = Date.parse(`${DATE}T13:55:00Z`);
    const out = desiredNotices(
      plan([block({ notifyAtStart: true })]),
      z,
      'u1',
      DATE,
      now,
    );
    expect(out[0].notifyAt).toBe(`${DATE}T13:55:00.000Z`);
  });

  it('nudges a flagged pre-dawn block, because the flag IS the consent', () => {
    // Reaching this queue takes three deliberate acts: the category on, this
    // block\u2019s own switch on, and a lead chosen. Silencing a flagged 05:00
    // departure would overrule a decision made three separate times \u2014 and the
    // old band filter did it with no toast, no log, and nothing in the editor
    // or the details sheet. The warning now lives at the point of consent; the
    // queue itself obeys.
    const out = desiredNotices(
      plan([block({ notifyAtStart: true, start: `${DATE}T05:00:00Z` })]),
      z,
      'u1',
      DATE,
      Date.parse(`${DATE}T02:00:00Z`),
    );
    expect(out).toHaveLength(1);
    expect(out[0].startLocal).toBe('05:00');
    expect(out[0].notifyAt).toBe(`${DATE}T04:50:00.000Z`);
  });

  it('nudges the FIRST block of the day, which the band filter could not', () => {
    // notifyAt is by construction EARLIER than startAt, so a 07:00 block under
    // a 07:00 wake computed a 06:50 nudge that fell outside the band and could
    // never fire \u2014 precisely the block someone would want flagged.
    const out = desiredNotices(
      plan([block({ notifyAtStart: true, start: `${DATE}T07:00:00Z` })]),
      z,
      'u1',
      DATE,
      Date.parse(`${DATE}T04:00:00Z`),
    );
    expect(out).toHaveLength(1);
    expect(out[0].notifyAt).toBe(`${DATE}T06:50:00.000Z`);
  });

  it('holds entirely without a resolvable zone', () => {
    // A wall clock cannot become an instant, and guessing means a 3am push.
    const out = desiredNotices(
      plan([block({ notifyAtStart: true })]),
      null,
      'u1',
      DATE,
      NOW,
    );
    expect(out).toHaveLength(0);
  });

  it('collapses a duplicated uid, which the record id could not hold twice', () => {
    const out = desiredNotices(
      plan([
        block({ notifyAtStart: true }),
        block({ notifyAtStart: true, start: `${DATE}T16:00:00Z` }),
      ]),
      z,
      'u1',
      DATE,
      NOW,
    );
    expect(out).toHaveLength(1);
  });
});

// ── A stateful fake queue ────────────────────────────────────────────────────

const keyOf = (k: PlanBlockNoticeKey) => `${k.user}|${k.date}|${k.uid}`;

/**
 * A fake `PlanBlockNoticeRepository` that actually HOLDS STATE. `markSent`
 * mutates the row, `deferMany` parks it, `reconcileDay` adds/updates/removes.
 * Anything less would let a re-sending queue pass its own tests.
 */
function makeQueue(seed: PlanBlockNoticeRow[] = [], runs: string[] = []) {
  const rows = new Map(seed.map((r) => [keyOf(r), { ...r }]));
  const materialized = new Set(runs);
  return {
    rows,
    materialized,
    listForDay: jest.fn(async (user: string, date: string) =>
      [...rows.values()]
        .filter((r) => r.user === user && r.date === date)
        .map((r) => ({ ...r })),
    ),
    reconcileDay: jest.fn(
      async (
        user: string,
        date: string,
        desired: PlanBlockNoticeInput[],
        now: Date = new Date(),
      ) => {
        const wanted = new Map(desired.map((d) => [d.uid, d]));
        let added = 0;
        let updated = 0;
        for (const [uid, want] of wanted) {
          const k = keyOf({ user, date, uid });
          const have = rows.get(k);
          if (!have) {
            rows.set(k, {
              ...want,
              status: 'pending',
              createdAt: now.toISOString(),
              attempts: 0,
            });
            added += 1;
            continue;
          }
          if (have.status === 'sent') continue; // never re-arm
          if (
            have.notifyAt === want.notifyAt &&
            have.startAt === want.startAt &&
            have.title === want.title &&
            have.startLocal === want.startLocal &&
            have.leadMin === want.leadMin
          ) {
            continue;
          }
          Object.assign(have, want, { nextAttemptAt: undefined });
          updated += 1;
        }
        const stale = [...rows.values()].filter(
          (r) =>
            r.user === user &&
            r.date === date &&
            r.status === 'pending' &&
            !wanted.has(r.uid),
        );
        for (const r of stale) rows.delete(keyOf(r));
        materialized.add(`${user}|${date}`);
        return { added, updated, removed: stale.length };
      },
    ),
    listDue: jest.fn(async (at: Date = new Date(), limit = 5000) =>
      [...rows.values()]
        .filter(
          (r) =>
            r.status === 'pending' &&
            r.notifyAt <= at.toISOString() &&
            (!r.nextAttemptAt || r.nextAttemptAt <= at.toISOString()),
        )
        .sort((a, b) => a.notifyAt.localeCompare(b.notifyAt))
        .slice(0, limit)
        .map((r) => ({ ...r })),
    ),
    markSent: jest.fn(async (keys: PlanBlockNoticeKey[], sentAt: string) => {
      for (const k of keys) {
        const row = rows.get(keyOf(k));
        // The composite-id bug this pattern exists to prevent looked exactly
        // like a silent no-op, so a miss must be loud here.
        if (!row) throw new Error('markSent addressed a row that is not there');
        row.status = 'sent';
        row.sentAt = sentAt;
        row.nextAttemptAt = undefined;
      }
    }),
    deferMany: jest.fn(
      async (keys: PlanBlockNoticeKey[], next: string, bump: boolean) => {
        for (const k of keys) {
          const row = rows.get(keyOf(k));
          if (!row) continue;
          row.nextAttemptAt = next;
          if (bump) row.attempts = (row.attempts ?? 0) + 1;
        }
      },
    ),
    deleteMany: jest.fn(async (keys: PlanBlockNoticeKey[]) => {
      for (const k of keys) rows.delete(keyOf(k));
    }),
    materializedPairs: jest.fn(
      async (pairs: Array<{ user: string; date: string }>) =>
        new Set(
          pairs
            .map((p) => `${p.user}|${p.date}`)
            .filter((k) => materialized.has(k)),
        ),
    ),
    materializedDatesFrom: jest.fn(async (user: string, from: string) =>
      [...materialized]
        .flatMap((k) => {
          const [u, d] = k.split('|');
          return u === user && d >= from ? [d] : [];
        })
        .sort(),
    ),
    prune: jest.fn(async () => 0),
  };
}

interface HarnessOpts {
  seed?: PlanBlockNoticeRow[];
  runs?: string[];
  users?: string[];
  plans?: Record<string, GeneratedDayPlan>;
  profileFor?: (userId: string) => OnboardingProfile | null;
  optedIn?: boolean;
  delivered?: number;
  tick?: 'acquired' | 'held' | 'unavailable';
  /** getPrefs (the DELIVERY-path read) throws — a transient DB blip. */
  prefsThrow?: boolean;
  deviceZones?: Map<string, string>;
}

function harness(opts: HarnessOpts = {}) {
  const notifies: Array<{
    userId: string;
    payload: { title: string; body: string; data: Record<string, string> };
    category: string;
  }> = [];
  const notices = makeQueue(opts.seed ?? [], opts.runs ?? []);
  const plans = {
    generateForDate: jest.fn(async (userId: string, date: string) => {
      const p = opts.plans?.[`${userId}|${date}`] ?? opts.plans?.[date];
      if (!p) throw new Error('no plan');
      return p;
    }),
  };
  const profiles = {
    get: jest.fn(async (userId: string) =>
      opts.profileFor ? opts.profileFor(userId) : profile(),
    ),
  };
  const deviceTokens = {
    usersWithDevices: jest.fn(async () => opts.users ?? ['u1']),
    timezonesForUsers: jest.fn(
      async () => opts.deviceZones ?? new Map<string, string>(),
    ),
  };
  const notifications = {
    getPrefs: jest.fn(async () => {
      if (opts.prefsThrow) throw new Error('surreal down');
      return { planBlocks: opts.optedIn ?? true };
    }),
    getPrefsForUsers: jest.fn(
      async (ids: string[]) =>
        new Map(ids.map((id) => [id, { planBlocks: opts.optedIn ?? true }])),
    ),
    notifyUser: jest.fn(
      async (
        userId: string,
        payload: {
          title: string;
          body: string;
          data: Record<string, string>;
        },
        category: string,
      ) => {
        notifies.push({ userId, payload, category });
        return { delivered: opts.delivered ?? 1, suppressed: 0, failed: 0 };
      },
    ),
  };
  // A cache that behaves like the real one under an outage: reads miss, writes
  // no-op. Nothing load-bearing may depend on it.
  const cache = {
    tryAcquireLock: jest.fn(async () => opts.tick ?? 'acquired'),
    setNx: jest.fn(async () => true),
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
    del: jest.fn(async () => undefined),
  };
  const planChanges = { register: jest.fn() };
  const svc = new PlanBlockNotificationsService(
    notices as never,
    plans as never,
    profiles as never,
    deviceTokens as never,
    notifications as never,
    cache as never,
    planChanges as never,
  );
  return { svc, notices, notifies, plans, cache, deviceTokens, notifications };
}

const pending = (q: ReturnType<typeof makeQueue>) =>
  [...q.rows.values()].filter((r) => r.status === 'pending');
const sent = (q: ReturnType<typeof makeQueue>) =>
  [...q.rows.values()].filter((r) => r.status === 'sent');

const row = (over: Partial<PlanBlockNoticeRow> = {}): PlanBlockNoticeRow => ({
  user: 'u1',
  date: DATE,
  uid: 'b1',
  title: 'Deep work',
  startAt: `${DATE}T14:00:00Z`,
  startLocal: '14:00',
  notifyAt: `${DATE}T13:50:00Z`,
  leadMin: 10,
  status: 'pending',
  createdAt: `${DATE}T07:00:00Z`,
  attempts: 0,
  ...over,
});

// ── The sweep: materialization ───────────────────────────────────────────────

describe('sweep: materialization', () => {
  it('turns a flagged block into a queued nudge, once per local day', async () => {
    const { svc, notices, plans } = harness({
      plans: { [DATE]: plan([block({ notifyAtStart: true })]) },
    });
    await svc.sweep(NOW);
    expect(pending(notices)).toHaveLength(1);
    expect(pending(notices)[0]).toMatchObject({ uid: 'b1', leadMin: 10 });

    // A second sweep the same day must NOT regenerate the plan.
    await svc.sweep(NOW + 60_000);
    expect(plans.generateForDate).toHaveBeenCalledTimes(1);
    expect(pending(notices)).toHaveLength(1);
  });

  it('never generates a plan for a user who has the category off', async () => {
    // The opt-IN is checked before any work, so the pass costs nothing for the
    // overwhelming majority who never asked for this.
    const { svc, notices, plans } = harness({
      optedIn: false,
      plans: { [DATE]: plan([block({ notifyAtStart: true })]) },
    });
    await svc.sweep(NOW);
    expect(plans.generateForDate).not.toHaveBeenCalled();
    expect(notices.rows.size).toBe(0);
  });

  it('waits for the user’s local morning before materializing', async () => {
    // 03:00 UTC is before a 07:00 wake, so the day is not read yet.
    const { svc, plans } = harness({
      plans: { [DATE]: plan([block({ notifyAtStart: true })]) },
    });
    await svc.sweep(Date.parse(`${DATE}T03:00:00Z`));
    expect(plans.generateForDate).not.toHaveBeenCalled();
  });

  it('holds a user whose timezone cannot be resolved', async () => {
    const { svc, plans } = harness({
      profileFor: () =>
        profile({ location: undefined } as Partial<OnboardingProfile>),
      plans: { [DATE]: plan([block({ notifyAtStart: true })]) },
    });
    await svc.sweep(NOW);
    expect(plans.generateForDate).not.toHaveBeenCalled();
  });

  it('generates the day WITHOUT the AI refinement', async () => {
    // Deterministic and keyless: that is what makes re-materialization a safe
    // reconcile rather than a re-roll of the day.
    const { svc, plans } = harness({
      plans: { [DATE]: plan([block({ notifyAtStart: true })]) },
    });
    await svc.sweep(NOW);
    expect(plans.generateForDate).toHaveBeenCalledWith(
      'u1',
      DATE,
      expect.objectContaining({ refine: false }),
    );
  });

  it('one user’s broken plan does not stop everybody else’s', async () => {
    const { svc, notices } = harness({
      users: ['bad', 'u1'],
      plans: { [`u1|${DATE}`]: plan([block({ notifyAtStart: true })]) },
    });
    await svc.sweep(NOW);
    expect(pending(notices).map((r) => r.user)).toEqual(['u1']);
  });
});

// ── The sweep: reconciliation ────────────────────────────────────────────────

describe('reconciliation when the plan changes', () => {
  it('moves a pending nudge when its block moves', async () => {
    const { svc, notices } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
      plans: {
        [DATE]: plan([
          block({ notifyAtStart: true, start: `${DATE}T16:00:00Z` }),
        ]),
      },
    });
    await svc.dayChanged('u1', DATE);
    expect(pending(notices)).toHaveLength(1);
    expect(pending(notices)[0]).toMatchObject({
      uid: 'b1',
      notifyAt: `${DATE}T15:50:00.000Z`,
      startLocal: '16:00',
    });
  });

  it('deletes the nudge when the block is unflagged', async () => {
    const { svc, notices } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
      plans: { [DATE]: plan([block({ notifyAtStart: false })]) },
    });
    await svc.dayChanged('u1', DATE);
    expect(notices.rows.size).toBe(0);
  });

  it('deletes the nudge when the block is removed from the day', async () => {
    const { svc, notices } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
      plans: { [DATE]: plan([]) },
    });
    await svc.dayChanged('u1', DATE);
    expect(notices.rows.size).toBe(0);
  });

  it('follows a retitled block, so the copy never names the old thing', async () => {
    const { svc, notices } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
      plans: { [DATE]: plan([block({ notifyAtStart: true, title: 'Piano' })]) },
    });
    await svc.dayChanged('u1', DATE);
    expect(pending(notices)[0].title).toBe('Piano');
  });

  it('never re-arms a nudge that was already sent', async () => {
    // We told them. Moving the block afterwards must not nudge a second time.
    const { svc, notices } = harness({
      seed: [row({ status: 'sent', sentAt: `${DATE}T13:50:00Z` })],
      runs: [`u1|${DATE}`],
      plans: {
        [DATE]: plan([
          block({ notifyAtStart: true, start: `${DATE}T16:00:00Z` }),
        ]),
      },
    });
    await svc.dayChanged('u1', DATE);
    expect(pending(notices)).toHaveLength(0);
    expect(sent(notices)).toHaveLength(1);
  });

  it('is a no-op for a day that was never materialized', async () => {
    // Materializing early would burn the once-per-day marker before the
    // morning read of the edited plan.
    const { svc, plans } = harness({
      plans: { [DATE]: plan([block({ notifyAtStart: true })]) },
    });
    await svc.dayChanged('u1', DATE);
    expect(plans.generateForDate).not.toHaveBeenCalled();
  });
});

// ── The sweep: delivery ──────────────────────────────────────────────────────

describe('sweep: delivery', () => {
  it('sends a due nudge and flips the row to sent', async () => {
    const { svc, notices, notifies } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
    });
    await svc.sweep(Date.parse(`${DATE}T13:52:00Z`));
    expect(notifies).toHaveLength(1);
    expect(notifies[0].category).toBe('planBlocks');
    expect(sent(notices)).toHaveLength(1);
    expect(pending(notices)).toHaveLength(0);
  });

  it('never sends the same nudge twice', async () => {
    // The composite-id bug the reference queue hit looked exactly like this:
    // the row never left `pending`, so every sweep re-sent it forever.
    const { svc, notifies } = harness({ seed: [row()], runs: [`u1|${DATE}`] });
    await svc.sweep(Date.parse(`${DATE}T13:52:00Z`));
    await svc.sweep(Date.parse(`${DATE}T13:57:00Z`));
    expect(notifies).toHaveLength(1);
  });

  it('holds a nudge whose moment has not arrived', async () => {
    const { svc, notifies, notices } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
    });
    await svc.sweep(Date.parse(`${DATE}T13:40:00Z`));
    expect(notifies).toHaveLength(0);
    expect(pending(notices)).toHaveLength(1);
  });

  it('carries the deep link: kind, the block uid, and the date', async () => {
    const { svc, notifies } = harness({ seed: [row()], runs: [`u1|${DATE}`] });
    await svc.sweep(Date.parse(`${DATE}T13:52:00Z`));
    expect(notifies[0].payload.data).toMatchObject({
      kind: 'planBlock',
      entityId: 'b1',
      date: DATE,
    });
    // Per block per day: a later nudge must not REPLACE an unread earlier one.
    expect(notifies[0].payload.data.collapseKey).toBe(`plan-block:${DATE}:b1`);
  });

  it('offers, never commands', async () => {
    const { svc, notifies } = harness({ seed: [row()], runs: [`u1|${DATE}`] });
    await svc.sweep(Date.parse(`${DATE}T13:52:00Z`));
    const { title, body } = notifies[0].payload;
    expect(title).toBe('Deep work at 2:00 PM');
    expect(body).toBe('Whenever you are ready.');
    // No urgency, no guilt, no countdown, no streak.
    for (const banned of [
      'late',
      "don't",
      'hurry',
      'now!',
      'streak',
      'missed',
    ]) {
      expect(`${title} ${body}`.toLowerCase()).not.toContain(banned);
    }
  });

  it('drops a nudge whose block has already started', async () => {
    // A late "about to start" is a plain untruth, and worse than silence.
    const { svc, notices, notifies } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
    });
    await svc.sweep(Date.parse(`${DATE}T14:30:00Z`));
    expect(notifies).toHaveLength(0);
    expect(notices.rows.size).toBe(0);
  });

  it('drops a nudge when the category was switched off after queueing', async () => {
    const { svc, notices, notifies } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
      optedIn: false,
    });
    await svc.sweep(Date.parse(`${DATE}T13:52:00Z`));
    expect(notifies).toHaveLength(0);
    expect(notices.rows.size).toBe(0);
  });

  it('keeps a nudge pending and backs it off when nobody was reachable', async () => {
    // notifyUser resolves even when no device took it, so the OUTCOME is the
    // only honest signal. Marking sent here would silently swallow the nudge.
    const { svc, notices } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
      delivered: 0,
    });
    await svc.sweep(Date.parse(`${DATE}T13:52:00Z`));
    const [r] = pending(notices);
    expect(r).toBeDefined();
    expect(r.attempts).toBe(1);
    expect(r.nextAttemptAt).toBe(`${DATE}T13:57:00.000Z`);
    expect(sent(notices)).toHaveLength(0);
  });

  it('retries a backed-off nudge once its parking expires, and succeeds', async () => {
    const { svc, notices, notifies } = harness({
      seed: [row({ attempts: 1, nextAttemptAt: `${DATE}T13:55:00Z` })],
      runs: [`u1|${DATE}`],
    });
    // Still parked.
    await svc.sweep(Date.parse(`${DATE}T13:52:00Z`));
    expect(notifies).toHaveLength(0);
    // Parking expired, block still ahead.
    await svc.sweep(Date.parse(`${DATE}T13:56:00Z`));
    expect(notifies).toHaveLength(1);
    expect(sent(notices)).toHaveLength(1);
  });

  it('yields the whole sweep when another replica holds the tick', async () => {
    const { svc, notifies, notices } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
      tick: 'held',
    });
    await svc.sweep(Date.parse(`${DATE}T13:52:00Z`));
    expect(notifies).toHaveLength(0);
    expect(pending(notices)).toHaveLength(1);
  });

  it('PARKS rather than deletes when the prefs read fails', async () => {
    // The blocker this replaced: `catch(() => null)` collapsed "the category
    // is off" and "the database blipped" into the same IRREVERSIBLE delete. A
    // two-second hiccup at 13:50 destroyed the 14:00 nudge with no retry and
    // no log, while every other failure in this file is a retry.
    const { svc, notices, notifies } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
      prefsThrow: true,
    });
    await svc.sweep(Date.parse(`${DATE}T13:52:00Z`));
    expect(notifies).toHaveLength(0);
    // Still owed, not destroyed.
    expect(pending(notices)).toHaveLength(1);
    expect(notices.rows.size).toBe(1);
  });

  it('recovers the parked nudge once the prefs read comes back', async () => {
    const { svc, notices, notifies, notifications } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
      prefsThrow: true,
    });
    await svc.sweep(Date.parse(`${DATE}T13:51:00Z`));
    expect(notifies).toHaveLength(0);
    // The blip passes.
    notifications.getPrefs.mockImplementation(async () => ({
      planBlocks: true,
    }));
    await svc.sweep(Date.parse(`${DATE}T13:57:00Z`));
    expect(notifies).toHaveLength(1);
    expect(sent(notices)).toHaveLength(1);
  });

  it('sweeps ANYWAY when the tick lock is unavailable', async () => {
    // Fail OPEN on infra errors: `setNx` cannot tell "another replica has it"
    // from "Valkey is down", so the old form meant that during a cache outage
    // NO replica swept and every row silently aged past its block. A cache
    // outage must not be able to switch the feature off.
    const { svc, notices, notifies } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
      tick: 'unavailable',
    });
    await svc.sweep(Date.parse(`${DATE}T13:52:00Z`));
    expect(notifies).toHaveLength(1);
    expect(sent(notices)).toHaveLength(1);
  });

  it('backs each row off by its OWN attempts, never the batch maximum', async () => {
    // User A's long-dead token (attempts 4 → a 60-minute park) must not be
    // applied to user B's first failure, whose block starts in ten minutes:
    // B's row would sit parked past its own start, be deleted, and be logged
    // as "expired before delivery" — a line that means the sweep did not run.
    const { svc, notices } = harness({
      seed: [row({ user: 'A', attempts: 4 }), row({ user: 'B', attempts: 0 })],
      runs: [`A|${DATE}`, `B|${DATE}`],
      delivered: 0,
    });
    await svc.sweep(Date.parse(`${DATE}T13:52:00Z`));
    const byUser = new Map(pending(notices).map((r) => [r.user, r]));
    // A: attempts 4 → 5m * 2^4 = 80m, capped at 60m.
    expect(byUser.get('A')?.nextAttemptAt).toBe(`${DATE}T14:52:00.000Z`);
    // B: attempts 0 → 5m, so its 14:00 block is still reachable.
    expect(byUser.get('B')?.nextAttemptAt).toBe(`${DATE}T13:57:00.000Z`);
  });

  it('releases the tick lock even when the sweep throws', async () => {
    const { svc, notices, cache } = harness({ seed: [row()] });
    notices.listDue.mockRejectedValueOnce(new Error('surreal down'));
    await expect(
      svc.sweep(Date.parse(`${DATE}T13:52:00Z`)),
    ).resolves.toBeUndefined();
    expect(cache.del).toHaveBeenCalled();
  });
});

describe('groupByBackoff', () => {
  it('gives each row its own delay, and buckets only genuine ties', () => {
    const rows = [
      row({ uid: 'a', attempts: 0 }),
      row({ uid: 'b', attempts: 0 }),
      row({ uid: 'c', attempts: 3 }),
    ];
    const groups = groupByBackoff(NOW, rows);
    expect(groups).toHaveLength(2);
    const byNext = new Map(groups.map(([next, rs]) => [next, rs.length]));
    expect(byNext.get(new Date(NOW + 5 * 60_000).toISOString())).toBe(2);
    expect(byNext.get(new Date(NOW + 40 * 60_000).toISOString())).toBe(1);
  });

  it('caps the backoff so a dead row cannot park for a day', () => {
    expect(backoffFor(NOW, row({ attempts: 99 }))).toBe(
      new Date(NOW + 60 * 60_000).toISOString(),
    );
  });
});

describe('reconciliation is hooked at the SERVICE, not the controller', () => {
  it('registers itself as a plan-change listener on init', () => {
    // Hooking the controller silently missed every non-HTTP mutation: the chat
    // tools, hangouts, and the social paths all call PlansService directly. A
    // user telling Pendi "cancel the dentist" kept the nudge and was woken for
    // a cancelled appointment the next morning.
    const notices = makeQueue();
    const registered: unknown[] = [];
    const planChanges = { register: (h: unknown) => registered.push(h) };
    const svc = new PlanBlockNotificationsService(
      notices as never,
      { generateForDate: jest.fn() } as never,
      { get: jest.fn() } as never,
      { timezonesForUsers: jest.fn() } as never,
      { getPrefs: jest.fn() } as never,
      { tryAcquireLock: jest.fn() } as never,
      planChanges as never,
    );
    svc.onModuleInit();
    expect(registered).toEqual([svc]);
  });

  it('scheduleChanged re-reconciles every materialized upcoming day', async () => {
    // The standing schedule is where a recurring block's notifyAtStart lives,
    // and a schedule recreate wipes upcoming per-day edits outright.
    const { svc, notices } = harness({
      seed: [row({ date: DATE }), row({ date: '2026-07-21', uid: 'b1' })],
      runs: [`u1|${DATE}`, `u1|2026-07-21`],
      plans: {
        [`u1|${DATE}`]: plan([]),
        [`u1|2026-07-21`]: plan([]),
      },
    });
    await svc.scheduleChanged('u1');
    // Both days rebuilt from a schedule that no longer flags anything.
    expect(notices.rows.size).toBe(0);
  });

  it('scheduleChanged leaves days that were never materialized alone', async () => {
    const { svc, plans } = harness({
      plans: { [DATE]: plan([block({ notifyAtStart: true })]) },
    });
    await svc.scheduleChanged('u1');
    expect(plans.generateForDate).not.toHaveBeenCalled();
  });
});

// ── End to end ───────────────────────────────────────────────────────────────

describe('a flagged block, from morning to nudge', () => {
  it('materializes at wake, waits, then nudges exactly once', async () => {
    const { svc, notices, notifies } = harness({
      plans: { [DATE]: plan([block({ notifyAtStart: true })]) },
    });

    // 07:05 — first sweep after wake. The day is read and the nudge queued.
    await svc.sweep(Date.parse(`${DATE}T07:05:00Z`));
    expect(pending(notices)).toHaveLength(1);
    expect(notifies).toHaveLength(0);

    // Midday — still nothing owed.
    await svc.sweep(Date.parse(`${DATE}T12:00:00Z`));
    expect(notifies).toHaveLength(0);

    // 13:50 — the moment arrives.
    await svc.sweep(Date.parse(`${DATE}T13:50:00Z`));
    expect(notifies).toHaveLength(1);

    // And never again.
    await svc.sweep(Date.parse(`${DATE}T13:55:00Z`));
    expect(notifies).toHaveLength(1);
    expect(sent(notices)).toHaveLength(1);
  });
});
