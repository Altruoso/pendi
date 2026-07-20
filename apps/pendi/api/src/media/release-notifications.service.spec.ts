import type { MediaRelease, OnboardingProfile } from '@pendi/types';
import type { TrackerOfMedia } from '@pendi/data';
import {
  ReleaseNotificationsService,
  buildReleasePush,
  clockToMinutes,
  isInSleepWindow,
  isQuietHours,
  releasedEpisodeNumber,
  sentMarkerKey,
  sweepWindow,
} from './release-notifications.service';

// ── Pure helpers ─────────────────────────────────────────────────────────────

describe('sweepWindow', () => {
  it('spans (now - lookback, now]', () => {
    const now = Date.parse('2026-07-20T12:00:00.000Z');
    const { fromIso, toIso } = sweepWindow(now, 12 * 60 * 60 * 1000);
    expect(fromIso).toBe('2026-07-20T00:00:00.000Z');
    expect(toIso).toBe('2026-07-20T12:00:00.000Z');
  });
});

describe('releasedEpisodeNumber', () => {
  it('parses absolute episode/chapter labels', () => {
    expect(releasedEpisodeNumber('Ep 5')).toBe(5);
    expect(releasedEpisodeNumber('Episode 12')).toBe(12);
    expect(releasedEpisodeNumber('Ch 112')).toBe(112);
    expect(releasedEpisodeNumber('  Ep 7 ')).toBe(7);
  });

  it('returns null for season/episode or release-day labels (never guesses)', () => {
    expect(releasedEpisodeNumber('S1E5')).toBeNull();
    expect(releasedEpisodeNumber('Release')).toBeNull();
    expect(releasedEpisodeNumber('Season finale')).toBeNull();
  });
});

describe('isInSleepWindow', () => {
  it('handles a window that wraps midnight (sleep 23:00, wake 07:00)', () => {
    const wake = clockToMinutes('07:00');
    const sleep = clockToMinutes('23:00');
    expect(isInSleepWindow(clockToMinutes('02:00'), wake, sleep)).toBe(true);
    expect(isInSleepWindow(clockToMinutes('23:30'), wake, sleep)).toBe(true);
    expect(isInSleepWindow(clockToMinutes('12:00'), wake, sleep)).toBe(false);
    expect(isInSleepWindow(clockToMinutes('07:00'), wake, sleep)).toBe(false);
  });

  it('handles a same-day window (night owl: sleep 03:00, wake 11:00)', () => {
    const wake = clockToMinutes('11:00');
    const sleep = clockToMinutes('03:00');
    expect(isInSleepWindow(clockToMinutes('05:00'), wake, sleep)).toBe(true);
    expect(isInSleepWindow(clockToMinutes('23:00'), wake, sleep)).toBe(false);
  });

  it('is never quiet when sleep === wake', () => {
    expect(isInSleepWindow(600, 480, 480)).toBe(false);
  });
});

describe('isQuietHours', () => {
  const at = (utc: string) => Date.parse(utc);
  const profile = (over: Partial<OnboardingProfile>): OnboardingProfile =>
    ({
      wake: '07:00',
      sleep: '23:00',
      location: { label: 'x', timezone: 'UTC' },
      ...over,
    }) as unknown as OnboardingProfile;

  it('defers in the middle of the local night', () => {
    expect(isQuietHours(profile({}), at('2026-07-20T02:00:00Z'))).toBe(true);
  });

  it('sends during the local day', () => {
    expect(isQuietHours(profile({}), at('2026-07-20T12:00:00Z'))).toBe(false);
  });

  it('sends when timezone is absent (cannot locate them in time)', () => {
    const noTz = profile({ location: { label: 'x' } as never });
    expect(isQuietHours(noTz, at('2026-07-20T02:00:00Z'))).toBe(false);
  });
});

describe('buildReleasePush', () => {
  const rel = (over: Partial<MediaRelease>): MediaRelease => ({
    provider: 'anilist',
    externalId: '1',
    kind: 'anime',
    title: 'Frieren',
    label: 'Ep 5',
    releaseAt: '2026-07-20T10:00:00Z',
    ...over,
  });

  it('names the single episode, availability-framed', () => {
    const { title, body } = buildReleasePush([rel({})]);
    expect(title).toBe('Fresh today: Frieren Ep 5');
    expect(body).toBe("It's waiting whenever you want it.");
  });

  it('uses the title alone for a release-day (movie/game) drop', () => {
    const { title } = buildReleasePush([
      rel({ kind: 'movie', title: 'Dune', label: 'Release' }),
    ]);
    expect(title).toBe('Fresh today: Dune');
  });

  it('rolls multiple up into ONE count-led line', () => {
    const { title, body } = buildReleasePush([
      rel({ title: 'Frieren' }),
      rel({ externalId: '2', title: 'One Piece' }),
    ]);
    expect(title).toBe('2 of your shows have something new today');
    expect(body).toBe(
      'Frieren and One Piece are waiting whenever you want them.',
    );
  });

  it('caps the preview list for a big roll-up', () => {
    const { body } = buildReleasePush([
      rel({ externalId: '1', title: 'A' }),
      rel({ externalId: '2', title: 'B' }),
      rel({ externalId: '3', title: 'C' }),
      rel({ externalId: '4', title: 'D' }),
    ]);
    expect(body).toBe('A, B and more are waiting whenever you want them.');
  });

  it('keeps copy free of em dashes and catch-up pressure', () => {
    const all = [
      buildReleasePush([rel({})]),
      buildReleasePush([rel({}), rel({ externalId: '2', title: 'Other' })]),
    ];
    for (const { title, body } of all) {
      expect(`${title} ${body}`).not.toContain('—');
      expect(`${title} ${body}`.toLowerCase()).not.toMatch(
        /behind|catch up|catch-up/,
      );
    }
  });
});

// ── Sweep orchestration ──────────────────────────────────────────────────────

describe('ReleaseNotificationsService.sweep', () => {
  const NOON = Date.parse('2026-07-20T12:00:00Z');

  const rel = (over: Partial<MediaRelease>): MediaRelease => ({
    provider: 'anilist',
    externalId: '1',
    kind: 'anime',
    title: 'Frieren',
    label: 'Ep 5',
    releaseAt: '2026-07-20T10:00:00Z',
    ...over,
  });

  const tracker = (over: Partial<TrackerOfMedia>): TrackerOfMedia => ({
    userId: 'u1',
    watchedEpisodes: [],
    ...over,
  });

  function build(opts: {
    releases?: MediaRelease[];
    trackers?: Map<string, TrackerOfMedia[]>;
    profileFor?: (userId: string) => OnboardingProfile | null;
    sentKeys?: Set<string>;
    tickWon?: boolean;
  }) {
    const sent = opts.sentKeys ?? new Set<string>();
    const marked: string[] = [];
    const notifies: Array<{
      userId: string;
      payload: unknown;
      category: string;
    }> = [];
    const releases = {
      inRange: jest.fn(async () => opts.releases ?? []),
    };
    const tracked = {
      usersTracking: jest.fn(async () => opts.trackers ?? new Map()),
    };
    const profiles = {
      get: jest.fn(async (userId: string) =>
        opts.profileFor ? opts.profileFor(userId) : null,
      ),
    };
    const notifications = {
      notifyUser: jest.fn(
        async (userId: string, payload: unknown, category: string) => {
          notifies.push({ userId, payload, category });
        },
      ),
    };
    const cache = {
      setNx: jest.fn(async () => opts.tickWon ?? true),
      get: jest.fn(async (key: string) => (sent.has(key) ? '1' : null)),
      set: jest.fn(async (key: string) => {
        marked.push(key);
      }),
    };
    const svc = new ReleaseNotificationsService(
      releases as never,
      tracked as never,
      profiles as never,
      notifications as never,
      cache as never,
    );
    return { svc, notifies, marked, releases, tracked, cache };
  }

  it('does nothing when it loses the cross-replica tick lock', async () => {
    const { svc, releases, notifies } = build({ tickWon: false });
    await svc.sweep(NOON);
    expect(releases.inRange).not.toHaveBeenCalled();
    expect(notifies).toHaveLength(0);
  });

  it('notifies a tracking user once and marks the send durably', async () => {
    const r = rel({});
    const { svc, notifies, marked } = build({
      releases: [r],
      trackers: new Map([['anilist:1', [tracker({})]]]),
    });
    await svc.sweep(NOON);
    expect(notifies).toHaveLength(1);
    expect(notifies[0].userId).toBe('u1');
    expect(notifies[0].category).toBe('mediaReleases');
    expect(marked).toContain(sentMarkerKey('u1', r));
  });

  it('skips a release already marked sent (durable dedupe)', async () => {
    const r = rel({});
    const { svc, notifies } = build({
      releases: [r],
      trackers: new Map([['anilist:1', [tracker({})]]]),
      sentKeys: new Set([sentMarkerKey('u1', r)]),
    });
    await svc.sweep(NOON);
    expect(notifies).toHaveLength(0);
  });

  it('skips a user who has completed the title', async () => {
    const { svc, notifies } = build({
      releases: [rel({})],
      trackers: new Map([
        ['anilist:1', [tracker({ completedAt: '2026-07-01T00:00:00Z' })]],
      ]),
    });
    await svc.sweep(NOON);
    expect(notifies).toHaveLength(0);
  });

  it('skips a user who has already watched the released episode', async () => {
    const { svc, notifies } = build({
      releases: [rel({ label: 'Ep 5' })],
      trackers: new Map([
        ['anilist:1', [tracker({ watchedEpisodes: [4, 5] })]],
      ]),
    });
    await svc.sweep(NOON);
    expect(notifies).toHaveLength(0);
  });

  it('batches every fresh release for a user into ONE push', async () => {
    const { svc, notifies, marked } = build({
      releases: [
        rel({ provider: 'anilist', externalId: '1', title: 'Frieren' }),
        rel({
          provider: 'tvmaze',
          externalId: '9',
          title: 'Severance',
          label: 'S2E1',
        }),
      ],
      trackers: new Map([
        ['anilist:1', [tracker({ userId: 'u1' })]],
        ['tvmaze:9', [tracker({ userId: 'u1' })]],
      ]),
    });
    await svc.sweep(NOON);
    expect(notifies).toHaveLength(1);
    const payload = notifies[0].payload as { title: string; data: unknown };
    expect(payload.title).toBe('2 of your shows have something new today');
    expect(payload.data).toMatchObject({
      kind: 'mediaRelease',
      collapseKey: 'media-releases',
    });
    expect(marked).toHaveLength(2); // both releases marked for the user
  });

  it('defers a user in quiet hours without marking anything', async () => {
    const quietProfile = {
      wake: '07:00',
      sleep: '23:00',
      location: { label: 'x', timezone: 'UTC' },
    } as unknown as OnboardingProfile;
    const NIGHT = Date.parse('2026-07-20T02:00:00Z'); // 02:00 UTC → asleep
    const { svc, notifies, marked } = build({
      releases: [rel({})],
      trackers: new Map([['anilist:1', [tracker({})]]]),
      profileFor: () => quietProfile,
    });
    await svc.sweep(NIGHT);
    expect(notifies).toHaveLength(0);
    expect(marked).toHaveLength(0); // re-appears next sweep, once awake
  });
});
