import { AvailabilityService } from './availability.service';

/**
 * "When is this person free?" over a REAL day. A planned day is dense: the
 * engine lays blocks down with 20–40 minute seams between them, and those seams
 * are exactly the free time the availability graph is supposed to show. The
 * answer used to be filtered at a 45-minute floor, so an ordinary planned day
 * came back with nothing at all and every surface reading this drew an empty
 * matrix — "nobody free", about a person with three free pockets in the evening.
 */
const block = (date: string, start: string, end: string) => ({
  start: `${date}T${start}:00`,
  end: `${date}T${end}:00`,
});

const DATE = '2026-07-21'; // a Tuesday

/** A dense but ordinary day: work, meals, hobbies, 20–40 minute seams. */
const DENSE_DAY = [
  block(DATE, '07:30', '08:00'),
  block(DATE, '08:00', '08:30'),
  block(DATE, '09:00', '12:30'),
  block(DATE, '12:30', '13:15'),
  block(DATE, '13:15', '17:00'),
  block(DATE, '17:25', '18:10'),
  block(DATE, '18:50', '19:35'),
  block(DATE, '20:00', '20:45'),
  block(DATE, '21:05', '21:30'),
  block(DATE, '22:00', '22:45'),
];

function harness(
  over: { blocks?: typeof DENSE_DAY; windows?: unknown[] } = {},
) {
  return new AvailabilityService(
    {
      get: jest.fn(async () => ({
        wake: '07:00',
        sleep: '23:00',
      })),
    } as never,
    { getFor: jest.fn(async () => over.windows ?? []) } as never,
    {
      generateForDate: jest.fn(async () => ({
        blocks: over.blocks ?? DENSE_DAY,
      })),
    } as never,
  );
}

const clock = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const asClock = (ivs: [number, number][] | null) =>
  (ivs ?? []).map(([s, e]) => `${clock(s)}-${clock(e)}`);

describe('availability from a real day plan', () => {
  it('sees the seams of a densely planned day, not "free nowhere"', async () => {
    const free = await harness().windowedFreeIntervals('u1', DATE);
    expect(asClock(free)).toEqual([
      '07:00-07:30',
      '08:30-09:00',
      '17:00-17:25',
      '18:10-18:50',
      '19:35-20:00',
      '20:45-21:05',
      '21:30-22:00',
      '22:45-23:00', // the tail between the last block and sleep
    ]);
  });

  it('still refuses gaps below one matrix cell (nothing to draw)', async () => {
    const free = await harness({
      blocks: [block(DATE, '07:00', '12:00'), block(DATE, '12:10', '23:00')],
    }).windowedFreeIntervals('u1', DATE);
    expect(asClock(free)).toEqual([]); // a 10-minute seam is not availability
  });

  it('offer-a-slot seeds keep the coarse floor — a slot you could meet in', async () => {
    // Same day, different question: the seams above are 25–40 minutes, so the
    // only offerable gaps are the wider morning ones.
    const gaps = await harness().freeGapsFor('u1', DATE);
    expect(gaps).toEqual([]);
    const roomy = await harness({
      blocks: [block(DATE, '09:00', '12:00'), block(DATE, '14:00', '23:00')],
    }).freeGapsFor('u1', DATE);
    expect(roomy).toEqual([
      { start: '07:00', end: '09:00' },
      { start: '12:00', end: '14:00' },
    ]);
  });

  it('weekly open hours narrow the day without swallowing the pockets inside them', async () => {
    const free = await harness({
      windows: [
        {
          id: 'w',
          kind: 'weekly',
          days: ['MO', 'TU', 'WE', 'TH', 'FR'],
          start: '18:00',
          end: '21:00',
        },
      ],
    }).windowedFreeIntervals('u1', DATE);
    // Only what falls inside 18:00–21:00 — but the 40- and 25-minute pockets
    // there are real free time and must survive the intersection.
    expect(asClock(free)).toEqual([
      '18:10-18:50',
      '19:35-20:00',
      '20:45-21:00',
    ]);
  });

  it('a weekday the open hours never mention reads as closed, not wide open', async () => {
    const free = await harness({
      windows: [
        { id: 'w', kind: 'weekly', days: ['SA'], start: '10:00', end: '18:00' },
      ],
    }).windowedFreeIntervals('u1', DATE); // DATE is a Tuesday
    expect(asClock(free)).toEqual([]);
  });
});
