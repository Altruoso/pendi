import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DEFAULT_APPEARANCE, CreateCardImageRequest } from '@pendi/types';
import type { CardImageRow } from '@pendi/data';

// Stubbed so that "did this request draw a picture?" is a question with a
// countable answer. `cards.render.spec.ts` is the other half: it stubs nothing.
jest.mock('@pendi/card-images', () => ({
  CARD_DEFINITIONS: {},
  renderCard: jest.fn(),
}));

import { renderCard, type CardDefinition } from '@pendi/card-images';
import { WatchingCardMintPolicy } from './card-mint-policy';
import { CardsService, type CardRegistry } from './cards.service';

const renderCardMock = renderCard as unknown as jest.Mock;

const OWNER = 'user:owner';
const STRANGER = 'user:stranger';
const ROOT = 'https://pendi.example/api';

const fakeCard = (kind: string): CardDefinition<unknown> => ({
  kind,
  size: () => ({ width: 10, height: 10 }),
  draw: () => ({}) as never,
  alt: (spec) => {
    const title = (spec as { title?: unknown } | null)?.title;
    if (typeof title !== 'string') throw new Error('bad spec');
    return `${kind}: ${title}`;
  },
});

function build(registry?: CardRegistry) {
  const store = new Map<string, CardImageRow>();
  const rows = {
    mint: jest.fn(async (row: CardImageRow) => {
      store.set(row.id, row);
    }),
    byId: jest.fn(async (id: string) => store.get(id) ?? null),
    deleteExpired: jest.fn(async () => undefined),
  };

  // Membership rows, friendship edges, circle memberships and blocks are kept as
  // SEPARATE stores because the rule under test is that an accepted membership
  // row is not the same fact as the relationship it was granted under still
  // existing. A fixture that conflated them could not tell the two apart.
  const comparisons = new Map<
    string,
    { id: string; scope: string; audienceId?: string; owner: string }
  >();
  const rosters = new Map<
    string,
    Array<{ user: string; status: string; role: string; joinedAt: string }>
  >();
  const friendEdges = new Map<string, string>();
  const circleMemberships = new Set<string>();
  const blockedFor = new Map<string, string[]>();
  let blocksUnavailable = false;

  const pair = (a: string, b: string) => [a, b].sort().join('|');

  const comparisonsRepo = {
    byId: jest.fn(async (id: string) => comparisons.get(id) ?? null),
  };
  const members = {
    listByComparison: jest.fn(async (id: string) => rosters.get(id) ?? []),
  };
  const friendships = {
    between: jest.fn(async (a: string, b: string) => {
      const status = friendEdges.get(pair(a, b));
      return status ? { status } : null;
    }),
  };
  const circleMembers = {
    get: jest.fn(async (circleId: string, userId: string) =>
      circleMemberships.has(`${circleId}::${userId}`)
        ? { circle: circleId, user: userId }
        : null,
    ),
  };
  const blocks = {
    blockedEitherWayIds: jest.fn(async (viewerId: string) => {
      if (blocksUnavailable) throw new Error('block list unavailable');
      return blockedFor.get(viewerId) ?? [];
    }),
  };

  /** Everyone accepted and every friendship to the owner live; tests then break
   *  ONE thing. */
  const friendComparison = (id: string, owner: string, others: string[]) => {
    comparisons.set(id, { id, scope: 'friend', owner });
    rosters.set(
      id,
      [owner, ...others].map((user, i) => ({
        user,
        status: 'accepted',
        role: user === owner ? 'owner' : 'member',
        joinedAt: `2026-01-0${i + 1}T00:00:00.000Z`,
      })),
    );
    for (const other of others) friendEdges.set(pair(owner, other), 'accepted');
  };

  /** The case where a block leaves both people live, because blocking severs a
   *  friendship and correctly does not evict anybody from a shared circle — so
   *  only the per-viewer filter can separate them. */
  const circleComparison = (id: string, owner: string, others: string[]) => {
    comparisons.set(id, { id, scope: 'circle', audienceId: 'circle1', owner });
    rosters.set(
      id,
      [owner, ...others].map((user, i) => ({
        user,
        status: 'accepted',
        role: user === owner ? 'owner' : 'member',
        joinedAt: `2026-01-0${i + 1}T00:00:00.000Z`,
      })),
    );
    for (const user of [owner, ...others]) {
      circleMemberships.add(`circle1::${user}`);
    }
  };

  const svc = new CardsService(
    rows as never,
    new WatchingCardMintPolicy(
      comparisonsRepo as never,
      members as never,
      friendships as never,
      circleMembers as never,
      blocks as never,
    ),
    registry ?? { progress: fakeCard('progress') },
  );
  return {
    svc,
    rows,
    store,
    members,
    comparisonsRepo,
    friendships,
    blocks,
    comparisons,
    rosters,
    friendEdges,
    circleMemberships,
    blockedFor,
    friendComparison,
    circleComparison,
    pair,
    setBlocksUnavailable: (v: boolean) => {
      blocksUnavailable = v;
    },
  };
}

const req = (kind: string, spec: unknown, ttlSeconds?: number) =>
  CreateCardImageRequest.parse({
    kind,
    spec,
    appearance: DEFAULT_APPEARANCE,
    ...(ttlSeconds === undefined ? {} : { ttlSeconds }),
  });

const goodSpec = { title: 'Reading' };

beforeEach(() => {
  renderCardMock.mockReset();
  renderCardMock.mockImplementation(
    async (_def: unknown, spec: unknown, _app: unknown) => ({
      png: Buffer.from('PNGBYTES'),
      svg: '<svg/>',
      width: 20,
      height: 20,
      alt: 'alt',
      // Follows the SPEC, which is the property the real digest has and the one
      // the cache is keyed on.
      digest: `digest-${JSON.stringify(spec)}`,
    }),
  );
});

// The token is the capability — docs/CARD_IMAGES.md §"The privacy story" point
// 1. Asserted as a property of the output rather than by trusting the one line
// that produces it.
describe('the minted id', () => {
  it('is 128 bits of hex and nothing else', async () => {
    const { svc } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec), ROOT);
    expect(ref.id).toMatch(/^[0-9a-f]{32}$/);
    expect(ref.url).toBe(`${ROOT}/cards/${ref.id}.png`);
  });

  it('is drawn fresh for identical input, so it derives from no input at all', async () => {
    const { svc } = build();
    // An id that were a hash or an encoding of ANY of the inputs would repeat
    // here; 500 distinct answers means the only thing feeding it is the CSPRNG.
    const ids = new Set<string>();
    for (let i = 0; i < 500; i++) {
      ids.add((await svc.mint(OWNER, req('progress', goodSpec), ROOT)).id);
    }
    expect(ids.size).toBe(500);
  });

  it('carries no trace of the owner or the kind', async () => {
    const { svc, store } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec), ROOT);
    expect(ref.id).not.toContain('owner');
    expect(ref.id).not.toContain('progress');
    // The filename is the token ALONE — never a name, never a
    // "{name}-vs-{name}.png".
    expect(ref.url.endsWith(`/${ref.id}.png`)).toBe(true);
    expect(store.get(ref.id)?.user).toBe(OWNER);
  });

  it('does not walk: ids do not come out in mint order', async () => {
    const { svc } = build();
    const ids: string[] = [];
    for (let i = 0; i < 40; i++) {
      ids.push((await svc.mint(OWNER, req('progress', goodSpec), ROOT)).id);
    }
    // A timestamp- or counter-derived token would be monotonic. Forty random
    // 128-bit values arriving already sorted has probability 1/40!.
    expect(ids).not.toEqual([...ids].sort());
  });

  it('cannot be named by the caller, and neither can the owner', async () => {
    const { svc, store } = build();
    // `CreateCardImageRequest` names neither, so the parse strips them; this
    // pins that the DTO stays un-widened.
    const body = {
      kind: 'progress',
      spec: goodSpec,
      appearance: DEFAULT_APPEARANCE,
      id: 'chosen-by-the-client',
      user: STRANGER,
    };
    const parsed = CreateCardImageRequest.parse(body);
    expect(parsed).not.toHaveProperty('id');
    expect(parsed).not.toHaveProperty('user');

    const ref = await svc.mint(OWNER, parsed, ROOT);
    expect(ref.id).not.toBe('chosen-by-the-client');
    expect(store.get(ref.id)?.user).toBe(OWNER);
  });
});

describe('serving refuses everything the same way', () => {
  it('answers null for unknown, expired, malformed, withdrawn and broken alike', async () => {
    const { svc, store } = build();

    const live = await svc.mint(OWNER, req('progress', goodSpec), ROOT);

    const expired = await svc.mint(OWNER, req('progress', goodSpec, 60), ROOT);
    const expiredRow = store.get(expired.id) as CardImageRow;
    expiredRow.expiresAt = new Date(Date.now() - 1000).toISOString();

    const withdrawn = await svc.mint(OWNER, req('progress', goodSpec), ROOT);
    (store.get(withdrawn.id) as CardImageRow).kind = 'retired-card';

    const broken = await svc.mint(OWNER, req('progress', goodSpec), ROOT);

    const answers = [
      await svc.renderById('f'.repeat(32)), // well-formed, never existed
      await svc.renderById(expired.id), // existed, has expired
      await svc.renderById('not-a-token'), // malformed
      await svc.renderById('F'.repeat(32)), // right shape, wrong case
      await svc.renderById(`${live.id}/../../etc/passwd`), // malformed, nastier
      await svc.renderById(withdrawn.id), // kind nobody serves
    ];
    expect(answers).toEqual([null, null, null, null, null, null]);

    renderCardMock.mockRejectedValueOnce(new Error('satori exploded'));
    expect(await svc.renderById(broken.id)).toBeNull();

    // Otherwise every assertion above passes for a service that returns null to
    // everything.
    expect(await svc.renderById(live.id)).not.toBeNull();
  });

  it('never renders for an expired card', async () => {
    const { svc, store } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec, 60), ROOT);
    (store.get(ref.id) as CardImageRow).expiresAt = new Date(
      Date.now() - 1,
    ).toISOString();

    expect(await svc.renderById(ref.id)).toBeNull();
    // Enforced BEFORE any work: an expired card that still drew its picture
    // would take the same time as a live one, which is the timing difference the
    // single 404 exists to avoid.
    expect(renderCardMock).not.toHaveBeenCalled();
  });

  it('never reaches the database for a malformed token', async () => {
    const { svc, rows } = build();
    for (const bad of [
      '',
      'abc',
      'z'.repeat(32),
      '0'.repeat(31),
      '0'.repeat(33),
    ]) {
      expect(await svc.renderById(bad)).toBeNull();
    }
    expect(rows.byId).not.toHaveBeenCalled();
  });

  it('treats an unreadable expiry as expired, not as forever', async () => {
    const { svc, store } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec), ROOT);
    (store.get(ref.id) as CardImageRow).expiresAt = 'not a date';
    expect(await svc.renderById(ref.id)).toBeNull();
  });
});

describe('expiry', () => {
  it('serves right up to the boundary and not past it', async () => {
    const { svc, store } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec, 3600), ROOT);
    const row = store.get(ref.id) as CardImageRow;

    row.expiresAt = new Date(Date.now() + 2000).toISOString();
    expect(await svc.renderById(ref.id)).not.toBeNull();

    row.expiresAt = new Date(Date.now() - 1).toISOString();
    expect(await svc.renderById(ref.id)).toBeNull();
  });

  it('never lets a cache outlive the row', async () => {
    const { svc, store } = build();
    const ttl = 3600;
    const ref = await svc.mint(OWNER, req('progress', goodSpec, ttl), ROOT);
    const served = await svc.renderById(ref.id);

    const remaining =
      (Date.parse((store.get(ref.id) as CardImageRow).expiresAt) - Date.now()) /
      1000;
    expect(served?.maxAgeSeconds).toBeLessThanOrEqual(Math.ceil(remaining));
    expect(served?.maxAgeSeconds).toBeGreaterThan(0);
    expect(served?.maxAgeSeconds).toBeLessThanOrEqual(ttl);
  });

  it('honours the ttl the caller asked for', async () => {
    const { svc, store } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec, 60), ROOT);
    const row = store.get(ref.id) as CardImageRow;
    const seconds =
      (Date.parse(row.expiresAt) - Date.parse(row.createdAt)) / 1000;
    expect(seconds).toBe(60);
    expect(ref.expiresAt).toBe(row.expiresAt);
  });

  it('defaults to 24 hours', async () => {
    const { svc, store } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec), ROOT);
    const row = store.get(ref.id) as CardImageRow;
    expect((Date.parse(row.expiresAt) - Date.parse(row.createdAt)) / 1000).toBe(
      60 * 60 * 24,
    );
  });
});

describe('rendering', () => {
  it('draws nothing at mint — a card nobody looks at costs nothing', async () => {
    const { svc } = build();
    await svc.mint(OWNER, req('progress', goodSpec), ROOT);
    expect(renderCardMock).not.toHaveBeenCalled();
  });

  it('draws once, however many times the picture is fetched', async () => {
    const { svc } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec), ROOT);

    const first = await svc.renderById(ref.id);
    const second = await svc.renderById(ref.id);
    const third = await svc.renderById(ref.id);

    expect(renderCardMock).toHaveBeenCalledTimes(1);
    expect(first?.png).toEqual(second?.png);
    expect(second?.png).toEqual(third?.png);
  });

  it('draws once for a crowd arriving at the same moment, not once each', async () => {
    // The cache is written when a render FINISHES, so it does nothing for the
    // requests that arrive before that — and the feature exists to produce ONE
    // public URL that a channel full of clients and an image proxy then fetch
    // simultaneously.
    const { svc } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec), ROOT);

    // The render cannot complete until every caller has arrived, so this cannot
    // pass by accident through one finishing early.
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    renderCardMock.mockImplementationOnce(async () => {
      await gate;
      return {
        png: Buffer.from('PNGBYTES'),
        svg: '<svg/>',
        width: 20,
        height: 20,
        alt: 'alt',
        digest: 'digest-shared',
      };
    });

    const fetches = Array.from({ length: 25 }, () => svc.renderById(ref.id));
    release();
    const served = await Promise.all(fetches);

    expect(renderCardMock).toHaveBeenCalledTimes(1);
    expect(served.every((s) => s?.png.equals(Buffer.from('PNGBYTES')))).toBe(
      true,
    );
  });

  it('lets the next request retry after a render fails, rather than joining a dead one', async () => {
    // The in-flight entry has to be cleared on the failure path too, or one
    // transient error pins a card to 404 for the life of the process.
    const { svc } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec), ROOT);

    renderCardMock.mockRejectedValueOnce(new Error('rasteriser fell over'));
    expect(await svc.renderById(ref.id)).toBeNull();
    expect(await svc.renderById(ref.id)).not.toBeNull();
    expect(renderCardMock).toHaveBeenCalledTimes(2);
  });

  it('keeps a live max-age on a cached card rather than freezing the first one', async () => {
    const { svc, store } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec, 3600), ROOT);
    const first = await svc.renderById(ref.id);

    // The cached BYTES stay right when the row's expiry moves; the header must
    // not, or a cache is told to hold the picture past the end.
    (store.get(ref.id) as CardImageRow).expiresAt = new Date(
      Date.now() + 5000,
    ).toISOString();
    const later = await svc.renderById(ref.id);

    expect(renderCardMock).toHaveBeenCalledTimes(1);
    expect(later?.maxAgeSeconds).toBeLessThan(first?.maxAgeSeconds ?? 0);
  });

  it('passes the stored appearance through the tolerant resolver', async () => {
    const { svc, store } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec), ROOT);
    // A blob written by a client that knew a field this one does not.
    (store.get(ref.id) as CardImageRow).appearance = { theme: 'nonsense' };

    expect(await svc.renderById(ref.id)).not.toBeNull();
    const appearance = renderCardMock.mock.calls[0]?.[2];
    expect(appearance).toEqual(DEFAULT_APPEARANCE);
  });
});

describe('minting is refused unless somebody decided who may', () => {
  it('refuses a kind the renderer does not have', async () => {
    const { svc, rows } = build();
    await expect(
      svc.mint(OWNER, req('no-such-card', goodSpec), ROOT),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(rows.mint).not.toHaveBeenCalled();
  });

  it('refuses a registered kind that nobody has classified', async () => {
    const { svc, rows } = build({
      progress: fakeCard('progress'),
      unclassified: fakeCard('unclassified'),
    });

    await expect(
      svc.mint(OWNER, req('unclassified', goodSpec), ROOT),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(rows.mint).not.toHaveBeenCalled();

    // The classified card beside it still works, so the refusal is about
    // classification and not about the service being broken.
    await expect(
      svc.mint(OWNER, req('progress', goodSpec), ROOT),
    ).resolves.toBeDefined();
  });

  it('refuses a spec the card cannot read, before writing a row', async () => {
    const { svc, rows } = build();
    await expect(
      svc.mint(OWNER, req('progress', { nope: true }), ROOT),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(rows.mint).not.toHaveBeenCalled();
  });

  it('returns the card’s own alt text', async () => {
    const { svc } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec), ROOT);
    expect(ref.alt).toBe('progress: Reading');
  });
});

describe('a watching card', () => {
  const CMP = 'cmp1';
  const FRIEND = 'user:friend';
  const watchingRegistry: CardRegistry = {
    progress: fakeCard('progress'),
    watching: fakeCard('watching'),
  };
  /**
   * A `watching` spec, where WHO IT NAMES is said exactly once — in the rows the
   * picture is drawn from, whose ids are what the policy rules on.
   * `fakeCard('watching')` reads only `title`, so nothing here has to be
   * drawable; `cards.render.spec.ts` covers that half.
   *
   * `draws` defaults to the viewer rather than being required to contain them
   * because a viewer drawn in no row is a WATCHER: they bind nothing and appear
   * nowhere, and their standing is checked by the accepted-member and
   * live-consent refusals instead.
   */
  const spec = (
    comparisonId: string,
    viewerId: string,
    draws: string[] = [viewerId],
  ) => ({
    title: 'Show',
    comparisonId,
    viewerId,
    people: draws.map((id) => ({ id })),
  });

  it('mints for an accepted, live member drawn to their own frontier', async () => {
    const w = build(watchingRegistry);
    w.friendComparison(CMP, OWNER, [FRIEND]);

    const ref = await w.svc.mint(
      OWNER,
      req('watching', spec(CMP, OWNER, [OWNER, FRIEND])),
      ROOT,
    );
    expect(ref.id).toMatch(/^[0-9a-f]{32}$/);
    expect(w.rows.mint).toHaveBeenCalledTimes(1);
  });

  it('refuses a member asking for somebody else’s frontier', async () => {
    // A legitimate member, passing every membership check, still refused:
    // membership authorizes a picture of your own view and of nobody else's.
    const w = build(watchingRegistry);
    w.friendComparison(CMP, OWNER, [FRIEND]);

    await expect(
      w.svc.mint(OWNER, req('watching', spec(CMP, FRIEND)), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.rows.mint).not.toHaveBeenCalled();
  });

  it('refuses a non-member, a pending member, and an unknown comparison', async () => {
    const w = build(watchingRegistry);
    w.friendComparison(CMP, OWNER, [FRIEND]);
    w.rosters.get(CMP)?.push({
      user: STRANGER,
      status: 'pending',
      role: 'member',
      joinedAt: '2026-01-09T00:00:00.000Z',
    });
    w.friendEdges.set(w.pair(OWNER, STRANGER), 'accepted');

    const outsider = 'user:outsider';
    await expect(
      w.svc.mint(outsider, req('watching', spec(CMP, outsider)), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      w.svc.mint(STRANGER, req('watching', spec(CMP, STRANGER)), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      w.svc.mint(OWNER, req('watching', spec('nope', OWNER)), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(w.rows.mint).not.toHaveBeenCalled();
  });

  it('refuses when the comparison row is gone but its membership rows are not', async () => {
    // The comparison-exists guard, isolated. An unknown comparison has no member
    // rows either, so the accepted-member refusal answers first and that case
    // passes with the `!comparison` guard deleted. Rows outliving their parent —
    // a delete that did not finish, one table restored without the other — is
    // the only shape that gets PAST the accepted-member refusal with nothing to
    // compare against; without the guard `liveMemberIds` is handed a null
    // comparison and the route answers 500 instead of the one refusal.
    const w = build(watchingRegistry);
    w.rosters.set(CMP, [
      {
        user: OWNER,
        status: 'accepted',
        role: 'owner',
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    // The fixture really is an orphan, not a comparison that happens to exist
    // under another key.
    expect(w.comparisons.get(CMP)).toBeUndefined();

    await expect(
      w.svc.mint(OWNER, req('watching', spec(CMP, OWNER)), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.rows.mint).not.toHaveBeenCalled();
  });

  it('refuses a pending member who names only people they are allowed to name', async () => {
    // The `accepted` refusal on its own — an invitation is not yet permission to
    // publish a picture of the group.
    //
    // `liveMemberIds` never reads `status`, it asks the friendship or circle
    // edge, so an invited-but-unanswered member with a live friendship to the
    // owner IS live and every other refusal passes for them. Drawing somebody
    // ELSE is what isolates this check: a pending member drawing their own
    // default row is already caught by the visibility filter, since a pending row
    // is not `nameable`.
    const w = build(watchingRegistry);
    w.friendComparison(CMP, OWNER, [FRIEND]);
    w.rosters.get(CMP)?.push({
      user: STRANGER,
      status: 'pending',
      role: 'member',
      joinedAt: '2026-01-09T00:00:00.000Z',
    });
    // A live friendship with the owner, so `live` genuinely contains them.
    w.friendEdges.set(w.pair(OWNER, STRANGER), 'accepted');

    for (const names of [[OWNER], [OWNER, FRIEND], []]) {
      await expect(
        w.svc.mint(STRANGER, req('watching', spec(CMP, STRANGER, names)), ROOT),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(w.rows.mint).not.toHaveBeenCalled();

    // The same mint from an ACCEPTED member succeeds, so the refusal is about
    // their status and not about the fixture.
    await expect(
      w.svc.mint(FRIEND, req('watching', spec(CMP, FRIEND, [OWNER])), ROOT),
    ).resolves.toBeDefined();
  });

  it('refuses a member whose friendship has lapsed, though the row still says accepted', async () => {
    // Nothing deletes a membership row on an unfriend, so a check that reads
    // status alone lets an estranged member mint — and a mint is the one read in
    // this feature that cannot be taken back afterwards.
    //
    // **The card under test names the OWNER, not the minter, and that is what
    // makes this test about liveness.** A lapsed member naming only themselves
    // has dropped out of `live` and is refused by the visibility filter anyway,
    // so that case would pass with the liveness check deleted.
    const w = build(watchingRegistry);
    w.friendComparison(CMP, OWNER, [FRIEND]);

    await expect(
      w.svc.mint(FRIEND, req('watching', spec(CMP, FRIEND, [OWNER])), ROOT),
    ).resolves.toBeDefined();

    // The ONLY thing that changes is the edge, not the membership row.
    w.friendEdges.delete(w.pair(OWNER, FRIEND));
    expect(w.rosters.get(CMP)?.find((m) => m.user === FRIEND)?.status).toBe(
      'accepted',
    );

    await expect(
      w.svc.mint(FRIEND, req('watching', spec(CMP, FRIEND, [OWNER])), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.rows.mint).toHaveBeenCalledTimes(1);
  });

  it('refuses a lapsed member even when the card draws nobody at all', async () => {
    // An empty `people` satisfies "every drawn member is visible" vacuously, so
    // this passes if and only if the minter's OWN standing is checked on its own
    // account.
    const w = build(watchingRegistry);
    w.friendComparison(CMP, OWNER, [FRIEND]);
    w.friendEdges.delete(w.pair(OWNER, FRIEND));

    await expect(
      w.svc.mint(FRIEND, req('watching', spec(CMP, FRIEND, [])), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.rows.mint).not.toHaveBeenCalled();
  });

  it('refuses to name somebody who has blocked the minter, and still mints without them', async () => {
    const w = build(watchingRegistry);
    w.circleComparison(CMP, OWNER, [FRIEND]);
    w.blockedFor.set(OWNER, [FRIEND]);

    await expect(
      w.svc.mint(
        OWNER,
        req('watching', spec(CMP, OWNER, [OWNER, FRIEND])),
        ROOT,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // The comparison itself is not forbidden to them, which is what makes this a
    // filter and not an eviction.
    await expect(
      w.svc.mint(OWNER, req('watching', spec(CMP, OWNER, [OWNER])), ROOT),
    ).resolves.toBeDefined();
  });

  it('judges a card by the rows it draws, not by a list beside them', async () => {
    // #52, as the exploit actually ran, and the mint that must still work. What
    // this pins is that a row's ID cannot escape the filter; it does NOT pin the
    // LABEL, which nothing checks — see the bound in `card-mint-policy.ts`.
    const w = build(watchingRegistry);
    w.circleComparison(CMP, OWNER, [FRIEND]);
    w.blockedFor.set(OWNER, [FRIEND]);

    const exploit = {
      title: 'Show',
      comparisonId: CMP,
      viewerId: OWNER,
      // Deliberately narrower than the picture, and the server must not read it.
      memberIds: [OWNER],
      // FRIEND appears ONLY here, under a display name that resolves to nobody:
      // a row of somebody who had blocked the minter, vouched for by a list that
      // omitted them.
      people: [
        { id: OWNER, name: 'Robin' },
        { id: FRIEND, name: 'S' },
      ],
    };

    await expect(
      w.svc.mint(OWNER, req('watching', exploit), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.rows.mint).not.toHaveBeenCalled();

    // The other direction, from the SAME spec — without it the refusal above is
    // satisfied by a policy that refuses every watching card ever built.
    w.blockedFor.delete(OWNER);
    await expect(
      w.svc.mint(OWNER, req('watching', exploit), ROOT),
    ).resolves.toBeDefined();
    expect(w.rows.mint).toHaveBeenCalledTimes(1);
  });

  it('fails closed to only yourself when the block list cannot be read', async () => {
    const w = build(watchingRegistry);
    w.circleComparison(CMP, OWNER, [FRIEND]);
    w.setBlocksUnavailable(true);

    await expect(
      w.svc.mint(
        OWNER,
        req('watching', spec(CMP, OWNER, [OWNER, FRIEND])),
        ROOT,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // Degraded, not broken: the minter can still publish their own row.
    await expect(
      w.svc.mint(OWNER, req('watching', spec(CMP, OWNER, [OWNER])), ROOT),
    ).resolves.toBeDefined();
  });

  it('refuses to name a member who has not accepted', async () => {
    const w = build(watchingRegistry);
    w.friendComparison(CMP, OWNER, [FRIEND]);
    w.rosters.get(CMP)?.push({
      user: STRANGER,
      status: 'pending',
      role: 'member',
      joinedAt: '2026-01-09T00:00:00.000Z',
    });
    w.friendEdges.set(w.pair(OWNER, STRANGER), 'accepted');

    await expect(
      w.svc.mint(
        OWNER,
        req('watching', spec(CMP, OWNER, [OWNER, STRANGER])),
        ROOT,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses to name somebody who is not in the comparison at all', async () => {
    const w = build(watchingRegistry);
    w.friendComparison(CMP, OWNER, [FRIEND]);

    await expect(
      w.svc.mint(
        OWNER,
        req('watching', spec(CMP, OWNER, [OWNER, 'user:nobody'])),
        ROOT,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a spec that declines to say what it is of', async () => {
    const w = build(watchingRegistry);
    w.friendComparison(CMP, OWNER, [FRIEND]);

    const rows = [{ id: OWNER }];
    for (const bad of [
      { title: 'Show' },
      { title: 'Show', comparisonId: CMP, people: rows },
      { title: 'Show', viewerId: OWNER, people: rows },
      // No `people`: the block rule would have nothing to derive from and would
      // pass vacuously.
      { title: 'Show', comparisonId: CMP, viewerId: OWNER },
      { title: 'Show', comparisonId: '', viewerId: OWNER, people: rows },
      // A perfectly drawable person the policy cannot rule on — the card needs
      // only a name, a joinedAt and a point — refused rather than drawn
      // unchecked.
      {
        title: 'Show',
        comparisonId: CMP,
        viewerId: OWNER,
        people: [{ id: OWNER }, { name: 'Sam' }],
      },
      // An id present but empty says no more than an absent one.
      {
        title: 'Show',
        comparisonId: CMP,
        viewerId: OWNER,
        people: [{ id: '' }],
      },
      null,
    ]) {
      await expect(
        w.svc.mint(OWNER, req('watching', bad), ROOT),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(w.rows.mint).not.toHaveBeenCalled();
  });

  it('says the same thing however it refuses', async () => {
    // A mint route that distinguished "not a member" from "no such comparison"
    // would confirm comparison ids to anyone who guessed one.
    const w = build(watchingRegistry);
    w.circleComparison(CMP, OWNER, [FRIEND]);
    w.blockedFor.set(FRIEND, [OWNER]);
    const outsider = 'user:outsider';

    const messages = new Set<string>();
    for (const [user, s] of [
      [outsider, spec(CMP, outsider)], // not a member
      [OWNER, spec('unknown-cmp', OWNER)], // no such comparison
      [OWNER, spec(CMP, FRIEND)], // someone else's frontier
      [FRIEND, spec(CMP, FRIEND, [FRIEND, OWNER])], // names a blocker
      [OWNER, { title: 'x' }], // unreadable spec
    ] as const) {
      await w.svc
        .mint(user, req('watching', s), ROOT)
        .catch((e: Error) => messages.add(e.message));
    }
    expect(messages.size).toBe(1);
  });

  it('does not ask the database when the frontier is already wrong', async () => {
    // Check ORDER is load-bearing: refusing someone else's frontier without a
    // lookup means the probe learns nothing about whether the comparison is
    // real, not even from how long the answer took.
    const w = build(watchingRegistry);
    w.friendComparison(CMP, OWNER, [FRIEND]);
    await expect(
      w.svc.mint(OWNER, req('watching', spec(CMP, FRIEND)), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.comparisonsRepo.byId).not.toHaveBeenCalled();
  });
});
