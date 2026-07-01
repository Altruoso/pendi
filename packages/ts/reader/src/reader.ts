/**
 * The reader's repo-orchestration, framework-neutral — subscribe / reader-state
 * / items / read-marks / poll / refresh, moved verbatim out of the hosted
 * `FeedsService` so BOTH doors share one implementation. It talks only to a
 * structural `ReaderPorts` (the caller's own feed/item/sub/folder/read repos +
 * a `fetchAndParse` transport), so it stays free of NestJS, Valkey, and the
 * tokenizer. Fetch caching + cache-busting live INSIDE the caller's
 * `fetchAndParse` (the server caches in Valkey; on-device has no cache), so the
 * orchestration here is cache-agnostic — it only passes `{ bustCache }` through.
 */
import type {
  Feed,
  FeedItem,
  FeedSubscription,
  FetchedFeed,
  ReaderFolder,
  ReaderState,
} from "@pendi/types";

export type { FetchedFeed };

/** The keyset cursor for backwards infinite scroll (oldest item already seen). */
export interface ItemCursor {
  publishedAt: string;
  guid: string;
}

/** How the reader queries the item timeline. */
export interface ItemsQuery {
  feedId?: string;
  unreadOnly?: boolean;
  limit?: number;
  before?: ItemCursor;
}

/**
 * Everything the reader touches, over the caller's own repos + a feed
 * transport. Method shapes mirror `@pendi/data`'s feed repositories exactly, so
 * both doors satisfy it by delegating straight through. `fetchAndParse` is the
 * per-door transport: fetch the URL, tokenize it, and map it to a `FetchedFeed`
 * (the server via `rss-parser`, the client via `DOMParser`); `bustCache` is
 * honored only where a cache exists.
 */
export interface ReaderPorts {
  feeds: {
    upsertByUrl(feed: Omit<Feed, "id">): Promise<Feed>;
    byIds(ids: string[]): Promise<Feed[]>;
    patch(feedId: string, data: Partial<Omit<Feed, "id">>): Promise<void>;
  };
  items: {
    insertMany(
      feedId: string,
      items: Omit<FeedItem, "feedId" | "feedTitle" | "read">[],
    ): Promise<number>;
    latestFor(
      feedIds: string[],
      limit: number,
      before?: ItemCursor,
    ): Promise<Record<string, unknown>[]>;
  };
  subs: {
    upsert(
      userId: string,
      feedId: string,
      extra?: { folderId?: string; order?: number },
    ): Promise<void>;
    listFor(userId: string): Promise<
      {
        feedId: string;
        addedAt: string;
        folderId?: string;
        order?: number;
      }[]
    >;
  };
  folders: {
    listFor(userId: string): Promise<ReaderFolder[]>;
  };
  reads: {
    guidsFor(userId: string): Promise<Set<string>>;
    markMany(userId: string, guids: string[]): Promise<void>;
  };
  fetchAndParse(
    url: string,
    opts?: { bustCache?: boolean },
  ): Promise<FetchedFeed>;
  now(): string;
  log?: (msg: string) => void;
}

/** Build the reader over a set of structural ports. Returns the operations the
 *  hosted `FeedsService` and the on-device local factory both delegate to. */
export function createReader(ports: ReaderPorts) {
  /** Insert only the new items for a feed (strip the derived per-user fields). */
  async function ingest(feedId: string, items: FeedItem[]): Promise<number> {
    return ports.items.insertMany(
      feedId,
      items.map(({ feedId: _f, feedTitle: _t, read: _r, ...rest }) => rest),
    );
  }

  /** Validate + fetch a feed URL, register it, subscribe the user, ingest. */
  async function subscribeByUrl(
    userId: string,
    url: string,
    folderId?: string,
  ): Promise<FeedSubscription> {
    const fetched = await ports.fetchAndParse(url);
    const feed = await ports.feeds.upsertByUrl({
      url,
      title: fetched.feed.title,
      siteUrl: fetched.feed.siteUrl,
      imageUrl: fetched.feed.imageUrl,
    });
    await ports.subs.upsert(userId, feed.id, { folderId });
    await ingest(feed.id, fetched.items);
    return { feed, addedAt: ports.now(), folderId };
  }

  /** The user's whole reader organization in one shot. */
  async function readerState(userId: string): Promise<ReaderState> {
    const [folders, subRows] = await Promise.all([
      ports.folders.listFor(userId),
      ports.subs.listFor(userId),
    ]);
    const feeds = await ports.feeds.byIds(subRows.map((s) => s.feedId));
    const byId = new Map(feeds.map((f) => [f.id, f]));
    const subs = subRows
      .flatMap((s) => {
        const feed = byId.get(s.feedId);
        return feed
          ? [{ feed, addedAt: s.addedAt, folderId: s.folderId, order: s.order }]
          : [];
      })
      .sort(
        (a, b) =>
          (a.order ?? Number.MAX_SAFE_INTEGER) -
            (b.order ?? Number.MAX_SAFE_INTEGER) ||
          a.feed.title.localeCompare(b.feed.title),
      );
    return { folders, subs };
  }

  /**
   * Newest items across the user's subscriptions, with read flags. `before` is
   * a keyset cursor (the oldest item already loaded) for infinite scroll.
   */
  async function itemsFor(
    userId: string,
    query: ItemsQuery = {},
  ): Promise<FeedItem[]> {
    const limit = Math.min(query.limit ?? 200, 500);
    const state = await readerState(userId);
    const feedIds = state.subs
      .map((s) => s.feed.id)
      .filter((id) => !query.feedId || id === query.feedId);
    if (!feedIds.length) return [];
    const titles = new Map(state.subs.map((s) => [s.feed.id, s.feed.title]));
    const [rows, read] = await Promise.all([
      ports.items.latestFor(feedIds, limit * 2, query.before),
      ports.reads.guidsFor(userId),
    ]);
    return rows
      .map((r) => ({
        ...r,
        feedTitle: titles.get(String(r.feedId)) ?? "",
        read: read.has(String(r.guid)),
      }))
      .filter((it) => !query.unreadOnly || !it.read)
      .slice(0, limit) as FeedItem[];
  }

  async function markRead(
    userId: string,
    guids: string[] | "all",
  ): Promise<void> {
    const list =
      guids === "all"
        ? (await itemsFor(userId, { unreadOnly: true, limit: 500 })).map(
            (i) => i.guid,
          )
        : guids;
    await ports.reads.markMany(userId, list);
  }

  /** Poll one feed: fetch (cache-busting), ingest new items, bookkeeping. */
  async function poll(feed: Feed, bustCache = false): Promise<number> {
    try {
      const fetched = await ports.fetchAndParse(feed.url, { bustCache });
      const added = await ingest(feed.id, fetched.items);
      await ports.feeds.patch(feed.id, {
        title: fetched.feed.title || feed.title,
        siteUrl: fetched.feed.siteUrl,
        imageUrl: fetched.feed.imageUrl,
        lastPolledAt: ports.now(),
        lastError: undefined,
      });
      if (added > 0) ports.log?.(`${feed.title}: ${added} new item(s)`);
      return added;
    } catch (err) {
      await ports.feeds.patch(feed.id, {
        lastPolledAt: ports.now(),
        lastError: (err as Error).message.slice(0, 200),
      });
      return 0;
    }
  }

  /** Refresh just this user's feeds now (the reader's refresh button). */
  async function refreshFor(userId: string): Promise<number> {
    const state = await readerState(userId);
    let added = 0;
    for (const sub of state.subs) added += await poll(sub.feed, true);
    return added;
  }

  return {
    subscribeByUrl,
    readerState,
    itemsFor,
    markRead,
    poll,
    refreshFor,
    ingest,
  };
}

export type Reader = ReturnType<typeof createReader>;
