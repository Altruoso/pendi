import { BadRequestException } from '@nestjs/common';
import type {
  CalendarSourceRepository,
  DeviceTokenRepository,
  ExternalEventRepository,
  ProfileRepository,
} from '@pendi/data';
import type { CalendarSource } from '@pendi/types';
import { CalendarSourcesService } from './calendar-sources.service';
import { fetchIcsText } from './ics-fetch';

// Real SSRF/validation helpers, mocked network — the fetch itself is exercised
// live in ics-fetch.spec.ts; here we only need to feed the sync path a body.
jest.mock('./ics-fetch', () => ({
  ...jest.requireActual('./ics-fetch'),
  fetchIcsText: jest.fn(),
}));
const mockFetch = fetchIcsText as jest.MockedFunction<typeof fetchIcsText>;

/**
 * The ingest path had no coverage at all: the SSRF work is pinned by
 * `ics-fetch.spec.ts`, but nothing asserted what the settings row ends up
 * CLAIMING after a sync — which is the half a user actually reads. These tests
 * exist mainly to hold the honesty invariant: the stored status must never
 * describe a state the database is not in.
 */

/** Every fixture below sits on 2026-07-20, and expansion only keeps what falls
 *  inside `WINDOW_PAST_DAYS`/`WINDOW_FUTURE_DAYS` of the wall clock. Left to the
 *  real clock these tests parse zero events from 2026-08-20 onward — thirty days
 *  after the fixture — and fail for reasons that have nothing to do with the
 *  ingest path they exist to pin. So the clock is pinned two days after the
 *  fixture, which is a lookback the window will always contain. */
const NOW = new Date('2026-07-22T00:00:00.000Z');

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//test//EN',
  'BEGIN:VEVENT',
  'UID:e1@test',
  'DTSTART:20260720T090000Z',
  'DTEND:20260720T100000Z',
  'SUMMARY:Standup',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

const SOURCE: CalendarSource = {
  id: 'src1',
  kind: 'ics_file',
  name: 'Work',
  enabled: true,
  createdAt: '2026-07-01T00:00:00.000Z',
  eventCount: 7,
};

const make = () => {
  const sources = {
    get: jest.fn().mockResolvedValue(SOURCE),
    // Echo the create input (with a generated id) like the real repo, so a
    // timeZone the caller supplied actually reaches ingest via the source.
    createFor: jest
      .fn()
      .mockImplementation(async (_u, data) => ({ id: 'src-new', ...data })),
    patch: jest
      .fn()
      .mockImplementation(async (_u, _id, p) => ({ ...SOURCE, ...p })),
    // Echo the patch back the way the real repo does, so assertions can read
    // what the row would actually claim afterwards.
    stampSync: jest
      .fn()
      .mockImplementation(async (_u, _id, patch) => ({ ...SOURCE, ...patch })),
  } as unknown as jest.Mocked<CalendarSourceRepository>;
  const events = {
    replaceForSource: jest.fn().mockResolvedValue(1),
  } as unknown as jest.Mocked<ExternalEventRepository>;
  const profiles = {
    get: jest.fn().mockResolvedValue(null),
  } as unknown as ProfileRepository;
  const devices = {
    listByUser: jest.fn().mockResolvedValue([]),
  } as unknown as DeviceTokenRepository;
  const svc = new CalendarSourcesService(sources, events, profiles, devices);
  return { svc, sources, events };
};

describe('CalendarSourcesService ingest', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('replaces the whole occurrence set in one atomic call', async () => {
    const { svc, events } = make();

    await svc.importText('u1', { sourceId: 'src1', ics: ICS });

    // The atomicity guarantee lives in the repository, so the service's job is
    // simply never to reintroduce a delete-then-write pair. Asserting the
    // single call is what stops that regression.
    expect(events.replaceForSource).toHaveBeenCalledTimes(1);
    expect(
      (events as unknown as { deleteBySource?: unknown }).deleteBySource,
    ).toBeUndefined();
  });

  it('stamps ok with the parsed count on success', async () => {
    const { svc, sources } = make();

    const res = await svc.importText('u1', { sourceId: 'src1', ics: ICS });

    expect(res.status).toBe('ok');
    expect(res.eventCount).toBe(1);
    const patch = sources.stampSync.mock.calls[0][2];
    expect(patch.lastSyncStatus).toBe('ok');
    expect(patch.eventCount).toBe(1);
    // Empty string, not undefined: SurrealDB MERGE cannot remove a key, so a
    // healed row must actively overwrite the previous failure text.
    expect(patch.lastSyncError).toBe('');
  });

  it('keeps the previous count when the write fails, instead of claiming zero', async () => {
    const { svc, sources, events } = make();
    (events.replaceForSource as jest.Mock).mockRejectedValueOnce(
      new Error('db down'),
    );

    const res = await svc.importText('u1', { sourceId: 'src1', ics: ICS });

    expect(res.status).toBe('error');
    // The transaction rolled back, so the 7 previous occurrences are still
    // there. Reporting 0 would be a fresh lie in the opposite direction from
    // the one the honesty comment was written to prevent.
    expect(res.eventCount).toBe(7);
    const patch = sources.stampSync.mock.calls[0][2];
    expect(patch.lastSyncStatus).toBe('error');
    expect(patch.eventCount).toBeUndefined();
  });

  it('never touches stored events when the calendar cannot be parsed', async () => {
    const { svc, events } = make();

    const res = await svc.importText('u1', {
      sourceId: 'src1',
      ics: 'this is not a calendar',
    });

    expect(res.status).toBe('error');
    expect(events.replaceForSource).not.toHaveBeenCalled();
  });

  it('refuses a file-kind source from the pollable refresh path', async () => {
    const { svc } = make();
    await expect(svc.sync('u1', 'src1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  // The self-heal: a URL source connected before we captured a zone (timeZone
  // null) must correct itself when the user hits refresh from a zone-aware
  // client — the zone is persisted on the row AND applied to this re-expansion,
  // so it is not a delete-and-re-add.
  it('persists and applies the client zone on a manual refresh', async () => {
    const { svc, sources, events } = make();
    const urlSource: CalendarSource = {
      ...SOURCE,
      kind: 'ics_url',
      url: 'https://example.test/cal.ics',
      timeZone: undefined,
    };
    (sources.get as jest.Mock).mockResolvedValue(urlSource);
    mockFetch.mockResolvedValue(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//t//EN',
        'BEGIN:VEVENT',
        'UID:tz@test',
        'DTSTART:20260720T163000Z',
        'DTEND:20260720T173000Z',
        'SUMMARY:Evening',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'),
    );

    const res = await svc.sync('u1', 'src1', 'Asia/Kolkata');

    expect(res?.status).toBe('ok');
    // Persisted, so the background poller (no client) reuses it next round.
    expect(sources.patch).toHaveBeenCalledWith('u1', 'src1', {
      timeZone: 'Asia/Kolkata',
    });
    // Applied to THIS re-expansion: 16:30Z → 22:00 IST, not the UTC wall clock.
    const written = events.replaceForSource.mock.calls[0][2];
    expect(written[0].start).toBe('2026-07-20T22:00:00');
  });

  // The bug this pins: with no client zone, a web user (no device row, an
  // un-geocoded profile city) resolves against the host's UTC, so a 22:00 IST
  // event stores as 16:30 and shows 5.5h early. The client's captured zone must
  // win and reach parseIcs.
  it('resolves ICS times against the client-supplied timezone', async () => {
    const { svc, events } = make();
    const utcEvent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//t//EN',
      'BEGIN:VEVENT',
      'UID:tz@test',
      'DTSTART:20260720T163000Z', // 16:30 UTC == 22:00 Asia/Kolkata
      'DTEND:20260720T173000Z',
      'SUMMARY:Evening',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    await svc.importText('u1', {
      name: 'Personal',
      ics: utcEvent,
      timeZone: 'Asia/Kolkata',
    });

    const written = events.replaceForSource.mock.calls[0][2];
    expect(written[0].start).toBe('2026-07-20T22:00:00');
    expect(written[0].end).toBe('2026-07-20T23:00:00');
  });
});
