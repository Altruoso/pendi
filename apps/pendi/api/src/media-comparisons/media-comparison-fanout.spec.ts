import type { MediaComparisonMemberRow, MediaComparisonRow } from '@pendi/data';
import { MediaComparisonFanoutService } from './media-comparison-fanout.service';

/**
 * The live-update fan-out that runs on the EPISODE-MARKING write path.
 *
 * The twin of `comparison-fanout.spec.ts`, and it pins the same two things
 * pulling against each other: the cue must reach exactly the people entitled to
 * it — accepted, and still in the relationship the comparison was granted under
 * — and it must never, under any failure, become a reason somebody's place in
 * the show did not get saved.
 *
 * One property is this file's alone, and it is asserted on every emit rather
 * than once: the event is `media.comparison.changed` and never
 * `comparison.changed`. The two carry an identically-shaped `comparisonId` from
 * DIFFERENT tables, so the wrong type name sends every client's refetch to the
 * wrong endpoint — silently, because a miss there looks exactly like a
 * comparison that was deleted.
 */

const MARKER = 'u-marker';
/** The other PARTICIPANT — `row()` binds them a copy. */
const OTHER = 'u-other';
const INVITEE = 'u-invitee';
/** Accepted an invitation to WATCH: nothing bound, no position of their own,
 *  and entitled to hear that somebody else's moved. */
const WATCHER = 'u-watcher';

const MEDIA = `m-${MARKER}`;

function build(
  members: MediaComparisonMemberRow[],
  opts: {
    friends?: Array<[string, string]>;
    blocks?: Array<[string, string]>;
    /** Who is in the circle, when the comparison is circle-scoped. */
    circle?: string[];
    comparison?: Partial<MediaComparisonRow>;
    listByMedia?: () => Promise<MediaComparisonMemberRow[]>;
  } = {},
) {
  const comparison: MediaComparisonRow = {
    id: 'mcmp1',
    owner: MARKER,
    scope: 'friend',
    mediaKind: 'anime',
    provider: 'anilist',
    externalId: 'ex-1',
    title: 'Frieren',
    createdAt: '2026-08-01T00:00:00Z',
    ...opts.comparison,
  };
  const accepted = new Set(
    (opts.friends ?? []).map(([a, b]) => [a, b].sort().join('~')),
  );
  const emitted: Array<{
    ids: string[];
    type: string;
    comparisonId: string;
  }> = [];
  const realtime = {
    emitToUsers: jest.fn(
      (
        ids: Iterable<string>,
        event: { type: string; comparisonId: string },
      ) => {
        emitted.push({
          ids: [...ids],
          type: event.type,
          comparisonId: event.comparisonId,
        });
      },
    ),
  };
  const svc = new MediaComparisonFanoutService(
    { byId: jest.fn(async () => comparison) } as never,
    {
      listByMedia:
        opts.listByMedia ??
        jest.fn(async (uid: string, mid: string) =>
          members.filter((m) => m.user === uid && m.media === mid),
        ),
      listByComparison: jest.fn(async () => members),
    } as never,
    {
      between: jest.fn(async (a: string, b: string) =>
        accepted.has([a, b].sort().join('~'))
          ? { requester: a, addressee: b, status: 'accepted' }
          : null,
      ),
    } as never,
    {
      get: jest.fn(async (_cid: string, uid: string) =>
        opts.circle?.includes(uid) ? { circle: 'c-1', user: uid } : null,
      ),
    } as never,
    {
      blockedEitherWayIds: jest.fn(async (userId: string) =>
        (opts.blocks ?? []).flatMap(([a, b]) =>
          a === userId ? [b] : b === userId ? [a] : [],
        ),
      ),
    } as never,
    realtime as never,
  );
  return { svc, emitted, realtime, comparison, members };
}

const row = (
  user: string,
  over: Partial<MediaComparisonMemberRow> = {},
): MediaComparisonMemberRow => ({
  comparison: 'mcmp1',
  user,
  media: `m-${user}`,
  status: 'accepted',
  role: user === MARKER ? 'owner' : 'member',
  joinedAt: '2026-08-01T00:00:00Z',
  ...over,
});

/** The fan-out is deliberately not awaited, so give it a tick to land. */
const settle = () => new Promise((r) => setImmediate(r));

/** Nothing this service emits may ever be the tracker comparison's event. */
const expectMediaEvent = (
  emitted: Array<{ type: string; comparisonId: string }>,
) => {
  for (const e of emitted) {
    expect(e.type).toBe('media.comparison.changed');
    expect(e.comparisonId).toBe('mcmp1');
  }
};

describe('MediaComparisonFanoutService.mediaChanged', () => {
  it('nudges every accepted member when an episode is marked, the marker included', async () => {
    const w = build([row(MARKER), row(OTHER)], {
      friends: [[MARKER, OTHER]],
    });
    w.svc.mediaChanged(MARKER, MEDIA);
    await settle();
    expect(w.emitted).toHaveLength(1);
    expectMediaEvent(w.emitted);
    expect([...(w.emitted[0]?.ids ?? [])].sort()).toEqual(
      [MARKER, OTHER].sort(),
    );
  });

  it('tells the person who just marked — their own client cannot recompute it', async () => {
    // Their client holds an optimistic count for the TRACKED ROW. The watching-
    // together view is a join across every member at once, so it has nothing of
    // its own to recompute and must re-read like anybody else — and this also
    // reaches their OTHER devices, which know nothing about the write at all.
    const w = build([row(MARKER), row(OTHER)], {
      friends: [[MARKER, OTHER]],
    });
    w.svc.mediaChanged(MARKER, MEDIA);
    await settle();
    expect(w.emitted.flatMap((e) => e.ids)).toContain(MARKER);
  });

  it('nudges a watcher, for whom a live cue is the whole of what watching means', async () => {
    // `kind` decides whose position is SHOWN, never who may hear that one moved.
    // A watcher binds nothing, so they can never move the view themselves, and a
    // stale one stays stale until they think to reload. Nothing here filters on
    // `kind`, and nothing should.
    const w = build(
      [row(MARKER), row(WATCHER, { media: undefined, kind: 'watcher' })],
      { friends: [[MARKER, WATCHER]] },
    );
    w.svc.mediaChanged(MARKER, MEDIA);
    await settle();
    expect(w.emitted).toHaveLength(1);
    expectMediaEvent(w.emitted);
    expect([...(w.emitted[0]?.ids ?? [])].sort()).toEqual(
      [MARKER, WATCHER].sort(),
    );
  });

  it('leaves a pending invitee out — they consented to nothing yet', async () => {
    const w = build([row(MARKER), row(INVITEE, { status: 'pending' })], {
      friends: [[MARKER, INVITEE]],
    });
    w.svc.mediaChanged(MARKER, MEDIA);
    await settle();
    expect(w.emitted.flatMap((e) => e.ids)).not.toContain(INVITEE);
    expect(w.emitted).toEqual([
      {
        ids: [MARKER],
        type: 'media.comparison.changed',
        comparisonId: 'mcmp1',
      },
    ]);
  });

  it('stops reaching somebody once the friendship is gone', async () => {
    // Same rows, same accepted statuses — only the friendship is missing. An
    // "accepted" member row is not evidence the relationship still exists, and
    // even a bare refresh cue would tell them WHEN their ex-friend watched.
    const w = build([row(MARKER), row(OTHER)], { friends: [] });
    w.svc.mediaChanged(MARKER, MEDIA);
    await settle();
    expect(w.emitted.flatMap((e) => e.ids)).not.toContain(OTHER);
    expect(w.emitted).toEqual([
      {
        ids: [MARKER],
        type: 'media.comparison.changed',
        comparisonId: 'mcmp1',
      },
    ]);
  });

  it('stays silent when the marker themselves has been unfriended', async () => {
    // A position nobody may read is not a position whose changes anybody gets
    // told about — including the marker, whose own view of this comparison is
    // dormant.
    const w = build([row(MARKER, { role: 'member' }), row(OTHER)], {
      friends: [],
      comparison: { owner: OTHER },
    });
    w.svc.mediaChanged(MARKER, MEDIA);
    await settle();
    expect(w.emitted).toEqual([]);
  });

  it('stops reaching somebody the marker has blocked, circle or not', async () => {
    // The friendship is gone (a block severs it) but this is a CIRCLE-scope
    // comparison, so both are still live and liveness alone would let the cue
    // through — telling the blocked party exactly when the other one watched.
    const w = build([row(MARKER), row(OTHER)], {
      comparison: { scope: 'circle', audienceId: 'c-1' },
      circle: [MARKER, OTHER],
      blocks: [[MARKER, OTHER]],
    });
    w.svc.mediaChanged(MARKER, MEDIA);
    await settle();
    expect(w.emitted.flatMap((e) => e.ids)).not.toContain(OTHER);
    expect(w.emitted).toEqual([
      {
        ids: [MARKER],
        type: 'media.comparison.changed',
        comparisonId: 'mcmp1',
      },
    ]);

    // Control: same circle, same rows, no block — the cue does reach the other
    // person, so the assertion above is the block doing the work and not the
    // harness.
    const open = build([row(MARKER), row(OTHER)], {
      comparison: { scope: 'circle', audienceId: 'c-1' },
      circle: [MARKER, OTHER],
    });
    open.svc.mediaChanged(MARKER, MEDIA);
    await settle();
    expect(open.emitted.flatMap((e) => e.ids)).toContain(OTHER);
  });

  it('says nothing about WHICH episode, or who marked it', async () => {
    // The coarseness is a privacy property, not a shortcut. Membership changes
    // and progress marks are indistinguishable on this wire, so the socket never
    // broadcasts that a particular person just watched something; recipients
    // re-read the progress endpoint, which applies the per-viewer consent rules
    // the socket does not know. An added field here would leak to everyone.
    const w = build([row(MARKER), row(OTHER)], {
      friends: [[MARKER, OTHER]],
    });
    w.svc.mediaChanged(MARKER, MEDIA);
    await settle();
    const [, event] = w.realtime.emitToUsers.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    expect(Object.keys(event).sort()).toEqual(['comparisonId', 'type']);
  });

  it('ignores a copy that feeds no comparison', async () => {
    // The overwhelming majority of marks land here: one indexed seek that
    // returns nothing and stops. `listByMedia` IS the cheap early-out, which is
    // why this fan-out needs no `participates`-style question first.
    const w = build([row(MARKER), row(OTHER)], {
      friends: [[MARKER, OTHER]],
    });
    w.svc.mediaChanged(MARKER, 'm-untracked');
    await settle();
    expect(w.emitted).toEqual([]);
  });

  it('swallows its own failure rather than standing between a mark and its write', async () => {
    const w = build([row(MARKER)], {
      listByMedia: jest.fn(async () => {
        throw new Error('surreal is having a moment');
      }),
    });
    const unhandled = jest.fn();
    process.once('unhandledRejection', unhandled);
    // Synchronous by signature: the caller cannot await it even by accident.
    expect(() => w.svc.mediaChanged(MARKER, MEDIA)).not.toThrow();
    await settle();
    await settle();
    expect(unhandled).not.toHaveBeenCalled();
    expect(w.emitted).toEqual([]);
    process.off('unhandledRejection', unhandled);
  });

  it('does nothing at all with no realtime hub wired', async () => {
    // `@Optional()` everywhere this is injected, so an API booted without the
    // socket must degrade to silence rather than to a crash on the write path.
    const svc = new MediaComparisonFanoutService(
      { byId: jest.fn() } as never,
      { listByMedia: jest.fn(), listByComparison: jest.fn() } as never,
      { between: jest.fn() } as never,
      { get: jest.fn() } as never,
      { blockedEitherWayIds: jest.fn() } as never,
    );
    expect(() => svc.mediaChanged(MARKER, MEDIA)).not.toThrow();
    await settle();
    await expect(
      svc.changed({ id: 'mcmp1' } as never, [], {}),
    ).resolves.toBeUndefined();
    expect(() => svc.emitTo([OTHER], 'mcmp1')).not.toThrow();
  });
});

describe('MediaComparisonFanoutService.emitTo', () => {
  it('emits the media event to an audience already resolved', async () => {
    // Deletion's one path: the membership rows are gone by the time this runs,
    // so `changed` has nothing left to read and the caller hands over the live
    // set it captured first.
    const w = build([]);
    w.svc.emitTo([OTHER, WATCHER], 'mcmp1');
    expect(w.emitted).toEqual([
      {
        ids: [OTHER, WATCHER],
        type: 'media.comparison.changed',
        comparisonId: 'mcmp1',
      },
    ]);
  });

  it('stays quiet when nobody is left to tell', () => {
    const w = build([]);
    w.svc.emitTo([], 'mcmp1');
    expect(w.emitted).toEqual([]);
  });
});
