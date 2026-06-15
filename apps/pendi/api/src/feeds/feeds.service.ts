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
  FeedItemRepository,
  FeedRepository,
  FeedSubscriptionRepository,
  ItemReadRepository,
  ReaderFolderRepository,
} from '@pendi/data';
import { CacheService } from '../cache/cache.service';

type RawItem = {
  guid?: string;
  id?: string;
  link?: string;
  title?: string;
  isoDate?: string;
  pubDate?: string;
  summary?: string;
  contentSnippet?: string;
  content?: string;
  'content:encoded'?: string;
  enclosure?: { url?: string; type?: string };
  mediaContent?: { $?: { url?: string; medium?: string; type?: string } }[];
  mediaThumbnail?: { $?: { url?: string } }[];
  itunesImage?: { $?: { href?: string } };
  /** YouTube (and other Media RSS feeds) nest thumbnail/description in a group. */
  mediaGroup?: {
    'media:thumbnail'?: { $?: { url?: string } }[];
    'media:description'?: string[];
  };
};

/**
 * Per the RSS/Atom + Media RSS specs, items legitimately carry media:
 * enclosures (podcast audio, video files), `media:content`/`media:thumbnail`
 * (previews), and embedded `<video>`/`<iframe>` players in `content:encoded`.
 * We allow those through — restricted to safe attributes and known embed
 * hosts — so "Play Video" actually plays.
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

const FIRST_IMG = /<img[^>]+src=["']([^"']+)["']/i;
const YT_LINK =
  /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{6,})/;

/**
 * The in-app reader's server side. Feeds are global and deduped by URL;
 * subscriptions, folders, and read marks are PER-USER and live here on the
 * server, so the reader follows the account across devices. Items are
 * fetched, parsed, and sanitized at ingest (subscribe, refresh, poll cron);
 * a short Valkey cache absorbs refresh bursts without hammering publishers.
 */
@Injectable()
export class FeedsService {
  private readonly logger = new Logger(FeedsService.name);
  private readonly parser = new Parser({
    timeout: 15000,
    headers: { 'user-agent': 'Pendi/0.1 (+https://pendi.app) feed-reader' },
    customFields: {
      item: [
        ['media:content', 'mediaContent', { keepArray: true }],
        ['media:thumbnail', 'mediaThumbnail', { keepArray: true }],
        ['media:group', 'mediaGroup'],
        ['itunes:image', 'itunesImage'],
      ],
    },
  });

  constructor(
    private readonly cache: CacheService,
    private readonly feedsRepo: FeedRepository,
    private readonly items: FeedItemRepository,
    private readonly subs: FeedSubscriptionRepository,
    private readonly folders: ReaderFolderRepository,
    private readonly reads: ItemReadRepository,
  ) {}

  // ── Server-side reader state ───────────────────────────────────────────

  /** Validate + fetch a feed URL, register it, subscribe the user, ingest. */
  async subscribeByUrl(
    userId: string,
    url: string,
    folderId?: string,
  ): Promise<FeedSubscription> {
    const fetched = await this.fetch(url);
    const feed = await this.feedsRepo.upsertByUrl({
      url,
      title: fetched.feed.title,
      siteUrl: fetched.feed.siteUrl,
      imageUrl: fetched.feed.imageUrl,
    });
    await this.subs.upsert(userId, feed.id, { folderId });
    await this.ingest(feed.id, fetched.items);
    return { feed, addedAt: new Date().toISOString(), folderId };
  }

  /** The user's whole reader organization in one shot. */
  async readerState(userId: string): Promise<ReaderState> {
    const [folders, subRows] = await Promise.all([
      this.folders.listFor(userId),
      this.subs.listFor(userId),
    ]);
    const feeds = await this.feedsRepo.byIds(subRows.map((s) => s.feedId));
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
   * a keyset cursor (the oldest item already loaded) for infinite scroll —
   * pass the last item's publishedAt + guid to page backwards through the
   * timeline.
   */
  async itemsFor(
    userId: string,
    query: {
      feedId?: string;
      unreadOnly?: boolean;
      limit?: number;
      before?: { publishedAt: string; guid: string };
    } = {},
  ): Promise<FeedItem[]> {
    const limit = Math.min(query.limit ?? 200, 500);
    const state = await this.readerState(userId);
    const feedIds = state.subs
      .map((s) => s.feed.id)
      .filter((id) => !query.feedId || id === query.feedId);
    if (!feedIds.length) return [];
    const titles = new Map(state.subs.map((s) => [s.feed.id, s.feed.title]));
    const [rows, read] = await Promise.all([
      this.items.latestFor(feedIds, limit * 2, query.before),
      this.reads.guidsFor(userId),
    ]);
    return rows
      .map((r) => ({
        ...r,
        feedTitle: titles.get(String(r.feedId)) ?? '',
        read: read.has(String(r.guid)),
      }))
      .filter((it) => !query.unreadOnly || !it.read)
      .slice(0, limit) as FeedItem[];
  }

  async markRead(userId: string, guids: string[] | 'all'): Promise<void> {
    const list =
      guids === 'all'
        ? (await this.itemsFor(userId, { unreadOnly: true, limit: 500 })).map(
            (i) => i.guid,
          )
        : guids;
    await this.reads.markMany(userId, list);
  }

  /** Poll one feed: fetch (cache-busting), ingest new items, bookkeeping. */
  async poll(feed: Feed, bustCache = false): Promise<number> {
    try {
      if (bustCache) await this.cache.del(`feed:fetch:v2:${feed.url}`);
      const fetched = await this.fetch(feed.url);
      const added = await this.ingest(feed.id, fetched.items);
      await this.feedsRepo.patch(feed.id, {
        title: fetched.feed.title || feed.title,
        siteUrl: fetched.feed.siteUrl,
        imageUrl: fetched.feed.imageUrl,
        lastPolledAt: new Date().toISOString(),
        lastError: undefined,
      });
      if (added > 0) this.logger.debug(`${feed.title}: ${added} new item(s)`);
      return added;
    } catch (err) {
      await this.feedsRepo.patch(feed.id, {
        lastPolledAt: new Date().toISOString(),
        lastError: (err as Error).message.slice(0, 200),
      });
      return 0;
    }
  }

  /** Refresh just this user's feeds now (the reader's refresh button). */
  async refreshFor(userId: string): Promise<number> {
    const state = await this.readerState(userId);
    let added = 0;
    for (const sub of state.subs) added += await this.poll(sub.feed, true);
    return added;
  }

  private async ingest(feedId: string, items: FeedItem[]): Promise<number> {
    return this.items.insertMany(
      feedId,
      items.map(({ feedId: _f, feedTitle: _t, read: _r, ...rest }) => rest),
    );
  }

  async fetch(url: string): Promise<FetchedFeed> {
    const cacheKey = `feed:fetch:v2:${url}`;
    const cached = await this.cache.getJson<FetchedFeed>(cacheKey);
    if (cached) return cached;

    let parsed: Parser.Output<RawItem>;
    try {
      parsed = await this.parser.parseURL(url);
    } catch (err) {
      throw new BadRequestException(
        `That doesn't look like a working RSS/Atom feed (${(err as Error).message}).`,
      );
    }
    const title = parsed.title?.trim() || new URL(url).hostname;
    const items: FeedItem[] = (parsed.items ?? [])
      .slice(0, 100)
      .flatMap((r) => {
        const guid = (r.guid || r.id || r.link || r.title || '').trim();
        if (!guid) return [];
        const groupDesc = r.mediaGroup?.['media:description']?.[0];
        let html = r['content:encoded'] || r.content || '';
        // YouTube items ship no content — synthesize a playable embed (the
        // sanitizer's iframe allowlist already covers youtube-nocookie).
        const ytId = YT_LINK.exec(r.link ?? '')?.[1];
        if (!html && ytId) {
          html =
            `<iframe src="https://www.youtube-nocookie.com/embed/${ytId}" allowfullscreen frameborder="0" allow="encrypted-media; picture-in-picture"></iframe>` +
            (groupDesc ? `<p>${groupDesc}</p>` : '');
        }
        const enclosureIsMedia =
          r.enclosure?.type?.startsWith('video/') ||
          r.enclosure?.type?.startsWith('audio/');
        return [
          {
            feedId: url,
            feedTitle: title,
            guid,
            title: (r.title || '(untitled)').trim().slice(0, 300),
            link: r.link,
            summary: sanitizeHtml(
              r.summary || r.contentSnippet || groupDesc || '',
              SANITIZE,
            ).slice(0, 2000),
            content: html
              ? sanitizeHtml(html, SANITIZE).slice(0, 80_000)
              : undefined,
            imageUrl: this.thumbnailOf(r, html),
            videoUrl: enclosureIsMedia ? r.enclosure?.url : undefined,
            videoType: enclosureIsMedia ? r.enclosure?.type : undefined,
            publishedAt: this.toIso(r.isoDate || r.pubDate),
            read: false,
          } satisfies FeedItem,
        ];
      });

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

  /** Preview image: media:thumbnail (incl. media:group) → media:content image → image enclosure → first <img>. */
  private thumbnailOf(r: RawItem, html: string): string | undefined {
    const thumb =
      r.mediaThumbnail?.[0]?.$?.url ??
      r.mediaGroup?.['media:thumbnail']?.[0]?.$?.url;
    if (thumb) return thumb;
    const media = r.mediaContent?.find(
      (m) =>
        m.$?.medium === 'image' ||
        m.$?.type?.startsWith('image/') ||
        /\.(jpe?g|png|webp|gif)(\?|$)/i.test(m.$?.url ?? ''),
    )?.$?.url;
    if (media) return media;
    if (r.enclosure?.type?.startsWith('image/')) return r.enclosure.url;
    const itunes = r.itunesImage?.$?.href;
    if (itunes) return itunes;
    return FIRST_IMG.exec(html || r.summary || '')?.[1];
  }

  private toIso(s?: string): string | undefined {
    if (!s) return undefined;
    const t = Date.parse(s);
    return Number.isNaN(t) ? undefined : new Date(t).toISOString();
  }
}
