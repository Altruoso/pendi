import type { ConfigService } from '@nestjs/config';
import type { CacheService } from '../cache/cache.service';
import { EmbedService } from './embed.service';

/**
 * Live end-to-end check of the embed resolver: real OG fetch + the SSRF guard
 * (DNS resolution + private-IP rejection). Hits the network, so it only runs
 * with RUN_NET_TESTS set (`RUN_NET_TESTS=1 pnpm --filter @pendi/api exec jest
 * embed.live`); auto-skips in CI.
 */
const live = process.env.RUN_NET_TESTS ? describe : describe.skip;

function makeService(): EmbedService {
  const config = {
    get: (key: string, fallback?: string) =>
      key === 'PUBLIC_URL' ? 'http://localhost:5173' : fallback,
  } as unknown as ConfigService;
  const cache = {
    get: async () => null,
    set: async () => undefined,
  } as unknown as CacheService;
  return new EmbedService(cache, config);
}

live('EmbedService (live)', () => {
  const svc = makeService();

  it('resolves a YouTube link to an inline iframe embed', async () => {
    const embeds = await svc.resolveFromContent(
      'look at this https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    expect(embeds.length).toBe(1);
    expect(embeds[0].embedUrl).toBe(
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
    );
    // eslint-disable-next-line no-console
    console.log(`youtube embed: title=${embeds[0].title ?? '(none)'}`);
  });

  it('blocks SSRF to loopback / metadata IPs (no embed)', async () => {
    const embeds = await svc.resolveFromContent(
      'http://127.0.0.1/secret and http://169.254.169.254/latest/meta-data/',
    );
    expect(embeds.length).toBe(0);
  });
});
