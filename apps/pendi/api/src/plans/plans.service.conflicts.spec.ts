import type {
  ExternalEvent,
  GeneratedDayPlan,
  OnboardingProfile,
  PlanConflict,
  PlanConflictDecision,
  PlanConflictResolution,
} from '@pendi/types';
import { planConflictId } from '@pendi/types';

// The engine stays REAL — the day is genuinely expanded — with only the import
// pass wrapped, so the provenance the service hands it can be asserted at the
// boundary it crosses. A hand-rolled fake engine would keep passing while the
// real call site drifted, which is the one thing these tests exist to catch.
jest.mock('@pendi/engine', () => {
  const actual = jest.requireActual('@pendi/engine');
  return {
    ...actual,
    externalEventAnchors: jest.fn(actual.externalEventAnchors),
  };
});

import * as engine from '@pendi/engine';
import { PlansService } from './plans.service';

// ONE spy for both paths, deliberately. `externalEventAnchors` is the single
// door to reconciliation, provenance and the ceiling note; if a path ever went
// back through the thinner `externalEventOverrides` wrapper this spy would stop
// seeing it, and the assertion below would fail rather than quietly pass.
const anchorsSpy = engine.externalEventAnchors as unknown as jest.Mock;

/** The options object the service handed the import pass. */
interface ImportOpts {
  sourceNames: ReadonlyMap<string, string>;
  enabledSourceIds: ReadonlySet<string>;
}
const lastImportOpts = (): ImportOpts =>
  anchorsSpy.mock.calls.at(-1)?.[1] as ImportOpts;

const DATE = '2026-06-09'; // a Tuesday

const profile: OnboardingProfile = {
  name: 'Sam',
  age: 30,
  sex: 'female',
  wake: '07:00',
  sleep: '23:00',
  amenities: [],
  commitments: [],
  goals: [],
  location: { label: 'Berlin' },
  essentials: {},
};

const event = (over: Partial<ExternalEvent> = {}): ExternalEvent => ({
  id: 'src-1:e1',
  sourceId: 'src-1',
  uid: 'e1',
  title: 'Dentist',
  start: `${DATE}T14:00`,
  end: `${DATE}T15:00`,
  allDay: false,
  date: DATE,
  ...over,
});

const decision = (
  key: string,
  resolution: PlanConflictResolution,
): PlanConflictDecision => ({
  key,
  resolution,
  createdAt: new Date(0).toISOString(),
});

const conflict = (uids: [string, string]): PlanConflict => ({
  id: planConflictId('double_booked', uids),
  kind: 'double_booked',
  blockUids: [...uids].sort(),
  overlapStartMin: 840,
  overlapEndMin: 900,
});

const planWith = (over: Partial<GeneratedDayPlan> = {}): GeneratedDayPlan =>
  ({
    date: DATE,
    intro: '',
    targetEvents: 7,
    energyCurve: [],
    blocks: [],
    conflictNotes: [],
    cutoffs: [],
    ...over,
  }) as GeneratedDayPlan;

/**
 * A `PlansService` wired with just enough repository to expand one real day.
 * Constructed positionally, like `plans.service.overrides.spec.ts`: the indices
 * below track the constructor, and `conflictDecisions` is deliberately last
 * there so adding it could not re-aim what that older spec pins.
 */
function serviceWith(
  opts: {
    events?: ExternalEvent[];
    sources?: { id: string; name: string; enabled?: boolean }[];
    decisions?: PlanConflictDecision[];
    decisionsFail?: boolean;
  } = {},
) {
  const conflictDecisions = {
    byUser: jest.fn(async () => {
      if (opts.decisionsFail) throw new Error('decision store unreachable');
      return opts.decisions ?? [];
    }),
  };
  const deps: unknown[] = new Array(20).fill(undefined);
  deps[0] = { kind: 'heuristic', refine: async (p: unknown) => p };
  deps[1] = { forLocationOnDate: jest.fn(async () => undefined) };
  deps[2] = { get: jest.fn(async () => profile) };
  deps[3] = {
    listByUser: jest.fn(async () => []),
    append: jest.fn(async () => {}),
  };
  deps[4] = {
    byDate: jest.fn(async () => []),
    byRange: jest.fn(async () => []),
  };
  deps[5] = { forUser: jest.fn(async () => []) };
  deps[6] = { get: jest.fn(async () => null) };
  deps[7] = { get: jest.fn(async () => null) };
  deps[8] = { listByUser: jest.fn(async () => []) };
  deps[9] = { listByUser: jest.fn(async () => []) };
  deps[10] = { listByUser: jest.fn(async () => []) };
  deps[11] = { listByUser: jest.fn(async () => []) };
  deps[12] = { byRange: jest.fn(async () => []) };
  deps[13] = {
    byUserAndDate: jest.fn(async () => opts.events ?? []),
    byUserAndDateRange: jest.fn(async () => opts.events ?? []),
  };
  deps[14] = { listByUser: jest.fn(async () => opts.sources ?? []) };
  deps[15] = {
    getJson: jest.fn(async () => null),
    setJson: jest.fn(async () => {}),
  };
  deps[16] = { availabilityChanged: jest.fn() };
  deps[17] = { dayChanged: jest.fn() };
  deps[18] = { isAiEntitled: jest.fn(async () => false) };
  deps[19] = conflictDecisions;
  const service = new (
    PlansService as unknown as new (
      ...args: unknown[]
    ) => PlansService
  )(...deps);
  return { service, conflictDecisions };
}

/**
 * Run one day through the service's own suppression step.
 *
 * Deliberately independent of whatever produced the clashes: the rule "an
 * answered clash stops being raised" belongs to this layer, and pinning it
 * through a full generation would make it fail for reasons that have nothing to
 * do with it.
 */
const filter = (
  service: PlansService,
  conflicts: PlanConflict[] | undefined,
): Promise<GeneratedDayPlan> =>
  (
    service as unknown as {
      hideSettledConflicts: (
        u: string,
        p: GeneratedDayPlan,
      ) => Promise<GeneratedDayPlan>;
    }
  ).hideSettledConflicts('u1', planWith(conflicts ? { conflicts } : {}));

beforeEach(() => anchorsSpy.mockClear());

describe('a settled clash is not raised again', () => {
  const clash = conflict(['commit-work-0', 'extcal-src1-e1']);

  it.each<PlanConflictResolution>([
    'accepted',
    'distinct',
    'merged',
  ])('a %s decision stops the asking — all three are permanent answers about the pair', async (resolution) => {
    const { service } = serviceWith({
      decisions: [decision(clash.id, resolution)],
    });
    expect((await filter(service, [clash])).conflicts).toEqual([]);
  });

  it('a decision about a DIFFERENT clash leaves this one alone', async () => {
    const other = conflict(['goal-run', 'goal-read']);
    const { service } = serviceWith({
      decisions: [decision(other.id, 'accepted')],
    });
    expect((await filter(service, [clash])).conflicts).toEqual([clash]);
  });

  it('same uids, different KIND is a different clash and still asks', async () => {
    // `planConflictId` keys on kind as well as uids, so a stored key cannot
    // leak across kinds. The engine already makes `suspected_duplicate`
    // suppress `double_booked` for a pair, so one pair asks one question — this
    // pins that the SUPPRESSION side agrees, and never widens a decision about
    // one kind into an answer about another.
    const { service } = serviceWith({
      decisions: [
        decision(
          planConflictId('suspected_duplicate', clash.blockUids),
          'distinct',
        ),
      ],
    });
    expect((await filter(service, [clash])).conflicts).toEqual([clash]);
  });

  it('suppresses only the answered clash out of several', async () => {
    const other = conflict(['goal-run', 'goal-read']);
    const { service } = serviceWith({
      decisions: [decision(clash.id, 'accepted')],
    });
    expect((await filter(service, [clash, other])).conflicts).toEqual([other]);
  });

  it('never touches the day — a decision settles a question, not a plan', async () => {
    // The load-bearing one. Pendi never moves what it does not own: answering
    // a clash may not move, fold or drop either block.
    const { service } = serviceWith({
      decisions: [decision(clash.id, 'merged')],
    });
    const plan = planWith({
      blocks: [
        { id: 'b1', uid: 'extcal-src1-e1' },
      ] as GeneratedDayPlan['blocks'],
      conflictNotes: ['a note'],
      conflicts: [clash],
    });
    const out = await (
      service as unknown as {
        hideSettledConflicts: (
          u: string,
          p: GeneratedDayPlan,
        ) => Promise<GeneratedDayPlan>;
      }
    ).hideSettledConflicts('u1', plan);
    expect(out.blocks).toBe(plan.blocks);
    expect(out.conflictNotes).toBe(plan.conflictNotes);
  });

  it('absent stays absent — "the pass did not run" is not "no conflicts"', async () => {
    const { service, conflictDecisions } = serviceWith({
      decisions: [decision(clash.id, 'accepted')],
    });
    expect((await filter(service, undefined)).conflicts).toBeUndefined();
    // …and no pointless read for a day with nothing to filter.
    expect(conflictDecisions.byUser).not.toHaveBeenCalled();
  });

  it('a failed decisions read suppresses nothing rather than hiding a clash', async () => {
    // Being asked again about something you settled is a nuisance; never being
    // shown a real clash is a missed appointment.
    const { service } = serviceWith({ decisionsFail: true });
    expect((await filter(service, [clash])).conflicts).toEqual([clash]);
  });
});

describe('calendar provenance reaches the import pass', () => {
  it('hands each enabled source id the name the user gave it', async () => {
    const { service } = serviceWith({
      events: [event()],
      sources: [
        { id: 'src-1', name: 'Work', enabled: true },
        { id: 'src-2', name: 'Family', enabled: true },
      ],
    });
    await service.generateForDate('u1', DATE);
    expect(anchorsSpy).toHaveBeenCalled();
    const opts = lastImportOpts();
    expect(opts.sourceNames.get('src-1')).toBe('Work');
    expect(opts.sourceNames.get('src-2')).toBe('Family');
  });

  it('a disabled source is absent from BOTH the gate and the names', async () => {
    // One read builds both, so they cannot disagree: a name for a source the
    // gate already dropped would label a block that is not on the day.
    const { service } = serviceWith({
      events: [event()],
      sources: [
        { id: 'src-1', name: 'Work', enabled: true },
        { id: 'src-2', name: 'Old job', enabled: false },
      ],
    });
    await service.generateForDate('u1', DATE);
    const opts = lastImportOpts();
    expect([...opts.enabledSourceIds]).toEqual(['src-1']);
    expect(opts.sourceNames.has('src-2')).toBe(false);
    expect([...opts.sourceNames.keys()]).toEqual([...opts.enabledSourceIds]);
  });

  it('the name reaches the BLOCK, which is the whole visible point', async () => {
    // The spies above prove the service handed the labels over; this proves
    // they survive the trip and come out on the timeline. Without it a day
    // reads "Calendar" for every imported block — correct, useless, and
    // indistinguishable from working.
    const { service } = serviceWith({
      events: [event()],
      sources: [{ id: 'src-1', name: 'Work', enabled: true }],
    });
    const plan = await service.generateForDate('u1', DATE);
    const imported = plan.blocks.find((b) => b.uid.startsWith('extcal-'));
    expect(imported?.origin?.sources.map((s) => s.name)).toEqual(['Work']);
  });

  it('no anchored block can ever read as the unnamed fallback', async () => {
    // The engine falls back to `UNNAMED_CALENDAR_SOURCE` for an id it was given
    // no name for. That fallback is UNREACHABLE from this service by
    // construction — one `CalendarSource` read builds the gate and the labels
    // together, so an id that survives the gate always has a name — and this
    // pins the construction rather than the fallback. An event whose source is
    // not in the enabled set does not get relabelled; it does not anchor the day
    // at all, which is what the Life-tab toggle promises.
    const { service } = serviceWith({
      events: [
        event({ sourceId: 'src-1' }),
        event({ id: 'x', sourceId: 'gone', uid: 'e2' }),
      ],
      sources: [{ id: 'src-1', name: 'Work', enabled: true }],
    });
    const plan = await service.generateForDate('u1', DATE);
    const imported = plan.blocks.filter((b) => b.uid.startsWith('extcal-'));
    expect(imported).toHaveLength(1);
    expect(
      imported.flatMap((b) => b.origin?.sources.map((s) => s.name) ?? []),
    ).not.toContain(engine.UNNAMED_CALENDAR_SOURCE);
  });

  it('the balance range path carries the same names', async () => {
    // The history lens injects the same imported time; if it saw different
    // provenance it would describe a different week than the days it summarizes.
    const { service } = serviceWith({
      events: [event()],
      sources: [{ id: 'src-1', name: 'Work', enabled: true }],
    });
    await service.balanceHistory('u1', DATE, DATE);
    expect(anchorsSpy).toHaveBeenCalled();
    expect(lastImportOpts().sourceNames.get('src-1')).toBe('Work');
  });
});
