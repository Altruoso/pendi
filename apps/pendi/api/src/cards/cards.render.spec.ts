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

import { DEFAULT_APPEARANCE, CreateCardImageRequest } from '@pendi/types';
import type { CardImageRow } from '@pendi/data';
import { WatchingCardMintPolicy } from './card-mint-policy';
import { CardsService, cardRegistry } from './cards.service';

const OWNER = 'user:owner';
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
