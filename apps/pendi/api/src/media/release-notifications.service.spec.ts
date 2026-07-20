import type { ReleaseNoticeInput, ReleaseNoticeRow } from '@pendi/data';
import type { MediaRelease, OnboardingProfile } from '@pendi/types';
import {
  ReleaseNotificationsService,
  buildReleasePush,
  clockToMinutes,
  isImpreciseReleaseDate,
  isInWakingBand,
  isSendableNow,
  localClock,
  releaseKeyOf,
  releasedEpisodeNumber,
  resolveZone,
  sweepWindow,
} from './release-notifications.service';

const NOON_UTC = Date.parse('2026-07-20T12:00:00Z');

const rel = (over: Partial<MediaRelease> = {}): MediaRelease => ({
  provider: 'anilist',
  externalId: '1',
  kind: 'anime',
  title: 'Frieren',
  label: 'Ep 5',
  releaseAt: '2026-07-20T10:00:00Z',
  ...over,
});

// ── Release identity ─────────────────────────────────────────────────────────

describe('releasedEpisodeNumber', () => {
  it('parses absolute episode/chapter labels', () => {
    expect(releasedEpisodeNumber('Ep 5')).toBe(5);
    expect(releasedEpisodeNumber('Episode 12')).toBe(12);
    expect(releasedEpisodeNumber('Ch 112')).toBe(112);
  });

  it('parses the season/episode form TMDB and TVmaze emit', () => {
    // Previously inert for the primary TV providers, so bingers got re-notified.
    expect(releasedEpisodeNumber('S1E5')).toBe(5);
    expect(releasedEpisodeNumber('S2E1')).toBe(1);
    expect(releasedEpisodeNumber('S10E24')).toBe(24);
  });

  it('returns null for release-day labels', () => {
    expect(releasedEpisodeNumber('Release')).toBeNull();
    expect(releasedEpisodeNumber('Release (Dec 4, 2026)')).toBeNull();
  });
});

describe('releaseKeyOf', () => {
  it('keys episodes on their number, not the human label', () => {
    expect(releaseKeyOf({ title: 'F', label: 'Ep 5' })).toBe('ep:5');
    expect(releaseKeyOf({ title: 'F', label: 'S1E5' })).toBe('s1e5');
  });

  it('collapses a release-day title to ONE event even as the date is refined', () => {
    // IGDB bakes a mutable date into the label; keying on it would re-notify.
    expect(releaseKeyOf({ title: 'G', label: 'Release (Dec 4, 2026)' })).toBe(
      releaseKeyOf({ title: 'G', label: 'Release (Dec 11, 2026)' }),
    );
  });
});

describe('isImpreciseReleaseDate', () => {
  it('rejects year-only and quarter placeholders (IGDB dates them Dec 31)', () => {
    expect(isImpreciseReleaseDate('Release (2026)')).toBe(true);
    expect(isImpreciseReleaseDate('Release (Q4 2026)')).toBe(true);
    expect(isImpreciseReleaseDate('Release (Dec 2026)')).toBe(true);
  });

  it('accepts a real day', () => {
    expect(isImpreciseReleaseDate('Release (Dec 4, 2026)')).toBe(false);
    expect(isImpreciseReleaseDate('Ep 5')).toBe(false);
  });
});

// ── Time resolution ──────────────────────────────────────────────────────────

describe('resolveZone', () => {
  const profile = (over: Record<string, unknown>): OnboardingProfile =>
    over as unknown as OnboardingProfile;

  it('prefers the profile location zone', () => {
    const p = profile({ location: { label: 'x', timezone: 'Asia/Tokyo' } });
    expect(resolveZone(p, 'Europe/Paris')).toEqual({
      kind: 'iana',
      id: 'Asia/Tokyo',
    });
  });

  it('falls back to the DEVICE zone when the profile has none', () => {
    // The real production case: Google Places omits timezone, so without this
    // the guard was dead code and every send flew blind.
    const p = profile({ location: { label: 'x', lat: 40, lon: -74 } });
    expect(resolveZone(p, 'America/New_York')).toEqual({
      kind: 'iana',
      id: 'America/New_York',
    });
  });

  it('approximates from longitude when only coordinates exist', () => {
    const p = profile({ location: { label: 'x', lat: 40, lon: -74 } });
    expect(resolveZone(p, undefined)).toEqual({
      kind: 'offset',
      minutes: -300,
    });
  });

  it('gives up when there is nothing to go on', () => {
    expect(resolveZone(null, undefined)).toBeNull();
    expect(resolveZone(profile({}), undefined)).toBeNull();
  });
});

describe('localClock', () => {
  it('reads an IANA zone', () => {
    const c = localClock({ kind: 'iana', id: 'Asia/Tokyo' }, NOON_UTC);
    expect(c).toEqual({ known: true, date: '2026-07-20', minutes: 21 * 60 });
  });

  it('shifts by a longitude offset, rolling the date', () => {
    const c = localClock({ kind: 'offset', minutes: 13 * 60 }, NOON_UTC);
    expect(c).toEqual({ known: true, date: '2026-07-21', minutes: 60 });
  });

  it('marks an unusable zone id as UNKNOWN rather than silently sending', () => {
    expect(localClock({ kind: 'iana', id: 'Not/AZone' }, NOON_UTC).known).toBe(
      false,
    );
  });

  it('marks a missing zone as unknown', () => {
    expect(localClock(null, NOON_UTC).known).toBe(false);
  });
});

describe('isInWakingBand', () => {
  it('handles an ordinary day (wake 07:00, sleep 23:00)', () => {
    const w = clockToMinutes('07:00');
    const s = clockToMinutes('23:00');
    expect(isInWakingBand(clockToMinutes('12:00'), w, s)).toBe(true);
    expect(isInWakingBand(clockToMinutes('02:00'), w, s)).toBe(false);
    expect(isInWakingBand(clockToMinutes('23:30'), w, s)).toBe(false);
  });

  it('handles a past-midnight bedtime (wake 11:00, sleep 03:00)', () => {
    const w = clockToMinutes('11:00');
    const s = clockToMinutes('03:00');
    expect(isInWakingBand(clockToMinutes('23:00'), w, s)).toBe(true);
    expect(isInWakingBand(clockToMinutes('05:00'), w, s)).toBe(false);
  });
});

describe('isSendableNow', () => {
  const profile = (over: Record<string, unknown>): OnboardingProfile =>
    over as unknown as OnboardingProfile;
  const awake = profile({ wake: '07:00', sleep: '23:00' });

  it('sends inside the waking band and holds outside it', () => {
    expect(isSendableNow({ known: true, date: 'd', minutes: 600 }, awake)).toBe(
      true,
    );
    expect(isSendableNow({ known: true, date: 'd', minutes: 120 }, awake)).toBe(
      false,
    );
  });

  it('FAILS CLOSED with no zone: holds at EVERY hour, never guesses a band', () => {
    // There is no UTC window that is daytime everywhere, so any "safe band" is
    // somebody's small hours (13:00-17:00 UTC is 01:00-05:00 in New Zealand).
    // The queue is durable, so holding costs a delay; guessing costs a 3am push.
    for (let h = 0; h < 24; h++) {
      expect(
        isSendableNow({ known: false, date: 'd', minutes: h * 60 }, awake),
      ).toBe(false);
    }
  });

  it('uses a conservative default band when the profile has no times', () => {
    expect(
      isSendableNow({ known: true, date: 'd', minutes: 7 * 60 }, null),
    ).toBe(false);
    expect(
      isSendableNow({ known: true, date: 'd', minutes: 12 * 60 }, null),
    ).toBe(true);
  });
});

// ── Copy ─────────────────────────────────────────────────────────────────────

describe('buildReleasePush', () => {
  it('names a single episode, availability-framed', () => {
    expect(buildReleasePush([rel()])).toEqual({
      title: 'Fresh for you: Frieren Ep 5',
      body: "It's waiting whenever you want it.",
    });
  });

  it('drops a technical label rather than leaking it', () => {
    expect(buildReleasePush([rel({ label: 'S1E5' })]).title).toBe(
      'Fresh for you: Frieren',
    );
    expect(
      buildReleasePush([rel({ title: 'Dune', label: 'Release (Dec 4, 2026)' })])
        .title,
    ).toBe('Fresh for you: Dune');
  });

  it('stays SINGULAR and grammatical for a double-episode drop of one title', () => {
    const { title, body } = buildReleasePush([
      rel({ label: 'Ep 5' }),
      rel({ label: 'Ep 6' }),
    ]);
    expect(title).toBe('Fresh for you: Frieren');
    expect(body).not.toMatch(/^Frieren are/);
    expect(title).not.toContain('2 ');
  });

  it('counts DISTINCT TITLES, kind-neutral, for a real roll-up', () => {
    const { title, body } = buildReleasePush([
      rel({ title: 'Frieren' }),
      rel({ externalId: '2', title: 'Dune', label: 'Release' }),
    ]);
    expect(title).toBe("2 things you're following have something new");
    expect(title).not.toContain('shows');
    expect(body).toBe('Frieren and Dune are waiting whenever you want them.');
  });

  it('makes no temporal claim, and no catch-up pressure or em dashes', () => {
    const all = [
      buildReleasePush([rel()]),
      buildReleasePush([rel(), rel({ externalId: '2', title: 'Other' })]),
    ];
    for (const { title, body } of all) {
      const copy = `${title} ${body}`;
      expect(copy).not.toContain('—');
      expect(copy.toLowerCase()).not.toMatch(/today|behind|catch up|catch-up/);
    }
  });
});

describe('sweepWindow', () => {
  it('spans (now - lookback, now]', () => {
    const { fromIso, toIso } = sweepWindow(NOON_UTC, 12 * 60 * 60 * 1000);
    expect(fromIso).toBe('2026-07-20T00:00:00.000Z');
    expect(toIso).toBe('2026-07-20T12:00:00.000Z');
  });
});

// ── Sweep orchestration (durable queue) ──────────────────────────────────────

interface Harness {
  releases?: MediaRelease[];
  trackers?: Map<string, unknown[]>;
  pending?: ReleaseNoticeRow[];
  profileFor?: (userId: string) => OnboardingProfile | null;
  deviceZones?: Map<string, string>;
  lastSentAt?: string | null;
  delivered?: number;
  optedIn?: boolean;
  tickWon?: boolean;
  trackersThrow?: boolean;
}

const tracker = (over: Record<string, unknown> = {}) => ({
  userId: 'u1',
  watchedEpisodes: [],
  ...over,
});

const notice = (over: Partial<ReleaseNoticeRow> = {}): ReleaseNoticeRow => ({
  id: 'n1',
  user: 'u1',
  provider: 'anilist',
  externalId: '1',
  releaseKey: 'ep:5',
  title: 'Frieren',
  label: 'Ep 5',
  releaseAt: '2026-07-20T10:00:00Z',
  status: 'pending',
  createdAt: '2026-07-20T10:05:00Z',
  ...over,
});

function build(opts: Harness) {
  const enqueued: ReleaseNoticeInput[][] = [];
  const marked: string[][] = [];
  const notifies: Array<{
    userId: string;
    payload: { title: string; body: string; data: Record<string, string> };
    category: string;
  }> = [];
  const cacheOps: string[] = [];

  const releases = { inRange: jest.fn(async () => opts.releases ?? []) };
  const tracked = {
    usersTracking: jest.fn(async () => {
      if (opts.trackersThrow) throw new Error('surreal down');
      return opts.trackers ?? new Map();
    }),
  };
  const notices = {
    enqueueMany: jest.fn(async (rows: ReleaseNoticeInput[]) => {
      enqueued.push(rows);
    }),
    listPending: jest.fn(async () => opts.pending ?? []),
    markSent: jest.fn(async (ids: string[]) => {
      marked.push(ids);
    }),
    lastSentAt: jest.fn(async () => opts.lastSentAt ?? null),
    prune: jest.fn(async () => undefined),
  };
  const profiles = {
    get: jest.fn(async (userId: string) =>
      opts.profileFor ? opts.profileFor(userId) : null,
    ),
  };
  const deviceTokens = {
    timezonesForUsers: jest.fn(async () => opts.deviceZones ?? new Map()),
  };
  const notifications = {
    getPrefs: jest.fn(async () => ({ mediaReleases: opts.optedIn ?? true })),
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
  // A cache that behaves like the REAL one under an outage: every read misses
  // and every write silently no-ops. Nothing load-bearing may depend on it.
  const cache = {
    setNx: jest.fn(async () => opts.tickWon ?? true),
    get: jest.fn(async (k: string) => {
      cacheOps.push(`get:${k}`);
      return null;
    }),
    set: jest.fn(async (k: string) => {
      cacheOps.push(`set:${k}`);
    }),
    del: jest.fn(async (k: string) => {
      cacheOps.push(`del:${k}`);
    }),
  };
  const svc = new ReleaseNotificationsService(
    releases as never,
    tracked as never,
    notices as never,
    profiles as never,
    deviceTokens as never,
    notifications as never,
    cache as never,
  );
  return { svc, enqueued, marked, notifies, cacheOps, releases };
}

const AWAKE = {
  wake: '07:00',
  sleep: '23:00',
  location: { label: 'x', timezone: 'UTC' },
} as unknown as OnboardingProfile;

describe('ReleaseNotificationsService: enqueue pass', () => {
  it('does nothing when it loses the cross-replica tick lock', async () => {
    const h = build({ tickWon: false, releases: [rel()] });
    await h.svc.sweep(NOON_UTC);
    expect(h.releases.inRange).not.toHaveBeenCalled();
  });

  it('releases the tick lock in a finally, so a long sweep cannot overlap', async () => {
    const h = build({});
    await h.svc.sweep(NOON_UTC);
    expect(h.cacheOps).toContain('del:media:release:sweep:tick');
  });

  it('queues a durable notice per tracking user', async () => {
    const h = build({
      releases: [rel()],
      trackers: new Map([['anilist:1', [tracker()]]]),
    });
    await h.svc.sweep(NOON_UTC);
    expect(h.enqueued[0]).toEqual([
      expect.objectContaining({
        user: 'u1',
        provider: 'anilist',
        externalId: '1',
        releaseKey: 'ep:5',
      }),
    ]);
  });

  it('skips a completed title and an already-watched episode (incl. TMDB SxxEyy)', async () => {
    const h = build({
      releases: [
        rel({ provider: 'anilist', externalId: '1', label: 'Ep 5' }),
        rel({ provider: 'tmdb', externalId: '9', label: 'S2E1' }),
      ],
      trackers: new Map([
        ['anilist:1', [tracker({ completedAt: '2026-07-01T00:00:00Z' })]],
        ['tmdb:9', [tracker({ watchedEpisodes: [1] })]],
      ]),
    });
    await h.svc.sweep(NOON_UTC);
    expect(h.enqueued).toHaveLength(0);
  });

  it('never backfills a release that predates the user tracking it', async () => {
    const h = build({
      releases: [rel({ releaseAt: '2026-07-20T01:00:00Z' })],
      trackers: new Map([
        ['anilist:1', [tracker({ addedAt: '2026-07-20T11:00:00Z' })]],
      ]),
    });
    await h.svc.sweep(NOON_UTC);
    expect(h.enqueued).toHaveLength(0);
  });

  it('never queues for a user who has the category switched off', async () => {
    const h = build({
      releases: [rel()],
      trackers: new Map([['anilist:1', [tracker()]]]),
      optedIn: false,
    });
    await h.svc.sweep(NOON_UTC);
    expect(h.enqueued).toHaveLength(0);
  });

  it('drops imprecise provider placeholder dates', async () => {
    const h = build({
      releases: [rel({ kind: 'game', label: 'Release (2026)' })],
      trackers: new Map([['anilist:1', [tracker()]]]),
    });
    await h.svc.sweep(NOON_UTC);
    expect(h.enqueued).toHaveLength(0);
  });

  it('does not queue (and does not crash) when the reverse lookup fails', async () => {
    const h = build({ releases: [rel()], trackersThrow: true });
    await expect(h.svc.sweep(NOON_UTC)).resolves.toBeUndefined();
    expect(h.enqueued).toHaveLength(0);
  });
});

describe('ReleaseNotificationsService: delivery pass', () => {
  it('delivers one batched roll-up and marks the rows sent', async () => {
    const h = build({
      pending: [notice({ id: 'n1' }), notice({ id: 'n2', title: 'Dune' })],
      profileFor: () => AWAKE,
    });
    await h.svc.sweep(NOON_UTC);
    expect(h.notifies).toHaveLength(1);
    expect(h.notifies[0].category).toBe('mediaReleases');
    expect(h.notifies[0].payload.title).toBe(
      "2 things you're following have something new",
    );
    expect(h.marked).toEqual([['n1', 'n2']]);
  });

  it('uses a per-delivery collapse key so a later push cannot erase an unread one', async () => {
    const h = build({ pending: [notice()], profileFor: () => AWAKE });
    await h.svc.sweep(NOON_UTC);
    expect(h.notifies[0].payload.data.collapseKey).toBe(
      'media-releases:2026-07-20',
    );
  });

  it('HOLDS during the local night and keeps the rows pending', async () => {
    const night = Date.parse('2026-07-20T02:00:00Z');
    const h = build({ pending: [notice()], profileFor: () => AWAKE });
    await h.svc.sweep(night);
    expect(h.notifies).toHaveLength(0);
    // Nothing marked: the queue row survives, so an overnight hold can never
    // drop a release the way a lookback re-scan did.
    expect(h.marked).toHaveLength(0);
  });

  it('holds a zone-less user indefinitely, keeping the rows pending', async () => {
    // No device zone, no profile: we cannot place them in time, so we never
    // send. The rows wait for a zone (the app re-registers one every launch).
    for (const hour of ['03:00', '09:00', '15:00', '21:00']) {
      const h = build({ pending: [notice()], profileFor: () => null });
      await h.svc.sweep(Date.parse(`2026-07-20T${hour}:00Z`));
      expect(h.notifies).toHaveLength(0);
      expect(h.marked).toHaveLength(0);
    }
  });

  it('resolves the clock from the DEVICE zone when the profile has none', async () => {
    // 12:00 UTC is 21:00 in Tokyo (inside the default waking band, so it sends)
    // and 08:00 in New York (also inside) — but 02:00 UTC is 22:00 in Tokyo and
    // 22:00 the previous day in NY, so use a hour that separates them: at
    // 23:00 UTC Tokyo is 08:00 next day (send) and NY is 19:00 (send). Use
    // 10:00 UTC: Tokyo 19:00 (send), NY 06:00 (hold, before the 09:00 default).
    const at = Date.parse('2026-07-20T10:00:00Z');
    const tokyo = build({
      pending: [notice()],
      profileFor: () => null,
      deviceZones: new Map([['u1', 'Asia/Tokyo']]),
    });
    await tokyo.svc.sweep(at);
    expect(tokyo.notifies).toHaveLength(1);

    const ny = build({
      pending: [notice()],
      profileFor: () => null,
      deviceZones: new Map([['u1', 'America/New_York']]),
    });
    await ny.svc.sweep(at);
    expect(ny.notifies).toHaveLength(0);
  });

  it('caps at one roll-up per LOCAL day', async () => {
    const h = build({
      pending: [notice()],
      profileFor: () => AWAKE,
      lastSentAt: '2026-07-20T09:00:00Z', // same local day as the 12:00 sweep
    });
    await h.svc.sweep(NOON_UTC);
    expect(h.notifies).toHaveLength(0);
    expect(h.marked).toHaveLength(0);
  });

  it('sends again once the local day has rolled over', async () => {
    const h = build({
      pending: [notice()],
      profileFor: () => AWAKE,
      lastSentAt: '2026-07-19T09:00:00Z',
    });
    await h.svc.sweep(NOON_UTC);
    expect(h.notifies).toHaveLength(1);
  });

  it('does NOT mark sent when the push reached zero devices (retries later)', async () => {
    // notifyUser resolves even when nobody was reachable, so only the outcome
    // can distinguish this; a try/catch could never fire here.
    const h = build({
      pending: [notice()],
      profileFor: () => AWAKE,
      delivered: 0,
    });
    await h.svc.sweep(NOON_UTC);
    expect(h.notifies).toHaveLength(1);
    expect(h.marked).toHaveLength(0);
  });

  it('keeps no delivery state in the cache: a total cache outage still delivers exactly once', async () => {
    // The harness cache misses every read and drops every write. If any dedupe
    // or cap depended on it, this would double-send or silently stop.
    const h = build({ pending: [notice()], profileFor: () => AWAKE });
    await h.svc.sweep(NOON_UTC);
    expect(h.notifies).toHaveLength(1);
    expect(h.marked).toEqual([['n1']]);
    // Only the tick lock may touch the cache.
    expect(h.cacheOps.filter((o) => o.startsWith('get:'))).toHaveLength(0);
    expect(h.cacheOps.filter((o) => o.startsWith('set:'))).toHaveLength(0);
  });
});
