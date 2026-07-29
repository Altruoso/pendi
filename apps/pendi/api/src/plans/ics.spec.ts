import {
  DayOverride,
  GeneratedDayPlan,
  RecurringBlock,
  ScheduleVersion,
} from '@pendi/types';
import {
  EXTERNAL_BLOCK_UID_PREFIX,
  dayToICS,
  icsRevisionFor,
  scheduleToICS,
} from './ics';

const block = (over: Partial<RecurringBlock> = {}): RecurringBlock =>
  RecurringBlock.parse({
    uid: 'focus-1',
    title: 'Deep work',
    kind: 'work',
    rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    startLocal: '09:00',
    durationMin: 90,
    ...over,
  });

const schedule = (blocks: RecurringBlock[]): ScheduleVersion =>
  ScheduleVersion.parse({
    id: 'sched-1',
    validFrom: '2026-07-20',
    blocks,
    createdAt: '2026-07-20T00:00:00.000Z',
  });

const override = (over: Partial<DayOverride>): DayOverride =>
  DayOverride.parse({
    id: 'ov-1',
    date: '2026-07-22',
    uid: 'focus-1',
    op: 'modify',
    createdAt: '2026-07-20T00:00:00.000Z',
    ...over,
  });

/** VEVENT bodies, so per-event assertions can't be satisfied by another event. */
const vevents = (ics: string): string[] =>
  ics
    .split('BEGIN:VEVENT')
    .slice(1)
    .map((chunk) => chunk.split('END:VEVENT')[0] ?? '');

describe('scheduleToICS', () => {
  it('emits DTSTAMP on every VEVENT (RFC 5545 requires it)', () => {
    const ics = scheduleToICS(schedule([block(), block({ uid: 'walk-1' })]), [
      override({ op: 'exclude', uid: 'walk-1' }),
      override({ id: 'ov-2', op: 'modify', patch: { title: 'Shallow work' } }),
      override({ id: 'ov-3', uid: 'one-off', op: 'add' }),
    ]);
    const events = vevents(ics);
    expect(events).toHaveLength(4); // 2 masters + 1 recurrence override + 1 add
    for (const ev of events) expect(ev).toMatch(/\r?\nDTSTAMP:\d{8}T\d{6}Z/);
  });

  it('advertises a refresh interval for subscribers', () => {
    const ics = scheduleToICS(schedule([block()]));
    expect(ics).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT1H');
    expect(ics).toContain('X-PUBLISHED-TTL:PT1H');
  });

  it('keeps floating local times (no TZID, no VTIMEZONE)', () => {
    const ics = scheduleToICS(schedule([block()]));
    expect(ics).toContain('DTSTART:20260720T090000');
    expect(ics).not.toContain('TZID');
    expect(ics).not.toContain('VTIMEZONE');
  });

  it('carries CATEGORIES onto a RECURRENCE-ID override, not just the master', () => {
    const ics = scheduleToICS(schedule([block({ kind: 'work' })]), [
      override({ patch: { title: 'Shallow work' } }),
    ]);
    const ovEvent = vevents(ics).find((e) => e.includes('RECURRENCE-ID'));
    expect(ovEvent).toBeDefined();
    expect(ovEvent).toContain('CATEGORIES:work');
  });

  it('lets a modify override restate the category when the patch changes kind', () => {
    const ics = scheduleToICS(schedule([block({ kind: 'work' })]), [
      override({ patch: { kind: 'personal' } }),
    ]);
    const ovEvent = vevents(ics).find((e) => e.includes('RECURRENCE-ID'));
    expect(ovEvent).toContain('CATEGORIES:personal');
  });

  it('never publishes blocks imported from an external calendar', () => {
    const imported = block({
      uid: `${EXTERNAL_BLOCK_UID_PREFIX}src1-standup`,
      title: 'Standup (imported)',
    });
    const ics = scheduleToICS(schedule([block(), imported]), [
      // Overrides on an imported block must not leak it back out either.
      override({
        id: 'ov-x',
        uid: imported.uid,
        op: 'modify',
        patch: { title: 'Standup moved' },
      }),
      override({
        id: 'ov-y',
        uid: `${EXTERNAL_BLOCK_UID_PREFIX}src1-lunch`,
        op: 'add',
        patch: { title: 'Imported lunch' },
      }),
    ]);
    expect(ics).not.toContain('Standup');
    expect(ics).not.toContain('Imported lunch');
    expect(ics).not.toContain(EXTERNAL_BLOCK_UID_PREFIX);
    expect(vevents(ics)).toHaveLength(1);
    expect(ics).toContain('Deep work');
  });

  // RFC 5545 §3.8.5.3: DTSTART is itself the first instance of the recurrence
  // set — clients do NOT filter it against BYDAY. Anchoring on validFrom (the
  // day the base schedule happened to be built) therefore publishes a phantom
  // occurrence whenever that day isn't one the rule admits, and no EXDATE can
  // suppress it because Pendi never generates that instance to override.
  describe('DTSTART anchoring', () => {
    const on = (validFrom: string, blocks: RecurringBlock[]): ScheduleVersion =>
      ScheduleVersion.parse({
        id: 'sched-1',
        validFrom,
        blocks,
        createdAt: `${validFrom}T00:00:00.000Z`,
      });

    it('advances a weekday block off a weekend validFrom', () => {
      // 2026-07-19 is a Sunday; the block runs Mon–Fri.
      const ics = scheduleToICS(on('2026-07-19', [block()]));
      expect(ics).toContain('DTSTART:20260720T090000'); // the Monday
      expect(ics).not.toContain('DTSTART:20260719T090000');
    });

    it('leaves validFrom alone when the rule already admits it', () => {
      // 2026-07-20 is a Monday — already a valid instance, so it must not move.
      const ics = scheduleToICS(on('2026-07-20', [block()]));
      expect(ics).toContain('DTSTART:20260720T090000');
    });

    it('advances a weekend block off a weekday validFrom', () => {
      const weekend = block({ rrule: 'FREQ=WEEKLY;BYDAY=SA,SU' });
      // Monday 2026-07-20 → the coming Saturday.
      const ics = scheduleToICS(on('2026-07-20', [weekend]));
      expect(ics).toContain('DTSTART:20260725T090000');
    });

    it('leaves a daily block on validFrom whatever weekday it is', () => {
      const ics = scheduleToICS(
        on('2026-07-19', [block({ rrule: 'FREQ=DAILY' })]),
      );
      expect(ics).toContain('DTSTART:20260719T090000');
    });

    it('still publishes a block whose rule cannot be expanded', () => {
      // Degrading to the raw anchor beats dropping the block out of the feed.
      const ics = scheduleToICS(
        on('2026-07-19', [block({ rrule: 'FREQ=DAILY;COUNT=0' })]),
      );
      expect(vevents(ics)).toHaveLength(1);
      expect(ics).toContain('DTSTART:20260719T090000');
    });
  });
});

describe('dayToICS', () => {
  const plan = (blocks: unknown[]): GeneratedDayPlan =>
    GeneratedDayPlan.parse({
      date: '2026-07-20',
      intro: 'A good day',
      blocks,
    });

  it('emits DTSTAMP on every VEVENT', () => {
    const ics = dayToICS(
      plan([
        {
          id: 'b1',
          uid: 'focus-1',
          title: 'Deep work',
          start: '2026-07-20T09:00:00.000Z',
          end: '2026-07-20T10:30:00.000Z',
        },
      ]),
    );
    for (const ev of vevents(ics))
      expect(ev).toMatch(/\r?\nDTSTAMP:\d{8}T\d{6}Z/);
  });

  it('never publishes blocks imported from an external calendar', () => {
    const ics = dayToICS(
      plan([
        {
          id: 'b1',
          uid: 'focus-1',
          title: 'Deep work',
          start: '2026-07-20T09:00:00.000Z',
          end: '2026-07-20T10:30:00.000Z',
        },
        {
          id: 'b2',
          uid: `${EXTERNAL_BLOCK_UID_PREFIX}src1-standup`,
          title: 'Standup (imported)',
          start: '2026-07-20T11:00:00.000Z',
          end: '2026-07-20T11:15:00.000Z',
        },
      ]),
    );
    expect(vevents(ics)).toHaveLength(1);
    expect(ics).toContain('Deep work');
    expect(ics).not.toContain('Standup');
  });
});

describe('icsRevisionFor', () => {
  const feed = { revision: 4, revisedAt: '2026-08-15T10:00:00.000Z' };

  it('advances across a date boundary with NO write', () => {
    // The failure it exists to stop: a ranged ScheduleVersion reaches its
    // validFrom, so the same UIDs render with different times — but `revision`
    // only moves on writes, so SEQUENCE would not advance and clients that
    // dedupe on (UID, SEQUENCE) discard the update. RFC 5546 §2.1.4.
    const before = icsRevisionFor(feed, '2026-08-31');
    const after = icsRevisionFor(feed, '2026-09-01');
    expect(after.sequence).toBeGreaterThan(before.sequence);
    expect(Date.parse(after.at)).toBeGreaterThan(Date.parse(before.at));
  });

  it('is byte-stable for the same feed on the same day', () => {
    // Without this an ETag can never match and no subscriber ever gets a 304.
    expect(icsRevisionFor(feed, '2026-08-20')).toEqual(
      icsRevisionFor(feed, '2026-08-20'),
    );
  });

  it('advances on a write within the same day', () => {
    const bumped = { revision: 5, revisedAt: '2026-08-20T12:00:00.000Z' };
    expect(icsRevisionFor(bumped, '2026-08-20').sequence).toBeGreaterThan(
      icsRevisionFor(feed, '2026-08-20').sequence,
    );
  });

  it('keeps the write instant when the edit happened today', () => {
    // A same-day edit is more precise than midnight, and still >= midnight.
    const today = { revision: 1, revisedAt: '2026-08-20T09:30:00.000Z' };
    expect(icsRevisionFor(today, '2026-08-20').at).toBe(
      '2026-08-20T09:30:00.000Z',
    );
  });

  it('never goes backwards as days advance', () => {
    const days = ['2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21'];
    const seq = days.map((d) => icsRevisionFor(feed, d).sequence);
    expect(seq).toEqual([...seq].sort((a, b) => a - b));
    expect(new Set(seq).size).toBe(seq.length);
  });

  it('throws on a renderDate that is not YYYY-MM-DD', () => {
    // Silently falling back would drop the ~20,000 day term, i.e. SEQUENCE goes
    // BACKWARDS — the exact failure this function exists to prevent — and would
    // return a raw, possibly non-ISO `at` for a REQUIRED property. The most
    // plausible caller mistake is passing a full ISO datetime, since the
    // implementation appends its own `T00:00:00Z`.
    for (const bad of [
      '',
      'not-a-date',
      '2026-8-5',
      '20260820',
      '2026-08-20T00:00:00.000Z',
    ]) {
      expect(() => icsRevisionFor(feed, bad)).toThrow(/YYYY-MM-DD/);
    }
  });

  it('still returns a valid ISO instant when revisedAt is corrupt', () => {
    // `at` drives DTSTAMP, which RFC 5545 requires — it may never be raw junk.
    const r = icsRevisionFor(
      { revision: 2, revisedAt: 'garbage' },
      '2026-08-20',
    );
    expect(r.at).toBe('2026-08-20T00:00:00.000Z');
    expect(Number.isNaN(Date.parse(r.at))).toBe(false);
  });

  it('stays inside RFC 5545 INTEGER range at the far end of its domain', () => {
    // A vacuous assertion on today's date proves nothing; push the day term to
    // the edge of what a date can express and confirm the sum still fits.
    const r = icsRevisionFor(
      { revision: 1_000_000, revisedAt: feed.revisedAt },
      '9999-12-31',
    );
    expect(r.sequence).toBeGreaterThan(0);
    expect(r.sequence).toBeLessThan(2147483647);
  });

  it('survives a legacy row with revision 0 and an epoch stamp', () => {
    const r = icsRevisionFor(
      { revision: 0, revisedAt: new Date(0).toISOString() },
      '2026-08-20',
    );
    expect(r.at).toBe('2026-08-20T00:00:00.000Z');
    expect(r.sequence).toBeGreaterThan(0);
  });
});
