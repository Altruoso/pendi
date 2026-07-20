import { BadRequestException } from '@nestjs/common';
import type {
  CalendarSourceRepository,
  DeviceTokenRepository,
  ExternalEventRepository,
  ProfileRepository,
} from '@pendi/data';
import type { CalendarSource } from '@pendi/types';
import { CalendarSourcesService } from './calendar-sources.service';

/**
 * The ingest path had no coverage at all: the SSRF work is pinned by
 * `ics-fetch.spec.ts`, but nothing asserted what the settings row ends up
 * CLAIMING after a sync — which is the half a user actually reads. These tests
 * exist mainly to hold the honesty invariant: the stored status must never
 * describe a state the database is not in.
 */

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
    createFor: jest.fn().mockResolvedValue(SOURCE),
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
});
