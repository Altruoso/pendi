import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  CalendarFeedController,
  CalendarFeedPublicController,
  CalendarPublicFeedController,
} from './calendar-feed.controller';
import { CalendarFeedService } from './calendar-feed.service';
import { AuthGuard } from '../auth/auth.guard';

const rendered = {
  ics: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n',
  etag: '"abc123"',
  lastModified: 'Wed, 01 May 2024 00:00:00 GMT',
};

/**
 * The transport layer, driven through a real Express router — because every
 * property that matters here is invisible to `tsc` and to a service-level test.
 *
 * Specifically: that `:token.ics` still routes under Express 5's path parser;
 * that a 304 actually LEAVES as a 304 (Nest's `@Res({ passthrough: true })` path
 * ends every handler with `response.status(<the route's static code>)`, which
 * would quietly rewrite it to a 200 — hence the bare `@Res()` in the
 * controller); that the management paths are not swallowed by the unguarded
 * `:token.ics` handler; and that `publicSalt` never reaches the wire.
 *
 * `.esm.spec.ts` rather than `.spec.ts`: `auth.guard` imports `better-auth/node`,
 * which ships ESM, and only the `esm` jest project transforms it.
 */
describe('calendar feed transport', () => {
  let app: NestExpressApplication;
  const feeds = {
    renderByToken: jest.fn(async () => rendered),
    renderPublicByToken: jest.fn(async () => rendered),
    getOrCreate: jest.fn(async () => ({
      token: 'priv',
      createdAt: '2024-05-01T00:00:00.000Z',
      publicToken: 'pub',
    })),
    enablePublic: jest.fn(async () => ({
      token: 'priv',
      createdAt: '2024-05-01T00:00:00.000Z',
      publicToken: 'pub',
      publicSalt: 'SECRET-SALT',
    })),
    disablePublic: jest.fn(async () => ({
      token: 'priv',
      createdAt: '2024-05-01T00:00:00.000Z',
    })),
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [
        CalendarFeedPublicController,
        CalendarPublicFeedController,
        CalendarFeedController,
      ],
      providers: [{ provide: CalendarFeedService, useValue: feeds }],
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

  it('serves the private feed with every header', async () => {
    const res = await request(app.getHttpServer()).get(
      '/api/calendar/feed/tok.ics',
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/calendar; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(
      'inline; filename="pendi.ics"',
    );
    expect(res.headers['cache-control']).toBe('private, max-age=900');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.headers.etag).toBe('"abc123"');
    expect(res.headers['last-modified']).toBe('Wed, 01 May 2024 00:00:00 GMT');
    expect(res.text).toContain('BEGIN:VCALENDAR');
  });

  it('serves the public feed', async () => {
    const res = await request(app.getHttpServer()).get(
      '/api/calendar/public/tok.ics',
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe(
      'inline; filename="pendi-busy.ics"',
    );
    expect(res.headers['cache-control']).toBe('private, max-age=900');
    expect(feeds.renderPublicByToken).toHaveBeenCalled();
  });

  it('answers 304 on a matching If-None-Match (weak, list)', async () => {
    for (const header of ['"abc123"', 'W/"abc123"', '"old", W/"abc123"', '*']) {
      const res = await request(app.getHttpServer())
        .get('/api/calendar/public/tok.ics')
        .set('If-None-Match', header);
      expect([header, res.status]).toEqual([header, 304]);
      expect(res.headers.etag).toBe('"abc123"');
      expect(res.text).toBeFalsy();
    }
  });

  it('still 200s on a stale If-None-Match', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/calendar/feed/tok.ics')
      .set('If-None-Match', '"stale"');
    expect(res.status).toBe(200);
  });

  it('404s an unresolvable token', async () => {
    feeds.renderPublicByToken.mockResolvedValueOnce(
      null as unknown as typeof rendered,
    );
    const res = await request(app.getHttpServer()).get(
      '/api/calendar/public/nope.ics',
    );
    expect(res.status).toBe(404);
  });

  it('builds both urls and never leaks the salt', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/calendar/feed/public/enable')
      .send({});
    expect(res.status).toBe(201);
    expect(res.body.url).toMatch(/\/api\/calendar\/feed\/priv\.ics$/);
    expect(res.body.publicUrl).toMatch(/\/api\/calendar\/public\/pub\.ics$/);
    expect(JSON.stringify(res.body)).not.toContain('SECRET-SALT');
  });

  it('reports both urls on GET too, and drops publicUrl when off', async () => {
    const on = await request(app.getHttpServer()).get('/api/calendar/feed');
    expect(on.body.publicUrl).toMatch(/\/api\/calendar\/public\/pub\.ics$/);
    const off = await request(app.getHttpServer()).post(
      '/api/calendar/feed/public/disable',
    );
    expect(off.body.publicUrl).toBeUndefined();
    expect(off.body.publicToken).toBeUndefined();
  });

  it('does not let a management path be swallowed by :token.ics', async () => {
    // GET on a management path is a 404 from the router, NOT a feed render.
    const res = await request(app.getHttpServer()).get(
      '/api/calendar/feed/public/enable',
    );
    expect(res.status).toBe(404);
  });
});
