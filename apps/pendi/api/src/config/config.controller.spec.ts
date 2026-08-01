import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ConfigRepository } from '@pendi/data';
import request from 'supertest';
import { ConfigController } from './config.controller';

/**
 * The public `/config/*` seam has two properties that are invisible in the
 * types and easy to lose in a refactor, so they are pinned here rather than
 * asserted in a comment:
 *
 *  1. Every route states a cache policy. Nest sends none by default, and an
 *     unlabelled response is one that anything in front of the API — a CDN, a
 *     proxy, a browser heuristic — gets to assign its own freshness to. The
 *     asset epoch is the case that hurts: it exists to reach clients promptly.
 *  2. `enabled` is honoured on `support` and deliberately not on `assets`.
 *     Suppressing a stored epoch would not turn a feature off, it would point
 *     every client back at the address whose stale bytes the bump escaped.
 */
describe('ConfigController', () => {
  let app: INestApplication;
  let row: Record<string, unknown> | null;

  const REVALIDATE = 'public, max-age=0, must-revalidate';

  beforeEach(async () => {
    row = null;
    const moduleRef = await Test.createTestingModule({
      controllers: [ConfigController],
      providers: [
        { provide: ConfigRepository, useValue: { get: async () => row } },
        { provide: ConfigService, useValue: { get: () => undefined } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('states a revalidate-every-time cache policy on every route', async () => {
    for (const path of [
      '/config/support',
      '/config/brand',
      '/config/assets',
      '/config/media',
    ]) {
      const res = await request(app.getHttpServer()).get(path).expect(200);
      expect(res.headers['cache-control']).toBe(REVALIDATE);
      // The policy is only cheap because Express still emits a validator to
      // answer the revalidation with a 304.
      expect(res.headers.etag).toBeDefined();
    }
  });

  it('hides a disabled support URL', async () => {
    row = { discordUrl: 'https://discord.gg/x', enabled: false };
    const res = await request(app.getHttpServer())
      .get('/config/support')
      .expect(200);
    expect(res.body).toEqual({});
  });

  it('serves an enabled support URL', async () => {
    row = { discordUrl: 'https://discord.gg/x', enabled: true };
    const res = await request(app.getHttpServer())
      .get('/config/support')
      .expect(200);
    expect(res.body).toEqual({ discordUrl: 'https://discord.gg/x' });
  });

  it('serves the asset epoch even when the row says enabled:false', async () => {
    row = { version: 7, enabled: false };
    const res = await request(app.getHttpServer())
      .get('/config/assets')
      .expect(200);
    expect(res.body).toEqual({ version: 7 });
  });

  it('answers empty for an asset row that has never been bumped', async () => {
    row = { enabled: true };
    const res = await request(app.getHttpServer())
      .get('/config/assets')
      .expect(200);
    expect(res.body).toEqual({});
  });

  it('answers empty for no asset row at all', async () => {
    row = null;
    const res = await request(app.getHttpServer())
      .get('/config/assets')
      .expect(200);
    expect(res.body).toEqual({});
  });
});
