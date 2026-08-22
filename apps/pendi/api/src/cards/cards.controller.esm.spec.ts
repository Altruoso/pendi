import { Test } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DEFAULT_APPEARANCE } from '@pendi/types';
import { CardsController, CardsPublicController } from './cards.controller';
import { CardsService } from './cards.service';
import { AuthGuard } from '../auth/auth.guard';

/**
 * The transport layer, through a real Express router, for the properties that
 * are invisible to `tsc` and to a service-level test.
 *
 * **The guard installed below REFUSES everything**, so a GET that succeeds
 * proves the guard never ran on it and a POST that 401s proves it ran there.
 * Overriding it to ALLOW — the usual shape — would prove neither, because both
 * routes then answer the same whether or not `@UseGuards` is present at all.
 *
 * `.esm.spec.ts` because `auth.guard` imports `better-auth/node`, which ships
 * ESM, and only the `esm` jest project transforms it.
 */
describe('card image transport', () => {
  let app: NestExpressApplication;

  const ID = '0123456789abcdef0123456789abcdef';
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

  const cards = {
    renderById: jest.fn(async (id: string) =>
      id === ID ? { png, maxAgeSeconds: 3600 } : null,
    ),
    mint: jest.fn(async (userId: string, _req: unknown, apiRoot: string) => ({
      id: ID,
      url: `${apiRoot}/cards/${ID}.png`,
      alt: `a card for ${userId}`,
      expiresAt: '2026-08-11T09:00:00.000Z',
    })),
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [CardsPublicController, CardsController],
      providers: [{ provide: CardsService, useValue: cards }],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate: () => {
          throw new UnauthorizedException();
        },
      })
      .compile();
    app = mod.createNestApplication<NestExpressApplication>();
    app.setGlobalPrefix('api');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    cards.renderById.mockClear();
    cards.mint.mockClear();
  });

  it('serves the picture to a caller with no credentials at all', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/cards/${ID}.png`)
      .expect(200);

    expect(res.headers['content-type']).toBe('image/png');
    expect(res.body).toEqual(png);
    expect(res.headers['cache-control']).toBe(
      'public, max-age=3600, immutable',
    );
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.headers['content-length']).toBe(String(png.byteLength));
  });

  it('refuses to mint without a session', async () => {
    await request(app.getHttpServer())
      .post('/api/cards')
      .send({ kind: 'progress', spec: {}, appearance: DEFAULT_APPEARANCE })
      .expect(401);

    expect(cards.mint).not.toHaveBeenCalled();
  });

  it('404s an id that resolves to nothing, and says nothing else', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/cards/${'f'.repeat(32)}.png`)
      .expect(404);
    expect(JSON.stringify(res.body)).not.toContain('expire');
  });

  it('404s a malformed id rather than mismatching the route', async () => {
    // The service rejects the shape; what this pins is that the request reaches
    // it as an id instead of falling off the router into another handler.
    await request(app.getHttpServer())
      .get('/api/cards/nonsense.png')
      .expect(404);
    expect(cards.renderById).toHaveBeenCalledWith('nonsense');
  });

  it('does not answer a path that is not a .png at all', async () => {
    await request(app.getHttpServer()).get(`/api/cards/${ID}`).expect(404);
    await request(app.getHttpServer()).get(`/api/cards/${ID}.jpg`).expect(404);
  });

  it('never lets the URL carry anything but the token', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/cards/${ID}.png`)
      .expect(200);
    // A filename travels everywhere the picture does — into a channel, a
    // proxy's cache, somebody's downloads folder.
    expect(res.request.url).toContain(`/${ID}.png`);
    expect(res.request.url).not.toMatch(/vs|-vs-|name/i);
  });
});

/** The same routes with the guard ALLOWING, which is the only way to reach the
 *  mint path's own behaviour. */
describe('minting a card', () => {
  let app: NestExpressApplication;
  const ID = 'abcdef0123456789abcdef0123456789';

  const cards = {
    renderById: jest.fn(async () => null),
    mint: jest.fn(async (userId: string, _req: unknown, apiRoot: string) => ({
      id: ID,
      url: `${apiRoot}/cards/${ID}.png`,
      alt: `a card for ${userId}`,
      expiresAt: '2026-08-11T09:00:00.000Z',
    })),
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [CardsPublicController, CardsController],
      providers: [{ provide: CardsService, useValue: cards }],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate: (ctx: {
          switchToHttp: () => { getRequest: () => { userId?: string } };
        }) => {
          ctx.switchToHttp().getRequest().userId = 'user-1';
          return true;
        },
      })
      .compile();
    app = mod.createNestApplication<NestExpressApplication>();
    app.setGlobalPrefix('api');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => cards.mint.mockClear());

  it('mints for the authenticated user and reports a reachable url', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/cards')
      .send({
        kind: 'progress',
        spec: { title: 'x' },
        appearance: DEFAULT_APPEARANCE,
      })
      .expect(201);

    expect(res.body.id).toBe(ID);
    expect(res.body.alt).toBe('a card for user-1');
    // Built from the request that arrived, global prefix included, so the url
    // handed to a bot is one that resolves.
    expect(res.body.url).toMatch(
      /^http:\/\/[^/]+\/api\/cards\/[0-9a-f]{32}\.png$/,
    );

    // The owner is the SESSION's user, never anything from the body.
    expect(cards.mint.mock.calls[0]?.[0]).toBe('user-1');
  });

  it('applies the schema’s ttl default rather than passing the body through', async () => {
    await request(app.getHttpServer())
      .post('/api/cards')
      .send({
        kind: 'progress',
        spec: { title: 'x' },
        appearance: DEFAULT_APPEARANCE,
      })
      .expect(201);

    const parsed = cards.mint.mock.calls[0]?.[1] as { ttlSeconds: number };
    expect(parsed.ttlSeconds).toBe(60 * 60 * 24);
  });

  it('rejects a body the shared schema will not accept', async () => {
    for (const bad of [
      {},
      { kind: '', spec: {}, appearance: DEFAULT_APPEARANCE },
      {
        kind: 'progress',
        spec: {},
        appearance: DEFAULT_APPEARANCE,
        ttlSeconds: 5,
      },
      {
        kind: 'progress',
        spec: {},
        appearance: DEFAULT_APPEARANCE,
        ttlSeconds: 60 * 60 * 24 * 30,
      },
    ]) {
      await request(app.getHttpServer())
        .post('/api/cards')
        .send(bad)
        .expect(400);
    }
    expect(cards.mint).not.toHaveBeenCalled();
  });

  it('ignores an id or an owner a client tries to name', async () => {
    await request(app.getHttpServer())
      .post('/api/cards')
      .send({
        kind: 'progress',
        spec: { title: 'x' },
        appearance: DEFAULT_APPEARANCE,
        id: 'i-picked-this',
        user: 'somebody-else',
      })
      .expect(201);

    const parsed = cards.mint.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(parsed).not.toHaveProperty('id');
    expect(parsed).not.toHaveProperty('user');
    expect(cards.mint.mock.calls[0]?.[0]).toBe('user-1');
  });
});
