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

/**
 * RFC 5545 §3.1 folds lines longer than 75 octets onto a continuation starting
 * with a space. Unfold before parsing property names, or a folded property reads
 * as a nameless fragment and slips past an allow-list check.
 */
const unfold = (ics: string): string => ics.replace(/\r?\n[ \t]/g, '');

const contentLines = (body: string): string[] =>
  body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** The property name of a content line, lowercased (`DTSTART;VALUE=…:` → `dtstart`). */
const propName = (line: string): string =>
  (line.split(/[;:]/)[0] ?? '').toLowerCase();

const propNames = (body: string): string[] => contentLines(body).map(propName);

/** Every whole content line for one property, in document order. */
const valuesOf = (body: string, name: string): string[] =>
  contentLines(body).filter((l) => propName(l) === name);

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

describe('scheduleToICS — busy mode', () => {
  /**
   * The allow-list, RESTATED here rather than imported from `ics.ts`.
   *
   * A test that imports the list it is checking asserts nothing: widen the list
   * in the source and the test widens with it, silently. Written out here, the
   * two have to be changed together, which is exactly the moment somebody has to
   * decide whether a new property belongs in a public feed.
   */
  const ALLOWED = new Set([
    'uid',
    'dtstamp',
    'dtstart',
    'dtend',
    'duration',
    'rrule',
    'rdate',
    'exdate',
    'recurrence-id',
    'sequence',
    'last-modified',
    // Written BY the redactor.
    'summary',
    'transp',
  ]);

  const busy = { detail: 'busy', uidSalt: 'salt-a' } as const;

  /** Every shape of event the renderer can emit, in one document. */
  const richSchedule = () =>
    schedule([
      block(),
      block({ uid: 'walk-1', title: 'Evening walk', kind: 'personal' }),
      block({
        uid: 'goal-therapy-tuesdays',
        title: 'Therapy with Dr. Lin',
        kind: 'personal',
        rrule: 'FREQ=WEEKLY;BYDAY=TU',
        startLocal: '17:00',
        durationMin: 60,
        recommendation: 'Bring the notebook',
      }),
      block({
        uid: `${EXTERNAL_BLOCK_UID_PREFIX}src1-standup`,
        title: 'Standup (imported)',
      }),
    ]);

  const richOverrides = (): DayOverride[] => [
    override({ id: 'ov-skip', op: 'exclude', uid: 'walk-1' }),
    override({
      id: 'ov-mod',
      op: 'modify',
      patch: { title: 'Shallow work', recommendation: 'Inbox zero' },
    }),
    override({
      id: 'ov-add',
      op: 'add',
      uid: 'one-off-dentist',
      patch: {
        title: 'Dentist',
        recommendation: 'Floss first',
        kind: 'personal',
        startLocal: '08:00',
        durationMin: 30,
      },
    }),
  ];

  it('emits NOTHING outside the allow-list, on any shape of event', () => {
    // The load-bearing test of the whole feature. It fails the moment somebody
    // adds a property to the full renderer without deciding whether a
    // world-readable feed may carry it — which is the only way this leaks.
    const ics = unfold(
      scheduleToICS(richSchedule(), richOverrides(), {
        ...busy,
        revision: { at: '2026-08-20T10:00:00.000Z', sequence: 20_321 },
      }),
    );
    const events = vevents(ics);
    expect(events.length).toBeGreaterThan(2);
    const seen = new Set(events.flatMap(propNames));
    expect([...seen].filter((n) => !ALLOWED.has(n))).toEqual([]);
  });

  it('does not assert a STATUS it has no business asserting', () => {
    // Free/busy keys off TRANSP. CONFIRMED would claim a commitment level a
    // Pendi block does not have; TENTATIVE invites clients to render the block
    // as not-really-busy, which defeats the point of a busy feed.
    const ics = scheduleToICS(richSchedule(), richOverrides(), busy);
    expect(ics).not.toContain('STATUS');
    for (const ev of vevents(unfold(ics)))
      expect(valuesOf(ev, 'transp')).toEqual(['TRANSP:OPAQUE']);
  });

  it('is the SAME calendar as the full render, times and recurrence intact', () => {
    // One renderer, two detail levels: busy is a post-pass over the identical
    // document, so the hard-won recurrence machinery cannot drift between them.
    const s = richSchedule();
    const o = richOverrides();
    const full = vevents(unfold(scheduleToICS(s, o)));
    const redacted = vevents(unfold(scheduleToICS(s, o, busy)));

    expect(redacted).toHaveLength(full.length);
    const timing = ['dtstart', 'duration', 'rrule', 'exdate', 'recurrence-id'];
    // Guard against a vacuous pass: the fixture must really produce each of
    // these. DTEND is compared below without a presence guard because
    // `scheduleToICS` always states length as DURATION.
    for (const name of timing)
      expect(full.flatMap((ev) => valuesOf(ev, name))).not.toHaveLength(0);
    for (const name of [...timing, 'dtend'])
      for (let i = 0; i < full.length; i++)
        expect(valuesOf(redacted[i] ?? '', name)).toEqual(
          valuesOf(full[i] ?? '', name),
        );
  });

  it('says when, and nothing else', () => {
    const ics = scheduleToICS(richSchedule(), richOverrides(), busy);
    expect(ics).not.toContain('DESCRIPTION');
    expect(ics).not.toContain('CATEGORIES');
    for (const ev of vevents(unfold(ics)))
      expect(valuesOf(ev, 'summary')).toEqual(['SUMMARY:Busy']);
    // An `add` override is the one event built from override data alone — its
    // title, note and kind must be as absent as a block's.
    for (const leak of [
      'Deep work',
      'Evening walk',
      'Therapy',
      'Bring the notebook',
      'Shallow work',
      'Inbox zero',
      'Dentist',
      'Floss first',
      'personal',
      'work',
    ])
      expect(ics).not.toContain(leak);
  });

  it('names the calendar so SUMMARY can stay terse', () => {
    expect(scheduleToICS(richSchedule(), [], busy)).toContain(
      'X-WR-CALNAME:Pendi — Busy',
    );
    expect(scheduleToICS(richSchedule(), [])).toContain('X-WR-CALNAME:Pendi');
  });

  it('still excludes imported blocks, and so under-reports busy time', () => {
    // Deliberate, and the settings copy has to say so: republishing a third
    // party's meeting times to a world-readable URL is a disclosure Pendi has no
    // consent for, and dropping the filter reopens the import/export echo loop.
    const s = schedule([
      block(),
      block({
        uid: `${EXTERNAL_BLOCK_UID_PREFIX}src1-standup`,
        title: 'Standup (imported)',
      }),
    ]);
    const ics = scheduleToICS(
      s,
      [
        override({
          id: 'ov-ext',
          uid: `${EXTERNAL_BLOCK_UID_PREFIX}src1-lunch`,
          op: 'add',
          patch: { title: 'Imported lunch' },
        }),
      ],
      busy,
    );
    expect(vevents(ics)).toHaveLength(1);
    expect(ics).not.toContain(EXTERNAL_BLOCK_UID_PREFIX);
  });

  describe('opaque uids', () => {
    // Block uids encode user labels — the engine builds `goal-<slug(label)>`
    // and `commit-<slug(label)>` — so a raw uid on a public feed publishes the
    // label and defeats the entire feature.
    const labelled = () =>
      schedule([
        block({
          uid: 'goal-therapy-tuesdays',
          title: 'Therapy with Dr. Lin',
          rrule: 'FREQ=WEEKLY;BYDAY=TU',
          startLocal: '17:00',
        }),
      ]);
    const uidsIn = (ics: string): string[] =>
      vevents(unfold(ics)).flatMap((ev) => valuesOf(ev, 'uid'));

    it('publishes no trace of the label the uid encodes', () => {
      const ics = scheduleToICS(labelled(), [], busy);
      expect(ics.toLowerCase()).not.toContain('therapy');
      expect(uidsIn(ics)).toEqual([
        expect.stringMatching(/^UID:busy-[0-9a-f]{32}@pendi\.io$/),
      ]);
    });

    it('is stable across renders under the same salt', () => {
      // An unstable uid makes every poll look like a brand-new event, so the
      // subscriber's calendar fills with duplicates instead of updating.
      expect(uidsIn(scheduleToICS(labelled(), [], busy))).toEqual(
        uidsIn(scheduleToICS(labelled(), [], busy)),
      );
    });

    it('is uncorrelatable between feeds with different salts', () => {
      expect(uidsIn(scheduleToICS(labelled(), [], busy))).not.toEqual(
        uidsIn(
          scheduleToICS(labelled(), [], { detail: 'busy', uidSalt: 'salt-b' }),
        ),
      );
    });

    it('keeps a RECURRENCE-ID override on its master uid', () => {
      // Hashing the rendered uid, which master and override share by
      // construction, is what keeps the two linked as one series — hash them
      // apart and the override renders as an unrelated stray event.
      const ics = unfold(
        scheduleToICS(
          labelled(),
          [
            override({
              uid: 'goal-therapy-tuesdays',
              date: '2026-07-28',
              patch: { startLocal: '18:00' },
            }),
          ],
          busy,
        ),
      );
      const events = vevents(ics);
      expect(events).toHaveLength(2);
      const master = events.find((e) => !e.includes('RECURRENCE-ID')) ?? '';
      const ov = events.find((e) => e.includes('RECURRENCE-ID')) ?? '';
      expect(valuesOf(ov, 'uid')).toEqual(valuesOf(master, 'uid'));
      expect(valuesOf(master, 'uid')[0]).toMatch(/^UID:busy-[0-9a-f]{32}@/);
    });
  });
});

describe('scheduleToICS — revision stamping', () => {
  const rev = { at: '2026-08-20T10:00:00.000Z', sequence: 20_321 };
  const fixture = () => schedule([block(), block({ uid: 'walk-1' })]);
  const withRev = (sequence = rev.sequence, at = rev.at) =>
    scheduleToICS(fixture(), [override({ patch: { title: 'Shallow work' } })], {
      revision: { at, sequence },
    });

  it('renders byte-identically twice at the same revision', () => {
    // The whole reason the option exists: an ETag over the body can only match
    // if the body is stable, and `new Date()` per render makes a conditional GET
    // impossible in principle.
    expect(withRev()).toBe(withRev());
  });

  it('changes when the revision instant moves', () => {
    expect(withRev(rev.sequence, '2026-08-21T10:00:00.000Z')).not.toBe(
      withRev(),
    );
  });

  it('stamps DTSTAMP, LAST-MODIFIED and SEQUENCE on every VEVENT', () => {
    const events = vevents(unfold(withRev()));
    expect(events.length).toBeGreaterThan(1);
    for (const ev of events) {
      expect(valuesOf(ev, 'dtstamp')).toEqual(['DTSTAMP:20260820T100000Z']);
      expect(valuesOf(ev, 'last-modified')).toEqual([
        'LAST-MODIFIED:20260820T100000Z',
      ]);
      expect(valuesOf(ev, 'sequence')).toEqual(['SEQUENCE:20321']);
    }
  });

  it('clamps SEQUENCE into the RFC 5545 INTEGER range', () => {
    // §3.8.7.4 types it INTEGER; a value outside signed 32-bit is a parse error
    // for strict clients, and a negative one is nonsense for a counter.
    const seqOf = (n: number) =>
      valuesOf(vevents(unfold(withRev(n)))[0] ?? '', 'sequence');
    expect(seqOf(-5)).toEqual(['SEQUENCE:0']);
    expect(seqOf(2_147_483_648)).toEqual(['SEQUENCE:2147483647']);
    expect(seqOf(7.9)).toEqual(['SEQUENCE:7']);
    expect(seqOf(Number.NaN)).toEqual(['SEQUENCE:0']);
  });

  it('falls back to the render clock when there is no revision', () => {
    const ics = scheduleToICS(fixture());
    expect(ics).toMatch(/\r?\nDTSTAMP:\d{8}T\d{6}Z/);
    expect(ics).not.toContain('LAST-MODIFIED');
    expect(ics).not.toContain('SEQUENCE');
  });

  it('degrades to the render clock rather than emit a junk DTSTAMP', () => {
    // DTSTAMP is REQUIRED, so an unparseable `at` may not become the value.
    const ics = scheduleToICS(fixture(), [], {
      revision: { at: 'garbage', sequence: 3 },
    });
    for (const ev of vevents(unfold(ics))) {
      expect(valuesOf(ev, 'dtstamp')[0]).toMatch(/^DTSTAMP:\d{8}T\d{6}Z$/);
      expect(valuesOf(ev, 'sequence')).toEqual(['SEQUENCE:3']);
    }
  });

  it('stamps a busy render the same way', () => {
    const ics = unfold(
      scheduleToICS(fixture(), [], {
        detail: 'busy',
        uidSalt: 'salt-a',
        revision: rev,
      }),
    );
    for (const ev of vevents(ics)) {
      expect(valuesOf(ev, 'sequence')).toEqual(['SEQUENCE:20321']);
      expect(valuesOf(ev, 'last-modified')).toEqual([
        'LAST-MODIFIED:20260820T100000Z',
      ]);
    }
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
