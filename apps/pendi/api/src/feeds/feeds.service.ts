import { BadRequestException, Injectable } from '@nestjs/common';
import Parser from 'rss-parser';
import sanitizeHtml from 'sanitize-html';
import type { FeedItem, FetchedFeed } from '@pendi/types';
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
    'p', 'br', 'b', 'i', 'em', 'strong', 'a', 'ul', 'ol', 'li',
    'blockquote', 'code', 'pre', 'h2', 'h3', 'h4', 'img', 'figure',
    'figcaption', 'video', 'audio', 'source', 'iframe', 'table', 'thead',
    'tbody', 'tr', 'td', 'th',
  ],
  allowedAttributes: {
    a: ['href'],
    img: ['src', 'alt', 'width', 'height'],
    video: ['src', 'poster', 'controls', 'preload', 'width', 'height'],
    audio: ['src', 'controls', 'preload'],
    source: ['src', 'type'],
    iframe: ['src', 'width', 'height', 'allowfullscreen', 'frameborder', 'allow', 'title'],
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
    video: (tag, attribs) => ({ tagName: tag, attribs: { ...attribs, controls: 'controls' } }),
    audio: (tag, attribs) => ({ tagName: tag, attribs: { ...attribs, controls: 'controls' } }),
  },
};

const FIRST_IMG = /<img[^>]+src=["']([^"']+)["']/i;
const YT_LINK =
  /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{6,})/;

/**
 * Stateless RSS/Atom proxy: browsers can't fetch cross-origin feeds (CORS),
 * so the API fetches + parses + sanitizes on demand and the CLIENT keeps the
 * state (subscriptions, folders, read marks) in its local store — browser
 * storage on web, embedded SurrealDB on native. A short Valkey cache absorbs
 * everyone's refreshes without hammering publishers.
 */
@Injectable()
export class FeedsService {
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

  constructor(private readonly cache: CacheService) {}

  async fetch(url: string): Promise<FetchedFeed> {
    const cacheKey = `feed:fetch:v2:${url}`;
    const cached = await this.cache.getJson<FetchedFeed>(cacheKey);
    if (cached) return cached;

    let parsed: Parser.Output<RawItem>;
    try {
      parsed = (await this.parser.parseURL(url)) as Parser.Output<RawItem>;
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
