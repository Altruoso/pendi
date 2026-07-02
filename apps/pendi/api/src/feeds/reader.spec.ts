import type { Feed, FeedItem, ReaderFolder } from '@pendi/types';
import {
  createReader,
  mapRawItems,
  toIso,
  type FetchedFeed,
  type NormalizedRawItem,
  type ReaderPorts,
} from '@pendi/reader';

/**
 * Unit coverage for the shared reader (`@pendi/reader`) — the previously
 * untested item mapper + subscribe/state/items/read-mark orchestration that
 * BOTH the hosted API and on-device local mode delegate to. Fast + hermetic:
 * fake in-memory Map ports and a stubbed `fetchAndParse` (no network), so this
 * pins the exact behavior the server used to inline.
 */

// ── Fake in-memory ports ────────────────────────────────────────────────────

/** A stubbed feed transport returning a fixed FetchedFeed per URL. */
function stubFetch(
  fetched: Record<string, FetchedFeed>,
): ReaderPorts['fetchAndParse'] {
  return async (url: string) => {
    const f = fetched[url];
    if (!f) throw new Error(`no stub for ${url}`);
    return f;
  };
}

/** Build a full set of Map-backed ports; expose the stores for assertions. */
function makePorts(fetchAndParse: ReaderPorts['fetchAndParse']) {
  const feeds = new Map<string, Feed>(); // by feed id
  const feedByUrl = new Map<string, string>(); // url → id
  const itemStore = new Map<string, Record<string, unknown>>(); // `${feedId}::${guid}`
  const subs = new Map<
    string,
    { feedId: string; addedAt: string; folderId?: string; order?: number }
  >();
  const folders = new Map<string, ReaderFolder>();
  const reads = new Set<string>(); // guids

  const ports: ReaderPorts = {
    feeds: {
      upsertByUrl: async (feed) => {
        const existingId = feedByUrl.get(feed.url);
        if (existingId) return feeds.get(existingId)!;
        const id = `feed-${feeds.size + 1}`;
        const row: Feed = { id, ...feed };
        feeds.set(id, row);
        feedByUrl.set(feed.url, id);
        return row;
      },
      byIds: async (ids) =>
        ids.flatMap((id) => (feeds.has(id) ? [feeds.get(id)!] : [])),
      patch: async (feedId, data) => {
        const cur = feeds.get(feedId);
        if (cur) feeds.set(feedId, { ...cur, ...data });
      },
    },
    items: {
      insertMany: async (feedId, list) => {
        let added = 0;
        for (const it of list) {
          const key = `${feedId}::${it.guid}`;
          if (!itemStore.has(key)) {
            itemStore.set(key, { ...it, feedId });
            added++;
          }
        }
        return added;
      },
      latestFor: async (feedIds, limit, before) => {
        const set = new Set(feedIds);
        let rows = [...itemStore.values()].filter((r) =>
          set.has(String(r.feedId)),
        );
        // Total order: publishedAt DESC, guid DESC (matches the repo's SQL).
        rows.sort((a, b) => {
          const pa = String(a.publishedAt ?? '');
          const pb = String(b.publishedAt ?? '');
          if (pa !== pb) return pa < pb ? 1 : -1;
          const ga = String(a.guid);
          const gb = String(b.guid);
          return ga < gb ? 1 : ga > gb ? -1 : 0;
        });
        if (before) {
          rows = rows.filter((r) => {
            const p = String(r.publishedAt ?? '');
            return (
              p < before.publishedAt ||
              (p === before.publishedAt && String(r.guid) < before.guid)
            );
          });
        }
        return rows.slice(0, limit);
      },
    },
    subs: {
      upsert: async (userId, feedId, extra) => {
        subs.set(`${userId}::${feedId}`, {
          feedId,
          addedAt: '2026-01-01T00:00:00.000Z',
          folderId: extra?.folderId,
          order: extra?.order,
        });
      },
      listFor: async (userId) =>
        [...subs.entries()]
          .filter(([k]) => k.startsWith(`${userId}::`))
          .map(([, v]) => v),
    },
    folders: {
      listFor: async (userId) =>
        [...folders.entries()]
          .filter(([k]) => k.startsWith(`${userId}::`))
          .map(([, v]) => v)
          .sort((a, b) => a.order - b.order),
    },
    reads: {
      guidsFor: async () => new Set(reads),
      markMany: async (_userId, guids) => {
        for (const g of guids) reads.add(g);
      },
    },
    fetchAndParse,
    now: () => '2026-02-02T00:00:00.000Z',
  };

  return { ports, stores: { feeds, itemStore, subs, folders, reads } };
}

/** A minimal FeedItem for stubbed fetches (fills the required fields). */
function item(overrides: Partial<FeedItem> & { guid: string }): FeedItem {
  return {
    feedId: 'https://ex.com/feed',
    feedTitle: 'Example',
    title: overrides.title ?? overrides.guid,
    summary: '',
    read: false,
    ...overrides,
  };
}

// ── Orchestration ───────────────────────────────────────────────────────────

describe('createReader', () => {
  const USER = 'user-1';
  const URL = 'https://ex.com/feed';

  it('subscribeByUrl registers the feed, subscribes the user, and ingests items', async () => {
    const fetched: FetchedFeed = {
      feed: { url: URL, title: 'Example' },
      items: [
        item({ guid: 'a', publishedAt: '2026-01-03T00:00:00.000Z' }),
        item({ guid: 'b', publishedAt: '2026-01-02T00:00:00.000Z' }),
      ],
    };
    const { ports, stores } = makePorts(stubFetch({ [URL]: fetched }));
    const reader = createReader(ports);

    const sub = await reader.subscribeByUrl(USER, URL);
    expect(sub.feed.url).toBe(URL);
    expect(sub.addedAt).toBe('2026-02-02T00:00:00.000Z'); // from ports.now()
    expect(stores.subs.size).toBe(1);
    expect(stores.itemStore.size).toBe(2);

    const items = await reader.itemsFor(USER);
    expect(items.map((i) => i.guid)).toEqual(['a', 'b']); // newest first
    // Ingest stamped the real feed id onto the rows (not the URL placeholder).
    expect(items[0].feedId).toBe(sub.feed.id);
    expect(items[0].feedTitle).toBe('Example');
  });

  it('readerState sorts subscriptions by order, then title', async () => {
    const mk = (url: string, title: string): FetchedFeed => ({
      feed: { url, title },
      items: [],
    });
    const urls = {
      zebra: 'https://z.com/feed',
      alpha: 'https://a.com/feed',
      mango: 'https://m.com/feed',
    };
    const { ports } = makePorts(
      stubFetch({
        [urls.zebra]: mk(urls.zebra, 'Zebra'),
        [urls.alpha]: mk(urls.alpha, 'Alpha'),
        [urls.mango]: mk(urls.mango, 'Mango'),
      }),
    );
    const reader = createReader(ports);
    // Two share order 5 (tie broken by title); one is order 1 (comes first).
    const zebra = await reader.subscribeByUrl(USER, urls.zebra);
    const alpha = await reader.subscribeByUrl(USER, urls.alpha);
    const mango = await reader.subscribeByUrl(USER, urls.mango);
    await ports.subs.upsert(USER, zebra.feed.id, { order: 5 });
    await ports.subs.upsert(USER, alpha.feed.id, { order: 5 });
    await ports.subs.upsert(USER, mango.feed.id, { order: 1 });

    const state = await reader.readerState(USER);
    expect(state.subs.map((s) => s.feed.title)).toEqual([
      'Mango', // order 1
      'Alpha', // order 5, title tiebreak
      'Zebra', // order 5, title tiebreak
    ]);
  });

  it('itemsFor honors read flags, unreadOnly, the keyset cursor, and limit', async () => {
    const fetched: FetchedFeed = {
      feed: { url: URL, title: 'Example' },
      items: [
        item({ guid: 'i1', publishedAt: '2026-01-05T00:00:00.000Z' }),
        item({ guid: 'i2', publishedAt: '2026-01-04T00:00:00.000Z' }),
        item({ guid: 'i3', publishedAt: '2026-01-03T00:00:00.000Z' }),
        item({ guid: 'i4', publishedAt: '2026-01-02T00:00:00.000Z' }),
      ],
    };
    const { ports } = makePorts(stubFetch({ [URL]: fetched }));
    const reader = createReader(ports);
    await reader.subscribeByUrl(USER, URL);

    // limit
    const top2 = await reader.itemsFor(USER, { limit: 2 });
    expect(top2.map((i) => i.guid)).toEqual(['i1', 'i2']);

    // read flags + unreadOnly
    await reader.markRead(USER, ['i1', 'i3']);
    const all = await reader.itemsFor(USER);
    expect(all.find((i) => i.guid === 'i1')?.read).toBe(true);
    expect(all.find((i) => i.guid === 'i2')?.read).toBe(false);
    const unread = await reader.itemsFor(USER, { unreadOnly: true });
    expect(unread.map((i) => i.guid)).toEqual(['i2', 'i4']);

    // keyset cursor: everything strictly older than i2
    const older = await reader.itemsFor(USER, {
      before: { publishedAt: '2026-01-04T00:00:00.000Z', guid: 'i2' },
    });
    expect(older.map((i) => i.guid)).toEqual(['i3', 'i4']);
  });

  it("markRead('all') marks exactly the currently-unread set", async () => {
    const fetched: FetchedFeed = {
      feed: { url: URL, title: 'Example' },
      items: [
        item({ guid: 'x', publishedAt: '2026-01-02T00:00:00.000Z' }),
        item({ guid: 'y', publishedAt: '2026-01-01T00:00:00.000Z' }),
      ],
    };
    const { ports, stores } = makePorts(stubFetch({ [URL]: fetched }));
    const reader = createReader(ports);
    await reader.subscribeByUrl(USER, URL);

    await reader.markRead(USER, 'all');
    expect(stores.reads).toEqual(new Set(['x', 'y']));
    expect(await reader.itemsFor(USER, { unreadOnly: true })).toEqual([]);
  });
});

// ── Mapper ──────────────────────────────────────────────────────────────────

describe('mapRawItems', () => {
  const identity = (h: string) => h;

  it('synthesizes a youtube-nocookie iframe for a bare YouTube item', () => {
    const raws: NormalizedRawItem[] = [
      {
        guid: 'yt-1',
        title: 'A video',
        link: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        mediaGroup: { 'media:description': ['the description'] },
      },
    ];
    const [mapped] = mapRawItems(raws, 'https://yt/feed', 'YT', identity);
    expect(mapped.content).toContain(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    );
    expect(mapped.content).toContain('<p>the description</p>');
  });

  it('prefers media:thumbnail over an inline <img> for imageUrl', () => {
    const raws: NormalizedRawItem[] = [
      {
        guid: 'img-1',
        title: 'Post',
        content: '<p><img src="https://inline/pic.jpg"></p>',
        mediaThumbnail: [{ $: { url: 'https://media/thumb.jpg' } }],
      },
    ];
    const [mapped] = mapRawItems(raws, 'https://ex/feed', 'Ex', identity);
    expect(mapped.imageUrl).toBe('https://media/thumb.jpg');
  });

  it('drops items with no derivable guid, keeps the placeholder feedId', () => {
    const raws: NormalizedRawItem[] = [
      { title: 'no id at all' }, // guid falls back to title
      {}, // truly empty → dropped
    ];
    const mapped = mapRawItems(raws, 'https://ex/feed', 'Ex', identity);
    expect(mapped).toHaveLength(1);
    expect(mapped[0].guid).toBe('no id at all'); // falls back to title
    expect(mapped[0].feedId).toBe('https://ex/feed');
  });
});

describe('toIso', () => {
  it('parses valid dates to an ISO instant', () => {
    expect(toIso('2026-01-02T03:04:05Z')).toBe('2026-01-02T03:04:05.000Z');
    expect(toIso('Mon, 02 Feb 2026 00:00:00 GMT')).toBe(
      '2026-02-02T00:00:00.000Z',
    );
  });

  it('rejects garbage and empty input', () => {
    expect(toIso('not a date')).toBeUndefined();
    expect(toIso(undefined)).toBeUndefined();
    expect(toIso('')).toBeUndefined();
  });
});
