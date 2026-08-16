import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DEFAULT_APPEARANCE, CreateCardImageRequest } from '@pendi/types';
import type { CardImageRow } from '@pendi/data';

// The renderer is stubbed here so this file can test the SERVING LOGIC —
// caching, expiry, the single 404 — without rasterising anything, and so that
// "did this request draw a picture?" is a question with a countable answer.
// `cards.render.spec.ts` is the other half: it stubs nothing and draws a real
// PNG, which is what actually pins the CommonJS-require finding.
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

/** A card that reads `title` off its spec and refuses anything else. */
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

  const memberships = new Map<string, { status: string }>();
  const members = {
    get: jest.fn(
      async (comparisonId: string, userId: string) =>
        memberships.get(`${comparisonId}::${userId}`) ?? null,
    ),
  };

  const svc = new CardsService(
    rows as never,
    new WatchingCardMintPolicy(members as never),
    registry ?? { progress: fakeCard('progress') },
  );
  return { svc, rows, store, members, memberships };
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
      // A digest that follows the SPEC, so two cards with the same content
      // share a key and two with different content do not — the property the
      // real digest has, which is what the cache is keyed on.
      digest: `digest-${JSON.stringify(spec)}`,
    }),
  );
});

// ── The token is the capability ─────────────────────────────────────────────
//
// docs/CARD_IMAGES.md §"The privacy story" point 1: "Nothing in it derives from
// a user id, a comparison id or a timestamp, so it cannot be guessed or
// walked." These assert that as a property of the output rather than trusting
// the one line that produces it.

describe('the minted id', () => {
  it('is 128 bits of hex and nothing else', async () => {
    const { svc } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec), ROOT);
    expect(ref.id).toMatch(/^[0-9a-f]{32}$/);
    expect(ref.url).toBe(`${ROOT}/cards/${ref.id}.png`);
  });

  it('is drawn fresh for identical input, so it derives from no input at all', async () => {
    const { svc } = build();
    // Same user, same kind, same spec, same appearance, same instant-ish. A id
    // that were a hash or an encoding of ANY of those would repeat here; 500
    // distinct answers means the only thing feeding it is the CSPRNG.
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
    // And the filename in the URL is the token ALONE — never a name, never a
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
    // `CreateCardImageRequest` names neither, so a client that sends them has
    // them stripped by the parse — this pins that the DTO stays un-widened.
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

// ── One 404, five ways to earn it ───────────────────────────────────────────

describe('serving refuses everything the same way', () => {
  it('answers null for unknown, expired, malformed, withdrawn and broken alike', async () => {
    const { svc, store } = build();

    const live = await svc.mint(OWNER, req('progress', goodSpec), ROOT);

    // expired — a real row, real token, one second past its expiry
    const expired = await svc.mint(OWNER, req('progress', goodSpec, 60), ROOT);
    const expiredRow = store.get(expired.id) as CardImageRow;
    expiredRow.expiresAt = new Date(Date.now() - 1000).toISOString();

    // a row whose kind nobody serves any more
    const withdrawn = await svc.mint(OWNER, req('progress', goodSpec), ROOT);
    (store.get(withdrawn.id) as CardImageRow).kind = 'retired-card';

    // a render that throws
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

    // …and the one card that should work, does — otherwise the test above
    // passes for a service that returns null to everything.
    expect(await svc.renderById(live.id)).not.toBeNull();
  });

  it('never renders for an expired card', async () => {
    const { svc, store } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec, 60), ROOT);
    (store.get(ref.id) as CardImageRow).expiresAt = new Date(
      Date.now() - 1,
    ).toISOString();

    expect(await svc.renderById(ref.id)).toBeNull();
    // Expiry is enforced BEFORE any work: an expired card that still drew its
    // picture would cost the same as a live one and take the same time, which
    // is the timing difference the single 404 exists to avoid.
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

// ── Expiry, and the header that must not outlive it ─────────────────────────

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

// ── Lazy, then cached ───────────────────────────────────────────────────────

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

  it('keeps a live max-age on a cached card rather than freezing the first one', async () => {
    const { svc, store } = build();
    const ref = await svc.mint(OWNER, req('progress', goodSpec, 3600), ROOT);
    const first = await svc.renderById(ref.id);

    // Wind the row's expiry closer; the cached BYTES are still right but the
    // header must not be, or a cache would be told to hold it past the end.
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
    // A blob written by a client that knew a field we do not. The renderer must
    // still be handed a valid appearance rather than the garbage.
    (store.get(ref.id) as CardImageRow).appearance = { theme: 'nonsense' };

    expect(await svc.renderById(ref.id)).not.toBeNull();
    const appearance = renderCardMock.mock.calls[0]?.[2];
    expect(appearance).toEqual(DEFAULT_APPEARANCE);
  });
});

// ── Fail-closed minting ─────────────────────────────────────────────────────

describe('minting is refused unless somebody decided who may', () => {
  it('refuses a kind the renderer does not have', async () => {
    const { svc, rows } = build();
    await expect(
      svc.mint(OWNER, req('no-such-card', goodSpec), ROOT),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(rows.mint).not.toHaveBeenCalled();
  });

  it('refuses a registered kind that nobody has classified', async () => {
    // The property that matters for every card not yet written: adding one to
    // the renderer's registry does NOT make it mintable. Revert the fail-closed
    // branch and this is the test that notices.
    const { svc, rows } = build({
      progress: fakeCard('progress'),
      unclassified: fakeCard('unclassified'),
    });

    await expect(
      svc.mint(OWNER, req('unclassified', goodSpec), ROOT),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(rows.mint).not.toHaveBeenCalled();

    // …while the classified one beside it still works, so the refusal is about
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

// ── The ruling: only a member, and only their own frontier ──────────────────

describe('a watching card', () => {
  const CMP = 'cmp1';
  const watchingRegistry: CardRegistry = {
    progress: fakeCard('progress'),
    watching: fakeCard('watching'),
  };
  const spec = (comparisonId: string, viewerId: string) => ({
    title: 'Show',
    comparisonId,
    viewerId,
  });

  it('mints for an accepted member drawn to their own frontier', async () => {
    const w = build(watchingRegistry);
    w.memberships.set(`${CMP}::${OWNER}`, { status: 'accepted' });

    const ref = await w.svc.mint(
      OWNER,
      req('watching', spec(CMP, OWNER)),
      ROOT,
    );
    expect(ref.id).toMatch(/^[0-9a-f]{32}$/);
    expect(w.rows.mint).toHaveBeenCalledTimes(1);
  });

  it('refuses a member asking for somebody else’s frontier', async () => {
    // THE ruling. This person is a legitimate member — they pass every
    // membership check — and they are still refused, because membership
    // authorizes a picture of your own view and of nobody else's.
    const w = build(watchingRegistry);
    w.memberships.set(`${CMP}::${OWNER}`, { status: 'accepted' });
    w.memberships.set(`${CMP}::${STRANGER}`, { status: 'accepted' });

    await expect(
      w.svc.mint(OWNER, req('watching', spec(CMP, STRANGER)), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.rows.mint).not.toHaveBeenCalled();
  });

  it('refuses a non-member, a pending member, and an unknown comparison', async () => {
    const w = build(watchingRegistry);
    w.memberships.set(`${CMP}::${STRANGER}`, { status: 'pending' });

    // never invited
    await expect(
      w.svc.mint(OWNER, req('watching', spec(CMP, OWNER)), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // invited but has not accepted — not yet in the group, so not yet entitled
    // to publish a picture of it
    await expect(
      w.svc.mint(STRANGER, req('watching', spec(CMP, STRANGER)), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // no such comparison at all
    await expect(
      w.svc.mint(OWNER, req('watching', spec('nope', OWNER)), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(w.rows.mint).not.toHaveBeenCalled();
  });

  it('refuses a spec that declines to say what it is of', async () => {
    const w = build(watchingRegistry);
    w.memberships.set(`${CMP}::${OWNER}`, { status: 'accepted' });

    for (const bad of [
      { title: 'Show' }, // neither field
      { title: 'Show', comparisonId: CMP }, // no viewerId to check
      { title: 'Show', viewerId: OWNER }, // nothing to check membership against
      { title: 'Show', comparisonId: '', viewerId: OWNER },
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
    w.memberships.set(`${CMP}::${STRANGER}`, { status: 'pending' });

    const messages = new Set<string>();
    for (const [user, s] of [
      [OWNER, spec(CMP, OWNER)], // not a member
      [STRANGER, spec(CMP, STRANGER)], // pending
      [OWNER, spec('unknown-cmp', OWNER)], // no such comparison
      [OWNER, spec(CMP, STRANGER)], // someone else's frontier
      [OWNER, { title: 'x' }], // unreadable spec
    ] as const) {
      await w.svc
        .mint(user, req('watching', s), ROOT)
        .catch((e: Error) => messages.add(e.message));
    }
    expect(messages.size).toBe(1);
  });

  it('does not ask the database when the frontier is already wrong', async () => {
    // Check order is load-bearing: refusing someone else's frontier without a
    // lookup means that probe learns nothing about whether the comparison is
    // real, not even from how long the answer took.
    const w = build(watchingRegistry);
    await expect(
      w.svc.mint(OWNER, req('watching', spec(CMP, STRANGER)), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.members.get).not.toHaveBeenCalled();
  });
});
