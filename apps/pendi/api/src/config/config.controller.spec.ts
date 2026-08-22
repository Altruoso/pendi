import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ConfigRepository } from '@pendi/data';
import request from 'supertest';
import { ConfigController } from './config.controller';

/**
 * Two properties of the public `/config/*` seam that no type can hold.
 *
 * Every route states a cache policy, because Nest sends none by default and an
 * unlabelled response is one a CDN, a proxy or a browser heuristic assigns its
 * own freshness to — and the asset epoch exists to reach clients PROMPTLY.
 *
 * `enabled` is honoured on `support` and deliberately not on `assets`:
 * suppressing a stored epoch turns no feature off, it points every client back
 * at the address whose stale bytes the bump escaped.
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
      // The policy is only cheap because Express still emits a validator, so the
      // revalidation it forces is answered with a 304.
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
