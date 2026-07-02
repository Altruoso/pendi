import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import Parser from 'rss-parser';
import sanitizeHtml from 'sanitize-html';
import type {
  Feed,
  FeedItem,
  FeedSubscription,
  FetchedFeed,
  ReaderState,
} from '@pendi/types';
import {
  createReader,
  mapRawItems,
  type NormalizedRawItem,
  type Reader,
  type ReaderPorts,
} from '@pendi/reader';
import {
  FeedItemRepository,
  FeedRepository,
  FeedSubscriptionRepository,
  ItemReadRepository,
  ReaderFolderRepository,
} from '@pendi/data';
import { CacheService } from '../cache/cache.service';

/**
 * Per the RSS/Atom + Media RSS specs, items legitimately carry media:
 * enclosures (podcast audio, video files), `media:content`/`media:thumbnail`
 * (previews), and embedded `<video>`/`<iframe>` players in `content:encoded`.
 * We allow those through — restricted to safe attributes and known embed
 * hosts — so "Play Video" actually plays. This heavy allowlist stays on the
 * server: it runs at ingest and the on-device client relies on render-time
 * DOMPurify instead (see `@pendi/reader`'s injected `sanitize`).
 */
const SANITIZE: sanitizeHtml.IOptions = {
  allowedTags: [
    'p',
    'br',
    'b',
    'i',
    'em',
    'strong',
    'a',
    'ul',
    'ol',
    'li',
    'blockquote',
    'code',
    'pre',
    'h2',
    'h3',
    'h4',
    'img',
    'figure',
    'figcaption',
    'video',
    'audio',
    'source',
    'iframe',
    'table',
    'thead',
    'tbody',
    'tr',
    'td',
    'th',
  ],
  allowedAttributes: {
    a: ['href'],
    img: ['src', 'alt', 'width', 'height'],
    video: ['src', 'poster', 'controls', 'preload', 'width', 'height'],
    audio: ['src', 'controls', 'preload'],
    source: ['src', 'type'],
    iframe: [
      'src',
      'width',
      'height',
      'allowfullscreen',
      'frameborder',
      'allow',
      'title',
    ],
  },
  allowedSchemes: ['http', 'https'],
  allowedIframeHostnames: [
    'www.youtube.com',
    'youtube.com',
    'www.youtube-nocookie.com',
    'player.vimeo.com',
    'open.spotify.com',
  ],
  transformTags: {
    // Players arrive without controls more often than you'd hope.
    video: (tag, attribs) => ({
      tagName: tag,
      attribs: { ...attribs, controls: 'controls' },
    }),
    audio: (tag, attribs) => ({
      tagName: tag,
      attribs: { ...attribs, controls: 'controls' },
    }),
  },
};

/**
 * The in-app reader's server side. Feeds are global and deduped by URL;
 * subscriptions, folders, and read marks are PER-USER and live here on the
 * server, so the reader follows the account across devices. Items are
 * fetched, parsed, and sanitized at ingest (subscribe, refresh, poll cron);
 * a short Valkey cache absorbs refresh bursts without hammering publishers.
 *
 * The item mapping + reader orchestration are the shared `@pendi/reader`
 * package (so on-device runs byte-identical logic); this service supplies the
 * server transport: `rss-parser` as tokenizer, Valkey as the fetch cache, and
 * `sanitize-html` as the injected sanitizer.
 */
@Injectable()
export class FeedsService {
  private readonly logger = new Logger(FeedsService.name);
  private readonly parser = new Parser({
    timeout: 15000,
    headers: { 'user-agent': 'Pendi/0.1 (+https://pendi.io) feed-reader' },
    customFields: {
      item: [
        ['media:content', 'mediaContent', { keepArray: true }],
        ['media:thumbnail', 'mediaThumbnail', { keepArray: true }],
        ['media:group', 'mediaGroup'],
        ['itunes:image', 'itunesImage'],
      ],
    },
  });
  private readonly reader: Reader;

  constructor(
    private readonly cache: CacheService,
    private readonly feedsRepo: FeedRepository,
    private readonly items: FeedItemRepository,
    private readonly subs: FeedSubscriptionRepository,
    private readonly folders: ReaderFolderRepository,
    private readonly reads: ItemReadRepository,
  ) {
    // The shared orchestration over this service's repos + the server transport.
    const ports: ReaderPorts = {
      feeds: {
        upsertByUrl: (feed) => this.feedsRepo.upsertByUrl(feed),
        byIds: (ids) => this.feedsRepo.byIds(ids),
        patch: (feedId, data) => this.feedsRepo.patch(feedId, data),
      },
      items: {
        insertMany: (feedId, list) => this.items.insertMany(feedId, list),
        latestFor: (ids, limit, before) =>
          this.items.latestFor(ids, limit, before),
      },
      subs: {
        upsert: (userId, feedId, extra) =>
          this.subs.upsert(userId, feedId, extra),
        listFor: (userId) => this.subs.listFor(userId),
      },
      folders: { listFor: (userId) => this.folders.listFor(userId) },
      reads: {
        guidsFor: (userId) => this.reads.guidsFor(userId),
        markMany: (userId, guids) => this.reads.markMany(userId, guids),
      },
      fetchAndParse: (url, opts) => this.fetchAndParse(url, opts),
      now: () => new Date().toISOString(),
      log: (msg) => this.logger.debug(msg),
    };
    this.reader = createReader(ports);
  }

  // ── Server-side reader state (delegated to the shared reader) ────────────

  /** Validate + fetch a feed URL, register it, subscribe the user, ingest. */
  subscribeByUrl(
    userId: string,
    url: string,
    folderId?: string,
  ): Promise<FeedSubscription> {
    return this.reader.subscribeByUrl(userId, url, folderId);
  }

  /** The user's whole reader organization in one shot. */
  readerState(userId: string): Promise<ReaderState> {
    return this.reader.readerState(userId);
  }

  /**
   * Newest items across the user's subscriptions, with read flags. `before` is
   * a keyset cursor (the oldest item already loaded) for infinite scroll — pass
   * the last item's publishedAt + guid to page backwards through the timeline.
   */
  itemsFor(
    userId: string,
    query: {
      feedId?: string;
      unreadOnly?: boolean;
      limit?: number;
      before?: { publishedAt: string; guid: string };
    } = {},
  ): Promise<FeedItem[]> {
    return this.reader.itemsFor(userId, query);
  }

  markRead(userId: string, guids: string[] | 'all'): Promise<void> {
    return this.reader.markRead(userId, guids);
  }

  /** Poll one feed: fetch (cache-busting), ingest new items, bookkeeping. */
  poll(feed: Feed, bustCache = false): Promise<number> {
    return this.reader.poll(feed, bustCache);
  }

  /** Refresh just this user's feeds now (the reader's refresh button). */
  refreshFor(userId: string): Promise<number> {
    return this.reader.refreshFor(userId);
  }

  /**
   * The server transport handed to the shared reader: a short Valkey cache in
   * front of the `rss-parser` fetch + `mapRawItems` (with `sanitize-html` as
   * the injected sanitizer). Cache-busting lives here — the orchestration only
   * passes `{ bustCache }` through — so the reader stays cache-agnostic.
   */
  private async fetchAndParse(
    url: string,
    opts: { bustCache?: boolean } = {},
  ): Promise<FetchedFeed> {
    const cacheKey = `feed:fetch:v2:${url}`;
    if (opts.bustCache) await this.cache.del(cacheKey);
    const cached = await this.cache.getJson<FetchedFeed>(cacheKey);
    if (cached) return cached;

    let parsed: Parser.Output<NormalizedRawItem>;
    try {
      parsed = await this.parser.parseURL(url);
    } catch (err) {
      throw new BadRequestException(
        `That doesn't look like a working RSS/Atom feed (${(err as Error).message}).`,
      );
    }
    const title = parsed.title?.trim() || new URL(url).hostname;
    // rss-parser's custom-field item shape already matches NormalizedRawItem,
    // so this hands the parsed items straight through with no adaptation.
    const items = mapRawItems(
      (parsed.items ?? []) as NormalizedRawItem[],
      url,
      title,
      (h) => sanitizeHtml(h, SANITIZE),
    );

    const result: FetchedFeed = {
      feed: {
        url,
        title,
        siteUrl: parsed.link || undefined,
        imageUrl: parsed.image?.url || undefined,
      },
      items,
    };
    await this.cache.setJson(cacheKey, result, 600); // 10 min
    return result;
  }
}
