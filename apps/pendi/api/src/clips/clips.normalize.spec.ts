import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { ClipFeedResponse } from '@pendi/types';
import { KlipyProvider } from './providers/klipy.provider';

/**
 * Normalization is the load-bearing part of the Klipy proxy: it maps Klipy's two
 * raw item shapes (tiered gif/sticker/meme + single-file clip) and inline ads
 * into the neutral ClipItem/ClipAd contract WITHOUT reordering — so the ads stay
 * in their injected slots. These fixtures are real captured responses.
 */
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(__dirname, '__fixtures__', name), 'utf8'));

function makeProvider(): KlipyProvider {
  const config = {
    get: (key: string, fallback?: string) =>
      key === 'KLIPY_WEB' ? 'test-key' : fallback,
  } as unknown as ConfigService;
  return new KlipyProvider(config);
}

function mockFetch(payload: unknown): void {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => payload,
  } as Response);
}

describe('KlipyProvider.feed normalization', () => {
  afterEach(() => jest.restoreAllMocks());

  it('keeps ads in their original slot and normalizes gif items', async () => {
    mockFetch(fixture('gifs-trending-with-ad.raw.json'));
    const provider = makeProvider();
    const res = await provider.feed({
      kind: 'gif',
      mode: 'trending',
      page: 1,
      perPage: 12,
      customerId: 'cust',
      ad: {},
    });
    expect(res).not.toBeNull();
    // Raw order was [gif,gif,gif,ad,gif,gif] — the ad must stay at index 3.
    expect(res!.entries.map((e) => e.type)).toEqual([
      'content',
      'content',
      'content',
      'ad',
      'content',
      'content',
    ]);
    const ad = res!.entries[3];
    expect(ad.type === 'ad' && ad.ad.url).toMatch(/klipy\.com\/advertisement/);
    expect(ad.type === 'ad' && ad.ad.width).toBe(250);

    const first = res!.entries[0];
    expect(first.type).toBe('content');
    if (first.type === 'content') {
      expect(first.item.kind).toBe('gif');
      expect(first.item.slug).toBeTruthy();
      expect(first.item.url).toMatch(/^https:\/\/static\.klipy\.com\//);
      expect(first.item.previewUrl).toMatch(/^https:\/\/static\.klipy\.com\//);
      expect(first.item.width).toBeGreaterThan(0);
      expect(first.item.height).toBeGreaterThan(0);
    }
  });

  it('normalizes single-file clips (mp4 display + preview + dims from file_meta)', async () => {
    mockFetch(fixture('clips-trending.raw.json'));
    const provider = makeProvider();
    const res = await provider.feed({
      kind: 'clip',
      mode: 'trending',
      page: 1,
      perPage: 12,
      customerId: 'cust',
      ad: {},
    });
    const first = res!.entries.find((e) => e.type === 'content');
    expect(first?.type).toBe('content');
    if (first?.type === 'content') {
      expect(first.item.kind).toBe('clip');
      expect(first.item.url).toMatch(/\.mp4$/);
      expect(first.item.mp4Url).toMatch(/\.mp4$/);
      expect(first.item.previewUrl).toMatch(/\.(webp|gif)$/);
      expect(first.item.width).toBeGreaterThan(0);
      expect(first.item.height).toBeGreaterThan(0);
    }
  });

  it('produces entries that satisfy the public ClipFeedResponse schema', async () => {
    mockFetch(fixture('gifs-trending-with-ad.raw.json'));
    const provider = makeProvider();
    const raw = await provider.feed({
      kind: 'gif',
      mode: 'trending',
      page: 1,
      perPage: 12,
      customerId: 'cust',
      ad: {},
    });
    const parsed = ClipFeedResponse.safeParse({
      entries: raw!.entries,
      page: 1,
      hasNext: raw!.hasNext,
      available: true,
    });
    expect(parsed.success).toBe(true);
  });
});
