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
import { instantOfLocal, resolveZone } from '../notifications/local-time';
import {
  PlanBlockNotificationsService,
  desiredNotices,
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
      p,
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
      p,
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
      p,
      z,
      'u1',
      DATE,
      NOW,
    );
    expect(out[0].notifyAt).toBe(`${DATE}T13:30:00.000Z`);
    expect(out[0].leadMin).toBe(30);
  });

  it('resolves the moment against the USER’s zone, not the server’s', () => {
    const tokyo = profile({
      location: { label: 'x', timezone: 'Asia/Tokyo' },
    } as Partial<OnboardingProfile>);
    // 03:00 UTC is noon in Tokyo, so their 14:00 block is still ahead.
    const now = Date.parse(`${DATE}T03:00:00Z`);
    const out = desiredNotices(
      plan([block({ notifyAtStart: true })]),
      tokyo,
      zoneOf(tokyo),
      'u1',
      DATE,
      now,
    );
    // 13:50 in Tokyo is 04:50 UTC — NOT 13:50 UTC.
    expect(out[0].notifyAt).toBe(`${DATE}T04:50:00.000Z`);
    expect(out[0].startLocal).toBe('14:00');
  });

  it('skips a block that has already started', () => {
    // There is nothing to be early for.
    const out = desiredNotices(
      plan([block({ notifyAtStart: true, start: `${DATE}T09:00:00Z` })]),
      p,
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
      p,
      z,
      'u1',
      DATE,
      now,
    );
    expect(out[0].notifyAt).toBe(`${DATE}T13:55:00.000Z`);
  });

  it('holds a nudge that would land inside the user’s sleep', () => {
    // 05:00 start, 10-minute lead → 04:50, well before a 07:00 wake.
    const out = desiredNotices(
      plan([block({ notifyAtStart: true, start: `${DATE}T05:00:00Z` })]),
      p,
      z,
      'u1',
      DATE,
      Date.parse(`${DATE}T02:00:00Z`),
    );
    expect(out).toHaveLength(0);
  });

  it('respects a wake override, so a deliberate early start still nudges', () => {
    // The user moved their morning for this date (the 5am airport run). Their
    // usual 07:00 wake must not silence a block they deliberately planned.
    const out = desiredNotices(
      plan([block({ notifyAtStart: true, start: `${DATE}T05:00:00Z` })], {
        wakeOverride: '04:30',
      }),
      p,
      z,
      'u1',
      DATE,
      Date.parse(`${DATE}T02:00:00Z`),
    );
    expect(out).toHaveLength(1);
    expect(out[0].startLocal).toBe('05:00');
  });

  it('holds entirely without a resolvable zone', () => {
    // A wall clock cannot become an instant, and guessing means a 3am push.
    const out = desiredNotices(
      plan([block({ notifyAtStart: true })]),
      profile({ location: undefined } as Partial<OnboardingProfile>),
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
      p,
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
  tickWon?: boolean;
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
    getPrefs: jest.fn(async () => ({ planBlocks: opts.optedIn ?? true })),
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
    setNx: jest.fn(async () => opts.tickWon ?? true),
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
    del: jest.fn(async () => undefined),
  };
  const svc = new PlanBlockNotificationsService(
    notices as never,
    plans as never,
    profiles as never,
    deviceTokens as never,
    notifications as never,
    cache as never,
  );
  return { svc, notices, notifies, plans, cache, deviceTokens };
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
    await svc.reconcileAfterPlanChange('u1', DATE);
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
    await svc.reconcileAfterPlanChange('u1', DATE);
    expect(notices.rows.size).toBe(0);
  });

  it('deletes the nudge when the block is removed from the day', async () => {
    const { svc, notices } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
      plans: { [DATE]: plan([]) },
    });
    await svc.reconcileAfterPlanChange('u1', DATE);
    expect(notices.rows.size).toBe(0);
  });

  it('follows a retitled block, so the copy never names the old thing', async () => {
    const { svc, notices } = harness({
      seed: [row()],
      runs: [`u1|${DATE}`],
      plans: { [DATE]: plan([block({ notifyAtStart: true, title: 'Piano' })]) },
    });
    await svc.reconcileAfterPlanChange('u1', DATE);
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
    await svc.reconcileAfterPlanChange('u1', DATE);
    expect(pending(notices)).toHaveLength(0);
    expect(sent(notices)).toHaveLength(1);
  });

  it('is a no-op for a day that was never materialized', async () => {
    // Materializing early would burn the once-per-day marker before the
    // morning read of the edited plan.
    const { svc, plans } = harness({
      plans: { [DATE]: plan([block({ notifyAtStart: true })]) },
    });
    await svc.reconcileAfterPlanChange('u1', DATE);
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
      tickWon: false,
    });
    await svc.sweep(Date.parse(`${DATE}T13:52:00Z`));
    expect(notifies).toHaveLength(0);
    expect(pending(notices)).toHaveLength(1);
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
