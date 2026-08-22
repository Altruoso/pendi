// The API really can draw a card — proved by drawing one, so **no `jest.mock`
// in this file, on purpose.**
//
// The hazard is the module format. The API is CommonJS (`ts-jest` here, `nest
// build` to CJS in production) and `@pendi/card-images` pulls in satori, which
// is `"type": "module"` and works only through its `require` condition. A satori
// major that drops its CJS build is invisible to every type check and every
// mocked test, and would first be noticed as an API that will not boot.

import { ForbiddenException } from '@nestjs/common';
import { DEFAULT_APPEARANCE, CreateCardImageRequest } from '@pendi/types';
import type { WatchingCardSpec } from '@pendi/card-images';
import type { CardImageRow } from '@pendi/data';
import { WatchingCardMintPolicy } from './card-mint-policy';
import { CardsService, cardRegistry } from './cards.service';

const OWNER = 'user:owner';
const FRIEND = 'user:friend';
const ROOT = 'https://pendi.example/api';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function build() {
  const store = new Map<string, CardImageRow>();
  const rows = {
    mint: jest.fn(async (row: CardImageRow) => {
      store.set(row.id, row);
    }),
    byId: jest.fn(async (id: string) => store.get(id) ?? null),
    deleteExpired: jest.fn(async () => undefined),
  };
  // `progress` is self-only and never reaches the mint policy, so the policy's
  // dependencies here refuse everything.
  const refuses = {
    byId: jest.fn(async () => null),
    listByComparison: jest.fn(async () => []),
    between: jest.fn(async () => null),
    get: jest.fn(async () => null),
    blockedEitherWayIds: jest.fn(async () => []),
  };
  const svc = new CardsService(
    rows as never,
    new WatchingCardMintPolicy(
      refuses as never,
      refuses as never,
      refuses as never,
      refuses as never,
      refuses as never,
    ),
    cardRegistry(),
  );
  return { svc, store };
}

const spec = {
  title: 'Reading',
  unit: 'pages',
  days: [
    '2026-08-03',
    '2026-08-04',
    '2026-08-05',
    '2026-08-06',
    '2026-08-07',
    '2026-08-08',
    '2026-08-09',
  ],
  counts: { '2026-08-03': 12, '2026-08-06': 30 },
  goal: 20,
  note: 'Two good days this week.',
};

const mintReq = () =>
  CreateCardImageRequest.parse({
    kind: 'progress',
    spec,
    appearance: DEFAULT_APPEARANCE,
  });

describe('drawing a real card from the CommonJS API', () => {
  // satori loads fonts and rasterises for real.
  jest.setTimeout(60_000);

  it('serves genuine PNG bytes through the whole mint-then-fetch path', async () => {
    const { svc } = build();

    const ref = await svc.mint(OWNER, mintReq(), ROOT);
    const served = await svc.renderById(ref.id);

    expect(served).not.toBeNull();
    expect(served?.png.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(served?.png.byteLength).toBeGreaterThan(1000);
  });

  it('takes the alt text from the card itself, not from the caller', async () => {
    const { svc } = build();
    const ref = await svc.mint(OWNER, mintReq(), ROOT);
    expect(ref.alt).toContain('Reading');
    expect(ref.alt).toContain('2 of 7 days');
  });

  it('draws the person’s own theme, and a different theme is different bytes', async () => {
    const { svc } = build();

    const dawn = await svc.mint(OWNER, mintReq(), ROOT);
    const umber = await svc.mint(
      OWNER,
      CreateCardImageRequest.parse({
        kind: 'progress',
        spec,
        appearance: {
          theme: 'umber',
          accent: 'honey',
          style: 'neobrutalist',
          appFont: 'opendyslexic',
        },
      }),
      ROOT,
    );

    const a = await svc.renderById(dawn.id);
    const b = await svc.renderById(umber.id);

    expect(a?.png.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(b?.png.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(a?.png.equals(b?.png as Buffer)).toBe(false);
  });

  it('renders once and serves the cached bytes after', async () => {
    const { svc } = build();
    const ref = await svc.mint(OWNER, mintReq(), ROOT);

    const first = await svc.renderById(ref.id);
    const started = Date.now();
    const second = await svc.renderById(ref.id);
    const cachedMs = Date.now() - started;

    expect(second?.png.equals(first?.png as Buffer)).toBe(true);
    // Not a timing assertion about the renderer: a real render is hundreds of
    // milliseconds, a Map lookup is not.
    expect(cachedMs).toBeLessThan(50);
  });

  it('refuses to mint the reference card with a spec it cannot read', async () => {
    const { svc } = build();
    // The real card's own `alt` does the rejecting; there is no second copy of
    // its schema here.
    await expect(
      svc.mint(
        OWNER,
        CreateCardImageRequest.parse({
          kind: 'progress',
          spec: { title: 'Reading' },
          appearance: DEFAULT_APPEARANCE,
        }),
        ROOT,
      ),
    ).rejects.toThrow();
  });

  it('has a registry whose every kind is classified for minting', async () => {
    const { svc } = build();
    const kinds = Object.keys(cardRegistry());
    // The loop below asserts nothing for a kind that mints cleanly, so an empty
    // registry would sail through it.
    expect(kinds.sort()).toEqual([
      'allowance',
      'balance',
      'progress',
      'watching',
    ]);
    for (const kind of Object.keys(cardRegistry())) {
      const definition = cardRegistry()[kind];
      expect(definition).toBeDefined();
      // A spec every card can read is not knowable generically, so all this
      // asserts is that the refusal is never the "no mint policy" one.
      await svc
        .mint(
          OWNER,
          CreateCardImageRequest.parse({
            kind,
            spec,
            appearance: DEFAULT_APPEARANCE,
          }),
          ROOT,
        )
        .catch((e: Error) => {
          expect(e.message).not.toContain('no mint policy');
        });
    }
  });
});

// **Neither half of this could be proved where it was written.**
// `cards.service.spec.ts` proves every consent refusal but `jest.mock`s
// `@pendi/card-images` away and drives a stub card whose spec is `{ title }`;
// the package's own suite draws the real `watching` card and knows nothing about
// mint policy. The contract between them is enforced at RUNTIME and `tsc` cannot
// see across the gap: a `watching` card missing `comparisonId` type-checks
// perfectly and answers 403 to every mint forever.
//
// The comparison world below duplicates `cards.service.spec.ts`'s rather than
// sharing one, because the two files take OPPOSITE postures on mocking the card
// package and a shared harness would have to be imported into a file whose whole
// purpose is to import the real thing.
describe('the shipped watching card, against the real mint policy', () => {
  jest.setTimeout(60_000);

  const CMP = 'cmp1';

  /** Both members accepted and the friendship live; each test breaks exactly
   *  one thing. */
  function buildWatching() {
    const store = new Map<string, CardImageRow>();
    const roster = [
      {
        user: OWNER,
        status: 'accepted',
        role: 'owner',
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        user: FRIEND,
        status: 'accepted',
        role: 'member',
        joinedAt: '2026-01-02T00:00:00.000Z',
      },
    ];
    let blocked: string[] = [];

    const rows = {
      mint: jest.fn(async (row: CardImageRow) => {
        store.set(row.id, row);
      }),
      byId: jest.fn(async (id: string) => store.get(id) ?? null),
      deleteExpired: jest.fn(async () => undefined),
    };
    const comparisons = {
      byId: jest.fn(async (id: string) =>
        id === CMP ? { id, scope: 'friend', owner: OWNER } : null,
      ),
    };
    const members = { listByComparison: jest.fn(async () => roster) };
    const friendships = {
      between: jest.fn(async () => ({ status: 'accepted' })),
    };
    const circleMembers = { get: jest.fn(async () => null) };
    const blocks = { blockedEitherWayIds: jest.fn(async () => blocked) };

    const svc = new CardsService(
      rows as never,
      new WatchingCardMintPolicy(
        comparisons as never,
        members as never,
        friendships as never,
        circleMembers as never,
        blocks as never,
      ),
      cardRegistry(),
    );
    return {
      svc,
      rows,
      roster,
      setBlocked: (ids: string[]) => {
        blocked = ids;
      },
    };
  }

  /**
   * A spec the REAL card can draw and the REAL policy can check. `people` is
   * where they MEET — `draw` and `alt` read each row's `name` and `point`, the
   * policy reads each row's `id`, and no second field names people — so a spec
   * satisfying only one half is the failure this file exists to catch.
   */
  const watchingSpec = (
    over: Partial<WatchingCardSpec> = {},
  ): WatchingCardSpec => ({
    comparisonId: CMP,
    viewerId: OWNER,
    title: 'Dungeon Meshi',
    unit: 'episodes',
    people: [
      {
        id: OWNER,
        name: 'Robin',
        joinedAt: '2026-01-01T00:00:00.000Z',
        point: { kind: 'open', furthest: 6 },
        you: true,
      },
      {
        id: FRIEND,
        name: 'Sam',
        joinedAt: '2026-01-02T00:00:00.000Z',
        point: { kind: 'covered', lastWatched: 'Aug 3, 2025' },
      },
    ],
    ...over,
  });

  const mintReq = (spec: unknown) =>
    CreateCardImageRequest.parse({
      kind: 'watching',
      spec,
      appearance: DEFAULT_APPEARANCE,
    });

  it('mints for an accepted, live member and serves real bytes', async () => {
    const { svc, rows } = buildWatching();

    const ref = await svc.mint(OWNER, mintReq(watchingSpec()), ROOT);
    expect(rows.mint).toHaveBeenCalledTimes(1);

    // The card's own alt, computed from `people` — proof the policy let through
    // a spec the card could genuinely read, not one that merely satisfied the
    // policy's three fields.
    expect(ref.alt).toContain('Dungeon Meshi');
    expect(ref.alt).toContain('you on 6');
    expect(ref.alt).toContain('Sam past your spot');

    const served = await svc.renderById(ref.id);
    expect(served?.png.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(served?.png.byteLength).toBeGreaterThan(1000);
  });

  it('withholds the covered position from the served alt, all the way through', async () => {
    // Nothing in a `covered` point carries a number today; this is the assertion
    // that would notice if a future spec started carrying one.
    const { svc } = buildWatching();
    const ref = await svc.mint(OWNER, mintReq(watchingSpec()), ROOT);
    // A position reads as "<who> on <n>", which is why the pattern is that
    // phrase: forbidding any digit near Sam would contradict the allowed day two
    // lines down.
    expect(ref.alt).not.toMatch(/Sam[^,]*\bon \d/);
    expect(ref.alt).toContain('you on 6');
    // A day is company rather than a spoiler, so it does cross.
    expect(ref.alt).toContain('last watched Aug 3, 2025');
  });

  it('refuses a spec the card draws perfectly but that says nothing checkable', async () => {
    // Both halves of the identity are stripped, because they fail differently:
    // dropping `comparisonId`/`viewerId` leaves the policy with no question to
    // ask, dropping the per-row `id` leaves it a question with no subject. The
    // card cannot tell the difference — it draws a name and a point either way —
    // which is exactly why the parse has to.
    const { svc, rows } = buildWatching();
    const drawable = watchingSpec();
    const { comparisonId, viewerId, ...rest } = drawable;
    expect(comparisonId && viewerId).toBeTruthy();
    // ONLY the row ids removed, so this case is refused by the missing ids and
    // by nothing else.
    const anonymous = {
      ...drawable,
      people: drawable.people.map(({ id, ...person }) => {
        expect(id).toBeTruthy();
        return person;
      }),
    };

    for (const bad of [rest, anonymous]) {
      // The card is perfectly happy with it — that is the whole hazard.
      expect(cardRegistry().watching.alt(bad)).toContain('Dungeon Meshi');
      await expect(svc.mint(OWNER, mintReq(bad), ROOT)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }
    expect(rows.mint).not.toHaveBeenCalled();
  });

  it('refuses a member asking for a card drawn to somebody else’s frontier', async () => {
    const { svc, rows } = buildWatching();
    await expect(
      svc.mint(OWNER, mintReq(watchingSpec({ viewerId: FRIEND })), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rows.mint).not.toHaveBeenCalled();
  });

  it('refuses to draw somebody who has blocked the minter, and mints without them', async () => {
    const { svc, rows, setBlocked } = buildWatching();
    setBlocked([FRIEND]);

    // Sam's id lives on Sam's DRAWN ROW, so the refusal and the picture read one
    // array: no spec can draw this row and be checked as though it did not.
    await expect(
      svc.mint(OWNER, mintReq(watchingSpec()), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rows.mint).not.toHaveBeenCalled();

    // The refusal is about who appears, not about the minter.
    const alone = watchingSpec({
      people: [
        {
          id: OWNER,
          name: 'Robin',
          joinedAt: '2026-01-01T00:00:00.000Z',
          point: { kind: 'open', furthest: 6 },
          you: true,
        },
      ],
    });
    const ref = await svc.mint(OWNER, mintReq(alone), ROOT);
    expect(ref.alt).toContain('you on 6');
    expect(ref.alt).not.toContain('Sam');
  });

  it('refuses a row it would really have drawn, with nothing else in the spec naming them', async () => {
    // The #52 exploit as it ran, in front of the shipped card rather than a stub
    // — what made it exploitable was that the card was perfectly happy to draw a
    // row the policy never saw.
    //
    // Isolation: this fixture's friendship edge stays accepted through a block
    // (blocking severs the friendship in production, but a circle or a grown
    // friend-scope comparison leaves both parties live), so the frontier,
    // comparison-exists, accepted-member and live-consent refusals all pass and
    // only the visibility filter can fire.
    //
    // **What is refused here is the ID, not the string 'S'.** `name` is free
    // client text checked by nothing, so the identical alt is still mintable by
    // captioning the minter's OWN row 'S' — forgery rather than disclosure, and
    // `card-mint-policy.ts` carries that bound.
    const { svc, rows, setBlocked } = buildWatching();
    setBlocked([FRIEND]);

    const exploit = {
      ...watchingSpec({
        people: [
          {
            id: OWNER,
            name: 'Robin',
            joinedAt: '2026-01-01T00:00:00.000Z',
            point: { kind: 'open', furthest: 6 },
            you: true,
          },
          // The blocked person, under an initial that resolves to nobody.
          {
            id: FRIEND,
            name: 'S',
            joinedAt: '2026-01-02T00:00:00.000Z',
            point: { kind: 'open', furthest: 3 },
          },
        ],
      }),
      // Names only the minter, and the server does not read it, so it cannot
      // vouch for the row above.
      memberIds: [OWNER],
    };

    // Read from the shipped `alt` rather than asserted about it: the real card
    // is delighted to publish that row, and that is the hazard.
    expect(cardRegistry().watching.alt(exploit)).toContain('S on 3');

    await expect(
      svc.mint(OWNER, mintReq(exploit), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rows.mint).not.toHaveBeenCalled();

    // Without the other direction from the identical spec, the refusal above is
    // satisfied by a policy that refuses everything.
    setBlocked([]);
    const ref = await svc.mint(OWNER, mintReq(exploit), ROOT);
    expect(ref.alt).toContain('S on 3');
    const served = await svc.renderById(ref.id);
    expect(served?.png.subarray(0, 8)).toEqual(PNG_MAGIC);
  });

  it('rasterises all four kinds through the CommonJS build', async () => {
    // Surviving the CJS bundle is a PER-CARD property: a bundler that dropped or
    // mangled one card's module would still serve the reference card perfectly
    // and fail only on the kind nobody rendered.
    const selfOnly = {
      progress: spec,
      balance: {
        tense: 'today',
        rows: [
          {
            label: 'Sleep',
            color: 'var(--kind-rest)',
            value: 450,
            floor: 420,
            ceil: 540,
            target: 480,
            amount: 'slept 7½h of 8h',
          },
        ],
      },
      allowance: {
        entitled: true,
        usage: {
          tokensUsed: 250,
          tokenBudget: 1000,
          periodDays: 30,
          exhausted: false,
        },
      },
    };

    for (const [kind, cardSpec] of Object.entries(selfOnly)) {
      const { svc } = build();
      const ref = await svc.mint(
        OWNER,
        CreateCardImageRequest.parse({
          kind,
          spec: cardSpec,
          appearance: DEFAULT_APPEARANCE,
        }),
        ROOT,
      );
      const served = await svc.renderById(ref.id);
      expect(served?.png.subarray(0, 8)).toEqual(PNG_MAGIC);
      expect(served?.png.byteLength).toBeGreaterThan(1000);
    }

    // `watching` needs a minter the policy will allow.
    const { svc } = buildWatching();
    const ref = await svc.mint(OWNER, mintReq(watchingSpec()), ROOT);
    const served = await svc.renderById(ref.id);
    expect(served?.png.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(served?.png.byteLength).toBeGreaterThan(1000);
  });

  it('lets every shipped card reject a spec it cannot read', async () => {
    // `alt` is the ONLY spec validation the mint route has — a card owns its
    // schema and does not export one — so a card whose `alt` shrugged at
    // nonsense would let it reach an unauthenticated render, which answers 404
    // to everything and leaves a log line as the only trace.
    for (const [kind, definition] of Object.entries(cardRegistry())) {
      expect(() => definition.alt({ title: 'Nothing else' })).toThrow();
      expect(() => definition.alt(null)).toThrow();
      expect(kind).toBeTruthy();
    }
  });
});
