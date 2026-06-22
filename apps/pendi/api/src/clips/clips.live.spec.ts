import type { ConfigService } from '@nestjs/config';
import { ClipFeedResponse } from '@pendi/types';
import { ClipsService } from './clips.service';
import { KlipyProvider } from './providers/klipy.provider';

/**
 * Live end-to-end check of the Klipy proxy logic: real ClipsService → KlipyProvider
 * → Klipy → normalization → ClipFeedResponse (the controller is a thin, typechecked
 * HTTP shell over this, and pulls in ESM-only auth that jest can't load, so it's
 * exercised separately). Hits the network, so it only runs when KLIPY_WEB is set
 * (run locally with `KLIPY_WEB=… pnpm --filter @pendi/api exec jest clips.live`);
 * auto-skips in CI, where the key lives in the container env_file, not host env.
 */
const live = process.env.KLIPY_WEB ? describe : describe.skip;

function makeService(): ClipsService {
  const config = {
    get: (key: string, fallback?: string) =>
      key === 'KLIPY_WEB' ? process.env.KLIPY_WEB : fallback,
  } as unknown as ConfigService;
  return new ClipsService(new KlipyProvider(config), config);
}

live('Klipy proxy (live)', () => {
  const service = makeService();
  const user = 'live-test-user';

  it('returns a valid trending feed with content (and likely ads)', async () => {
    const res = await service.feed(
      user,
      { kind: 'gif', mode: 'trending', page: 1 },
      { maxWidth: 360 },
    );
    expect(ClipFeedResponse.safeParse(res).success).toBe(true);
    expect(res.available).toBe(true);
    expect(res.entries.length).toBeGreaterThan(0);
    expect(res.entries.some((e) => e.type === 'content')).toBe(true);
    const ads = res.entries.filter((e) => e.type === 'ad').length;
    // eslint-disable-next-line no-console
    console.log(
      `feed: ${res.entries.length} entries, ${ads} ad(s), aliveKinds=${res.aliveKinds?.join(',')}`,
    );
  });

  it('searches and lists categories', async () => {
    const search = await service.feed(
      user,
      { kind: 'sticker', mode: 'search', q: 'cat', page: 1 },
      { maxWidth: 360 },
    );
    expect(ClipFeedResponse.safeParse(search).success).toBe(true);

    const cats = await service.categories(user, 'gif');
    expect(cats.available).toBe(true);
    expect(Array.isArray(cats.categories)).toBe(true);
    expect(cats.categories.length).toBeGreaterThan(0);
  });

  it('only accepts Klipy CDN hosts for sent media', () => {
    expect(service.isAllowedMediaUrl('https://static.klipy.com/x/y.gif')).toBe(
      true,
    );
    expect(service.isAllowedMediaUrl('https://evil.example.com/x.gif')).toBe(
      false,
    );
    expect(service.isAllowedMediaUrl('not a url')).toBe(false);
  });
});
