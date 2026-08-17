// The API really can draw a card — proved by drawing one.
//
// **This file exists because of a module-format hazard, and it is the only
// thing that can catch it.** The API is CommonJS (`ts-jest` here, `nest build`
// to CJS in production) and `@pendi/card-images` pulls in satori and
// `@resvg/resvg-js`. satori is `"type": "module"`; it ships a `require`
// condition (`dist/index.cjs`) and resvg is native CJS, so `require()` works
// today — but nothing in `tsc` checks that. A satori major that drops its CJS
// build, or a bundler change that stops emitting `dist/index.js`, is invisible
// to every type check and every mocked test, and would first be noticed as an
// API that will not boot.
//
// So: no `jest.mock` in this file, on purpose. It requires the real package
// through the real service and asserts real PNG bytes come back.

import { ForbiddenException } from '@nestjs/common';
import { DEFAULT_APPEARANCE, CreateCardImageRequest } from '@pendi/types';
import type { WatchingCardSpec } from '@pendi/card-images';
import type { CardImageRow } from '@pendi/data';
import { WatchingCardMintPolicy } from './card-mint-policy';
import { CardsService, cardRegistry } from './cards.service';

const OWNER = 'user:owner';
const FRIEND = 'user:friend';
const ROOT = 'https://pendi.example/api';

/** The PNG signature, as a file must start. */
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
  // This file draws real pixels for the `progress` card, which is self-only and
  // never reaches the mint policy — so the policy's dependencies are stubs that
  // refuse everything. `cards.service.spec.ts` is where consent is exercised.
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

/** The reference card's spec — a week, two of the days logged. */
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
  // satori loads fonts and rasterises; generous, and still far under the
  // default only because the fonts are read once per process.
  jest.setTimeout(60_000);

  it('serves genuine PNG bytes through the whole mint-then-fetch path', async () => {
    const { svc } = build();

    const ref = await svc.mint(OWNER, mintReq(), ROOT);
    const served = await svc.renderById(ref.id);

    expect(served).not.toBeNull();
    // A real PNG, not an empty buffer and not an SVG string that happened to
    // survive. The magic bytes are the whole point of asserting here.
    expect(served?.png.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(served?.png.byteLength).toBeGreaterThan(1000);
  });

  it('takes the alt text from the card itself, not from the caller', async () => {
    const { svc } = build();
    const ref = await svc.mint(OWNER, mintReq(), ROOT);
    // bot-core's floor is that the words stand alone, so a card that could not
    // describe itself would have no business being drawn.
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
    // The appearance is snapshotted per row and actually reaches the drawing —
    // if it did not, these would be byte-identical.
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
    // Not a timing assertion about the renderer — just that the second fetch
    // did not go anywhere near satori. A real render of this card is hundreds
    // of milliseconds; a Map lookup is not.
    expect(cachedMs).toBeLessThan(50);
  });

  it('refuses to mint the reference card with a spec it cannot read', async () => {
    const { svc } = build();
    // The real `progress` card's own `alt` is what rejects this, which is the
    // point: validation is the card's, not a second copy of its schema here.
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
    // The fail-closed rule read the other way round: every card the package
    // actually ships must be mintable, or the route is dead for it. This is the
    // test that fails the day a card lands without a line in card-mint-policy.ts
    // — which is the loud failure the design is for.
    const { svc } = build();
    const kinds = Object.keys(cardRegistry());
    // The loop below asserts nothing for a kind that mints cleanly, so an empty
    // registry would sail through it. Naming the shipped set here is what keeps
    // this test from certifying a registry it never actually walked.
    expect(kinds.sort()).toEqual([
      'allowance',
      'balance',
      'progress',
      'watching',
    ]);
    for (const kind of Object.keys(cardRegistry())) {
      const definition = cardRegistry()[kind];
      expect(definition).toBeDefined();
      // A spec this card can read is not knowable generically, so this asserts
      // only that the refusal is never the "no mint policy" one.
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

// ── The real card meeting the real rule ─────────────────────────────────────
//
// **Neither half of this could be proved where it was written, and that is why
// it is here.** `cards.service.spec.ts` proves every consent refusal, but it
// `jest.mock`s `@pendi/card-images` away and drives a stub card whose spec is
// `{ title }` — so it has never once shown that the card the package actually
// ships carries the fields the rule reads. The package's own suite draws the
// real `watching` card in full, but knows nothing about mint policy, sessions
// or comparisons. The contract between them is enforced at RUNTIME, by a zod
// shape in one repo read against an interface in another, and `tsc` cannot see
// across the gap: a `watching` card missing `comparisonId` type-checks
// perfectly and answers 403 to every mint forever.
//
// So this block does the one thing only a merged tree can: it hands B's real
// `watchingCard` to A's real `WatchingCardMintPolicy` and watches what happens.
//
// The comparison world is a small duplicate of `cards.service.spec.ts`'s. That
// is deliberate rather than lazy — the two files take OPPOSITE postures on
// mocking the card package (that file mocks it, this file must never), so a
// shared harness module would have to be imported into a file whose whole
// purpose is to import the real thing.
describe('the shipped watching card, against the real mint policy', () => {
  jest.setTimeout(60_000);

  const CMP = 'cmp1';

  /** A friend-scope comparison with both members accepted and the friendship
   *  live. Each test then breaks exactly one thing. */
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
   * A spec the REAL card can draw and the REAL policy can check.
   *
   * Both halves matter, and `people` is now where they MEET: `watchingCard.draw`
   * and `alt` read each row's `name` and `point`, the policy reads each row's
   * `id`, and there is no longer a second field naming people for one of them to
   * be checked against while the other draws something else. A spec satisfying
   * only one half is the exact failure this file exists to catch.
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

    // The alt is the card's own, computed from `people` — proof the policy let
    // through a spec the card could genuinely read, rather than one that merely
    // satisfied the policy's three fields.
    expect(ref.alt).toContain('Dungeon Meshi');
    expect(ref.alt).toContain('you on 6');
    expect(ref.alt).toContain('Sam past your spot');

    const served = await svc.renderById(ref.id);
    expect(served?.png.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(served?.png.byteLength).toBeGreaterThan(1000);
  });

  it('withholds the covered position from the served alt, all the way through', async () => {
    // The spoiler rule survives the round trip. Sam's point carries no number
    // at all, so there is no way for one to reach the text — but this is the
    // assertion that would notice if a future spec started carrying one.
    const { svc } = buildWatching();
    const ref = await svc.mint(OWNER, mintReq(watchingSpec()), ROOT);
    // A position reads as "<who> on <n>", so that phrase is the thing to
    // forbid. An earlier revision of this line forbade any digit near Sam and
    // failed on "Aug 3, 2025" — the DAY, which is deliberately allowed and is
    // asserted two lines down. Forbidding digits would have made the two
    // assertions contradict each other.
    expect(ref.alt).not.toMatch(/Sam[^,]*\bon \d/);
    expect(ref.alt).toContain('you on 6');
    // The day is not a position and is company rather than a spoiler, so it
    // does cross.
    expect(ref.alt).toContain('last watched Aug 3, 2025');
  });

  // ── Refusal 1: a spec the card can draw but the policy cannot check ───────
  it('refuses a spec the card draws perfectly but that says nothing checkable', async () => {
    // THE trap this merge exists to close. Strip the identity fields and what is
    // left is a completely valid drawing input — `alt` reads it without
    // complaint — so nothing before the policy objects. Had the card shipped
    // without those fields, this is the shape every real mint would have had,
    // and every one of them would have answered 403.
    //
    // Both halves of the identity are stripped, because they now fail
    // differently: dropping `comparisonId`/`viewerId` leaves the policy with no
    // question to ask, while dropping the per-row `id` leaves it a question with
    // no subject. The card cannot tell the difference — it draws a name and a
    // point either way — which is exactly why the parse has to.
    const { svc, rows } = buildWatching();
    const drawable = watchingSpec();
    const { comparisonId, viewerId, ...rest } = drawable;
    expect(comparisonId && viewerId).toBeTruthy();
    // The whole spec with ONLY the row ids removed, so this case is refused by
    // the missing ids and by nothing else — `comparisonId` and `viewerId` are
    // both still there and both still correct.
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

  // ── Refusal 2: drawn to somebody else's frontier ──────────────────────────
  it('refuses a member asking for a card drawn to somebody else’s frontier', async () => {
    const { svc, rows } = buildWatching();
    await expect(
      svc.mint(OWNER, mintReq(watchingSpec({ viewerId: FRIEND })), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rows.mint).not.toHaveBeenCalled();
  });

  // ── Refusal 3: drawing somebody the minter may not name ───────────────────
  it('refuses to draw somebody who has blocked the minter, and mints without them', async () => {
    const { svc, rows, setBlocked } = buildWatching();
    setBlocked([FRIEND]);

    // Sam's id lives on Sam's DRAWN ROW, so the refusal and the picture are
    // reading one array. Against the real card this is the composition that
    // matters: there is no spec that draws this row and is checked as though it
    // did not, because there is nothing else for the policy to be checking.
    await expect(
      svc.mint(OWNER, mintReq(watchingSpec()), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rows.mint).not.toHaveBeenCalled();

    // And the same person, drawing only themselves, is still served — the
    // refusal is about who appears, not about them.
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

  // ── #52: no row reaches a pixel without reaching the filter ───────────────
  it('refuses a row it would really have drawn, with nothing else in the spec naming them', async () => {
    // The exploit as it ran, put in front of the shipped card rather than a
    // stub — because the thing that made it exploitable was that the card was
    // perfectly happy to draw a row the policy never saw.
    //
    // Isolation: this fixture's friendship edge stays accepted through a block
    // (blocking severs the friendship in production, but a circle or a grown
    // friend-scope comparison leaves both parties live), so the frontier,
    // comparison-exists, accepted-member and live-consent refusals all pass and
    // only the visibility filter can fire. Named rather than numbered: this
    // file's own section headers count its tests, `card-mint-policy.ts` numbers
    // four rules, and the two do not line up.
    //
    // **What is refused here is the ID, not the string 'S'.** `name` is free
    // client text checked by nothing, so the identical alt is still mintable by
    // captioning the minter's OWN row 'S'. That is forgery rather than
    // disclosure and `card-mint-policy.ts` carries the bound; do not read the
    // assertion below as saying this picture cannot exist.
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
          // The blocked person, under an initial that resolves to nobody, at a
          // position retained from before the block.
          {
            id: FRIEND,
            name: 'S',
            joinedAt: '2026-01-02T00:00:00.000Z',
            point: { kind: 'open', furthest: 3 },
          },
        ],
      }),
      // The old declaration, still present and still naming only the minter.
      // The server does not read it, so it cannot vouch for the row above.
      memberIds: [OWNER],
    };

    // The real card is delighted to publish that row — that is the hazard, and
    // the assertion has to come from the shipped `alt` rather than be asserted
    // about it, or this test proves only that a stub said yes.
    expect(cardRegistry().watching.alt(exploit)).toContain('S on 3');

    await expect(
      svc.mint(OWNER, mintReq(exploit), ROOT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rows.mint).not.toHaveBeenCalled();

    // The other direction, from the identical spec: lift the block and the
    // picture mints and says exactly what it always would have. Without this
    // the refusal above is satisfied by a policy that refuses everything.
    setBlocked([]);
    const ref = await svc.mint(OWNER, mintReq(exploit), ROOT);
    expect(ref.alt).toContain('S on 3');
    const served = await svc.renderById(ref.id);
    expect(served?.png.subarray(0, 8)).toEqual(PNG_MAGIC);
  });

  // ── Every shipped card, not just the reference one ────────────────────────
  it('rasterises all four kinds through the CommonJS build', async () => {
    // This file's whole reason for existing is that the CJS `require` of a
    // package pulling in satori and resvg is invisible to `tsc`. Drawing ONE
    // card proved the package loads; it did not prove that each card's own
    // draw tree survives the CJS bundle, which is a per-card property — a
    // bundler that dropped or mangled one card's module would still serve the
    // reference card perfectly and fail only on the kind nobody rendered here.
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

    // `watching` needs a minter the policy will allow, so it comes through the
    // permitting world rather than the refusing one.
    const { svc } = buildWatching();
    const ref = await svc.mint(OWNER, mintReq(watchingSpec()), ROOT);
    const served = await svc.renderById(ref.id);
    expect(served?.png.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(served?.png.byteLength).toBeGreaterThan(1000);
  });

  // ── Every shipped card's `alt` is real validation ─────────────────────────
  it('lets every shipped card reject a spec it cannot read', async () => {
    // `alt` is the ONLY spec validation the mint route has — a card owns its
    // schema and does not export one — so a card whose `alt` shrugged at
    // nonsense would let that nonsense reach an unauthenticated render, which
    // answers 404 to everything and would leave a log line as the only trace.
    // Asserted for all four rather than for the reference card alone.
    for (const [kind, definition] of Object.entries(cardRegistry())) {
      expect(() => definition.alt({ title: 'Nothing else' })).toThrow();
      expect(() => definition.alt(null)).toThrow();
      expect(kind).toBeTruthy();
    }
  });
});
